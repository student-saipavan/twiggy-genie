import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { configuredInterpreter } from '../apps/api/genie/model.js';
import { createWeatherLookup } from '../apps/api/genie/weather.js';
import type { GenieCart, GenieEvent, GenieHistory, GenieOrder, GeniePreview } from '../src/genie-events.js';
import type { GroupHostView, GroupMenu } from '../src/group-orders.js';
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
      headers,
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

test('Genie handles Hinglish discovery, quantity changes, swaps, confirmation, and cancellation', async (t) => {
  const { user, db } = await fixture(t);
  const browser = await user({ city: 'Bengaluru' });
  const suggestions = (await browser.send('₹300 ke andar kuch teekha dikhao, peanuts mat dalna.'))
    .find((event) => event.type === 'suggestions')?.suggestions;
  assert(suggestions?.length);
  assert(suggestions.every((dish) => dish.spice_level >= 3 && !dish.allergens.includes('peanut') && dish.price_paise < 30_000));
  assert.deepEqual((await browser.cart()).items, []);

  const shopper = await user();
  assert.equal([...text(await shopper.send('do kar do')).matchAll(/\?/g)].length, 1);
  await shopper.seedCart(1, 'D0079');
  const initial = await shopper.cart();
  const double = preview(await shopper.send('do kar do'));
  assert.equal(double.items[0].quantity, 2);
  const swapped = preview(await shopper.send('paneer ki jagah kuch kam teekha do'));
  assert.notEqual(swapped.items[0].dish_id, double.items[0].dish_id);
  assert((await shopper.cart()).items[0].dish.spice_level < initial.items[0].dish.spice_level);
  assert(!placed(await shopper.send('haan confirm karo')));
  assert(!placed(await shopper.send('haan', double.approval_id)));
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(placed(await shopper.send('haan, confirm karo', swapped.approval_id)));
  const cancelled = await shopper.send('order cancel karo');
  assert(cancelled.some((event) => event.type === 'order' && event.order.status === 'CANCELLED'));
});

test('meal ideas fall back to India time when weather is unavailable and respect the profile budget', async (t) => {
  let now = new Date('2026-12-23T03:00:00.000Z');
  const weatherForCity = createWeatherLookup(async () => new Response(null, { status: 503 }));
  const { user } = await fixture(t, { orderClock: () => now, weatherForCity });
  const shopper = await user({ city: 'Bengaluru', budget: 300, allergens: ['peanut'], diet: 'veg' });
  const breakfast = await shopper.send('Suggest a meal for now');
  assert.match(text(breakfast), /breakfast/);
  assert(!breakfast.some((event) => event.type === 'suggestions' && event.weatherSource));
  const list = breakfast.find((event) => event.type === 'suggestions')?.suggestions;
  assert(list?.length);
  assert(list.every(({ name, price_paise, veg_type, allergens }) =>
    /idli|dosa|uttapam|upma|poha|paratha|vada/i.test(name) && price_paise <= 30_000 && veg_type === 'veg' && !allergens.includes('peanut')));
  assert.deepEqual((await shopper.cart()).items, []);

  now = new Date('2026-12-23T08:00:00.000Z');
  const lunch = await shopper.send('Abhi kya khaun?');
  assert.match(text(lunch), /lunch/);
  const lunchPicks = lunch.find((event) => event.type === 'suggestions')?.suggestions;
  assert(lunchPicks?.length);
  assert.notEqual(lunchPicks[0].dish_id, list[0].dish_id);
  const selected = preview(await shopper.send('option ek add karo'));
  assert.equal(selected.items[0].dish_id, lunchPicks[0].dish_id);
  assert(selected.total_paise <= 30_000);
});

