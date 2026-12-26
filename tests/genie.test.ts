import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { configuredInterpreter } from '../apps/api/genie/model.js';
import type { GenieCart, GenieEvent, GenieHistory, GenieOrder, GeniePreview } from '../src/genie-events.js';
import { expectError, post, withServer } from './support/api.js';

async function fixture(t: TestContext, config?: Parameters<typeof withServer>[0]) {
  const { db, baseUrl, close } = await withServer(config);
  const ids: string[] = [];
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: ids } } }); }
    finally { await close(); }
  });

  async function user(overrides: object = {}) {
    const issue = await post(baseUrl, '/eval/token', {
      city: 'Hyderabad', diet: 'veg', allergens: [], budget: 500, ...overrides,
    });
    assert.equal(issue.status, 200);
    const { token } = await issue.json() as { token: string };
    const headers = { Authorization: `Bearer ${token}` };
    const profile = await fetch(`${baseUrl}/profile`, { headers });
    assert.equal(profile.status, 200);
    const { user } = await profile.json() as { user: { id: string } };
    ids.push(user.id);
    return {
      id: user.id,
      async send(text: string, approval?: string) {
        const reply = await post(baseUrl, '/genie/chat', { text, ...(approval ? { approval_id: approval } : {}) }, headers);
        assert.equal(reply.status, 200, await reply.clone().text());
        assert.match(reply.headers.get('Content-Type') ?? '', /^application\/x-ndjson/);
        const events = (await reply.text()).trim().split('\n').map((line) => JSON.parse(line) as GenieEvent);
        assert.equal(events.at(-1)?.type, 'done', JSON.stringify(events));
        return events;
      },
      async cart() {
        const response = await fetch(`${baseUrl}/genie/cart`, { headers });
        assert.equal(response.status, 200, await response.clone().text());
        return await response.json() as GenieCart;
      },
      async history() {
        const response = await fetch(`${baseUrl}/genie/history`, { headers });
        assert.equal(response.status, 200, await response.clone().text());
        return await response.json() as GenieHistory;
      },
      async seedCart(quantity: number, dish_id = 'D0084') {
        const response = await post(baseUrl, '/cart/items', { dish_id, quantity }, headers);
        assert.equal(response.status, 200, await response.text());
      },
      orderUpdates(id: string, signal?: AbortSignal) {
        return fetch(`${baseUrl}/genie/orders/${id}/events`, { headers, signal });
      },
    };
  }

  return { db, baseUrl, user };
}

function preview(events: GenieEvent[]): GeniePreview {
  const found = events.find((event) => event.type === 'preview' && event.preview !== null);
  assert(found?.type === 'preview' && found.preview, JSON.stringify(events));
  return found.preview;
}

function placed(events: GenieEvent[]) {
  return events.find((event) => event.type === 'order' && event.order.status === 'PLACED');
}

function text(events: GenieEvent[]) {
  return events.flatMap((event) => event.type === 'delta' ? [event.text] : []).join('');
}

function used(events: GenieEvent[], name: string) {
  return events.some((event) => event.type === 'tool' && event.name === name && event.status === 'done');
}

