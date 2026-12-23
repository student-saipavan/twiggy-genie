import type { Order } from '../../../src/generated/prisma/client.js';
import { receiptSchema } from './order-quote.js';

export const preparingAfterMs = 10_000;

export function orderView(order: Order, now: Date) {
  const receipt = receiptSchema.parse(order.receipt);
  const preparationMs = Math.max(5_000, receipt.prep_minutes * 1_000);
  const travelMs = Math.max(5_000, (receipt.travel_minutes ?? 20) * 1_000);
  const outForDeliveryAfterMs = preparingAfterMs + preparationMs;
  const schedule = [
    { status: 'PLACED', afterMs: 0 },
    { status: 'ACCEPTED', afterMs: 5_000 },
    { status: 'PREPARING', afterMs: preparingAfterMs },
    { status: 'OUT_FOR_DELIVERY', afterMs: outForDeliveryAfterMs },
    { status: 'DELIVERED', afterMs: outForDeliveryAfterMs + travelMs },
  ] as const;
  const placedMs = order.placedAt.getTime();
  const elapsedMs = Math.max(0, (order.cancelledAt ?? now).getTime() - placedMs);
  const reached = schedule.filter(({ afterMs }) => afterMs <= elapsedMs);
  const history = reached.map(({ status, afterMs }) => ({ status, at: new Date(placedMs + afterMs).toISOString() }));
  const status = order.cancelledAt ? 'CANCELLED' as const : reached[reached.length - 1].status;

  return {
    id: order.id,
    ...receipt,
    status,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    can_cancel: status === 'PLACED' || status === 'ACCEPTED',
    history: order.cancelledAt ? [...history, { status: 'CANCELLED' as const, at: order.cancelledAt.toISOString() }] : history,
  };
}