test('meal ideas prioritize rainy-day dishes from the user’s city without bypassing checkout constraints', async (t) => {
  const requests: URL[] = [];
  const weatherForCity = createWeatherLookup(async (input) => {
    requests.push(new URL(String(input)));
    return Response.json({ current: { time: Math.floor(Date.now() / 1_000), temperature_2m: 24, weather_code: 61 } });
  });
  const { user } = await fixture(t, { orderClock: () => new Date('2026-12-23T08:00:00.000Z'), weatherForCity });
  const shopper = await user({ city: 'Bengaluru', budget: 300, allergens: ['peanut'], diet: 'veg' });
  const first = await shopper.send('Suggest a meal for now');
  assert.match(text(first), /24°C in Bengaluru/);
  assert.match(text(first), /rainy weather/);
  const offer = first.find((event) => event.type === 'suggestions');
  assert.equal(offer?.weatherSource, 'open-meteo');
  assert(offer.suggestions.length);
  assert.match(offer.suggestions[0].name, /soup|sambar|rasam|momos|pakora|samosa|khichdi|chai/i);
  assert(offer.suggestions.every(({ price_paise, veg_type, allergens }) =>
    price_paise <= 30_000 && veg_type === 'veg' && !allergens.includes('peanut')));
  assert.deepEqual((await shopper.cart()).items, []);
  assert.equal(requests[0].hostname, 'api.open-meteo.com');
  assert.equal(requests[0].searchParams.get('latitude'), '12.9716');
  assert.equal(requests[0].searchParams.get('longitude'), '77.5946');
  assert.deepEqual([...requests[0].searchParams.keys()].sort(), ['current', 'latitude', 'longitude', 'timeformat']);

  const history = await shopper.history();
  assert.equal(history.turns.at(-1)?.weatherSource, 'open-meteo');
  const second = await shopper.send('Suggest a meal for now');
  const choice = second.find((event) => event.type === 'suggestions')!.suggestions[0];
  assert.equal(requests.length, 1);
  const previewed = await shopper.send('Add option 1');
  const quote = preview(previewed);
  assert.equal(quote.items[0].dish_id, choice.dish_id);
  assert(quote.total_paise <= 30_000);
  assert(!used(previewed, 'place_order'));
  assert(placed(await shopper.send('yes', quote.approval_id)));

  const anotherCity = await user({ city: 'Hyderabad' });
  await anotherCity.send('Suggest a meal for now');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].searchParams.get('latitude'), '17.385');
});

test('a rejected primary weather request uses the current MET Norway forecast for meal ideas', async (t) => {
  const requests: URL[] = [];
  const weatherForCity = createWeatherLookup(async (input, init) => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.hostname === 'api.open-meteo.com') return new Response(null, { status: 429 });
    assert.equal(url.hostname, 'api.met.no');
    assert.match(new Headers(init?.headers).get('user-agent') ?? '', /TwiggyGenie/);
    const now = Date.now();
    return Response.json({ properties: {
      meta: { updated_at: new Date(now - 60_000).toISOString() },
      timeseries: [
        { time: new Date(now - 3_600_001).toISOString(), data: { instant: { details: { air_temperature: 35 } } } },
        { time: new Date(now - 60_000).toISOString(), data: {
          instant: { details: { air_temperature: 24 } }, next_1_hours: { summary: { symbol_code: 'rain' } },
        } },
        { time: new Date(now + 3_540_000).toISOString(), data: { instant: { details: { air_temperature: 30 } } } },
      ],
    } });
  });
  const { user } = await fixture(t, { orderClock: () => new Date('2026-12-23T08:00:00.000Z'), weatherForCity });
  const shopper = await user({ city: 'Bengaluru', budget: 300, allergens: ['peanut'] });
  const events = await shopper.send('Suggest a meal for now');
  const offer = events.find((event) => event.type === 'suggestions');
  assert.equal(offer?.weatherSource, 'met-norway');
  assert.match(text(events), /hourly forecast for Bengaluru is about 24°C/);
  assert.match(text(events), /rainy weather/);
  assert(offer.suggestions.every(({ veg_type, allergens, price_paise }) =>
    veg_type === 'veg' && !allergens.includes('peanut') && price_paise <= 30_000));
  assert.equal(requests[1].searchParams.get('lat'), '12.9716');
  assert.equal(requests[1].searchParams.get('lon'), '77.5946');
  assert.equal((await shopper.history()).turns.at(-1)?.weatherSource, 'met-norway');
  await shopper.send('Suggest a meal for now');
  assert.equal(requests.length, 2);
});

test('stale weather is ignored and meal ideas still return time-based picks', async (t) => {
  const weatherForCity = createWeatherLookup(async () => Response.json({
    current: { time: Math.floor(Date.now() / 1_000) - 6_000, temperature_2m: 36, weather_code: 0 },
  }));
  const { user } = await fixture(t, { orderClock: () => new Date('2026-12-23T03:00:00.000Z'), weatherForCity });
  const shopper = await user({ city: 'Bengaluru', budget: 300 });
  const events = await shopper.send('What should I eat now?');
  const offer = events.find((event) => event.type === 'suggestions');
  assert(offer?.suggestions.length);
  assert.equal(offer.weatherSource, undefined);
  assert.match(text(events), /breakfast/);
  assert.doesNotMatch(text(events), /36°C|hot weather/);
  assert.deepEqual((await shopper.cart()).items, []);
});

