import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, test, vi } from 'vitest';
import { type ChainAdapter, type ChainObservation, type Hex, ServiceError } from '../src/chain.js';
import { createService } from '../src/service.js';
import { seedPolicy, seedTransaction } from '../src/policy.js';
import { startTestDatabase } from './test-database.js';

let database: Awaited<ReturnType<typeof startTestDatabase>>;
const origin = 'http://localhost:3000';
const reconcileSecret = randomUUID();
beforeAll(async () => { database = await startTestDatabase(); }, 40_000);
afterAll(async () => { await database?.stop(); });

function server(chain?: ChainAdapter, trustVercelIp = false) {
  const app = createService({ db: database.db, origin, chain, trustVercelIp, reconcileSecret });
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

function account() {
  return { email: randomUUID() + '@example.com', password: randomUUID() };
}

async function operator(send: ReturnType<typeof server>) {
  return { cookie: cookie(await send('/accounts', 'POST', account())) };
}

async function createProject(send: ReturnType<typeof server>, asOperator: Record<string, string>, activate = true) {
  const created = await send('/projects', 'POST', { name: 'Project ' + randomUUID() }, asOperator);
  assert.equal(created.status, 201);
  const { project } = await created.json();
  const path = '/projects/' + project.id;
  const draft = await send(path + '/policies', 'POST', { policy: seedPolicy }, asOperator);
  assert.equal(draft.status, 201);
  const { version } = await draft.json();
  if (activate) {
    await database.db.collection('projects').updateOne({ id: project.id }, { $set: { live_sponsorship: true } });
    assert.equal((await send(path + '/policies/' + version.version + '/activate', 'POST', undefined, asOperator)).status, 200);
  }
  return path;
}

test('anyone can create an account and sign back in with their own password', async () => {
  const send = server();
  const input = account();
  const signedUp = await send('/accounts', 'POST', { ...input, email: ' ' + input.email.toUpperCase() + ' ' });
  const first = { cookie: cookie(signedUp) };
  assert.match(signedUp.headers.get('set-cookie')!, /; HttpOnly; SameSite=Lax/);
  const profile = await signedUp.json();
  assert.equal(profile.role, 'operator');
  assert.equal(profile.account.email, input.email);
  assert.deepEqual(Object.keys(profile.account).sort(), ['email', 'id']);
  assert.deepEqual(await send('/session', 'GET', undefined, first).then((response) => response.json()), profile);
  const stored = await database.db.collection('accounts').findOne({ email: input.email });
  assert(stored);
  assert.equal(JSON.stringify(stored).includes(input.password), false);

  assert.equal((await send('/sessions', 'DELETE', undefined, first)).status, 204);
  assert.deepEqual(await send('/session', 'GET', undefined, first).then((response) => response.json()), { role: 'anonymous' });
  assert.equal((await send('/sessions', 'POST', { password: input.password })).status, 400);
  assert.equal((await send('/sessions', 'POST', { ...input, password: randomUUID() })).status, 401);
  const signedIn = await send('/sessions', 'POST', input);
  const second = { cookie: cookie(signedIn) };
  assert.notEqual(first.cookie, second.cookie);
  assert.deepEqual(await signedIn.json(), profile);
});

test('validates account signup and creates a single account for identical email submissions', async () => {
  const send = server();
  const input = account();
  const csrf = await send('/accounts', 'POST', input, { origin: 'https://example.test' });
  assert.equal(csrf.status, 403);
  assert.equal((await send('/accounts', 'POST', { ...input, password: 'short' })).status, 400);
  assert.equal((await send('/accounts', 'POST', { ...input, role: 'operator' })).status, 400);
  const registrations = await Promise.all([
    send('/accounts', 'POST', input),
    send('/accounts', 'POST', { ...input, email: input.email.toUpperCase() }),
  ]);
  assert.deepEqual(registrations.map(({ status }) => status).sort(), [201, 409]);
  const conflict = registrations.find(({ status }) => status === 409)!;
  assert.equal((await conflict.json()).error.code, 'ACCOUNT_EXISTS');
  assert.equal(await database.db.collection('accounts').countDocuments({ email: input.email }), 1);
});

test('retires shared sessions and leaves legacy projects unclaimed', async () => {
  const send = server();
  const token = randomBytes(32).toString('base64url');
  const legacy = { cookie: 'sponsoros_session=' + token };
  const projectId = randomUUID();
  await database.db.collection('sessions').insertOne({
    id: randomUUID(), role: 'operator', digest: createHash('sha256').update(token).digest('hex'),
    expires_at: new Date(Date.now() + 60_000),
  });
  await database.db.collection('projects').insertOne({ id: projectId, owner_key: 'operator' });
  assert.deepEqual(await send('/session', 'GET', undefined, legacy).then((res) => res.json()), { role: 'anonymous' });
  const owner = await operator(send);
  assert.equal((await send('/projects/' + projectId, 'GET', undefined, owner)).status, 404);
  assert.deepEqual(await send('/projects', 'GET', undefined, owner).then((res) => res.json()), { projects: [] });
});

test('limits repeated public signup attempts from the same Vercel client', async () => {
  const send = server(undefined, true);
  const headers = { 'x-vercel-forwarded-for': '192.0.2.36' };
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      assert.equal((await send('/accounts', 'POST', {}, headers)).status, 400);
    }
    assert.equal((await send('/accounts', 'POST', account(), headers)).status, 429);
    assert.equal((await send('/accounts', 'POST', account(), { 'x-vercel-forwarded-for': '192.0.2.37' })).status, 201);
  } finally {
    vi.useRealTimers();
  }
});

