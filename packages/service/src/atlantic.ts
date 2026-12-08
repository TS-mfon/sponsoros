import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, ExecutionRevertedError,
  BaseError, http, keccak256, parseAbiItem, parseSignature, zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { decodeSignedTransaction, encodeSignedTransaction, recoverSender, senderDigest, transactionHash } from '@sponsoros/pharos-wire';
import type { NativeTransaction, SenderSignature, ChainAdapter, ProjectPolicy, PreflightResult, QuotaSnapshot } from './chain.js';
import { ServiceError } from './chain.js';
import { evaluatePolicy, policyLimits, type Transaction } from './policy.js';
import { parseAddress, parseDedicatedRpc, parsePrivateKey, parseProvisioning, readField } from './provisioning.js';
import { guardAbi, referenceAbi, projectKey, reservationKey, decisionFor, type OnchainQuota, type ReservationRequest, type StoredReservation } from './guard-abi.js';
import { observeAtlantic } from './settlement.js';

export const atlanticChainId = 688689;
const nextUtcDay = (timestamp: bigint) => ((timestamp / 86_400n) + 1n) * 86_400n;
const policyPublished = parseAbiItem('event PolicyPublished(bytes32 indexed projectId,uint64 indexed version,bool enabled)');

type Keys = { issuer: Hex; operator: Hex };
type Options = {
  url: string; sponsor: Address; keys: Keys; provisioning: ReturnType<typeof parseProvisioning>;
  demo?: { projectId: string; privateKey: Hex; target: Address };
};

export function atlanticClients(url: string) {
  const chain = defineChain({
    id: atlanticChainId, name: 'Pharos Atlantic Testnet',
    nativeCurrency: { name: 'PHRS', symbol: 'PHRS', decimals: 18 },
    rpcUrls: { default: { http: [url] } },
    blockExplorers: { default: { name: 'PharosScan', url: 'https://atlantic.pharosscan.xyz' } },
  });
  const transport = http(url, { timeout: 10_000, retryCount: 1 });
  return {
    publicClient: createPublicClient({ chain, transport }),
    wallet: (key: Hex) => createWalletClient({ chain, transport, account: privateKeyToAccount(key) }),
  };
}

export async function assembleNative(input: { transaction: NativeTransaction; signature: SenderSignature; sender: Address }) {
  const { transaction, signature, sender } = input;
  try {
    if (transaction.chainId !== atlanticChainId || (await recoverSender(transaction, signature)).toLowerCase() !== sender.toLowerCase()) {
      throw new Error('Envelope sender does not match');
    }
    const raw = encodeSignedTransaction(transaction, signature);
    return { raw, hash: transactionHash(raw) };
  } catch {
    throw new ServiceError(422, 'SIGNER_MISMATCH', 'The signature must recover to the sender of the prepared Atlantic transaction.');
  }
}

function wire(sponsor: Address, input: ReservationRequest, id: Hex): NativeTransaction {
  return {
    chainId: atlanticChainId, payer: sponsor, payerData: id, to: input.target, data: input.data,
    nonce: String(input.nonce), value: String(input.value), gasLimit: String(input.gasLimit),
    maxFeePerGas: String(input.maxFeePerGas), maxPriorityFeePerGas: String(input.maxPriorityFeePerGas),
  };
}

const min = (a: bigint, b: bigint) => a < b ? a : b;
const max = (a: bigint, b: bigint) => a > b ? a : b;
const unused = (limit: bigint, used: bigint) => String(max(limit - used, 0n));

