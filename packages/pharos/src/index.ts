import { isAddress, parseSignature } from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { normalizeTransaction, recoverSender, senderDigest } from "@sponsoros/pharos-wire";
import { SponsorOSError, invalidResponse, milliseconds, record, recoverable, requestJson, withRequestDetails } from "./transport.js";

export type { Address, Hex } from "viem";
export { SponsorOSError } from "./transport.js";

export interface NativeTransaction {
  chainId: number;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  to: Address | null;
  value: string;
  data: Hex;
  payer: Address;
  payerData: Hex;
  accessList?: readonly { address: Address; storageKeys: readonly Hex[] }[];
}

export interface SenderSigner {
  address: Address;
  signDigest(digest: Hex): Promise<Hex>;
}

export interface TransactionRequest {
  to: Address;
  data: Hex;
  value?: string;
  gasLimit?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
}

export interface SponsorshipInput {
  account: SenderSigner;
  transaction: TransactionRequest;
  idempotencyKey?: string;
}

export type EligibilityInput = Pick<SponsorshipInput, "transaction"> & { account: { address: Address } };
export type PreflightInput = Pick<SponsorshipInput, "transaction"> & { sender: Address };

export interface Eligibility {
  eligible: boolean;
  code: string;
  message: string;
  evidence?: Record<string, unknown>;
}

export interface Readiness {
  network: "pharos-atlantic";
  chainId: 688689;
  live: boolean;
  policyPublication?: boolean;
  operatorAvailable: boolean;
  blockers: string[];
}

export interface Project {
  id: string;
  name: string;
  description: string;
  dappUrl: string | null;
  archived: boolean;
  paused: boolean;
  liveSponsorship: boolean;
  activeVersion: number | null;
  createdAt: string;
  pendingPolicyVersion?: number | null;
  publicationRequestedAt?: string | null;
}

export interface Policy {
  enabled: boolean;
  allowAnyWallet: boolean;
  wallets: Address[];
  calls: { target: Address; selector: Hex }[];
  walletDailyLimit: number;
  walletWeeklyLimit: number;
  projectDailyLimit: number;
  projectWeeklyLimit: number;
  dailyBudgetWei: string;
  weeklyBudgetWei: string;
  maxGas: string;
  maxFeePerGasWei: string;
}

export interface PolicyVersion {
  version: number;
  policy: Policy;
  createdAt: string;
  activationHash: Hex | null;
  submissionHash?: Hex | null;
}

export interface PolicyPreview {
  mode: "draft";
  version: number;
  eligibility: Eligibility;
}

export interface Quota {
  source: "onchain" | "unavailable";
  paused: boolean;
  limits: {
    walletDaily: number;
    walletWeekly: number;
    projectDaily: number;
    projectWeekly: number;
    dailyBudgetWei: string;
    weeklyBudgetWei: string;
    maxGas: string;
    maxFeePerGasWei: string;
  } | null;
  used?: Record<string, number | string>;
  remaining?: Record<string, number | string>;
  window?: Record<string, number | string>;
  message?: string;
}

export interface SponsorshipIntent extends TransactionRequest {
  sender: Address;
  value: string;
}

export interface SponsorshipRequest {
  id: string;
  status: "preparing" | "prepared" | "submission_pending" | "submitted" | "confirmed" | "reverted" | "rejected" | "failed";
  projectId?: string;
  transaction?: SponsorshipIntent;
  hash?: Hex | null;
  explorerUrl?: string | null;
  feePayer?: Address | null;
  feeWei?: string | null;
  receipt?: Record<string, unknown> | null;
  settlement?: Record<string, unknown> | null;
  code?: string | null;
  message?: string | null;
  reservationHash?: Hex | null;
  createdAt?: string;
  updatedAt?: string;
  submittedAt?: string | null;
  confirmedAt?: string | null;
}

export interface SponsorOSOptions {
  baseUrl?: string;
  projectId: string;
  apiKey: string;
  network?: "pharos-atlantic";
  sponsorAddress?: Address;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
}

interface RequestOptions {
  payload?: object;
  idempotencyKey?: string;
  timeoutMs?: number;
  publicEndpoint?: boolean;
}

const chainId = 688689;
const terminalStatuses = new Set(["confirmed", "reverted", "rejected", "failed"]);
const requestStatuses = new Set(["preparing", "prepared", "submission_pending", "submitted", ...terminalStatuses]);
const maxUint64 = (1n << 64n) - 1n;
const maxUint256 = (1n << 256n) - 1n;
const zeroAddress = "0x0000000000000000000000000000000000000000";
const identifierPattern = /^[a-zA-Z0-9_-]{1,96}$/;
const atlanticExplorer = "https://atlantic.pharosscan.xyz/tx/";
const hostedOrigin = "https://sponsoros-lime.vercel.app";