test('isolates dashboard projects, activity, policies and keys across signed-in accounts', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const owner = await operator(send);
  const visitor = await operator(send);
  const ownerPath = await createProject(send, owner);
  const visitorPath = await createProject(send, visitor, false);
  const id = ownerPath.split('/').at(-1)!;
  const visitorId = visitorPath.split('/').at(-1)!;
  const projects = await send('/projects', 'GET', undefined, visitor).then((res) => res.json());
  assert.deepEqual(projects.projects.map((project: { id: string }) => project.id), [visitorId]);
  for (const route of ['', '/keys', '/policies', '/quotas', '/audit']) {
    assert.equal((await send(ownerPath + route, 'GET', undefined, visitor)).status, 404);
  }
  assert.equal((await send(ownerPath, 'PATCH', { name: 'Visitor project' }, visitor)).status, 404);
  assert.equal((await send(ownerPath + '/requests', 'POST', { transaction: seedTransaction }, visitor)).status, 404);
  const issued = await send(ownerPath + '/keys', 'POST', { name: 'Owner integration' }, owner);
  assert.equal(issued.status, 201);
  const { key, secret } = await issued.json();
  assert.equal((await send(ownerPath + '/keys/' + key.id, 'DELETE', undefined, visitor)).status, 404);
  const authorization = 'Bearer ' + secret;
  const created = await send(ownerPath + '/requests', 'POST', { transaction: seedTransaction }, {
    authorization, 'idempotency-key': randomUUID(),
  });
  assert.equal(created.status, 201);
  const { request } = await created.json();
  assert.equal((await send(ownerPath + '/requests/' + request.id, 'GET', undefined, visitor)).status, 404);
  assert.equal((await send(visitorPath + '/requests/' + request.id, 'GET', undefined, visitor)).status, 404);
  const ownerActivity = await send('/activity?project=' + id, 'GET', undefined, owner).then((res) => res.json());
  assert.equal(ownerActivity.totals.requests, 1);
  for (const route of ['/activity', '/activity?project=' + id]) {
    const visitorActivity = await send(route, 'GET', undefined, visitor).then((res) => res.json());
    assert.equal(visitorActivity.totals.requests, 0);
    assert.deepEqual(visitorActivity.requests, []);
  }
});

test('public account projects cannot spend from the hosted payer before provisioning', async () => {
  const { chain } = chainBehavior();
  chain.checkAllocation.mockRejectedValueOnce(new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'Funding is unavailable.'));
  const send = server(chain);
  const owner = await operator(send);
  assert.equal((await send('/projects', 'POST', { name: 'New project', liveSponsorship: true }, owner)).status, 400);
  const path = await createProject(send, owner, false);
  const activation = await send(path + '/policies/1/activate', 'POST', undefined, owner);
  assert.equal(activation.status, 422);
  assert.equal((await activation.json()).error.code, 'PROJECT_FUNDING_REQUIRED');
  const { project } = await send(path, 'GET', undefined, owner).then((res) => res.json());
  assert.equal(project.liveSponsorship, false);
  assert.equal(project.pendingPolicyVersion, null);
  assert.equal((await send(path + '/keys', 'POST', { name: 'Draft integration' }, owner)).status, 201);
  assert.equal(chain.publish.mock.calls.length, 0);
});