export function quotaView(next: ProjectPolicy, state: OnchainQuota): QuotaSnapshot {
  const limits = policyLimits(next.policy);
  return {
    source: 'onchain', paused: state.globalPaused || state.projectPaused, limits,
    window: { day: String(state.day), week: String(state.week) },
    used: {
      walletDaily: String(state.walletDailyUsed), walletWeekly: String(state.walletWeeklyUsed),
      projectDaily: String(state.projectDailyUsed), projectWeekly: String(state.projectWeeklyUsed),
      projectLifetime: String(state.projectLifetimeUsed),
      projectDailyWei: String(state.projectDailyReservedWei), projectWeeklyWei: String(state.projectWeeklyReservedWei),
      globalDailyWei: String(state.globalDailyReservedWei), globalWeeklyWei: String(state.globalWeeklyReservedWei),
      globalLifetimeWei: String(state.globalLifetimeReservedWei),
    },
    remaining: {
      walletDaily: unused(BigInt(limits.walletDaily), state.walletDailyUsed),
      walletWeekly: unused(BigInt(limits.walletWeekly), state.walletWeeklyUsed),
      projectDaily: unused(BigInt(limits.projectDaily), state.projectDailyUsed),
      projectWeekly: unused(BigInt(limits.projectWeekly), state.projectWeeklyUsed),
      projectDailyWei: unused(BigInt(limits.dailyBudgetWei), state.projectDailyReservedWei),
      projectWeeklyWei: unused(BigInt(limits.weeklyBudgetWei), state.projectWeeklyReservedWei),
      globalDailyWei: unused(state.globalDailyBudgetWei, state.globalDailyReservedWei),
      globalWeeklyWei: unused(state.globalWeeklyBudgetWei, state.globalWeeklyReservedWei),
    },
  };
}

