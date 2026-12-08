import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ServiceError } from './chain.js';
import type { Database } from './database.js';

const cookieName = 'sponsoros_session';
export const operatorOwner = 'operator';

export type Actor =
  | { role: 'operator' | 'demo'; id: string; ownerKey: string }
  | { role: 'api'; id: string; projectId: string };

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
    const match = /^Bearer (so_[A-Za-z0-9_-]{43})$/.exec(authorization);
    if (match) {
      const { rows: [row] } = await db.query<{ id: string; project_id: string }>(
        'SELECT id, project_id FROM api_keys WHERE digest=$1 AND revoked_at IS NULL', [digest(match[1])],
      );
      if (row) return { role: 'api', id: row.id, projectId: row.project_id };
    }
    throw new ServiceError(401, 'INVALID_CREDENTIALS', 'A valid project API key is required.');
  }
  const token = cookieToken(request);
  if (!token) return null;
  const { rows: [row] } = await db.query<{ id: string; role: 'operator' | 'demo' }>(
    'SELECT id, role FROM sessions WHERE digest=$1 AND expires_at > now()', [digest(token)],
  );
  return row ? { ...row, ownerKey: row.role === 'operator' ? operatorOwner : row.id } : null;
}

export function sessionCookie(token: string, maxAge: number, secure: boolean) {
  return `${cookieName}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export async function createSession(db: Database, role: 'operator' | 'demo', secure: boolean) {
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const maxAge = role === 'operator' ? 43_200 : 7_200;
  await db.query('INSERT INTO sessions(id, digest, role, expires_at) VALUES ($1,$2,$3,now()+$4*interval \'1 second\')', [id, digest(token), role, maxAge]);
  return { id, cookie: sessionCookie(token, maxAge, secure) };
}

export async function clearSession(db: Database, request: Request, secure: boolean) {
  const token = cookieToken(request);
  if (token) await db.query('DELETE FROM sessions WHERE digest=$1', [digest(token)]);
  return sessionCookie('', 0, secure);
}

export function newApiKey() {
  const secret = `so_${randomBytes(32).toString('base64url')}`;
  return { id: randomUUID(), secret, digest: digest(secret), prefix: secret.slice(0, 11) };
}

export async function rateLimit(db: Database, scope: string, limit: number, seconds: number) {
  const bucket = Math.floor(Date.now() / (seconds * 1000)) * seconds;
  const { rows: [{ hits }] } = await db.query<{ hits: number }>(
    `INSERT INTO rate_windows(scope,bucket,hits) VALUES ($1,$2,1)
     ON CONFLICT (scope,bucket) DO UPDATE SET hits=LEAST(rate_windows.hits+1,$3) RETURNING hits`, [scope, bucket, limit + 1],
  );
  if (hits > limit) throw new ServiceError(429, 'RATE_LIMITED', 'The request limit was reached. Try again after the rate window.', { retryAfter: seconds });
}
