import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';

async function temporaryPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a PostgreSQL TCP port.');
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

export async function startTestDatabase() {
  const databaseDir = await mkdtemp(join(tmpdir(), 'sponsoros-db-'));
  const port = await temporaryPort();
  const user = 'sponsoros_test';
  const password = randomBytes(24).toString('hex');
  const server = new EmbeddedPostgres({
    databaseDir, port, user, password, persistent: false, autoRehydrateSymlinks: true, onLog: () => {},
  });
  try {
    await server.initialise();
    await server.start();
  } catch (error) {
    await rm(databaseDir, { recursive: true, force: true });
    throw error;
  }
  const pool = new Pool({ host: '127.0.0.1', port, user, password, database: 'postgres' });
  const connections = new Set<Promise<void>>();
  pool.on('connect', (client) => {
    const closed = new Promise<void>((resolve) => client.once('end', resolve));
    connections.add(closed);
    void closed.then(() => connections.delete(closed));
  });
  return {
    pool,
    async stop() {
      await pool.end();
      await Promise.all(connections);
      await server.stop();
    },
  };
}