function decimal(value: unknown, limit = maxUint256): value is string {
  return typeof value === "string" && value.length <= 78 && /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) <= limit;
}

function address(value: unknown): value is Address {
  return typeof value === "string" && isAddress(value, { strict: false }) && value.toLowerCase() !== zeroAddress;
}

function hash(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function callData(value: unknown): value is Hex {
  return typeof value === "string" && value.length <= 32_770 && /^0x(?:[0-9a-fA-F]{2}){4,}$/.test(value);
}

function gasTerms(gasLimit: unknown, maxFeePerGas: unknown, maxPriorityFeePerGas: unknown) {
  if (gasLimit !== undefined && (!decimal(gasLimit, maxUint64) || BigInt(gasLimit) < 21_000n)) return false;
  if (maxFeePerGas !== undefined && (!decimal(maxFeePerGas, maxUint64) || BigInt(maxFeePerGas) === 0n)) return false;
  return maxPriorityFeePerGas === undefined || (decimal(maxPriorityFeePerGas, maxUint64) &&
    (maxFeePerGas === undefined || BigInt(maxPriorityFeePerGas) <= BigInt(maxFeePerGas)));
}

function validIntent(value: unknown): value is SponsorshipIntent {
  return record(value) && address(value.sender) && address(value.to) && callData(value.data) && decimal(value.value) &&
    gasTerms(value.gasLimit, value.maxFeePerGas, value.maxPriorityFeePerGas);
}

function validStatusEvidence(value: Record<string, unknown>) {
  return (value.transaction === undefined || validIntent(value.transaction)) &&
    (value.explorerUrl == null || (hash(value.hash) && value.explorerUrl === atlanticExplorer + value.hash)) &&
    (value.reservationHash == null || hash(value.reservationHash)) &&
    [value.createdAt, value.updatedAt].every((date) => date === undefined || timestamp(date)) &&
    [value.submittedAt, value.confirmedAt].every((date) => date == null || timestamp(date));
}

function responseRequest(value: unknown, projectId: string, expectedId?: string): SponsorshipRequest {
  if (!record(value) || typeof value.id !== "string" || !identifierPattern.test(value.id) ||
      (value.projectId !== undefined && value.projectId !== projectId) ||
      (expectedId !== undefined && expectedId !== value.id) || typeof value.status !== "string" || !requestStatuses.has(value.status) ||
      (value.hash != null && !hash(value.hash)) || (value.feePayer != null && !address(value.feePayer)) ||
      (value.feeWei != null && !decimal(value.feeWei)) || (value.receipt != null && !record(value.receipt)) ||
      (value.settlement != null && !record(value.settlement)) || (value.code != null && typeof value.code !== "string") ||
      (value.message != null && typeof value.message !== "string") || !validStatusEvidence(value)) invalidResponse("sponsorship request data");
  return value as unknown as SponsorshipRequest;
}

function responseEligibility(value: unknown): Eligibility {
  if (!record(value) || typeof value.eligible !== "boolean" || typeof value.code !== "string" || typeof value.message !== "string" ||
      (value.evidence !== undefined && !record(value.evidence))) invalidResponse("eligibility data");
  return value as unknown as Eligibility;
}

function versionNumber(value: unknown): value is number {
  return integer(value, 1, 2_147_483_647);
}

function validPolicy(value: unknown): value is Policy {
  return record(value) && typeof value.enabled === "boolean" && typeof value.allowAnyWallet === "boolean" &&
    Array.isArray(value.wallets) && value.wallets.every(address) &&
    Array.isArray(value.calls) && value.calls.every((call) => record(call) && address(call.target) &&
      typeof call.selector === "string" && /^0x[0-9a-f]{8}$/i.test(call.selector)) &&
    [value.walletDailyLimit, value.walletWeeklyLimit, value.projectDailyLimit, value.projectWeeklyLimit]
      .every((limit) => integer(limit, 1, 1_000_000_000)) &&
    decimal(value.dailyBudgetWei) && decimal(value.weeklyBudgetWei) &&
    decimal(value.maxGas, maxUint64) && decimal(value.maxFeePerGasWei, maxUint64);
}

function validPolicyVersion(value: unknown): value is PolicyVersion {
  return record(value) && versionNumber(value.version) && validPolicy(value.policy) &&
    timestamp(value.createdAt) && (value.activationHash === null || hash(value.activationHash)) &&
    (value.submissionHash == null || hash(value.submissionHash));
}

function identifier(value: string, label: string): string {
  if (typeof value !== "string" || !identifierPattern.test(value)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Invalid " + label + ".");
  }
  return value;
}

function serviceUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SponsorOSError("INVALID_CONFIGURATION", "Provide a valid HTTPS service URL or a loopback HTTP URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.hash || url.search) {
    throw new SponsorOSError("INVALID_CONFIGURATION", "Provide an HTTPS service URL or a loopback HTTP URL.");
  }
  return url.href.replace(/\/$/, "");
}

