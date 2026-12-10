import { z } from 'zod';
import { authenticateAccount, createAccount, loginInput, signupInput } from './accounts.js';
import { activity, activityInput } from './activity.js';
import { authClientBucket, clearSession, createSession, digest, type Actor, matchesPassword, newApiKey, rateLimit, readActor } from './auth.js';
import { type ChainAdapter, type Hex, ServiceError } from './chain.js';
import { audit, initializeDatabase, withLock, type Database } from './database.js';
import { errorResponse, json, noContent, notFound, readBody, sameOrigin } from './http.js';
import { addressSchema, evaluatePolicy, policySchema, transactionSchema } from './policy.js';
import { activatePolicy, cancelPolicyPublication, findPolicy, findProject, insertPolicy, insertProject, listPolicies, listProjects, pauseProject, projectPatch, projectSchema, projectView, policyView, reconcilePublications, requestPolicyPublication, requireProject, requireWritable, updateProject, type ProjectRow } from './projects.js';
import { acceptSignature, eligibility, preparationView, prepareRequest, quotas, reconcileRequests, refreshStatus, requestById, requestView } from './requests.js';

export interface ServiceOptions {
  db: Database;
  origin?: string;
  trustVercelIp?: boolean;
  chain?: ChainAdapter | null;
  reconcileSecret?: string;
}

