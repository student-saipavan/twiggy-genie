import express from 'express';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '../../../src/generated/prisma/client.js';
import type { AdminOrders } from '../../../src/admin.js';
import { cities } from '../../../src/profile-options.js';
import { verifyPassword } from '../accounts/passwords.js';
import { createSessionToken, hashSessionToken, readSessionCookie } from '../accounts/sessions.js';
import { loginSchema } from '../accounts/validation.js';
import { restaurantId } from '../commerce/inputs.js';
import { orderView } from '../commerce/order-simulator.js';
import type { OrderClock } from '../commerce/orders.js';
import { accepted, ApiError, apiErrors, jsonBody, noStore, requestLimit, requireJson, requireOrigin } from '../http.js';

const adminCookie = 'twiggy_admin_session';
const sessionAge = 8 * 60 * 60 * 1_000;
const ordersPerPage = 20;
const restaurantQuery = z.strictObject({ city: z.enum(cities).optional() });
const orderQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(1_000_000).default(1) });
const updateRestaurant = z.strictObject({ isOpen: z.boolean() });
const restaurantSelect = { id: true, name: true, city: true, cuisine: true, isOpen: true } satisfies Prisma.RestaurantSelect;

export function adminRoutes(db: PrismaClient, config: { secureCookies: boolean; webOrigins: readonly string[]; clock: OrderClock }) {
  const router = express.Router();
  const cookieOptions = { httpOnly: true, secure: config.secureCookies, sameSite: 'strict', path: '/api/admin' } as const;
  const write = [requireOrigin(config.webOrigins), requireJson, jsonBody] as const;
  router.use(noStore);

  router.post('/auth/login', requestLimit(15 * 60_000, 20), ...write, async (request, response) => {
    const { email, password } = accepted(loginSchema, request.body);
    const admin = await db.admin.findUnique({ where: { email } });
    if (!(await verifyPassword(password, admin?.passwordHash)) || !admin) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Admin email or password is incorrect.');
    }

    const { token, tokenHash } = createSessionToken();
    const previous = readSessionCookie(request, adminCookie);
    await db.$transaction(async (tx) => {
      if (previous) await tx.adminSession.deleteMany({ where: { tokenHash: hashSessionToken(previous) } });
      await tx.adminSession.create({ data: { tokenHash, adminId: admin.id, expiresAt: new Date(Date.now() + sessionAge) } });
    });
    response.cookie(adminCookie, token, { ...cookieOptions, maxAge: sessionAge });
    response.json({ admin: { email: admin.email } });
  });

  router.post('/auth/logout', ...write, async (request, response) => {
    const token = readSessionCookie(request, adminCookie);
    if (token) await db.adminSession.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
    response.clearCookie(adminCookie, cookieOptions);
    response.status(204).end();
  });

  router.use(async (request, response, next) => {
    const token = readSessionCookie(request, adminCookie);
    const session = token ? await db.adminSession.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: { admin: { select: { email: true } }, expiresAt: true },
    }) : null;
    if (!session || session.expiresAt <= new Date()) throw new ApiError(401, 'ADMIN_AUTH_REQUIRED', 'Sign in as an admin to continue.');
    response.locals.admin = session.admin;
    next();
  });

  router.get('/session', (_request, response) => {
    response.json({ admin: response.locals.admin });
  });

  router.get('/restaurants', async (request, response) => {
    const { city } = accepted(restaurantQuery, request.query);
    const restaurants = await db.restaurant.findMany({
      where: { city }, select: restaurantSelect, orderBy: [{ city: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
    response.json({ restaurants });
  });

  router.patch('/restaurants/:id', ...write, async (request, response) => {
    const id = accepted(restaurantId, request.params.id);
    const data = accepted(updateRestaurant, request.body);
    const [restaurant] = await db.restaurant.updateManyAndReturn({ where: { id }, data, select: restaurantSelect });
    if (!restaurant) throw new ApiError(404, 'RESTAURANT_NOT_FOUND', 'No restaurant with that ID was found.');
    response.json({ restaurant });
  });

  router.get('/orders', async (request, response) => {
    const { page } = accepted(orderQuery, request.query);
    const records = await db.order.findMany({
      orderBy: [{ placedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * ordersPerPage, take: ordersPerPage + 1,
    });
    const now = config.clock();
    const orders = records.slice(0, ordersPerPage).map((record) => {
      const { id, restaurant, delivery_city, total_paise, status, placed_at, items } = orderView(record, now);
      return { id, restaurant, delivery_city, total_paise, status, placed_at, items: items.map(({ name, quantity }) => ({ name, quantity })) };
    });
    response.json({ orders, hasMore: records.length > ordersPerPage } satisfies AdminOrders);
  });

  router.use(apiErrors('ADMIN_UNAVAILABLE', 'The admin service is unavailable. Try again.'));
  return router;
}