export function createAtlanticAdapter(options: Options): ChainAdapter {
  const { sponsor, provisioning, demo } = options;
  const { publicClient: client, wallet } = atlanticClients(options.url);
  const operator = wallet(options.keys.operator);
  const issuer = wallet(options.keys.issuer);
  const demoAccount = demo ? privateKeyToAccount(demo.privateKey) : undefined;
  const demoTransaction: Transaction | undefined = demo && demoAccount ? {
    sender: demoAccount.address.toLowerCase() as Address,
    to: demo.target,
    data: encodeFunctionData({ abi: referenceAbi, functionName: 'setPositive', args: [1n] }),
    value: '0',
  } : undefined;
  let writes: Promise<unknown> = Promise.resolve();

  async function assertAtlantic() {
    if (await client.getChainId() !== atlanticChainId) {
      throw new ServiceError(503, 'WRONG_CHAIN', 'Configure a dedicated RPC for Pharos Atlantic chain ID 688689.');
    }
  }

  const callGuard = (functionName: string, args: readonly unknown[], blockNumber?: bigint) => client.readContract({
    address: sponsor, abi: guardAbi, functionName, args, blockNumber,
  });

  async function vault(payer: Address, blockNumber?: bigint) {
    const { lockedField, maxFeeField, pendingWithdrawalField, minimumLockedBalance, ...binding } = provisioning.vault;
    const result = await client.readContract({ ...binding, args: [payer], blockNumber });
    const locked = readField(result, lockedField);
    const maxFee = maxFeeField === undefined ? undefined : readField(result, maxFeeField);
    const withdrawal = pendingWithdrawalField === undefined ? undefined : readField(result, pendingWithdrawalField);
    if (typeof locked !== 'bigint' || (maxFee !== undefined && typeof maxFee !== 'bigint') ||
        (withdrawal !== undefined && typeof withdrawal !== 'bigint')) {
      throw new ServiceError(503, 'VAULT_ABI_MISMATCH', 'The configured vault read differs from its verified ABI.');
    }
    return { locked, maxFee, withdrawal, minimumLockedBalance };
  }

  async function checkActivation(sender: Address) {
    const { field, ...binding } = provisioning.activation;
    const active = readField(await client.readContract({ ...binding, args: [sender] }), field);
    if (typeof active !== 'boolean') {
      throw new ServiceError(503, 'ACTIVATION_ABI_MISMATCH', 'The configured activation read must return a boolean.');
    }
    if (!active) throw new ServiceError(422, 'ACTIVATION_REQUIRED', 'Activate the sender once using the Pharos instructions.');
  }

  function ensureDemoPolicy(next: ProjectPolicy) {
    if (!demoTransaction || next.projectId !== demo?.projectId) return;
    const policy = next.policy;
    if (policy.allowAnyWallet || policy.wallets.length !== 1 || policy.wallets[0] !== demoTransaction.sender ||
        policy.calls.length !== 1 || policy.calls[0]?.target !== demoTransaction.to ||
        policy.calls[0]?.selector !== demoTransaction.data.slice(0, 10) || policy.projectDailyLimit > 20) {
      throw new ServiceError(422, 'DEMO_POLICY_SCOPE', 'The public project must use the fixed demo wallet and call with at most 20 reservations per day.');
    }
  }

  async function quote(input: ProjectPolicy & { transaction: Transaction }): Promise<ReservationRequest> {
    ensureDemoPolicy(input);
    const { transaction, policy } = input;
    const local = evaluatePolicy(policy, transaction);
    if (!local.eligible) throw new ServiceError(422, local.code, local.message);
    await assertAtlantic();
    await checkActivation(transaction.sender);
    const [block, pool, nonce, gasPrice] = await Promise.all([
      client.getBlock({ blockTag: 'latest' }), vault(sponsor),
      client.getTransactionCount({ address: transaction.sender, blockTag: 'pending' }), client.getGasPrice(),
    ]);
    if (pool.locked < pool.minimumLockedBalance || (pool.withdrawal ?? 0n) > 0n) {
      throw new ServiceError(422, 'POOL_UNAVAILABLE', 'The sponsor vault is below its funding requirement or has a pending withdrawal.');
    }
    let appGas: bigint;
    try {
      appGas = await client.estimateGas({ account: transaction.sender, to: transaction.to, data: transaction.data, value: 0n });
    } catch (error) {
      if (error instanceof BaseError && error.walk((cause) => cause instanceof ExecutionRevertedError) instanceof ExecutionRevertedError) {
        throw new ServiceError(422, 'APP_REVERT', 'Atlantic simulation reverted for the original sender.');
      }
      throw new ServiceError(503, 'SIMULATION_UNAVAILABLE', 'Atlantic could not estimate the application call.');
    }
    const gasFloor = (appGas * 120n + 99n) / 100n + provisioning.authorizationGas;
    const gasLimit = transaction.gasLimit ? BigInt(transaction.gasLimit) : gasFloor;
    if (gasLimit < gasFloor) throw new ServiceError(422, 'GAS_TOO_LOW', 'Gas limit is below the buffered application and authorization estimate.');
    if (gasLimit > BigInt(policy.maxGas)) throw new ServiceError(422, 'GAS_CAP', 'The required gas does not fit the on-chain policy.');
    const maxPriorityFeePerGas = BigInt(transaction.maxPriorityFeePerGas ?? '0');
    const estimatedFee = max(gasPrice, (block.baseFeePerGas ?? 0n) + maxPriorityFeePerGas);
    const maxFeePerGas = BigInt(transaction.maxFeePerGas ?? estimatedFee);
    const cap = min(pool.maxFee ?? BigInt(policy.maxFeePerGasWei), BigInt(policy.maxFeePerGasWei));
    if (maxFeePerGas > cap || maxFeePerGas < estimatedFee) {
      throw new ServiceError(422, 'FEE_CAP', 'The current fee does not fit the requested fee and sponsor limits.');
    }
    if (pool.locked < gasLimit * maxFeePerGas) throw new ServiceError(422, 'POOL_UNAVAILABLE', 'The sponsor vault cannot cover the maximum fee.');
    return {
      projectId: projectKey(input.projectId), version: BigInt(input.version), sender: transaction.sender,
      nonce: BigInt(nonce), target: transaction.to, value: 0n, data: transaction.data,
      gasLimit, maxFeePerGas, maxPriorityFeePerGas, expiresAt: min(block.timestamp + 240n, nextUtcDay(block.timestamp)),
    };
  }

  async function preview(request: ReservationRequest) {
    const [decision, exposure] = await callGuard('preview', [request]) as readonly [number, bigint];
    return decisionFor(decision, exposure);
  }

  function schedule<T>(task: () => Promise<T>): Promise<T> {
    const next = writes.then(task);
    writes = next.catch(() => undefined);
    return next;
  }

  async function write(signer: typeof issuer, name: string, args: readonly unknown[]) {
    await assertAtlantic();
    const hash = await signer.writeContract({ address: sponsor, abi: guardAbi, functionName: name, args });
    const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 3, timeout: 45_000 });
    if (receipt.status !== 'success') throw new ServiceError(409, 'SPONSOR_WRITE_REVERTED', 'The confirmed on-chain policy or reservation write reverted.', { hash });
    return { hash };
  }

  async function publishPolicy(key: Hex, version: bigint, args: readonly unknown[]) {
    const current = await callGuard('policy', [key]) as { version: bigint };
    if (current.version < version) return write(operator, 'publishPolicy', args);
    if (current.version > version) throw new ServiceError(409, 'POLICY_SUPERSEDED', 'A newer version is already active on-chain.');
    const head = await client.getBlockNumber({ cacheTime: 0 });
    const [event] = await client.getLogs({
      address: sponsor, event: policyPublished, args: { projectId: key, version },
      fromBlock: max(head - 2_000n, 0n), toBlock: head, strict: true,
    });
    if (!event?.transactionHash) {
      throw new ServiceError(503, 'PUBLICATION_EVIDENCE_UNAVAILABLE', 'The version exists on-chain. Recover its publication evidence or activate a new version.');
    }
    const hash = event.transactionHash;
    const tx = await client.getTransaction({ hash });
    const expected = encodeFunctionData({ abi: guardAbi, functionName: 'publishPolicy', args });
    if (tx.to?.toLowerCase() !== sponsor.toLowerCase() || tx.input.toLowerCase() !== expected.toLowerCase()) {
      throw new ServiceError(409, 'PUBLICATION_MISMATCH', 'The on-chain publication differs from this saved version.');
    }
    const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 3, timeout: 45_000 });
    if (receipt.status !== 'success') throw new ServiceError(409, 'SPONSOR_WRITE_REVERTED', 'The policy publication reverted.');
    return { hash };
  }

  async function assertReservation(tx: NativeTransaction, sender: Address) {
    if (tx.chainId !== atlanticChainId || !tx.to || tx.payer.toLowerCase() !== sponsor.toLowerCase()) {
      throw new ServiceError(422, 'INVALID_ENVELOPE', 'The prepared transaction must target a contract and use this sponsor.');
    }
    const willing = await client.readContract({
      account: sender, address: sponsor, abi: guardAbi, functionName: 'willPay', args: [{
        chainId: BigInt(tx.chainId), sender, nonce: BigInt(tx.nonce), gasLimit: BigInt(tx.gasLimit),
        maxFeePerGas: BigInt(tx.maxFeePerGas), maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
        calls: [{ to: tx.to, value: BigInt(tx.value), data: tx.data }], payerData: tx.payerData,
      }],
    });
    if (willing !== true) throw new ServiceError(409, 'RESERVATION_UNAVAILABLE', 'The sponsor reservation is expired, paused or superseded.');
  }

  async function previousReservation(id: Hex, input: ProjectPolicy & { transaction: Transaction }) {
    const saved = await callGuard('reservation', [id]) as StoredReservation;
    if (saved.sender.toLowerCase() === zeroAddress) return;
    if (saved.projectId !== projectKey(input.projectId) || saved.version !== BigInt(input.version) ||
        saved.sender.toLowerCase() !== input.transaction.sender || saved.target.toLowerCase() !== input.transaction.to ||
        saved.value !== BigInt(input.transaction.value) || saved.dataHash !== keccak256(input.transaction.data)) {
      throw new ServiceError(409, 'RESERVATION_CONFLICT', 'The previous on-chain reservation belongs to different terms.');
    }
    if ((await client.getBlock()).timestamp >= saved.expiresAt) {
      throw new ServiceError(409, 'RESERVATION_EXPIRED', 'The reservation expired. Prepare a new request with a new idempotency key.');
    }
    const head = await client.getBlockNumber({ cacheTime: 0 });
    const confirmed = head >= 2n ? await callGuard('reservation', [id], head - 2n) as StoredReservation : undefined;
    if (!confirmed || confirmed.sender.toLowerCase() === zeroAddress) {
      throw new ServiceError(503, 'RESERVATION_PENDING', 'The previous on-chain reservation is awaiting confirmation. Retry the original request.');
    }
    return wire(sponsor, { ...saved, data: input.transaction.data }, id);
  }

  return {
    enabled: true,
    demoProjectId: demo?.projectId,
    demoTransaction,
    async publish(next) {
      ensureDemoPolicy(next);
      return schedule(async () => {
        await assertAtlantic();
        const policy = next.policy;
        const key = projectKey(next.projectId);
        const version = BigInt(next.version);
        const args = [key, {
          version, enabled: policy.enabled, allowAnyWallet: policy.allowAnyWallet,
          walletDaily: BigInt(policy.walletDailyLimit), walletWeekly: BigInt(policy.walletWeeklyLimit),
          projectDaily: BigInt(policy.projectDailyLimit), projectWeekly: BigInt(policy.projectWeeklyLimit),
          dailyBudgetWei: BigInt(policy.dailyBudgetWei), weeklyBudgetWei: BigInt(policy.weeklyBudgetWei),
          maxGas: BigInt(policy.maxGas), maxFeePerGasWei: BigInt(policy.maxFeePerGasWei),
        }, policy.wallets, policy.calls];
        if (next.projectId === demo?.projectId) {
          const state = await callGuard('quota', [key, demoTransaction!.sender]) as OnchainQuota;
          if (state.projectLifetimeLimit === 0n || state.projectLifetimeLimit > 100n) {
            await write(operator, 'setProjectLifetimeLimit', [key, 100n]);
          }
        }
        return publishPolicy(key, version, args);
      });
    },
    setPaused: ({ projectId, paused }) => schedule(() => write(operator, 'setProjectPaused', [projectKey(projectId), paused])),
    async quotas(input) {
      await assertAtlantic();
      const snapshot = await callGuard('quota', [projectKey(input.projectId), input.wallet ?? zeroAddress]) as OnchainQuota;
      return quotaView(input, snapshot);
    },
    async preflight(input): Promise<PreflightResult> {
      try {
        return await preview(await quote(input));
      } catch (error) {
        if (error instanceof ServiceError) return { eligible: false, code: error.code, message: error.message };
        throw new ServiceError(503, 'LIVE_RPC_UNAVAILABLE', 'Atlantic could not complete the preflight check.');
      }
    },
    reserve(input) {
      return schedule(async () => {
        await assertAtlantic();
        const id = reservationKey(input.requestId);
        const existing = await previousReservation(id, input);
        if (existing) return { transaction: existing, senderDigest: senderDigest(existing) };
        const request = await quote(input);
        if (demo && input.projectId === demo.projectId) {
          const state = await callGuard('quota', [request.projectId, request.sender]) as OnchainQuota;
          if (state.projectLifetimeLimit === 0n || state.projectLifetimeLimit > 100n || request.data !== demoTransaction!.data) {
            throw new ServiceError(503, 'DEMO_BOUNDS_UNAVAILABLE', 'The public demo needs its fixed on-chain limits.');
          }
        }
        const decision = await preview(request);
        if (!decision.eligible) throw new ServiceError(422, decision.code, decision.message, decision.evidence);
        const result = await write(issuer, 'reserve', [id, request]);
        const transaction = wire(sponsor, request, id);
        return { transaction, senderDigest: senderDigest(transaction), reservationHash: result.hash };
      });
    },
    async assemble(input) {
      const signed = await assembleNative(input);
      await assertAtlantic();
      await assertReservation(input.transaction, input.sender);
      return signed;
    },
    async broadcast({ raw, hash }) {
      await assertAtlantic();
      if (!raw.startsWith('0x53') || transactionHash(raw) !== hash) {
        throw new ServiceError(422, 'INVALID_ENVELOPE', 'The submitted envelope must match the prepared native hash.');
      }
      let decoded: ReturnType<typeof decodeSignedTransaction>;
      let sender: Address;
      try {
        decoded = decodeSignedTransaction(raw);
        sender = await recoverSender(decoded.transaction, decoded.signature);
      } catch {
        throw new ServiceError(422, 'INVALID_ENVELOPE', 'The submitted native envelope is invalid.');
      }
      await assertReservation(decoded.transaction, sender);
      try {
        const sent = await client.sendRawTransaction({ serializedTransaction: raw });
        if (sent !== hash) throw new Error('Unexpected transaction hash');
      } catch (error) {
        const reason = error instanceof BaseError ? error.details : '';
        if (/nonce too low|already known|known transaction|timeout/i.test(reason)) {
          throw new ServiceError(503, 'BROADCAST_UNCERTAIN', 'Atlantic may already have this signed transaction.');
        }
        if (/sponsor.+reject|payer.+(reject|invalid)|insufficient funds|intrinsic gas/i.test(reason)) {
          throw new ServiceError(422, 'RPC_REJECTED', 'Atlantic rejected the native transaction before returning a receipt.');
        }
        throw new ServiceError(503, 'BROADCAST_UNCERTAIN', 'Retry the same signed transaction after checking its hash.');
      }
    },
    status(hash) {
      return observeAtlantic({
        raw: (method, txHash) => client.request({ method, params: [txHash] }) as Promise<Record<string, unknown> | null>,
        head: () => client.getBlockNumber({ cacheTime: 0 }),
        async block(blockNumber) {
          return client.getBlock({ blockNumber });
        },
        balance: (address, blockNumber) => client.getBalance({ address, blockNumber }),
        locked: async (payer, blockNumber) => (await vault(payer, blockNumber)).locked,
      }, hash, provisioning.settlementBasis);
    },
    demoSign: demoAccount ? async ({ senderDigest: hash }) => {
      const { r, s, yParity } = parseSignature(await demoAccount.sign({ hash }));
      if (yParity !== 0 && yParity !== 1) throw new Error('Invalid demo signer parity');
      return { r, s, yParity };
    } : undefined,
  };
}

