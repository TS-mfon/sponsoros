import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { encodeFunctionData, parseSignature } from 'viem';
import type { Address, Hex } from 'viem';
import { senderDigest, encodeSignedTransaction, transactionHash } from '@sponsoros/pharos-wire';
import { atlanticChainId, atlanticClients, createAtlanticAdapter } from '../packages/service/src/atlantic.js';
import { guardAbi, referenceAbi, projectKey, reservationKey, type ReservationRequest, type OnchainQuota } from '../packages/service/src/guard-abi.js';
import { parseAddress, parseDedicatedRpc, parsePrivateKey, parseProvisioning, readField } from '../packages/service/src/provisioning.js';
import type { ChainObservation, NativeTransaction, ProjectPolicy } from '../packages/service/src/chain.js';

const url = (hash: Hex) => 'https://atlantic.pharosscan.xyz/tx/' + hash;
const requirements = [
  'ATLANTIC_RPC_URL', 'SPONSOROS_PROVISIONING', 'SPONSOROS_OPERATOR_PRIVATE_KEY',
  'SPONSOROS_ISSUER_PRIVATE_KEY', 'SPONSOROS_SPONSOR_ADDRESS', 'SPONSOROS_REFERENCE_APP',
  'ATLANTIC_ACCOUNT_A_KEY', 'ATLANTIC_ACCOUNT_B_KEY', 'ATLANTIC_ACCOUNT_C_KEY', 'ATLANTIC_VERIFY_GAS_LIMIT',
] as const;
const env = process.env;
const missing = requirements.filter((name) => !env[name]);
const stringify = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? String(item) : item, 2);

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function verify() {
  if (missing.length) {
    console.error('Atlantic proof requires ' + missing.join(', ') + '.');
    process.exitCode = 2;
    return;
  }
  const rpc = parseDedicatedRpc(env.ATLANTIC_RPC_URL);
  const provisioning = parseProvisioning(env.SPONSOROS_PROVISIONING!);
  const sponsor = parseAddress(env.SPONSOROS_SPONSOR_ADDRESS);
  const target = parseAddress(env.SPONSOROS_REFERENCE_APP);
  const keys = { operator: parsePrivateKey(env.SPONSOROS_OPERATOR_PRIVATE_KEY), issuer: parsePrivateKey(env.SPONSOROS_ISSUER_PRIVATE_KEY) };
  const chain = createAtlanticAdapter({ url: rpc, sponsor, keys, provisioning });
  const { publicClient, wallet } = atlanticClients(rpc);
  const owner = wallet(keys.operator);
  const issuer = wallet(keys.issuer);
  const A = wallet(parsePrivateKey(env.ATLANTIC_ACCOUNT_A_KEY));
  const B = wallet(parsePrivateKey(env.ATLANTIC_ACCOUNT_B_KEY));
  const C = wallet(parsePrivateKey(env.ATLANTIC_ACCOUNT_C_KEY));
  const roles = { A: A.account.address, B: B.account.address, C: C.account.address };
  ensure(new Set(Object.values(roles)).size === 3, 'Use three distinct registered role wallets.');
  ensure(await publicClient.getChainId() === atlanticChainId, 'Use Atlantic chain ID 688689.');
  ensure((await publicClient.readContract({ address: sponsor, abi: guardAbi, functionName: 'owner' }) as string)
    .toLowerCase() === owner.account.address.toLowerCase(), 'Use your own QuotaGuard sponsor.');
  ensure((await publicClient.readContract({ address: sponsor, abi: guardAbi, functionName: 'issuer' }) as string)
    .toLowerCase() === issuer.account.address.toLowerCase(), 'Use the configured reservation issuer.');
  ensure(await publicClient.getCode({ address: target }), 'Deploy your PositiveCounter reference app first.');
  const { field, ...activation } = provisioning.activation;
  for (const sender of Object.values(roles)) {
    ensure(readField(await publicClient.readContract({ ...activation, args: [sender] }), field) === true, 'Activate each registered role.');
  }
  const { lockedField, maxFeeField, pendingWithdrawalField, minimumLockedBalance, ...vault } = provisioning.vault;
  const vaultState = await publicClient.readContract({ ...vault, args: [sponsor] });
  const locked = readField(vaultState, lockedField);
  ensure(typeof locked === 'bigint' && locked >= minimumLockedBalance, 'Fund the approved Sponsor Registry vault first.');
  if (pendingWithdrawalField !== undefined) ensure(readField(vaultState, pendingWithdrawalField) === 0n, 'Vault withdrawal is pending.');
  ensure(await publicClient.getBalance({ address: roles.C }) > 0n, 'Fund C with diagnostic gas.');
  const block = await publicClient.getBlock();
  const gasLimit = BigInt(env.ATLANTIC_VERIFY_GAS_LIMIT!);
  const fee = (block.baseFeePerGas ?? 0n) > (await publicClient.getGasPrice()) ? block.baseFeePerGas! : await publicClient.getGasPrice();
  ensure(gasLimit >= 21_000n && gasLimit < 20_000_000n && fee > 0n, 'Use verified gas and fee bounds.');
  if (maxFeeField !== undefined) ensure(fee <= (readField(vaultState, maxFeeField) as bigint), 'Current gas price is above the vault cap.');

  const projectId = randomUUID();
  const project = projectKey(projectId);
  const call = (value: bigint) => encodeFunctionData({ abi: referenceAbi, functionName: 'setPositive', args: [value] });
  const next: ProjectPolicy = { projectId, version: 1, policy: {
    enabled: true, allowAnyWallet: false, wallets: [roles.A.toLowerCase() as Address, roles.B.toLowerCase() as Address],
    calls: [{ target, selector: call(1n).slice(0, 10) as Hex }], walletDailyLimit: 1, walletWeeklyLimit: 1,
    projectDailyLimit: 2, projectWeeklyLimit: 2, dailyBudgetWei: String(2n * gasLimit * fee),
    weeklyBudgetWei: String(2n * gasLimit * fee), maxGas: String(gasLimit), maxFeePerGasWei: String(fee),
  } };
  const publish = await chain.publish(next);
  const quota = async (address: Address, blockNumber?: bigint) => publicClient.readContract({
    address: sponsor, abi: guardAbi, functionName: 'quota', args: [project, address], blockNumber,
  }) as Promise<OnchainQuota>;

  async function snapshot() {
    const point = await publicClient.getBlock();
    const state = await Promise.all(Object.entries(roles).map(async ([role, address]) => [role, {
      address, balanceWei: await publicClient.getBalance({ address, blockNumber: point.number }),
      quota: await quota(address, point.number),
    }]));
    return { blockNumber: point.number, blockHash: point.hash, roles: Object.fromEntries(state),
      lockedWei: readField(await publicClient.readContract({ ...vault, args: [sponsor], blockNumber: point.number }), lockedField) };
  }

  const evidence = {
    chainId: atlanticChainId, sponsor, referenceApp: target, projectId, roles, provisioningSource: provisioning.source,
    policy: next.policy, policyHash: publish.hash, initial: await snapshot(), cases: {} as Record<string, unknown>,
    final: null as unknown, complete: false,
  };
  const folder = new URL('../evidence/', import.meta.url);
  await mkdir(folder, { recursive: true });
  const file = new URL('atlantic-boundaries-' + projectId + '.json', folder);
  const save = () => writeFile(file, stringify(evidence) + '\n');
  await save();
  console.log('Recording evidence in ' + file.pathname);

  async function observe(hash: Hex): Promise<ChainObservation> {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const result = await chain.status(hash);
      if (result && result.status !== 'submitted') return result;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw new Error('No confirmed native receipt within the verification window.');
  }

  async function sendNative(name: string, account: typeof A, tx: NativeTransaction) {
    const signature = parseSignature(await account.account.sign({ hash: senderDigest(tx) }));
    ensure(signature.yParity === 0 || signature.yParity === 1, 'Invalid signer parity.');
    const raw = encodeSignedTransaction(tx, { r: signature.r, s: signature.s, yParity: signature.yParity });
    const hash = transactionHash(raw);
    evidence.cases[name] = { hash, explorerUrl: url(hash), pending: true };
    await save();
    await chain.broadcast({ hash, raw });
    const result = await observe(hash);
    evidence.cases[name] = { ...result, explorerUrl: url(hash) };
    await save();
    return result;
  }

  const ABefore = await quota(roles.A);
  const BBefore = await quota(roles.B);
  const start = await publicClient.getBlock();
  const expiry = ((start.timestamp / 86_400n) + 1n) * 86_400n;
  ensure(expiry - start.timestamp > 300n, 'Run the proof outside the final five minutes of a UTC day.');
  const reserved: ReservationRequest = {
    projectId: project, version: 1n, sender: roles.A,
    nonce: BigInt(await publicClient.getTransactionCount({ address: roles.A, blockTag: 'pending' })),
    target, value: 0n, data: call(0n), gasLimit, maxFeePerGas: fee, maxPriorityFeePerGas: 0n, expiresAt: start.timestamp + 240n,
  };
  const reserveId = reservationKey(projectId + '/application-revert');
  const issueHash = await issuer.writeContract({ address: sponsor, abi: guardAbi, functionName: 'reserve', args: [reserveId, reserved] });
  ensure((await publicClient.waitForTransactionReceipt({ hash: issueHash, confirmations: 3 })).status === 'success', 'A reservation failed.');
  evidence.cases.AReservation = { hash: issueHash, explorerUrl: url(issueHash) };
  await save();
  const AResult = await sendNative('AApplicationRevert', A, {
    chainId: atlanticChainId, nonce: String(reserved.nonce), to: target, value: '0', data: reserved.data,
    payer: sponsor, payerData: reserveId, gasLimit: String(gasLimit), maxFeePerGas: String(fee), maxPriorityFeePerGas: '0',
  });
  ensure(AResult.status === 'reverted', 'Expected A to be included and revert in the application.');
  ensure((await quota(roles.A)).walletDailyUsed === ABefore.walletDailyUsed + 1n, 'A must retain one committed slot.');

  const context = {
    chainId: BigInt(atlanticChainId), sender: roles.C,
    nonce: BigInt(await publicClient.getTransactionCount({ address: roles.C, blockTag: 'pending' })),
    gasLimit, maxFeePerGas: fee, maxPriorityFeePerGas: 0n, calls: [{ to: target, value: 0n, data: call(1n) }], payerData: '0x',
  } as const;
  const CBefore = await quota(roles.C);
  const decision = await publicClient.readContract({ account: C.account, address: sponsor, abi: guardAbi, functionName: 'willPay', args: [context] });
  ensure(decision === false, 'Only a valid on-chain reservation may authorize sponsor payment.');
  const CH = await C.writeContract({ address: sponsor, abi: guardAbi, functionName: 'willPay', args: [context] });
  const CReceipt = await publicClient.waitForTransactionReceipt({ hash: CH, confirmations: 3 });
  const CBlock = await publicClient.getBlock({ blockNumber: CReceipt.blockNumber });
  const CBalanceBefore = await publicClient.getBalance({ address: roles.C, blockNumber: CReceipt.blockNumber - 1n });
  const CBalanceAfter = await publicClient.getBalance({ address: roles.C, blockNumber: CReceipt.blockNumber });
  const CFee = CBlock.transactions.length === 1 && CBalanceBefore > CBalanceAfter ? CBalanceBefore - CBalanceAfter : undefined;
  evidence.cases.CDirectWillPay = { hash: CH, explorerUrl: url(CH), decision, receipt: CReceipt,
    senderBeforeWei: CBalanceBefore, senderAfterWei: CBalanceAfter, feeWei: CFee };
  await save();
  ensure(CReceipt.status === 'success', 'The direct diagnostic call must be included and return false.');
  ensure((await quota(roles.C)).walletDailyUsed === CBefore.walletDailyUsed, 'C direct call changed its quota.');
  ensure((await quota(roles.B)).walletDailyUsed === BBefore.walletDailyUsed, 'B quota changed before the control.');

  const prepared = await chain.reserve({ ...next, requestId: projectId + '/B-control', transaction: {
    sender: roles.B.toLowerCase() as Address, to: target, value: '0', data: call(1n),
    gasLimit: String(gasLimit), maxFeePerGas: String(fee), maxPriorityFeePerGas: '0',
  } });
  const BResult = await sendNative('BSuccessfulControl', B, prepared.transaction);
  ensure(BResult.status === 'confirmed', 'Expected a successful B control.');
  ensure(await publicClient.readContract({ address: target, abi: referenceAbi, functionName: 'values', args: [roles.B] }) === 1n,
    'The application must record B as the original sender.');
  evidence.final = await snapshot();
  const sponsorPaid = (observation: ChainObservation) => observation.feePayer?.toLowerCase() === sponsor &&
    observation.feeWei !== undefined && BigInt(observation.feeWei) > 0n;
  evidence.complete = Boolean(sponsorPaid(AResult) && sponsorPaid(BResult) && CFee);
  await save();
  if (!evidence.complete) {
    console.error('Confirmed receipts saved. Fee settlement is unresolved for at least one case.');
    process.exitCode = 3;
    return;
  }
  console.log('Confirmed and reconciled the A, C and B boundary transactions.');
}

verify().catch((error) => {
  // Viem transport errors can contain a credential-bearing endpoint.
  console.error('Atlantic verification halted:', error?.name ?? 'Unknown error');
  if (error?.constructor === Error) console.error(error.message);
  process.exitCode = 1;
});
