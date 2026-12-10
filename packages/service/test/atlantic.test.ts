import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BaseError, ExecutionRevertedError, encodeFunctionData, keccak256, parseSignature, zeroAddress } from 'viem';
import type { Hex } from 'viem';
import { atlanticFromEnvironment } from '../src/atlantic.js';
import { guardAbi, projectKey, reservationKey, type ReservationRequest } from '../src/guard-abi.js';
import { seedPolicy, seedTransaction } from '../src/policy.js';
import { encodeSignedTransaction, senderDigest, transactionHash } from '@sponsoros/pharos-wire';

const mocks = vi.hoisted(() => ({
  getChainId: vi.fn(), readContract: vi.fn(), getBlock: vi.fn(), getBalance: vi.fn(), getBlockNumber: vi.fn(),
  getTransactionCount: vi.fn(), getGasPrice: vi.fn(), estimateGas: vi.fn(), waitForTransactionReceipt: vi.fn(),
  sendRawTransaction: vi.fn(), writeContract: vi.fn(), request: vi.fn(),
  getLogs: vi.fn(), getTransaction: vi.fn(),
}));
vi.mock('viem', async (importOriginal) => ({
  ...await importOriginal<typeof import('viem')>(),
  createPublicClient: () => mocks,
  createWalletClient: ({ account }: { account: { address: Hex } }) => ({ account, writeContract: mocks.writeContract }),
}));

const sponsor = '0x0000000000000000000000000000000000000010';
const blockHash = ('0x' + 'a'.repeat(64)) as Hex;
const txHash = ('0x' + 'b'.repeat(64)) as Hex;
const block = { timestamp: 1_796_669_100n, baseFeePerGas: 1_000_000_000n, hash: blockHash, transactions: [txHash] };
const issuerKey = generatePrivateKey();
const operatorKey = generatePrivateKey();
const senderKey = generatePrivateKey();
const config = {
  ATLANTIC_RPC_URL: 'https://rpc.example.test/atlantic',
  SPONSOROS_PROVISIONING: JSON.stringify({
    source: 'https://example.test/registry-fixture', settlementBasis: 'gasUsed', authorizationGas: '25000',
    activation: { address: sponsor, abi: 'function fixtureActive(address) view returns (bool)' },
    vault: {
      address: sponsor, abi: 'function fixtureVault(address) view returns (uint256,uint256,uint256)',
      lockedField: 0, maxFeeField: 1, pendingWithdrawalField: 2, minimumLockedBalanceWei: '2',
    },
  }),
  SPONSOROS_SPONSOR_ADDRESS: sponsor, SPONSOROS_ISSUER_PRIVATE_KEY: issuerKey, SPONSOROS_OPERATOR_PRIVATE_KEY: operatorKey,
};
const quota = {
  globalPaused: false, projectPaused: false, day: 140n, week: 20n, walletDailyUsed: 1n, walletWeeklyUsed: 2n,
  projectDailyUsed: 3n, projectWeeklyUsed: 4n, projectLifetimeUsed: 4n, projectDailyReservedWei: 15n,
  projectWeeklyReservedWei: 30n, globalDailyReservedWei: 25n, globalWeeklyReservedWei: 60n,
  globalLifetimeReservedWei: 60n, projectLifetimeLimit: 100n, globalLifetimeBudgetWei: 2000n,
  globalDailyBudgetWei: 500n, globalWeeklyBudgetWei: 1000n,
};
let stored: { sender: Hex; dataHash?: Hex } = { sender: zeroAddress };
let decision = 0;
let active = true;
let willing = true;
let published = 0n;
let pool = [2_000_000_000_000_000n, 4_000_000_000n, 0n];
let liveQuota = quota;
const project = { projectId: 'project-test', version: 1, policy: seedPolicy };
const tx = { ...seedTransaction, gasLimit: '200000', maxFeePerGas: '1000000000' };

