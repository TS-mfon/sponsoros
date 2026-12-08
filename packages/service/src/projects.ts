import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Actor } from './auth.js';
import { ServiceError, type ChainAdapter, type ProjectPolicy } from './chain.js';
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
  created_at: Date;
}

interface PolicyRow {
  project_id: string;
  version: number;
  policy: Policy;
  activation_hash: string | null;
  created_at: Date;
}

export function projectView(row: ProjectRow) {
  return {
    id: row.id, name: row.name, description: row.description, dappUrl: row.dapp_url,
    archived: row.archived, paused: row.paused, liveSponsorship: row.live_sponsorship === true,
    activeVersion: row.active_version, createdAt: row.created_at.toISOString(),
  };
}

export function policyView(row: PolicyRow) {
  return { version: row.version, policy: row.policy, createdAt: row.created_at.toISOString(), activationHash: row.activation_hash };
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

export function activatePolicy(db: Database, accountId: string, projectId: string, version: number, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    requireWritable(project);
    if (project.live_sponsorship !== true) {
      throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Atlantic sponsorship has not been provisioned for this project.');
    }
    const policy = await findPolicy(db, projectId, version);
    if (project.active_version !== null && version < project.active_version) {
      throw new ServiceError(409, 'POLICY_VERSION_ORDER', 'Create a new version to restore this configuration.');
    }
    if (!policy.activation_hash) {
      if (!chain?.enabled) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Provision Atlantic sponsorship before activating this version.');
      const { hash } = await withLock(db, 'chain-writer', async () => {
        if (project.paused && !(await activePolicy(db, project))?.activationHash) {
          await chain.setPaused({ projectId, paused: true });
        }
        return chain.publish({ projectId, version, policy: policy.policy });
      });
      await db.collection<PolicyRow>('policies').updateOne({ project_id: projectId, version }, { $set: { activation_hash: hash } });
    }
    if (project.active_version === version) return projectView(project);
    const updated = { ...project, active_version: version };
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: { active_version: version } });
    await audit(db, accountId, 'policy.activated', projectId, { version });
    return projectView(updated);
  });
}

export function pauseProject(db: Database, accountId: string, projectId: string, paused: boolean, chain?: ChainAdapter) {
  return withLock(db, 'project:' + projectId, async () => {
    const project = await findProject(db, projectId);
    requireWritable(project);
    if (project.paused === paused) return projectView(project);
    let hash: string | undefined;
    if ((await activePolicy(db, project))?.activationHash) {
      if (project.live_sponsorship !== true || !chain?.enabled) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Restore the Atlantic connection before changing a published pause state.');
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
    const needsPause = archived && !before.paused;
    if (needsPause && (await activePolicy(db, before))?.activationHash) {
      if (before.live_sponsorship !== true || !chain?.enabled) throw new ServiceError(503, 'LIVE_UNAVAILABLE', 'Restore the Atlantic connection before archiving a live project.');
      await withLock(db, 'chain-writer', () => chain.setPaused({ projectId, paused: true }));
    }
    const changes = {
      name: input.name ?? before.name, description: input.description ?? before.description,
      dapp_url: input.dappUrl === undefined ? before.dapp_url : input.dappUrl, archived, paused: archived || before.paused,
    };
    const updated = { ...before, ...changes };
    await db.collection<ProjectRow>('projects').updateOne({ id: projectId }, { $set: changes });
    await audit(db, accountId, archived && !before.archived ? 'project.archived' : 'project.updated', projectId);
    return projectView(updated);
  });
}
