import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Actor } from './auth.js';
import { ServiceError, type ChainAdapter, type Hex, type ProjectPolicy } from './chain.js';
import { audit, withLock, type Database } from './database.js';
import { type Policy } from './policy.js';

export const projectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  dappUrl: z.url().max(512).refine((url) => /^https?:\/\//i.test(url), 'Use an HTTP or HTTPS URL').nullable().optional(),
}).strict();

export const projectPatch = projectSchema.partial().extend({ archived: z.boolean().optional() }).strict();
type ProjectInput = z.infer<typeof projectSchema>;
type ProjectPatch = z.infer<typeof projectPatch>;

export interface ProjectRow {
  id: string;
  owner_key: string;
  name: string;
  description: string;
  dapp_url: string | null;
  archived: boolean;
  paused: boolean;
  live_sponsorship?: boolean;
  active_version: number | null;
  pending_policy_version?: number | null;
  publication_requested_at?: Date | null;
  publication_attempted_at?: Date | null;
  created_at: Date;
}

interface PolicyRow {
  project_id: string;
  version: number;
  policy: Policy;
  activation_hash: string | null;
  publication_tx_hash?: Hex | null;
  created_at: Date;
}

export function projectView(row: ProjectRow) {
  return {
    id: row.id, name: row.name, description: row.description, dappUrl: row.dapp_url,
    archived: row.archived, paused: row.paused, liveSponsorship: row.live_sponsorship === true,
    activeVersion: row.active_version, pendingPolicyVersion: row.pending_policy_version ?? null,
    publicationRequestedAt: row.publication_requested_at?.toISOString() ?? null, createdAt: row.created_at.toISOString(),
  };
}

export function policyView(row: PolicyRow) {
  return {
    version: row.version, policy: row.policy, createdAt: row.created_at.toISOString(),
    submissionHash: row.publication_tx_hash ?? null, activationHash: row.activation_hash,
  };
}

export function projectMissing() {
  return new ServiceError(404, 'PROJECT_NOT_FOUND', 'The project does not exist or belongs to a different account.');
}

export async function findProject(db: Database, projectId: string): Promise<ProjectRow> {
  const row = await db.collection<ProjectRow>('projects').findOne({ id: projectId });
  if (!row) throw projectMissing();
  return row;
}

export async function requireProject(db: Database, id: string, actor: Actor) {
  if (actor.role === 'api' && actor.projectId !== id) throw projectMissing();
  const filter = actor.role === 'operator' ? { id, owner_key: actor.id } : { id };
  const project = await db.collection<ProjectRow>('projects').findOne(filter);
  if (!project) throw projectMissing();
  return project;
}

export async function insertProject(db: Database, accountId: string, input: ProjectInput) {
  const row: ProjectRow = {
    id: randomUUID(), owner_key: accountId, name: input.name, description: input.description ?? '',
    dapp_url: input.dappUrl ?? null, archived: false, paused: false, active_version: null, created_at: new Date(),
  };
  await db.collection<ProjectRow>('projects').insertOne({ ...row });
  await audit(db, accountId, 'project.created', row.id);
  return row;
}

export async function listProjects(db: Database, actor: Actor) {
  const filter = actor.role === 'api' ? { id: actor.projectId } : { owner_key: actor.id };
  const rows = await db.collection<ProjectRow>('projects').find(filter).sort({ created_at: -1, id: 1 }).limit(100).toArray();
  return rows.map(projectView);
}

export async function findPolicy(db: Database, id: string, version: number) {
  const row = await db.collection<PolicyRow>('policies').findOne({ project_id: id, version });
  if (!row) throw new ServiceError(404, 'POLICY_NOT_FOUND', 'This policy version could not be found.');
  return row;
}

export async function listPolicies(db: Database, id: string) {
  const rows = await db.collection<PolicyRow>('policies').find({ project_id: id }).sort({ version: -1 }).toArray();
  return rows.map(policyView);
}