function callFor(input: EligibilityInput): SponsorshipIntent {
  const sender = input?.account?.address;
  const { to, data, value = "0", gasLimit, maxFeePerGas, maxPriorityFeePerGas } = input?.transaction ?? {};
  if (!address(sender) || !address(to) || !callData(data)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Sender, target and call data must be valid.");
  }
  if (!decimal(value) || !gasTerms(gasLimit, maxFeePerGas, maxPriorityFeePerGas)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Transaction gas and values must be valid unsigned decimal strings.");
  }
  return { to, data, value, gasLimit, maxFeePerGas, maxPriorityFeePerGas, sender };
}

function withSenderAddress(input: PreflightInput): EligibilityInput {
  return { account: { address: input?.sender }, transaction: input?.transaction };
}

function verifiedEnvelope(prepared: Record<string, unknown>, request: ReturnType<typeof callFor>, payer?: Address) {
  if (!record(prepared.transaction) || !hash(prepared.senderDigest)) invalidResponse("native transaction data");
  let transaction: NativeTransaction;
  try {
    transaction = normalizeTransaction(prepared.transaction as unknown as NativeTransaction);
  } catch {
    throw new SponsorOSError("UNEXPECTED_ENVELOPE", "The prepared native transaction is malformed.");
  }
  const sameTerms = (["gasLimit", "maxFeePerGas", "maxPriorityFeePerGas"] as const)
    .every((term) => request[term] === undefined || request[term] === transaction[term]);
  const envelopeMatches = transaction.chainId === chainId && transaction.to === request.to.toLowerCase() &&
    transaction.value === request.value && transaction.data === request.data.toLowerCase() &&
    (!payer || payer.toLowerCase() === transaction.payer) && !transaction.accessList?.length && sameTerms &&
    BigInt(transaction.gasLimit) >= 21_000n && BigInt(transaction.maxFeePerGas) > 0n;
  const digest = senderDigest(transaction);
  if (!envelopeMatches || digest.toLowerCase() !== prepared.senderDigest.toLowerCase()) {
    throw new SponsorOSError("UNEXPECTED_ENVELOPE", "The prepared transaction differs from the requested call or signing digest.");
  }
  return { transaction, digest };
}

export function createLocalSigner(privateKey: Hex): SenderSigner {
  if (typeof privateKey !== "string" || !/^0x[\da-fA-F]{64}$/.test(privateKey)) {
    throw new SponsorOSError("INVALID_SIGNER", "A 32-byte hex private key is required.");
  }
  try {
    const account = privateKeyToAccount(privateKey);
    return { address: account.address, signDigest: (hash) => account.sign({ hash }) };
  } catch {
    throw new SponsorOSError("INVALID_SIGNER", "The private key is outside the supported signing range.");
  }
}

async function signEnvelope(account: SenderSigner, envelope: ReturnType<typeof verifiedEnvelope>, sender: Address) {
  let signed: Hex;
  try {
    signed = await account.signDigest(envelope.digest);
  } catch (error) {
    if (error instanceof SponsorOSError) throw error;
    throw new SponsorOSError("SIGNING_FAILED", "The sender could not sign the prepared sponsorship request.");
  }
  try {
    const signature = parseSignature(signed);
    const recovered = await recoverSender(envelope.transaction, signed);
    if (recovered.toLowerCase() !== sender.toLowerCase()) throw new Error("Wrong signer");
    return { r: signature.r, s: signature.s, yParity: signature.yParity };
  } catch {
    throw new SponsorOSError("INVALID_SIGNATURE", "The signature does not match the sender and native digest.");
  }
}

