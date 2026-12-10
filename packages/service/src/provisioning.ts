import { parseAbiItem } from 'viem';
import type { AbiFunction, Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { z } from 'zod';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((value) => value.toLowerCase() as Address);
const key = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const uint = z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
const field = z.union([z.number().int().nonnegative(), z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)]);
const readSchema = z.object({ address, abi: z.string().min(1).max(1024) }).strict();
const descriptorSchema = z.object({
  source: z.url().startsWith('https://'),
  activation: readSchema.extend({ field: field.optional() }),
  vault: readSchema.extend({
    lockedField: field.optional(),
    maxFeeField: field.optional(),
    pendingWithdrawalField: field.optional(),
    minimumLockedBalanceWei: uint,
  }),
  settlementBasis: z.enum(['gasUsed', 'gasLimit']),
  authorizationGas: uint,
}).strict();

type ReadPoint = z.infer<typeof readSchema>;

export function parseReadBinding(point: ReadPoint) {
  const abi = parseAbiItem(point.abi);
  if (abi.type !== 'function' || !['view', 'pure'].includes(abi.stateMutability) ||
      abi.inputs.length !== 1 || abi.inputs[0]?.type !== 'address' || abi.outputs.length === 0) {
    throw new Error('A provisioning read must take one address and expose a view function result.');
  }
  return { address: point.address, abi: [abi] as readonly AbiFunction[], functionName: abi.name };
}

export function readField(value: unknown, name?: number | string): unknown {
  if (name === undefined) return value;
  if (value && typeof value === 'object' && Object.hasOwn(value, name)) {
    return (value as Record<string, unknown>)[name];
  }
  throw new Error('The verified provisioning result differs from its configured ABI.');
}

export function parseProvisioning(descriptor: string) {
  const config = descriptorSchema.parse(JSON.parse(descriptor));
  const authorizationGas = BigInt(config.authorizationGas);
  if (authorizationGas < 1n || authorizationGas > 5_000_000n) {
    throw new Error('Authorization gas must be a measured positive amount within the supported range.');
  }
  return {
    ...config,
    authorizationGas,
    activation: { ...parseReadBinding(config.activation), field: config.activation.field },
    vault: { ...parseReadBinding(config.vault), ...{
      lockedField: config.vault.lockedField,
      maxFeeField: config.vault.maxFeeField,
      pendingWithdrawalField: config.vault.pendingWithdrawalField,
      minimumLockedBalance: BigInt(config.vault.minimumLockedBalanceWei),
    } },
  };
}

export function parsePrivateKey(value: string | undefined): `0x${string}` {
  const parsed = key.parse(value) as `0x${string}`;
  try {
    privateKeyToAccount(parsed);
  } catch {
    throw new Error('A valid EVM private key is required.');
  }
  return parsed;
}

export function parseAddress(value: string | undefined): Address {
  const parsed = address.parse(value);
  if (BigInt(parsed) === 0n) throw new Error('A nonzero contract address is required.');
  return parsed;
}

export function parseAtlanticRpc(value: string | undefined): string {
  const url = new URL(value ?? '');
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('Provide an Atlantic HTTPS RPC URL.');
  }
  return url.href;
}

export function parseDedicatedRpc(value: string | undefined): string {
  const url = new URL(parseAtlanticRpc(value));
  if (url.hostname === 'dplabs-internal.com' || url.hostname.endsWith('.dplabs-internal.com')) {
    throw new Error('Provide a dedicated Atlantic HTTPS RPC URL.');
  }
  return url.href;
}
