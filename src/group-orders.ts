export type GroupHostView = {
  id: string;
  restaurant: string;
  expiresAt: string;
  suggestions: { id: string; dish: string; guestName: string; quantity: number }[];
};

export type GroupMenu = {
  restaurant: string;
  city: string;
  dishes: { id: string; name: string; pricePaise: number; allergens: string[] }[];
};