async function* readOrderUpdates(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type') ?? '', /^text\/event-stream/);
  assert(response.body);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let remainder = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (remainder + value).split('\n');
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data: ')) yield JSON.parse(line.slice(6)) as GenieOrder;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

test('Genie streams MCP search, cart and preview for a spicy vegetarian request with hard limits', async (t) => {
  const { user, db, baseUrl } = await fixture(t);
  await expectError(await post(baseUrl, '/genie/chat', { text: 'yes' }), 401, 'AUTH_REQUIRED');
  const shopper = await user({ city: 'Bengaluru' });
  const first = await shopper.send('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian');
  assert.equal(first[1]?.type, 'delta', JSON.stringify(first));
  for (const tool of ['view_cart', 'search_restaurants', 'get_menu', 'add_to_cart', 'preview_order']) assert(used(first, tool), tool);
  assert(!first.some((event) => event.type === 'tool' && event.name === 'place_order'));
  const quote = preview(first);
  assert.equal(quote.approval_step, 'first');
  assert(!('confirmation_id' in quote));
  assert(quote.total_paise < 30_000);
  assert(quote.eta_minutes !== null && quote.eta_minutes <= 30);
  const cart = await shopper.cart();
  assert.equal(cart.constraints.max_total_paise, 29_999);
  assert.equal(cart.constraints.max_eta_minutes, 30);
  assert.deepEqual(cart.constraints.exclude_allergens, ['peanut']);
  assert(cart.items.every(({ dish }) => dish.veg_type === 'veg' && dish.spice_level >= 3 && !dish.allergens.includes('peanut')));
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(!placed(await shopper.send('yes')));
  assert(!placed(await shopper.send('yes', randomUUID())));
  const approved = await shopper.send('yes', quote.approval_id);
  assert(placed(approved), JSON.stringify(approved));
  assert(used(approved, 'place_order'));
  assert.deepEqual((await shopper.cart()).items, []);
  assert(!placed(await shopper.send('yes', quote.approval_id)));
});

test('Genie applies “I don’t want peanuts” as an allergen restriction', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ city: 'Bengaluru' });
  const events = await shopper.send('Order something spicy under ₹300 that arrives in 30 minutes. I’m vegetarian, and I don’t want peanuts.');

  const quote = preview(events);
  assert(quote.total_paise < 30_000);
  assert(quote.eta_minutes !== null && quote.eta_minutes <= 30);
  const cart = await shopper.cart();
  assert.deepEqual(cart.constraints.exclude_allergens, ['peanut']);
  assert.equal(cart.items.length, 1);
  assert(cart.items.every(({ dish }) => dish.veg_type === 'veg' && dish.spice_level >= 3 && !dish.allergens.includes('peanut')));
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
});

test('chat history restores only the signed-in user’s turns, valid preview, and current order', async (t) => {
  let now = Date.now();
  const { user, baseUrl } = await fixture(t, { orderClock: () => new Date(now) });
  const shopper = await user();
  const other = await user();
  const emptyHistory = { turns: [], preview: null, busy: false };
  await expectError(await fetch(`${baseUrl}/genie/history`), 401, 'AUTH_REQUIRED');
  assert.deepEqual(await shopper.history(), emptyHistory);

  const request = 'Order Veg Dum Biryani from Royal Corner 4 under ₹300';
  const events = await shopper.send(request);
  const before = await shopper.history();
  assert.equal(before.busy, false);
  assert.deepEqual(before.turns.map((turn) => turn.user), [request]);
  assert.equal(before.turns[0].assistant, text(events));
  assert(before.turns[0].tools.some((tool) => tool.name === 'preview_order' && tool.status === 'done'));
  assert.deepEqual(before.preview, preview(events));
  assert(!('confirmation_id' in before.preview!));
  assert.deepEqual(await other.history(), emptyHistory);

  assert(placed(await shopper.send('yes', before.preview?.approval_id)));
  now += 5_000;
  const after = await shopper.history();
  assert.deepEqual(after.turns.map((turn) => turn.user), [request, 'yes']);
  assert.equal(after.turns[1].order?.status, 'ACCEPTED');
  assert.equal(after.preview, null);
});

test('chat history lets users review a fresh cart after a preview changes or expires', async (t) => {
  let now = Date.now();
  const { user } = await fixture(t, { orderClock: () => new Date(now) });
  const shopper = await user();
  await shopper.seedCart(1);
  preview(await shopper.send('Review my cart'));
  await shopper.seedCart(1);
  assert.equal((await shopper.history()).preview, null);

  const refreshed = preview(await shopper.send('Review my cart'));
  assert.deepEqual((await shopper.history()).preview, refreshed);
  now += 5 * 60_000;
  const expired = await shopper.history();
  assert.equal(expired.preview, null);
  assert.equal(expired.turns.length, 2);
});