beforeEach(() => {
  vi.resetAllMocks();
  active = true;
  willing = true;
  published = 0n;
  decision = 0;
  pool = [2_000_000_000_000_000n, 4_000_000_000n, 0n];
  stored = { sender: zeroAddress };
  liveQuota = quota;
  mocks.getChainId.mockResolvedValue(688689);
  mocks.getBlockNumber.mockResolvedValue(100n);
  mocks.getBlock.mockResolvedValue(block);
  mocks.getTransactionCount.mockResolvedValue(2);
  mocks.getGasPrice.mockResolvedValue(1_000_000_000n);
  mocks.estimateGas.mockResolvedValue(31_000n);
  mocks.waitForTransactionReceipt.mockResolvedValue({ status: 'success', transactionHash: txHash });
  mocks.readContract.mockImplementation(async ({ functionName }) => {
    switch (functionName) {
      case 'owner': return privateKeyToAccount(operatorKey).address;
      case 'supportsInterface': return true;
      case 'fixtureActive': return active;
      case 'fixtureVault': return pool;
      case 'preview': return [decision, 200_000_000_000_000n];
      case 'policy': return { version: published };
      case 'willPay': return willing;
      case 'quota': return liveQuota;
      case 'reservation': return stored;
      default: throw new Error('Unexpected mocked ABI call');
    }
  });
  mocks.writeContract.mockImplementation(async ({ functionName, args }) => {
    if (functionName === 'reserve') {
      const request = (args as [Hex, ReservationRequest])[1];
      stored = { ...request, dataHash: keccak256(request.data) };
    }
    if (functionName === 'publishPolicy') {
      mocks.getTransaction.mockResolvedValue({
        to: sponsor, input: encodeFunctionData({ abi: guardAbi, functionName: 'publishPolicy', args }),
      });
    }
    return txHash;
  });
});

