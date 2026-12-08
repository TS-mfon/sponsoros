import { keccak256, parseAbi, toHex } from 'viem';
import type { Abi, Address, Hex } from 'viem';

const policy = '(uint64 version,bool enabled,bool allowAnyWallet,uint64 walletDaily,uint64 walletWeekly,uint64 projectDaily,uint64 projectWeekly,uint256 dailyBudgetWei,uint256 weeklyBudgetWei,uint64 maxGas,uint64 maxFeePerGasWei)';
const reservationPrefix = 'bytes32 projectId,uint64 version,address sender,uint64 nonce,address target,uint256 value';
const reservationSuffix = 'uint64 gasLimit,uint64 maxFeePerGas,uint64 maxPriorityFeePerGas,uint64 expiresAt';
const request = '(' + reservationPrefix + ',bytes data,' + reservationSuffix + ')';
const quota = '(bool globalPaused,bool projectPaused,uint64 day,uint64 week,uint64 walletDailyUsed,uint64 walletWeeklyUsed,uint64 projectDailyUsed,uint64 projectWeeklyUsed,uint64 projectLifetimeUsed,uint256 projectDailyReservedWei,uint256 projectWeeklyReservedWei,uint256 globalDailyReservedWei,uint256 globalWeeklyReservedWei,uint256 globalLifetimeReservedWei,uint64 projectLifetimeLimit,uint256 globalLifetimeBudgetWei,uint256 globalDailyBudgetWei,uint256 globalWeeklyBudgetWei)';

export const guardAbi: Abi = parseAbi([
  'function issuer() view returns (address)',
  'function owner() view returns (address)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
  'function policy(bytes32 projectId) view returns (' + policy + ')',
  'function publishPolicy(bytes32 projectId,' + policy + ' next,address[] wallets,(address target,bytes4 selector)[] rules)',
  'function setProjectPaused(bytes32 projectId,bool paused)',
  'function setGlobalPaused(bool paused)',
  'function setProjectLifetimeLimit(bytes32 projectId,uint64 limit)',
  'function setGlobalLifetimeBudget(uint256 budget)',
  'function reserve(bytes32 id,' + request + ' reservationRequest)',
  'function preview(' + request + ' reservationRequest) view returns (uint8 decision,uint256 exposureWei)',
  'function reservation(bytes32 id) view returns ((' + reservationPrefix + ',bytes32 dataHash,' + reservationSuffix + '))',
  'function quota(bytes32 projectId,address wallet) view returns (' + quota + ')',
  'function willPay((uint256 chainId,address sender,uint64 nonce,uint64 gasLimit,uint256 maxFeePerGas,uint256 maxPriorityFeePerGas,(address to,uint256 value,bytes data)[] calls,bytes payerData) ctx) view returns (bool)',
  'event ReservationCreated(bytes32 indexed id,bytes32 indexed projectId,address indexed sender,uint64 nonce,uint256 exposureWei,uint64 expiresAt)',
]);

export const referenceAbi = parseAbi([
  'function setPositive(uint256 value)',
  'function values(address account) view returns (uint256)',
  'event PositiveSet(address indexed sender,uint256 value)',
]);

export interface ReservationRequest {
  projectId: Hex;
  version: bigint;
  sender: Address;
  nonce: bigint;
  target: Address;
  value: bigint;
  data: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  expiresAt: bigint;
}
export type StoredReservation = Omit<ReservationRequest, 'data'> & { dataHash: Hex };

export interface OnchainQuota {
  globalPaused: boolean;
  projectPaused: boolean;
  day: bigint;
  week: bigint;
  walletDailyUsed: bigint;
  walletWeeklyUsed: bigint;
  projectDailyUsed: bigint;
  projectWeeklyUsed: bigint;
  projectLifetimeUsed: bigint;
  projectDailyReservedWei: bigint;
  projectWeeklyReservedWei: bigint;
  globalDailyReservedWei: bigint;
  globalWeeklyReservedWei: bigint;
  globalLifetimeReservedWei: bigint;
  projectLifetimeLimit: bigint;
  globalLifetimeBudgetWei: bigint;
  globalDailyBudgetWei: bigint;
  globalWeeklyBudgetWei: bigint;
}

export function projectKey(id: string): Hex {
  return keccak256(toHex('SponsorOS/project/' + id));
}
export function reservationKey(id: string): Hex {
  return keccak256(toHex('SponsorOS/reservation/' + id));
}

const decisions = [
  ['ELIGIBLE', 'The on-chain sponsor can reserve the requested allowance.'],
  ['GLOBAL_PAUSED', 'The sponsor has paused live sponsorship.'],
  ['PROJECT_PAUSED', 'This project has paused sponsorship.'],
  ['UNKNOWN_POLICY', 'This project has no published on-chain policy.'],
  ['POLICY_DISABLED', 'The on-chain policy is disabled.'],
  ['POLICY_VERSION_MISMATCH', 'The policy version changed. Refresh the project and retry.'],
  ['INELIGIBLE_WALLET', 'The wallet is outside the on-chain allowlist.'],
  ['UNSUPPORTED_CONTRACT', 'The target is outside the on-chain allowlist.'],
  ['UNSUPPORTED_FUNCTION', 'The function is outside the on-chain allowlist.'],
  ['NONZERO_VALUE', 'The sponsor permits calls with zero value.'],
  ['GAS_CAP', 'The gas limit exceeds the on-chain gas allowance.'],
  ['FEE_CAP', 'The fee exceeds the on-chain fee allowance.'],
  ['QUOTE_EXPIRED', 'The current quota window is closing. Retry shortly.'],
  ['NONCE_RESERVED', 'This sender already has an unexpired reservation for that nonce.'],
  ['WALLET_QUOTA', 'The wallet has reached its daily limit.'],
  ['WALLET_QUOTA', 'The wallet has reached its weekly limit.'],
  ['PROJECT_QUOTA', 'The project has reached its daily limit.'],
  ['PROJECT_QUOTA', 'The project has reached its weekly limit.'],
  ['PROJECT_QUOTA', 'The project has reached its lifetime limit.'],
  ['PROJECT_BUDGET', 'The fee exposure exceeds the daily project budget.'],
  ['PROJECT_BUDGET', 'The fee exposure exceeds the weekly project budget.'],
  ['GLOBAL_BUDGET', 'The fee exposure exceeds the daily sponsor budget.'],
  ['GLOBAL_BUDGET', 'The fee exposure exceeds the weekly sponsor budget.'],
  ['GLOBAL_BUDGET', 'The fee exposure exceeds the lifetime sponsor budget.'],
] as const;

export function decisionFor(code: number, exposure: bigint) {
  const [name, message] = decisions[code] ?? ['INVALID_SPONSOR_REPLY', 'The sponsor returned an unknown decision.'];
  return { eligible: code === 0, code: name, message, evidence: { exposureWei: exposure.toString() } };
}