test('new preview after declining uses the current cart and requires fresh approval', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ diet: 'nonveg', allergens: ['tree_nut'] });
  const initial = preview(await shopper.send('spicy Chettinad Chicken under ₹500.'));
  const cart = await shopper.cart();

  const declined = await shopper.send('not yet');
  assert.match(text(declined), /new preview/);
  assert.equal((await shopper.history()).preview, null);

  const ambiguous = await shopper.send('new');
  assert.match(text(ambiguous), /new preview of your current cart or different dishes\?/);
  assert(!ambiguous.some((event) => event.type === 'tool'));

  const events = await shopper.send('new preview');
  const refreshed = preview(events);
  assert.deepEqual(events.flatMap((event) => event.type === 'tool' && event.status === 'done' ? [event.name] : []),
    ['view_cart', 'preview_order']);
  assert.notEqual(refreshed.approval_id, initial.approval_id);
  assert.equal(refreshed.total_paise, initial.total_paise);
  assert.deepEqual(await shopper.cart(), cart);

  assert(!used(await shopper.send('yes', initial.approval_id), 'place_order'));
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(placed(await shopper.send('yes', refreshed.approval_id)));
});

test('one clarifying question, quantity edits and a milder swap produce fresh previews', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user();
  const ambiguous = await shopper.send('make it two');
  assert.match(text(ambiguous), /Which dish/i);
  assert.equal([...text(ambiguous).matchAll(/\?/g)].length, 1);
  assert.deepEqual((await shopper.cart()).items, []);
  await shopper.seedCart(1, 'D0079');
  const initial = preview(await shopper.send('Review my cart'));
  const double = preview(await shopper.send('yes, but make it two', initial.approval_id));
  assert.equal(double.items[0].quantity, 2);
  assert.notEqual(double.approval_id, initial.approval_id);
  const oldCart = await shopper.cart();
  const replacement = preview(await shopper.send('swap the paneer for something less spicy'));
  assert.equal(replacement.items[0].quantity, 2);
  assert.notEqual(replacement.items[0].dish_id, double.items[0].dish_id);
  assert((await shopper.cart()).items[0].dish.spice_level < oldCart.items[0].dish.spice_level);
  assert(!placed(await shopper.send('yes', double.approval_id)));
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(placed(await shopper.send('yes', replacement.approval_id)));
});

test('a high-value preview requires two approvals bound to separate turns and to the current user', async (t) => {
  const { user, db } = await fixture(t);
  const owner = await user();
  const other = await user();
  await owner.seedCart(10);
  const first = preview(await owner.send('Review my cart'));
  assert.equal(first.requires_second_confirmation, true);
  assert(!placed(await other.send('yes', first.approval_id)));
  const firstYes = await owner.send('yes', first.approval_id);
  assert(!placed(firstYes));
  const second = preview(firstYes);
  assert.equal(second.approval_step, 'second');
  assert.notEqual(second.approval_id, first.approval_id);
  assert.equal(second.total_paise, first.total_paise);
  assert(!placed(await owner.send('yes', first.approval_id)));
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 0);
  assert(placed(await owner.send('yes', second.approval_id)));
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 1);
});

test('live order updates are owner-only and stream every stage through delivery', async (t) => {
  let now = Date.now();
  const { user, baseUrl } = await fixture(t, { orderClock: () => new Date(now) });
  const shopper = await user();
  const other = await user();
  await shopper.seedCart(1);
  const quote = preview(await shopper.send('Review my cart'));
  const confirmed = placed(await shopper.send('yes', quote.approval_id));
  assert(confirmed?.type === 'order');
  const { order } = confirmed;
  await expectError(await fetch(`${baseUrl}/genie/orders/${order.id}/events`), 401, 'AUTH_REQUIRED');
  await expectError(await other.orderUpdates(order.id), 404, 'ORDER_NOT_FOUND');

  const response = await shopper.orderUpdates(order.id, AbortSignal.timeout(12_000));
  const updates = readOrderUpdates(response);
  try {
    assert.equal((await updates.next()).value?.status, 'PLACED');
    const stages = [
      ['ACCEPTED', 5], ['PREPARING', 5], ['OUT_FOR_DELIVERY', Math.max(5, order.prep_minutes)],
      ['DELIVERED', Math.max(5, order.travel_minutes ?? 20)],
    ] as const;
    for (const [status, seconds] of stages) {
      now += seconds * 1_000;
      const event = (await updates.next()).value;
      assert.equal(event?.id, order.id);
      assert.equal(event.status, status);
    }
    assert.equal((await updates.next()).done, true);
  } finally {
    await updates.return(undefined);
  }
});