export async function insertPolicy(db: Database, accountId: string, projectId: string, policy: Policy) {
  const policies = db.collection<PolicyRow>('policies');
  // The caller holds the project lease while allocating the next version.
  const latest = await policies.findOne({ project_id: projectId }, { sort: { version: -1 }, projection: { version: 1 } });
  const row: PolicyRow = {
    project_id: projectId, version: (latest?.version ?? 0) + 1, policy, activation_hash: null, created_at: new Date(),
  };
  await policies.insertOne({ ...row });
  await audit(db, accountId, 'policy.created', projectId, { version: row.version });
  return row;
}

export function requireWritable(project: ProjectRow) {
  if (project.archived) throw new ServiceError(409, 'PROJECT_ARCHIVED', 'Archived projects are available for historical reads.');
}

export async function activePolicy(db: Database, project: ProjectRow): Promise<(ProjectPolicy & { activationHash: string | null }) | null> {
  if (project.active_version === null) return null;
  const row = await findPolicy(db, project.id, project.active_version);
  return { projectId: project.id, version: row.version, policy: row.policy, activationHash: row.activation_hash };
}

const clearedPublication = {
  pending_policy_version: null, publication_requested_at: null, publication_attempted_at: null,
};

function checkPublishVersion(project: ProjectRow, version: number) {
  requireWritable(project);
  if (project.active_version !== null && version < project.active_version) {
    throw new ServiceError(409, 'POLICY_VERSION_ORDER', 'Create a new version to restore this configuration.');
  }
}

async function requireCancellablePublication(db: Database, projectId: string, resumingVersion?: number) {
  const submitted = await db.collection<PolicyRow>('policies').findOne({
    project_id: projectId, publication_tx_hash: { $type: 'string' },
    ...(resumingVersion === undefined ? {} : { version: { $ne: resumingVersion } }),
  }, { projection: { version: 1 } });
  if (submitted) {
    throw new ServiceError(409, 'PUBLICATION_IN_PROGRESS', 'Check the submitted publication before changing the request.');
  }
}

function awaitingAllocation(project: ProjectRow, version: number) {
  return project.live_sponsorship === undefined && project.pending_policy_version === version;
}

async function confirmPublicationAllocation(db: Database, project: ProjectRow, version: number, chain: ChainAdapter) {
  const allocation = await chain.checkAllocation(project.id);
  const projects = db.collection<ProjectRow>('projects');
  const scope = { id: project.id, owner_key: project.owner_key, archived: false };
  if (project.live_sponsorship === undefined) {
    const grant = await projects.updateOne({
      ...scope, pending_policy_version: project.pending_policy_version ?? null, live_sponsorship: { $exists: false },
    }, { $set: { live_sponsorship: true } });
    if (grant.matchedCount) {
      await audit(db, 'service', 'project.sponsorship_enabled', project.id, { version });
      return allocation;
    }
  } else if (await projects.findOne({ ...scope, live_sponsorship: true }, { projection: { id: 1 } })) {
    return allocation;
  }
  throw new ServiceError(409, 'PROJECT_FUNDING_CHANGED', 'The project allocation changed before publication.');
}

