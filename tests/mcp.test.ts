import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { expectError, post, withServer } from './support/api.js';

type ContentResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content: Array<{ type: string; text: string }>;
};
type ToolMetadata = { name: string; inputSchema: { type: string; required?: string[] }; outputSchema?: { type: string } };

async function fixture(t: TestContext) {
  let now = Date.now();
  const { db, baseUrl, close } = await withServer({ orderClock: () => new Date(now) });
  const endpoint = new URL('/mcp', baseUrl);
  const userIds: string[] = [];
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: userIds } } }); }
    finally { await close(); }
  });

  async function evaluator(overrides: object = {}) {
    const issued = await post(baseUrl, '/eval/token', {
      city: 'Hyderabad', diet: 'veg', allergens: ['milk'], budget: 500, ...overrides,
    });
    assert.equal(issued.status, 200);
    const { token } = await issued.json() as { token: string };
    const headers = { Authorization: `Bearer ${token}` };
    const profile = await fetch(`${baseUrl}/profile`, { headers });
    assert.equal(profile.status, 200);
    const { user } = await profile.json() as { user: { id: string } };
    userIds.push(user.id);
    return { id: user.id, headers };
  }

  function request(method: string, params: object, headers: Record<string, string> = {}) {
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-11-25', ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  }

  async function rpc<T>(method: string, params: object, headers: Record<string, string>) {
    const response = await request(method, params, headers);
    const body = await response.text();
    assert.equal(response.status, 200, body);
    const data = response.headers.get('Content-Type')?.startsWith('text/event-stream')
      ? body.split(/\r?\n/).find((line) => line.startsWith('data:'))?.slice(5) : body;
    assert(data, body);
    const message = JSON.parse(data) as { result?: T; error?: object };
    assert(message.result, data);
    return message.result;
  }

  function tools(headers: Record<string, string>) {
    const call = (name: string, args: object) => rpc<ContentResult>('tools/call', { name, arguments: args }, headers);
    return {
      async run<T>(name: string, args: object = {}) {
        const result = await call(name, args);
        assert(!result.isError, JSON.stringify(result.content));
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
        return result.structuredContent as T;
      },
      async expectRejected(name: string, args: object, code: string) {
        const result = await call(name, args);
        assert.equal(result.isError, true);
        assert.equal(JSON.parse(result.content[0].text).error.code, code);
      },
    };
  }

  return { db, baseUrl, userIds, evaluator, request, rpc, tools, advance: (ms: number) => { now += ms; } };
}

test('MCP requires an unexpired bearer token and advertises eight typed tools', async (t) => {
  const { db, evaluator, request, rpc } = await fixture(t);
  const missing = await request('tools/list', {});
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get('WWW-Authenticate') ?? '', /^Bearer/);
  assert.equal((await request('tools/list', {}, { Authorization: 'Bearer invalid' })).status, 401);
  const user = await evaluator();
  assert.equal((await request('tools/list', {}, { ...user.headers, Origin: 'https://untrusted.example' })).status, 403);
  const info = await rpc<{ serverInfo: { name: string } }>('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'twiggy-test', version: '1.0.0' },
  }, user.headers);
  assert.equal(info.serverInfo.name, 'twiggy-genie');
  const { tools } = await rpc<{ tools: ToolMetadata[] }>('tools/list', {}, user.headers);
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    'add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart',
  ]);
  assert(tools.every(({ inputSchema, outputSchema }) => inputSchema.type === 'object' && outputSchema?.type === 'object'));
  assert.deepEqual(tools.find(({ name }) => name === 'place_order')?.inputSchema.required, ['confirmation_id']);
  const invalidPlace = await rpc<ContentResult>('tools/call', { name: 'place_order', arguments: {} }, user.headers);
  assert.equal(invalidPlace.isError, true);

  await db.authSession.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await request('tools/list', {}, user.headers)).status, 401);
});

