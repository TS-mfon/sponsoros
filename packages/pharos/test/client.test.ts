import { beforeEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey } from "viem/accounts";
import { senderDigest } from "@sponsoros/pharos-wire";
import { SponsorOS, createLocalSigner } from "../src/index.js";
import type { NativeTransaction } from "../src/index.js";

const projectId = "proj_demo";
const endpoint = "https://sponsor.example";
const to = "0x0000000000000000000000000000000000000100";
const payer = "0x0000000000000000000000000000000000000200";
const pending = { id: "req_01", status: "submitted", hash: "0x" + "12".repeat(32) };

function reply(data: unknown, status = 200) {
  return Response.json(data, { status });
}

describe("SponsorKit client", () => {
  const fetcher = vi.fn<typeof fetch>();
  const account = createLocalSigner(generatePrivateKey());
  const tx = { to, data: "0x8d285f48" as const, value: "0" };
  const signedFields: NativeTransaction = {
    chainId: 688689,
    nonce: "8",
    maxFeePerGas: "1000000000",
    maxPriorityFeePerGas: "0",
    gasLimit: "75000",
    to,
    value: "0",
    data: tx.data,
    payer,
    payerData: "0x",
  };
  const config = { baseUrl: endpoint, projectId, apiKey: "example-key", network: "pharos-atlantic" as const, fetch: fetcher };

  beforeEach(() => fetcher.mockReset());

  it("validates initialization including the network, service URL and project", () => {
    expect(() => new SponsorOS({ ...config, baseUrl: "file:///tmp/example" })).toThrow();
    expect(() => new SponsorOS({ ...config, projectId: "a/../x" })).toThrow();
    expect(() => new SponsorOS({ ...config, network: "mainnet" as never })).toThrow();
    expect(() => new SponsorOS({ ...config, apiKey: "" })).toThrow();
  });

  it("passes the actual sender and returns the application's preflight result", async () => {
    fetcher.mockResolvedValue(reply({ eligible: false, code: "APP_REVERT", message: "Value must be positive" }));
    const client = new SponsorOS(config);
    await expect(client.checkEligibility({ account, transaction: tx })).resolves.toMatchObject({ code: "APP_REVERT" });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(endpoint + "/api/v1/projects/" + projectId + "/eligibility");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer example-key");
    expect(JSON.parse(String(init?.body))).toEqual({ transaction: { ...tx, sender: account.address } });
  });

  it("signs the exact verified 0x53 digest and submits the signature", async () => {
    fetcher.mockResolvedValueOnce(reply({
      request: { id: "req_01", status: "prepared" },
      transaction: signedFields,
      senderDigest: senderDigest(signedFields),
    })).mockResolvedValueOnce(reply({ request: pending }));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx, idempotencyKey: "request-1" })).resolves.toEqual(pending);
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("idempotency-key")).toBe("request-1");
    const [url, init] = fetcher.mock.calls[1]!;
    expect(url).toBe(endpoint + "/api/v1/projects/" + projectId + "/requests/req_01/signature");
    expect(JSON.parse(String(init?.body))).toMatchObject({ signature: { r: expect.stringMatching(/^0x/), s: expect.stringMatching(/^0x/), yParity: expect.any(Number) } });
  });

  it("refuses a prepared call with a different sender commitment", async () => {
    const changed: NativeTransaction = { ...signedFields, value: "1" };
    fetcher.mockResolvedValueOnce(reply({ request: { id: "req_01", status: "prepared" }, transaction: changed, senderDigest: senderDigest(changed) }));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx })).rejects.toMatchObject({ code: "UNEXPECTED_ENVELOPE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reports revoked credentials and an invalid project with structured errors", async () => {
    const client = new SponsorOS(config);
    fetcher.mockResolvedValueOnce(reply({ error: { code: "INVALID_KEY", message: "Key is invalid" } }, 401));
    fetcher.mockResolvedValueOnce(reply({ error: { code: "PROJECT_NOT_FOUND", message: "Project unavailable" } }, 404));
    await expect(client.getQuota()).rejects.toMatchObject({ code: "INVALID_KEY", status: 401 });
    await expect(client.getTransaction("req_01")).rejects.toMatchObject({ code: "PROJECT_NOT_FOUND", status: 404 });
  });

  it("returns an idempotent submission without sending a second signature", async () => {
    fetcher.mockResolvedValueOnce(reply({ request: pending }));
    await expect(new SponsorOS(config).sponsor({ account, transaction: tx })).resolves.toEqual(pending);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reports unsupported response bodies and transport errors", async () => {
    const client = new SponsorOS(config);
    fetcher.mockResolvedValueOnce(new Response("proxy error", { status: 502 }));
    fetcher.mockRejectedValueOnce(new Error("socket closed"));
    await expect(client.getQuota()).rejects.toMatchObject({ code: "INVALID_RESPONSE", status: 502 });
    await expect(client.getQuota()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("polls to a terminal transaction and returns the actual fee evidence", async () => {
    const client = new SponsorOS(config);
    fetcher.mockResolvedValueOnce(reply({ request: pending })).mockResolvedValueOnce(reply({
      request: { ...pending, status: "confirmed", feePayer: payer, feeWei: "42" },
    }));
    await expect(client.waitForConfirmation("req_01", { intervalMs: 1 })).resolves.toMatchObject({ status: "confirmed", feeWei: "42" });
  });

  it("reports malformed success responses for eligibility, quota and transaction status", async () => {
    fetcher.mockResolvedValueOnce(reply({ eligible: "true", code: "ELIGIBLE", message: "Accept" }));
    fetcher.mockResolvedValueOnce(reply({ source: "onchain", paused: false, limits: {} }));
    fetcher.mockResolvedValueOnce(reply({ request: { ...pending, status: "made_up" } }));
    const client = new SponsorOS(config);
    await expect(client.checkEligibility({ account, transaction: tx })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(client.getQuota()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(client.getTransaction(pending.id)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("validates known transaction and idempotency constraints before opening a request", async () => {
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx, idempotencyKey: "short" })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(client.checkEligibility({ account, transaction: { ...tx, maxFeePerGas: "1", maxPriorityFeePerGas: "2" } }))
      .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(client.checkEligibility({ account, transaction: { ...tx, data: "0x" } })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects a malformed envelope or wrong-wallet signature without submitting", async () => {
    const previous = { request: { id: pending.id, status: "prepared" }, senderDigest: senderDigest(signedFields) };
    fetcher.mockResolvedValueOnce(reply({ ...previous, transaction: { ...signedFields, data: 7 } }));
    fetcher.mockResolvedValueOnce(reply({ ...previous, transaction: signedFields }));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx })).rejects.toMatchObject({ code: "UNEXPECTED_ENVELOPE" });
    const other = createLocalSigner(generatePrivateKey());
    await expect(client.sponsor({ account: { address: account.address, signDigest: other.signDigest }, transaction: tx }))
      .rejects.toMatchObject({ code: "INVALID_SIGNATURE" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("recovers the same reservation and request after transient prepare and submission failures", async () => {
    fetcher.mockRejectedValueOnce(new Error("connection lost"));
    fetcher.mockResolvedValueOnce(reply({
      request: { id: pending.id, status: "prepared" },
      transaction: signedFields,
      senderDigest: senderDigest(signedFields),
    }));
    fetcher.mockResolvedValueOnce(reply({ error: { code: "BROADCAST_UNCERTAIN", message: "Awaiting relay" } }, 503));
    fetcher.mockResolvedValueOnce(reply({ request: { ...pending, status: "submission_pending" } }));
    await expect(new SponsorOS(config).sponsor({ account, transaction: tx, idempotencyKey: "retry-request" }))
      .resolves.toMatchObject({ id: pending.id, status: "submission_pending" });
    expect(fetcher.mock.calls.slice(0, 2).map(([, init]) => new Headers(init?.headers).get("idempotency-key")))
      .toEqual(["retry-request", "retry-request"]);
    expect(fetcher.mock.calls[3]?.[0]).toBe(endpoint + "/api/v1/projects/" + projectId + "/requests/" + pending.id);
  });

  it("keeps the service's recovery details and generated key after a repeated reservation error", async () => {
    fetcher.mockImplementation(async () => reply({
      error: { code: "RESERVATION_PENDING", message: "Awaiting the reservation", details: { reservationHash: pending.hash } },
    }, 503));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx })).rejects.toMatchObject({
      code: "RESERVATION_PENDING", status: 503, details: { reservationHash: pending.hash, idempotencyKey: expect.any(String) },
    });
    const keys = fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("reports the same reservation identifiers when the sender declines to sign", async () => {
    fetcher.mockResolvedValueOnce(reply({
      request: { id: pending.id, status: "prepared" }, transaction: signedFields, senderDigest: senderDigest(signedFields),
    }));
    const refusingSigner = { ...account, signDigest: async () => { throw new Error("Signing refused"); } };
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account: refusingSigner, transaction: tx })).rejects.toMatchObject({
      code: "SIGNING_FAILED", details: { requestId: pending.id, idempotencyKey: expect.any(String) },
    });
    const [request] = fetcher.mock.calls;
    const key = new Headers(request?.[1]?.headers).get("idempotency-key");
    expect(key).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("recovers a reservation after the response body is interrupted", async () => {
    const brokenBody = new ReadableStream({
      pull(controller) { controller.error(new TypeError("Incomplete response body")); },
    });
    fetcher.mockResolvedValueOnce(new Response(brokenBody, { status: 201 }));
    fetcher.mockResolvedValueOnce(reply({ request: pending }, 201));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx, idempotencyKey: "retry-body-1" })).resolves.toEqual(pending);
    expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("idempotency-key")))
      .toEqual(["retry-body-1", "retry-body-1"]);
  });

  it("recovers a submission after a proxy returns 503 without a JSON body", async () => {
    fetcher.mockResolvedValueOnce(reply({
      request: { id: pending.id, status: "prepared" }, transaction: signedFields, senderDigest: senderDigest(signedFields),
    }));
    fetcher.mockResolvedValueOnce(new Response("HTTP gateway unavailable", { status: 503 }));
    fetcher.mockResolvedValueOnce(reply({ request: pending }));
    const client = new SponsorOS(config);
    await expect(client.sponsor({ account, transaction: tx })).resolves.toEqual(pending);
    expect(fetcher.mock.calls[2]?.[0]).toBe(endpoint + "/api/v1/projects/" + projectId + "/requests/" + pending.id);
  });

  it("preserves status evidence and rejects a record from a different project", async () => {
    const client = new SponsorOS(config);
    const confirmed = {
      ...pending, status: "confirmed", projectId, transaction: { ...tx, sender: account.address },
      explorerUrl: "https://atlantic.pharosscan.xyz/tx/" + pending.hash,
      createdAt: "2026-12-08T09:00:00.000Z", updatedAt: "2026-12-08T09:00:01.000Z",
      submittedAt: "2026-12-08T09:00:00.500Z", confirmedAt: "2026-12-08T09:00:01.000Z", reservationHash: pending.hash,
      receipt: { type: "0x53" }, feePayer: payer, feeWei: "42", settlement: { chargedWei: "42" },
    };
    fetcher.mockResolvedValueOnce(reply({ request: confirmed }));
    fetcher.mockResolvedValueOnce(reply({ request: { ...confirmed, projectId: "another_project" } }));
    await expect(client.getTransaction(pending.id)).resolves.toEqual(confirmed);
    await expect(client.getTransaction(pending.id)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("stops polling at the deadline and rejects invalid timeout options", async () => {
    const client = new SponsorOS(config);
    await expect(client.waitForConfirmation(pending.id, { timeoutMs: 0 })).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    fetcher.mockImplementationOnce((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    await expect(client.waitForConfirmation(pending.id, { timeoutMs: 20 })).rejects.toMatchObject({ code: "CONFIRMATION_TIMEOUT" });
  });

  it("bounds a stalled transport that ignores AbortSignal", async () => {
    const client = new SponsorOS({ ...config, requestTimeoutMs: 20 });
    let complete: ((response: Response) => void) | undefined;
    fetcher.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const watchdog = setTimeout(() => complete?.(reply({ source: "unavailable", paused: false, limits: null })), 160);
    try {
      await expect(client.getQuota()).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
      expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      clearTimeout(watchdog);
      complete?.(reply({ source: "unavailable", paused: false, limits: null }));
    }
  });

  it("bounds the confirmation deadline while a response body is still streaming", async () => {
    const client = new SponsorOS(config);
    let complete: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        complete = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ request: { ...pending, status: "confirmed" } })));
          controller.close();
        };
      },
    });
    fetcher.mockResolvedValueOnce(new Response(body));
    const finish = () => {
      const write = complete;
      complete = undefined;
      write?.();
    };
    const watchdog = setTimeout(finish, 160);
    try {
      await expect(client.waitForConfirmation(pending.id, { timeoutMs: 20 })).rejects.toMatchObject({ code: "CONFIRMATION_TIMEOUT" });
    } finally {
      clearTimeout(watchdog);
      finish();
    }
  });
});
