import type { GenieOrder } from './genie-events.js';
import type { McpOutcome, McpToolName, SessionKind, UserActivityType } from './generated/prisma/enums.js';

export type AdminAccount = { email: string };

export type AdminRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  isOpen: boolean;
};

export type AdminRestaurants = { restaurants: AdminRestaurant[]; hasMore: boolean };

export type AdminCustomerRef = { id: string; email: string };

export type AdminOrder = Pick<GenieOrder, 'id' | 'restaurant' | 'delivery_city' | 'total_paise' | 'status' | 'placed_at'> & {
  items: Pick<GenieOrder['items'][number], 'name' | 'quantity'>[];
  customer: AdminCustomerRef | null;
};

export type AdminOrders = { orders: AdminOrder[]; hasMore: boolean };

export type AdminOrderDetails = Omit<AdminOrder, 'items'> & Pick<GenieOrder, 'history'> & {
  items: Pick<GenieOrder['items'][number], 'dish_id' | 'name' | 'quantity' | 'unit_price_paise' | 'line_total_paise'>[];
};

export type AdminCustomer = AdminCustomerRef & { city: string | null };
export type AdminCustomers = { customers: AdminCustomer[]; hasMore: boolean };
export type AdminActivity = {
  events: { id: number; type: UserActivityType; occurredAt: string; orderId: string | null }[];
  hasMore: boolean;
};

export type AdminMcpAccount = {
  id: string;
  email: string | null;
  city: string | null;
  callCount: number;
};

export type AdminMcpAccounts = { accounts: AdminMcpAccount[]; hasMore: boolean };

export type AdminMcpActivity = {
  events: {
    id: number;
    tool: McpToolName;
    sessionKind: SessionKind;
    outcome: McpOutcome;
    resultCode: string | null;
    orderId: string | null;
    durationMs: number;
    occurredAt: string;
  }[];
  hasMore: boolean;
};
