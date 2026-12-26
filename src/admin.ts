import type { GenieOrder } from './genie-events.js';
import type { UserActivityType } from './generated/prisma/enums.js';

export type AdminAccount = { email: string };

export type AdminRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
};

export type AdminOrder = Pick<GenieOrder, 'id' | 'restaurant' | 'delivery_city' | 'total_paise' | 'status' | 'placed_at'> & {
  items: Pick<GenieOrder['items'][number], 'name' | 'quantity'>[];
};

export type AdminOrders = { orders: AdminOrder[]; hasMore: boolean };

export type AdminCustomer = { id: string; email: string; city: string | null };
export type AdminCustomers = { customers: AdminCustomer[]; hasMore: boolean };
export type AdminActivity = {
  events: { id: number; type: UserActivityType; occurredAt: string; orderId: string | null }[];
  hasMore: boolean;
};
