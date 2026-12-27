import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { hashPassword } from '../apps/api/accounts/passwords.js';
import type { AdminActivity, AdminCustomers, AdminMcpAccounts, AdminMcpActivity, AdminOrderDetails, AdminOrders, AdminRestaurants } from '../src/admin.js';
import { expectError, post, withServer } from './support/api.js';

async function fixture(t: TestContext, clock?: () => Date) {
  const { db, baseUrl, close } = await withServer({ secureCookies: true, orderClock: clock });
  const suffix = randomUUID();
  const adminEmail = `admin-${suffix}@example.test`;
  const customerEmail = `customer-${suffix}@example.test`;
  const password = 'local-admin-test-password';
  t.after(async () => {
    try {
      await db.user.deleteMany({ where: { email: customerEmail } });
      await db.admin.deleteMany({ where: { email: adminEmail } });
    } finally {
      await close();
    }
  });
  await db.admin.create({ data: { email: adminEmail, passwordHash: await hashPassword(password) } });

  async function signInAdmin() {
    const signedIn = await post(baseUrl, '/admin/auth/login', { email: adminEmail, password });
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.get('set-cookie');
    assert(cookie);
    assert.match(cookie, /^twiggy_admin_session=/);
    for (const flag of [/\bHttpOnly\b/i, /\bSecure\b/i, /\bSameSite=Strict\b/i, /\bPath=\/api\/admin(?:;|$)/i]) assert.match(cookie, flag);
    assert.deepEqual(await signedIn.json(), { admin: { email: adminEmail } });
    return { Cookie: cookie.split(';', 1)[0] };
  }

  async function signUpCustomer() {
    const signedUp = await post(baseUrl, '/auth/signup', {
      email: customerEmail, password,
      profile: { address: '42 Test Street', city: 'Hyderabad', diet: 'veg', allergens: ['peanut'], budget: 500 },
    });
    assert.equal(signedUp.status, 201);
    const cookie = signedUp.headers.get('set-cookie');
    assert(cookie);
    return { Cookie: cookie.split(';', 1)[0] };
  }

  function availability(isOpen: boolean, headers: Record<string, string>) {
    return fetch(`${baseUrl}/admin/restaurants/R004`, {
      method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ isOpen }),
    });
  }
  return { db, baseUrl, adminEmail, customerEmail, password, signInAdmin, signUpCustomer, availability };
}

test('admin login, session, and logout are separate from customer access', async (t) => {
  const { db, baseUrl, adminEmail, customerEmail, password, signInAdmin, signUpCustomer, availability } = await fixture(t);
  const customer = await signUpCustomer();
  await expectError(await fetch(`${baseUrl}/admin/orders`), 401, 'ADMIN_AUTH_REQUIRED');
  await expectError(await availability(false, customer), 401, 'ADMIN_AUTH_REQUIRED');
  await expectError(await post(baseUrl, '/admin/auth/login', { email: customerEmail, password }), 401, 'INVALID_CREDENTIALS');
  await expectError(await post(baseUrl, '/auth/login', { email: adminEmail, password }), 401, 'INVALID_CREDENTIALS');

  const admin = await signInAdmin();
  const session = await fetch(`${baseUrl}/admin/session`, { headers: admin });
  assert.deepEqual(await session.json(), { admin: { email: adminEmail } });
  await expectError(await fetch(`${baseUrl}/profile`, { headers: admin }), 401, 'AUTH_REQUIRED');
  await expectError(await availability(false, { ...admin, Origin: 'https://untrusted.example.test' }), 403, 'ORIGIN_NOT_ALLOWED');

  const logout = await post(baseUrl, '/admin/auth/logout', {}, admin);
  assert.equal(logout.status, 204);
  await expectError(await fetch(`${baseUrl}/admin/session`, { headers: admin }), 401, 'ADMIN_AUTH_REQUIRED');
  const expiring = await signInAdmin();
  await db.adminSession.updateMany({ where: { admin: { email: adminEmail } }, data: { expiresAt: new Date(0) } });
  await expectError(await fetch(`${baseUrl}/admin/orders`, { headers: expiring }), 401, 'ADMIN_AUTH_REQUIRED');
  assert.equal((await fetch(`${baseUrl}/profile`, { headers: customer })).status, 200);
});

