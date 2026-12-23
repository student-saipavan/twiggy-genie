import express from 'express';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import { accepted, apiErrors, authenticated, jsonBody, noStore, requireJson, requireOrigin } from '../http.js';
import { changeCart, viewCart } from './cart.js';
import { getMenu, searchRestaurants } from './catalogue.js';
import { cartInput, menuInput, restaurantId, searchInput } from './inputs.js';
import { cancelInput, cancelOrder, orderId, placeInput, placeOrder, previewInput, previewOrder, trackOrder, type OrderClock } from './orders.js';

export function commerceRoutes(db: PrismaClient, webOrigins: readonly string[], orderClock: OrderClock = () => new Date()) {
  const router = express.Router();
  const write = [requireOrigin(webOrigins), requireJson, jsonBody] as const;
  router.use(['/restaurants', '/cart', '/orders'], noStore);

  router.get('/restaurants', async (request, response) => {
    response.json(await searchRestaurants(db, await authenticated(db, request), accepted(searchInput, request.query)));
  });
  router.get('/restaurants/:id/menu', async (request, response) => {
    response.json(await getMenu(db, await authenticated(db, request), accepted(restaurantId, request.params.id), accepted(menuInput, request.query)));
  });
  router.get('/cart', async (request, response) => {
    response.json(await viewCart(db, await authenticated(db, request)));
  });
  router.post('/cart/items', ...write, async (request, response) => {
    response.json(await changeCart(db, await authenticated(db, request), accepted(cartInput, request.body)));
  });
  router.post('/orders/preview', ...write, async (request, response) => {
    response.json(await previewOrder(db, await authenticated(db, request), accepted(previewInput, request.body), orderClock));
  });
  router.post('/orders', ...write, async (request, response) => {
    const result = await placeOrder(db, await authenticated(db, request), accepted(placeInput, request.body), orderClock);
    response.status(result.outcome === 'placed' ? 201 : 200).json(result);
  });
  router.get('/orders/:id', async (request, response) => {
    response.json(await trackOrder(db, await authenticated(db, request), accepted(orderId, request.params.id), orderClock));
  });
  router.post('/orders/:id/cancel', ...write, async (request, response) => {
    const session = await authenticated(db, request);
    const id = accepted(orderId, request.params.id);
    accepted(cancelInput, request.body);
    response.json(await cancelOrder(db, session, id, orderClock));
  });

  router.use(apiErrors('COMMERCE_UNAVAILABLE', 'Twiggy commerce is unavailable. Try again.'));
  return router;
}
