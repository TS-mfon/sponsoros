import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, test, vi } from 'vitest';
import { createSponsorMcp } from '../src/index.js';
import { atlanticFromEnvironment } from '../../service/src/atlantic.js';
import { seedPolicy, seedTransaction } from '../../service/src/policy.js';
import type { RequestRow } from '../../service/src/requests.js';
import { createService } from '../../service/src/service.js';
import { startTestDatabase } from '../../service/test/test-database.js';

const origin = 'https://sponsoros.test';
const projectTools = [
  'get_readiness', 'get_project', 'list_policies', 'preview_policy', 'check_eligibility', 'get_quota', 'get_transaction',
];
const chain = {
  ...atlanticFromEnvironment({}), enabled: true,
  status: vi.fn(async () => null), broadcast: vi.fn(async () => {}),
};
let database: Awaited<ReturnType<typeof startTestDatabase>>;
let api: ReturnType<typeof createService>;
let mcp: ReturnType<typeof createSponsorMcp>;
let project: Awaited<ReturnType<typeof projectFixture>>;
let other: Awaited<ReturnType<typeof projectFixture>>;

function apiRequest(path: string, method: string, body?: object, cookie?: string) {
  const headers = new Headers({ origin, 'Content-Type': 'application/json' });
  if (cookie) headers.set('Cookie', cookie);
  return api(new Request(origin + '/api/v1' + path, { method, headers, body: body && JSON.stringify(body) }));
}

async function createKey(id: string, cookie: string) {
  const response = await apiRequest(`/projects/${id}/keys`, 'POST', { name: 'MCP integration' }, cookie);
  assert.equal(response.status, 201);
  const { key, secret } = await response.json();
  return { id: key.id as string, bearer: 'Bearer ' + secret };
}

async function projectFixture() {
  const signup = await apiRequest('/accounts', 'POST', { email: `${randomUUID()}@example.com`, password: randomUUID() });
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get('Set-Cookie')!.split(';')[0]!;
  const created = await apiRequest('/projects', 'POST', { name: 'MCP project' }, cookie);
  assert.equal(created.status, 201);
  const id = (await created.json()).project.id as string;
  const saved = await apiRequest(`/projects/${id}/policies`, 'POST', { policy: seedPolicy }, cookie);
  assert.equal(saved.status, 201);
  return { id, cookie, key: await createKey(id, cookie) };
}

beforeAll(async () => {
  database = await startTestDatabase();
  api = createService({ db: database.db, origin, chain });
  mcp = createSponsorMcp(api, origin);
  project = await projectFixture();
  other = await projectFixture();
}, 40_000);

afterAll(async () => { await database?.stop(); });

function send(projectId: string, method: string, params: object = {}, authorization: string | null = project.key.bearer, extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set('Accept', 'application/json, text/event-stream');
  headers.set('Content-Type', 'application/json');
  if (authorization !== null) headers.set('Authorization', authorization);
  return mcp(new Request(`${origin}/mcp/${projectId}`, {
    method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }), projectId);
}

async function rpcBody(response: Response) {
  const body = await response.text();
  const event = body.split(/\r?\n/).find((line) => line.startsWith('data: {'));
  return JSON.parse(event ? event.slice(6) : body);
}

async function tool(name: string, args: object = {}) {
  const response = await send(project.id, 'tools/call', { name, arguments: args });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Mcp-Session-Id'), null);
  const body = await rpcBody(response);
  assert.equal(body.id, 1);
  assert(body.result, JSON.stringify(body.error));
  return body.result;
}

test('uses the official stateless transport for modern and legacy tool discovery', async () => {
  const clientInfo = { name: 'SponsorOS verification', version: '0.1.0' };
  const legacy = await send(project.id, 'initialize', { protocolVersion: '2025-11-25', clientInfo, capabilities: {} });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.headers.get('Mcp-Session-Id'), null);
  assert.equal((await rpcBody(legacy)).result.serverInfo.name, 'SponsorOS');

  const protocol = '2026-07-28';
  const metadata = {
    [CLIENT_INFO_META_KEY]: clientInfo, [CLIENT_CAPABILITIES_META_KEY]: {}, [PROTOCOL_VERSION_META_KEY]: protocol,
  };
  const modern = await send(project.id, 'tools/list', { _meta: metadata }, project.key.bearer, {
    'MCP-Protocol-Version': protocol, 'Mcp-Method': 'tools/list',
  });
  const listed = await rpcBody(modern);
  assert.equal(modern.status, 200, JSON.stringify(listed));
  const tools = listed.result.tools as { name: string; description: string; annotations?: { readOnlyHint?: boolean } }[];
  assert.deepEqual(tools.map(({ name }) => name).sort(), [...projectTools].sort());
  assert(tools.every(({ description, annotations }) => description && annotations?.readOnlyHint));

  const result = await send(project.id, 'tools/call', { _meta: metadata, name: 'get_project', arguments: {} }, project.key.bearer, {
    'MCP-Protocol-Version': protocol, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'get_project',
  });
  const body = await rpcBody(result);
  assert.equal(result.status, 200, JSON.stringify(body));
  assert.equal(body.result.structuredContent.project.id, project.id);
});

