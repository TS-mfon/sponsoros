import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { activity, activityInput } from './activity.js';
import { clearSession, createSession, type Actor, matchesPassword, newApiKey, operatorOwner, rateLimit, readActor } from './auth.js';
import { type ChainAdapter, type Hex, ServiceError } from './chain.js';
import { audit, type Database, initializeDatabase, inTransaction } from './database.js';
import { errorResponse, json, noContent, notFound, readBody, sameOrigin } from './http.js';
import { addressSchema, evaluatePolicy, policySchema, seedPolicy, transactionSchema } from './policy.js';
import { activatePolicy, activePolicy, findProject, insertPolicy, insertProject, listPolicies, listProjects, pauseProject, projectMissing, projectPatch, projectSchema, projectView, policyView, requireProject, requireWritable, updateProject, type ProjectRow } from './projects.js';
import { acceptSignature, eligibility, preparationView, prepareRequest, quotas, refreshStatus, requestById, requestView } from './requests.js';
import { runScenarios, scenarioNames } from './simulations.js';

export interface ServiceOptions {
  pool: Pool;
  origin?: string;
  operatorPassword?: string;
  chain?: ChainAdapter | null;
}

type SessionActor = Exclude<Actor, { role: 'api' }>;
const loginBody = z.object({ password: z.string().min(1).max(512) }).strict();
const policyBody = z.object({ policy: policySchema }).strict();
const transactionBody = z.object({ transaction: transactionSchema }).strict();
const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((value) => value.toLowerCase() as Hex);
const signatureBody = z.object({ signature: z.object({ r: hex32, s: hex32, yParity: z.union([z.literal(0), z.literal(1)]) }).strict() }).strict();
const keyBody = z.object({ name: z.string().trim().min(1).max(80) }).strict();
const simulationBody = z.object({ policy: policySchema.optional(), scenarios: z.array(z.enum(scenarioNames)).min(1).max(10).optional() }).strict();
const idempotencyHeader = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/, 'Send an Idempotency-Key with 8 to 128 characters');

function authenticated(actor: Actor | null): Actor {
  if (!actor) throw new ServiceError(401, 'AUTHENTICATION_REQUIRED', 'Sign in or provide a project API key.');
  return actor;
}

function sessionActor(actor: Actor): SessionActor {
  if (actor.role === 'api') throw new ServiceError(403, 'SESSION_REQUIRED', 'Open a SponsorOS session to manage projects.');
  return actor;
}

function operator(actor: Actor) {
  if (actor.role !== 'operator') throw new ServiceError(403, 'OPERATOR_REQUIRED', 'This operation requires an operator session.');
}

function demoOnly(actor: Actor) {
  if (actor.role !== 'demo') throw new ServiceError(403, 'DEMO_SESSION_REQUIRED', 'Open the demo project first.');
  return actor;
}

function prohibitDemo(actor: Actor) {
  if (actor.role === 'demo') throw new ServiceError(403, 'DEMO_FIXED_CALL', 'Use the guided demo to submit its approved transaction.');
}

const keyFields = 'id,name,prefix,created_at AS "createdAt",revoked_at AS "revokedAt"';

async function guidedProject(db: Database, ownerKey: string, sessionId?: string) {
  const { rows: [project] } = sessionId
    ? await db.query<ProjectRow>(
      `SELECT p.* FROM projects p JOIN sessions s ON s.id=$2
       WHERE p.owner_key=$1 AND (p.id=s.demo_project_id OR (s.demo_project_id IS NULL AND p.name='Atlantic demo'))
       ORDER BY p.created_at,p.id LIMIT 1`, [ownerKey, sessionId],
    )
    : await db.query<ProjectRow>(
      `SELECT * FROM projects WHERE owner_key=$1 AND name='Atlantic demo' AND NOT archived ORDER BY created_at DESC LIMIT 1`, [ownerKey],
    );
  return project;
}