test('admins can find a registered customer and read their activity without private content', async (t) => {
  const { db, baseUrl, customerEmail, password, signInAdmin, signUpCustomer } = await fixture(t);
  const customer = await signUpCustomer();
  const { id } = await db.user.findUniqueOrThrow({ where: { email: customerEmail }, select: { id: true } });
  const path = `${baseUrl}/admin/customers/${id}/activity`;
  await expectError(await fetch(`${baseUrl}/admin/customers`), 401, 'ADMIN_AUTH_REQUIRED');
  await expectError(await fetch(path, { headers: customer }), 401, 'ADMIN_AUTH_REQUIRED');

  const admin = await signInAdmin();
  const list = await fetch(`${baseUrl}/admin/customers?email=${customerEmail.toUpperCase()}`, { headers: admin });
  assert.deepEqual(await list.json() as AdminCustomers, { customers: [{ id, email: customerEmail, city: 'Hyderabad' }], hasMore: false });
  const missing = await db.user.create({ data: { activity: { create: { type: 'ACCOUNT_CREATED' } } } });
  try {
    await expectError(await fetch(`${baseUrl}/admin/customers/${missing.id}/activity`, { headers: admin }), 404, 'CUSTOMER_NOT_FOUND');
  } finally {
    await db.user.delete({ where: { id: missing.id } });
  }

  const loggedIn = await post(baseUrl, '/auth/login', { email: customerEmail, password });
  assert.equal(loggedIn.status, 200);
  const cookie = loggedIn.headers.get('set-cookie')?.split(';', 1)[0];
  assert(cookie);
  const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
  assert.equal((await fetch(`${baseUrl}/profile`, { method: 'PATCH', headers, body: JSON.stringify({ budget: 650 }) })).status, 200);
  assert.equal((await post(baseUrl, '/auth/mcp-token', {}, headers)).status, 200);
  const reply = await post(baseUrl, '/genie/chat', { text: 'Show me vegetarian food under 500' }, headers);
  assert.equal(reply.status, 200);
  assert.equal(JSON.parse((await reply.text()).trim().split('\n').at(-1)!).type, 'done');
  assert.equal((await post(baseUrl, '/auth/logout', {}, headers)).status, 204);
  assert.equal((await post(baseUrl, '/auth/logout', {}, headers)).status, 204);

  const timeline = await fetch(path, { headers: admin });
  assert.equal(timeline.status, 200);
  assert.match(timeline.headers.get('cache-control') ?? '', /no-store/);
  const { events, hasMore } = await timeline.json() as AdminActivity;
  assert.equal(hasMore, false);
  assert.deepEqual(events.map(({ type }) => type), [
    'SIGNED_OUT', 'GENIE_MESSAGE', 'MCP_TOKEN_CREATED', 'PROFILE_UPDATED', 'SIGNED_IN', 'ACCOUNT_CREATED',
  ]);
  assert(events.every((event) => Object.keys(event).sort().join(',') === 'id,occurredAt,orderId,type'));
  assert(events.every((event, index) => index === 0 || event.occurredAt <= events[index - 1].occurredAt));
});

