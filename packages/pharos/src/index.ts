import { isAddress, isHex, parseSignature } from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { senderDigest } from "@sponsoros/pharos-wire";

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
  hash?: Hex;
  feePayer?: Address;
  feeWei?: string;
  receipt?: Record<string, unknown>;
  settlement?: Record<string, unknown>;
  code?: string;
  message?: string;
}

export interface SponsorOSOptions {
  baseUrl: string;
  projectId: string;
  apiKey: string;
  network: "pharos-atlantic";
  sponsorAddress?: Address;
  fetch?: typeof fetch;
}

interface PreparedRequest {
  request: SponsorshipRequest;
  transaction?: NativeTransaction;
  senderDigest?: Hex;
}

export class SponsorOSError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number, readonly details?: unknown) {
    super(message);
    this.name = "SponsorOSError";
  }
}

const chainId = 688689;
const terminalStatuses = new Set(["confirmed", "reverted", "rejected", "failed"]);

function identifier(value: string, label: string): string {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(value)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Invalid " + label + ".");
  }
  return value;
}

function serviceUrl(value: string): string {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.hash || url.search) {
    throw new SponsorOSError("INVALID_CONFIGURATION", "Provide an HTTPS service URL or a loopback HTTP URL.");
  }
  return url.href.replace(/\/$/, "");
}

function callFor(input: SponsorshipInput) {
  const { account, transaction } = input;
  if (!isAddress(account.address, { strict: false }) || !isAddress(transaction.to, { strict: false }) ||
      !isHex(transaction.data) || transaction.data.length % 2 !== 0) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Sender, target and call data must be valid.");
  }
  for (const value of [transaction.value, transaction.gasLimit, transaction.maxFeePerGas, transaction.maxPriorityFeePerGas]) {
    if (value !== undefined && !/^(0|[1-9][0-9]*)$/.test(value)) {
      throw new SponsorOSError("INVALID_ARGUMENT", "Transaction integers must be unsigned decimal strings.");
    }
  }
  return { value: "0", ...transaction, sender: account.address };
}

function verifiedDigest(prepared: PreparedRequest, request: ReturnType<typeof callFor>, payer?: Address): Hex {
  const transaction = prepared.transaction;
  if (!transaction || !prepared.senderDigest) {
    throw new SponsorOSError("INVALID_RESPONSE", "The service omitted the native transaction.");
  }
  const sameTerms = (["gasLimit", "maxFeePerGas", "maxPriorityFeePerGas"] as const)
    .every((term) => request[term] === undefined || request[term] === transaction[term]);
  const envelopeMatches = transaction.chainId === chainId && transaction.to?.toLowerCase() === request.to.toLowerCase() &&
    transaction.value === request.value && transaction.data.toLowerCase() === request.data.toLowerCase() &&
    (!payer || payer.toLowerCase() === transaction.payer.toLowerCase()) &&
    !transaction.accessList?.length && sameTerms;
  let digest: Hex;
  try {
    digest = senderDigest(transaction);
  } catch {
    throw new SponsorOSError("UNEXPECTED_ENVELOPE", "The prepared native transaction is malformed.");
  }
  if (!envelopeMatches || digest.toLowerCase() !== prepared.senderDigest.toLowerCase()) {
    throw new SponsorOSError("UNEXPECTED_ENVELOPE", "The prepared transaction differs from the requested call or signing digest.");
  }
  return digest;
}

export function createLocalSigner(privateKey: Hex): SenderSigner {
  if (!/^0x[\da-fA-F]{64}$/.test(privateKey)) {
    throw new SponsorOSError("INVALID_SIGNER", "A 32-byte hex private key is required.");
  }
  const account = privateKeyToAccount(privateKey);
  return { address: account.address, signDigest: (hash) => account.sign({ hash }) };
}

export class SponsorOS {
  readonly network = "pharos-atlantic";
  readonly projectId: string;
  readonly #baseUrl: string;
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #sponsorAddress: Address | undefined;

