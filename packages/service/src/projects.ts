import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { type Actor, operatorOwner } from './auth.js';
import { ServiceError, type ChainAdapter, type ProjectPolicy } from './chain.js';
import { audit, inTransaction, type Database } from './database.js';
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
    archived: row.archived, paused: row.paused, activeVersion: row.active_version, createdAt: row.created_at.toISOString(),
  };
}

export function policyView(row: PolicyRow) {
  return { version: row.version, policy: row.policy, createdAt: row.created_at.toISOString(), activationHash: row.activation_hash };
}

export function projectMissing() {
  return new ServiceError(404, 'PROJECT_NOT_FOUND', 'The project does not exist or belongs to a different account.');
}

export async function findProject(db: Database, projectId: string, lock = false): Promise<ProjectRow> {
  const { rows: [row] } = await db.query<ProjectRow>(`SELECT * FROM projects WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [projectId]);
  if (!row) throw projectMissing();
  return row;
}

export async function requireProject(db: Database, id: string, actor: Actor) {
  if (actor.role === 'api' && actor.projectId !== id) throw projectMissing();
  const project = await findProject(db, id);
  if (actor.role !== 'api' && project.owner_key !== actor.ownerKey) throw projectMissing();
  return project;
}

export async function insertProject(db: Database, actor: 'operator' | 'demo', ownerKey: string, input: ProjectInput) {
  const { rows: [row] } = await db.query<ProjectRow>(
    'INSERT INTO projects(id,owner_key,name,description,dapp_url) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [randomUUID(), ownerKey, input.name, input.description ?? '', input.dappUrl ?? null],
  );
  await audit(db, actor, 'project.created', row.id);
  return row;
}

export async function listProjects(db: Database, actor: Actor) {
  const { rows } = actor.role === 'api'
    ? await db.query<ProjectRow>('SELECT * FROM projects WHERE id=$1', [actor.projectId])
    : await db.query<ProjectRow>('SELECT * FROM projects WHERE owner_key=$1 ORDER BY created_at DESC,id LIMIT 100', [actor.ownerKey]);
  return rows.map(projectView);
}

export async function findPolicy(db: Database, id: string, version: number) {
  const { rows: [row] } = await db.query<PolicyRow>('SELECT * FROM policies WHERE project_id=$1 AND version=$2', [id, version]);
  if (!row) throw new ServiceError(404, 'POLICY_NOT_FOUND', 'This policy version could not be found.');
  return row;
}

export async function listPolicies(db: Database, id: string) {
  const { rows } = await db.query<PolicyRow>('SELECT * FROM policies WHERE project_id=$1 ORDER BY version DESC', [id]);
  return rows.map(policyView);
}

export async function insertPolicy(db: Database, actor: 'operator' | 'demo', projectId: string, policy: Policy) {
  const { rows: [row] } = await db.query<PolicyRow>(
    `INSERT INTO policies(project_id,version,policy)
     SELECT $1, COALESCE(MAX(version),0)+1, $2 FROM policies WHERE project_id=$1 RETURNING *`, [projectId, policy],
  );
  await audit(db, actor, 'policy.created', projectId, { version: row.version });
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

async function publishable(db: Database, project: ProjectRow, chain?: ChainAdapter) {
  if (!chain?.enabled || project.owner_key !== operatorOwner) return false;
  return (await activePolicy(db, project))?.activationHash !== null && project.active_version !== null;
}

export function activatePolicy(pool: Pool, actor: 'operator' | 'demo', projectId: string, version: number, chain?: ChainAdapter) {
  return inTransaction(pool, async (db) => {
    const project = await findProject(db, projectId, true);
    requireWritable(project);
    const policy = await findPolicy(db, projectId, version);
    if (project.active_version !== null && version < project.active_version) {
      throw new ServiceError(409, 'POLICY_VERSION_ORDER', 'Create a new version to restore this configuration.');
    }
    if (chain?.enabled && project.owner_key === operatorOwner && !policy.activation_hash) {
      const { hash } = await chain.publish({ projectId, version, policy: policy.policy });
      await db.query('UPDATE policies SET activation_hash=$3 WHERE project_id=$1 AND version=$2', [projectId, version, hash]);
    } else if (project.active_version === version) {
      return projectView(project);
    }
    const { rows: [updated] } = await db.query<ProjectRow>('UPDATE projects SET active_version=$2 WHERE id=$1 RETURNING *', [projectId, version]);
    await audit(db, actor, 'policy.activated', projectId, { version });
    return projectView(updated);
  });
}

export function pauseProject(pool: Pool, actor: 'operator' | 'demo', projectId: string, paused: boolean, chain?: ChainAdapter) {
  return inTransaction(pool, async (db) => {
    const project = await findProject(db, projectId, true);
    requireWritable(project);
    if (project.paused === paused) return projectView(project);
    const tx = (await publishable(db, project, chain)) ? await chain!.setPaused({ projectId, paused }) : null;
    const { rows: [updated] } = await db.query<ProjectRow>('UPDATE projects SET paused=$2 WHERE id=$1 RETURNING *', [projectId, paused]);
    await audit(db, actor, paused ? 'project.paused' : 'project.resumed', projectId, { hash: tx?.hash ?? null });
    return projectView(updated);
  });
}

export function updateProject(pool: Pool, actor: 'operator' | 'demo', projectId: string, input: ProjectPatch, chain?: ChainAdapter) {
  return inTransaction(pool, async (db) => {
    const before = await findProject(db, projectId, true);
    const archived = input.archived ?? before.archived;
    const needsPause = archived && !before.paused;
    if (needsPause && await publishable(db, before, chain)) await chain!.setPaused({ projectId, paused: true });
    const { rows: [updated] } = await db.query<ProjectRow>(
      'UPDATE projects SET name=$2,description=$3,dapp_url=$4,archived=$5,paused=$6 WHERE id=$1 RETURNING *',
      [projectId, input.name ?? before.name, input.description ?? before.description,
        input.dappUrl === undefined ? before.dapp_url : input.dappUrl, archived, archived || before.paused],
    );
    await audit(db, actor, archived && !before.archived ? 'project.archived' : 'project.updated', projectId);
    return projectView(updated);
  });
}
