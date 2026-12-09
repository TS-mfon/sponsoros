import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { senderDigest } from '@sponsoros/pharos-wire';
import { assembleNative, atlanticFromEnvironment } from '../src/atlantic.js';
import { parseAtlanticRpc, parseDedicatedRpc, parseProvisioning } from '../src/provisioning.js';
import { observeAtlantic } from '../src/settlement.js';
import type { SettlementReader } from '../src/settlement.js';
import type { NativeTransaction } from '../src/chain.js';
import { parseSignature } from 'viem';

const hash = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const blockHash = ('0x' + 'b'.repeat(64)) as `0x${string}`;
const payer = '0x0000000000000000000000000000000000000011';
const sender = '0x0000000000000000000000000000000000000022';
const result = {
  hash, type: '0x53', from: sender, payer, value: '0x0', gas: '0x64',
};
const receipt = {
  transactionHash: hash, blockHash, blockNumber: '0x123', status: '0x1', gasUsed: '0x28', effectiveGasPrice: '0x2', payer,
};

function reader(transaction = result, observedReceipt: Record<string, unknown> | null = receipt): SettlementReader {
  return {
    raw: async (method) => method === 'eth_getTransactionByHash' ? transaction : observedReceipt,
    head: async () => 0x125n,
    block: async () => ({ hash: blockHash, timestamp: 1780000000n, transactions: [hash] }),
    balance: async () => 500n,
    locked: async (_address, block) => block === 0x123n ? 20n : 100n,
  };
}

describe('Atlantic wire and observation', () => {
  it('accepts only a signature from the prepared sender', async () => {
    const signer = privateKeyToAccount(generatePrivateKey());
    const tx: NativeTransaction = {
      chainId: 688689, to: payer, data: '0x12345678', value: '0', payer, payerData: '0x',
      nonce: '2', gasLimit: '80000', maxFeePerGas: '1000000000', maxPriorityFeePerGas: '0',
    };
    const { r, s, yParity } = parseSignature(await signer.sign({ hash: senderDigest(tx) }));
    if (yParity !== 0 && yParity !== 1) throw new Error('Invalid signature parity');
    const input = { transaction: tx, signature: { r, s, yParity }, sender: signer.address } as const;
    await expect(assembleNative(input)).resolves.toMatchObject({ raw: expect.stringMatching(/^0x53/), hash: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    await expect(assembleNative({ ...input, sender })).rejects.toMatchObject({ code: 'SIGNER_MISMATCH' });
  });

  it('requires an independently supplied provisioning descriptor', async () => {
    const disabled = atlanticFromEnvironment({});
    expect(disabled.enabled).toBe(false);
    expect(disabled.blockers?.length).toBe(5);
    await expect(disabled.broadcast({ raw: '0x', hash })).rejects.toMatchObject({ code: 'LIVE_UNAVAILABLE' });
    expect(() => parseDedicatedRpc('https://atlantic.dplabs-internal.com')).toThrow();
    expect(() => parseProvisioning(JSON.stringify({
      source: 'https://example.test/readme', authorizationGas: '12000', settlementBasis: 'gasUsed',
      activation: { address: payer, abi: 'function mutate(address) returns (bool)' },
      vault: { address: payer, abi: 'function locked(address) view returns (uint256)', minimumLockedBalanceWei: '1' },
    }))).toThrow();
  });

  it('accepts the official public Atlantic endpoint for the hosted adapter and deployment', () => {
    const publicRpc = 'https://atlantic.dplabs-internal.com';
    expect(parseAtlanticRpc(publicRpc)).toBe(publicRpc + '/');
    expect(() => parseAtlanticRpc('http://atlantic.dplabs-internal.com')).toThrow();
    expect(() => parseAtlanticRpc('https://user:secret@atlantic.dplabs-internal.com')).toThrow();
    expect(() => parseDedicatedRpc(publicRpc)).toThrow();
    expect(atlanticFromEnvironment({ ATLANTIC_RPC_URL: publicRpc }).blockers).not.toContain('Configure an Atlantic HTTPS RPC.');
  });

  it('assigns fees only after the native receipt, balance and vault agree', async () => {
    await expect(observeAtlantic(reader(), hash, 'gasUsed')).resolves.toMatchObject({
      status: 'confirmed', feePayer: payer, feeWei: '80', settlement: { kind: 'isolated-sponsor-settlement' },
    });
    await expect(observeAtlantic(reader(result, { ...receipt, status: '0x0' }), hash, 'gasUsed')).resolves.toMatchObject({
      status: 'reverted', feeWei: '80',
    });
    const unresolved = await observeAtlantic(reader(), hash, 'gasLimit');
    expect(unresolved).toMatchObject({ status: 'confirmed' });
    expect(unresolved?.feeWei).toBeUndefined();
  });

  it('separates an attributed included rejection and an ambiguous receipt', async () => {
    const selfPaid = reader(result, { ...receipt, status: '0x0', payer: sender });
    selfPaid.balance = async (_address, block) => block === 0x123n ? 420n : 500n;
    await expect(observeAtlantic(selfPaid, hash, 'gasUsed')).resolves.toMatchObject({
      status: 'rejected', feePayer: sender, feeWei: '80', settlement: { kind: 'isolated-sender-balance' },
    });
    const shared = reader();
    shared.block = async () => ({ hash: blockHash, timestamp: 1780000000n, transactions: [hash, blockHash] });
    expect((await observeAtlantic(shared, hash, 'gasUsed'))?.feeWei).toBeUndefined();
  });

  it('waits for the canonical confirmation window and leaves missing receipts pending', async () => {
    const pending = reader(result, null);
    expect((await observeAtlantic(pending, hash, 'gasUsed'))?.status).toBe('submitted');
    const short = reader();
    short.head = async () => 0x124n;
    expect((await observeAtlantic(short, hash, 'gasUsed'))?.status).toBe('submitted');
    short.head = async () => 0x126n;
    short.block = async () => ({ hash, timestamp: 1780000000n, transactions: [hash] });
    expect((await observeAtlantic(short, hash, 'gasUsed'))?.status).toBe('submitted');
    await expect(observeAtlantic(reader({ ...result, type: '0x2' }), hash, 'gasUsed')).rejects.toThrow(/native transaction/);
  });
});
