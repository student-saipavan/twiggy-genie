import express from 'express';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '../../../src/generated/prisma/client.js';
import type { GroupHostView, GroupMenu } from '../../../src/group-orders.js';
import { accountSelect, accountView } from '../accounts/sessions.js';
import { viewCart } from '../commerce/cart.js';
import { getMenu } from '../commerce/catalogue.js';
import type { OrderClock } from '../commerce/orders.js';
import { accepted, ApiError, apiErrors, authenticated, jsonBody, noStore, requestLimit, requireJson, requireOrigin } from '../http.js';

const invitationId = z.uuidv4();
const expiresAfterMs = 24 * 60 * 60 * 1_000;
const maxSuggestions = 50;
const suggestionInput = z.strictObject({
  dishId: z.string().regex(/^D\d{4}$/),
  guestName: z.string().trim().min(1).max(40),
  quantity: z.int().min(1).max(20),
});
const hostSelect = {
  id: true, expiresAt: true, restaurant: { select: { name: true } },
  suggestions: {
    select: { id: true, guestName: true, quantity: true, dish: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.GroupInviteSelect;

function hostView(group: Prisma.GroupInviteGetPayload<{ select: typeof hostSelect }>): GroupHostView {
  return {
    id: group.id, restaurant: group.restaurant.name, expiresAt: group.expiresAt.toISOString(),
    suggestions: group.suggestions.map(({ dish, ...entry }) => ({ ...entry, dish: dish.name })),
  };
}

function unavailable() {
  return new ApiError(404, 'GROUP_NOT_FOUND', 'This group link is closed or expired.');
}

export async function ownedGroupSuggestion(db: PrismaClient, id: string, userId: string, now: Date) {
  return db.groupSuggestion.findFirst({
    where: { id, invite: { hostId: userId, expiresAt: { gt: now } } },
    select: { dishId: true, quantity: true, invite: { select: { restaurantId: true } } },
  });
}

export function groupRoutes(db: PrismaClient, webOrigins: readonly string[], clock: OrderClock) {
  const router = express.Router();
  const requireWebOrigin = requireOrigin(webOrigins);
  router.use(noStore);

  async function menuFor(id: string): Promise<GroupMenu> {
    const group = await db.groupInvite.findFirst({
      where: { id, expiresAt: { gt: clock() } },
      select: { restaurantId: true, host: { select: accountSelect } },
    });
    if (!group) throw unavailable();
    const menu = await getMenu(db, { kind: 'web', user: accountView(group.host) }, group.restaurantId, {});
    if (!menu.restaurant.is_open) throw new ApiError(409, 'RESTAURANT_CLOSED', 'This restaurant is closed.');
    return {
      restaurant: menu.restaurant.name, city: menu.restaurant.city,
      dishes: menu.dishes.map(({ id, name, price_paise: pricePaise, allergens, veg_type }) => ({
        id, name, pricePaise, allergens: veg_type === 'egg' ? [...new Set([...allergens, 'egg'])] : allergens,
      })),
    };
  }

  router.get('/host', async (request, response) => {
    const { user } = await authenticated(db, request);
    const group = await db.groupInvite.findFirst({ where: { hostId: user.id, expiresAt: { gt: clock() } }, select: hostSelect });
    response.json({ group: group ? hostView(group) : null });
  });

  router.post('/host', requireWebOrigin, requireJson, jsonBody, async (request, response) => {
    const session = await authenticated(db, request);
    accepted(z.strictObject({}), request.body);
    const hostId = session.user.id;
    const now = clock();
    const existing = await db.groupInvite.findFirst({ where: { hostId, expiresAt: { gt: now } }, select: hostSelect });
    if (existing) { response.json({ group: hostView(existing) }); return; }

    const cart = await viewCart(db, session);
    const restaurant = cart.restaurant;
    if (!restaurant?.is_open || restaurant.city !== session.user.profile.city) {
      throw new ApiError(409, 'GROUP_RESTAURANT_REQUIRED', 'Add a dish from an open restaurant in your city to start a group order.');
    }
    const group = await db.$transaction(async (tx) => {
      await tx.groupInvite.deleteMany({ where: { hostId, expiresAt: { lte: now } } });
      await tx.groupInvite.createMany({
        data: { hostId, restaurantId: restaurant.id, expiresAt: new Date(now.getTime() + expiresAfterMs) },
        skipDuplicates: true,
      });
      return tx.groupInvite.findUniqueOrThrow({ where: { hostId }, select: hostSelect });
    });
    response.json({ group: hostView(group) });
  });

  router.delete('/host/:id', requireWebOrigin, async (request, response) => {
    const { user } = await authenticated(db, request);
    const id = accepted(invitationId, request.params.id);
    const removed = await db.groupInvite.deleteMany({ where: { id, hostId: user.id } });
    if (!removed.count) throw unavailable();
    response.status(204).end();
  });

  router.get('/:id', requestLimit(60_000, 90), async (request, response) => {
    response.json(await menuFor(accepted(invitationId, request.params.id)));
  });

  router.post('/:id/suggestions', requestLimit(60_000, 15), requireWebOrigin, requireJson, jsonBody, async (request, response) => {
    const id = accepted(invitationId, request.params.id);
    const suggestion = accepted(suggestionInput, request.body);
    const menu = await menuFor(id);
    if (!menu.dishes.some(({ id }) => id === suggestion.dishId)) {
      throw new ApiError(409, 'SUGGESTION_UNAVAILABLE', 'This dish is no longer available for the group. Refresh the menu.');
    }
    await db.$transaction(async (tx) => {
      const where = { id, expiresAt: { gt: clock() } };
      const updated = await tx.groupInvite.updateMany({
        where: { ...where, suggestionCount: { lt: maxSuggestions } },
        data: { suggestionCount: { increment: 1 } },
      });
      if (!updated.count) {
        const active = await tx.groupInvite.findFirst({ where, select: { id: true } });
        if (!active) throw unavailable();
        throw new ApiError(409, 'GROUP_FULL', 'This group has reached its suggestion limit.');
      }
      await tx.groupSuggestion.create({ data: { ...suggestion, inviteId: id } });
    });
    response.status(201).json({ suggested: true });
  });

  router.use(apiErrors('GROUP_UNAVAILABLE', 'The group order service is unavailable. Try again.'));
  return router;
}