test('MCP activity lists accounts and opens an admin-only timeline scoped to the selected account', async (t) => {
  const { db, baseUrl, customerEmail, signInAdmin, signUpCustomer } = await fixture(t);
  const customer = await signUpCustomer();
  const endpoint = `${baseUrl}/admin/mcp-activity`;
  const { id } = await db.user.findUniqueOrThrow({ where: { email: customerEmail }, select: { id: true } });
  await expectError(await fetch(endpoint), 401, 'ADMIN_AUTH_REQUIRED');
  await expectError(await fetch(`${endpoint}/${id}`, { headers: customer }), 401, 'ADMIN_AUTH_REQUIRED');

  const reply = await post(baseUrl, '/genie/chat', { text: 'show spicy food under 500' }, customer);
  assert.equal(reply.status, 200);
  await reply.text();
  const admin = await signInAdmin();
  const idle = await db.user.create({ data: { email: `idle-${randomUUID()}@example.test` } });
  const evaluation = await db.user.create({ data: { mcpActivity: { create: {
    tool: 'add_to_cart', sessionKind: 'eval', outcome: 'REJECTED', resultCode: 'ALLERGEN_CONFLICT', durationMs: 12,
  } } } });
  try {
    const list = await fetch(endpoint, { headers: admin });
    assert.equal(list.status, 200);
    assert.match(list.headers.get('cache-control') ?? '', /no-store/);
    const { accounts } = await list.json() as AdminMcpAccounts;
    assert.equal(accounts.find((account) => account.id === idle.id)?.callCount, 0);
    assert.deepEqual(accounts.find((account) => account.id === evaluation.id), {
      id: evaluation.id, email: null, city: null, callCount: 1,
    });

    const response = await fetch(`${endpoint}/${id}`, { headers: admin });
    assert.equal(response.status, 200);
    const { events, hasMore } = await response.json() as AdminMcpActivity;
    assert.equal(hasMore, false);
    assert(events.some((event) => event.tool === 'search_restaurants' && event.outcome === 'SUCCEEDED'));
    assert(events.every((event) => event.sessionKind === 'web'));
    assert.equal(accounts.find((account) => account.email === customerEmail)?.callCount, events.length);
    assert.deepEqual(events, [...events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id - a.id));
    assert.deepEqual(Object.keys(events[0]).sort(), [
      'durationMs', 'id', 'occurredAt', 'orderId', 'outcome', 'resultCode', 'sessionKind', 'tool',
    ]);

    const empty = await fetch(`${endpoint}/${idle.id}`, { headers: admin });
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { events: [], hasMore: false });
    const evaluationResponse = await fetch(`${endpoint}/${evaluation.id}`, { headers: admin });
    assert.equal(evaluationResponse.status, 200);
    const evaluationHistory = await evaluationResponse.json() as AdminMcpActivity;
    assert.deepEqual(evaluationHistory.events.map(({ sessionKind, resultCode }) => [sessionKind, resultCode]), [
      ['eval', 'ALLERGEN_CONFLICT'],
    ]);
    await expectError(await fetch(`${endpoint}/${randomUUID()}`, { headers: admin }), 404, 'CUSTOMER_NOT_FOUND');
  } finally {
    await db.user.deleteMany({ where: { id: { in: [idle.id, evaluation.id] } } });
  }
});

test('admin activity pagination uses a stable order when several events have the same timestamp', async (t) => {
  const { db, baseUrl, customerEmail, signInAdmin, signUpCustomer } = await fixture(t);
  await signUpCustomer();
  const { id } = await db.user.findUniqueOrThrow({ where: { email: customerEmail }, select: { id: true } });
  const occurredAt = new Date();
  await db.userActivity.createMany({
    data: Array.from({ length: 11 }, () => ({ userId: id, type: 'GENIE_MESSAGE', occurredAt })),
  });
  const headers = await signInAdmin();
  const url = `${baseUrl}/admin/customers/${id}/activity`;
  const first = await fetch(url, { headers });
  const second = await fetch(`${url}?page=2`, { headers });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const head = await first.json() as AdminActivity;
  const tail = await second.json() as AdminActivity;
  assert.equal(head.events.length, 10);
  assert.equal(head.hasMore, true);
  assert.equal(tail.events.length, 2);
  assert.equal(tail.hasMore, false);
  const expected = await db.userActivity.findMany({
    where: { userId: id }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { id: true },
  });
  assert.deepEqual([...head.events, ...tail.events].map(({ id }) => id), expected.map(({ id }) => id));
  await expectError(await fetch(`${url}?page=0`, { headers }), 400, 'INVALID_INPUT');
});