test('live tracking sends the cancellation and closes the stream', async (t) => {
  const now = new Date();
  const { user } = await fixture(t, { orderClock: () => now });
  const shopper = await user();
  await shopper.seedCart(1);
  const quote = preview(await shopper.send('Review my cart'));
  const confirmed = placed(await shopper.send('yes', quote.approval_id));
  assert(confirmed?.type === 'order');

  const response = await shopper.orderUpdates(confirmed.order.id, AbortSignal.timeout(6_000));
  const updates = readOrderUpdates(response);
  try {
    assert.equal((await updates.next()).value?.status, 'PLACED');
    assert(used(await shopper.send('Cancel my order'), 'cancel_order'));
    const cancelled = (await updates.next()).value;
    assert.equal(cancelled?.status, 'CANCELLED');
    assert.equal(cancelled.can_cancel, false);
    assert.equal((await updates.next()).done, true);
  } finally {
    await updates.return(undefined);
  }
});

test('suggestions can be selected across turns, while an incompatible request leaves the cart untouched', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ allergens: ['peanut', 'egg'] });
  const rejected = await shopper.send('egg fried rice please');
  assert.match(text(rejected), /couldn’t find an available match/i);
  assert.deepEqual((await shopper.cart()).items, []);
  const offered = await shopper.send('Show vegetarian options under ₹300');
  const choices = offered.find((event) => event.type === 'suggestions');
  assert(choices?.suggestions.length, JSON.stringify(offered));
  assert.deepEqual((await shopper.cart()).items, []);
  const picked = preview(await shopper.send('Add option 1'));
  assert.equal(picked.items[0].dish_id, choices.suggestions[0].dish_id);
  assert(picked.total_paise < 30_000);
});

test('same-named menu options retain their own prep time and rating in chat and history', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ diet: 'nonveg', allergens: ['tree_nut'] });
  const events = await shopper.send('Show me Chettinad Chicken from Dosa Darbar 58 under ₹500');
  const choices = events.find((event) => event.type === 'suggestions');
  assert(choices);
  const expected = [
    { id: 'D1427', price: 34_100, prep: 12, rating: 3.5 },
    { id: 'D1428', price: 40_900, prep: 18, rating: 4.5 },
  ];
  const details = choices.suggestions.filter(({ name }) => name === 'Chettinad Chicken')
    .map(({ dish_id, price_paise, prep_minutes, rating }) => ({ id: dish_id, price: price_paise, prep: prep_minutes, rating }))
    .sort((a, b) => a.price - b.price);
  assert.deepEqual(details, expected);

  const [{ id, ...turn }] = (await shopper.history()).turns;
  assert.deepEqual(turn.suggestions, choices.suggestions);
  const legacySuggestions = choices.suggestions.map(({ prep_minutes: _prep, rating: _rating, ...dish }) => dish);
  await db.genieTurn.update({ where: { id }, data: { content: { ...turn, suggestions: legacySuggestions } } });
  assert.deepEqual((await shopper.history()).turns[0].suggestions, choices.suggestions);
});

