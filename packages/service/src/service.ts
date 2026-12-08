import { z } from 'zod';
import { activity, activityInput } from './activity.js';
import { clearSession, createSession, type Actor, matchesPassword, newApiKey, rateLimit, readActor } from './auth.js';
import { type ChainAdapter, type Hex, ServiceError } from './chain.js';
import { audit, initializeDatabase, withLock, type Database } from './database.js';
import { errorResponse, json, noContent, notFound, readBody, sameOrigin } from './http.js';
import { addressSchema, policySchema, transactionSchema } from './policy.js';
import { activatePolicy, findProject, insertPolicy, insertProject, listPolicies, listProjects, pauseProject, projectPatch, projectSchema, projectView, policyView, requireProject, requireWritable, updateProject, type ProjectRow } from './projects.js';
import { acceptSignature, eligibility, preparationView, prepareRequest, quotas, reconcileRequests, refreshStatus, requestById, requestView } from './requests.js';

export interface ServiceOptions {
  db: Database;
  origin?: string;
  operatorPassword?: string;
  chain?: ChainAdapter | null;
  reconcileSecret?: string;
}

type SessionActor = Exclude<Actor, { role: 'api' }>;
const loginBody = z.object({ password: z.string().min(1).max(512) }).strict();
const policyBody = z.object({ policy: policySchema }).strict();
const transactionBody = z.object({ transaction: transactionSchema }).strict();
const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((value) => value.toLowerCase() as Hex);
const signatureBody = z.object({ signature: z.object({ r: hex32, s: hex32, yParity: z.union([z.literal(0), z.literal(1)]) }).strict() }).strict();
const keyBody = z.object({ name: z.string().trim().min(1).max(80) }).strict();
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

interface KeyRecord {
  project_id: string;
  id: string;
  name: string;
  digest: string;
  prefix: string;
  created_at: Date;
  revoked_at: Date | null;
}
function keyView(record: KeyRecord) {
  return { id: record.id, name: record.name, prefix: record.prefix, createdAt: record.created_at, revokedAt: record.revoked_at };
}

