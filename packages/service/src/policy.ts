import { z } from 'zod';
import type { Address, Hex, PreflightResult, QuotaLimits } from './chain.js';

const uint64 = (1n << 64n) - 1n;
const uint256 = (1n << 256n) - 1n;
const zeroAddress = '0x0000000000000000000000000000000000000000';

function decimal(max: bigint, min = 0n) {
  return z.string().refine(
    (value) => /^(0|[1-9][0-9]*)$/.test(value) && value.length <= 78 && BigInt(value) <= max && BigInt(value) >= min,
    { message: 'Expected an unsigned decimal string within the supported range' },
  );
}

export const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((value) => value.toLowerCase() as Address);
const nonzeroAddress = addressSchema.refine((value) => value !== zeroAddress, { message: 'Zero address is not allowed' });
const selectorSchema = z.string().regex(/^0x[0-9a-fA-F]{8}$/).transform((value) => value.toLowerCase() as Hex);
const countLimit = z.number().int().min(1).max(1_000_000_000);

export const policySchema = z.object({
  enabled: z.boolean(),
  allowAnyWallet: z.boolean(),
  wallets: z.array(nonzeroAddress).max(150),
  calls: z.array(z.object({ target: nonzeroAddress, selector: selectorSchema }).strict()).min(1).max(100),
  walletDailyLimit: countLimit,
  walletWeeklyLimit: countLimit,
  projectDailyLimit: countLimit,
  projectWeeklyLimit: countLimit,
  dailyBudgetWei: decimal(uint256, 1n),
  weeklyBudgetWei: decimal(uint256, 1n),
  maxGas: decimal(uint64, 21_000n),
  maxFeePerGasWei: decimal(uint64, 1n),
}).strict().superRefine((value, context) => {
  const issue = (key: keyof typeof value, message: string) => context.addIssue({ code: 'custom', path: [key], message });
  if (!value.allowAnyWallet && !value.wallets.length) issue('wallets', 'Select an eligible wallet or enable any wallet');
  if (new Set(value.wallets).size !== value.wallets.length) issue('wallets', 'Wallets must be unique');
  if (new Set(value.calls.map(({ target, selector }) => `${target}.${selector}`)).size !== value.calls.length) {
    issue('calls', 'Target and selector pairs must be unique');
  }
  if (value.walletWeeklyLimit < value.walletDailyLimit) issue('walletWeeklyLimit', 'Weekly limit must cover the daily limit');
  if (value.projectWeeklyLimit < value.projectDailyLimit) issue('projectWeeklyLimit', 'Weekly limit must cover the daily limit');
  if (/^[0-9]{1,78}$/.test(value.weeklyBudgetWei) && /^[0-9]{1,78}$/.test(value.dailyBudgetWei) &&
    BigInt(value.weeklyBudgetWei) < BigInt(value.dailyBudgetWei)) issue('weeklyBudgetWei', 'Weekly budget must cover the daily budget');
});

export const transactionSchema = z.object({
  sender: nonzeroAddress,
  to: nonzeroAddress,
  data: z.string().max(32_770).regex(/^0x(?:[0-9a-fA-F]{2}){4,}$/).transform((value) => value.toLowerCase() as Hex),
  value: decimal(uint256).default('0'),
  gasLimit: decimal(uint64, 21_000n).optional(),
  maxFeePerGas: decimal(uint64, 1n).optional(),
  maxPriorityFeePerGas: decimal(uint64).optional(),
}).strict().refine(
  (tx) => !tx.maxFeePerGas || !tx.maxPriorityFeePerGas ||
    (/^[0-9]{1,20}$/.test(tx.maxFeePerGas) && /^[0-9]{1,20}$/.test(tx.maxPriorityFeePerGas) && BigInt(tx.maxFeePerGas) >= BigInt(tx.maxPriorityFeePerGas)),
  { message: 'Priority fee must fit within max fee per gas', path: ['maxPriorityFeePerGas'] },
);

export type Policy = z.infer<typeof policySchema>;
export type Transaction = z.infer<typeof transactionSchema>;

const demoWallet = '0x0000000000000000000000000000000000000001';
const demoTarget = '0x0000000000000000000000000000000000000002';