test('group links accept guest suggestions while only the host can add them and confirm the order', async (t) => {
  let now = Date.now();
  const { user, baseUrl, db } = await fixture(t, { orderClock: () => new Date(now) });
  const host = await user({ allergens: ['dairy'] });
  const friend = await user();
  await expectError(await fetch(`${baseUrl}/groups/host`), 401, 'AUTH_REQUIRED');
  await expectError(await post(baseUrl, '/groups/host', {}, host.headers), 409, 'GROUP_RESTAURANT_REQUIRED');
  await host.seedCart(1, 'D0084');
  const created = await post(baseUrl, '/groups/host', {}, host.headers);
  assert.equal(created.status, 200);
  const { group } = await created.json() as { group: GroupHostView };
  assert.equal(group.restaurant, 'Royal Corner 4');
  const shared = await fetch(`${baseUrl}/groups/${group.id}`);
  assert.equal(shared.status, 200);
  const menu = await shared.json() as GroupMenu;
  assert.deepEqual(Object.keys(menu).sort(), ['city', 'dishes', 'restaurant']);
  assert(menu.dishes.some(({ id }) => id === 'D0084'));
  assert(!menu.dishes.some(({ id }) => id === 'D0079'));
  const publicPath = `/groups/${group.id}/suggestions`;
  await expectError(await post(baseUrl, publicPath, { guestName: 'Anu', dishId: 'D0079', quantity: 1 }), 409, 'SUGGESTION_UNAVAILABLE');
  const added = await post(baseUrl, publicPath, { guestName: 'Anu', dishId: 'D0084', quantity: 1 });
  assert.equal(added.status, 201);
  assert.equal((await host.cart()).items[0].quantity, 1);
  const inbox = await fetch(`${baseUrl}/groups/host`, { headers: host.headers });
  const { group: current } = await inbox.json() as { group: GroupHostView };
  const suggestionId = current.suggestions[0]?.id;
  assert(suggestionId);
  const forbiddenClose = await fetch(`${baseUrl}/groups/host/${group.id}`, { method: 'DELETE', headers: friend.headers });
  await expectError(forbiddenClose, 404, 'GROUP_NOT_FOUND');
  const denied = await post(baseUrl, '/genie/chat', { text: 'Add', group_suggestion_id: suggestionId }, friend.headers);
  assert.match(await denied.text(), /group suggestion is unavailable/);
  assert.deepEqual((await friend.cart()).items, []);

  const review = await post(baseUrl, '/genie/chat', { text: 'Add suggestion', group_suggestion_id: suggestionId }, host.headers);
  const events = (await review.text()).trim().split('\n').map((line) => JSON.parse(line) as GenieEvent);
  const quote = preview(events);
  assert.equal(quote.items[0].quantity, 2);
  assert.equal(await db.order.count({ where: { userId: host.id } }), 0);
  assert(placed(await host.send('yes', quote.approval_id)));
  assert.equal(await db.order.count({ where: { userId: host.id } }), 1);

  now += 24 * 60 * 60 * 1_000;
  await expectError(await fetch(`${baseUrl}/groups/${group.id}`), 404, 'GROUP_NOT_FOUND');
  await expectError(await post(baseUrl, publicPath, { guestName: 'Anu', dishId: 'D0084', quantity: 1 }), 404, 'GROUP_NOT_FOUND');
});

test('closing a group link also invalidates suggestions already loaded by the host', async (t) => {
  const { user, baseUrl, db } = await fixture(t);
  const host = await user();
  await host.seedCart(1);
  const response = await post(baseUrl, '/groups/host', {}, host.headers);
  assert.equal(response.status, 200);
  const { group } = await response.json() as { group: GroupHostView };
  const suggested = await post(baseUrl, `/groups/${group.id}/suggestions`, { guestName: 'Mira', dishId: 'D0084', quantity: 2 });
  assert.equal(suggested.status, 201);
  const inbox = await fetch(`${baseUrl}/groups/host`, { headers: host.headers });
  assert.equal(inbox.status, 200);
  const { group: updated } = await inbox.json() as { group: GroupHostView };
  const suggestionId = updated.suggestions[0]?.id;
  assert(suggestionId);
  const before = await host.cart();
  assert.equal((await fetch(`${baseUrl}/groups/host/${group.id}`, { headers: host.headers, method: 'DELETE' })).status, 204);
  await expectError(await fetch(`${baseUrl}/groups/${group.id}`), 404, 'GROUP_NOT_FOUND');

  const retry = await post(baseUrl, '/genie/chat', { text: 'Add suggestion', group_suggestion_id: suggestionId }, host.headers);
  assert.equal(retry.status, 200);
  assert.match(await retry.text(), /group suggestion is unavailable/i);
  assert.deepEqual(await host.cart(), before);
  assert.equal(await db.order.count({ where: { userId: host.id } }), 0);
});

