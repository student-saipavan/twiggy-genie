import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { viewCart } from '../apps/api/commerce/cart.js';
import type { placeOrder, previewOrder, trackOrder } from '../apps/api/commerce/orders.js';
import { expectError, post, withServer } from './support/api.js';

type Cart = Awaited<ReturnType<typeof viewCart>>;
type Preview = Awaited<ReturnType<typeof previewOrder>>;
type Order = Awaited<ReturnType<typeof trackOrder>>;
type Checkout = Awaited<ReturnType<typeof placeOrder>>;
type Placed = Extract<Checkout, { outcome: 'placed' }>;
type SecondApproval = Extract<Checkout, { outcome: 'second_confirmation_required' }>;

async function success<T>(response: Response, status = 200): Promise<T> {
  const body = await response.json();
  assert.equal(response.status, status, body.error?.message);
  return body as T;
}

async function fixture(t: TestContext) {
  let elapsed = 0;
  const startedAt = Date.now();
  const { db, baseUrl, close } = await withServer({ orderClock: () => new Date(startedAt + elapsed) });
  const ids: string[] = [];
  const temporaryRestaurantId = 'R999';
  const temporaryDishId = 'D9999';
  let createdCatalogueFixture = false;

  t.after(async () => {
    try {
      await db.user.deleteMany({ where: { id: { in: ids } } });
      if (createdCatalogueFixture) {
        await db.dish.delete({ where: { id: temporaryDishId } });
        await db.restaurant.delete({ where: { id: temporaryRestaurantId } });
      }
    } finally {
      await close();
    }
  });

  async function user() {
    const { token } = await success<{ token: string }>(await post(baseUrl, '/eval/token', {
      diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad', budget: 500,
    }));
    const headers = { Authorization: `Bearer ${token}` };
    const { user: account } = await success<{ user: { id: string } }>(await fetch(`${baseUrl}/profile`, { headers }));
    const id = account.id;
    ids.push(id);

    return {
      id,
      get: (path: string) => fetch(`${baseUrl}${path}`, { headers }),
      post: (path: string, input: object = {}) => post(baseUrl, path, input, headers),
      updateProfile: (input: object) => fetch(`${baseUrl}/profile`, {
        method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      }),
    };
  }

  async function catalogueFixture() {
    await db.restaurant.create({ data: {
      id: temporaryRestaurantId, name: 'Checkout Test Kitchen', city: 'Hyderabad', cuisine: 'Indian', description: '',
      lat: 17.385, lng: 78.4867, rating: 4, openHours: '00:00-23:59', isOpen: true, priceBand: 2,
      dishes: { create: {
        id: temporaryDishId, name: 'Checkout Test Paneer', vegType: 'veg', jainFriendly: false,
        spiceLevel: 2, allergens: ['dairy'], price: 500, prepMinutes: 8, rating: 4,
      } },
    } });
    createdCatalogueFixture = true;
    return { restaurantId: temporaryRestaurantId, dish_id: temporaryDishId };
  }

  return { user, catalogueFixture, db, baseUrl, advance: (ms: number) => { elapsed += ms; } };
}

test('checkout rejects missing, unknown, expired, foreign, and stale confirmation IDs', async (t) => {
  const { user, advance, baseUrl } = await fixture(t);
  const owner = await user();
  const other = await user();

  await expectError(await post(baseUrl, '/orders/preview', {}), 401, 'AUTH_REQUIRED');
  await expectError(await owner.post('/orders/preview'), 409, 'CART_EMPTY');
  await expectError(await owner.post('/orders'), 400, 'INVALID_INPUT');
  await expectError(await owner.post('/orders', { confirmation_id: randomUUID() }), 409, 'CONFIRMATION_INVALID');

  const cart = await success<Cart>(await owner.post('/cart/items', { dish_id: 'D0084' }));
  await expectError(await owner.post('/orders/preview', { expected_version: 0 }), 409, 'CART_CHANGED');
  const preview = await success<Preview>(await owner.post('/orders/preview', { expected_version: cart.version }));
  assert.equal(preview.cart_version, cart.version);
  assert.equal(preview.total_paise, 22_800);
  assert.equal(preview.eta_minutes, cart.eta_minutes);
  assert.equal(preview.items[0].unit_price_paise, cart.items[0].dish.price_paise);
  await expectError(await other.post('/orders', { confirmation_id: preview.confirmation_id }), 409, 'CONFIRMATION_INVALID');
  advance(300_000);
  await expectError(await owner.post('/orders', { confirmation_id: preview.confirmation_id }), 409, 'CONFIRMATION_EXPIRED');

  const fresh = await success<Preview>(await owner.post('/orders/preview'));
  await success<Cart>(await owner.post('/cart/items', { operation: 'set_quantity', dish_id: 'D0084', quantity: 2 }));
  await expectError(await owner.post('/orders', { confirmation_id: fresh.confirmation_id }), 409, 'CONFIRMATION_STALE');
  const editedCart = await success<Cart>(await owner.get('/cart'));
  assert.equal(editedCart.items[0].quantity, 2);
});

