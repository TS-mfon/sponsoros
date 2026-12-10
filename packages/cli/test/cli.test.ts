import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalSigner, type Hex } from '@sponsoros/pharos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { senderDigest } from '../../pharos-wire/src/index.js';
import { ServiceError, type ChainAdapter, type NativeTransaction } from '../../service/src/chain.js';
import { policyLimits, seedPolicy, seedTransaction } from '../../service/src/policy.js';
import { createService } from '../../service/src/service.js';
import { startTestDatabase } from '../../service/test/test-database.js';
import { runCommand } from '../src/commands.js';

const origin = 'https://example.sponsoros.invalid';
const target = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
let database: Awaited<ReturnType<typeof startTestDatabase>>;
let temporaryDirectory: string;

beforeAll(async () => {
  database = await startTestDatabase();
  temporaryDirectory = await mkdtemp(join(tmpdir(), 'sponsoros-cli-'));
}, 40_000);

afterAll(async () => {
  if (database) await database.stop();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true });
});

function transport(chain?: ChainAdapter) {
  const service = createService({ db: database.db, origin, chain });
  return vi.fn<typeof fetch>(async (input, init) => service(new Request(input, init)));
}

function accountEnvironment() {
  return { SPONSOROS_BASE_URL: origin, SPONSOROS_EMAIL: randomUUID() + '@example.com', SPONSOROS_PASSWORD: randomUUID() };
}

