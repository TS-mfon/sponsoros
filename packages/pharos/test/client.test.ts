import { beforeEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey } from "viem/accounts";
import { senderDigest } from "@sponsoros/pharos-wire";
import { SponsorOS, createLocalSigner } from "../src/index.js";
import type { NativeTransaction } from "../src/index.js";

const projectId = "proj_demo";
const endpoint = "https://sponsor.example";
const to = "0x0000000000000000000000000000000000000100";
const payer = "0x0000000000000000000000000000000000000200";
const pending = { id: "req_01", status: "submitted", hash: "0x1234" };

function reply(data: unknown, status = 200) {
  return Response.json(data, { status });
}

describe("SponsorKit client", () => {
  const fetcher = vi.fn<typeof fetch>();
  const account = createLocalSigner(generatePrivateKey());
  const tx = { to, data: "0x" as const, value: "0" };
  const signedFields: NativeTransaction = {
    chainId: 688689,
    nonce: "8",
    maxFeePerGas: "1000000000",
    maxPriorityFeePerGas: "0",
    gasLimit: "75000",
    to,
    value: "0",
    data: "0x",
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
    await expect(client.sponsor({ account, transaction: tx, idempotencyKey: "demo-1" })).resolves.toEqual(pending);
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("idempotency-key")).toBe("demo-1");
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
});