test('“My usual” ranks delivered dishes and previews the current price before approval', async (t) => {
  let now = Date.now();
  const { user, db } = await fixture(t, { orderClock: () => new Date(now) });
  const shopper = await user();

  for (const dish of ['D0084', 'D0084', 'D0079']) {
    await shopper.seedCart(1, dish);
    const quote = preview(await shopper.send('Review my cart'));
    assert(placed(await shopper.send('yes', quote.approval_id)));
    now += 120_000;
  }
  // Including either the cancelled or the in-flight order would make D0079 win the recency tie.
  for (const cancel of [true, false]) {
    await shopper.seedCart(1, 'D0079');
    const quote = preview(await shopper.send('Review my cart'));
    const result = placed(await shopper.send('yes', quote.approval_id));
    assert(result?.type === 'order');
    if (cancel) {
      assert((await shopper.send(`Cancel order ${result.order.id}`)).some((event) =>
        event.type === 'order' && event.order.status === 'CANCELLED'));
    }
  }

  const oldPrice = await db.dish.findUniqueOrThrow({ where: { id: 'D0084' }, select: { price: true } });
  try {
    await db.dish.update({ where: { id: 'D0084' }, data: { price: 248 } });
    const limited = await shopper.send('My usual under ₹230');
    assert(!used(limited, 'add_to_cart'));
    assert.deepEqual((await shopper.cart()).items, []);
    assert(!used(await shopper.send('my usual'), 'add_to_cart'));

    const offered = await shopper.send('Can I have my usual from Royal Corner 4 below ₹300');
    assert.match(text(offered), /2 of your delivered orders/);
    const quote = preview(offered);
    assert.equal(quote.items[0].dish_id, 'D0084');
    assert.equal(quote.total_paise, 24_800);
    assert(used(offered, 'get_menu') && used(offered, 'add_to_cart') && used(offered, 'preview_order'));
    assert(!used(offered, 'place_order'));

    const refreshed = preview(await shopper.send('my usual'));
    assert.equal(refreshed.items[0].quantity, 1);
    assert.notEqual(refreshed.approval_id, quote.approval_id);
    assert(!placed(await shopper.send('yes', quote.approval_id)));
    assert.equal(await db.order.count({ where: { userId: shopper.id } }), 5);
    assert(placed(await shopper.send('yes', refreshed.approval_id)));
    assert.equal(await db.order.count({ where: { userId: shopper.id } }), 6);
  } finally {
    await db.dish.update({ where: { id: 'D0084' }, data: oldPrice });
  }
});

