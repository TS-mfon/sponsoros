import type { Policy, Transaction } from './policy.js';

export type Hex = `0x${string}`;
export type Address = `0x${string}`;

export interface NativeTransaction {
  chainId: number;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  to: Address | null;
  value: string;
  data: Hex;
  accessList?: readonly { address: Address; storageKeys: readonly Hex[] }[];
  payer: Address;
  payerData: Hex;
}

export interface SenderSignature {
  r: Hex;
  s: Hex;
  yParity: 0 | 1;
}

export interface ProjectPolicy {
  projectId: string;
  version: number;
  policy: Policy;
}

export interface PreflightResult {
  eligible: boolean;
  code: string;
  message: string;
  evidence?: Record<string, unknown>;
}

export interface QuotaLimits {
  walletDaily: number;
  walletWeekly: number;
  projectDaily: number;
  projectWeekly: number;
  dailyBudgetWei: string;
  weeklyBudgetWei: string;
  maxGas: string;
  maxFeePerGasWei: string;
}

export interface QuotaSnapshot {
  source: 'onchain' | 'unavailable';
  paused: boolean;
  limits: QuotaLimits;
  used?: Record<string, number | string>;
  remaining?: Record<string, number | string>;
  window?: Record<string, number | string>;
  message?: string;
}

export interface ChainObservation {
  status: 'submitted' | 'confirmed' | 'reverted' | 'rejected';
  hash: Hex;
  confirmedAt?: string;
  receipt?: Record<string, unknown>;
  feePayer?: Address;
  feeWei?: string;
  settlement?: Record<string, unknown>;
  code?: string;
  message?: string;
}

export interface PolicyPublicationInput extends ProjectPolicy {
  submittedHash?: Hex;
  onSubmitted?: (hash: Hex) => Promise<void>;
}

export interface ChainAdapter {
  readonly enabled: boolean;
  readonly policyPublication: boolean;
  readonly blockers?: string[];
  checkAllocation(projectId: string): Promise<{ projectPaused: boolean }>;
  publish(input: PolicyPublicationInput): Promise<{ hash: Hex }>;
  setPaused(input: { projectId: string; paused: boolean; confirmationTimeoutMs?: number }): Promise<{ hash: Hex }>;
  preflight(input: ProjectPolicy & { transaction: Transaction }): Promise<PreflightResult>;
  quotas(input: ProjectPolicy & { wallet?: Address }): Promise<QuotaSnapshot>;
  reserve(input: ProjectPolicy & { requestId: string; transaction: Transaction }): Promise<{
    transaction: NativeTransaction;
    senderDigest: Hex;
    reservationHash?: Hex;
  }>;
  assemble(input: { transaction: NativeTransaction; signature: SenderSignature; sender: Address }): Promise<{ hash: Hex; raw: Hex }>;
  broadcast(input: { hash: Hex; raw: Hex }): Promise<void>;
  status(hash: Hex): Promise<ChainObservation | null>;
}

export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'ServiceError';
  }
}
