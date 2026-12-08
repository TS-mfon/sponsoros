import { isAddress, parseSignature } from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { normalizeTransaction, recoverSender, senderDigest } from "@sponsoros/pharos-wire";

export type { Address, Hex } from "viem";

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

export interface Eligibility {
  eligible: boolean;
  code: string;
  message: string;
  evidence?: Record<string, unknown>;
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

export interface SponsorshipRequest {
  id: string;
  status: "preparing" | "prepared" | "submission_pending" | "submitted" | "confirmed" | "reverted" | "rejected" | "failed";
  hash?: Hex | null;
  feePayer?: Address | null;
  feeWei?: string | null;
  receipt?: Record<string, unknown> | null;
  settlement?: Record<string, unknown> | null;
  code?: string | null;
  message?: string | null;
}

export interface SponsorOSOptions {
  baseUrl: string;
  projectId: string;
  apiKey: string;
  network: "pharos-atlantic";
  sponsorAddress?: Address;
  fetch?: typeof fetch;
}

export class SponsorOSError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number, readonly details?: unknown) {
    super(message);
    this.name = "SponsorOSError";
  }
}

const chainId = 688689;
const terminalStatuses = new Set(["confirmed", "reverted", "rejected", "failed"]);
const requestStatuses = new Set(["preparing", "prepared", "submission_pending", "submitted", ...terminalStatuses]);
const recoverableCodes = new Set(["NETWORK_ERROR", "REQUEST_TIMEOUT", "RESERVATION_PENDING", "BROADCAST_UNCERTAIN", "LIVE_RPC_UNAVAILABLE"]);
const maxUint64 = (1n << 64n) - 1n;
const maxUint256 = (1n << 256n) - 1n;
const zeroAddress = "0x0000000000000000000000000000000000000000";
const identifierPattern = /^[a-zA-Z0-9_-]{1,96}$/;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function decimal(value: unknown, limit = maxUint256): value is string {
  return typeof value === "string" && value.length <= 78 && /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) <= limit;
}

function address(value: unknown): value is Address {
  return typeof value === "string" && isAddress(value, { strict: false }) && value.toLowerCase() !== zeroAddress;
}

