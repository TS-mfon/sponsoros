import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { MongoServerError } from 'mongodb';
import type { Db } from 'mongodb';
import { ServiceError } from './chain.js';

export type Database = Db;

interface Lease {
  _id: string;
  token: string;
  expires_at: Date;
}

export async function withLock<T>(db: Database, key: string, run: () => Promise<T>): Promise<T> {
  const token = randomUUID();
  const leases = db.collection<Lease>('leases');
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const now = new Date();
    let acquired: Lease | null = null;
    try {
      acquired = await leases.findOneAndUpdate(
        { _id: key, expires_at: { $lte: now } },
        { $set: { token, expires_at: new Date(now.getTime() + 120_000) } },
        { upsert: true, returnDocument: 'after' },
      );
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    }
    if (acquired?.token === token) {
      try {
        return await run();
      } finally {
        // The token prevents a delayed invocation from releasing a subsequent owner's lease.
        await leases.deleteOne({ _id: key, token }).catch(() => {
          console.error('[sponsoros] Database lease will recover on expiry');
        });
      }
    }
    await wait(80 + Math.floor(Math.random() * 70));
  }
  throw new ServiceError(503, 'WORK_IN_PROGRESS', 'Another operation is in progress. Retry with the original request ID.');
}

export async function initializeDatabase(db: Database) {
  await Promise.all([
    db.collection('accounts').createIndex({ email: 1 }, { unique: true }),
    db.collection('projects').createIndexes([
      { key: { id: 1 }, unique: true }, { key: { owner_key: 1, created_at: -1, id: 1 } },
    ]),
    db.collection('policies').createIndex({ project_id: 1, version: -1 }, { unique: true }),
    db.collection('sessions').createIndexes([
      { key: { id: 1 }, unique: true }, { key: { digest: 1 }, unique: true }, { key: { expires_at: 1 }, expireAfterSeconds: 0 },
    ]),
    db.collection('api_keys').createIndexes([
      { key: { id: 1 }, unique: true }, { key: { digest: 1 }, unique: true }, { key: { project_id: 1, created_at: -1 } },
    ]),
    db.collection('sponsorship_requests').createIndexes([
      { key: { id: 1 }, unique: true },
      { key: { project_id: 1, idempotency_key: 1 }, unique: true },
      { key: { hash: 1 }, unique: true, partialFilterExpression: { hash: { $type: 'string' } } },
      { key: { project_id: 1, created_at: -1, id: -1 } },
      { key: { status: 1, checked_at: 1 } },
      { key: { chain_project_id: 1, created_at: -1 } },
      { key: { 'intent.sender': 1, created_at: -1 } },
      { key: { 'intent.to': 1, created_at: -1 } },
      { key: { expires_at: 1 }, expireAfterSeconds: 0 },
    ]),
    db.collection('audit_events').createIndex({ project_id: 1, created_at: -1 }),
    db.collection('rate_windows').createIndexes([
      { key: { scope: 1, bucket: 1 }, unique: true },
      { key: { expires_at: 1 }, expireAfterSeconds: 0 },
    ]),
    db.collection('leases').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export function audit(db: Database, actor: string, action: string, projectId: string | null, info: Record<string, unknown> = {}) {
  return db.collection('audit_events').insertOne({ actor, action, project_id: projectId, info, created_at: new Date() });
}
