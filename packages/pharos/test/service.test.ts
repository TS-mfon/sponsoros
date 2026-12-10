import { randomUUID } from "node:crypto";
import { senderDigest } from "@sponsoros/pharos-wire";
import { generatePrivateKey } from "viem/accounts";
import { expect, it, vi } from "vitest";
import type { ChainAdapter, NativeTransaction } from "../../service/src/chain.js";
import { policyLimits, seedPolicy, seedTransaction } from "../../service/src/policy.js";
import { createService } from "../../service/src/service.js";
import { startTestDatabase } from "../../service/test/test-database.js";
import { SponsorOS, createLocalSigner } from "../src/index.js";

it("uses the project resources and reserves only once for concurrent calls with the same key", async () => {
  const payer = "0x0000000000000000000000000000000000000200";
  const hash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const policyHash = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const account = createLocalSigner(generatePrivateKey());
  const { sender: _, ...transaction } = seedTransaction;
  const policy = { ...seedPolicy, wallets: [account.address] };
  const reserve = vi.fn<ChainAdapter["reserve"]>(async ({ transaction: input }) => {
    const prepared: NativeTransaction = {
      chainId: 688689, nonce: "1", to: input.to, data: input.data, value: input.value, payer, payerData: "0x",
      gasLimit: input.gasLimit ?? "200000", maxFeePerGas: input.maxFeePerGas ?? "1500000000",
      maxPriorityFeePerGas: input.maxPriorityFeePerGas ?? "0",
    };
    return { transaction: prepared, senderDigest: senderDigest(prepared), reservationHash: policyHash };
  });
  const assemble = vi.fn<ChainAdapter["assemble"]>(async () => ({ hash, raw: "0x5300" }));
  const chain = {
    enabled: true,
    policyPublication: true,
    checkAllocation: async () => ({ projectPaused: false }),
    publish: async () => ({ hash: policyHash }),
    setPaused: async () => ({ hash: policyHash }),
    preflight: async () => ({ eligible: true, code: "ELIGIBLE", message: "Eligible." }),
    quotas: async () => ({ source: "onchain", paused: false, limits: policyLimits(policy) }),
    reserve,
    assemble,
    broadcast: async () => {},
    status: async () => ({
      status: "confirmed", hash, receipt: { status: "0x1", type: "0x53" }, settlement: { chargedWei: "42" }, feePayer: payer,
      feeWei: "42", confirmedAt: "2026-12-08T09:00:00.000Z",
    }),
  } satisfies ChainAdapter;

  const database = await startTestDatabase();
  try {
    const origin = "https://sponsor.example";
    const service = createService({ db: database.db, origin, chain });
    const post = (path: string, body?: object, cookie?: string) => service(new Request(origin + "/api/v1" + path, {
      method: "POST", body: body === undefined ? undefined : JSON.stringify(body),
      headers: { origin, "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    }));
    const signup = await post("/accounts", { email: randomUUID() + "@example.com", password: randomUUID() });
    expect(signup.status).toBe(201);
    const session = signup.headers.get("Set-Cookie")!.split(";")[0];
    const project = await post("/projects", { name: "SDK integration test" }, session);
    expect(project.status).toBe(201);
    const { project: { id: projectId } } = await project.json();
    const projectPath = "/projects/" + projectId;
    const draft = await post(projectPath + "/policies", { policy }, session);
    expect(draft.status).toBe(201);
    const key = await post(projectPath + "/keys", { name: "SDK integration" }, session);
    expect(key.status).toBe(201);
    const { secret: apiKey } = await key.json();
    const fetcher: typeof fetch = async (input, init) => service(new Request(input, init));
    const client = new SponsorOS({ baseUrl: origin, projectId, apiKey, network: "pharos-atlantic", sponsorAddress: payer, fetch: fetcher });
    const preflight = { sender: account.address, transaction };

    await expect(client.getReadiness()).resolves.toMatchObject({
      network: "pharos-atlantic", chainId: 688689, live: true, policyPublication: true,
    });
    await expect(client.project.get()).resolves.toMatchObject({ id: projectId, liveSponsorship: false, activeVersion: null });
    await expect(client.policies.list()).resolves.toMatchObject([{ version: 1, activationHash: null }]);
    await expect(client.policies.preview(1, preflight)).resolves.toMatchObject({
      mode: "draft", version: 1, eligibility: { eligible: true, code: "ELIGIBLE" },
    });
    await expect(client.sponsorship.check(preflight)).resolves.toMatchObject({ eligible: false, code: "NO_ACTIVE_POLICY" });
    expect(reserve).not.toHaveBeenCalled();

    await database.db.collection("projects").updateOne({ id: projectId }, { $set: { live_sponsorship: true } });
    expect((await post(projectPath + "/policies/1/activate", undefined, session)).status).toBe(200);
    await expect(client.listPolicies()).resolves.toMatchObject([{ version: 1, activationHash: policyHash }]);
    await expect(client.quotas.get(account.address)).resolves.toMatchObject({ source: "onchain", paused: false });
    await expect(client.sponsorship.check(preflight)).resolves.toMatchObject({ eligible: true, code: "ELIGIBLE" });

    const input = { account, transaction, idempotencyKey: randomUUID() };
    const [first, second] = await Promise.all([client.sponsorship.send(input), client.sponsor(input)]);
    expect(first.id).toBe(second.id);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(assemble).toHaveBeenCalledTimes(1);
    await expect(client.sponsor({ ...input, transaction: { ...transaction, data: "0x11111111" } }))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
    expect(reserve).toHaveBeenCalledTimes(1);
    const confirmed = await client.requests.wait(first.id, { timeoutMs: 2_000, intervalMs: 25 });
    expect(confirmed).toMatchObject({
      id: first.id, status: "confirmed", hash, explorerUrl: "https://atlantic.pharosscan.xyz/tx/" + hash,
      feePayer: payer, feeWei: "42", settlement: { chargedWei: "42" },
    });
    await expect(client.requests.get(first.id)).resolves.toEqual(confirmed);
    expect(await database.db.collection("sponsorship_requests").countDocuments({ project_id: projectId })).toBe(1);
  } finally {
    await database.stop();
  }
}, 20_000);
