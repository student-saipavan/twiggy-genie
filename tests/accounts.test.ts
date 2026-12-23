import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { createApp } from '../apps/api/app.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { AccountView } from '../src/profile-options.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error('Set TEST_DATABASE_URL to a migrated test PostgreSQL database.');

type AccountResponse = { user: AccountView };
type ErrorBody = { error: { code: string } };

async function withServer() {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  return {
    db, baseUrl,
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      } finally {
        await db.$disconnect();
      }
    },
  };
}

function post(baseUrl: string, path: string, data: object, headers?: Record<string, string>) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
}

function getCookie(response: Response) {
  const cookie = response.headers.get('set-cookie');
  assert(cookie);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  return cookie.split(';')[0];
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal(((await response.json()) as ErrorBody).error.code, code);
}

test('browser accounts can sign up, edit only their own profile, sign out, and sign back in', async (t) => {
  const { db, baseUrl, close } = await withServer();
  const runId = randomUUID();
  const emails = [`owner-${runId}@example.test`, `other-${runId}@example.test`];
  t.after(async () => {
    try { await db.user.deleteMany({ where: { email: { in: emails } } }); }
    finally { await close(); }
  });

  const browserProfile = { address: '123 Test Street', city: 'Pune', diet: 'veg', allergens: ['peanuts'], budget: 500 };
  const password = 'account-tests-password-2026';
  const signup = await post(baseUrl, '/auth/signup', { email: emails[0].toUpperCase(), password, profile: browserProfile });
  assert.equal(signup.status, 201);
  assert.equal(signup.headers.get('cache-control'), 'no-store');
  const firstCookie = getCookie(signup);
  const { user: first } = await signup.json() as AccountResponse;
  assert.equal(first.email, emails[0]);
  assert.deepEqual(first.profile.allergens, ['peanut']);
  assert.deepEqual(Object.keys(first).sort(), ['email', 'id', 'profile']);

  const persisted = await db.user.findUniqueOrThrow({ where: { id: first.id }, include: { sessions: true } });
  assert.ok(persisted.passwordHash?.startsWith('scrypt-v1:'));
  assert.notEqual(persisted.passwordHash, password);
  assert.equal(persisted.sessions.length, 1);
  assert.doesNotMatch(firstCookie, new RegExp(persisted.sessions[0].tokenHash));
  await expectError(await post(baseUrl, '/auth/signup', { email: emails[0], password, profile: browserProfile }), 409, 'EMAIL_IN_USE');
  await expectError(await fetch(`${baseUrl}/profile`), 401, 'AUTH_REQUIRED');

  const otherSignup = await post(baseUrl, '/auth/signup', { email: emails[1], password, profile: browserProfile });
  assert.equal(otherSignup.status, 201);
  const otherCookie = getCookie(otherSignup);
  const { user: other } = await otherSignup.json() as AccountResponse;

  const edit = (data: object, origin = 'http://localhost:3000') => fetch(`${baseUrl}/profile`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: firstCookie, Origin: origin }, body: JSON.stringify(data),
  });
  await expectError(await edit({ budget: 900 }, 'https://elsewhere.example'), 403, 'ORIGIN_NOT_ALLOWED');
  await expectError(await edit({ userId: other.id, budget: 900 }), 400, 'INVALID_INPUT');
  const saved = await edit({ diet: 'jain', budget: 350, city: 'Bangalore', address: '321 Test Road', allergens: ['Tree nuts', 'egg', 'sesame'] });
  assert.equal(saved.status, 200);
  const { user: ownerAfterEdit } = await saved.json() as AccountResponse;
  assert.equal(ownerAfterEdit.id, first.id);
  assert.deepEqual(ownerAfterEdit.profile, { city: 'Bengaluru', diet: 'jain', address: '321 Test Road', budget: 350, allergens: ['egg', 'sesame', 'tree_nut'] });
  const otherRead = await fetch(`${baseUrl}/profile`, { headers: { Cookie: otherCookie } });
  assert.equal(otherRead.status, 200);
  assert.equal(((await otherRead.json()) as AccountResponse).user.profile.budget, 500);

  const logout = await post(baseUrl, '/auth/logout', {}, { Cookie: firstCookie, Origin: 'http://localhost:3000' });
  assert.equal(logout.status, 204);
  await expectError(await fetch(`${baseUrl}/profile`, { headers: { Cookie: firstCookie } }), 401, 'AUTH_REQUIRED');
  await expectError(await post(baseUrl, '/auth/login', { email: emails[0], password: 'wrong-password' }), 401, 'INVALID_CREDENTIALS');
  await expectError(await post(baseUrl, '/auth/login', { email: `missing-${runId}@example.test`, password }), 401, 'INVALID_CREDENTIALS');

  const login = await post(baseUrl, '/auth/login', { email: emails[0], password });
  assert.equal(login.status, 200);
  assert.notEqual(getCookie(login), firstCookie);
  assert.deepEqual(((await login.json()) as AccountResponse).user.profile, ownerAfterEdit.profile);
});

test('eval endpoint mints independent, expiring bearer identities for all four diets', async (t) => {
  const { db, baseUrl, close } = await withServer();
  const ids = new Set<string>();
  const tokens = new Set<string>();
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: [...ids] } } }); }
    finally { await close(); }
  });

  const request = { diet: 'veg', allergens: ['peanuts', 'peanut'], city: 'Hyderabad', budget: 500 };
  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg', 'veg']) {
    const result = await post(baseUrl, '/eval/token', { ...request, diet });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const body = await result.json() as { token: string };
    assert.deepEqual(Object.keys(body), ['token']);
    assert.match(body.token, /^[A-Za-z0-9_-]{43}$/);
    const read = await fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${body.token}` } });
    assert.equal(read.status, 200);
    const { user } = (await read.json()) as AccountResponse;
    ids.add(user.id);
    tokens.add(body.token);
    assert.equal(user.email, null);
    assert.deepEqual(user.profile, { ...request, diet, address: null, allergens: ['peanut'] });
  }
  assert.equal(tokens.size, 5);
  assert.equal(ids.size, 5);
  await expectError(await post(baseUrl, '/eval/token', { ...request, diet: 'vegan' }), 400, 'INVALID_INPUT');
  await expectError(await post(baseUrl, '/eval/token', { ...request, city: 'Kolkata' }), 400, 'INVALID_INPUT');
  await expectError(await post(baseUrl, '/eval/token', { ...request, budget: '500' }), 400, 'INVALID_INPUT');
  await expectError(await post(baseUrl, '/eval/token', { ...request, allergens: ['x'.repeat(8_300)] }), 413, 'REQUEST_TOO_LARGE');

  const [userId] = ids;
  const [token] = tokens;
  await expectError(await fetch(`${baseUrl}/profile`, { headers: { Cookie: `twiggy_session=${token}` } }), 401, 'AUTH_REQUIRED');
  await db.authSession.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
  await expectError(await fetch(`${baseUrl}/profile`, { headers: { Authorization: `Bearer ${token}` } }), 401, 'AUTH_REQUIRED');
});

test('public eval issuance is rate limited even for invalid requests', async (t) => {
  const { baseUrl, close } = await withServer();
  t.after(close);

  for (let attempt = 0; attempt < 120; attempt++) {
    const response = await post(baseUrl, '/eval/token', {});
    await expectError(response, 400, 'INVALID_INPUT');
  }

  const limited = await post(baseUrl, '/eval/token', { diet: 'veg', allergens: [], city: 'Pune', budget: 500 });
  assert(limited.headers.has('retry-after'));
  await expectError(limited, 429, 'RATE_LIMITED');
});
