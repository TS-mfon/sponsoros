import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { rateLimit } from './auth.js';
import { type Address, type ChainAdapter, type ChainObservation, type Hex, type NativeTransaction, type PreflightResult, type SenderSignature, ServiceError } from './chain.js';
import { audit, type Database, inTransaction } from './database.js';
import { evaluatePolicy, policyLimits, seedPolicy, type Transaction } from './policy.js';
import { activePolicy, findProject, type ProjectRow } from './projects.js';

type RequestStatus = 'preparing' | 'prepared' | 'submission_pending' | 'submitted' | 'confirmed' | 'reverted' | 'rejected' | 'failed';

export interface RequestRow {
  id: string;
  project_id: string;
  chain_project_id: string;
  intent: Transaction;
  status: RequestStatus;
  code: string | null;
  message: string | null;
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

export function requestView(row: RequestRow, projectId = row.project_id) {
  return {
    id: row.id, projectId, transaction: row.intent, status: row.status,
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

export async function requestById(db: Database, projectId: string, requestId: string, options: { lock?: boolean; funding?: boolean } = {}): Promise<RequestRow> {
  const scope = options.funding ? '(project_id=$2 OR chain_project_id=$2)' : 'project_id=$2';
  const { rows: [row] } = await db.query<RequestRow>(
    `SELECT * FROM sponsorship_requests WHERE id=$1 AND ${scope}${options.lock ? ' FOR UPDATE' : ''}`, [requestId, projectId],
  );
  if (!row) throw new ServiceError(404, 'REQUEST_NOT_FOUND', 'The sponsorship request was not found.');
  return row;
}

async function localPreflight(db: Database, project: ProjectRow, transaction: Transaction, chain?: ChainAdapter) {
  const active = await activePolicy(db, project);
  if (project.archived) return { result: { eligible: false, code: 'PROJECT_ARCHIVED', message: 'The project is archived.' } };
  if (project.paused) return { result: { eligible: false, code: 'PROJECT_PAUSED', message: 'Sponsorship is paused for this project.' } };
  if (!active) return { result: { eligible: false, code: 'NO_ACTIVE_POLICY', message: 'Activate a sponsorship policy to continue.' } };
  const decision = evaluatePolicy(active.policy, transaction);
  if (!decision.eligible) return { result: decision };
  if (!chain?.enabled || !active.activationHash) return { result: offline };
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
  if (active?.activationHash && chain?.enabled) return chain.quotas({ ...active, wallet });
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

async function failPreparation(db: Database, row: RequestRow, decision: PreflightResult | ServiceError) {
  const error = decision instanceof ServiceError ? decision : new ServiceError(rejectionStatus(decision.code), decision.code, decision.message, decision.evidence);
  const status = error.status >= 500 || error.status === 429 ? 'preparing' : 'rejected';
  const { rows: [updated] } = await db.query<RequestRow>(
    'UPDATE sponsorship_requests SET status=$2,code=$3,message=$4,updated_at=now() WHERE id=$1 RETURNING *',
    [row.id, status, decision.code, decision.message],
  );
  if (status === 'rejected') await audit(db, 'service', 'request.rejected', row.project_id, { id: row.id, code: decision.code });
  return { row: updated, error };
}

export async function prepareRequest(pool: Pool, input: {
  projectId: string; chainProjectId?: string; idempotencyKey: string; transaction: Transaction; chain?: ChainAdapter;
}) {
  const chainProjectId = input.chainProjectId ?? input.projectId;
  const payload = JSON.stringify(input.transaction);
  await pool.query(
    `INSERT INTO sponsorship_requests(id,project_id,chain_project_id,idempotency_key,intent,status)
     VALUES ($1,$2,$3,$4,$5,'preparing') ON CONFLICT (project_id,idempotency_key) DO NOTHING`,
    [randomUUID(), input.projectId, chainProjectId, input.idempotencyKey, payload],
  );
  const result = await inTransaction(pool, async (db) => {
    const chainProject = await findProject(db, chainProjectId, true);
    const { rows: [row] } = await db.query<RequestRow & { same_intent: boolean }>(
      `SELECT *, intent=$3::jsonb AND chain_project_id=$4 AS same_intent FROM sponsorship_requests
       WHERE project_id=$1 AND idempotency_key=$2 FOR UPDATE`, [input.projectId, input.idempotencyKey, payload, chainProjectId],
    );
    if (!row.same_intent) throw new ServiceError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key belongs to a different transaction.');
    if (row.status === 'rejected' && !row.native_transaction) {
      return { row, error: new ServiceError(rejectionStatus(row.code), row.code ?? 'REJECTED', row.message ?? 'Sponsorship was rejected.') };
    }
    if (row.status !== 'preparing') return { row };
    try {
      const { result: decision, active } = await localPreflight(db, chainProject, row.intent, input.chain);
      if (!decision.eligible || !active || !input.chain) return failPreparation(db, row, decision);
      if (chainProjectId !== input.projectId) await rateLimit(db, 'demo.live', 12, 3600);
      const prepared = await input.chain.reserve({ ...active, requestId: row.id, transaction: row.intent });
      const { rows: [updated] } = await db.query<RequestRow>(
        `UPDATE sponsorship_requests SET status='prepared',version=$2,native_transaction=$3,sender_digest=$4,
         reservation_hash=$5,code=NULL,message=NULL,updated_at=now() WHERE id=$1 RETURNING *`,
        [row.id, active.version, prepared.transaction, prepared.senderDigest, prepared.reservationHash ?? null],
      );
      await audit(db, 'service', 'request.prepared', row.project_id, { id: row.id, reservationHash: prepared.reservationHash ?? null });
      return { row: updated };
    } catch (error) {
      return failPreparation(db, row, phaseError(error));
    }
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
  const { rows: [updated] } = await db.query<RequestRow>(
    `UPDATE sponsorship_requests SET status=$2,receipt=COALESCE($3,receipt),fee_payer=COALESCE($4,fee_payer),
     fee_wei=COALESCE($5,fee_wei),settlement=COALESCE($6,settlement),code=$7,
     message=$8,confirmed_at=COALESCE($9,confirmed_at),
     submitted_at=COALESCE(submitted_at,now()),checked_at=now(),updated_at=now() WHERE id=$1 RETURNING *`,
    [row.id, observation.status, observation.receipt ?? null, observation.feePayer ?? null, feeWei,
      observation.settlement ?? null, observation.code ?? null, observation.message ?? null, observation.confirmedAt ?? null],
  );
  return updated;
}

function recentlyChecked(row: RequestRow, interval: number) {
  return row.checked_at !== null && Date.now() - row.checked_at.getTime() < interval;
}

async function deliver(pool: Pool, row: RequestRow, chain: ChainAdapter, minimumInterval = 0) {
  const result = await inTransaction(pool, async (db) => {
    const current = await requestById(db, row.project_id, row.id, { lock: true });
    if (current.status !== 'submission_pending' || !current.raw || !current.hash || recentlyChecked(current, minimumInterval)) {
      return { row: current };
    }
    try {
      const existing = await chain.status(current.hash);
      if (existing) return { row: await observe(db, current, existing) };
      await chain.broadcast({ raw: current.raw, hash: current.hash });
      const { rows: [updated] } = await db.query<RequestRow>(
        `UPDATE sponsorship_requests SET status='submitted',submitted_at=now(),updated_at=now(),checked_at=now(),code=NULL,message=NULL
         WHERE id=$1 RETURNING *`, [current.id],
      );
      await audit(db, 'service', 'request.submitted', current.project_id, { id: current.id, hash: current.hash });
      return { row: updated };
    } catch (error) {
      const issue = phaseError(error);
      const next = issue.status >= 500 ? 'submission_pending' : 'rejected';
      const { rows: [updated] } = await db.query<RequestRow>(
        'UPDATE sponsorship_requests SET status=$2,code=$3,message=$4,checked_at=now(),updated_at=now() WHERE id=$1 RETURNING *',
        [current.id, next, issue.code, issue.message],
      );
      return { row: updated, error: issue.status >= 500 ? issue : undefined };
    }
  });
  if (result.error) throw result.error;
  return result.row;
}

export async function acceptSignature(pool: Pool, projectId: string, requestId: string, signature: SenderSignature, chain?: ChainAdapter) {
  if (!chain?.enabled) throw new ServiceError(503, offline.code, offline.message);
  const record = await inTransaction(pool, async (db) => {
    const row = await requestById(db, projectId, requestId, { lock: true });
    if (!row.native_transaction) throw new ServiceError(409, 'REQUEST_NOT_PREPARED', 'Sponsorship must be prepared before attaching a signature.');
    if (row.status !== 'prepared') return row;
    const signed = await chain.assemble({ transaction: row.native_transaction, signature, sender: row.intent.sender });
    const { rows: [updated] } = await db.query<RequestRow>(
      `UPDATE sponsorship_requests SET status='submission_pending',hash=$2,raw=$3,updated_at=now() WHERE id=$1 RETURNING *`,
      [row.id, signed.hash, signed.raw],
    );
    return updated;
  });
  return deliver(pool, record, chain);
}

function refreshable(row: RequestRow) {
  return row.status === 'submission_pending' || row.status === 'submitted' || (row.receipt !== null && row.fee_wei === null);
}

export async function refreshStatus(pool: Pool, row: RequestRow, chain?: ChainAdapter, minimumInterval = 5_000) {
  if (!chain?.enabled || !row.hash || !refreshable(row) || recentlyChecked(row, minimumInterval)) return row;
  if (row.status === 'submission_pending') {
    try {
      return await deliver(pool, row, chain, minimumInterval);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return requestById(pool, row.project_id, row.id);
    }
  }
  return inTransaction(pool, async (db) => {
    const current = await requestById(db, row.project_id, row.id, { lock: true });
    if (!current.hash || !refreshable(current) || recentlyChecked(current, minimumInterval)) return current;
    try {
      const found = await chain.status(current.hash);
      if (found && (!current.receipt || found.receipt)) return observe(db, current, found);
      if (!found && current.status === 'submitted' && current.raw) {
        const { rows: [retry] } = await db.query<RequestRow>(
          "UPDATE sponsorship_requests SET status='submission_pending',checked_at=now(),updated_at=now() WHERE id=$1 RETURNING *", [current.id],
        );
        return retry;
      }
    } catch (error) {
      phaseError(error);
    }
    await db.query('UPDATE sponsorship_requests SET checked_at=now() WHERE id=$1', [current.id]);
    return current;
  });
}

export async function reconcileRequests(pool: Pool, chain: ChainAdapter) {
  const { rows } = await pool.query<RequestRow>(
    `SELECT * FROM sponsorship_requests WHERE hash IS NOT NULL
     AND (checked_at IS NULL OR checked_at < now()-interval '15 seconds')
     AND (status IN ('submission_pending','submitted') OR (receipt IS NOT NULL AND fee_wei IS NULL))
     ORDER BY checked_at NULLS FIRST,created_at LIMIT 8`,
  );
  for (const row of rows) await refreshStatus(pool, row, chain, 15_000);
}
