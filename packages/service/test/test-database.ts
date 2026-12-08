import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';

export async function startTestDatabase() {
  if (process.platform === 'linux') process.env.MONGOMS_DISTRO ??= 'ubuntu-24.04';
  const server = await MongoMemoryServer.create({ binary: { version: '8.0.12' } });
  const client = new MongoClient(server.getUri());
  try {
    await client.connect();
  } catch (error) {
    await server.stop();
    throw error;
  }
  return {
    db: client.db('sponsoros_test'),
    async stop() {
      await client.close();
      await server.stop();
    },
  };
}
