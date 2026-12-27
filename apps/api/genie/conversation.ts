import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '../../../src/generated/prisma/client.js';
import type { GenieHistory, GenieTurn } from '../../../src/genie-events.js';
import type { AccountSession } from '../accounts/sessions.js';
import { orderView } from '../commerce/order-simulator.js';
import { readOrderPreview, type OrderClock } from '../commerce/orders.js';
import { ApiError } from '../http.js';
import { foodRequest, maxRecommendations } from './intent.js';
import { restaurantId } from '../commerce/inputs.js';
import { cities } from '../../../src/profile-options.js';

const offerDishId = z.string().regex(/^D\d{4}$/);

const conversationSchema = z.strictObject({
  pending: z.strictObject({
    approvalId: z.uuidv4(),
    confirmationId: z.uuidv4(),
    expiresAt: z.iso.datetime(),
  }).optional(),
  options: z.strictObject({
    ids: z.array(offerDishId).max(maxRecommendations), food: foodRequest,
    remaining: z.array(z.strictObject({ id: offerDishId, restaurantId })).max(2).optional(),
    city: z.enum(cities).optional(),
    focusId: offerDishId.optional(),
  }).optional(),
  pendingSearchBudgetPaise: foodRequest.shape.max_total_paise,
  lastOrderId: z.uuidv4().optional(),
});

export type GenieConversation = z.output<typeof conversationSchema>;

export async function conversationHistory(db: PrismaClient, session: AccountSession, clock: OrderClock): Promise<GenieHistory> {
  const userId = session.user.id;
  const record = await db.$transaction((tx) => tx.genieConversation.findUnique({
    where: { userId },
    select: { context: true, leaseExpiresAt: true, turns: { orderBy: { id: 'asc' }, select: { id: true, content: true } } },
  }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (!record) return { turns: [], preview: null, busy: false };
  if (record.leaseExpiresAt && record.leaseExpiresAt > new Date()) return { turns: [], preview: null, busy: true };

  const turns = record.turns.map(({ id, content }) => ({ ...(content as GenieTurn), id }));
  const orderIds = [...new Set(turns.flatMap(({ order }) => order ? [order.id] : []))];
  const legacyDishIds = [...new Set(turns.flatMap(({ suggestions }) => (suggestions ?? [])
    .filter(({ prep_minutes, rating }) => prep_minutes === undefined || rating === undefined)
    .map(({ dish_id }) => dish_id)))];
  const { pending } = conversationSchema.parse(record.context);
  const [orders, activePreview, legacyDishes] = await Promise.all([
    orderIds.length ? db.order.findMany({ where: { id: { in: orderIds }, userId } }) : [],
    pending && Date.parse(pending.expiresAt) > clock().getTime() ? readOrderPreview(db, session, pending.confirmationId, clock) : null,
    legacyDishIds.length ? db.dish.findMany({
      where: { id: { in: legacyDishIds } }, select: { id: true, prepMinutes: true, rating: true },
    }) : [],
  ]);
  const now = clock();
  const latestOrders = new Map(orders.map((order) => [order.id, orderView(order, now)]));
  const legacyDetails = new Map(legacyDishes.map((dish) => [dish.id, dish]));
  for (const turn of turns) {
    if (turn.order) turn.order = latestOrders.get(turn.order.id) ?? turn.order;
    if (turn.suggestions && legacyDetails.size) {
      turn.suggestions = turn.suggestions.map((suggestion) => {
        const dish = legacyDetails.get(suggestion.dish_id);
        if (!dish) return suggestion;
        return { ...suggestion, prep_minutes: suggestion.prep_minutes ?? dish.prepMinutes, rating: suggestion.rating ?? dish.rating };
      });
    }
  }
  if (activePreview && pending) {
    const { confirmation_id: _confirmationId, ...preview } = activePreview.preview;
    return { turns, preview: { ...preview, approval_id: pending.approvalId, approval_step: activePreview.secondApproval ? 'second' : 'first' }, busy: false };
  }
  return { turns, preview: null, busy: false };
}

export async function claimConversation(db: PrismaClient, { id: userId, email }: AccountSession['user']) {
  await db.genieConversation.createMany({ data: { userId }, skipDuplicates: true });
  const now = new Date();
  const leaseId = randomUUID();
  const [record] = await db.genieConversation.updateManyAndReturn({
    where: { userId, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
    data: { leaseId, leaseExpiresAt: new Date(now.getTime() + 90_000) },
  });
  if (!record) throw new ApiError(409, 'GENIE_BUSY', 'Genie is finishing another message for this account. Try again in a moment.');
  const state = conversationSchema.parse(record.context);

  return {
    state,
    async release(turn: GenieTurn) {
      await db.$transaction(async (tx) => {
        const released = await tx.genieConversation.updateMany({
          where: { userId, leaseId },
          data: { context: conversationSchema.parse(state), leaseId: null, leaseExpiresAt: null },
        });
        if (!released.count) throw new ApiError(409, 'GENIE_BUSY', 'This conversation changed. Refresh it before trying again.');
        await tx.genieTurn.create({ data: { userId, content: turn } });
        if (email) await tx.userActivity.create({ data: { userId, type: 'GENIE_MESSAGE' } });
      });
    },
  };
}