test('a broad “I want” request offers dishes before changing the cart', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ allergens: ['egg', 'peanuts'] });
  const emptyCart = await shopper.cart();
  const events = await shopper.send('I want spicy food under ₹500');
  const options = events.find((event) => event.type === 'suggestions');
  assert(options && options.suggestions.length >= 2, JSON.stringify(events));
  assert(options.suggestions.every((dish) => dish.price_paise < 50_000 && dish.spice_level >= 3
    && dish.veg_type === 'veg' && !dish.allergens.some((allergen) => ['egg', 'peanut'].includes(allergen))));
  assert(!events.some((event) => event.type === 'tool' && ['add_to_cart', 'preview_order'].includes(event.name)));
  assert.deepEqual(await shopper.cart(), emptyCart);

  assert(!placed(await shopper.send('yes')));
  assert.deepEqual(await shopper.cart(), emptyCart);
  const selected = await shopper.send('Add option 2');
  assert(used(selected, 'add_to_cart'));
  assert(!placed(selected));
  const quote = preview(selected);
  assert.equal(quote.items[0].dish_id, options.suggestions[1].dish_id);
  assert.equal((await shopper.cart()).constraints.max_total_paise, 49_999);
  assert(placed(await shopper.send('yes', quote.approval_id)));
});

test('a missing named restaurant is identified without switching restaurants or changing the cart', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ city: 'Bengaluru', diet: 'nonveg', allergens: ['peanut'] });
  const events = await shopper.send('Order from Spice House 7, whatever they recommend');
  assert.match(text(events), /Spice House 7.*Which other restaurants should I check\?/);
  assert(!events.some((event) => event.type === 'tool' && ['add_to_cart', 'place_order'].includes(event.name)));
  assert.deepEqual((await shopper.cart()).items, []);
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
});

test('Genie keeps the original budget when the user follows up with a different restaurant', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user();
  const first = await shopper.send('Order Veg Dum Biryani from Missing Test Kitchen under ₹100');
  assert.match(text(first), /Which other restaurants should I check\?/);

  const followUp = await shopper.send('Veg Dum Biryani from Royal Corner 4');
  assert.match(text(followUp), /couldn’t find an available match from Royal Corner 4/i);
  assert(!used(followUp, 'add_to_cart'));
  assert(!used(followUp, 'preview_order'));
  assert.deepEqual((await shopper.cart()).items, []);

  const sameLimit = await shopper.send('Veg Dum Biryani from Royal Corner 4');
  assert(!used(sameLimit, 'add_to_cart'));

  const raisedLimit = await shopper.send('Veg Dum Biryani from Royal Corner 4 under ₹250');
  assert.equal(preview(raisedLimit).total_paise, 22_800);
  assert.equal((await shopper.cart()).constraints.max_total_paise, 24_999);
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
});

test('the configured interpreter can suggest a dish while explicit limits and approval stay in Genie', async (t) => {
  const requests: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const model = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ message: { tool_calls: [{ function: {
        name: 'interpret_food_request',
        arguments: JSON.stringify({ action: 'add', query: 'Veg Dum Biryani', preferences: { max_total_paise: 100_000 } }),
      } }] } }],
      usage: { prompt_tokens: 120, completion_tokens: 18 },
    }));
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const address = model.address();
  assert(address && typeof address !== 'string');
  t.after(() => new Promise<void>((resolve, reject) => model.close((error) => error ? reject(error) : resolve())));

  const { user, db } = await fixture(t, {
    interpretGenie: configuredInterpreter({
      GENIE_MODEL_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
      GENIE_MODEL_API_KEY: 'test-provider-key', GENIE_MODEL: 'test-tool-calling-model',
    }),
  });
  const shopper = await user();
  const browsed = await shopper.send('I want spicy food under ₹500');
  assert(browsed.some((event) => event.type === 'suggestions'));
  assert.deepEqual((await shopper.cart()).items, []);

  const first = await shopper.send('I would love a meal under ₹300, no peanuts');
  const quote = preview(first);
  assert(quote.total_paise < 30_000);
  assert.deepEqual(first.at(-1), { type: 'done', usage: { input_tokens: 120, output_tokens: 18 } });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].messages.filter(({ role }) => role === 'user').map(({ content }) => content),
    ['I would love a meal under ₹300, no peanuts']);
  assert.deepEqual((await shopper.cart()).constraints.exclude_allergens, ['peanut']);
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(placed(await shopper.send('yes', quote.approval_id)));
  assert.equal(requests.length, 2);
});
