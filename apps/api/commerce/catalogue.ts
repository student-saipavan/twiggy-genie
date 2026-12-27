import type { Prisma, PrismaClient } from '../../../src/generated/prisma/client.js';
import { compareDishes } from '../../../src/dish-ranking.js';
import type { AccountSession } from '../accounts/sessions.js';
import { ApiError } from '../http.js';
import { deliveryLocation, estimateDelivery, estimateTravel, type Travel } from './eta.js';
import type { MenuInput, SearchInput } from './inputs.js';
import { checkFood, restrictionsFor, unverifiedAllergens } from './policy.js';

export const restaurantSelect = {
  id: true, name: true, city: true, cuisine: true, rating: true,
  lat: true, lng: true, openHours: true, isOpen: true, priceBand: true,
} satisfies Prisma.RestaurantSelect;

export const dishSelect = {
  id: true, restaurantId: true, name: true, vegType: true, jainFriendly: true,
  spiceLevel: true, allergens: true, price: true, prepMinutes: true, rating: true,
} satisfies Prisma.DishSelect;

type Restaurant = Prisma.RestaurantGetPayload<{ select: typeof restaurantSelect }>;
type Dish = Prisma.DishGetPayload<{ select: typeof dishSelect }>;

export function restaurantView(restaurant: Restaurant, travel: Travel) {
  return {
    id: restaurant.id, name: restaurant.name, city: restaurant.city, cuisine: restaurant.cuisine, rating: restaurant.rating,
    is_open: restaurant.isOpen, open_hours: restaurant.openHours, price_band: restaurant.priceBand,
    distance_km: travel?.distance_km ?? null, travel_minutes: travel?.travel_minutes ?? null,
  };
}

export function dishView(dish: Dish, travel: Travel) {
  return {
    id: dish.id, restaurant_id: dish.restaurantId, name: dish.name, veg_type: dish.vegType, jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel, allergens: dish.allergens, price: dish.price, price_paise: dish.price * 100,
    prep_minutes: dish.prepMinutes, eta_minutes: estimateDelivery(dish.prepMinutes, travel), rating: dish.rating,
  };
}

export function missingDeliveryLocation() {
  return new ApiError(409, 'DELIVERY_LOCATION_REQUIRED', 'Add a delivery pin in your profile to use a delivery time limit.');
}

function matchingDishes(
  restaurant: Restaurant & { dishes: Dish[] },
  travel: Travel,
  filters: MenuInput,
  restrictions: ReturnType<typeof restrictionsFor>,
) {
  const query = filters.query?.toLowerCase();
  const dishQuery = filters.dish_query?.toLowerCase();
  const restaurantMatches = query && restaurant.name.toLowerCase().includes(query);
  return restaurant.dishes.filter((dish) => {
    if (checkFood(dish, restrictions)) return false;
    if ((filters.veg && dish.vegType !== 'veg') || (filters.veg_type && dish.vegType !== filters.veg_type)) return false;
    if (filters.jain_friendly && (dish.vegType !== 'veg' || !dish.jainFriendly)) return false;
    const name = dish.name.toLowerCase();
    if (dishQuery && !name.includes(dishQuery)) return false;
    if (query && !restaurantMatches && !name.includes(query)) return false;
    if (dish.price < (filters.min_price ?? 0) || dish.price > (filters.max_price ?? Infinity)) return false;
    if (dish.spiceLevel < (filters.min_spice_level ?? 0) || dish.spiceLevel > (filters.max_spice_level ?? 5)) return false;
    if (dish.rating < (filters.min_rating ?? 0)) return false;
    const eta = estimateDelivery(dish.prepMinutes, travel);
    return filters.max_eta_minutes === undefined || (eta !== null && eta <= filters.max_eta_minutes);
  });
}

function criteria(session: AccountSession, filters: MenuInput) {
  const location = deliveryLocation(session.user.profile, session.kind === 'eval');
  if (!location && filters.max_eta_minutes !== undefined) throw missingDeliveryLocation();
  const restrictions = restrictionsFor(session.user.profile, filters.diet, filters.exclude_allergens);
  const unverified = unverifiedAllergens(restrictions.allergens);
  if (unverified) throw unverified;
  return { location, restrictions };
}

export async function searchRestaurants(db: PrismaClient, session: AccountSession, filters: SearchInput) {
  const { location, restrictions } = criteria(session, filters);
  const priority = filters.rank_dishes_by;
  if (priority === 'delivery' && !location) throw missingDeliveryLocation();
  const restaurants = await db.restaurant.findMany({
    where: {
      city: session.user.profile.city,
      ...(filters.cuisine && { cuisine: { equals: filters.cuisine, mode: 'insensitive' } }),
      ...(filters.open_only && { isOpen: true }),
      ...(filters.min_rating !== undefined && { rating: { gte: filters.min_rating } }),
    },
    select: { ...restaurantSelect, dishes: { select: dishSelect } },
    orderBy: [{ rating: 'desc' }, { id: 'asc' }],
  });

  const matches = restaurants.flatMap((restaurant) => {
    const travel = estimateTravel(restaurant, location);
    const dishes = matchingDishes(restaurant, travel, { ...filters, min_rating: undefined }, restrictions);
    if (dishes.length === 0) return [];
    const price = Math.min(...dishes.map((dish) => dish.price));
    const etas = dishes.flatMap((dish) => estimateDelivery(dish.prepMinutes, travel) ?? []);
    const result = {
      ...restaurantView(restaurant, travel),
      matching_dishes: dishes.length,
      from_price: price,
      fastest_eta_minutes: etas.length ? Math.min(...etas) : null,
      within_default_budget: price <= session.user.profile.budget,
    };
    const best = priority ? dishes.map((dish) => dishView(dish, travel))
      .reduce((best, dish) => compareDishes(dish, best, priority) < 0 ? dish : best) : undefined;
    return [{ result, best }];
  });

  matches.sort(({ result: a, best: bestA }, { result: b, best: bestB }) =>
    (priority && bestA && bestB ? compareDishes(bestA, bestB, priority) : 0)
    || Number(b.within_default_budget) - Number(a.within_default_budget) || b.rating - a.rating || a.id.localeCompare(b.id));
  return { city: session.user.profile.city, eta_source: location?.source ?? null, count: matches.length,
    restaurants: matches.slice(0, filters.limit).map(({ result }) => result) };
}

export async function getMenu(db: PrismaClient, session: AccountSession, id: string, filters: MenuInput) {
  const { location, restrictions } = criteria(session, filters);
  const restaurant = await db.restaurant.findFirst({
    where: { id, city: session.user.profile.city },
    select: { ...restaurantSelect, dishes: { select: dishSelect, orderBy: { id: 'asc' } } },
  });
  if (!restaurant) throw new ApiError(404, 'RESTAURANT_NOT_FOUND', 'No restaurant with that ID was found in your city.');
  const travel = estimateTravel(restaurant, location);
  return {
    restaurant: restaurantView(restaurant, travel), eta_source: location?.source ?? null,
    dishes: matchingDishes(restaurant, travel, filters, restrictions).map((dish) => dishView(dish, travel)),
  };
}
