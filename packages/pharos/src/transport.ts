export class SponsorOSError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number, readonly details?: unknown) {
    super(message);
    this.name = "SponsorOSError";
  }
}

const recoverableCodes = new Set([
  "NETWORK_ERROR", "REQUEST_TIMEOUT", "RESERVATION_PENDING", "BROADCAST_UNCERTAIN", "LIVE_RPC_UNAVAILABLE", "WORK_IN_PROGRESS",
]);

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function invalidResponse(field: string, status?: number): never {
  throw new SponsorOSError("INVALID_RESPONSE", "The service returned invalid " + field + ".", status);
}

export function recoverable(error: unknown): boolean {
  return error instanceof SponsorOSError && (recoverableCodes.has(error.code) ||
    error.status === 502 || error.status === 504 ||
    (error.status === 503 && ["INVALID_RESPONSE", "REQUEST_FAILED"].includes(error.code)));
}

export function withRequestDetails(error: SponsorOSError, idempotencyKey: string, requestId?: string) {
  const details = record(error.details) ? error.details
    : error.details === undefined ? {} : { responseDetails: error.details };
  return new SponsorOSError(error.code, error.message, error.status, {
    ...details, idempotencyKey, ...(requestId === undefined ? {} : { requestId }),
  });
}

export function milliseconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
}

export async function requestJson(fetcher: typeof fetch, url: string, options: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new SponsorOSError("REQUEST_TIMEOUT", "The sponsorship service did not reply before the request deadline.");
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([timeout, readJson(fetcher, url, options, signal)]);
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(fetcher: typeof fetch, url: string, options: RequestInit, signal: AbortSignal) {
  let response: Response;
  try {
    response = await fetcher(url, { ...options, redirect: "error", credentials: "omit", cache: "no-store", signal });
    signal.throwIfAborted();
  } catch {
    signal.throwIfAborted();
    throw new SponsorOSError("NETWORK_ERROR", "The sponsorship service could not be reached.");
  }

  let body: string;
  try {
    body = await response.text();
    signal.throwIfAborted();
  } catch {
    signal.throwIfAborted();
    throw new SponsorOSError("NETWORK_ERROR", "The sponsorship service response was interrupted.", response.status);
  }
  let reply: unknown;
  try {
    reply = JSON.parse(body);
  } catch {
    invalidResponse("JSON", response.status);
  }
  if (!record(reply)) invalidResponse("JSON", response.status);
  if (!response.ok || reply.error) {
    const error = record(reply.error) ? reply.error : {};
    throw new SponsorOSError(typeof error.code === "string" ? error.code : "REQUEST_FAILED",
      typeof error.message === "string" ? error.message : "The request failed.", response.status, error.details);
  }
  const result = reply.data ?? reply;
  if (!record(result)) invalidResponse("JSON data", response.status);
  return result;
}