test('a withdrawal stops new reservations and queued broadcasts', async () => {
  const { chain } = chainBehavior(('0x' + 'b'.repeat(64)) as Hex);
  const send = server(chain);
  const owner = await operator(send);
  const path = await createProject(send, owner);
  const projectId = path.split('/').at(-1)!;
  const key = await send(path + '/keys', 'POST', { name: 'Delegated integration' }, owner).then((res) => res.json());
  const headers = { authorization: 'Bearer ' + key.secret, 'idempotency-key': randomUUID() };
  const body = { transaction: seedTransaction };
  const { request } = await send(path + '/requests', 'POST', body, headers).then((res) => res.json());
  chain.status.mockImplementationOnce(async () => {
    await database.db.collection('projects').updateOne({ id: projectId }, { $set: { live_sponsorship: false } });
    return null;
  });
  assert.equal((await send(path + '/requests/' + request.id + '/signature', 'POST', { signature }, headers)).status, 503);
  assert.equal((await send('/reconcile', 'GET', undefined, { authorization: 'Bearer ' + reconcileSecret })).status, 200);
  assert.equal((await send(path + '/eligibility', 'POST', body, headers).then((res) => res.json())).code, 'LIVE_UNAVAILABLE');
  assert.equal((await send(path + '/quotas', 'GET', undefined, headers).then((res) => res.json())).source, 'unavailable');
  const retry = await send(path + '/requests', 'POST', body, headers);
  assert.equal(retry.status, 503);
  const { error } = await retry.json();
  assert.equal(error.code, 'LIVE_UNAVAILABLE');
  assert.equal(error.details?.requestId, undefined, 'The existing signed request is not evidence for this denial');
  assert.equal((await send(path + '/requests', 'POST', body, { ...headers, 'idempotency-key': randomUUID() })).status, 503);
  assert.equal(await database.db.collection('sponsorship_requests').countDocuments({ project_id: projectId }), 1);
  assert.equal(chain.preflight.mock.calls.length, 0);
  assert.equal(chain.quotas.mock.calls.length, 0);
  assert.equal(chain.reserve.mock.calls.length, 1);
  assert.equal(chain.status.mock.calls.length, 1);
  assert.equal(chain.broadcast.mock.calls.length, 0);
});

test('HTTP workflow isolates project API keys, enforces active policy, and revokes credentials', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  assert.deepEqual(await send('/health').then((response) => response.json()), { status: 'ok' });
  assert.equal((await send('/projects')).status, 401);
  assert.equal((await send('/sessions', 'POST', account())).status, 401);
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
  assert.equal((await eligible.json()).code, 'ELIGIBLE');
  const keys = await send(project + '/keys', 'GET', undefined, asOperator).then((response) => response.text());
  assert.equal(keys.includes(secret), false);
  assert.equal((await send(project + '/keys/' + key.id, 'DELETE', undefined, asOperator)).status, 204);
  assert.equal((await send(project + '/quotas', 'GET', undefined, { authorization })).status, 401);
  assert.equal((await send('/sessions', 'DELETE', undefined, asOperator)).status, 204);
  assert.equal((await send('/projects', 'GET', undefined, asOperator)).status, 401);
});

test('draft settings persist without falsely activating a live policy', async () => {
  const send = server();
  const asOperator = await operator(send);
  const path = await createProject(send, asOperator, false);
  const activation = await send(path + '/policies/1/activate', 'POST', undefined, asOperator);
  assert.equal(activation.status, 503);
  assert.equal((await activation.json()).error.code, 'LIVE_UNAVAILABLE');
  assert.equal((await send(path, 'GET', undefined, asOperator).then((r) => r.json())).project.activeVersion, null);
  assert.equal((await send(path + '/quotas', 'GET', undefined, asOperator).then((r) => r.json())).source, 'unavailable');
  assert.equal((await send('/demo', 'POST', undefined, asOperator)).status, 404);
  assert.equal((await send(path + '/simulations', 'GET', undefined, asOperator)).status, 404);
});