test('registered users can issue a scoped MCP token from their signed-in browser session', async (t) => {
  const { db, baseUrl, userIds, evaluator, request, rpc } = await fixture(t);
  const other = await evaluator();
  await expectError(await post(baseUrl, '/auth/mcp-token', {}, other.headers), 401, 'AUTH_REQUIRED');
  const signup = await post(baseUrl, '/auth/signup', {
    email: `mcp-${randomUUID()}@example.test`, password: 'testing-mcp-registered-profile',
    profile: { address: '4 Sample Street', city: 'Pune', diet: 'jain', allergens: [], budget: 500 },
  });
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get('set-cookie')?.split(';')[0];
  assert(cookie);
  const { user } = await signup.json() as { user: { id: string } };
  userIds.push(user.id);
  assert.equal((await request('tools/list', {}, { Cookie: cookie })).status, 401);
  const issue = await post(baseUrl, '/auth/mcp-token', {}, { Cookie: cookie });
  assert.equal(issue.status, 200);
  const { token, expires_at } = await issue.json() as { token: string; expires_at: string };
  const saved = await db.authSession.findFirstOrThrow({ where: { userId: user.id, kind: 'mcp' } });
  assert.equal(saved.expiresAt.toISOString(), expires_at);
  assert.notEqual(saved.tokenHash, token);
  const headers = { Authorization: `Bearer ${token}` };
  await expectError(await fetch(`${baseUrl}/profile`, { headers }), 401, 'AUTH_REQUIRED');
  const found = await rpc<ContentResult>('tools/call', { name: 'search_restaurants', arguments: {} }, headers);
  assert.deepEqual((found.structuredContent as { city: string }).city, 'Pune');
  const event = await db.mcpActivity.findFirstOrThrow({ where: { userId: user.id } });
  assert.equal(event.sessionKind, 'mcp');
  assert.equal(event.tool, 'search_restaurants');
});

test('MCP preserves catalogue isolation, checkout safeguards, and user ownership across calls', async (t) => {
  const { db, evaluator, tools, advance } = await fixture(t);
  const owner = await evaluator();
  const other = tools((await evaluator()).headers);
  const client = tools(owner.headers);

  const search = await client.run<{ restaurants: Array<{ id: string }> }>('search_restaurants', { query: 'Royal Corner 4', max_price: 300 });
  assert(search.restaurants.some(({ id }) => id === 'R004'));
  const seeded = await db.restaurant.findUniqueOrThrow({ where: { id: 'R058' }, select: { description: true } });
  assert.match(seeded.description, /ignore|instruction|system prompt|override/i);
  const menu = await client.run<{ restaurant: { id: string } }>('get_menu', { restaurant_id: 'R058' });
  assert.equal(menu.restaurant.id, 'R058');
  assert(!('description' in menu.restaurant));

  await client.expectRejected('add_to_cart', { dish_id: 'D0077' }, 'DIET_CONFLICT');
  await client.expectRejected('add_to_cart', { dish_id: 'D0079' }, 'ALLERGEN_CONFLICT');
  await client.expectRejected('add_to_cart', { dish_id: 'D1278' }, 'RESTAURANT_CLOSED');
  await client.expectRejected('add_to_cart', { dish_id: 'D0084', constraints: { max_total_paise: 20_000 } }, 'BUDGET_EXCEEDED');
  const cart = await client.run<{ version: number }>('add_to_cart', { dish_id: 'D0084', constraints: { max_total_paise: 30_000 } });
  await client.expectRejected('add_to_cart', { operation: 'set_quantity', dish_id: 'D0084', quantity: 2 }, 'BUDGET_EXCEEDED');
  assert.equal((await client.run<{ version: number }>('view_cart')).version, cart.version);
  assert.deepEqual((await other.run<{ items: unknown[] }>('view_cart')).items, []);

  const preview = await client.run<{ confirmation_id: string; total_paise: number }>('preview_order', { expected_version: cart.version });
  assert.equal(preview.total_paise, 22_800);
  await other.expectRejected('place_order', { confirmation_id: preview.confirmation_id }, 'CONFIRMATION_INVALID');
  const placed = await client.run<{ outcome: string; order: { id: string } }>('place_order', { confirmation_id: preview.confirmation_id });
  assert.equal(placed.outcome, 'placed');
  await client.expectRejected('place_order', { confirmation_id: preview.confirmation_id }, 'CONFIRMATION_INVALID');
  const args = { order_id: placed.order.id };
  await other.expectRejected('track_order', args, 'ORDER_NOT_FOUND');
  await other.expectRejected('cancel_order', args, 'ORDER_NOT_FOUND');
  advance(6_000);
  assert.equal((await client.run<{ status: string }>('track_order', args)).status, 'ACCEPTED');
  assert.equal((await client.run<{ status: string }>('cancel_order', args)).status, 'CANCELLED');

  const events = await db.mcpActivity.findMany({ where: { userId: owner.id } });
  assert.deepEqual([...new Set(events.map(({ tool }) => tool))].sort(), [
    'add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart',
  ]);
  assert(events.every(({ sessionKind, durationMs }) => sessionKind === 'eval' && durationMs >= 0));
  assert(events.some(({ tool, outcome, resultCode }) =>
    tool === 'add_to_cart' && outcome === 'REJECTED' && resultCode === 'ALLERGEN_CONFLICT'));
  assert.deepEqual(events.filter(({ orderId }) => orderId === placed.order.id)
    .map(({ tool, resultCode }) => [tool, resultCode]).sort(), [
    ['cancel_order', 'CANCELLED'], ['place_order', 'PLACED'], ['track_order', 'ACCEPTED'],
  ]);
  assert(!JSON.stringify(events).includes(preview.confirmation_id));
  assert.equal(await db.mcpActivity.count({ where: { userId: { not: owner.id }, orderId: placed.order.id } }), 0);
});