function offline(blockers: string[]): ChainAdapter {
  const unavailable = async () => {
    throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Atlantic sponsorship provisioning is incomplete.');
  };
  return {
    enabled: false, blockers, publish: unavailable, setPaused: unavailable, reserve: unavailable,
    broadcast: unavailable, assemble: assembleNative,
    preflight: async () => ({ eligible: false, code: 'LIVE_UNAVAILABLE', message: 'Atlantic sponsorship provisioning is incomplete.' }),
    quotas: async ({ policy }) => ({ source: 'unavailable', paused: false, limits: policyLimits(policy), message: blockers.join(' ') }),
    status: async () => null,
  };
}

export function atlanticFromEnvironment(env: NodeJS.ProcessEnv = process.env): ChainAdapter {
  const configuration = [
    ['ATLANTIC_RPC_URL', 'Configure a dedicated Atlantic RPC.'],
    ['SPONSOROS_PROVISIONING', 'Provide the organizer-verified activation, registry and settlement configuration.'],
    ['SPONSOROS_SPONSOR_ADDRESS', 'Deploy and fund the QuotaGuard sponsor.'],
    ['SPONSOROS_ISSUER_PRIVATE_KEY', 'Configure a server-side reservation issuer.'],
    ['SPONSOROS_OPERATOR_PRIVATE_KEY', 'Configure a server-side chain operator.'],
  ] as const;
  const missing = configuration.filter(([name]) => !env[name]).map(([, description]) => description);
  if (missing.length) return offline(missing);
  try {
    const demo = env.SPONSOROS_DEMO_PROJECT_ID && env.SPONSOROS_REFERENCE_APP && env.SPONSOROS_DEMO_PRIVATE_KEY ? {
      projectId: env.SPONSOROS_DEMO_PROJECT_ID,
      privateKey: parsePrivateKey(env.SPONSOROS_DEMO_PRIVATE_KEY),
      target: parseAddress(env.SPONSOROS_REFERENCE_APP),
    } : undefined;
    return createAtlanticAdapter({
      url: parseDedicatedRpc(env.ATLANTIC_RPC_URL),
      sponsor: parseAddress(env.SPONSOROS_SPONSOR_ADDRESS),
      provisioning: parseProvisioning(env.SPONSOROS_PROVISIONING!),
      keys: {
        issuer: parsePrivateKey(env.SPONSOROS_ISSUER_PRIVATE_KEY), operator: parsePrivateKey(env.SPONSOROS_OPERATOR_PRIVATE_KEY),
      }, demo,
    });
  } catch {
    return offline(['Check the dedicated RPC, provisioning descriptor, contract address and server signer settings.']);
  }
}