export function createService(options: ServiceOptions) {
  const { pool, origin, operatorPassword } = options;
  const chain = options.chain ?? undefined;
  let readiness: Promise<void> | undefined;

  async function initialize() {
    readiness ??= initializeDatabase(pool).catch((error) => {
      readiness = undefined;
      throw error;
    });
    return readiness;
  }

  function secureCookie(request: Request) {
    return (origin ?? request.url).startsWith('https://');
  }

  function ready() {
    return {
      network: 'pharos-atlantic', chainId: 688689,
      live: !!chain?.enabled,
      demoLive: !!(chain?.enabled && chain.demoProjectId && chain.demoTransaction && chain.demoSign),
      blockers: chain?.enabled ? (chain.blockers ?? []) : (chain?.blockers?.length ? chain.blockers : ['Atlantic sponsorship configuration is unavailable.']),
    };
  }

  async function login(request: Request) {
    sameOrigin(request, origin);
    await rateLimit(pool, 'login', 20, 60);
    if (!operatorPassword) throw new ServiceError(503, 'OPERATOR_UNAVAILABLE', 'This deployment has no operator login configured.');
    const { password } = await readBody(request, loginBody);
    if (!matchesPassword(password, operatorPassword)) throw new ServiceError(401, 'INVALID_CREDENTIALS', 'The operator password is invalid.');
    const session = await inTransaction(pool, async (db) => {
      const created = await createSession(db, 'operator', secureCookie(request));
      await audit(db, 'operator', 'session.created', null);
      return created;
    });
    return json({ role: 'operator' }, 201, { 'Set-Cookie': session.cookie });
  }

  async function demo(request: Request, actor: Actor | null) {
    sameOrigin(request, origin);
    if (actor?.role === 'api') throw new ServiceError(403, 'SESSION_REQUIRED', 'Open the demo in the web application.');
    if (!actor) await rateLimit(pool, 'demo.open', 120, 60);
    const result = await inTransaction(pool, async (db) => {
      const session = actor ? null : await createSession(db, 'demo', secureCookie(request));
      const owner = actor?.ownerKey ?? session!.id;
      const sessionId = actor?.role === 'operator' ? undefined : actor?.id ?? session?.id;
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [owner]);
      const existing = await guidedProject(db, owner, sessionId);
      const project = existing ?? await insertProject(db, actor?.role ?? 'demo', owner, {
        name: 'Atlantic demo', description: 'Guided project for exploring sponsorship policies, simulation and transaction evidence.',
      });
      if (!existing) {
        const call = chain?.demoTransaction;
        const policy = call ? {
          ...seedPolicy, wallets: [call.sender], calls: [{ target: call.to, selector: call.data.slice(0, 10) as Hex }],
        } : seedPolicy;
        await insertPolicy(db, actor?.role ?? 'demo', project.id, policy);
      }
      if (sessionId) await db.query('UPDATE sessions SET demo_project_id=$2 WHERE id=$1 AND demo_project_id IS NULL', [sessionId, project.id]);
      return { project, session };
    });
    return json({ project: projectView(result.project), ...ready() }, 201, result.session ? { 'Set-Cookie': result.session.cookie } : undefined);
  }

  async function runDemo(actor: Actor) {
    const demoActor = demoOnly(actor);
    if (!chain?.enabled || !chain.demoProjectId || !chain.demoTransaction || !chain.demoSign) {
      throw new ServiceError(503, 'DEMO_LIVE_UNAVAILABLE', 'The dedicated Atlantic demo sender and sponsor have not been provisioned.');
    }
    const project = await guidedProject(pool, demoActor.ownerKey, demoActor.id);
    if (!project) throw projectMissing();
    requireWritable(project);
    if (project.paused) throw new ServiceError(409, 'PROJECT_PAUSED', 'Sponsorship is paused for this demo project.');
    const active = await activePolicy(pool, project);
    if (!active) throw new ServiceError(409, 'NO_ACTIVE_POLICY', 'Activate a session policy before running the live demo.');
    const allowed = evaluatePolicy(active.policy, chain.demoTransaction);
    if (!allowed.eligible) throw new ServiceError(422, allowed.code, allowed.message);
    const chainProject = await findProject(pool, chain.demoProjectId);
    if (chainProject.owner_key !== operatorOwner) throw new ServiceError(503, 'DEMO_LIVE_UNAVAILABLE', 'The dedicated project must be provisioned by an operator.');
    const prepared = await prepareRequest(pool, {
      projectId: project.id, chainProjectId: chainProject.id, idempotencyKey: `demo.${demoActor.id}`,
      transaction: chain.demoTransaction, chain,
    });
    if (!prepared.sender_digest) throw new ServiceError(409, 'REQUEST_NOT_PREPARED', 'The demonstration request has no signing digest.');
    if (prepared.status === 'prepared' || prepared.status === 'submission_pending') {
      const signature = await chain.demoSign({ senderDigest: prepared.sender_digest });
      const submitted = await acceptSignature(pool, project.id, prepared.id, signature, chain);
      return json({ request: requestView(submitted) }, 202);
    }
    return json({ request: requestView(await refreshStatus(pool, prepared, chain)) });
  }

  async function keys(request: Request, project: ProjectRow, action: string | undefined, actor: Actor) {
    operator(actor);
    if (request.method === 'GET' && !action) {
      const { rows } = await pool.query(`SELECT ${keyFields} FROM api_keys WHERE project_id=$1 ORDER BY created_at DESC`, [project.id]);
      return json({ keys: rows });
    }
    if (request.method === 'POST' && !action) {
      const { name } = await readBody(request, keyBody);
      const credential = newApiKey();
      const key = await inTransaction(pool, async (db) => {
        requireWritable(await findProject(db, project.id, true));
        const { rows: [record] } = await db.query(
          `INSERT INTO api_keys(id,project_id,name,digest,prefix) VALUES ($1,$2,$3,$4,$5) RETURNING ${keyFields}`,
          [credential.id, project.id, name, credential.digest, credential.prefix],
        );
        await audit(db, 'operator', 'api_key.created', project.id, { keyId: credential.id });
        return record;
      });
      return json({ key, secret: credential.secret }, 201);
    }
    if (request.method === 'DELETE' && action) {
      const keyId = z.uuid().parse(action);
      await inTransaction(pool, async (db) => {
        const status = await db.query('UPDATE api_keys SET revoked_at=COALESCE(revoked_at,now()) WHERE project_id=$1 AND id=$2', [project.id, keyId]);
        if (!status.rowCount) throw new ServiceError(404, 'KEY_NOT_FOUND', 'The project key was not found.');
        await audit(db, 'operator', 'api_key.revoked', project.id, { keyId });
      });
      return noContent();
    }
    return notFound();
  }

  async function policies(request: Request, project: ProjectRow, segments: string[], actor: Actor) {
    const [version, action] = segments;
    if (request.method === 'GET' && !version) return json({ policies: await listPolicies(pool, project.id) });
    const owner = sessionActor(actor);
    if (request.method === 'POST' && version === 'validate' && !action) {
      return json({ valid: true, ...await readBody(request, policyBody) });
    }
    if (request.method === 'POST' && !version) {
      const { policy } = await readBody(request, policyBody);
      const inserted = await inTransaction(pool, async (db) => {
        requireWritable(await findProject(db, project.id, true));
        return insertPolicy(db, owner.role, project.id, policy);
      });
      return json({ version: policyView(inserted) }, 201);
    }
    if (request.method === 'POST' && version && action === 'activate') {
      const selected = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().max(2_147_483_647)).parse(version);
      return json({ project: await activatePolicy(pool, owner.role, project.id, selected, chain) });
    }
    return notFound();
  }

  async function simulations(request: Request, project: ProjectRow, actor: Actor) {
    sessionActor(actor);
    if (request.method === 'GET') {
      const { rows } = await pool.query<{ report: unknown }>('SELECT report FROM simulations WHERE project_id=$1 ORDER BY created_at DESC LIMIT 20', [project.id]);
      return json({ simulations: rows.map(({ report }) => report) });
    }
    if (request.method !== 'POST') return notFound();
    requireWritable(project);
    const input = await readBody(request, simulationBody);
    const versions = input.policy ? [] : await listPolicies(pool, project.id);
    const policy = input.policy ?? versions.find(({ version }) => version === project.active_version)?.policy ?? versions[0]?.policy;
    if (!policy) throw new ServiceError(409, 'NO_POLICY', 'Create a policy before running a simulation.');
    const simulation = {
      id: randomUUID(), kind: 'simulation', createdAt: new Date().toISOString(),
      results: await runScenarios(policy, [...new Set(input.scenarios ?? scenarioNames)]),
    };
    await pool.query('INSERT INTO simulations(id,project_id,report) VALUES ($1,$2,$3)', [simulation.id, project.id, simulation]);
    return json({ simulation }, 201);
  }

  async function requests(request: Request, project: ProjectRow, segments: string[], actor: Actor) {
    const [id, action] = segments;
    if (request.method === 'POST' && !id) {
      prohibitDemo(actor);
      requireWritable(project);
      const idempotencyKey = idempotencyHeader.parse(request.headers.get('idempotency-key') ?? '');
      const { transaction } = await readBody(request, transactionBody);
      return json(preparationView(await prepareRequest(pool, { projectId: project.id, idempotencyKey, transaction, chain })), 201);
    }
    if (!id) return notFound();
    const requestId = z.uuid().parse(id);
    if (request.method === 'GET' && !action) {
      const record = await requestById(pool, project.id, requestId, { funding: actor.role === 'operator' });
      return json({ request: requestView(await refreshStatus(pool, record, chain), project.id) });
    }
    if (request.method === 'POST' && action === 'signature') {
      prohibitDemo(actor);
      requireWritable(project);
      if (project.paused) throw new ServiceError(409, 'PROJECT_PAUSED', 'Sponsorship is paused for this project.');
      const { signature } = await readBody(request, signatureBody);
      return json({ request: requestView(await acceptSignature(pool, project.id, requestId, signature, chain)) }, 202);
    }
    return notFound();
  }

  async function projectRoute(request: Request, url: URL, segments: string[], actor: Actor) {
    const [id, section, ...rest] = segments;
    if (!id) {
      if (request.method === 'GET') return json({ projects: await listProjects(pool, actor) });
      if (request.method === 'POST') {
        const owner = sessionActor(actor);
        const input = await readBody(request, projectSchema);
        const project = await inTransaction(pool, (db) => insertProject(db, owner.role, owner.ownerKey, input));
        return json({ project: projectView(project) }, 201);
      }
      return notFound();
    }
    const project = await requireProject(pool, z.uuid().parse(id), actor);
    if (!section && request.method === 'GET') return json({ project: projectView(project) });
    if (!section && request.method === 'PATCH') {
      const owner = sessionActor(actor);
      const delta = await readBody(request, projectPatch);
      return json({ project: await updateProject(pool, owner.role, project.id, delta, chain) });
    }
    if (section === 'policies' && rest.length <= 2) return policies(request, project, rest, actor);
    if (section === 'requests' && rest.length <= 2) return requests(request, project, rest, actor);
    if (section === 'keys' && rest.length <= 1) return keys(request, project, rest[0], actor);
    if (rest.length) return notFound();
    if (section === 'simulations') return simulations(request, project, actor);
    if (section === 'quotas' && request.method === 'GET') {
      const wallet = url.searchParams.get('wallet');
      return json(await quotas(pool, project, wallet ? addressSchema.parse(wallet) : undefined, chain));
    }
    if (section === 'eligibility' && request.method === 'POST') {
      const { transaction } = await readBody(request, transactionBody);
      return json(await eligibility(pool, project, transaction, chain));
    }
    if (section === 'pause' && request.method === 'POST') {
      const owner = sessionActor(actor);
      const { paused } = await readBody(request, z.object({ paused: z.boolean() }).strict());
      return json({ project: await pauseProject(pool, owner.role, project.id, paused, chain) });
    }
    if (section === 'audit' && request.method === 'GET') {
      sessionActor(actor);
      const { rows } = await pool.query(
        'SELECT actor,action,info,created_at AS "createdAt" FROM audit_events WHERE project_id=$1 ORDER BY id DESC LIMIT 100', [project.id],
      );
      return json({ events: rows });
    }
    return notFound();
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const base = '/api/v1/';
      if (!url.pathname.startsWith(base)) return notFound();
      const path = url.pathname.slice(base.length);
      if (request.method === 'GET' && path === 'readiness') return json(ready());
      if (request.method === 'GET' && path === 'health') {
        try {
          await initialize();
          await pool.query('SELECT 1');
        } catch {
          throw new ServiceError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.');
        }
        return json({ status: 'ok' });
      }
      await initialize();
      if (request.method === 'POST' && path === 'sessions') return await login(request);
      const actor = await readActor(pool, request);
      const mutating = request.method !== 'GET' && request.method !== 'HEAD';
      if (mutating && actor?.role !== 'api') sameOrigin(request, origin);
      if (request.method === 'DELETE' && path === 'sessions') {
        return noContent({ 'Set-Cookie': await clearSession(pool, request, secureCookie(request)) });
      }
      if (request.method === 'GET' && path === 'session') return json({ role: actor?.role ?? 'anonymous' });
      if (request.method === 'POST' && path === 'demo') return await demo(request, actor);
      const user = authenticated(actor);
      await rateLimit(pool, `actor.${user.id}`, user.role === 'demo' ? 90 : 240, 60);
      if (request.method === 'POST' && path === 'demo/execute') return await runDemo(user);
      if (request.method === 'GET' && path === 'activity') return json(await activity(pool, sessionActor(user), activityInput(url), chain));
      const [section, ...segments] = path.split('/');
      if (section === 'projects') return await projectRoute(request, url, segments, user);
      return notFound();
    } catch (error) {
      return errorResponse(error);
    }
  };
}
