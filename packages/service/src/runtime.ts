import { MongoClient } from 'mongodb';
import { atlanticFromEnvironment } from './atlantic.js';
import { createService } from './service.js';
import { json } from './http.js';

let handler: ReturnType<typeof createService> | undefined;

function initializeService() {
  const chain = atlanticFromEnvironment();
  const uri = process.env.MONGODB_URI;
  const configuredOrigin = process.env.SPONSOROS_ORIGIN;
  if (!uri) {
    return async (request: Request): Promise<Response> => new URL(request.url).pathname === '/api/v1/readiness'
      ? json({
        network: 'pharos-atlantic', chainId: 688689, policyPublication: false, live: false, operatorAvailable: false,
        blockers: ['Configure the managed MongoDB connection.', ...chain.blockers ?? []],
      })
      : json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The managed MongoDB connection is unavailable.' } }, 503);
  }
  const client = new MongoClient(uri, {
    appName: 'SponsorOS', maxPoolSize: 5, maxIdleTimeMS: 15_000,
    serverSelectionTimeoutMS: 6_000, connectTimeoutMS: 5_000,
  });
  return createService({
    db: client.db(process.env.MONGODB_DB || 'sponsoros'),
    origin: configuredOrigin ? new URL(configuredOrigin).origin : undefined,
    trustVercelIp: process.env.VERCEL === '1',
    chain,
    reconcileSecret: process.env.CRON_SECRET,
  });
}

export async function handleApi(request: Request): Promise<Response> {
  handler ??= initializeService();
  return handler(request);
}
