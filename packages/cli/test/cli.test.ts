import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createService } from '../../service/src/service.js';
import { startTestDatabase } from '../../service/test/test-database.js';
import { runCommand } from '../src/commands.js';

const origin = 'https://example.sponsoros.invalid';
const operatorPassword = randomUUID();
const target = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
const verificationLocal = {
  SPONSOROS_BASE_URL: origin,
  SPONSOROS_OPERATOR_PASSWORD: operatorPassword,
};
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

function transport() {
  const service = createService({ db: database.db, origin, operatorPassword });
  return vi.fn<typeof fetch>(async (input, init) => service(new Request(input, init)));
}

describe('SponsorOS operator CLI', () => {
  it('verifies real persisted operations and reports unavailable native sponsorship separately', async () => {
    const fetcher = transport();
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

  it('creates a project key in an exclusive private file and cleans up sessions and keys', async () => {
    const fetcher = transport();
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
    await expect(runCommand(['sponsor', 'prepare', '--transaction', transactionPath, '--idempotency-key', randomUUID(), ...args], projectEnv, fetcher)).rejects.toMatchObject({
      code: 'NO_ACTIVE_POLICY', status: 409,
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