test('records distinct admission rejections for SponsorWatch and replays an idempotent denial', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const owner = await operator(send);
  const path = await createProject(send, owner, false);
  const projectId = path.split('/').at(-1)!;
  const { secret } = await send(path + '/keys', 'POST', { name: 'Activity test' }, owner).then((response) => response.json());
  const authorization = 'Bearer ' + secret;
  const firstKey = randomUUID();
  const attempt = (key: string, transaction = seedTransaction) => send(path + '/requests', 'POST', { transaction }, { authorization, 'idempotency-key': key });

  const preview = await send(path + '/policies/1/preview', 'POST', { transaction: seedTransaction }, { authorization });
  assert.equal((await preview.json()).eligibility.code, 'ELIGIBLE');
  const denied = await attempt(firstKey);
  const { error } = await denied.json();
  assert.equal(denied.status, 409);
  assert.equal(error.code, 'NO_ACTIVE_POLICY');
  assert.equal(typeof error.details?.requestId, 'string');
  assert.equal((await (await attempt(firstKey)).json()).error.details.requestId, error.details.requestId);
  assert.equal((await (await attempt(firstKey, { ...seedTransaction, data: '0x12345678' })).json()).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await attempt(randomUUID())).status, 409);

  const recorded = await send(path + '/requests/' + error.details.requestId + '?refresh=false', 'GET', undefined, { authorization });
  const { request } = await recorded.json();
  assert.equal(request.status, 'rejected');
  assert.equal(request.hash, null);
  assert.equal(request.receipt, null);
  assert.equal(request.feeWei, null);
  const { totals } = await send('/activity?project=' + projectId + '&status=rejected', 'GET', undefined, owner).then((response) => response.json());
  assert.equal(totals.requests, 2);
  assert.equal(totals.rejected, 2);
  assert.equal(totals.successful, 0);
  assert.equal(totals.settledSpendWei, '0');
  assert.equal(chain.reserve.mock.calls.length, 0);
  assert.equal(chain.broadcast.mock.calls.length, 0);
});

test('previews saved rules with the project SDK key and performs no on-chain work', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const owner = await operator(send);
  const path = await createProject(send, owner, false);
  const { secret } = await send(path + '/keys', 'POST', { name: 'Preview SDK' }, owner).then((response) => response.json());
  const headers = { authorization: 'Bearer ' + secret };
  const transaction = seedTransaction;
  const preview = await send(path + '/policies/1/preview', 'POST', { transaction }, headers);
  assert.equal(preview.status, 200);
  const result = await preview.json();
  assert.equal(result.mode, 'draft');
  assert.equal(result.version, 1);
  assert.equal(result.eligibility.code, 'ELIGIBLE');
  const changed = { ...transaction, data: '0x12345678' };
  const rejected = await send(path + '/policies/1/preview', 'POST', { transaction: changed }, headers);
  assert.equal((await rejected.json()).eligibility.code, 'UNSUPPORTED_FUNCTION');
  assert.equal((await send(path + '/policies/2/preview', 'POST', { transaction }, headers)).status, 404);
  assert.equal((await send(path + '/policies/1/publish', 'POST', undefined, headers)).status, 403);
  assert.equal(chain.preflight.mock.calls.length, 0);
  assert.equal(chain.reserve.mock.calls.length, 0);
  assert.equal(chain.publish.mock.calls.length, 0);
});