test('“My usual” keeps history private and rechecks current restrictions and restaurant availability', async (t) => {
  let now = Date.now();
  const { user, db } = await fixture(t, { orderClock: () => new Date(now) });
  const shopper = await user();
  await shopper.seedCart(1, 'D0079');
  const quote = preview(await shopper.send('Review my cart'));
  assert(placed(await shopper.send('yes', quote.approval_id)));
  now += 120_000;

  const other = await user();
  const empty = await other.send('My usual');
  assert.match(text(empty), /couldn’t find a delivered order/);
  assert(!used(empty, 'get_menu'));
  assert.deepEqual((await other.cart()).items, []);

  await db.profile.update({ where: { userId: shopper.id }, data: { city: 'Chennai' } });
  const moved = await shopper.send('My usual');
  assert.match(text(moved), /in your current city/);
  assert(!used(moved, 'get_menu'));

  await db.profile.update({ where: { userId: shopper.id }, data: { city: 'Hyderabad', allergens: ['dairy'] } });
  const allergy = await shopper.send('My usual');
  assert(used(allergy, 'get_menu'));
  assert(!used(allergy, 'add_to_cart'));
  assert.deepEqual((await shopper.cart()).items, []);

  await db.profile.update({ where: { userId: shopper.id }, data: { allergens: [] } });
  const restaurant = await db.restaurant.findUniqueOrThrow({ where: { id: 'R004' }, select: { isOpen: true } });
  try {
    await db.restaurant.update({ where: { id: 'R004' }, data: { isOpen: false } });
    const closed = await shopper.send('My usual');
    assert.match(text(closed), /currently closed/);
    assert(!used(closed, 'add_to_cart'));
  } finally {
    await db.restaurant.update({ where: { id: 'R004' }, data: restaurant });
  }

  const originalDish = await db.dish.findUniqueOrThrow({ where: { id: 'D0079' }, select: { vegType: true } });
  try {
    await db.dish.update({ where: { id: 'D0079' }, data: { vegType: 'nonveg' } });
    const diet = await shopper.send('My usual');
    assert(used(diet, 'get_menu'));
    assert(!used(diet, 'add_to_cart'));
    assert.deepEqual((await shopper.cart()).items, []);
    assert.equal(await db.order.count({ where: { userId: shopper.id } }), 1);
  } finally {
    await db.dish.update({ where: { id: 'D0079' }, data: originalDish });
  }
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
  const firstReply = events.find((event) => event.type === 'delta');
  assert.equal(firstReply?.sentAt, new Date(now).toISOString());
  assert.equal(firstReply?.replyAt, new Date(now).toISOString());
  assert.equal(before.turns[0].sentAt, firstReply?.sentAt);
  assert.equal(before.turns[0].replyAt, firstReply?.replyAt);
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

test('a Hinglish approval with an edit creates a new preview without placing the order', async (t) => {
  const { user, db } = await fixture(t);
  const owner = await user();
  await owner.seedCart(1);
  const original = preview(await owner.send('Review my cart'));
  const edit = await owner.send('Haan, lekin do kar do', original.approval_id);
  const replacement = preview(edit);
  assert.equal(replacement.items[0].quantity, 2);
  assert.notEqual(replacement.approval_id, original.approval_id);
  assert(!used(edit, 'place_order'));
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 0);
  assert(!placed(await owner.send('haan', original.approval_id)));
  assert(placed(await owner.send('haan, confirm karo', replacement.approval_id)));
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

test('choosing multiple portions keeps the original budget and requires checkout approval', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ budget: 800 });
  const search = 'Show me Veg Dum Biryani from Royal Corner 4';
  const offer = await shopper.send(`${search} under ₹300`);
  assert(offer.some((event) => event.type === 'suggestions'));
  const rejected = await shopper.send('Add option 1 quantity 2');
  assert.match(text(rejected), /cart total.*limit/i);
  assert.deepEqual((await shopper.cart()).items, []);

  const choices = (await shopper.send(`${search} under ₹800`)).find((event) => event.type === 'suggestions');
  assert(choices);
  const [dish] = choices.suggestions;
  const added = await shopper.send('Add option 1 quantity 2');
  const quote = preview(added);
  assert.equal(quote.items[0].dish_id, dish.dish_id);
  assert.equal(quote.items[0].quantity, 2);
  assert.equal(quote.total_paise, dish.price_paise * 2);
  assert(!placed(added));
  assert(placed(await shopper.send('yes', quote.approval_id)));

  const requested = await shopper.send('I want 2 Veg Dum Biryani from Royal Corner 4 under ₹800');
  assert.equal(requested.find((event) => event.type === 'suggestions')?.suggestions[0].quantity, 2);
  assert.equal(preview(await shopper.send('Add option 1')).items[0].quantity, 2);
});

test('same-named menu options retain their own prep time and rating in chat and history', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ diet: 'nonveg', allergens: ['tree_nut'] });
  const events = await shopper.send('Show me top 3 Chettinad Chicken from Dosa Darbar 58 under ₹500');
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

test('a broad request shows one dish and “one more” preserves the original search', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ allergens: ['egg', 'peanuts'] });
  const emptyCart = await shopper.cart();
  const events = await shopper.send('I want spicy food under ₹500');
  const options = events.find((event) => event.type === 'suggestions');
  assert(options && options.suggestions.length === 1, JSON.stringify(events));
  const [first] = options.suggestions;
  assert(!events.some((event) => event.type === 'tool' && ['add_to_cart', 'preview_order'].includes(event.name)));
  assert.deepEqual(await shopper.cart(), emptyCart);

  assert(!placed(await shopper.send('yes')));
  assert.deepEqual(await shopper.cart(), emptyCart);
  const another = await shopper.send('one more');
  const next = another.find((event) => event.type === 'suggestions')?.suggestions;
  assert(next && next.length === 1, text(another));
  assert.equal(next[0].position, 2);
  assert.notEqual(next[0].dish_id, first.dish_id);
  assert(first.rating! >= next[0].rating!);
  assert([first, next[0]].every((dish) => dish.price_paise < 50_000 && dish.spice_level >= 3
    && dish.veg_type === 'veg' && !dish.allergens.some((allergen) => ['egg', 'peanut'].includes(allergen))));
  assert.deepEqual(await shopper.cart(), emptyCart);
  assert.deepEqual((await shopper.history()).turns.at(-1)?.suggestions, next);
  const selected = await shopper.send('Add it');
  assert(used(selected, 'add_to_cart'));
  assert(!placed(selected));
  const quote = preview(selected);
  assert.equal(quote.items[0].dish_id, next[0].dish_id);
  assert.equal((await shopper.cart()).constraints.max_total_paise, 49_999);
  assert(placed(await shopper.send('yes', quote.approval_id)));
});