export function createService(options: ServiceOptions) {
  const { db, origin, operatorPassword } = options;
  const chain = options.chain ?? undefined;
  let readiness: Promise<void> | undefined;

  async function initialize() {
    readiness ??= initializeDatabase(db).catch((error) => {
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
      operatorAvailable: Boolean(operatorPassword),
      blockers: chain?.enabled ? (chain.blockers ?? []) : (chain?.blockers?.length ? chain.blockers : ['Atlantic sponsorship configuration is unavailable.']),
    };
  }

  async function login(request: Request) {
    sameOrigin(request, origin);
    await rateLimit(db, 'login', 20, 60);
    if (!operatorPassword) throw new ServiceError(503, 'OPERATOR_UNAVAILABLE', 'This deployment has no operator login configured.');
    const { password } = await readBody(request, loginBody);
    if (!matchesPassword(password, operatorPassword)) throw new ServiceError(401, 'INVALID_CREDENTIALS', 'The operator password is invalid.');
    const session = await createSession(db, 'operator', secureCookie(request));
    await audit(db, 'operator', 'session.created', null);
    return json({ role: 'operator' }, 201, { 'Set-Cookie': session.cookie });
  }

  async function keys(request: Request, project: ProjectRow, action: string | undefined, actor: Actor) {
    operator(actor);
    if (request.method === 'GET' && !action) {
      const rows = await db.collection<KeyRecord>('api_keys').find({ project_id: project.id })
        .sort({ created_at: -1 }).limit(100).toArray();
      return json({ keys: rows.map(keyView) });
    }
    if (request.method === 'POST' && !action) {
      const { name } = await readBody(request, keyBody);
      const credential = newApiKey();
      const key = await withLock(db, 'project:' + project.id, async () => {
        requireWritable(await findProject(db, project.id));
        const record: KeyRecord = {
          project_id: project.id, id: credential.id, name, digest: credential.digest,
          prefix: credential.prefix, created_at: new Date(), revoked_at: null,
        };
        await db.collection<KeyRecord>('api_keys').insertOne(record);
        await audit(db, 'operator', 'api_key.created', project.id, { keyId: record.id });
        return keyView(record);
      });
      return json({ key, secret: credential.secret }, 201);
    }
    if (request.method === 'DELETE' && action) {
      const keyId = z.uuid().parse(action);
      const keys = db.collection<KeyRecord>('api_keys');
      const result = await keys.updateOne(
        { project_id: project.id, id: keyId, revoked_at: null }, { $set: { revoked_at: new Date() } },
      );
      if (result.matchedCount) await audit(db, 'operator', 'api_key.revoked', project.id, { keyId });
      else if (!await keys.findOne({ project_id: project.id, id: keyId })) {
        throw new ServiceError(404, 'KEY_NOT_FOUND', 'The project key was not found.');
      }
      return noContent();
    }
    return notFound();
  }

  async function policies(request: Request, project: ProjectRow, segments: string[], actor: Actor) {
    const [version, action] = segments;
    if (request.method === 'GET' && !version) return json({ policies: await listPolicies(db, project.id) });
    const owner = sessionActor(actor);
    if (request.method === 'POST' && version === 'validate' && !action) {
      return json({ valid: true, ...await readBody(request, policyBody) });
    }
    if (request.method === 'POST' && !version) {
      const { policy } = await readBody(request, policyBody);
      const inserted = await withLock(db, 'project:' + project.id, async () => {
        requireWritable(await findProject(db, project.id));
        return insertPolicy(db, owner.role, project.id, policy);
      });
      return json({ version: policyView(inserted) }, 201);
    }
    if (request.method === 'POST' && version && action === 'activate') {
      const selected = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().max(2_147_483_647)).parse(version);
      return json({ project: await activatePolicy(db, owner.role, project.id, selected, chain) });
    }
    return notFound();
  }

  async function requests(request: Request, project: ProjectRow, segments: string[], actor: Actor) {
    const [id, action] = segments;
    if (request.method === 'POST' && !id) {
      requireWritable(project);
      const idempotencyKey = idempotencyHeader.parse(request.headers.get('idempotency-key') ?? '');
      const { transaction } = await readBody(request, transactionBody);
      return json(preparationView(await prepareRequest(db, { projectId: project.id, idempotencyKey, transaction, chain })), 201);
    }
    if (!id) return notFound();
    const requestId = z.uuid().parse(id);
    if (request.method === 'GET' && !action) {
      const record = await requestById(db, project.id, requestId, { funding: actor.role === 'operator' });
      return json({ request: requestView(await refreshStatus(db, record, chain), project.id) });
    }
    if (request.method === 'POST' && action === 'signature') {
      requireWritable(project);
      if (project.paused) throw new ServiceError(409, 'PROJECT_PAUSED', 'Sponsorship is paused for this project.');
      const { signature } = await readBody(request, signatureBody);
      return json({ request: requestView(await acceptSignature(db, project.id, requestId, signature, chain)) }, 202);
    }
    return notFound();
  }

  async function projectRoute(request: Request, url: URL, segments: string[], actor: Actor) {
    const [id, section, ...rest] = segments;
    if (!id) {
      if (request.method === 'GET') return json({ projects: await listProjects(db, actor) });
      if (request.method === 'POST') {
        const owner = sessionActor(actor);
        const input = await readBody(request, projectSchema);
        const project = await insertProject(db, owner.role, owner.ownerKey, input);
        return json({ project: projectView(project) }, 201);
      }
      return notFound();
    }
    const project = await requireProject(db, z.uuid().parse(id), actor);
    if (!section && request.method === 'GET') return json({ project: projectView(project) });
    if (!section && request.method === 'PATCH') {
      const owner = sessionActor(actor);
      const delta = await readBody(request, projectPatch);
      return json({ project: await updateProject(db, owner.role, project.id, delta, chain) });
    }
    if (section === 'policies' && rest.length <= 2) return policies(request, project, rest, actor);
    if (section === 'requests' && rest.length <= 2) return requests(request, project, rest, actor);
    if (section === 'keys' && rest.length <= 1) return keys(request, project, rest[0], actor);
    if (rest.length) return notFound();
    if (section === 'quotas' && request.method === 'GET') {
      const wallet = url.searchParams.get('wallet');
      return json(await quotas(db, project, wallet ? addressSchema.parse(wallet) : undefined, chain));
    }
    if (section === 'eligibility' && request.method === 'POST') {
      const { transaction } = await readBody(request, transactionBody);
      return json(await eligibility(db, project, transaction, chain));
    }
    if (section === 'pause' && request.method === 'POST') {
      const owner = sessionActor(actor);
      const { paused } = await readBody(request, z.object({ paused: z.boolean() }).strict());
      return json({ project: await pauseProject(db, owner.role, project.id, paused, chain) });
    }
    if (section === 'audit' && request.method === 'GET') {
      sessionActor(actor);
      const rows = await db.collection('audit_events').find({ project_id: project.id })
        .sort({ created_at: -1, _id: -1 }).limit(100).toArray();
      return json({ events: rows.map(({ actor, action, info, created_at }) => ({ actor, action, info, createdAt: created_at })) });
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
      if (request.method === 'GET' && path === 'reconcile') {
        const token = request.headers.get('authorization') ?? '';
        if (!options.reconcileSecret || !matchesPassword(token, 'Bearer ' + options.reconcileSecret)) {
          throw new ServiceError(401, 'AUTHENTICATION_REQUIRED', 'A reconciliation credential is required.');
        }
        await initialize();
        if (chain?.enabled) await reconcileRequests(db, chain);
        return json({ status: 'ok', live: Boolean(chain?.enabled) });
      }
      if (request.method === 'GET' && path === 'health') {
        try {
          await initialize();
          await db.command({ ping: 1 });
        } catch {
          throw new ServiceError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.');
        }
        return json({ status: 'ok' });
      }
      await initialize();
      if (request.method === 'POST' && path === 'sessions') return await login(request);
      const actor = await readActor(db, request);
      const mutating = request.method !== 'GET' && request.method !== 'HEAD';
      if (mutating && actor?.role !== 'api') sameOrigin(request, origin);
      if (request.method === 'DELETE' && path === 'sessions') {
        return noContent({ 'Set-Cookie': await clearSession(db, request, secureCookie(request)) });
      }
      if (request.method === 'GET' && path === 'session') return json({ role: actor?.role ?? 'anonymous' });
      const user = authenticated(actor);
      await rateLimit(db, `actor.${user.id}`, 240, 60);
      if (request.method === 'GET' && path === 'activity') return json(await activity(db, sessionActor(user), activityInput(url), chain));
      const [section, ...segments] = path.split('/');
      if (section === 'projects') return await projectRoute(request, url, segments, user);
      return notFound();
    } catch (error) {
      return errorResponse(error);
    }
  };
}
