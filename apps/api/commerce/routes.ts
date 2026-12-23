import express from 'express';
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import { accepted, apiErrors, authenticated, jsonBody, noStore, requireJson, requireOrigin } from '../http.js';
import { changeCart, viewCart } from './cart.js';
import { getMenu, searchRestaurants } from './catalogue.js';
import { cartInput, menuInput, restaurantId, searchInput } from './inputs.js';

export function commerceRoutes(db: PrismaClient, webOrigins: readonly string[]) {
  const router = express.Router();
  router.use(['/restaurants', '/cart'], noStore);

  router.get('/restaurants', async (request, response) => {
    response.json(await searchRestaurants(db, await authenticated(db, request), accepted(searchInput, request.query)));
  });
  router.get('/restaurants/:id/menu', async (request, response) => {
    response.json(await getMenu(db, await authenticated(db, request), accepted(restaurantId, request.params.id), accepted(menuInput, request.query)));
  });
  router.get('/cart', async (request, response) => {
    response.json(await viewCart(db, await authenticated(db, request)));
  });
  router.post('/cart/items', requireOrigin(webOrigins), requireJson, jsonBody, async (request, response) => {
    response.json(await changeCart(db, await authenticated(db, request), accepted(cartInput, request.body)));
  });

  router.use(apiErrors('COMMERCE_UNAVAILABLE', 'Twiggy commerce is unavailable. Try again.'));
  return router;
}