test('Genie recommends one eligible dish while browsing and previews a delegated choice', async (t) => {
  const { user, db } = await fixture(t);
  const shopper = await user({ allergens: ['peanut'] });
  const catalogue = await db.dish.findMany({
    where: { restaurant: { city: 'Hyderabad', isOpen: true },
      name: { contains: 'biryani', mode: 'insensitive' }, vegType: 'veg', price: { lt: 300 } },
    select: { price: true, rating: true, allergens: true },
  });
  const eligible = catalogue.filter(({ allergens }) => !allergens.includes('peanut'));
  assert(eligible.length >= 3);

  const browsed = await shopper.send('I want a best biryani under Rs 300');
  const offer = browsed.find((event) => event.type === 'suggestions');
  assert(offer && offer.suggestions.length === 1, text(browsed));
  const [recommended] = offer.suggestions;
  assert.equal(recommended.recommendation, 'rating');
  assert.equal(recommended.rating, Math.max(...eligible.map(({ rating }) => rating)));
  assert(offer.suggestions.every(({ name, veg_type, price_paise, allergens }) => /biryani/i.test(name)
    && veg_type === 'veg' && price_paise < 30_000 && !allergens.includes('peanut')));
  assert.deepEqual((await shopper.history()).turns.at(-1)?.suggestions, offer.suggestions);
  assert.deepEqual((await shopper.cart()).items, []);
  assert(!used(browsed, 'add_to_cart'));

  for (const count of [3, 4]) {
    const ranked = await shopper.send(`I want top ${count} biryani under ₹300`);
    const dishes = ranked.find((event) => event.type === 'suggestions')?.suggestions;
    assert(dishes && dishes.length === count, text(ranked));
    assert.equal(dishes[0].dish_id, recommended.dish_id);
    assert(dishes.slice(1).every(({ recommendation }) => recommendation === undefined));
    assert.deepEqual(dishes.map(({ position }) => position), Array.from({ length: count }, (_, index) => index + 1));
    assert.deepEqual((await shopper.cart()).items, []);
    if (count === 4) {
      const choice = preview(await shopper.send('Add option 4'));
      assert.equal(choice.items[0].dish_id, dishes[3].dish_id);
      await shopper.send('Clear my cart');
    }
  }

  const byDelivery = await shopper.send('Show me the fastest delivery for veg biryani under ₹300');
  const fastest = byDelivery.find((event) => event.type === 'suggestions')?.suggestions;
  const earliestDelivery = fastest?.[0]?.eta_minutes;
  assert(fastest && earliestDelivery != null, text(byDelivery));
  assert.equal(fastest[0].recommendation, 'delivery');
  assert(fastest.every(({ eta_minutes }) => eta_minutes !== null && eta_minutes >= earliestDelivery));
  assert.deepEqual((await shopper.cart()).items, []);

  const delegated = await shopper.send('Pick the cheapest veg biryani under ₹300 for me');
  const quote = preview(delegated);
  assert.equal(quote.items.length, 1);
  assert.equal(quote.total_paise, Math.min(...eligible.map(({ price }) => price)) * 100);
  assert.match(text(delegated), /Lowest-priced match/i);
  assert(!placed(delegated));
  assert(placed(await shopper.send('yes', quote.approval_id)));
});

test('ranked dish descriptions and listing commands leave the cart empty', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user();
  for (const [message, count, name, budget] of [
    ['Show me top 4 paneer dishes under ₹500, no peanuts', 4, /paneer/i, 50_000],
    ['List 4 paneer dishes under ₹500, no peanuts', 4, /paneer/i, 50_000],
    ['Show me 3 dosas under ₹300, no peanuts', 3, /dosa/i, 30_000],
  ] as const) {
    const result = await shopper.send(message);
    const cards = result.find((event) => event.type === 'suggestions')?.suggestions;
    assert.equal(cards?.length, count, text(result));
    assert(cards?.every((dish) => name.test(dish.name) && dish.price_paise < budget && !dish.allergens.includes('peanut')));
    assert(!used(result, 'add_to_cart'));
    assert.deepEqual((await shopper.cart()).items, []);
  }
});

