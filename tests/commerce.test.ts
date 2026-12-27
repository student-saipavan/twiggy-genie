import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { viewCart } from '../apps/api/commerce/cart.js';
import type { getMenu, searchRestaurants } from '../apps/api/commerce/catalogue.js';
import type { AccountView } from '../src/profile-options.js';
import { expectError, post, withServer } from './support/api.js';

type Cart = Awaited<ReturnType<typeof viewCart>>;
type Menu = Awaited<ReturnType<typeof getMenu>>;
type Search = Awaited<ReturnType<typeof searchRestaurants>>;

async function success<T>(response: Response, status = 200): Promise<T> {
  const body = await response.json();
  assert.equal(response.status, status, body.error?.message);
  return body as T;
}

async function fixture(t: TestContext) {
  const { db, baseUrl, close } = await withServer();
  const ids: string[] = [];
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: ids } } }); }
    finally { await close(); }
  });

  async function evaluator(overrides: object = {}) {
    const response = await post(baseUrl, '/eval/token', { city: 'Hyderabad', diet: 'veg', allergens: ['peanuts'], budget: 150, ...overrides });
    const { token } = await success<{ token: string }>(response);
    const headers = { Authorization: `Bearer ${token}` };
    const { user } = await success<{ user: AccountView }>(await fetch(`${baseUrl}/profile`, { headers }));
    ids.push(user.id);
    return headers;
  }

  return { baseUrl, ids, evaluator };
}

test('catalogue applies combined cuisine, price, diet, rating, spice and delivery filters to the seeded menu', async (t) => {
  const { baseUrl, evaluator } = await fixture(t);
  const headers = await evaluator();
  const get = (path: string) => fetch(`${baseUrl}${path}`, { headers });
  await expectError(await fetch(`${baseUrl}/restaurants`), 401, 'AUTH_REQUIRED');

  const menu = await success<Menu>(await get('/restaurants/R004/menu'));
  assert.equal(menu.restaurant.name, 'Royal Corner 4');
  assert.equal(menu.eta_source, 'city_anchor');
  assert(menu.restaurant.travel_minutes !== null && menu.restaurant.travel_minutes > 3);
  assert(!('description' in menu.restaurant));
  assert(menu.dishes.length > 0 && menu.dishes.every((item) => item.veg_type === 'veg' && !item.allergens.includes('peanut')));
  for (const dish of menu.dishes) assert.equal(dish.eta_minutes, dish.prep_minutes + menu.restaurant.travel_minutes);

  const filter = `cuisine=biryani&veg=true&min_rating=4&min_spice_level=3&query=Royal%20Corner%204&max_price=228`;
  const eligible = await success<Search>(await get(`/restaurants?${filter}&max_eta_minutes=${menu.restaurant.travel_minutes + 15}`));
  assert.deepEqual(eligible.restaurants.map(({ id }) => id), ['R004']);
  assert.equal(eligible.restaurants[0].from_price, 228);
  assert.equal(eligible.restaurants[0].within_default_budget, false);
  assert(!('description' in eligible.restaurants[0]));
  const split = await success<Search>(await get(`/restaurants?${filter}&max_eta_minutes=${menu.restaurant.travel_minutes + 10}`));
  assert.equal(split.count, 0, 'one dish must meet both price and ETA, even when another is faster');

  const closed = await success<Menu>(await get('/restaurants/R052/menu'));
  assert.equal(closed.restaurant.is_open, false);
  assert.equal((await success<Search>(await get('/restaurants?query=Urban%20Junction%2052'))).count, 0);
  assert.equal((await success<Search>(await get('/restaurants?query=Urban%20Junction%2052&open_only=false'))).count, 1);
  await expectError(await get('/restaurants/R001/menu'), 404, 'RESTAURANT_NOT_FOUND');
  await expectError(await get('/restaurants?min_price=500&max_price=100'), 400, 'INVALID_INPUT');
  await expectError(await get('/restaurants?exclude_allergens=sesame'), 409, 'ALLERGEN_UNVERIFIED');

  const jain = await evaluator({ diet: 'jain' });
  const jainMenu = await success<Menu>(await fetch(`${baseUrl}/restaurants/R004/menu`, { headers: jain }));
  assert.deepEqual(jainMenu.dishes, []);
});

test('a registered account needs a pin for ETA and an address change invalidates the previous pin', async (t) => {
  const { baseUrl, ids } = await fixture(t);
  const response = await post(baseUrl, '/auth/signup', {
    email: `eta-${randomUUID()}@example.test`, password: 'testing-registered-profile-2026',
    profile: { address: '1 Sample Street', city: 'Hyderabad', diet: 'veg', allergens: [], budget: 500 },
  });
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert(cookie);
  ids.push((await success<{ user: AccountView }>(response, 201)).user.id);
  const get = (path: string) => fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
  const patch = (data: object) => fetch(`${baseUrl}/profile`, {
    method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });

  assert.equal((await success<Menu>(await get('/restaurants/R004/menu'))).eta_source, null);
  await expectError(await get('/restaurants?max_eta_minutes=30'), 409, 'DELIVERY_LOCATION_REQUIRED');
  const pin = { lat: 17.33595, lng: 78.45687 };
  const saved = await success<{ user: AccountView }>(await patch({ delivery_location: pin }));
  assert.deepEqual(saved.user.profile.delivery_location, pin);
  const menu = await success<Menu>(await get('/restaurants/R004/menu?query=Veg%20Dum%20Biryani'));
  assert.equal(menu.eta_source, 'profile_pin');
  assert.equal(menu.restaurant.distance_km, 0);
  assert.equal(menu.restaurant.travel_minutes, 3);
  assert.equal(menu.dishes.find(({ id }) => id === 'D0084')?.eta_minutes, 18);

  const moved = await success<{ user: AccountView }>(await patch({ address: '2 Different Road', delivery_location: pin }));
  assert.equal(moved.user.profile.delivery_location, undefined);
  await expectError(await get('/restaurants?max_eta_minutes=30'), 409, 'DELIVERY_LOCATION_REQUIRED');
});

