import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, test, vi } from 'vitest';
import { atlanticFromEnvironment } from '../src/atlantic.js';
import { ServiceError, type ChainAdapter, type Hex } from '../src/chain.js';
import { initializeDatabase, type Database } from '../src/database.js';
import { seedPolicy } from '../src/policy.js';
import { activatePolicy, findProject, insertPolicy, insertProject, listPolicies, reconcilePublications, requestPolicyPublication } from '../src/projects.js';
import { startTestDatabase } from './test-database.js';

const activationHash = ('0x' + 'ab'.repeat(32)) as Hex;
let database: Awaited<ReturnType<typeof startTestDatabase>>;
let db: Database;

beforeAll(async () => {
  database = await startTestDatabase();
  db = database.db;
  await initializeDatabase(db);
}, 40_000);
beforeEach(async () => {
  await Promise.all(['projects', 'policies', 'audit_events', 'leases'].map((name) => db.collection(name).deleteMany({})));
});
afterAll(async () => { await database?.stop(); });

function fixtureAdapter(check: ChainAdapter['checkAllocation']) {
  return {
    ...atlanticFromEnvironment({}), enabled: false, policyPublication: true,
    checkAllocation: vi.fn(check),
    publish: vi.fn<ChainAdapter['publish']>(async () => ({ hash: activationHash })),
    reserve: vi.fn<ChainAdapter['reserve']>(),
    setPaused: vi.fn<ChainAdapter['setPaused']>(),
  };
}

async function project() {
  const owner = randomUUID();
  const { id } = await insertProject(db, owner, { name: 'Managed project' });
  const { version } = await insertPolicy(db, owner, id, seedPolicy);
  return { id, owner, version };
}

test('activates a newly allocated project without native sponsorship or a publication request', async () => {
  const target = await project();
  const chain = fixtureAdapter(async () => ({ projectPaused: false }));
  const result = await activatePolicy(db, target.owner, target.id, target.version, chain);
  assert.equal(result.activeVersion, target.version);
  assert.equal(result.pendingPolicyVersion, null);
  assert.equal(result.liveSponsorship, true);
  assert.equal((await listPolicies(db, target.id))[0]?.activationHash, activationHash);
  assert.deepEqual(chain.checkAllocation.mock.calls, [[target.id]]);
  assert.equal(chain.publish.mock.calls.length, 1);
});

test('keeps a direct activation as a draft when the project has no confirmed allocation', async () => {
  const target = await project();
  const chain = fixtureAdapter(async () => { throw new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'Funding is unavailable.'); });
  await assert.rejects(activatePolicy(db, target.owner, target.id, target.version, chain), { code: 'PROJECT_FUNDING_REQUIRED' });
  const saved = await findProject(db, target.id);
  assert.equal(saved.active_version, null);
  assert.equal(saved.pending_policy_version ?? null, null);
  assert.equal(chain.publish.mock.calls.length, 0);
});

test('recovers a submitted direct activation without signing the policy twice', async () => {
  const target = await project();
  const chain = fixtureAdapter(async () => ({ projectPaused: false }));
  chain.publish.mockImplementationOnce(async ({ onSubmitted, submittedHash }) => {
    assert.equal(submittedHash, undefined);
    await onSubmitted?.(activationHash);
    throw new ServiceError(503, 'PUBLICATION_PENDING', 'Awaiting confirmation.');
  });
  await assert.rejects(activatePolicy(db, target.owner, target.id, target.version, chain), { code: 'PUBLICATION_PENDING' });
  const waiting = await findProject(db, target.id);
  assert.equal(waiting.active_version, null);
  assert.equal(waiting.pending_policy_version, target.version);
  assert.equal((await listPolicies(db, target.id))[0]?.submissionHash, activationHash);
  await reconcilePublications(db, chain);
  assert.equal(chain.publish.mock.calls[1]?.[0].submittedHash, activationHash);
  assert.equal(chain.checkAllocation.mock.calls.length, 1);
  const active = await findProject(db, target.id);
  assert.equal(active.active_version, target.version);
  assert.equal(active.pending_policy_version, null);
});