test('a request for another dish keeps the original search and applies stricter limits', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user();
  const first = await shopper.send('I want the best dosa under ₹400, no peanuts');
  const original = first.find((event) => event.type === 'suggestions')?.suggestions[0];
  assert(original, text(first));
  const followUp = await shopper.send('Show another dosa under ₹300, no eggs');
  const next = followUp.find((event) => event.type === 'suggestions')?.suggestions[0];
  assert(next, text(followUp));
  assert.notEqual(next.dish_id, original.dish_id);
  assert.match(next.name, /dosa/i);
  assert(next.price_paise < 30_000 && !next.allergens.some((value) => value === 'egg' || value === 'peanut'));
  const quote = preview(await shopper.send('Add option #2'));
  assert.equal(quote.items[0].dish_id, next.dish_id);
  const cart = await shopper.cart();
  assert.equal(cart.constraints.max_total_paise, 29_999);
  assert.deepEqual(new Set(cart.constraints.exclude_allergens), new Set(['egg', 'peanut']));
});

test('Genie explains why a full cart budget blocks more recommendations', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user();
  await shopper.seedCart(1, 'D0079');
  const before = await shopper.cart();
  const message = 'I want a best biryani under Rs 300';
  const blocked = await shopper.send(message);
  assert.match(text(blocked), /cart already has ₹286 of food from Royal Corner 4.*₹13\.99 left.*clear your cart/i);
  assert(!blocked.some((event) => event.type === 'suggestions'));
  assert(!used(blocked, 'add_to_cart'));
  assert.deepEqual(await shopper.cart(), before);

  await shopper.send('Clear my cart');
  const browsed = await shopper.send(message);
  assert(browsed.some((event) => event.type === 'suggestions' && event.suggestions.length > 0), text(browsed));
  assert.deepEqual((await shopper.cart()).items, []);
});

test('Genie separates Rs budgets, spice preferences and meal descriptions from dish names', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ diet: 'nonveg', allergens: ['peanuts'] });
  const vegetarian = await user({ allergens: ['peanuts'] });
  const requests = [
    { account: shopper, message: 'I want chicken under Rs 300', budget: 300, name: /chicken/i },
    { account: vegetarian, message: 'any dish under 300 most spicy', budget: 300, spice: 5 },
    { account: vegetarian, message: 'any dish under 1000 more spicy', budget: 1_000, spice: 5 },
    { account: shopper, message: 'simple veg biryani under 500', budget: 500, name: /biryani/i },
  ];
  for (const { account, message, budget, name, spice } of requests) {
    const response = await account.send(message);
    const offer = response.find((event) => event.type === 'suggestions');
    assert(offer?.suggestions.length, text(response));
    for (const dish of offer.suggestions) {
      assert(dish.price_paise < budget * 100);
      assert(!dish.allergens.includes('peanut'));
      if (name) assert.match(dish.name, name);
      if (spice !== undefined) assert.equal(dish.spice_level, spice);
      if (message.includes('veg biryani') || account === vegetarian) assert.equal(dish.veg_type, 'veg');
    }
    assert(!used(response, 'add_to_cart'));
    assert(!used(response, 'place_order'));
    assert.deepEqual((await account.cart()).items, []);
  }
  const selected = await shopper.send('Add option 1');
  const quote = preview(selected);
  assert(quote.total_paise < 50_000);
  assert.equal(quote.approval_step, 'first');
  assert(!placed(selected));
});

test('natural delivery, spice and allergy wording keeps every selected dish within the request', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ city: 'Bengaluru' });
  const response = await shopper.send('No peanuts please, show top 2 dosa not too spicy delivered within 30 mins under ₹400');
  const offer = response.find((event) => event.type === 'suggestions');
  assert(offer && offer.suggestions.length >= 2, text(response));
  assert(offer.suggestions.every(({ name, eta_minutes, spice_level, price_paise, allergens }) =>
    /dosa/i.test(name) && eta_minutes !== null && eta_minutes <= 30 && spice_level <= 2 && price_paise < 40_000
    && !allergens.includes('peanut')));
  assert.deepEqual((await shopper.cart()).items, []);

  const selected = await shopper.send('Add the second one');
  assert.equal(preview(selected).items[0].dish_id, offer.suggestions[1].dish_id);
  assert(!placed(selected));
  assert.deepEqual((await shopper.cart()).constraints, {
    max_total_paise: 39_999, max_eta_minutes: 30, diet: null, exclude_allergens: ['peanut'],
  });
});