test('cart edits enforce direct-ID guards, keep rejected edits atomic, and isolate users', async (t) => {
  const { baseUrl, evaluator } = await fixture(t);
  const headers = await evaluator({ allergens: ['milk'] });
  const other = await evaluator();
  const edit = (input: object) => post(baseUrl, '/cart/items', input, headers);
  const cart = async (owner = headers) => success<Cart>(await fetch(`${baseUrl}/cart`, { headers: owner }));

  await expectError(await edit({ dish_id: 'D0077' }), 409, 'DIET_CONFLICT');
  await expectError(await edit({ dish_id: 'D0079' }), 409, 'ALLERGEN_CONFLICT');
  await expectError(await edit({ dish_id: 'D1278' }), 409, 'RESTAURANT_CLOSED');
  await expectError(await edit({ dish_id: 'D0001' }), 409, 'RESTAURANT_OUTSIDE_CITY');
  assert.equal((await cart()).version, 0);

  const menu = await success<Menu>(await fetch(`${baseUrl}/restaurants/R004/menu`, { headers }));
  const max_eta_minutes = menu.dishes.find(({ id }) => id === 'D0084')?.eta_minutes;
  assert(max_eta_minutes);
  const initial = await success<Cart>(await edit({ dish_id: 'D0084', expected_version: 0, constraints: { max_total_paise: 45_000, max_eta_minutes } }));
  assert.equal(initial.total_paise, 22_800);
  assert.equal(initial.version, 1);
  await expectError(await edit({ operation: 'set_quantity', dish_id: 'D0084', quantity: 2, constraints: { max_total_paise: 99_000 } }), 409, 'BUDGET_EXCEEDED');
  assert.deepEqual(await cart(), initial);
  await expectError(await edit({ operation: 'replace', dish_id: 'D0084', replacement_dish_id: 'D0085' }), 409, 'ETA_EXCEEDED');
  assert.deepEqual(await cart(), initial);
  assert.deepEqual((await cart(other)).items, []);
  await expectError(await post(baseUrl, '/cart/items', { operation: 'remove', dish_id: 'D0084' }, other), 404, 'ITEM_NOT_IN_CART');

  const updated = await success<Cart>(await edit({ operation: 'set_constraints', expected_version: initial.version, constraints: { max_total_paise: 50_000, max_eta_minutes: null } }));
  await expectError(await edit({ operation: 'remove', dish_id: 'D0084', expected_version: initial.version }), 409, 'CART_CHANGED');
  const replaced = await success<Cart>(await edit({ operation: 'replace', dish_id: 'D0084', replacement_dish_id: 'D0085', expected_version: updated.version }));
  assert.deepEqual(replaced.items.map(({ dish }) => dish.id), ['D0085']);
  const doubled = await success<Cart>(await edit({ operation: 'set_quantity', dish_id: 'D0085', quantity: 2 }));
  assert.equal(doubled.total_paise, 45_600);
  assert.equal(doubled.constraints.max_total_paise, 50_000);
  const empty = await success<Cart>(await edit({ operation: 'set_quantity', dish_id: 'D0085', quantity: 0 }));
  assert.equal(empty.total_paise, 0);
  assert.equal(empty.constraints.max_total_paise, 50_000);
  const reset = await success<Cart>(await edit({ operation: 'start_new' }));
  assert.equal(reset.constraints.max_total_paise, null);
});

test('mixed-dish ETA uses the longest prep time plus one trip and rejects a tighter deadline atomically', async (t) => {
  const { baseUrl, evaluator } = await fixture(t);
  const headers = await evaluator();
  const edit = (data: object) => post(baseUrl, '/cart/items', data, headers);
  await success<Cart>(await edit({ dish_id: 'D0084', quantity: 2 }));
  const mixed = await success<Cart>(await edit({ dish_id: 'D0079' }));
  assert.equal(mixed.items.length, 2);
  assert.equal(mixed.total_paise, 74_200);
  const travel = mixed.restaurant?.travel_minutes;
  assert(travel);
  const longestPrep = Math.max(...mixed.items.map(({ dish }) => dish.prep_minutes));
  assert.equal(mixed.eta_minutes, longestPrep + travel);
  await expectError(await edit({ operation: 'set_constraints', constraints: { max_eta_minutes: longestPrep + travel - 1 } }),
    409, 'ETA_EXCEEDED');
  const saved = await success<Cart>(await fetch(`${baseUrl}/cart`, { headers }));
  assert.deepEqual(saved, mixed);
});

test('two requests against an empty cart version can add only one item', async (t) => {
  const { baseUrl, evaluator } = await fixture(t);
  const headers = await evaluator();
  const place = () => post(baseUrl, '/cart/items', { dish_id: 'D0084', expected_version: 0 }, headers);
  const results = await Promise.all([place(), place()]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  await expectError(results.find(({ status }) => status === 409)!, 409, 'CART_CHANGED');
  const cart = await success<Cart>(await fetch(`${baseUrl}/cart`, { headers }));
  assert.equal(cart.version, 1);
  assert.equal(cart.items[0].quantity, 1);
});