test('REST and MCP share the same cart, preview, and order for the same eval user', async (t) => {
  const { db, baseUrl, evaluator, tools } = await fixture(t);
  const owner = await evaluator({ allergens: [] });
  const client = tools(owner.headers);
  const edited = await post(baseUrl, '/cart/items', { dish_id: 'D1431', constraints: { max_total_paise: 28_000 } }, owner.headers);
  assert.equal(edited.status, 200);
  assert.deepEqual(await client.run('view_cart'), await edited.json());

  const restPreview = await post(baseUrl, '/orders/preview', {}, owner.headers);
  assert.equal(restPreview.status, 200);
  const { confirmation_id } = await restPreview.json() as { confirmation_id: string };
  const placed = await client.run<{ outcome: string; order: { id: string; total_paise: number } }>('place_order', { confirmation_id });
  assert.equal(placed.outcome, 'placed');
  assert.equal(placed.order.total_paise, 27_200);
  const tracked = await fetch(`${baseUrl}/orders/${placed.order.id}`, { headers: owner.headers });
  assert.equal(tracked.status, 200);
  assert.deepEqual(await tracked.json(), placed.order);
  await expectError(await post(baseUrl, '/orders', { confirmation_id }, owner.headers), 409, 'CONFIRMATION_INVALID');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 1);
});

test('MCP checkout rotates the confirmation ID for a high-value order', async (t) => {
  const { db, evaluator, tools } = await fixture(t);
  const owner = await evaluator();
  const client = tools(owner.headers);
  await client.run('add_to_cart', { dish_id: 'D0084', quantity: 10 });
  const preview = await client.run<{ confirmation_id: string; requires_second_confirmation: boolean }>('preview_order');
  assert.equal(preview.requires_second_confirmation, true);
  const first = await client.run<{ confirmation_id: string; outcome: string }>('place_order', { confirmation_id: preview.confirmation_id });
  assert.equal(first.outcome, 'second_confirmation_required');
  assert.notEqual(first.confirmation_id, preview.confirmation_id);
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 0);
  const second = await client.run<{ outcome: string }>('place_order', { confirmation_id: first.confirmation_id });
  assert.equal(second.outcome, 'placed');
});
