import type { GenieOrder } from './genie-events.js';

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