  constructor(options: SponsorOSOptions) {
    if (options.network !== this.network || !options.apiKey.trim()) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "Provide a Pharos Atlantic network and a project API key.");
    }
    if (options.sponsorAddress && !isAddress(options.sponsorAddress, { strict: false })) {
      throw new SponsorOSError("INVALID_CONFIGURATION", "The sponsor address is invalid.");
    }
    this.projectId = identifier(options.projectId, "project ID");
    this.#baseUrl = serviceUrl(options.baseUrl) + "/api/v1/projects/" + this.projectId;
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#sponsorAddress = options.sponsorAddress;
  }

  async checkEligibility(input: SponsorshipInput): Promise<Eligibility> {
    const reply = await this.#request<Eligibility | { eligibility: Eligibility }>("/eligibility", { transaction: callFor(input) });
    return "eligibility" in reply ? reply.eligibility : reply;
  }

  async sponsor(input: SponsorshipInput): Promise<SponsorshipRequest> {
    const transaction = callFor(input);
    const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
    const prepared = await this.#request<PreparedRequest>("/requests", { transaction }, idempotencyKey);
    if (terminalStatuses.has(prepared.request.status) || prepared.request.status === "submitted" || prepared.request.status === "submission_pending") {
      return prepared.request;
    }
    const requestId = identifier(prepared.request.id, "sponsorship request ID");
    if (!prepared.transaction && prepared.request.status === "preparing") return prepared.request;
    const digest = verifiedDigest(prepared, transaction, this.#sponsorAddress);
    const signature = parseSignature(await input.account.signDigest(digest));
    const sent = await this.#request<{ request: SponsorshipRequest }>("/requests/" + requestId + "/signature", {
      signature: { r: signature.r, s: signature.s, yParity: signature.yParity },
    });
    return sent.request;
  }

  async getTransaction(requestId: string): Promise<SponsorshipRequest> {
    const reply = await this.#request<{ request: SponsorshipRequest }>("/requests/" + identifier(requestId, "sponsorship request ID"));
    return reply.request;
  }

  async getQuota(wallet?: Address): Promise<Quota> {
    if (wallet && !isAddress(wallet, { strict: false })) {
      throw new SponsorOSError("INVALID_ARGUMENT", "Wallet address is invalid.");
    }
    const reply = await this.#request<Quota | { quotas: Quota }>("/quotas" + (wallet ? "?wallet=" + wallet : ""));
    return "quotas" in reply ? reply.quotas : reply;
  }

  async waitForConfirmation(requestId: string, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<SponsorshipRequest> {
    const deadline = Date.now() + (options.timeoutMs ?? 90_000);
    do {
      const request = await this.getTransaction(requestId);
      if (terminalStatuses.has(request.status)) return request;
      await new Promise<void>((resolve) => setTimeout(resolve, Math.max(1, options.intervalMs ?? 2_000)));
    } while (Date.now() < deadline);
    throw new SponsorOSError("CONFIRMATION_TIMEOUT", "The request is still pending. Query its status again using the same ID.");
  }

  async #request<T>(path: string, payload?: object, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = { authorization: "Bearer " + this.#apiKey, accept: "application/json" };
    if (payload) headers["content-type"] = "application/json";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    let response: Response;
    try {
      response = await this.#fetch(this.#baseUrl + path, {
        method: payload ? "POST" : "GET",
        headers,
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new SponsorOSError("NETWORK_ERROR", "The sponsorship service could not be reached.");
    }
    let reply: { data?: T; error?: { code?: string; message?: string; details?: unknown } };
    try {
      reply = await response.json() as typeof reply;
      if (typeof reply !== "object" || reply === null) throw new Error("Invalid body");
    } catch {
      throw new SponsorOSError("INVALID_RESPONSE", "Expected a JSON response from the sponsorship service.", response.status);
    }
    if (!response.ok || reply.error) {
      throw new SponsorOSError(reply.error?.code ?? "REQUEST_FAILED", reply.error?.message ?? "The request failed.", response.status, reply.error?.details);
    }
    return (reply.data ?? reply) as T;
  }
}