test('checkout rechecks restaurant availability, food safety, price, budget, and delivery details', async (t) => {
  const { user, catalogueFixture, db } = await fixture(t);
  const { dish_id, restaurantId } = await catalogueFixture();
  const owner = await user();
  await success<Cart>(await owner.post('/cart/items', { dish_id, constraints: { max_total_paise: 55_000 } }));
  const preview = async () => success<Preview>(await owner.post('/orders/preview'));
  const first = await preview();
  const place = (confirmation = first) => owner.post('/orders', { confirmation_id: confirmation.confirmation_id });

  await db.restaurant.update({ where: { id: restaurantId }, data: { isOpen: false } });
  await expectError(await owner.post('/orders/preview'), 409, 'RESTAURANT_CLOSED');
  await expectError(await place(), 409, 'RESTAURANT_CLOSED');
  await db.restaurant.update({ where: { id: restaurantId }, data: { isOpen: true } });
  await success(await owner.updateProfile({ allergens: ['dairy'] }));
  await expectError(await place(), 409, 'ALLERGEN_CONFLICT');
  await success(await owner.updateProfile({ allergens: ['peanuts'], diet: 'jain' }));
  await expectError(await place(), 409, 'DIET_CONFLICT');
  await success(await owner.updateProfile({ diet: 'veg' }));

  await db.dish.update({ where: { id: dish_id }, data: { price: 600 } });
  await expectError(await place(), 409, 'BUDGET_EXCEEDED');
  await db.dish.update({ where: { id: dish_id }, data: { price: 510 } });
  await expectError(await place(), 409, 'CONFIRMATION_STALE');

  const repriced = await preview();
  await success(await owner.updateProfile({ delivery_location: { lat: 17.385, lng: 78.4867 } }));
  await expectError(await place(repriced), 409, 'CONFIRMATION_STALE');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 0);
  assert.equal((await success<Cart>(await owner.get('/cart'))).items.length, 1);
});

test('a total above ₹2,000 requires a distinct second approval, while exactly ₹2,000 does not', async (t) => {
  const { user, catalogueFixture, db, advance } = await fixture(t);
  const { dish_id } = await catalogueFixture();
  const owner = await user();
  const add = (quantity: number) => owner.post('/cart/items', { dish_id, quantity });
  const place = (confirmation_id: string) => owner.post('/orders', { confirmation_id });

  await success<Cart>(await add(4));
  const exact = await success<Preview>(await owner.post('/orders/preview'));
  assert.equal(exact.total_paise, 200_000);
  assert.equal(exact.requires_second_confirmation, false);
  assert.equal((await success<Placed>(await place(exact.confirmation_id), 201)).outcome, 'placed');

  await success<Cart>(await add(5));
  const first = await success<Preview>(await owner.post('/orders/preview'));
  assert.equal(first.requires_second_confirmation, true);
  const second = await success<SecondApproval>(await place(first.confirmation_id));
  assert.equal(second.outcome, 'second_confirmation_required');
  assert.equal(second.total_paise, 250_000);
  assert.equal(second.expires_at, first.expires_at);
  assert.notEqual(second.confirmation_id, first.confirmation_id);
  await expectError(await place(first.confirmation_id), 409, 'CONFIRMATION_INVALID');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 1);
  assert.equal((await success<Cart>(await owner.get('/cart'))).items[0].quantity, 5);

  advance(300_000);
  await expectError(await place(second.confirmation_id), 409, 'CONFIRMATION_EXPIRED');
  const retry = await success<Preview>(await owner.post('/orders/preview'));
  const final = await success<SecondApproval>(await place(retry.confirmation_id));
  assert.equal((await success<Placed>(await place(final.confirmation_id), 201)).order.total_paise, 250_000);
  await expectError(await place(final.confirmation_id), 409, 'CONFIRMATION_INVALID');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 2);
});