function hash(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function invalidResponse(field: string): never {
  throw new SponsorOSError("INVALID_RESPONSE", "The service returned invalid " + field + ".");
}

function responseRequest(value: unknown, expectedId?: string): SponsorshipRequest {
  if (!record(value) || typeof value.id !== "string" || !identifierPattern.test(value.id) ||
      (expectedId !== undefined && expectedId !== value.id) || typeof value.status !== "string" || !requestStatuses.has(value.status) ||
      (value.hash != null && !hash(value.hash)) || (value.feePayer != null && !address(value.feePayer)) ||
      (value.feeWei != null && !decimal(value.feeWei)) || (value.receipt != null && !record(value.receipt)) ||
      (value.settlement != null && !record(value.settlement)) || (value.code != null && typeof value.code !== "string") ||
      (value.message != null && typeof value.message !== "string")) invalidResponse("sponsorship request data");
  return value as unknown as SponsorshipRequest;
}

function recoverable(error: unknown): error is SponsorOSError {
  return error instanceof SponsorOSError && (recoverableCodes.has(error.code) ||
    (error.status !== undefined && [502, 504].includes(error.status)));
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

function callFor(input: EligibilityInput) {
  const sender = input?.account?.address;
  const { to, data, value = "0", gasLimit, maxFeePerGas, maxPriorityFeePerGas } = input?.transaction ?? {};
  if (!address(sender) || !address(to) || typeof data !== "string" ||
      data.length > 32_770 || !/^0x(?:[0-9a-fA-F]{2}){4,}$/.test(data)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Sender, target and call data must be valid.");
  }
  if (!decimal(value) || (gasLimit !== undefined && (!decimal(gasLimit, maxUint64) || BigInt(gasLimit) < 21_000n)) ||
      (maxFeePerGas !== undefined && (!decimal(maxFeePerGas, maxUint64) || BigInt(maxFeePerGas) === 0n)) ||
      (maxPriorityFeePerGas !== undefined && (!decimal(maxPriorityFeePerGas, maxUint64) ||
        (maxFeePerGas !== undefined && BigInt(maxPriorityFeePerGas) > BigInt(maxFeePerGas))))) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Transaction gas and values must be valid unsigned decimal strings.");
  }
  return { to, data: data as Hex, value, gasLimit, maxFeePerGas, maxPriorityFeePerGas, sender };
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
  if (!/^0x[\da-fA-F]{64}$/.test(privateKey)) {
    throw new SponsorOSError("INVALID_SIGNER", "A 32-byte hex private key is required.");
  }
  try {
    const account = privateKeyToAccount(privateKey);
    return { address: account.address, signDigest: (hash) => account.sign({ hash }) };
  } catch {
    throw new SponsorOSError("INVALID_SIGNER", "The private key is outside the supported signing range.");
  }
}

export class SponsorOS {
  readonly network = "pharos-atlantic";
  readonly projectId: string;
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #sponsorAddress: Address | undefined;

  constructor(options: SponsorOSOptions) {
    if (options.network !== this.network || typeof options.apiKey !== "string" || !/^[\x21-\x7e]+$/.test(options.apiKey)) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "Provide a Pharos Atlantic network and a project API key.");
    }
    if (options.sponsorAddress && !address(options.sponsorAddress)) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "The sponsor address is invalid.");
    }
    this.projectId = identifier(options.projectId, "project ID");
    this.#baseUrl = serviceUrl(options.baseUrl) + "/api/v1/projects/" + this.projectId;
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#sponsorAddress = options.sponsorAddress;
  }

  async checkEligibility(input: EligibilityInput): Promise<Eligibility> {
    const reply = await this.#request("/eligibility", { transaction: callFor(input) });
    const result = reply.eligibility ?? reply;
    if (!record(result) || typeof result.eligible !== "boolean" || typeof result.code !== "string" || typeof result.message !== "string" ||
        (result.evidence !== undefined && !record(result.evidence))) invalidResponse("eligibility data");
    return result as unknown as Eligibility;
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
    const prepare = () => this.#request("/requests", { transaction }, idempotencyKey);
    let prepared: Record<string, unknown>;
    try {
      prepared = await prepare();
    } catch (error) {
      if (!recoverable(error)) throw error;
      try {
        prepared = await prepare();
      } catch (retryError) {
        if (!recoverable(retryError)) throw retryError;
        throw new SponsorOSError(retryError.code, retryError.message, retryError.status, { idempotencyKey });
      }
    }
    const request = responseRequest(prepared.request);
    if (terminalStatuses.has(request.status) || request.status === "submitted" || request.status === "submission_pending") return request;
    if (request.status === "preparing") {
      throw new SponsorOSError("PREPARATION_PENDING", "Retry sponsorship with the same idempotency key.", undefined,
        { idempotencyKey, requestId: request.id });
    }
    const envelope = verifiedEnvelope(prepared, transaction, this.#sponsorAddress);
    const signed = await input.account.signDigest(envelope.digest);
    let signature: ReturnType<typeof parseSignature>;
    try {
      signature = parseSignature(signed);
      const recovered = await recoverSender(envelope.transaction, signed);
      if (recovered.toLowerCase() !== transaction.sender.toLowerCase()) throw new Error("Wrong signer");
    } catch {
      throw new SponsorOSError("INVALID_SIGNATURE", "The signature does not match the sender and native digest.");
    }
    const submit = () => this.#request("/requests/" + request.id + "/signature", {
      signature: { r: signature.r, s: signature.s, yParity: signature.yParity },
    });
    try {
      return responseRequest((await submit()).request, request.id);
    } catch (error) {
      if (!recoverable(error)) throw error;
      try {
        const stored = await this.getTransaction(request.id);
        return stored.status === "prepared" ? responseRequest((await submit()).request, request.id) : stored;
      } catch (retryError) {
        if (!recoverable(retryError)) throw retryError;
        throw new SponsorOSError(retryError.code, retryError.message, retryError.status, { idempotencyKey, requestId: request.id });
      }
    }
  }

  async getTransaction(requestId: string): Promise<SponsorshipRequest> {
    return this.#getTransaction(requestId);
  }

  async #getTransaction(requestId: string, timeoutMs?: number): Promise<SponsorshipRequest> {
    const reply = await this.#request("/requests/" + identifier(requestId, "sponsorship request ID"), undefined, undefined, timeoutMs);
    return responseRequest(reply.request, requestId);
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
      !limitFields.every((key) => typeof limits[key] === "number" && Number.isSafeInteger(limits[key]) && limits[key] >= 0) ||
      !weiFields.every((key) => decimal(limits[key])))) invalidResponse("quota limits");
    for (const field of [quota.used, quota.remaining, quota.window]) {
      if (field !== undefined && (!record(field) ||
        Object.values(field).some((value) => typeof value !== "string" && typeof value !== "number"))) invalidResponse("quota counters");
    }
    return quota as unknown as Quota;
  }

  async waitForConfirmation(requestId: string, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<SponsorshipRequest> {
    const timeout = options.timeoutMs ?? 90_000;
    const interval = options.intervalMs ?? 2_000;
    if (![timeout, interval].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647)) {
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
    throw new SponsorOSError("CONFIRMATION_TIMEOUT", "The request is still pending. Query its status again using the same ID.");
  }

  async #request(path: string, payload?: object, idempotencyKey?: string, timeoutMs = 60_000): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { authorization: "Bearer " + this.#apiKey, accept: "application/json" };
    if (payload) headers["content-type"] = "application/json";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    let response: Response;
    const signal = AbortSignal.timeout(Math.min(60_000, timeoutMs));
    try {
      response = await this.#fetch(this.#baseUrl + path, {
        method: payload ? "POST" : "GET",
        headers,
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: "error",
        signal,
      });
    } catch {
      if (signal.aborted) throw new SponsorOSError("REQUEST_TIMEOUT", "The sponsorship service did not reply before the request deadline.");
      throw new SponsorOSError("NETWORK_ERROR", "The sponsorship service could not be reached.");
    }
    let reply: unknown;
    try {
      reply = await response.json();
      if (!record(reply)) throw new Error("Invalid body");
    } catch {
      if (signal.aborted) throw new SponsorOSError("REQUEST_TIMEOUT", "The sponsorship service did not reply before the request deadline.");
      throw new SponsorOSError("INVALID_RESPONSE", "Expected a JSON response from the sponsorship service.", response.status);
    }
    if (!response.ok || reply.error) {
      const error = record(reply.error) ? reply.error : {};
      throw new SponsorOSError(typeof error.code === "string" ? error.code : "REQUEST_FAILED",
        typeof error.message === "string" ? error.message : "The request failed.", response.status, error.details);
    }
    const result = reply.data ?? reply;
    if (!record(result)) invalidResponse("JSON data");
    return result;
  }
}