test('reconciles a queued policy independently of native sponsorship', async () => {
  const { chain } = chainBehavior();
  const checkAllocation = vi.fn<ChainAdapter['checkAllocation']>(async () => ({ projectPaused: false }));
  checkAllocation.mockRejectedValue(new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'The project is awaiting a confirmed quota.'));
  const send = server({ ...chain, enabled: false, checkAllocation });
  assert.deepEqual(await send('/readiness').then((res) => res.json()), {
    network: 'pharos-atlantic', chainId: 688689, live: false, policyPublication: true, operatorAvailable: true,
    blockers: ['Atlantic sponsorship configuration is unavailable.'],
  });
  const owner = await operator(send);
  const path = await createProject(send, owner, false);
  const publish = () => send(path + '/policies/1/publish', 'POST', undefined, owner);
  const queue = async () => {
    const response = await publish();
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.equal(body.state, 'queued');
    assert.equal(body.project.pendingPolicyVersion, 1);
    assert.equal(body.project.activeVersion, null);
    assert.equal(typeof body.project.publicationRequestedAt, 'string');
    return body.project;
  };
  const first = await queue();
  assert.equal((await queue()).publicationRequestedAt, first.publicationRequestedAt);
  const cancelled = await send(path + '/policies/1/publish', 'DELETE', undefined, owner);
  assert.equal((await cancelled.json()).project.pendingPolicyVersion, null);
  await queue();
  assert.equal(chain.publish.mock.calls.length, 0);
  assert.equal(checkAllocation.mock.calls.length, 3);

  checkAllocation.mockResolvedValue({ projectPaused: false });
  const cron = () => send('/publish-policies', 'GET', undefined, { authorization: 'Bearer ' + reconcileSecret });
  assert.equal((await cron()).status, 200);
  const ready = await send(path, 'GET', undefined, owner).then((response) => response.json());
  assert.equal(ready.project.activeVersion, 1);
  assert.equal(ready.project.pendingPolicyVersion, null);
  assert.equal(ready.project.liveSponsorship, true);
  const { secret } = await send(path + '/keys', 'POST', { name: 'Publication regression' }, owner).then((res) => res.json());
  const headers = { authorization: 'Bearer ' + secret };
  const eligibility = await send(path + '/eligibility', 'POST', { transaction: seedTransaction }, headers);
  assert.equal((await eligibility.json()).code, 'LIVE_UNAVAILABLE');
  const denied = await send(path + '/requests', 'POST', { transaction: { ...seedTransaction, value: '1' } }, {
    ...headers, 'idempotency-key': randomUUID(),
  });
  assert.equal(denied.status, 422);
  const { error } = await denied.json();
  assert.equal(error.code, 'NONZERO_VALUE');
  const { request } = await send(path + '/requests/' + error.details.requestId, 'GET', undefined, headers).then((res) => res.json());
  assert.equal(request.status, 'rejected');
  assert.equal(request.hash, null);
  assert.equal(request.feeWei, null);
  assert.equal(chain.reserve.mock.calls.length, 0);
  const history = await send(path + '/policies', 'GET', undefined, owner).then((response) => response.json());
  assert.equal(history.policies[0].activationHash, operatorTx);
  assert.equal((await publish()).status, 200);
  assert.equal((await cron()).status, 200);
  assert.equal(chain.publish.mock.calls.length, 1);
});

test('keeps submitted publication evidence and rejects stale changes to the queue', async () => {
  const { chain } = chainBehavior();
  chain.checkAllocation.mockRejectedValue(new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'The project is awaiting a confirmed quota.'));
  const send = server(chain);
  const owner = await operator(send);
  const path = await createProject(send, owner, false);
  const publish = (version: number) => send(path + '/policies/' + version + '/publish', 'POST', undefined, owner);
  assert.equal((await publish(1)).status, 202);
  assert.equal((await send(path + '/policies', 'POST', { policy: seedPolicy }, owner)).status, 201);
  assert.equal((await publish(2)).status, 202);
  assert.equal((await publish(1)).status, 409);
  assert.equal((await send(path + '/policies/1/publish', 'DELETE', undefined, owner)).status, 409);

  chain.checkAllocation.mockResolvedValue({ projectPaused: false });
  chain.publish.mockImplementationOnce(async ({ onSubmitted }) => {
    await onSubmitted?.(operatorTx);
    throw new ServiceError(503, 'PUBLICATION_PENDING', 'Waiting for confirmation.');
  });
  const waiting = await publish(2);
  assert.equal(waiting.status, 202);
  assert.equal((await waiting.json()).project.activeVersion, null);
  const history = await send(path + '/policies', 'GET', undefined, owner).then((response) => response.json());
  assert.equal(history.policies[0].submissionHash, operatorTx);
  assert.equal(history.policies[0].activationHash, null);
  assert.equal((await send(path + '/policies/2/publish', 'DELETE', undefined, owner)).status, 409);
  const confirmed = await publish(2);
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).project.activeVersion, 2);
  assert.equal(chain.publish.mock.calls[1]?.[0].submittedHash, operatorTx);
});

