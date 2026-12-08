import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, test, vi } from 'vitest';
import { type ChainAdapter, type ChainObservation, type Hex, ServiceError } from '../src/chain.js';
import { createService } from '../src/service.js';
import { seedPolicy, seedTransaction } from '../src/policy.js';
import { startTestDatabase } from './test-database.js';

let database: Awaited<ReturnType<typeof startTestDatabase>>;
const origin = 'http://localhost:3000';
const password = randomUUID();

beforeAll(async () => { database = await startTestDatabase(); }, 40_000);
afterAll(async () => { await database?.stop(); });

function server(chain?: ChainAdapter) {
  const app = createService({ pool: database.pool, origin, operatorPassword: password, chain });
  return function send(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) {
    return app(new Request(origin + '/api/v1' + path, {
      method,
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  };
}

function cookie(response: Response) {
  assert.equal(response.status, 201);
  return response.headers.get('set-cookie')!.split(';')[0];
}

async function operator(send: ReturnType<typeof server>) {
  return { cookie: cookie(await send('/sessions', 'POST', { password })) };
}

async function createProject(send: ReturnType<typeof server>, asOperator: Record<string, string>) {
  const created = await send('/projects', 'POST', { name: 'Project ' + randomUUID() }, asOperator);
  assert.equal(created.status, 201);
  const { project } = await created.json();
  const path = '/projects/' + project.id;
  const draft = await send(path + '/policies', 'POST', { policy: seedPolicy }, asOperator);
  assert.equal(draft.status, 201);
  const { version } = await draft.json();
  assert.equal((await send(path + '/policies/' + version.version + '/activate', 'POST', undefined, asOperator)).status, 200);
  return path;
}

test('HTTP workflow isolates project API keys, enforces active policy, and revokes credentials', async () => {
  const send = server();
  assert.deepEqual(await send('/health').then((response) => response.json()), { status: 'ok' });
  assert.equal((await send('/projects')).status, 401);
  assert.equal((await send('/sessions', 'POST', { password: 'wrong' })).status, 401);
  const asOperator = await operator(send);
  assert.equal((await send('/projects', 'POST', { name: 'untrusted origin' }, { ...asOperator, origin: 'https://example.test' })).status, 403);
  const project = await createProject(send, asOperator);
  const separate = await createProject(send, asOperator);
  assert.equal((await send(project + '/policies', 'POST', { policy: { ...seedPolicy, calls: [] } }, asOperator)).status, 400);
  const issue = await send(project + '/keys', 'POST', { name: 'SDK integration' }, asOperator);
  const { key, secret } = await issue.json();
  const authorization = 'Bearer ' + secret;
  assert.equal((await send(separate + '/quotas', 'GET', undefined, { authorization })).status, 404);
  const disallowed = await send(project + '/eligibility', 'POST', {
    transaction: { ...seedTransaction, data: '0x12345678' },
  }, { authorization });
  assert.equal((await disallowed.json()).code, 'UNSUPPORTED_FUNCTION');
  const eligible = await send(project + '/eligibility', 'POST', { transaction: seedTransaction }, { authorization });
  assert.equal((await eligible.json()).code, 'LIVE_UNAVAILABLE');
  const keys = await send(project + '/keys', 'GET', undefined, asOperator).then((response) => response.text());
  assert.equal(keys.includes(secret), false);
  assert.equal((await send(project + '/keys/' + key.id, 'DELETE', undefined, asOperator)).status, 204);
  assert.equal((await send(project + '/quotas', 'GET', undefined, { authorization })).status, 401);
  assert.equal((await send('/sessions', 'DELETE', undefined, asOperator)).status, 204);
  assert.equal((await send('/projects', 'GET', undefined, asOperator)).status, 401);
});

test('guided demo keeps project and simulation records scoped to its session', async () => {
  const send = server();
  const opened = await send('/demo', 'POST');
  const asDemo = { cookie: cookie(opened) };
  const { project, demoLive } = await opened.json();
  const projectPath = '/projects/' + project.id;
  assert.equal(demoLive, false);
  const openAgain = await send('/demo', 'POST', undefined, asDemo);
  assert.equal((await openAgain.json()).project.id, project.id);
  const otherDemo = { cookie: cookie(await send('/demo', 'POST')) };
  assert.equal((await send(projectPath, 'GET', undefined, otherDemo)).status, 404);
  assert.equal((await send(projectPath + '/keys', 'POST', { name: 'demo key' }, asDemo)).status, 403);
  const simulation = await send(projectPath + '/simulations', 'POST', { scenarios: ['eligible', 'concurrent'] }, asDemo);
  assert.equal(simulation.status, 201);
  const report = (await simulation.json()).simulation;
  assert.equal(report.kind, 'simulation');
  assert.equal(report.results.length, 2);
  const { simulations } = await send(projectPath + '/simulations', 'GET', undefined, asDemo).then((response) => response.json());
  assert.equal(simulations[0].id, report.id);
  assert.equal((await send('/demo/execute', 'POST', undefined, asDemo)).status, 503);
  const { totals } = await send('/activity', 'GET', undefined, asDemo).then((response) => response.json());
  assert.equal(totals.requests, 0);
  assert.equal(totals.settledSpendWei, '0');
});

const payer = '0x0000000000000000000000000000000000000003';
const hash = ('0x' + 'a'.repeat(64)) as Hex;
const operatorTx = ('0x' + 'd'.repeat(64)) as Hex;
const signature = { r: '0x' + '1'.repeat(64), s: '0x' + '2'.repeat(64), yParity: 0 };

function chainBehavior(txHash = hash) {
  let observation: ChainObservation | null = null;
  const chain = {
    enabled: true,
    publish: vi.fn(async () => ({ hash: operatorTx })),
    setPaused: vi.fn(async () => ({ hash: operatorTx })),
    preflight: vi.fn(async () => ({ eligible: true, code: 'ELIGIBLE', message: 'Eligible.' })),
    quotas: vi.fn(async () => ({
      source: 'onchain' as const,
      paused: false,
      limits: { walletDaily: 5, walletWeekly: 15, projectDaily: 20, projectWeekly: 100, dailyBudgetWei: '100', weeklyBudgetWei: '200', maxGas: '250000', maxFeePerGasWei: '1500000000' },
    })),
    reserve: vi.fn<ChainAdapter['reserve']>(async ({ transaction }) => ({
      transaction: {
        chainId: 688689, nonce: '1', to: transaction.to, value: '0', data: transaction.data, gasLimit: '200000',
        maxFeePerGas: '1500000000', maxPriorityFeePerGas: '0', payer, payerData: '0x',
      },
      senderDigest: operatorTx,
      reservationHash: operatorTx,
    })),
    assemble: vi.fn(async () => ({ hash: txHash, raw: '0x5300' as const })),
    broadcast: vi.fn<ChainAdapter['broadcast']>(async () => {}),
    status: vi.fn(async () => observation),
  } satisfies ChainAdapter;
  return { chain, setObservation: (next: ChainObservation) => { observation = next; } };
}

test('preparation recovers the same reservation after a transient failure', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const asOperator = await operator(send);
  const project = await createProject(send, asOperator);
  const path = project + '/requests';
  const headers = { ...asOperator, 'idempotency-key': 'retry-' + randomUUID() };
  const body = { transaction: seedTransaction };
  chain.reserve.mockRejectedValueOnce(new ServiceError(503, 'LIVE_RPC_UNAVAILABLE', 'Reservation response unavailable.'));
  assert.equal((await send(path, 'POST', body, headers)).status, 503);
  chain.preflight.mockResolvedValue({ eligible: false, code: 'NONCE_RESERVED', message: 'The nonce already has a reservation.' });
  assert.equal((await send(path, 'POST', body, headers)).status, 201);
  assert.equal(chain.reserve.mock.calls.length, 2);
  assert.equal(chain.reserve.mock.calls[0][0].requestId, chain.reserve.mock.calls[1][0].requestId);
});

test('live demo claims follow the original session project and appear under the funding project', async () => {
  const { chain } = chainBehavior(('0x' + 'b'.repeat(64)) as Hex);
  const setup = server(chain);
  const asOperator = await operator(setup);
  const chainProject = await createProject(setup, asOperator);
  const demoProjectId = chainProject.split('/').at(-1)!;
  const send = server({
    ...chain,
    demoProjectId,
    demoTransaction: seedTransaction,
    demoSign: async () => ({ r: signature.r as Hex, s: signature.s as Hex, yParity: 0 }),
  });
  const opened = await send('/demo', 'POST');
  const asDemo = { cookie: cookie(opened) };
  const { project } = await opened.json();
  const demoPath = '/projects/' + project.id;
  assert.equal((await send('/demo/execute', 'POST', undefined, asDemo)).status, 409);
  assert.equal((await send(demoPath + '/policies/1/activate', 'POST', undefined, asDemo)).status, 200);
  assert.equal((await send(demoPath + '/pause', 'POST', { paused: true }, asDemo)).status, 200);
  assert.equal((await send('/demo/execute', 'POST', undefined, asDemo)).status, 409);
  assert.equal(chain.reserve.mock.calls.length, 0);
  assert.equal((await send(demoPath + '/pause', 'POST', { paused: false }, asDemo)).status, 200);
  const started = await send('/demo/execute', 'POST', undefined, asDemo);
  assert.equal(started.status, 202);
  const requestId = (await started.json()).request.id;
  assert.equal((await send(demoPath, 'PATCH', { name: 'My demo' }, asDemo)).status, 200);
  const second = await send('/demo/execute', 'POST', undefined, asDemo);
  assert.equal((await second.json()).request.id, requestId);
  const reopened = await send('/demo', 'POST', undefined, asDemo);
  assert.equal((await reopened.json()).project.id, project.id);
  assert.equal(chain.reserve.mock.calls.length, 1);
  const activity = await send('/activity?project=' + demoProjectId, 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(activity.requests[0].id, requestId);
  assert.equal(activity.byProject[0].projectId, demoProjectId);
  assert.equal((await send(demoPath, 'PATCH', { archived: true }, asDemo)).status, 200);
  assert.equal((await send('/demo/execute', 'POST', undefined, asDemo)).status, 409);
});

test('request retries reserve once, recover ambiguous delivery, and aggregate only settlement-backed fees', async () => {
  const { chain, setObservation } = chainBehavior();
  const send = server(chain);
  const asOperator = await operator(send);
  const project = await createProject(send, asOperator);
  const path = project + '/requests';
  const sendWithKey = { ...asOperator, 'idempotency-key': 'retry-' + randomUUID() };
  const defaultIntent = { transaction: seedTransaction };
  const [a, b] = await Promise.all([send(path, 'POST', defaultIntent, sendWithKey), send(path, 'POST', defaultIntent, sendWithKey)]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const prepared = (await a.json()).request;
  assert.equal(prepared.id, (await b.json()).request.id);
  assert.equal(chain.reserve.mock.calls.length, 1);
  assert.equal((await send(path, 'POST', { transaction: { ...seedTransaction, value: '1' } }, sendWithKey)).status, 409);

  chain.broadcast.mockRejectedValueOnce(new ServiceError(503, 'LIVE_RPC_UNAVAILABLE', 'Broadcast response unavailable.'));
  const request = path + '/' + prepared.id;
  assert.equal((await send(request + '/signature', 'POST', { signature }, asOperator)).status, 503);
  const { rows: [stored] } = await database.pool.query('SELECT status,hash,raw FROM sponsorship_requests WHERE id=$1', [prepared.id]);
  assert.equal(stored.status, 'submission_pending');
  assert.equal(stored.hash, hash);
  assert.equal(stored.raw, '0x5300');
  await database.pool.query('UPDATE sponsorship_requests SET checked_at=NULL WHERE id=$1', [prepared.id]);
  assert.equal((await send(request, 'GET', undefined, asOperator).then((response) => response.json())).request.status, 'submitted');
  assert.deepEqual(chain.broadcast.mock.calls, [[{ hash, raw: '0x5300' }], [{ hash, raw: '0x5300' }]]);

  setObservation({ status: 'confirmed', hash, receipt: { status: '0x1' }, feePayer: payer, feeWei: '123' });
  await database.pool.query('UPDATE sponsorship_requests SET checked_at=NULL WHERE id=$1', [prepared.id]);
  const confirmed = await send(request, 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(confirmed.request.status, 'confirmed');
  assert.equal(confirmed.request.feeWei, null);

  setObservation({ status: 'confirmed', hash, receipt: { status: '0x1' }, feePayer: payer, feeWei: '123', settlement: { chargedWei: '123' } });
  await database.pool.query('UPDATE sponsorship_requests SET checked_at=NULL WHERE id=$1', [prepared.id]);
  const { totals } = await send('/activity?project=' + project.split('/').at(-1), 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(totals.successful, 1);
  assert.equal(totals.settledSpendWei, '123');
  assert.equal(totals.unresolvedSpend, 0);
  assert.equal(chain.reserve.mock.calls.length, 1);
});