test('sweet and desert search desserts and respect strict and inclusive budgets', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user({ city: 'Bengaluru' });
  const typo = await shopper.send('i want desert under 1000');
  const desserts = typo.find((event) => event.type === 'suggestions');
  assert(desserts?.suggestions.length, text(typo));
  assert(desserts.suggestions.every(({ name, price_paise }) =>
    /brownie|gulab jamun|rasmalai|custard|chikki/i.test(name) && price_paise < 100_000));
  assert.deepEqual((await shopper.cart()).items, []);

  const hyderabad = await user({ city: 'Hyderabad' });
  const unavailable = await hyderabad.send('i want desert under 1000');
  assert.match(text(unavailable), /couldn’t find an available dessert/i);
  assert(!used(unavailable, 'add_to_cart'));

  const noMatch = await shopper.send('I want simple sweet under Rs 100');
  assert.match(text(noMatch), /couldn’t find an available dessert/i);
  assert(!noMatch.some((event) => event.type === 'suggestions'));
  assert(!used(noMatch, 'add_to_cart'));

  const atLimit = await shopper.send('I want a plain dessert for ₹100 or less');
  const offer = atLimit.find((event) => event.type === 'suggestions');
  assert(offer?.suggestions.length, text(atLimit));
  assert(offer.suggestions.every(({ name, price_paise }) => /brownie|gulab jamun|rasmalai|custard|chikki/i.test(name)
    && price_paise === 10_000));
  assert.deepEqual((await shopper.cart()).items, []);
});

test('an unverified allergen in a comma-separated list blocks ordering', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user();
  const response = await shopper.send('Order dosa under ₹500, hold the peanuts, sesame');
  assert.match(text(response), /catalogue cannot verify one of your allergens/i);
  assert(!response.some((event) => event.type === 'suggestions' || event.type === 'order'));
  assert(!used(response, 'add_to_cart'));
  assert.deepEqual((await shopper.cart()).items, []);
});

test('a quantity request with a tighter budget cannot change the cart past that budget', async (t) => {
  const { user } = await fixture(t);
  const shopper = await user();
  await shopper.seedCart(1);
  const initial = preview(await shopper.send('Review my cart'));
  const overBudget = await shopper.send('Make it two under ₹400', initial.approval_id);
  assert.match(text(overBudget), /total is ₹456\.00 and your limit is ₹399\.99/i);
  assert(!overBudget.some((event) => event.type === 'preview' && event.preview));
  assert.equal((await shopper.cart()).items[0].quantity, 1);
  assert(!placed(await shopper.send('yes', initial.approval_id)));
  const replacement = preview(await shopper.send('Make it 2 please'));
  assert.equal(replacement.items[0].quantity, 2);
  assert.notEqual(replacement.approval_id, initial.approval_id);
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

test('the configured interpreter recovers unfamiliar wording after a local miss without adding a dish', async (t) => {
  const requests: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const model = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ message: { tool_calls: [{ function: {
        name: 'interpret_food_request',
        arguments: JSON.stringify({
          action: 'add', query: 'Veg Dum Biryani', cuisine: 'Desserts', preferences: { max_total_paise: 100_000 },
        }),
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
  assert.equal(requests.length, 0);

  const first = await shopper.send('Order briyany under ₹300, no peanuts');
  const offer = first.find((event) => event.type === 'suggestions');
  assert(offer?.suggestions.length, text(first));
  assert(offer.suggestions.every(({ name, price_paise, allergens }) =>
    /Veg Dum Biryani/i.test(name) && price_paise < 30_000 && !allergens.includes('peanut')));
  assert(!used(first, 'add_to_cart'));
  assert.deepEqual((await shopper.cart()).items, []);
  assert.deepEqual(first.at(-1), { type: 'done', usage: { input_tokens: 120, output_tokens: 18 } });
  assert.deepEqual(requests[0].messages.filter(({ role }) => role === 'user').map(({ content }) => content),
    ['Order briyany under ₹300, no peanuts']);

  const selection = await shopper.send('Add option 1');
  const quote = preview(selection);
  assert(quote.total_paise < 30_000);
  assert.equal(quote.items[0].dish_id, offer.suggestions[0].dish_id);
  assert.deepEqual((await shopper.cart()).constraints.exclude_allergens, ['peanut']);
  assert.equal(await db.order.count({ where: { userId: shopper.id } }), 0);
  assert(placed(await shopper.send('yes', quote.approval_id)));
  assert.equal(requests.length, 1);
});