describe('SponsorOS account CLI', () => {
  it('creates an account, closes the signup session, and signs in with its own credentials', async () => {
    const fetcher = transport();
    const env = accountEnvironment();
    const created = await runCommand(['account', 'create'], env, fetcher);
    expect(created).toEqual({
      body: { role: 'operator', account: { id: expect.any(String), email: env.SPONSOROS_EMAIL } }, exitCode: 0,
    });
    const [, signOut] = fetcher.mock.calls.map(([input, init]) => new Request(input, init));
    expect(signOut?.url).toBe(origin + '/api/v1/sessions');
    expect(signOut?.method).toBe('DELETE');
    const oldCookie = signOut!.headers.get('cookie')!;
    expect(oldCookie).toMatch(/^sponsoros_session=/);
    const clearedSession = await fetcher(origin + '/api/v1/session', { headers: { Cookie: oldCookie } });
    await expect(clearedSession.json()).resolves.toEqual({ role: 'anonymous' });

    await expect(runCommand(['session'], env, fetcher)).resolves.toEqual(created);
    await expect(runCommand(['session'], { ...env, SPONSOROS_PASSWORD: randomUUID() }, fetcher)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS', status: 401,
    });
  });

  it('limits project lists and reads to the currently signed-in account', async () => {
    const fetcher = transport();
    const owner = accountEnvironment();
    const other = accountEnvironment();
    await runCommand(['account', 'create'], owner, fetcher);
    await runCommand(['account', 'create'], other, fetcher);
    const created = await runCommand(['project', 'create', '--name', 'Private workspace'], owner, fetcher);
    const projectId = (created.body as { project: { id: string } }).project.id;

    await expect(runCommand(['project', 'list'], other, fetcher)).resolves.toEqual({ body: { projects: [] }, exitCode: 0 });
    await expect(runCommand(['project', 'get', '--project', projectId], other, fetcher)).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND', status: 404,
    });
  });

  it('verifies real persisted operations and reports unavailable native sponsorship separately', async () => {
    const fetcher = transport();
    const verificationLocal = accountEnvironment();
    await runCommand(['account', 'create'], verificationLocal, fetcher);
    const result = await runCommand(['verify'], verificationLocal, fetcher);
    expect(result.exitCode).toBe(2);
    expect(result.body).toMatchObject({ baseUrl: origin, projectId: expect.any(String) });
    const { checks } = result.body as { checks: { operation: string; status: string }[] };
    expect(checks.filter((check) => check.status === 'failed')).toEqual([]);
    expect(checks.length).toBeGreaterThanOrEqual(25);
    expect(checks).toContainEqual(expect.objectContaining({ operation: 'SponsorHub reject revoked key', status: 'passed' }));
    expect(checks).toContainEqual(expect.objectContaining({ operation: 'SponsorHub archive disposable project', status: 'passed' }));
    expect(checks).toContainEqual(expect.objectContaining({ operation: 'SponsorSim run live preflight', status: 'blocked' }));
  });

  it('verifies live requests against an explicitly selected project and preserves its active policy', async () => {
    const payer = '0x0000000000000000000000000000000000002000';
    const hash = ('0x' + 'e'.repeat(64)) as Hex;
    const privateKey = ('0x' + randomBytes(32).toString('hex')) as Hex;
    const account = createLocalSigner(privateKey);
    const policy = { ...seedPolicy, wallets: [account.address] };
    const transaction = { ...seedTransaction, sender: account.address };
    let allocatedProjectId: string;
    const chain = {
      enabled: true,
      policyPublication: true,
      checkAllocation: vi.fn(async (id: string) => {
        if (id !== allocatedProjectId) throw new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'Funding is unavailable.');
        return { projectPaused: false };
      }),
      publish: vi.fn(async () => ({ hash })),
      setPaused: vi.fn(async () => ({ hash })),
      preflight: vi.fn(async () => ({ eligible: true, code: 'ELIGIBLE', message: 'Eligible.' })),
      quotas: vi.fn(async () => ({ source: 'onchain' as const, paused: false, limits: policyLimits(policy) })),
      reserve: vi.fn<ChainAdapter['reserve']>(async ({ transaction: tx }) => {
        const native: NativeTransaction = {
          chainId: 688689, nonce: '1', gasLimit: tx.gasLimit!, maxFeePerGas: tx.maxFeePerGas!,
          maxPriorityFeePerGas: tx.maxPriorityFeePerGas!, to: tx.to, data: tx.data, value: tx.value, payer, payerData: '0x',
        };
        return { transaction: native, senderDigest: senderDigest(native), reservationHash: hash };
      }),
      assemble: vi.fn(async () => ({ hash, raw: '0x5300' as const })),
      broadcast: vi.fn(async () => {}),
      status: vi.fn<ChainAdapter['status']>().mockResolvedValue({
        status: 'confirmed', hash, receipt: { status: '0x1', type: '0x53' },
        feePayer: payer, feeWei: '123', settlement: { chargedWei: '123' },
      }),
    } satisfies ChainAdapter;
    const fetcher = transport(chain);
    const readEnv = accountEnvironment();
    const env = { ...readEnv, ATLANTIC_SENDER_PRIVATE_KEY: privateKey, SPONSOROS_SPONSOR_ADDRESS: payer };
    await runCommand(['account', 'create'], env, fetcher);
    const created = await runCommand(['project', 'create', '--name', 'Atlantic integration fixture'], env, fetcher);
    const projectId = (created.body as { project: { id: string } }).project.id;
    allocatedProjectId = projectId;
    const policyFile = join(temporaryDirectory, 'live-policy.json');
    const callFile = join(temporaryDirectory, 'live-call.json');
    await Promise.all([writeFile(policyFile, JSON.stringify(policy)), writeFile(callFile, JSON.stringify(transaction))]);
    await runCommand(['policy', 'create', '--project', projectId, '--policy', policyFile], env, fetcher);
    await runCommand(['policy', 'activate', '--project', projectId, '--version', '1'], env, fetcher);

    const publicationOnly = transport({ ...chain, enabled: false });
    const read = await runCommand(['verify', '--project', projectId], readEnv, publicationOnly);
    expect(read).toMatchObject({ body: { liveProjectId: projectId }, exitCode: 2 });
    const { checks } = read.body as { checks: { operation: string; status: string }[] };
    expect(checks.filter((check) => check.status === 'failed')).toEqual([]);
    expect(checks).toEqual(expect.arrayContaining([
      { operation: 'SponsorFlow read published Atlantic policy', status: 'passed' },
      { operation: 'QuotaGuard read live allowance', status: 'passed' },
      expect.objectContaining({ operation: 'SponsorKit prepare and attach native signature', status: 'blocked' }),
    ]));
    expect(chain.reserve).not.toHaveBeenCalled();

    const verified = await runCommand(['verify', '--live', '--project', projectId, '--transaction', callFile], env, fetcher);
    expect(verified).toMatchObject({ body: { liveProjectId: projectId, nativeHash: hash }, exitCode: 0 });
    expect(chain.publish).toHaveBeenCalledTimes(1);
    expect(chain.reserve).toHaveBeenCalledTimes(1);
    expect(chain.reserve.mock.calls[0]?.[0].projectId).toBe(projectId);
    expect(chain.setPaused).not.toHaveBeenCalled();
    await expect(runCommand(['project', 'get', '--project', projectId], env, fetcher)).resolves.toMatchObject({
      body: { project: { activeVersion: 1, archived: false, paused: false } },
    });
    await expect(runCommand(['key', 'list', '--project', projectId], env, fetcher)).resolves.toMatchObject({
      body: { keys: [expect.objectContaining({ revokedAt: expect.any(String) })] },
    });
  }, 15_000);

  it('creates a project key in an exclusive private file and cleans up sessions and keys', async () => {
    const fetcher = transport();
    const verificationLocal = accountEnvironment();
    await runCommand(['account', 'create'], verificationLocal, fetcher);
    const created = await runCommand(['project', 'create', '--name', 'CLI integration'], verificationLocal, fetcher);
    const projectId = (created.body as { project: { id: string } }).project.id;
    const args = ['--project', projectId];
    const file = join(temporaryDirectory, 'project-key');
    const keyCommand = ['key', 'create', '--name', 'CLI test', '--out', file, ...args];
    const generated = await runCommand(keyCommand, verificationLocal, fetcher);
    const secret = (await readFile(file, 'utf8')).trim();
    expect(secret).toMatch(/^so_[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(generated.body)).not.toContain(secret);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await expect(runCommand(keyCommand, verificationLocal, fetcher)).rejects.toMatchObject({ code: 'KEY_FILE_UNAVAILABLE' });

    const issuedId = (generated.body as { key: { id: string } }).key.id;
    await expect(runCommand(['key', 'list', ...args], verificationLocal, fetcher)).resolves.toMatchObject({
      body: { keys: [expect.objectContaining({ id: issuedId })] },
    });
    const projectEnv = { SPONSOROS_BASE_URL: origin, SPONSOROS_API_KEY: secret };
    await expect(runCommand(['quota', 'get', ...args], projectEnv, fetcher)).resolves.toMatchObject({
      body: { source: 'unavailable' },
    });
    const transactionPath = join(temporaryDirectory, 'transaction.json');
    await writeFile(transactionPath, JSON.stringify({ to: target, sender: target, data: '0x1e0cf379' }));
    await expect(runCommand(['preflight', '--transaction', transactionPath, ...args], projectEnv, fetcher)).resolves.toMatchObject({
      body: { eligible: false, code: 'NO_ACTIVE_POLICY' },
    });
    const idempotencyKey = randomUUID();
    const rejection = await runCommand(['sponsor', 'prepare', '--transaction', transactionPath, '--idempotency-key', idempotencyKey, ...args], projectEnv, fetcher)
      .catch((error: unknown) => error);
    expect(rejection).toMatchObject({ code: 'NO_ACTIVE_POLICY', status: 409, details: { requestId: expect.any(String), idempotencyKey } });
    const { details } = rejection as { details: { requestId: string } };
    await expect(runCommand(['sponsor', 'status', '--request', details.requestId, ...args], projectEnv, fetcher)).resolves.toMatchObject({
      body: { id: details.requestId, status: 'rejected', code: 'NO_ACTIVE_POLICY', hash: null, receipt: null },
    });

    await runCommand(['key', 'revoke', '--key', issuedId, ...args], verificationLocal, fetcher);
    await expect(runCommand(['quota', 'get', ...args], projectEnv, fetcher)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS', status: 401,
    });
    await runCommand(['project', 'archive', ...args], verificationLocal, fetcher);
    await expect(runCommand(['project', 'restore', ...args], verificationLocal, fetcher)).resolves.toMatchObject({
      body: { project: { archived: false } },
    });

    const mutations = fetcher.mock.calls
      .map(([input, init]) => new Request(input, init))
      .filter((request) => request.method === 'POST' || request.method === 'PATCH');
    expect(mutations.every((request) => request.headers.get('origin') === origin)).toBe(true);
    expect(mutations.filter((request) => request.headers.has('authorization')).every((request) => !request.headers.has('cookie'))).toBe(true);
  });

});