test('binds HTTP credentials to one project before sending protocol responses', async () => {
  for (const bearer of [null, 'Bearer invalid', 'Bearer so_' + 'x'.repeat(43)]) {
    const response = await send(project.id, 'tools/list', {}, bearer);
    assert.equal(response.status, 401);
    assert.match(response.headers.get('WWW-Authenticate')!, /^Bearer/);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    if (bearer) assert(!(await response.text()).includes(bearer));
  }
  assert.equal((await send(other.id, 'tools/list')).status, 404);
  assert.equal((await send('invalid-project-id', 'tools/list')).status, 404);
  assert.equal((await send(project.id, 'tools/list', {}, project.key.bearer, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await mcp(new Request(`${origin}/mcp/${project.id}`), project.id)).status, 405);

  const key = await createKey(project.id, project.cookie);
  assert.equal((await send(project.id, 'tools/list', {}, key.bearer)).status, 200);
  assert.equal((await apiRequest(`/projects/${project.id}/keys/${key.id}`, 'DELETE', undefined, project.cookie)).status, 204);
  assert.equal((await send(project.id, 'tools/list', {}, key.bearer)).status, 401);
});

test('bounds the transport request body', async () => {
  const response = await send(project.id, 'tools/call', { name: 'get_project', arguments: { oversized: 'x'.repeat(65_536) } });
  assert.equal(response.status, 413);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('reports actual project settings, policy rules, quota and preflight status', async () => {
  assert.equal((await tool('get_readiness')).structuredContent.chainId, 688689);
  assert.equal((await tool('get_project')).structuredContent.project.id, project.id);
  assert.equal((await tool('list_policies')).structuredContent.policies[0].version, 1);
  const preview = (await tool('preview_policy', { version: 1, transaction: seedTransaction })).structuredContent;
  assert.equal(preview.mode, 'draft');
  assert.equal(preview.eligibility.code, 'ELIGIBLE');
  const denied = (await tool('preview_policy', { version: 1, transaction: { ...seedTransaction, data: '0x12345678' } })).structuredContent;
  assert.equal(denied.eligibility.code, 'UNSUPPORTED_FUNCTION');
  assert.equal((await tool('check_eligibility', { transaction: seedTransaction })).structuredContent.code, 'NO_ACTIVE_POLICY');
  assert.equal((await tool('get_quota', { wallet: seedTransaction.sender })).structuredContent.source, 'unavailable');
  const missing = await tool('preview_policy', { version: 2, transaction: seedTransaction });
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.error.code, 'POLICY_NOT_FOUND');
  assert.equal((await tool('get_project', { projectId: other.id })).isError, true);
});

test('returns persisted transaction status without refreshing or rebroadcasting', async () => {
  const requestId = randomUUID();
  const now = new Date();
  await database.db.collection('projects').updateOne({ id: project.id }, { $set: { live_sponsorship: true } });
  const row: RequestRow = {
    id: requestId, project_id: project.id, chain_project_id: project.id, idempotency_key: randomUUID(), version: 1,
    intent: seedTransaction, status: 'submission_pending', code: null, message: null,
    native_transaction: null, sender_digest: null, reservation_hash: null, raw: '0x53', hash: '0x1234',
    receipt: null, fee_payer: null, fee_wei: null, settlement: null,
    created_at: now, updated_at: now, submitted_at: null, confirmed_at: null, checked_at: null,
  };
  await database.db.collection<RequestRow>('sponsorship_requests').insertOne(row);
  const result = await tool('get_transaction', { requestId });
  assert.equal(result.structuredContent.request.id, requestId);
  assert.equal(result.structuredContent.request.status, 'submission_pending');
  assert.equal(chain.status.mock.calls.length, 0);
  assert.equal(chain.broadcast.mock.calls.length, 0);
  assert.equal((await tool('get_transaction', { requestId: randomUUID() })).structuredContent.error.code, 'REQUEST_NOT_FOUND');
});
