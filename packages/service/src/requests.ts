import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Filter } from 'mongodb';
import { rateLimit } from './auth.js';
import { type Address, type ChainAdapter, type ChainObservation, type Hex, type NativeTransaction, type PreflightResult, type SenderSignature, ServiceError } from './chain.js';
import { audit, type Database, withLock } from './database.js';
import { evaluatePolicy, policyLimits, type Transaction } from './policy.js';
import { activePolicy, findProject, requireWritable, type ProjectRow } from './projects.js';

type RequestStatus = 'preparing' | 'prepared' | 'submission_pending' | 'submitted' | 'confirmed' | 'reverted' | 'rejected' | 'failed';

export interface RequestRow {
  id: string;
  project_id: string;
  chain_project_id: string;
  idempotency_key: string;
  version: number | null;
  intent: Transaction;
  status: RequestStatus;
  code: string | null;
  message: string | null;
  error_status?: number;
  expires_at?: Date;
  native_transaction: NativeTransaction | null;
  sender_digest: Hex | null;
  reservation_hash: Hex | null;
  raw: Hex | null;
  hash: Hex | null;
  receipt: Record<string, unknown> | null;
  fee_payer: Address | null;
  fee_wei: string | null;
  settlement: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
  submitted_at: Date | null;
  confirmed_at: Date | null;
  checked_at: Date | null;
}

const explorer = 'https://atlantic.pharosscan.xyz/tx';
const offline = { eligible: false, code: 'LIVE_UNAVAILABLE', message: 'Atlantic sponsorship has not been provisioned for this project.' };

export function requestView(row: RequestRow) {
  return {
    id: row.id, projectId: row.project_id, transaction: row.intent, status: row.status,
    code: row.code, message: row.message, hash: row.hash,
    explorerUrl: row.hash && (row.receipt || row.status === 'submitted') ? `${explorer}/${row.hash}` : null,
    receipt: row.receipt, feePayer: row.fee_payer, feeWei: row.fee_wei, settlement: row.settlement,
    reservationHash: row.reservation_hash, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    submittedAt: row.submitted_at?.toISOString() ?? null, confirmedAt: row.confirmed_at?.toISOString() ?? null,
  };
}

export function preparationView(row: RequestRow) {
  return { request: requestView(row), transaction: row.native_transaction, senderDigest: row.sender_digest };
}

const requests = (db: Database) => db.collection<RequestRow>('sponsorship_requests');

export async function requestById(db: Database, projectId: string, requestId: string): Promise<RequestRow> {
  const row = await requests(db).findOne({ id: requestId, project_id: projectId });
  if (!row) throw new ServiceError(404, 'REQUEST_NOT_FOUND', 'The sponsorship request was not found.');
  return row;
}