test('queues without a chain and publishes after confirming the exact project allocation', async () => {
  const target = await project();
  const unrelated = await project();
  const chain = fixtureAdapter(async (id) => {
    assert.equal(id, target.id);
    return { projectPaused: false };
  });
  const prepared = await requestPolicyPublication(db, 'service', target.id, target.version);
  assert.equal(prepared.state, 'queued');
  assert.equal((await findProject(db, target.id)).live_sponsorship, undefined);
  assert.equal(chain.checkAllocation.mock.calls.length, 0);

  await reconcilePublications(db, chain);
  const updated = await findProject(db, target.id);
  assert.equal(updated.live_sponsorship, true);
  assert.equal(updated.active_version, target.version);
  assert.equal(updated.pending_policy_version, null);
  assert.equal((await listPolicies(db, target.id))[0]?.activationHash, activationHash);
  assert.deepEqual(chain.checkAllocation.mock.calls, [[target.id]]);
  assert.equal(chain.publish.mock.calls[0]?.[0].projectId, target.id);
  assert.equal(chain.publish.mock.calls.length, 1);
  assert.equal(chain.reserve.mock.calls.length, 0);
  assert.equal((await findProject(db, unrelated.id)).live_sponsorship, undefined);
});

test('keeps the project queued while there is no confirmed Atlantic allocation', async () => {
  const target = await project();
  const chain = fixtureAdapter(async () => { throw new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'Allocation is unavailable.'); });
  const result = await requestPolicyPublication(db, target.owner, target.id, target.version, chain);
  assert.equal(result.state, 'queued');
  assert.equal(result.project.liveSponsorship, false);
  assert.equal(result.project.pendingPolicyVersion, target.version);
  assert.equal((await findProject(db, target.id)).live_sponsorship, undefined);
  assert.deepEqual(chain.checkAllocation.mock.calls, [[target.id]]);
  assert.equal(chain.publish.mock.calls.length, 0);
  assert.equal(chain.setPaused.mock.calls.length, 0);
});

test('retains an explicit withdrawal and skips its queued version', async () => {
  const target = await project();
  await db.collection('projects').updateOne({ id: target.id }, { $set: { live_sponsorship: false } });
  const chain = fixtureAdapter(async () => ({ projectPaused: false }));
  const result = await requestPolicyPublication(db, target.owner, target.id, target.version, chain);
  assert.equal(result.state, 'queued');
  await reconcilePublications(db, chain);
  const updated = await findProject(db, target.id);
  assert.equal(updated.live_sponsorship, false);
  assert.equal(updated.active_version, null);
  assert.equal(updated.publication_attempted_at, null);
  assert.equal(chain.checkAllocation.mock.calls.length, 0);
  assert.equal(chain.publish.mock.calls.length, 0);
});

test('retains a withdrawal recorded while the allocation is being confirmed', async () => {
  const target = await project();
  const chain = fixtureAdapter(async (id) => {
    await db.collection('projects').updateOne({ id }, { $set: { live_sponsorship: false } });
    return { projectPaused: false };
  });
  const result = await requestPolicyPublication(db, target.owner, target.id, target.version, chain);
  assert.equal(result.state, 'queued');
  assert.equal((await findProject(db, target.id)).live_sponsorship, false);
  assert.equal(chain.publish.mock.calls.length, 0);
  assert.equal(chain.setPaused.mock.calls.length, 0);
});

test('retries older projects even while fresh unprovisioned requests are waiting', async () => {
  const older = await project();
  await requestPolicyPublication(db, 'service', older.id, older.version);
  const unavailable = fixtureAdapter(async () => { throw new ServiceError(422, 'PROJECT_FUNDING_REQUIRED', 'Funding is unavailable.'); });
  await reconcilePublications(db, unavailable);
  assert.deepEqual(unavailable.checkAllocation.mock.calls, [[older.id]]);
  await db.collection('projects').updateOne({ id: older.id }, { $set: { publication_attempted_at: new Date(0) } });

  const recent = await project();
  await requestPolicyPublication(db, 'service', recent.id, recent.version);
  const available = fixtureAdapter(async () => ({ projectPaused: false }));
  await reconcilePublications(db, available);
  assert.deepEqual(available.checkAllocation.mock.calls, [[older.id]]);
  assert.equal((await findProject(db, older.id)).active_version, older.version);
  assert.equal((await findProject(db, recent.id)).pending_policy_version, recent.version);
});