test('a high-value second approval retains the original preview expiry', async (t) => {
  const { user, advance, db } = await fixture(t);
  const owner = await user();
  await success<Cart>(await owner.post('/cart/items', { dish_id: 'D0084', quantity: 10 }));
  const original = await success<Preview>(await owner.post('/orders/preview'));
  advance(299_999);
  const second = await success<SecondApproval>(await owner.post('/orders', { confirmation_id: original.confirmation_id }));
  assert.equal(second.outcome, 'second_confirmation_required');
  assert.equal(second.expires_at, original.expires_at);
  advance(1);
  await expectError(await owner.post('/orders', { confirmation_id: second.confirmation_id }), 409, 'CONFIRMATION_EXPIRED');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 0);
  assert.equal((await success<Cart>(await owner.get('/cart'))).items[0].quantity, 10);
});

test('competing confirmations place at most one order, empty the cart, and track all stages', async (t) => {
  const { user, advance, db } = await fixture(t);
  const owner = await user();
  const other = await user();
  const cart = await success<Cart>(await owner.post('/cart/items', { dish_id: 'D0084', constraints: { max_total_paise: 30_000 } }));
  const first = await success<Preview>(await owner.post('/orders/preview'));
  const second = await success<Preview>(await owner.post('/orders/preview'));
  const responses = await Promise.all([first, second].map(({ confirmation_id }) => owner.post('/orders', { confirmation_id })));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
  const { order } = await success<Placed>(responses.find(({ status }) => status === 201)!, 201);
  await expectError(responses.find(({ status }) => status === 409)!, 409, 'CONFIRMATION_STALE');
  assert.equal(order.status, 'PLACED');
  assert.equal(await db.order.count({ where: { userId: owner.id } }), 1);

  const empty = await success<Cart>(await owner.get('/cart'));
  assert.equal(empty.version, cart.version + 1);
  assert.equal(empty.constraints.max_total_paise, null);
  assert.deepEqual(empty.items, []);
  const path = `/orders/${order.id}`;
  await expectError(await other.get(path), 404, 'ORDER_NOT_FOUND');
  await expectError(await other.post(`${path}/cancel`), 404, 'ORDER_NOT_FOUND');
  const track = async () => success<Order>(await owner.get(path));
  advance(5_000);
  assert.equal((await track()).status, 'ACCEPTED');
  advance(5_000);
  assert.equal((await track()).status, 'PREPARING');
  await expectError(await owner.post(`${path}/cancel`), 409, 'ORDER_NOT_CANCELLABLE');
  advance(order.prep_minutes * 1_000);
  assert.equal((await track()).status, 'OUT_FOR_DELIVERY');
  advance(Math.max(5, order.travel_minutes ?? 20) * 1_000);
  const delivered = await track();
  assert.equal(delivered.status, 'DELIVERED');
  assert.deepEqual(delivered.history.map(({ status }) => status), ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  assert.deepEqual(delivered.items, order.items);
});

test('cancellation before preparation is idempotent and stops simulated progress', async (t) => {
  const { user, advance } = await fixture(t);
  const owner = await user();
  await success<Cart>(await owner.post('/cart/items', { dish_id: 'D0084' }));
  const preview = await success<Preview>(await owner.post('/orders/preview'));
  const { order } = await success<Placed>(await owner.post('/orders', { confirmation_id: preview.confirmation_id }), 201);
  advance(7_000);
  const path = `/orders/${order.id}`;
  const cancelled = await success<Order>(await owner.post(`${path}/cancel`));
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.can_cancel, false);
  assert.deepEqual(cancelled.history.map(({ status }) => status), ['PLACED', 'ACCEPTED', 'CANCELLED']);
  advance(600_000);
  assert.deepEqual(await success<Order>(await owner.get(path)), cancelled);
  assert.deepEqual(await success<Order>(await owner.post(`${path}/cancel`)), cancelled);
});
