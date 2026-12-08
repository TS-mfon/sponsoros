import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { getAccount } from './accounts.js';
import { ServiceError } from './chain.js';
import type { Database } from './database.js';

const cookieName = 'sponsoros_session';
export type Actor =
  | { role: 'operator'; id: string; email: string }
  | { role: 'api'; id: string; projectId: string };

interface SessionRecord {
  id: string;
  digest: string;
  account_id: string;
  expires_at: Date;
}

interface CredentialRecord {
  id: string;
  project_id: string;
  digest: string;
  revoked_at: Date | null;
}

interface RateWindow {
  scope: string;
  bucket: number;
  hits: number;
  expires_at: Date;
}

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function matchesPassword(candidate: string, expected: string) {
  return timingSafeEqual(Buffer.from(digest(candidate), 'hex'), Buffer.from(digest(expected), 'hex'));
}

function cookieToken(request: Request) {
  const cookies = request.headers.get('cookie')?.split(';') ?? [];
  const value = cookies.find((cookie) => cookie.trimStart().startsWith(`${cookieName}=`))?.trimStart().slice(cookieName.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export async function readActor(db: Database, request: Request): Promise<Actor | null> {
  const authorization = request.headers.get('authorization');
  if (authorization !== null) {
    const token = /^Bearer (so_[A-Za-z0-9_-]{43})$/.exec(authorization)?.[1];
    if (token) {
      const row = await db.collection<CredentialRecord>('api_keys').findOne(
        { digest: digest(token), revoked_at: null },
        { projection: { _id: 0, id: 1, project_id: 1 } },
      );
      if (row) return { role: 'api', id: row.id, projectId: row.project_id };
    }
    throw new ServiceError(401, 'INVALID_CREDENTIALS', 'A valid project API key is required.');
  }
  const token = cookieToken(request);
  if (!token) return null;
  const row = await db.collection<SessionRecord>('sessions').findOne(
    { digest: digest(token), expires_at: { $gt: new Date() }, account_id: { $type: 'string' } },
    { projection: { _id: 0, account_id: 1 } },
  );
  const account = row && await getAccount(db, row.account_id);
  return account ? { role: 'operator', ...account } : null;
}

export function sessionCookie(token: string, maxAge: number, secure: boolean) {
  return `${cookieName}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export async function createSession(db: Database, accountId: string, secure: boolean) {
  const token = randomBytes(32).toString('base64url');
  const maxAge = 43_200;
  await db.collection<SessionRecord>('sessions').insertOne({
    id: randomUUID(), digest: digest(token), account_id: accountId, expires_at: new Date(Date.now() + maxAge * 1000),
  });
  return sessionCookie(token, maxAge, secure);
}

export async function clearSession(db: Database, request: Request, secure: boolean) {
  const token = cookieToken(request);
  if (token) await db.collection<SessionRecord>('sessions').deleteOne({ digest: digest(token) });
  return sessionCookie('', 0, secure);
}

export function newApiKey() {
  const secret = `so_${randomBytes(32).toString('base64url')}`;
  return { id: randomUUID(), secret, digest: digest(secret), prefix: secret.slice(0, 11) };
}

export function authClientBucket(request: Request, trustVercelIp: boolean) {
  const ip = trustVercelIp ? request.headers.get('x-vercel-forwarded-for') : null;
  return ip && isIP(ip) ? digest(ip) : 'unidentified';
}

export async function rateLimit(db: Database, scope: string, limit: number, seconds: number) {
  const bucket = Math.floor(Date.now() / (seconds * 1000)) * seconds;
  const window = await db.collection<RateWindow>('rate_windows').findOneAndUpdate(
    { scope, bucket },
    [{ $set: { hits: { $min: [limit + 1, { $add: [{ $ifNull: ['$hits', 0] }, 1] }] }, expires_at: new Date((bucket + seconds) * 1000) } }],
    { upsert: true, returnDocument: 'after' },
  );
  if (!window) throw new ServiceError(503, 'DATABASE_UNAVAILABLE', 'The request counter is unavailable.');
  if (window.hits > limit) throw new ServiceError(429, 'RATE_LIMITED', 'The request limit was reached. Try again after the rate window.', { retryAfter: seconds });
}