async function activateLocked(db: Database, project: ProjectRow, policy: PolicyRow, accountId: string, chain?: ChainAdapter) {
  const { id: projectId } = project;
  const { version, activation_hash: activationHash } = policy;
  const needsAllocation = project.live_sponsorship === undefined;
  if (project.live_sponsorship === false) {
    throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Hosted sponsorship has been withdrawn for this project.');
  }
  if (needsAllocation || !activationHash) {
    if (!chain?.policyPublication) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Atlantic policy publication is unavailable.');
    const policies = db.collection<PolicyRow>('policies');
    const filter = { project_id: projectId, version };
    try {
      const { hash } = await withLock(db, 'chain-writer', async () => {
        if (needsAllocation || (!activationHash && !policy.publication_tx_hash)) {
          const allocation = await confirmPublicationAllocation(db, project, version, chain);
          if (!activationHash && !policy.publication_tx_hash && project.paused && !allocation.projectPaused && project.active_version === null) {
            await chain.setPaused({ projectId, paused: true, confirmationTimeoutMs: 12_000 });
          }
        }
        return activationHash ? { hash: activationHash } : chain.publish({
          projectId, version, policy: policy.policy, submittedHash: policy.publication_tx_hash ?? undefined,
          onSubmitted: async (submitted) => {
            await policies.updateOne(filter, { $set: { publication_tx_hash: submitted } });
            if (project.pending_policy_version === version) return;
            const now = new Date();
            await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, {
              $set: { pending_policy_version: version, publication_requested_at: now, publication_attempted_at: now },
            });
          },
        });
      });
      if (!activationHash) await policies.updateOne(filter, { $set: { activation_hash: hash, publication_tx_hash: null } });
    } catch (error) {
      if (error instanceof ServiceError && error.code === 'SPONSOR_WRITE_REVERTED') {
        await policies.updateOne(filter, { $set: { publication_tx_hash: null } });
        await db.collection<ProjectRow>('projects').updateOne({ id: projectId, pending_policy_version: version }, { $set: clearedPublication });
      }
      throw error;
    }
  }
  if (project.active_version === version && project.pending_policy_version !== version) return projectView(project);
  const changes = {
    active_version: version,
    ...((project.pending_policy_version ?? version) <= version ? clearedPublication : {}),
  };
  const updated = await db.collection<ProjectRow>('projects').findOneAndUpdate({ id: projectId }, { $set: changes }, { returnDocument: 'after' });
  if (!updated) throw projectMissing();
  await audit(db, accountId, 'policy.activated', projectId, { version });
  return projectView(updated);
}

export function activatePolicy(db: Database, accountId: string, projectId: string, version: number, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    checkPublishVersion(project, version);
    if ((project.pending_policy_version ?? 0) > version) {
      throw new ServiceError(409, 'PUBLICATION_VERSION_ORDER', 'A newer version is already waiting to publish.');
    }
    await requireCancellablePublication(db, projectId, version);
    const policy = await findPolicy(db, projectId, version);
    return activateLocked(db, project, policy, accountId, chain);
  });
}

async function tryPublication(db: Database, project: ProjectRow, policy: PolicyRow, accountId: string, chain?: ChainAdapter) {
  if (chain?.policyPublication && (project.live_sponsorship === true || awaitingAllocation(project, policy.version))) {
    try {
      return { state: 'active' as const, project: await activateLocked(db, project, policy, accountId, chain) };
    } catch (error) {
      const pending = ['PROJECT_FUNDING_REQUIRED', 'PROJECT_FUNDING_CHANGED', 'PUBLICATION_PENDING'];
      if (!(error instanceof ServiceError) || !pending.includes(error.code)) throw error;
      return { state: 'queued' as const, project: projectView(await findProject(db, project.id)) };
    }
  }
  return { state: 'queued' as const, project: projectView(project) };
}

export function requestPolicyPublication(db: Database, accountId: string, projectId: string, version: number, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    checkPublishVersion(project, version);
    const policy = await findPolicy(db, projectId, version);
    if (project.active_version === version && policy.activation_hash) {
      return { state: 'active' as const, project: projectView(project) };
    }
    if (project.pending_policy_version === version) return tryPublication(db, project, policy, accountId, chain);
    if ((project.pending_policy_version ?? 0) > version) {
      throw new ServiceError(409, 'PUBLICATION_VERSION_ORDER', 'A newer version is already waiting to publish.');
    }
    await requireCancellablePublication(db, projectId, version);
    const pending = { pending_policy_version: version, publication_requested_at: new Date(), publication_attempted_at: null };
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: pending });
    await audit(db, accountId, 'policy.publication_requested', projectId, {
      version, ...(accountId === 'service' ? { delegatedAccountId: project.owner_key } : {}),
    });
    return tryPublication(db, { ...project, ...pending }, policy, accountId, chain);
  });
}

