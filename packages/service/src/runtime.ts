import { Pool } from 'pg';
import { atlanticFromEnvironment } from './atlantic.js';
import type { ChainAdapter } from './chain.js';
import { reconcileRequests } from './requests.js';
import { createService } from './service.js';

let handler: ReturnType<typeof createService> | undefined;

function beginReconciliation(pool: Pool, chain: ChainAdapter) {
  let current: Promise<void> | undefined;
  setInterval(() => {
    current ??= reconcileRequests(pool, chain).catch((error: unknown) => {
      console.error('[sponsoros] Reconciliation failed', error instanceof Error ? error.name : 'UnknownError');
    }).finally(() => { current = undefined; });
  }, 15_000).unref();
}

function initializeService() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 5_000 });
  pool.on('error', (error) => console.error('[sponsoros] Database connection failed', error.name));
  const chain = atlanticFromEnvironment();
  const configuredOrigin = process.env.SPONSOROS_ORIGIN || process.env.RENDER_EXTERNAL_URL;
  const service = createService({
    pool,
    origin: configuredOrigin ? new URL(configuredOrigin).origin : undefined,
    operatorPassword: process.env.SPONSOROS_OPERATOR_PASSWORD,
    chain,
  });
  let started = false;
  return async (request: Request) => {
    const response = await service(request);
    if (chain?.enabled && !started && response.ok && new URL(request.url).pathname !== '/api/v1/readiness') {
      beginReconciliation(pool, chain);
      started = true;
    }
    return response;
  };
}

export async function handleApi(request: Request): Promise<Response> {
  handler ??= initializeService();
  return handler(request);
}