test('closing a restaurant blocks existing previews and reopening enables orders visible to admin', async (t) => {
  let now = Date.now();
  const { db, baseUrl, customerEmail, signInAdmin, signUpCustomer, availability } = await fixture(t, () => new Date(now));
  const previous = await db.restaurant.findUniqueOrThrow({ where: { id: 'R004' }, select: { isOpen: true } });
  const admin = await signInAdmin();
  const customer = await signUpCustomer();
  const cityUrl = `${baseUrl}/admin/restaurants?city=Hyderabad`;
  const expected = await db.restaurant.findMany({
    where: { city: 'Hyderabad' }, select: { id: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  assert(expected.length > 10);
  for (const page of [1, 2]) {
    const response = await fetch(`${cityUrl}&page=${page}`, { headers: admin });
    assert.equal(response.status, 200);
    const { restaurants, hasMore } = await response.json() as AdminRestaurants;
    assert.deepEqual(restaurants.map(({ id }) => id), expected.slice((page - 1) * 10, page * 10).map(({ id }) => id));
    assert(restaurants.every(({ city }) => city === 'Hyderabad'));
    assert.equal(hasMore, expected.length > page * 10);
  }

  try {
    assert.equal((await availability(true, admin)).status, 200);
    assert.equal((await post(baseUrl, '/cart/items', { dish_id: 'D0084' }, customer)).status, 200);
    const preview = await post(baseUrl, '/orders/preview', {}, customer);
    assert.equal(preview.status, 200);
    const { confirmation_id } = await preview.json() as { confirmation_id: string };

    const closed = await availability(false, admin);
    assert.equal(closed.status, 200);
    assert.equal((await closed.json()).restaurant.isOpen, false);
    await expectError(await post(baseUrl, '/cart/items', { dish_id: 'D0084' }, customer), 409, 'RESTAURANT_CLOSED');
    await expectError(await post(baseUrl, '/orders', { confirmation_id }, customer), 409, 'RESTAURANT_CLOSED');

    const reopened = await availability(true, admin);
    assert.equal(reopened.status, 200);
    assert.equal((await reopened.json()).restaurant.isOpen, true);
    now = Date.now() + 100;
    const placed = await post(baseUrl, '/orders', { confirmation_id }, customer);
    assert.equal(placed.status, 201);
    const { order } = await placed.json() as { order: { id: string } };
    now += 5_000;

    const overview = await fetch(`${baseUrl}/admin/orders`, { headers: admin });
    assert.equal(overview.status, 200);
    const { orders } = await overview.json() as AdminOrders;
    const entry = orders.find(({ id }) => id === order.id);
    assert(entry);
    const owner = await db.user.findUniqueOrThrow({ where: { email: customerEmail }, select: { id: true, email: true } });
    assert.deepEqual(entry.customer, owner);
    assert(entry.customer);
    assert.equal(entry.restaurant.name, 'Royal Corner 4');
    assert.equal(entry.total_paise, 22_800);
    assert.equal(entry.status, 'ACCEPTED');
    assert.deepEqual(entry.items, [{ name: 'Veg Dum Biryani (Special)', quantity: 1 }]);
    assert(!('delivery_address' in entry));

    const detailUrl = `${baseUrl}/admin/orders/${order.id}`;
    await expectError(await fetch(detailUrl), 401, 'ADMIN_AUTH_REQUIRED');
    await expectError(await fetch(detailUrl, { headers: customer }), 401, 'ADMIN_AUTH_REQUIRED');
    await expectError(await fetch(`${baseUrl}/admin/orders/${randomUUID()}`, { headers: admin }), 404, 'ORDER_NOT_FOUND');
    const detail = await fetch(detailUrl, { headers: admin });
    assert.equal(detail.status, 200);
    assert.match(detail.headers.get('cache-control') ?? '', /no-store/);
    const { order: details } = await detail.json() as { order: AdminOrderDetails };
    assert.equal(details.id, order.id);
    assert.equal(details.status, 'ACCEPTED');
    assert.deepEqual(details.customer, owner);
    assert.deepEqual(details.items, [{
      dish_id: 'D0084', name: 'Veg Dum Biryani (Special)', quantity: 1, unit_price_paise: 22_800, line_total_paise: 22_800,
    }]);
    assert.equal(details.total_paise, details.items[0].line_total_paise);
    assert.deepEqual(details.history, [
      { status: 'PLACED', at: details.placed_at },
      { status: 'ACCEPTED', at: new Date(now).toISOString() },
    ]);
    assert(!('delivery_address' in details));

    assert.equal((await post(baseUrl, `/orders/${order.id}/cancel`, {}, customer)).status, 200);
    assert.equal((await post(baseUrl, `/orders/${order.id}/cancel`, {}, customer)).status, 200);
    now += 60_000;
    const cancelled = await fetch(detailUrl, { headers: admin });
    assert.equal(cancelled.status, 200);
    const cancelledOrder = (await cancelled.json() as { order: AdminOrderDetails }).order;
    assert.equal(cancelledOrder.status, 'CANCELLED');
    assert.deepEqual(cancelledOrder.history.map(({ status }) => status), ['PLACED', 'ACCEPTED', 'CANCELLED']);
    const activityUrl = `${baseUrl}/admin/customers/${entry.customer.id}/activity`;
    await expectError(await fetch(activityUrl, { headers: customer }), 401, 'ADMIN_AUTH_REQUIRED');
    const timeline = await fetch(activityUrl, { headers: admin });
    assert.equal(timeline.status, 200);
    const { events } = await timeline.json() as AdminActivity;
    assert.deepEqual(events.map(({ type }) => type), ['ORDER_CANCELLED', 'ORDER_PLACED', 'CART_UPDATED', 'ACCOUNT_CREATED']);
    assert.deepEqual(events.filter((event) => event.orderId).map(({ orderId }) => orderId), [order.id, order.id]);
  } finally {
    await db.restaurant.update({ where: { id: 'R004' }, data: previous });
  }
});