export class SponsorOS {
  readonly network = "pharos-atlantic";
  readonly projectId: string;
  readonly project = { get: this.getProject.bind(this) } as const;
  readonly policies = {
    list: this.listPolicies.bind(this),
    preview: (version: number, input: PreflightInput) => this.previewPolicy(version, withSenderAddress(input)),
  } as const;
  readonly sponsorship = {
    check: (input: PreflightInput) => this.checkEligibility(withSenderAddress(input)),
    send: this.sponsor.bind(this),
  } as const;
  readonly requests = {
    get: this.getTransaction.bind(this),
    wait: this.waitForConfirmation.bind(this),
  } as const;
  readonly quotas = { get: this.getQuota.bind(this) } as const;
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #sponsorAddress: Address | undefined;
  readonly #requestTimeoutMs: number;

  constructor(options: SponsorOSOptions) {
    if (!options || (options.network !== undefined && options.network !== this.network) ||
        typeof options.apiKey !== "string" || !/^[\x21-\x7e]+$/.test(options.apiKey)) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "Provide a Pharos Atlantic network and a project API key.");
    }
    if (options.sponsorAddress && !address(options.sponsorAddress)) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "The sponsor address is invalid.");
    }
    const requestTimeoutMs = options.requestTimeoutMs ?? 60_000;
    if (!milliseconds(requestTimeoutMs)) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "The request timeout must be a positive millisecond integer.");
    }
    this.projectId = identifier(options.projectId, "project ID");
    this.#baseUrl = serviceUrl(options.baseUrl === undefined ? hostedOrigin : options.baseUrl) + "/api/v1";
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#sponsorAddress = options.sponsorAddress;
    this.#requestTimeoutMs = requestTimeoutMs;
  }

  async getReadiness(): Promise<Readiness> {
    const reply = await this.#request("/readiness", { publicEndpoint: true });
    if (reply.network !== this.network || reply.chainId !== chainId || typeof reply.live !== "boolean" ||
        (reply.policyPublication !== undefined && typeof reply.policyPublication !== "boolean") ||
        typeof reply.operatorAvailable !== "boolean" || !Array.isArray(reply.blockers) ||
        !reply.blockers.every((blocker) => typeof blocker === "string")) invalidResponse("deployment readiness");
    return reply as unknown as Readiness;
  }

  async getProject(): Promise<Project> {
    const { project } = await this.#request("");
    if (!record(project) || project.id !== this.projectId || typeof project.name !== "string" ||
        typeof project.description !== "string" || (project.dappUrl !== null && typeof project.dappUrl !== "string") ||
        typeof project.archived !== "boolean" || typeof project.paused !== "boolean" || typeof project.liveSponsorship !== "boolean" ||
        (project.activeVersion !== null && !versionNumber(project.activeVersion)) || !timestamp(project.createdAt) ||
        (project.pendingPolicyVersion != null && !versionNumber(project.pendingPolicyVersion)) ||
        (project.publicationRequestedAt != null && !timestamp(project.publicationRequestedAt))) invalidResponse("project data");
    return project as unknown as Project;
  }

  async listPolicies(): Promise<PolicyVersion[]> {
    const { policies } = await this.#request("/policies");
    if (!Array.isArray(policies) || !policies.every(validPolicyVersion)) invalidResponse("policy versions");
    return policies;
  }

  async previewPolicy(version: number, input: EligibilityInput): Promise<PolicyPreview> {
    if (!versionNumber(version)) throw new SponsorOSError("INVALID_ARGUMENT", "Provide a valid policy version.");
    const reply = await this.#request("/policies/" + version + "/preview", { payload: { transaction: callFor(input) } });
    if (reply.mode !== "draft" || reply.version !== version) invalidResponse("policy preview");
    return { mode: reply.mode, version, eligibility: responseEligibility(reply.eligibility) };
  }

  async checkEligibility(input: EligibilityInput): Promise<Eligibility> {
    const reply = await this.#request("/eligibility", { payload: { transaction: callFor(input) } });
    return responseEligibility(reply.eligibility ?? reply);
  }

  async sponsor(input: SponsorshipInput): Promise<SponsorshipRequest> {
    const transaction = callFor(input);
    if (typeof input.account.signDigest !== "function") {
      throw new SponsorOSError("INVALID_SIGNER", "Sponsorship requires a sender digest signer.");
    }
    const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new SponsorOSError("INVALID_ARGUMENT", "An idempotency key must contain 8 to 128 supported header characters.");
    }
    let requestId: string | undefined;
    try {
      const prepared = await this.#prepare(transaction, idempotencyKey);
      const request = responseRequest(prepared.request, this.projectId);
      requestId = request.id;
      if (terminalStatuses.has(request.status) || request.status === "submitted" || request.status === "submission_pending") return request;
      if (request.status === "preparing") throw new SponsorOSError("PREPARATION_PENDING", "Retry sponsorship with the same idempotency key.");
      const envelope = verifiedEnvelope(prepared, transaction, this.#sponsorAddress);
      const signature = await signEnvelope(input.account, envelope, transaction.sender);
      return await this.#submit(request.id, signature);
    } catch (error) {
      if (error instanceof SponsorOSError) throw withRequestDetails(error, idempotencyKey, requestId);
      throw error;
    }
  }

  async #prepare(transaction: SponsorshipIntent, idempotencyKey: string) {
    const prepare = () => this.#request("/requests", { payload: { transaction }, idempotencyKey });
    try {
      return await prepare();
    } catch (error) {
      if (!recoverable(error)) throw error;
      return prepare();
    }
  }

  async #submit(requestId: string, signature: Awaited<ReturnType<typeof signEnvelope>>) {
    const submit = async () => responseRequest((await this.#request("/requests/" + requestId + "/signature", {
      payload: { signature },
    })).request, this.projectId, requestId);
    try {
      return await submit();
    } catch (error) {
      if (!recoverable(error)) throw error;
      const stored = await this.#getTransaction(requestId);
      return stored.status === "prepared" ? submit() : stored;
    }
  }

  async getTransaction(requestId: string): Promise<SponsorshipRequest> {
    return this.#getTransaction(identifier(requestId, "sponsorship request ID"));
  }

  async #getTransaction(requestId: string, timeoutMs?: number): Promise<SponsorshipRequest> {
    const reply = await this.#request("/requests/" + requestId, { timeoutMs });
    return responseRequest(reply.request, this.projectId, requestId);
  }

  async getQuota(wallet?: Address): Promise<Quota> {
    if (wallet !== undefined && !address(wallet)) {
      throw new SponsorOSError("INVALID_ARGUMENT", "Wallet address is invalid.");
    }
    const reply = await this.#request("/quotas" + (wallet ? "?wallet=" + wallet : ""));
    const quota = reply.quotas ?? reply;
    if (!record(quota) || (quota.source !== "onchain" && quota.source !== "unavailable") || typeof quota.paused !== "boolean" ||
        (quota.message !== undefined && typeof quota.message !== "string")) invalidResponse("quota data");
    const limits = quota.limits;
    const limitFields = ["walletDaily", "walletWeekly", "projectDaily", "projectWeekly"];
    const weiFields = ["dailyBudgetWei", "weeklyBudgetWei", "maxGas", "maxFeePerGasWei"];
    if ((limits !== null || quota.source === "onchain") && (!record(limits) ||
      !limitFields.every((key) => integer(limits[key], 0)) ||
      !weiFields.every((key) => decimal(limits[key])))) invalidResponse("quota limits");
    for (const field of [quota.used, quota.remaining, quota.window]) {
      if (field !== undefined && (!record(field) ||
        Object.values(field).some((value) => typeof value !== "string" && typeof value !== "number"))) invalidResponse("quota counters");
    }
    return quota as unknown as Quota;
  }

  async waitForConfirmation(requestId: string, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<SponsorshipRequest> {
    identifier(requestId, "sponsorship request ID");
    const timeout = options.timeoutMs ?? 90_000;
    const interval = options.intervalMs ?? 2_000;
    if (![timeout, interval].every(milliseconds)) {
      throw new SponsorOSError("INVALID_ARGUMENT", "Polling timeouts and intervals must be positive millisecond integers.");
    }
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      try {
        const request = await this.#getTransaction(requestId, Math.max(1, Math.ceil(deadline - performance.now())));
        if (terminalStatuses.has(request.status)) return request;
      } catch (error) {
        if (!recoverable(error)) throw error;
      }
      const delay = Math.min(interval, deadline - performance.now());
      if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
    throw new SponsorOSError("CONFIRMATION_TIMEOUT", "The confirmation deadline elapsed. Query status again using the same ID.", undefined, { requestId });
  }

  #request(path: string, { payload, idempotencyKey, timeoutMs, publicEndpoint }: RequestOptions = {}): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (!publicEndpoint) headers.authorization = "Bearer " + this.#apiKey;
    if (payload) headers["content-type"] = "application/json";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const prefix = publicEndpoint ? "" : "/projects/" + this.projectId;
    return requestJson(this.#fetch, this.#baseUrl + prefix + path, {
      method: payload ? "POST" : "GET",
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
    }, Math.min(timeoutMs ?? this.#requestTimeoutMs, this.#requestTimeoutMs));
  }
}
