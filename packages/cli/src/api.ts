import { readFile } from 'node:fs/promises';

interface RecoveryDetails {
  requestId?: string;
  idempotencyKey?: string;
}

export function recoveryDetails(value: unknown): RecoveryDetails | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { requestId, idempotencyKey } = value as Record<string, unknown>;
  const validId = typeof requestId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId);
  const validKey = typeof idempotencyKey === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey) &&
    !/^so_[A-Za-z0-9_-]{43}$/.test(idempotencyKey);
  if (!validId && !validKey) return undefined;
  return { ...(validId && { requestId }), ...(validKey && { idempotencyKey }) };
}

export class CliError extends Error {
  constructor(message: string, readonly code = 'CLI_ERROR', readonly status?: number, readonly details?: RecoveryDetails) {
    super(message);
    this.name = 'CliError';
  }
}

export function record(value: unknown, label = 'response'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CliError('Expected a JSON object for ' + label + '.', 'INVALID_RESPONSE');
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value) throw new CliError('Provide ' + label + '.', 'MISSING_VALUE');
  return value;
}

export function address(value: unknown, label: string): `0x${string}` {
  const result = text(value, label);
  if (!/^0x[a-fA-F0-9]{40}$/.test(result) || /^0x0{40}$/.test(result)) {
    throw new CliError(label + ' must be a nonzero EVM address.', 'INVALID_INPUT');
  }
  return result as `0x${string}`;
}

export async function readObject(path: string, label: string) {
  try {
    return record(JSON.parse(await readFile(path, 'utf8')), label);
  } catch {
    throw new CliError('Could not read a JSON object from the ' + label + ' file.', 'INVALID_INPUT');
  }
}

export function projectPath(id: string) {
  return '/projects/' + encodeURIComponent(id);
}

export function query(path: string, values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) params.set(name, value);
  }
  return params.size ? path + '?' + params.toString() : path;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: 'operator' | 'project';
  apiKey?: string;
  idempotencyKey?: string;
}

interface AccountCredentials {
  email: string;
  password: string;
}

export function accountCredentials(env: NodeJS.ProcessEnv): AccountCredentials {
  return {
    email: text(env.SPONSOROS_EMAIL, 'SPONSOROS_EMAIL'),
    password: text(env.SPONSOROS_PASSWORD, 'SPONSOROS_PASSWORD'),
  };
}

export class CliApi {
  readonly baseUrl: string;
  private sessionCookie?: string;

  constructor(baseUrl: string, private readonly fetcher: typeof fetch = fetch) {
    try {
      const url = new URL(baseUrl);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
          url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error();
      this.baseUrl = url.origin;
    } catch {
      throw new CliError('Use an HTTPS SponsorOS origin or HTTP on loopback.', 'INVALID_URL');
    }
  }

  async request(path: string, options: RequestOptions = {}) {
    const { body } = await this.fetchJson(path, options);
    return body;
  }

  signIn(credentials: AccountCredentials) {
    return this.startSession('/sessions', credentials);
  }

  createAccount(credentials: AccountCredentials) {
    return this.startSession('/accounts', credentials);
  }

  private async startSession(path: '/accounts' | '/sessions', credentials: AccountCredentials) {
    const { body, response } = await this.fetchJson(path, { method: 'POST', body: credentials });
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
    const session = record(body);
    const account = record(session.account, 'account identity');
    const { id, email } = account;
    if (session.role !== 'operator' || typeof id !== 'string' || !id || typeof email !== 'string' || !email ||
        !cookie || !/^sponsoros_session=[A-Za-z0-9_-]{43}$/.test(cookie)) {
      throw new CliError('SponsorOS did not return a valid account session.', 'INVALID_RESPONSE');
    }
    this.sessionCookie = cookie;
    return { role: session.role, account: { id, email } };
  }

  async signOut() {
    if (!this.sessionCookie) return;
    try {
      await this.request('/sessions', { method: 'DELETE', auth: 'operator' });
    } finally {
      this.sessionCookie = undefined;
    }
  }

  private async fetchJson(path: string, options: RequestOptions) {
    const headers = new Headers({ Accept: 'application/json', Origin: this.baseUrl });
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    if (options.auth === 'operator') headers.set('Cookie', text(this.sessionCookie, 'an operator session'));
    if (options.auth === 'project') headers.set('Authorization', 'Bearer ' + text(options.apiKey, 'SPONSOROS_API_KEY'));
    if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);

    let response: Response;
    try {
      response = await this.fetcher(this.baseUrl + '/api/v1' + path, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(60_000),
        redirect: 'error',
        cache: 'no-store',
      });
    } catch {
      throw new CliError('The SponsorOS API did not respond within the request limit.', 'NETWORK_ERROR', undefined,
        recoveryDetails({ idempotencyKey: options.idempotencyKey }));
    }

    const responseBody: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = typeof responseBody === 'object' && responseBody !== null
        ? (responseBody as { error?: { code?: unknown; message?: unknown; details?: { requestId?: unknown } } }).error
        : undefined;
      throw new CliError(
        typeof error?.message === 'string' ? error.message : 'The API returned HTTP ' + response.status + '.',
        typeof error?.code === 'string' ? error.code : 'HTTP_ERROR',
        response.status,
        recoveryDetails({ requestId: error?.details?.requestId, idempotencyKey: options.idempotencyKey }),
      );
    }
    if (response.status !== 204 && responseBody === undefined) {
      throw new CliError('The SponsorOS API did not return JSON.', 'INVALID_RESPONSE');
    }
    return { body: responseBody, response };
  }
}