test('managed publication submission requires both credentials and queues the exact project without signing', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const owner = await operator(send);
  const path = await createProject(send, owner, false);
  const anotherPath = await createProject(send, owner, false);
  const id = path.split('/').at(-1);
  const { secret } = await send(path + '/keys', 'POST', { name: 'Delegated project' }, owner).then((response) => response.json());
  await database.db.collection('projects').updateOne({ id }, { $set: { live_sponsorship: true } });
  const request = { projectId: id, version: 1 };
  const key = { authorization: 'Bearer ' + secret };
  const admin = { 'x-sponsoros-operations-key': reconcileSecret };
  assert.equal((await send('/publish-policies', 'POST', request, key)).status, 401);
  assert.equal((await send('/publish-policies', 'POST', request, admin)).status, 403);
  assert.equal((await send('/publish-policies', 'POST', { ...request, projectId: anotherPath.split('/').at(-1) }, { ...admin, ...key })).status, 404);
  const submitted = await send('/publish-policies', 'POST', request, { ...admin, ...key });
  assert.equal(submitted.status, 202);
  assert.equal((await submitted.json()).project.pendingPolicyVersion, 1);
  assert.equal(chain.checkAllocation.mock.calls.length, 0);
  assert.equal(chain.publish.mock.calls.length, 0);
});

const payer = '0x0000000000000000000000000000000000000003';
const hash = ('0x' + 'a'.repeat(64)) as Hex;
const operatorTx = ('0x' + 'd'.repeat(64)) as Hex;
const signature = { r: '0x' + '1'.repeat(64), s: '0x' + '2'.repeat(64), yParity: 0 };

function chainBehavior(txHash = hash) {
  let observation: ChainObservation | null = null;
  const chain = {
    enabled: true,
    policyPublication: true,
    checkAllocation: vi.fn(async () => ({ projectPaused: false })),
    publish: vi.fn<ChainAdapter['publish']>(async () => ({ hash: operatorTx })),
    setPaused: vi.fn<ChainAdapter['setPaused']>(async () => ({ hash: operatorTx })),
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

test('policy versions, pause and archive reconcile with the chain', async () => {
  const { chain } = chainBehavior();
  const send = server(chain);
  const asOperator = await operator(send);
  const path = await createProject(send, asOperator);
  const { policies } = await send(path + '/policies', 'GET', undefined, asOperator).then((r) => r.json());
  assert.equal(policies[0].activationHash, operatorTx);
  assert.equal((await send(path + '/pause', 'POST', { paused: true }, asOperator)).status, 200);
  assert.equal((await send(path + '/pause', 'POST', { paused: false }, asOperator)).status, 200);
  assert.equal((await send(path, 'PATCH', { archived: true }, asOperator)).status, 200);
  assert.deepEqual(chain.setPaused.mock.calls.map(([input]) => input.paused), [true, false, true]);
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
  const stored = await database.db.collection('sponsorship_requests').findOne({ id: prepared.id });
  assert(stored);
  assert.equal(stored.status, 'submission_pending');
  assert.equal(stored.hash, hash);
  assert.equal(stored.raw, '0x5300');
  await database.db.collection('sponsorship_requests').updateOne({ id: prepared.id }, { $set: { checked_at: null } });
  const snapshot = await send(request + '?refresh=false', 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(snapshot.request.status, 'submission_pending');
  assert.equal(chain.broadcast.mock.calls.length, 1);
  assert.equal((await send(request, 'GET', undefined, asOperator).then((response) => response.json())).request.status, 'submitted');
  assert.deepEqual(chain.broadcast.mock.calls, [[{ hash, raw: '0x5300' }], [{ hash, raw: '0x5300' }]]);

  setObservation({ status: 'confirmed', hash, receipt: { status: '0x1' }, feePayer: payer, feeWei: '123' });
  await database.db.collection('sponsorship_requests').updateOne({ id: prepared.id }, { $set: { checked_at: null } });
  const confirmed = await send(request, 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(confirmed.request.status, 'confirmed');
  assert.equal(confirmed.request.feeWei, null);

  setObservation({ status: 'confirmed', hash, receipt: { status: '0x1' }, feePayer: payer, feeWei: '123', settlement: { chargedWei: '123' } });
  await database.db.collection('sponsorship_requests').updateOne({ id: prepared.id }, { $set: { checked_at: null } });
  const { totals } = await send('/activity?project=' + project.split('/').at(-1), 'GET', undefined, asOperator).then((response) => response.json());
  assert.equal(totals.successful, 1);
  assert.equal(totals.settledSpendWei, '123');
  assert.equal(totals.unresolvedSpend, 0);
  assert.equal(chain.reserve.mock.calls.length, 1);
});
