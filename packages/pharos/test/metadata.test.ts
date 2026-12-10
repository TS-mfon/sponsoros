import { describe, expect, it, vi } from "vitest";
import { SponsorOS } from "../src/index.js";

const endpoint = "https://sponsor.example";
const projectId = "8485a728-70fd-49fc-a13b-7a618a86d2b5";
const config = { baseUrl: endpoint, projectId, apiKey: "example-key", network: "pharos-atlantic" as const };
const createdAt = "2026-12-08T09:00:00.000Z";
const target = "0x0000000000000000000000000000000000000002";
const wallet = "0x0000000000000000000000000000000000000001";
const readiness = {
  network: "pharos-atlantic", chainId: 688689, live: false, operatorAvailable: true, blockers: ["Fund the registry pool."],
};
const project = {
  id: projectId, name: "My dApp", description: "", dappUrl: "https://example.com", archived: false, paused: false,
  liveSponsorship: false, activeVersion: null, createdAt, pendingPolicyVersion: 1, publicationRequestedAt: createdAt,
};
const policy = {
  enabled: true, allowAnyWallet: false, wallets: [wallet], calls: [{ target, selector: "0xcc10e252" }],
  walletDailyLimit: 1, walletWeeklyLimit: 3, projectDailyLimit: 4, projectWeeklyLimit: 7,
  dailyBudgetWei: "50000000000000000", weeklyBudgetWei: "150000000000000000", maxGas: "250000", maxFeePerGasWei: "3000000000",
};
const version = { version: 1, policy, createdAt, activationHash: null };
const submittedHash = "0x" + "ab".repeat(32);

describe("deployment and project metadata", () => {
  it("reads a project from the hosted Atlantic origin with only project credentials", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ project }));
    const client = new SponsorOS({ projectId, apiKey: "example-key", fetch: fetcher });

    await expect(client.project.get()).resolves.toEqual(project);
    expect(client.network).toBe("pharos-atlantic");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://sponsoros-lime.vercel.app/api/v1/projects/" + projectId);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer example-key");
  });

  it("reads readiness from the public, uncached deployment API without sending the API key", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(readiness));
    const client = new SponsorOS({ ...config, fetch: fetcher });
    await expect(client.getReadiness()).resolves.toEqual(readiness);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(endpoint + "/api/v1/readiness");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    expect(init).toMatchObject({ cache: "no-store", credentials: "omit" });
  });

  it.each([true, false])("reports policy publication readiness independently of native execution (%s)", async (policyPublication) => {
    const response = { ...readiness, policyPublication };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(response));
    const client = new SponsorOS({ ...config, fetch: fetcher });

    await expect(client.getReadiness()).resolves.toEqual(response);
  });

  it.each([null, "true"])("rejects a malformed policy publication flag (%s)", async (policyPublication) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...readiness, policyPublication }));
    const client = new SponsorOS({ ...config, fetch: fetcher });

    await expect(client.getReadiness()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("discovers the configured project and its draft policy using the same project key", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ project }))
      .mockResolvedValueOnce(Response.json({ policies: [version] }));
    const client = new SponsorOS({ ...config, fetch: fetcher });
    await expect(client.getProject()).resolves.toEqual(project);
    await expect(client.listPolicies()).resolves.toEqual([version]);
    expect(fetcher.mock.calls.map(([url, init]) => [url, new Headers(init?.headers).get("authorization")])).toEqual([
      [endpoint + "/api/v1/projects/" + projectId, "Bearer example-key"],
      [endpoint + "/api/v1/projects/" + projectId + "/policies", "Bearer example-key"],
    ]);
  });

  it("reports a valid submitted publication hash and rejects malformed submission evidence", async () => {
    const queued = { ...version, submissionHash: submittedHash };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ policies: [queued] }))
      .mockResolvedValueOnce(Response.json({ policies: [{ ...queued, submissionHash: "0x1234" }] }));
    const client = new SponsorOS({ ...config, fetch: fetcher });

    await expect(client.listPolicies()).resolves.toEqual([queued]);
    await expect(client.listPolicies()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("rejects malformed deployment readiness, inconsistent projects and invalid policy versions", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...readiness, chainId: 1 }))
      .mockResolvedValueOnce(Response.json({ project: { ...project, id: target } }))
      .mockResolvedValueOnce(Response.json({ policies: [{ ...version, policy: { ...policy, dailyBudgetWei: "-1" } }] }));
    const client = new SponsorOS({ ...config, fetch: fetcher });
    await expect(client.getReadiness()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(client.getProject()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(client.listPolicies()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("previews a saved draft using the actual sender and keeps it distinct from eligibility", async () => {
    const result = {
      mode: "draft", version: 3, eligibility: { eligible: false, code: "UNSUPPORTED_FUNCTION", message: "Function is outside this policy." },
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(result));
    const client = new SponsorOS({ ...config, fetch: fetcher });
    const input = { account: { address: wallet }, transaction: { to: target, data: "0x12345678" as const } };
    await expect(client.previewPolicy(3, input)).resolves.toEqual(result);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(endpoint + "/api/v1/projects/" + projectId + "/policies/3/preview");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer example-key");
    expect(JSON.parse(String(init?.body))).toEqual({
      transaction: { sender: wallet, to: target, data: "0x12345678", value: "0" },
    });
  });

  it("rejects invalid preview version inputs and a response for a different version", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      mode: "draft", version: 2, eligibility: { eligible: true, code: "ELIGIBLE", message: "Policy matches." },
    }));
    const client = new SponsorOS({ ...config, fetch: fetcher });
    const input = { account: { address: wallet }, transaction: { to: target, data: "0x12345678" as const } };
    await expect(client.previewPolicy(0, input)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(client.previewPolicy(1, input)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