async function updateRequest(db: Database, row: RequestRow, changes: Partial<RequestRow>) {
  const updated = await requests(db).findOneAndUpdate(
    { id: row.id, project_id: row.project_id },
    { $set: { ...changes, updated_at: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw new ServiceError(404, 'REQUEST_NOT_FOUND', 'The sponsorship request was not found.');
  return updated;
}

async function localPreflight(db: Database, project: ProjectRow, transaction: Transaction, chain?: ChainAdapter) {
  const active = await activePolicy(db, project);
  if (project.archived) return { result: { eligible: false, code: 'PROJECT_ARCHIVED', message: 'The project is archived.' } };
  if (project.paused) return { result: { eligible: false, code: 'PROJECT_PAUSED', message: 'Sponsorship is paused for this project.' } };
  if (!active) return { result: { eligible: false, code: 'NO_ACTIVE_POLICY', message: 'Activate a sponsorship policy to continue.' } };
  const decision = evaluatePolicy(active.policy, transaction);
  if (!decision.eligible) return { result: decision };
  if (project.live_sponsorship !== true || !chain?.enabled || !active.activationHash) return { result: offline };
  return { result: decision, active };
}

export async function eligibility(db: Database, project: ProjectRow, transaction: Transaction, chain?: ChainAdapter) {
  const { result, active } = await localPreflight(db, project, transaction, chain);
  if (!result.eligible || !active || !chain) return result;
  try {
    return await chain.preflight({ ...active, transaction });
  } catch (error) {
    throw phaseError(error);
  }
}

export async function quotas(db: Database, project: ProjectRow, wallet?: Address, chain?: ChainAdapter) {
  const active = await activePolicy(db, project);
  if (project.live_sponsorship === true && active?.activationHash && chain?.policyPublication) return chain.quotas({ ...active, wallet });
  return {
    source: 'unavailable', paused: project.paused, limits: active ? policyLimits(active.policy) : null,
    message: active ? offline.message : 'Activate a policy to see its configured limits.',
  };
}

function phaseError(error: unknown): ServiceError {
  if (error instanceof ServiceError) return error;
  console.error('[sponsoros] Failed Atlantic operation', error instanceof Error ? error.name : 'UnknownError');
  return new ServiceError(503, 'LIVE_RPC_UNAVAILABLE', 'Atlantic could not complete the operation. Retry with the original request.');
}

function rejectionStatus(code: string | null) {
  if (code === 'LIVE_UNAVAILABLE') return 503;
  if (code === 'PROJECT_ARCHIVED' || code === 'PROJECT_PAUSED' || code === 'NO_ACTIVE_POLICY') return 409;
  return 422;
}

function requestError(error: ServiceError, requestId: string) {
  const details = error.details;
  return new ServiceError(error.status, error.code, error.message, {
    ...(details && typeof details === 'object' && !Array.isArray(details) ? details
      : details === undefined ? {} : { serviceDetails: details }),
    requestId,
  });
}

function replayRejection(row: RequestRow) {
  return new ServiceError(
    row.error_status ?? rejectionStatus(row.code), row.code ?? 'REJECTED',
    row.message ?? 'Sponsorship was rejected.', { requestId: row.id },
  );
}

function newRequest(projectId: string, idempotencyKey: string, intent: Transaction): RequestRow {
  const now = new Date();
  return {
    id: randomUUID(), project_id: projectId, chain_project_id: projectId, idempotency_key: idempotencyKey,
    intent, status: 'preparing', version: null, code: null, message: null, native_transaction: null,
    sender_digest: null, reservation_hash: null, raw: null, hash: null, receipt: null, fee_payer: null,
    fee_wei: null, settlement: null, created_at: now, updated_at: now, submitted_at: null, confirmed_at: null, checked_at: null,
  };
}

function requireMatchingIntent(saved: RequestRow, intent: Transaction, projectId: string) {
  if (!isDeepStrictEqual(saved.intent, intent) || saved.chain_project_id !== projectId) {
    throw new ServiceError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key belongs to a different transaction.');
  }
}

async function recordUnprovisionedRejection(db: Database, project: ProjectRow, idempotencyKey: string, intent: Transaction): Promise<never> {
  const { result: decision } = await localPreflight(db, project, intent);
  const error = new ServiceError(rejectionStatus(decision.code), decision.code, decision.message);
  const existing = await requests(db).findOne({ project_id: project.id, idempotency_key: idempotencyKey });
  if (existing) {
    requireMatchingIntent(existing, intent, project.id);
    if (existing.status === 'rejected' && !existing.native_transaction) throw replayRejection(existing);
    throw error;
  }
  if (error.status >= 500) throw error;

  const dayInSeconds = 86_400;
  await rateLimit(db, 'admission-rejections.project.' + project.id, 100, dayInSeconds);
  await rateLimit(db, 'admission-rejections.host', 300, dayInSeconds);
  const row = newRequest(project.id, idempotencyKey, intent);
  await requests(db).insertOne({
    ...row, status: 'rejected', code: error.code, message: error.message, error_status: error.status,
    expires_at: new Date(row.created_at.getTime() + 14 * dayInSeconds * 1000),
  });
  throw requestError(error, row.id);
}

async function failPreparation(db: Database, row: RequestRow, decision: PreflightResult | ServiceError) {
  const error = decision instanceof ServiceError ? decision : new ServiceError(rejectionStatus(decision.code), decision.code, decision.message, decision.evidence);
  const status = error.status >= 500 || error.status === 429 ? 'preparing' : 'rejected';
  const updated = await updateRequest(db, row, { status, code: decision.code, message: decision.message, error_status: error.status });
  if (status === 'rejected') await audit(db, 'service', 'request.rejected', row.project_id, { id: row.id, code: decision.code });
  return { row: updated, error: requestError(error, row.id) };
}

export async function prepareRequest(db: Database, input: {
  projectId: string; idempotencyKey: string; transaction: Transaction; chain?: ChainAdapter;
}) {
  const { projectId, idempotencyKey, chain } = input;
  const intent = JSON.parse(JSON.stringify(input.transaction)) as Transaction;
  const result = await withLock(db, `project:${projectId}`, async () => {
    const project = await findProject(db, projectId);
    if (project.live_sponsorship !== true) {
      return recordUnprovisionedRejection(db, project, idempotencyKey, intent);
    }
    const saved = await requests(db).findOneAndUpdate(
      { project_id: projectId, idempotency_key: idempotencyKey },
      { $setOnInsert: newRequest(projectId, idempotencyKey, intent) },
      { upsert: true, returnDocument: 'after' },
    );
    if (!saved) throw new ServiceError(503, 'REQUEST_UNAVAILABLE', 'The request could not be saved. Retry with the original idempotency key.');
    requireMatchingIntent(saved, intent, projectId);
    return withLock(db, `request:${saved.id}`, async () => {
      const row = await requestById(db, projectId, saved.id);
      if (row.status === 'rejected' && !row.native_transaction) {
        return { row, error: replayRejection(row) };
      }
      if (row.status !== 'preparing') return { row };
      const { result: decision, active } = await localPreflight(db, project, row.intent, chain);
      if (!decision.eligible || !active || !chain) return failPreparation(db, row, decision);
      let prepared;
      try {
        prepared = await withLock(db, 'chain-writer', () => chain.reserve({ ...active, requestId: row.id, transaction: row.intent }));
      } catch (error) {
        return failPreparation(db, row, phaseError(error));
      }
      const updated = await updateRequest(db, row, {
        status: 'prepared', version: active.version, native_transaction: prepared.transaction,
        sender_digest: prepared.senderDigest, reservation_hash: prepared.reservationHash ?? null, code: null, message: null,
      });
      await audit(db, 'service', 'request.prepared', row.project_id, { id: row.id, reservationHash: updated.reservation_hash });
      return { row: updated };
    });
  });
  if ('error' in result && result.error) throw result.error;
  return result.row;
}

async function observe(db: Database, row: RequestRow, observation: ChainObservation) {
  if (!row.hash || observation.hash.toLowerCase() !== row.hash.toLowerCase()) {
    throw new ServiceError(503, 'RECEIPT_MISMATCH', 'Atlantic returned evidence for a different transaction.');
  }
  const feeWei = observation.receipt && observation.settlement && observation.feePayer &&
    /^\d{1,78}$/.test(observation.feeWei ?? '') ? observation.feeWei : null;
  const now = new Date();
  return updateRequest(db, row, {
    status: observation.status, receipt: observation.receipt ?? row.receipt, fee_payer: observation.feePayer ?? row.fee_payer,
    fee_wei: feeWei ?? row.fee_wei, settlement: observation.settlement ?? row.settlement, code: observation.code ?? null,
    message: observation.message ?? null, confirmed_at: observation.confirmedAt ? new Date(observation.confirmedAt) : row.confirmed_at,
    submitted_at: row.submitted_at ?? now, checked_at: now,
  });
}

function recentlyChecked(row: RequestRow, interval: number) {
  return row.checked_at !== null && Date.now() - row.checked_at.getTime() < interval;
}

async function deliver(db: Database, row: RequestRow, chain: ChainAdapter, minimumInterval = 0) {
  const result = await withLock(db, `request:${row.id}`, async () => {
    const current = await requestById(db, row.project_id, row.id);
    if (current.status !== 'submission_pending' || !current.raw || !current.hash || recentlyChecked(current, minimumInterval)) {
      return { row: current };
    }
    let existing;
    try {
      existing = await chain.status(current.hash);
      if (!existing) {
        const project = await findProject(db, current.project_id);
        if (project.live_sponsorship !== true) throw new ServiceError(503, offline.code, offline.message);
        await chain.broadcast({ raw: current.raw, hash: current.hash });
      }
    } catch (error) {
      const issue = phaseError(error);
      const next = issue.status >= 500 ? 'submission_pending' : 'rejected';
      const updated = await updateRequest(db, current, { status: next, code: issue.code, message: issue.message, checked_at: new Date() });
      return { row: updated, error: issue.status >= 500 ? issue : undefined };
    }
    if (existing) return { row: await observe(db, current, existing) };
    const now = new Date();
    const updated = await updateRequest(db, current, { status: 'submitted', submitted_at: now, checked_at: now, code: null, message: null });
    await audit(db, 'service', 'request.submitted', current.project_id, { id: current.id, hash: current.hash });
    return { row: updated };
  });
  if (result.error) throw result.error;
  return result.row;
}

export async function acceptSignature(db: Database, projectId: string, requestId: string, signature: SenderSignature, chain?: ChainAdapter) {
  if (!chain?.enabled) throw new ServiceError(503, offline.code, offline.message);
  const record = await withLock(db, `request:${requestId}`, async () => {
    const project = await findProject(db, projectId);
    if (project.live_sponsorship !== true) throw new ServiceError(503, offline.code, offline.message);
    requireWritable(project);
    if (project.paused) throw new ServiceError(409, 'PROJECT_PAUSED', 'Sponsorship is paused for this project.');
    const row = await requestById(db, projectId, requestId);
    if (!row.native_transaction) throw new ServiceError(409, 'REQUEST_NOT_PREPARED', 'Sponsorship must be prepared before attaching a signature.');
    if (row.status !== 'prepared') return row;
    const signed = await chain.assemble({ transaction: row.native_transaction, signature, sender: row.intent.sender });
    return updateRequest(db, row, { status: 'submission_pending', hash: signed.hash, raw: signed.raw });
  });
  return deliver(db, record, chain);
}

function refreshable(row: RequestRow) {
  return row.status === 'submission_pending' || row.status === 'submitted' || (row.receipt !== null && row.fee_wei === null);
}

export async function refreshStatus(db: Database, row: RequestRow, chain?: ChainAdapter, minimumInterval = 5_000) {
  if (!chain?.enabled || !row.hash || !refreshable(row) || recentlyChecked(row, minimumInterval)) return row;
  if (row.status === 'submission_pending') {
    try {
      return await deliver(db, row, chain, minimumInterval);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return requestById(db, row.project_id, row.id);
    }
  }
  return withLock(db, `request:${row.id}`, async () => {
    const current = await requestById(db, row.project_id, row.id);
    if (!current.hash || !refreshable(current) || recentlyChecked(current, minimumInterval)) return current;
    try {
      const found = await chain.status(current.hash);
      if (found && (!current.receipt || found.receipt)) return observe(db, current, found);
      if (!found && current.status === 'submitted' && current.raw) {
        return updateRequest(db, current, { status: 'submission_pending', checked_at: new Date() });
      }
    } catch (error) {
      phaseError(error);
    }
    await requests(db).updateOne({ id: current.id }, { $set: { checked_at: new Date() } });
    return current;
  });
}

export function pendingRequestsFilter(interval = 15_000): Filter<RequestRow> {
  return {
    hash: { $type: 'string' },
    $and: [
      { $or: [{ checked_at: null }, { checked_at: { $lt: new Date(Date.now() - interval) } }] },
      { $or: [{ status: { $in: ['submission_pending', 'submitted'] } }, { receipt: { $type: 'object' }, fee_wei: null }] },
    ],
  };
}

export async function reconcileRequests(db: Database, chain: ChainAdapter) {
  const projects = await db.collection<ProjectRow>('projects').distinct('id', { live_sponsorship: true });
  const rows = await requests(db).find({ ...pendingRequestsFilter(), project_id: { $in: projects } })
    .sort({ checked_at: 1, created_at: 1 }).limit(8).toArray();
  for (const row of rows) await refreshStatus(db, row, chain, 15_000);
}
