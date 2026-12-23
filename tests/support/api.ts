import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PrismaPg } from '@prisma/adapter-pg';
import { createApp } from '../../apps/api/app.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

export async function withServer(config?: Parameters<typeof createApp>[1]) {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) throw new Error('Set TEST_DATABASE_URL to a migrated test PostgreSQL database.');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const server = createApp(db, config).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');

  return {
    db, baseUrl: `http://127.0.0.1:${address.port}/api`,
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      } finally {
        await db.$disconnect();
      }
    },
  };
}

export function post(baseUrl: string, path: string, data: object, headers?: Record<string, string>) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
}

export async function expectError(response: Response, status: number, code: string) {
  const body = (await response.json()) as { error: { code: string; message?: string } };
  assert.equal(response.status, status, body.error?.message);
  assert.equal(body.error.code, code);
}
