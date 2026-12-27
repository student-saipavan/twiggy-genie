export const dishPriorities = ['rating', 'delivery', 'price', 'spice'] as const;
export type DishPriority = typeof dishPriorities[number];

export const recommendationLabels: Record<DishPriority, string> = {
  rating: 'Highest-rated match',
  delivery: 'Fastest estimated delivery',
  price: 'Lowest-priced match',
  spice: 'Spiciest match',
};

type RankableDish = { rating?: number; eta_minutes: number | null; price_paise: number; spice_level: number };

export function compareDishes(a: RankableDish, b: RankableDish, priority: DishPriority) {
  const rating = (b.rating ?? 0) - (a.rating ?? 0);
  const delivery = (a.eta_minutes ?? Infinity) - (b.eta_minutes ?? Infinity);
  const price = a.price_paise - b.price_paise;
  const first = { rating, delivery, price, spice: b.spice_level - a.spice_level }[priority];
  return first || rating || delivery || price || 0;
}