export function cancelPolicyPublication(db: Database, accountId: string, projectId: string, version: number) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    if (!project.pending_policy_version) return projectView(project);
    if (project.pending_policy_version !== version) {
      throw new ServiceError(409, 'PUBLICATION_VERSION_CHANGED', 'Refresh the project to see which version is waiting to publish.');
    }
    await requireCancellablePublication(db, projectId);
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: clearedPublication });
    await audit(db, accountId, 'policy.publication_cancelled', projectId, { version: project.pending_policy_version });
    return projectView({ ...project, ...clearedPublication });
  });
}

export async function reconcilePublications(db: Database, chain: ChainAdapter) {
  if (!chain.policyPublication) return;
  const projects = db.collection<ProjectRow>('projects');
  const pending = await projects.aggregate<Pick<ProjectRow, 'id'>>([
    { $match: {
      archived: false, pending_policy_version: { $gt: 0 },
      $or: [{ live_sponsorship: true }, { live_sponsorship: { $exists: false } }],
    } },
    { $project: { _id: 0, id: 1, lastQueuedOrAttemptedAt: { $ifNull: ['$publication_attempted_at', '$publication_requested_at', '$created_at'] } } },
    { $sort: { lastQueuedOrAttemptedAt: 1, id: 1 } },
    { $limit: 1 },
  ]).next();
  if (!pending) return;
  await withLock(db, 'project:' + pending.id, async () => {
    const project = await findProject(db, pending.id);
    const version = project.pending_policy_version;
    if (!version || project.archived || (project.live_sponsorship !== true && !awaitingAllocation(project, version))) return;
    await projects.updateOne({ id: project.id }, { $set: { publication_attempted_at: new Date() } });
    checkPublishVersion(project, version);
    await tryPublication(db, project, await findPolicy(db, project.id, version), 'service', chain);
  });
}

export function pauseProject(db: Database, accountId: string, projectId: string, paused: boolean, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    requireWritable(project);
    if (project.paused === paused) return projectView(project);
    let hash: string | undefined;
    if ((await activePolicy(db, project))?.activationHash) {
      if (project.live_sponsorship !== true || !chain?.policyPublication) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Restore the Atlantic connection before changing a published pause state.');
      hash = (await withLock(db, 'chain-writer', () => chain.setPaused({ projectId, paused }))).hash;
    }
    const updated = { ...project, paused };
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: { paused } });
    await audit(db, accountId, paused ? 'project.paused' : 'project.resumed', projectId, { hash: hash ?? null });
    return projectView(updated);
  });
}

export function updateProject(db: Database, accountId: string, projectId: string, input: ProjectPatch, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const before = await findProject(db, projectId);
    const archived = input.archived ?? before.archived;
    if (archived) await requireCancellablePublication(db, projectId);
    const needsPause = archived && !before.paused;
    if (needsPause && (await activePolicy(db, before))?.activationHash) {
      if (before.live_sponsorship !== true || !chain?.policyPublication) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Restore the Atlantic connection before archiving a live project.');
      await withLock(db, 'chain-writer', () => chain.setPaused({ projectId, paused: true }));
    }
    const changes = {
      name: input.name ?? before.name, description: input.description ?? before.description,
      dapp_url: input.dappUrl === undefined ? before.dapp_url : input.dappUrl, archived, paused: archived || before.paused,
      ...(archived ? clearedPublication : {}),
    };
    const updated = { ...before, ...changes };
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: changes });
    await audit(db, accountId, archived && !before.archived ? 'project.archived' : 'project.updated', projectId);
    return projectView(updated);
  });
}
