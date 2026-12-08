import type { Pool } from 'pg';
import { z } from 'zod';
import type { Actor } from './auth.js';
import { type ChainAdapter, ServiceError } from './chain.js';
import { addressSchema } from './policy.js';
import { refreshStatus, type RequestRow, requestView } from './requests.js';

const statuses = [
  'preparing', 'prepared', 'submission_pending', 'submitted', 'confirmed', 'reverted', 'rejected', 'failed',
] as const;
const date = z.string().max(40).refine((value) => /^\d{4}-\d{2}-\d{2}(?:T[0-9:.Z+-]+)?$/.test(value) && Number.isFinite(Date.parse(value)), 'Expected an ISO date');
const activitySchema = z.object({
  project: z.uuid().optional(),
  wallet: addressSchema.optional(),
  contract: addressSchema.optional(),
  status: z.enum(statuses).optional(),
  from: date.optional(),
  to: date.optional(),
  cursor: z.string().max(220).regex(/^[A-Za-z0-9_-]+$/).optional(),
});

const cursorSchema = z.object({
  date: z.string().max(50).refine((value) => /^[0-9\s.:+-]+$/.test(value) && Number.isFinite(Date.parse(value))),
  id: z.uuid(),
});

export function activityInput(url: URL) {
  const query = Object.fromEntries([...url.searchParams.entries()].filter(([, value]) => value !== ''));
  const parsed = activitySchema.parse(query);
  if (!parsed.cursor) return { ...parsed, after: null };
  try {
    const after = cursorSchema.parse(JSON.parse(Buffer.from(parsed.cursor, 'base64url').toString('utf8')));
    return { ...parsed, after };
  } catch {
    throw new ServiceError(400, 'INVALID_CURSOR', 'The activity cursor is invalid.');
  }
}

type Filters = ReturnType<typeof activityInput>;

const sponsorSpend = `COALESCE(SUM(CASE WHEN lower(r.fee_payer)=lower(r.native_transaction->>'payer') THEN r.fee_wei ELSE 0 END),0)::text`;

export async function activity(pool: Pool, actor: Exclude<Actor, { role: 'api' }>, filter: Filters, chain?: ChainAdapter) {
  const values: unknown[] = [actor.ownerKey];
  const condition = ['p.owner_key=$1'];
  const add = (column: string, operator: string, value: unknown) => {
    if (value === undefined) return;
    values.push(value);
    condition.push(`${column}${operator}$${values.length}`);
  };
  const projectId = actor.role === 'operator' ? 'r.chain_project_id' : 'r.project_id';
  add(projectId, '=', filter.project);
  add("r.intent->>'sender'", '=', filter.wallet);
  add("r.intent->>'to'", '=', filter.contract);
  add('r.created_at', '>=', filter.from);
  const end = filter.to?.length === 10 ? new Date(Date.parse(filter.to) + 86_400_000).toISOString() : filter.to;
  add('r.created_at', filter.to?.length === 10 ? '<' : '<=', end);
  const base = `FROM sponsorship_requests r JOIN projects p ON p.id=${projectId} WHERE`;
  if (chain?.enabled && (!filter.status || ['submitted', 'confirmed', 'reverted', 'rejected'].includes(filter.status))) {
    const pending = await pool.query<RequestRow>(
      `SELECT r.* ${base} ${condition.join(' AND ')} AND r.hash IS NOT NULL AND (r.checked_at IS NULL OR r.checked_at < now()-interval '15 seconds')
       AND (r.status IN ('submission_pending','submitted') OR (r.receipt IS NOT NULL AND r.fee_wei IS NULL))
       ORDER BY r.checked_at NULLS FIRST LIMIT 8`, values,
    );
    for (const row of pending.rows) await refreshStatus(pool, row, chain);
  }
  add('r.status', '=', filter.status);
  const baseWhere = `${base} ${condition.join(' AND ')}`;
  const totals = pool.query(
    `SELECT count(*)::int AS requests,
       count(*) FILTER (WHERE r.status='confirmed')::int AS successful,
       count(*) FILTER (WHERE r.status IN ('failed','reverted'))::int AS failed,
       count(*) FILTER (WHERE r.status='rejected')::int AS rejected,
       ${sponsorSpend} AS "settledSpendWei",
       count(*) FILTER (WHERE r.receipt IS NOT NULL AND r.fee_wei IS NULL)::int AS "unresolvedSpend",
       round(avg(extract(epoch FROM (r.confirmed_at-r.submitted_at)) * 1000) FILTER (WHERE r.confirmed_at>=r.submitted_at))::int AS "avgConfirmationMs"
     ${baseWhere}`, [...values],
  );
  const groups = pool.query(
    `SELECT p.id AS "projectId",p.name,count(*)::int AS requests,${sponsorSpend} AS "settledSpendWei"
     ${baseWhere} GROUP BY p.id,p.name ORDER BY count(*) DESC,p.id LIMIT 100`, [...values],
  );
  const wallets = pool.query(
    `SELECT r.intent->>'sender' AS wallet,count(*)::int AS requests,${sponsorSpend} AS "settledSpendWei"
     ${baseWhere} GROUP BY wallet ORDER BY count(*) DESC,wallet LIMIT 100`, [...values],
  );
  if (filter.after) {
    values.push(filter.after.date, filter.after.id);
    condition.push(`(r.created_at,r.id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`);
  }
  const rows = pool.query<RequestRow & { cursor_at: string }>(
    `SELECT r.*,r.created_at::text AS cursor_at ${base} ${condition.join(' AND ')} ORDER BY r.created_at DESC,r.id DESC LIMIT 31`, values,
  );
  const [stats, byProject, byWallet, page] = await Promise.all([totals, groups, wallets, rows]);
  const entries = page.rows.slice(0, 30);
  const last = entries.at(-1);
  const cursor = page.rows.length > entries.length && last
    ? Buffer.from(JSON.stringify({ date: last.cursor_at, id: last.id })).toString('base64url')
    : null;
  return {
    requests: entries.map((row) => requestView(row, actor.role === 'operator' ? row.chain_project_id : row.project_id)),
    totals: stats.rows[0], byProject: byProject.rows, byWallet: byWallet.rows, cursor,
  };
}