export const seedPolicy: Policy = {
  enabled: true,
  allowAnyWallet: false,
  wallets: [demoWallet],
  calls: [{ target: demoTarget, selector: '0xcc10e252' }],
  walletDailyLimit: 5,
  walletWeeklyLimit: 15,
  projectDailyLimit: 20,
  projectWeeklyLimit: 100,
  dailyBudgetWei: '1000000000000000000',
  weeklyBudgetWei: '5000000000000000000',
  maxGas: '250000',
  maxFeePerGasWei: '5000000000',
};

export const seedTransaction: Transaction = {
  sender: demoWallet,
  to: demoTarget,
  data: '0xcc10e2520000000000000000000000000000000000000000000000000000000000000001',
  value: '0',
  gasLimit: '200000',
  maxFeePerGas: '1500000000',
  maxPriorityFeePerGas: '0',
};

export function policyLimits(policy: Policy): QuotaLimits {
  return {
    walletDaily: policy.walletDailyLimit,
    walletWeekly: policy.walletWeeklyLimit,
    projectDaily: policy.projectDailyLimit,
    projectWeekly: policy.projectWeeklyLimit,
    dailyBudgetWei: policy.dailyBudgetWei,
    weeklyBudgetWei: policy.weeklyBudgetWei,
    maxGas: policy.maxGas,
    maxFeePerGasWei: policy.maxFeePerGasWei,
  };
}

export interface Usage {
  walletDaily?: number;
  walletWeekly?: number;
  projectDaily?: number;
  projectWeekly?: number;
  projectDailyWei?: bigint;
  projectWeeklyWei?: bigint;
  globalRemainingWei?: bigint;
}

function reject(code: string, message: string): PreflightResult {
  return { eligible: false, code, message };
}

export function evaluatePolicy(policy: Policy, transaction: Transaction, usage: Usage = {}): PreflightResult {
  if (!policy.enabled) return reject('POLICY_DISABLED', 'This sponsorship policy is disabled.');
  if (!policy.allowAnyWallet && !policy.wallets.includes(transaction.sender)) return reject('INELIGIBLE_WALLET', 'The wallet is outside this policy.');
  const calls = policy.calls.filter((call) => call.target === transaction.to);
  if (!calls.length) return reject('UNSUPPORTED_CONTRACT', 'This contract is outside the allowlist.');
  if (!calls.some(({ selector }) => selector === transaction.data.slice(0, 10))) return reject('UNSUPPORTED_FUNCTION', 'This function is outside the contract allowlist.');
  if (BigInt(transaction.value) !== 0n) return reject('NONZERO_VALUE', 'The sponsor permits calls with zero value.');
  if (transaction.gasLimit && BigInt(transaction.gasLimit) > BigInt(policy.maxGas)) return reject('GAS_CAP', 'Gas limit exceeds the published policy cap.');
  if (transaction.maxFeePerGas && BigInt(transaction.maxFeePerGas) > BigInt(policy.maxFeePerGasWei)) return reject('FEE_CAP', 'Fee per gas exceeds the published policy cap.');
  if ((usage.walletDaily ?? 0) >= policy.walletDailyLimit || (usage.walletWeekly ?? 0) >= policy.walletWeeklyLimit) {
    return reject('WALLET_QUOTA', 'The wallet has reached its sponsorship quota.');
  }
  if ((usage.projectDaily ?? 0) >= policy.projectDailyLimit || (usage.projectWeekly ?? 0) >= policy.projectWeeklyLimit) {
    return reject('PROJECT_QUOTA', 'This project has reached its sponsorship quota.');
  }
  if (transaction.gasLimit && transaction.maxFeePerGas) {
    const exposure = BigInt(transaction.gasLimit) * BigInt(transaction.maxFeePerGas);
    if (BigInt(policy.dailyBudgetWei) < (usage.projectDailyWei ?? 0n) + exposure ||
        BigInt(policy.weeklyBudgetWei) < (usage.projectWeeklyWei ?? 0n) + exposure) {
      return reject('PROJECT_BUDGET', 'The maximum fee exceeds the project budget.');
    }
    if (usage.globalRemainingWei !== undefined && usage.globalRemainingWei < exposure) {
      return reject('GLOBAL_BUDGET', 'The maximum fee exceeds the sponsor’s global budget.');
    }
  }
  return { eligible: true, code: 'ELIGIBLE', message: 'This call matches the sponsorship policy.' };
}
