import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import type { AccountSession } from '../accounts/sessions.js';
import { orderView } from '../commerce/order-simulator.js';

const recentOrderLimit = 50;

export type UsualDish = {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  count: number;
};

export async function findUsualDish(db: PrismaClient, user: AccountSession['user'], now: Date, restaurant?: string) {
  const orders = await db.order.findMany({
    where: {
      userId: user.id, cancelledAt: null,
      receipt: { path: ['delivery_city'], equals: user.profile.city },
    },
    orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
    take: recentOrderLimit,
  });
  const dishes = new Map<string, UsualDish>();
  for (const record of orders) {
    const order = orderView(record, now);
    if (order.status !== 'DELIVERED') continue;
    if (restaurant && !order.restaurant.name.toLowerCase().includes(restaurant.toLowerCase())) continue;
    for (const item of order.items) {
      const previous = dishes.get(item.dish_id);
      if (previous) {
        previous.count += 1;
      } else {
        dishes.set(item.dish_id, {
          dishId: item.dish_id, dishName: item.name, restaurantId: order.restaurant.id,
          restaurantName: order.restaurant.name, count: 1,
        });
      }
    }
  }
  // Keep the most recently ordered dish first when counts tie.
  return [...dishes.values()].sort((a, b) => b.count - a.count)[0];
}
