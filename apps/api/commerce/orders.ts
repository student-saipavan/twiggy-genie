import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '../../../src/generated/prisma/client.js';
import type { AccountSession } from '../accounts/sessions.js';
import { ApiError } from '../http.js';
import { clearCheckedOutCart, readCartSnapshot } from './cart.js';
import { quoteCart, quoteSchema } from './order-quote.js';
import { orderView, preparingAfterMs } from './order-simulator.js';

const confirmationLifetimeMs = 5 * 60_000;
const secondApprovalAbovePaise = 200_000;

export type OrderClock = () => Date;
export const orderId = z.uuidv4();
export const previewInput = z.strictObject({ expected_version: z.int().min(0).optional() });
export const placeInput = z.strictObject({ confirmation_id: z.uuidv4() });
export const cancelInput = z.strictObject({});

type Quote = ReturnType<typeof quoteCart>;
type Confirmation = { id: string; expiresAt: Date; cartVersion: number; secondApproval: boolean };

function confirmationView(confirmation: Confirmation, quote: Quote) {
  return {
    ...quote.receipt,
    confirmation_id: confirmation.id,
    expires_at: confirmation.expiresAt.toISOString(),
    cart_version: confirmation.cartVersion,
    requires_second_confirmation: !confirmation.secondApproval && quote.receipt.total_paise > secondApprovalAbovePaise,
  };
}

function staleConfirmation() {
  return new ApiError(409, 'CONFIRMATION_STALE', 'Your cart or checkout details changed. Review a fresh preview.');
}

async function recheckQuote(db: Prisma.TransactionClient, session: AccountSession, confirmation: { cartVersion: number; quote: Prisma.JsonValue }) {
  const cart = await readCartSnapshot(db, session);
  if (cart.view.version !== confirmation.cartVersion) throw staleConfirmation();
  const quote = quoteCart(cart);
  if (!isDeepStrictEqual(quoteSchema.parse(confirmation.quote), quote)) throw staleConfirmation();
  return quote;
}

export async function previewOrder(db: PrismaClient, session: AccountSession, input: z.output<typeof previewInput>, clock: OrderClock) {
  return db.$transaction(async (tx) => {
    const cart = await readCartSnapshot(tx, session);
    if (input.expected_version !== undefined && input.expected_version !== cart.view.version) {
      throw new ApiError(409, 'CART_CHANGED', 'Your cart changed. View the latest cart before previewing again.');
    }
    const quote = quoteCart(cart);
    const saved = await tx.orderConfirmation.create({
      data: {
        userId: session.user.id, cartVersion: cart.view.version, quote,
        expiresAt: new Date(clock().getTime() + confirmationLifetimeMs),
      },
    });
    return confirmationView(saved, quote);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function readOrderPreview(db: PrismaClient, session: AccountSession, id: string, clock: OrderClock) {
  try {
    return await db.$transaction(async (tx) => {
      const confirmation = await tx.orderConfirmation.findUnique({ where: { id, userId: session.user.id } });
      if (!confirmation || confirmation.expiresAt <= clock()) return null;
      const quote = await recheckQuote(tx, session, confirmation);
      if (confirmation.expiresAt <= clock()) return null;
      return { preview: confirmationView(confirmation, quote), secondApproval: confirmation.secondApproval };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export async function placeOrder(db: PrismaClient, session: AccountSession, input: z.output<typeof placeInput>, clock: OrderClock) {
  const userId = session.user.id;
  try {
    return await db.$transaction(async (tx) => {
      const where = { id: input.confirmation_id, userId };
      const confirmation = await tx.orderConfirmation.findUnique({ where });
      if (!confirmation) throw new ApiError(409, 'CONFIRMATION_INVALID', 'Review a new preview to get a valid confirmation ID.');
      const expired = new ApiError(409, 'CONFIRMATION_EXPIRED', 'Your preview expired. Review a fresh preview.');
      if (confirmation.expiresAt <= clock()) throw expired;

      const quote = await recheckQuote(tx, session, confirmation);
      const now = clock();
      if (confirmation.expiresAt <= now) throw expired;

      if (quote.receipt.total_paise > secondApprovalAbovePaise && !confirmation.secondApproval) {
        const next = await tx.orderConfirmation.update({ where, data: { id: randomUUID(), secondApproval: true } });
        return { outcome: 'second_confirmation_required' as const, ...confirmationView(next, quote) };
      }

      await clearCheckedOutCart(tx, userId, confirmation.cartVersion);
      await tx.orderConfirmation.delete({ where });
      const order = await tx.order.create({ data: { userId, receipt: quote.receipt, placedAt: now } });
      if (session.user.email) {
        await tx.userActivity.create({ data: { userId, type: 'ORDER_PLACED', occurredAt: now, orderId: order.id } });
      }
      return { outcome: 'placed' as const, order: orderView(order, now) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw staleConfirmation();
    throw error;
  }
}

async function ownedOrder(db: Prisma.TransactionClient, userId: string, id: string) {
  const order = await db.order.findUnique({ where: { id, userId } });
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'No order with that ID was found.');
  return order;
}

export async function trackOrder(db: PrismaClient, session: AccountSession, id: string, clock: OrderClock) {
  const order = await ownedOrder(db, session.user.id, id);
  return orderView(order, clock());
}

export async function cancelOrder(db: PrismaClient, session: AccountSession, id: string, clock: OrderClock) {
  const userId = session.user.id;
  const now = clock();
  return db.$transaction(async (tx) => {
    const [cancelled] = await tx.order.updateManyAndReturn({
      where: { id, userId, cancelledAt: null, placedAt: { gt: new Date(now.getTime() - preparingAfterMs), lte: now } },
      data: { cancelledAt: now },
    });
    const order = cancelled ?? await ownedOrder(tx, userId, id);
    if (!order.cancelledAt) {
      throw new ApiError(409, 'ORDER_NOT_CANCELLABLE', 'This order can no longer be cancelled because preparation has started.');
    }
    if (cancelled && session.user.email) {
      await tx.userActivity.create({ data: { userId, type: 'ORDER_CANCELLED', occurredAt: now, orderId: id } });
    }
    return orderView(order, now);
  });
}