describe('Atlantic service adapter', () => {
  it.each(['0', 'f'])('disables publication safely when the operator scalar is filled with %s', (digit) => {
    const chain = atlanticFromEnvironment({
      ...config, SPONSOROS_PROVISIONING: undefined, SPONSOROS_OPERATOR_PRIVATE_KEY: '0x' + digit.repeat(64),
    });
    expect(chain).toMatchObject({ enabled: false, policyPublication: false });
    expect(chain.blockers).toEqual([expect.stringContaining('operator signer'), expect.stringContaining('configuration')]);
  });

  it('checks the owner, interface and project allocation without native provisioning', async () => {
    const chain = atlanticFromEnvironment({ ...config, SPONSOROS_PROVISIONING: undefined, SPONSOROS_ISSUER_PRIVATE_KEY: undefined });
    expect(chain).toMatchObject({ enabled: false, policyPublication: true });
    await expect(chain.checkAllocation(project.projectId)).resolves.toEqual({ projectPaused: false });
    expect(mocks.readContract.mock.calls.map(([input]) => [input.functionName, input.blockNumber]))
      .toEqual([['owner', 98n], ['supportsInterface', 98n], ['quota', 98n]]);
    liveQuota = { ...quota, projectLifetimeLimit: 0n };
    await expect(chain.checkAllocation(project.projectId)).rejects.toMatchObject({ code: 'PROJECT_FUNDING_REQUIRED' });
    mocks.readContract.mockResolvedValueOnce(zeroAddress);
    await expect(chain.checkAllocation(project.projectId)).rejects.toMatchObject({ code: 'SPONSOR_OPERATOR_MISMATCH' });
    expect(mocks.writeContract).not.toHaveBeenCalled();
  });

  it('publishes and reads on-chain policy quota while keeping native operations unavailable', async () => {
    const chain = atlanticFromEnvironment({ ...config, SPONSOROS_PROVISIONING: undefined });
    await expect(chain.publish(project)).resolves.toEqual({ hash: txHash });
    await expect(chain.quotas(project)).resolves.toMatchObject({ source: 'onchain' });
    await expect(chain.preflight({ ...project, transaction: tx })).resolves.toMatchObject({ code: 'LIVE_UNAVAILABLE' });
    await expect(chain.reserve({ ...project, transaction: tx, requestId: 'disabled' })).rejects.toMatchObject({ code: 'LIVE_UNAVAILABLE' });
    await expect(chain.broadcast({ raw: '0x53', hash: txHash })).rejects.toMatchObject({ code: 'LIVE_UNAVAILABLE' });
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
    expect(mocks.sendRawTransaction).not.toHaveBeenCalled();
  });

  it('quotes, commits one on-chain reservation, and reconstructs the saved native envelope on retry', async () => {
    const chain = atlanticFromEnvironment(config);
    const input = { ...project, transaction: tx, requestId: 'idempotent' };
    await expect(chain.preflight(input)).resolves.toMatchObject({ eligible: true, evidence: { exposureWei: '200000000000000' } });
    const [first, duplicate] = await Promise.all([chain.reserve(input), chain.reserve(input)]);
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
    expect(first.transaction).toEqual(duplicate.transaction);
    expect(first.transaction).toMatchObject({ to: tx.to, nonce: '2', payer: sponsor, payerData: reservationKey(input.requestId) });
    expect(first.senderDigest).toBe(senderDigest(first.transaction));
    expect(first.reservationHash).toBe(txHash);
    await expect(chain.reserve({ ...input, version: 2 })).rejects.toMatchObject({ code: 'RESERVATION_CONFLICT' });
    mocks.getBlock.mockResolvedValueOnce({ ...block, timestamp: block.timestamp + 300n });
    await expect(chain.reserve(input)).rejects.toMatchObject({ code: 'RESERVATION_EXPIRED' });
  });

  it('guards local policy, activation, gas size, liquidity, fee cap, and authoritative quota', async () => {
    const chain = atlanticFromEnvironment(config);
    const input = { ...project, transaction: tx };
    await expect(chain.preflight({ ...input, transaction: { ...tx, value: '1' } })).resolves.toMatchObject({ code: 'NONZERO_VALUE' });
    active = false;
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'ACTIVATION_REQUIRED' });
    active = true;
    await expect(chain.preflight({ ...input, transaction: { ...tx, gasLimit: '21000' } })).resolves.toMatchObject({ code: 'GAS_TOO_LOW' });
    pool[2] = 1n;
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'POOL_UNAVAILABLE' });
    pool[2] = 0n;
    pool[1] = 1n;
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'FEE_CAP' });
    pool[1] = 4_000_000_000n;
    decision = 14;
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'WALLET_QUOTA' });
    await expect(chain.reserve({ ...input, requestId: 'limited' })).rejects.toMatchObject({ code: 'WALLET_QUOTA' });
    mocks.estimateGas.mockRejectedValueOnce(new ExecutionRevertedError({ message: 'Fixture reverted' }));
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'APP_REVERT' });
    mocks.estimateGas.mockRejectedValueOnce(new Error('Fixture RPC refused'));
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'SIMULATION_UNAVAILABLE' });
    mocks.getChainId.mockResolvedValueOnce(1);
    await expect(chain.preflight(input)).resolves.toMatchObject({ code: 'WRONG_CHAIN' });
    expect(mocks.writeContract).not.toHaveBeenCalled();
  });

  it('publishes versioned policy and confirms a pause on-chain', async () => {
    const chain = atlanticFromEnvironment(config);
    await expect(chain.publish(project)).resolves.toEqual({ hash: txHash });
    expect(mocks.writeContract.mock.calls[0]![0].args[0]).toBe(projectKey(project.projectId));
    await expect(chain.setPaused({ projectId: project.projectId, paused: true })).resolves.toEqual({ hash: txHash });
    await expect(chain.quotas(project)).resolves.toMatchObject({ source: 'onchain', used: { projectDaily: '3' }, remaining: { globalDailyWei: '475' } });
    mocks.waitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });
    await expect(chain.setPaused({ projectId: project.projectId, paused: false })).rejects.toMatchObject({ code: 'SPONSOR_WRITE_REVERTED' });
  });

  it('sends only the prepared typed hash and distinguishes uncertain transport from rejection', async () => {
    const chain = atlanticFromEnvironment(config);
    const key = privateKeyToAccount(senderKey);
    const prepared = await chain.reserve({ ...project, transaction: tx, requestId: 'broadcast-test' });
    const hex = await key.sign({ hash: prepared.senderDigest });
    const raw = encodeSignedTransaction(prepared.transaction, hex);
    const hash = transactionHash(raw);
    const signature = parseSignature(hex);
    if (signature.yParity !== 0 && signature.yParity !== 1) throw new Error('Invalid fixture signature');
    await expect(chain.assemble({ sender: key.address, transaction: prepared.transaction,
      signature: { r: signature.r, s: signature.s, yParity: signature.yParity } })).resolves.toEqual({ raw, hash });
    mocks.sendRawTransaction.mockResolvedValueOnce(hash);
    await expect(chain.broadcast({ raw, hash })).resolves.toBeUndefined();
    await expect(chain.broadcast({ raw: '0x02', hash })).rejects.toMatchObject({ code: 'INVALID_ENVELOPE' });
    willing = false;
    await expect(chain.broadcast({ raw, hash })).rejects.toMatchObject({ code: 'RESERVATION_UNAVAILABLE' });
    expect(mocks.sendRawTransaction).toHaveBeenCalledTimes(1);
    willing = true;
    mocks.sendRawTransaction.mockRejectedValueOnce(new BaseError('Sender error', { details: 'already known' }));
    await expect(chain.broadcast({ raw, hash })).rejects.toMatchObject({ code: 'BROADCAST_UNCERTAIN' });
    mocks.sendRawTransaction.mockRejectedValueOnce(new BaseError('Sender error', { details: 'sponsor rejected' }));
    await expect(chain.broadcast({ raw, hash })).rejects.toMatchObject({ code: 'RPC_REJECTED' });
    mocks.request.mockResolvedValue(null);
    await expect(chain.status(hash)).resolves.toBeNull();
  });

  it('recovers a confirmed publication only when its calldata matches the saved version', async () => {
    const chain = atlanticFromEnvironment(config);
    await chain.publish(project);
    const args = mocks.writeContract.mock.lastCall![0].args;
    published = 1n;
    mocks.getBlockNumber.mockResolvedValue(1250n);
    mocks.getLogs.mockImplementation(async ({ fromBlock, toBlock }) => {
      if (toBlock - fromBlock >= 100n) throw new Error('Atlantic limits the number of blocks per log request');
      return fromBlock <= 1129n && toBlock >= 1129n ? [{ transactionHash: txHash }] : [];
    });
    mocks.getTransaction.mockResolvedValue({ to: sponsor, input: encodeFunctionData({ abi: guardAbi, functionName: 'publishPolicy', args }) });
    await expect(chain.publish(project)).resolves.toEqual({ hash: txHash });
    expect(mocks.getLogs.mock.calls.map(([range]) => [range.fromBlock, range.toBlock])).toEqual([[1151n, 1250n], [1051n, 1150n]]);
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
    mocks.getTransaction.mockResolvedValue({ to: sponsor, input: '0x' });
    await expect(chain.publish(project)).rejects.toMatchObject({ code: 'PUBLICATION_MISMATCH' });
  });

  it('fails closed on a malformed provisioning descriptor', () => {
    expect(atlanticFromEnvironment({ ...config, SPONSOROS_PROVISIONING: '{}' })).toMatchObject({ enabled: false, policyPublication: true });
  });
});