type SessionActor = Exclude<Actor, { role: 'api' }>;
const policyBody = z.object({ policy: policySchema }).strict();
const transactionBody = z.object({ transaction: transactionSchema }).strict();
const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((value) => value.toLowerCase() as Hex);
const signatureBody = z.object({ signature: z.object({ r: hex32, s: hex32, yParity: z.union([z.literal(0), z.literal(1)]) }).strict() }).strict();
const keyBody = z.object({ name: z.string().trim().min(1).max(80) }).strict();
const policyVersion = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().max(2_147_483_647));
const managedPublication = z.object({
  projectId: z.uuid(), version: z.number().int().min(1).max(2_147_483_647),
}).strict();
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
  const { db, origin } = options;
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
      policyPublication: !!chain?.policyPublication,
      live: !!chain?.enabled,
      operatorAvailable: true,
      blockers: chain?.enabled ? (chain.blockers ?? []) : (chain?.blockers?.length ? chain.blockers : ['Atlantic sponsorship configuration is unavailable.']),
    };
  }

  async function openSession(request: Request, signup: boolean) {
    sameOrigin(request, origin);
    const scope = signup ? 'accounts.signup' : 'accounts.login';
    const client = authClientBucket(request, options.trustVercelIp === true);
    await rateLimit(db, `${scope}.ip.${client}`, signup ? 20 : 30, 60);
    const input = await readBody(request, signup ? signupInput : loginInput);
    await rateLimit(db, scope, signup ? 100 : 240, 60);
    if (!signup) await rateLimit(db, `${scope}.email.${digest(input.email)}`, 12, 60);
    const account = signup ? await createAccount(db, input) : await authenticateAccount(db, input);
    const cookie = await createSession(db, account.id, secureCookie(request));
    await audit(db, account.id, signup ? 'account.created' : 'session.created', null);
    return json({ role: 'operator', account }, 201, { 'Set-Cookie': cookie });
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
        await audit(db, actor.id, 'api_key.created', project.id, { keyId: record.id });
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
      if (result.matchedCount) await audit(db, actor.id, 'api_key.revoked', project.id, { keyId });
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
    if (request.method === 'POST' && version && action === 'preview') {
      const { transaction } = await readBody(request, transactionBody);
      const policy = await findPolicy(db, project.id, policyVersion.parse(version));
      return json({ mode: 'draft', version: policy.version, eligibility: evaluatePolicy(policy.policy, transaction) });
    }
    const owner = sessionActor(actor);
    if (request.method === 'POST' && version === 'validate' && !action) {
      return json({ valid: true, ...await readBody(request, policyBody) });
    }
    if (request.method === 'POST' && !version) {
      const { policy } = await readBody(request, policyBody);
      const inserted = await withLock(db, 'project:' + project.id, async () => {
        requireWritable(await findProject(db, project.id));
        return insertPolicy(db, owner.id, project.id, policy);
      });
      return json({ version: policyView(inserted) }, 201);
    }
    if (request.method === 'POST' && version && action === 'activate') {
      return json({ project: await activatePolicy(db, owner.id, project.id, policyVersion.parse(version), chain) });
    }
    if (request.method === 'POST' && version && action === 'publish') {
      const publication = await requestPolicyPublication(db, owner.id, project.id, policyVersion.parse(version), chain);
      return json(publication, publication.state === 'active' ? 200 : 202);
    }
    if (request.method === 'DELETE' && version && action === 'publish') {
      return json({ project: await cancelPolicyPublication(db, owner.id, project.id, policyVersion.parse(version)) });
    }
    return notFound();
  }

  async function requests(request: Request, project: ProjectRow, segments: string[]) {
    const [id, action] = segments;
    if (request.method === 'POST' && !id) {
      requireWritable(project);
      const idempotencyKey = idempotencyHeader.parse(request.headers.get('idempotency-key') ?? '');
      const { transaction } = await readBody(request, transactionBody);
      return json(preparationView(await prepareRequest(db, { projectId: project.id, idempotencyKey, transaction, chain })), 201);
    }
    if (!id) return notFound();
    const requestId = z.uuid().parse(id);
    const projectChain = project.live_sponsorship === true ? chain : undefined;
    if (request.method === 'GET' && !action) {
      const record = await requestById(db, project.id, requestId);
      if (new URL(request.url).searchParams.get('refresh') === 'false') return json({ request: requestView(record) });
      return json({ request: requestView(await refreshStatus(db, record, projectChain)) });
    }
    if (request.method === 'POST' && action === 'signature') {
      const { signature } = await readBody(request, signatureBody);
      return json({ request: requestView(await acceptSignature(db, project.id, requestId, signature, projectChain)) }, 202);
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
        const project = await insertProject(db, owner.id, input);
        return json({ project: projectView(project) }, 201);
      }
      return notFound();
    }
    const project = await requireProject(db, z.uuid().parse(id), actor);
    if (!section && request.method === 'GET') return json({ project: projectView(project) });
    if (!section && request.method === 'PATCH') {
      const owner = sessionActor(actor);
      const delta = await readBody(request, projectPatch);
      return json({ project: await updateProject(db, owner.id, project.id, delta, chain) });
    }
    if (section === 'policies' && rest.length <= 2) return policies(request, project, rest, actor);
    if (section === 'requests' && rest.length <= 2) return requests(request, project, rest);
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
      return json({ project: await pauseProject(db, owner.id, project.id, paused, chain) });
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
      if (request.method === 'GET' && (path === 'reconcile' || path === 'publish-policies')) {
        const token = request.headers.get('authorization') ?? '';
        if (!options.reconcileSecret || !matchesPassword(token, 'Bearer ' + options.reconcileSecret)) {
          throw new ServiceError(401, 'AUTHENTICATION_REQUIRED', 'A reconciliation credential is required.');
        }
        await initialize();
        if (path === 'reconcile' && chain?.enabled) await reconcileRequests(db, chain);
        if (path === 'publish-policies' && chain?.policyPublication) await reconcilePublications(db, chain);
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
      if (request.method === 'POST' && path === 'publish-policies') {
        const secret = request.headers.get('x-sponsoros-operations-key') ?? '';
        if (!options.reconcileSecret || !matchesPassword(secret, options.reconcileSecret)) {
          throw new ServiceError(401, 'AUTHENTICATION_REQUIRED', 'A managed operations credential is required.');
        }
        await initialize();
        const actor = await readActor(db, request);
        if (actor?.role !== 'api') throw new ServiceError(403, 'PROJECT_KEY_REQUIRED', 'Use the delegated project key.');
        await rateLimit(db, `actor.${actor.id}`, 240, 60);
        const { projectId, version } = await readBody(request, managedPublication);
        await requireProject(db, projectId, actor);
        const result = await requestPolicyPublication(db, 'service', projectId, version);
        return json(result, result.state === 'active' ? 200 : 202);
      }
      await initialize();
      if (request.method === 'POST' && path === 'accounts') return await openSession(request, true);
      if (request.method === 'POST' && path === 'sessions') return await openSession(request, false);
      const actor = await readActor(db, request);
      const mutating = request.method !== 'GET' && request.method !== 'HEAD';
      if (mutating && actor?.role !== 'api') sameOrigin(request, origin);
      if (request.method === 'DELETE' && path === 'sessions') {
        return noContent({ 'Set-Cookie': await clearSession(db, request, secureCookie(request)) });
      }
      if (request.method === 'GET' && path === 'session') {
        return json(actor?.role === 'operator'
          ? { role: actor.role, account: { id: actor.id, email: actor.email } }
          : { role: actor?.role ?? 'anonymous' });
      }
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
