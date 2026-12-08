import type { Filter } from 'mongodb';
import { z } from 'zod';
import type { Actor } from './auth.js';
import { type ChainAdapter, ServiceError } from './chain.js';
import type { Database } from './database.js';
import { addressSchema } from './policy.js';
import type { ProjectRow } from './projects.js';
import { pendingRequestsFilter, refreshStatus, type RequestRow, requestView } from './requests.js';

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
  date: z.string().max(50).refine((value) => /^[0-9TtZz .:+-]+$/.test(value) && Number.isFinite(Date.parse(value))),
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

type Spend = { requests: number; fee: bigint };
type FeeRecord = Pick<RequestRow, 'status' | 'fee_payer' | 'fee_wei' | 'submitted_at' | 'confirmed_at' | 'project_id'> & {
  hasReceipt: boolean;
  intent: Pick<RequestRow['intent'], 'sender'>;
  native_transaction: Pick<NonNullable<RequestRow['native_transaction']>, 'payer'> | null;
};

function accumulate(groups: Map<string, Spend>, key: string, fee: bigint) {
  const previous = groups.get(key) ?? { requests: 0, fee: 0n };
  groups.set(key, { requests: previous.requests + 1, fee: previous.fee + fee });
}

function ranked(groups: Map<string, Spend>) {
  return [...groups]
    .sort(([leftId, left], [rightId, right]) => right.requests - left.requests || (leftId < rightId ? -1 : leftId > rightId ? 1 : 0))
    .slice(0, 100)
    .map(([id, spend]) => ({ id, requests: spend.requests, settledSpendWei: spend.fee.toString() }));
}

async function summarize(rows: AsyncIterable<FeeRecord>, projects: Map<string, string>) {
  const groupProjects = new Map<string, Spend>();
  const groupWallets = new Map<string, Spend>();
  let requests = 0;
  let successful = 0;
  let failed = 0;
  let rejected = 0;
  let unresolvedSpend = 0;
  let settledSpend = 0n;
  let confirmationMs = 0;
  let confirmationCount = 0;
  for await (const row of rows) {
    requests++;
    if (row.status === 'confirmed') successful++;
    if (row.status === 'failed' || row.status === 'reverted') failed++;
    if (row.status === 'rejected') rejected++;
    if (row.hasReceipt && row.fee_wei === null) unresolvedSpend++;
    if (row.submitted_at && row.confirmed_at && row.confirmed_at >= row.submitted_at) {
      confirmationMs += row.confirmed_at.getTime() - row.submitted_at.getTime();
      confirmationCount++;
    }
    const fee = row.fee_wei && row.fee_payer &&
      row.fee_payer.toLowerCase() === row.native_transaction?.payer?.toLowerCase() ? BigInt(row.fee_wei) : 0n;
    settledSpend += fee;
    accumulate(groupProjects, row.project_id, fee);
    accumulate(groupWallets, row.intent.sender, fee);
  }
  return {
    totals: { requests, successful, failed, rejected, settledSpendWei: settledSpend.toString(), unresolvedSpend,
      avgConfirmationMs: confirmationCount ? Math.round(confirmationMs / confirmationCount) : null },
    byProject: ranked(groupProjects).map(({ id, ...spend }) => ({ projectId: id, name: projects.get(id) ?? id, ...spend })),
    byWallet: ranked(groupWallets).map(({ id, ...spend }) => ({ wallet: id, ...spend })),
  };
}

export async function activity(db: Database, actor: Exclude<Actor, { role: 'api' }>, filter: Filters, chain?: ChainAdapter) {
  const projects = await db.collection<Pick<ProjectRow, 'id' | 'owner_key' | 'name' | 'live_sponsorship'>>('projects').find(
    { owner_key: actor.id, ...filter.project && { id: filter.project } },
    { projection: { id: 1, name: 1, live_sponsorship: 1, _id: 0 } },
  ).toArray();
  const projectNames = new Map(projects.map(({ id, name }) => [id, name]));
  const criteria: Filter<RequestRow> = { project_id: { $in: [...projectNames.keys()] } };
  if (filter.wallet) criteria['intent.sender'] = filter.wallet;
  if (filter.contract) criteria['intent.to'] = filter.contract;
  if (filter.from || filter.to) {
    const dates: { $gte?: Date; $lt?: Date; $lte?: Date } = {};
    if (filter.from) dates.$gte = new Date(filter.from);
    if (filter.to?.length === 10) dates.$lt = new Date(Date.parse(filter.to) + 86_400_000);
    else if (filter.to) dates.$lte = new Date(filter.to);
    criteria.created_at = dates;
  }
  const requests = db.collection<RequestRow>('sponsorship_requests');
  if (chain?.enabled && (!filter.status || ['submitted', 'confirmed', 'reverted', 'rejected'].includes(filter.status))) {
    const liveProjects = projects.filter((project) => project.live_sponsorship === true).map(({ id }) => id);
    const pending = await requests.find({
      $and: [{ ...criteria, project_id: { $in: liveProjects } }, pendingRequestsFilter()],
    }).sort({ checked_at: 1 }).limit(8).toArray();
    for (const row of pending) await refreshStatus(db, row, chain);
  }

  const overview = filter.status ? { ...criteria, status: filter.status } : criteria;
  const after = filter.after ? new Date(filter.after.date) : null;
  const pageFilter = after && filter.after ? { ...overview, $or: [
    { created_at: { $lt: after } }, { created_at: after, id: { $lt: filter.after.id } },
  ] } : overview;
  const [summary, page] = await Promise.all([
    summarize(requests.aggregate<FeeRecord>([{ $match: overview }, { $project: {
      status: 1, 'intent.sender': 1, 'native_transaction.payer': 1, fee_payer: 1, fee_wei: 1,
      hasReceipt: { $ne: [{ $ifNull: ['$receipt', null] }, null] },
      submitted_at: 1, confirmed_at: 1, project_id: 1, _id: 0,
    } }]), projectNames),
    requests.find(pageFilter).sort({ created_at: -1, id: -1 }).limit(31).toArray(),
  ]);
  const entries = page.slice(0, 30);
  const last = entries.at(-1);
  const cursor = page.length > entries.length && last
    ? Buffer.from(JSON.stringify({ date: last.created_at.toISOString(), id: last.id })).toString('base64url')
    : null;
  return { requests: entries.map((row) => requestView(row)), ...summary, cursor };
}
