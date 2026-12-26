import { Prisma, type Diet, type PrismaClient } from '../../../src/generated/prisma/client.js';
import { accountSelect, accountView, type AccountSession } from '../accounts/sessions.js';
import { ApiError } from '../http.js';
import { dishSelect, dishView, missingDeliveryLocation, restaurantSelect, restaurantView } from './catalogue.js';
import { deliveryLocation, estimateDelivery, estimateTravel } from './eta.js';
import type { CartInput } from './inputs.js';
import { checkFood, restrictionsFor } from './policy.js';

const cartDishSelect = { ...dishSelect, restaurant: { select: restaurantSelect } } satisfies Prisma.DishSelect;
const cartInclude = {
  items: { orderBy: { dishId: 'asc' }, include: { dish: { select: cartDishSelect } } },
} satisfies Prisma.CartInclude;

type CartRow = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
type Dish = Prisma.DishGetPayload<{ select: typeof cartDishSelect }>;
type CartLine = { dish: Dish; quantity: number };
type Constraints = { maxTotalPaise: number | null; maxEtaMinutes: number | null; requestedDiet: Diet | null; allergens: string[] };
type ConstraintPatch = { max_total_paise?: number | null; max_eta_minutes?: number | null; diet?: Diet | null; exclude_allergens?: string[] };

const openConstraints: Constraints = { maxTotalPaise: null, maxEtaMinutes: null, requestedDiet: null, allergens: [] };
const dietRank: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

function applyConstraints(current: Constraints, patch?: ConstraintPatch, allowLoosening = false): Constraints {
  if (!patch) return current;
  const cap = (next: number | null | undefined, previous: number | null) => {
    if (next === undefined) return previous;
    if (allowLoosening) return next;
    return next === null ? previous : Math.min(next, previous ?? next);
  };

  let requestedDiet = current.requestedDiet;
  if (patch.diet !== undefined && (allowLoosening || (patch.diet && (!requestedDiet || dietRank[patch.diet] > dietRank[requestedDiet])))) {
    requestedDiet = patch.diet;
  }

  const allergens = patch.exclude_allergens === undefined ? current.allergens
    : [...new Set(allowLoosening ? patch.exclude_allergens : [...current.allergens, ...patch.exclude_allergens])].sort();
  return {
    maxTotalPaise: cap(patch.max_total_paise, current.maxTotalPaise),
    maxEtaMinutes: cap(patch.max_eta_minutes, current.maxEtaMinutes),
    requestedDiet,
    allergens,
  };
}

function currentConstraints(cart: CartRow | null): Constraints {
  return cart ? { maxTotalPaise: cart.maxTotalPaise, maxEtaMinutes: cart.maxEtaMinutes, requestedDiet: cart.requestedDiet, allergens: cart.allergens } : openConstraints;
}

function cartSnapshot(session: AccountSession, lines: CartLine[], constraints: Constraints, version: number) {
  const location = deliveryLocation(session.user.profile, session.kind === 'eval');
  const restaurant = lines[0]?.dish.restaurant;
  const travel = restaurant ? estimateTravel(restaurant, location) : null;
  const total = lines.reduce((sum, { dish, quantity }) => sum + dish.price * 100 * quantity, 0);
  const prepTimes = lines.map(({ dish }) => dish.prepMinutes);
  const eta = prepTimes.every((minutes) => Number.isInteger(minutes) && minutes > 0)
    ? estimateDelivery(Math.max(...prepTimes), travel) : null;
  const restricted = restrictionsFor(session.user.profile, constraints.requestedDiet, constraints.allergens);
  const issues: Array<{ error: ApiError; dishId?: string }> = [];

  if (restaurant && lines.some(({ dish }) => dish.restaurantId !== restaurant.id)) {
    issues.push({ error: new ApiError(409, 'MIXED_RESTAURANTS', 'A cart can contain dishes from one restaurant. Clear it or replace the existing dish first.') });
  }
  for (const { dish, quantity } of lines) {
    if (!dish.restaurant.isOpen || dish.restaurant.city !== session.user.profile.city) {
      const error = dish.restaurant.isOpen
        ? new ApiError(409, 'RESTAURANT_OUTSIDE_CITY', 'This restaurant is outside your delivery city.')
        : new ApiError(409, 'RESTAURANT_CLOSED', 'This restaurant is closed and cannot accept orders.');
      issues.push({ error, dishId: dish.id });
    }
    const error = checkFood(dish, restricted);
    if (error) issues.push({ error, dishId: dish.id });
    if (quantity > 50) issues.push({ error: new ApiError(409, 'QUANTITY_LIMIT', 'A dish can have at most 50 portions in your cart.'), dishId: dish.id });
  }
  if (constraints.maxTotalPaise !== null && total > constraints.maxTotalPaise) {
    issues.push({ error: new ApiError(409, 'BUDGET_EXCEEDED', `The cart total is ₹${(total / 100).toFixed(2)} and your limit is ₹${(constraints.maxTotalPaise / 100).toFixed(2)}.`) });
  }
  if (lines.length && constraints.maxEtaMinutes !== null) {
    if (eta === null) issues.push({ error: missingDeliveryLocation() });
    else if (eta > constraints.maxEtaMinutes) {
      issues.push({ error: new ApiError(409, 'ETA_EXCEEDED', `Delivery is estimated at ${eta} minutes and your limit is ${constraints.maxEtaMinutes} minutes.`) });
    }
  }

  return {
    issues,
    view: {
      version,
      restaurant: restaurant ? restaurantView(restaurant, travel) : null,
      items: lines.map(({ dish, quantity }) => ({ dish: dishView(dish, travel), quantity, line_total_paise: dish.price * quantity * 100 })),
      currency: 'INR' as const,
      total_paise: total,
      eta_minutes: eta,
      eta_source: location?.source ?? null,
      constraints: {
        max_total_paise: constraints.maxTotalPaise, max_eta_minutes: constraints.maxEtaMinutes,
        diet: constraints.requestedDiet, exclude_allergens: constraints.allergens,
      },
      issues: issues.map(({ error, dishId }) => ({ code: error.code, message: error.message, ...(dishId ? { dish_id: dishId } : {}) })),
    },
  };
}

async function loadCart(db: Prisma.TransactionClient, session: AccountSession) {
  const id = session.user.id;
  const profile = await db.profile.findUniqueOrThrow({ where: { userId: id }, select: accountSelect.profile.select });
  const cart = await db.cart.findUnique({ where: { userId: id }, include: cartInclude });
  return { cart, session: { ...session, user: accountView({ ...session.user, profile }) } };
}

export async function viewCart(db: PrismaClient, session: AccountSession) {
  return db.$transaction(async (tx) => (await readCartSnapshot(tx, session)).view,
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function readCartSnapshot(db: Prisma.TransactionClient, session: AccountSession) {
  const current = await loadCart(db, session);
  const { cart } = current;
  return {
    ...cartSnapshot(current.session, cart?.items ?? [], currentConstraints(cart), cart?.version ?? 0),
    profile: current.session.user.profile,
  };
}

export async function clearCheckedOutCart(db: Prisma.TransactionClient, userId: string, version: number) {
  const changed = await db.cart.updateMany({
    where: { userId, version },
    data: { ...openConstraints, version: { increment: 1 } },
  });
  if (changed.count !== 1) throw changedCart();
  await db.cartItem.deleteMany({ where: { cartUserId: userId } });
}

function changedCart() {
  return new ApiError(409, 'CART_CHANGED', 'Your cart changed. View the latest cart before trying again.');
}

function editQuantities(before: Map<string, number>, input: CartInput) {
  const items = new Map(before);
  const requireItem = (id: string) => {
    const quantity = items.get(id);
    if (quantity === undefined) throw new ApiError(404, 'ITEM_NOT_IN_CART', 'This dish is not in your cart.');
    return quantity;
  };

  switch (input.operation) {
    case 'add': items.set(input.dish_id, (items.get(input.dish_id) ?? 0) + input.quantity); break;
    case 'set_quantity':
      requireItem(input.dish_id);
      if (input.quantity === 0) items.delete(input.dish_id);
      else items.set(input.dish_id, input.quantity);
      break;
    case 'remove': requireItem(input.dish_id); items.delete(input.dish_id); break;
    case 'replace': {
      const quantity = requireItem(input.dish_id);
      items.delete(input.dish_id);
      items.set(input.replacement_dish_id, (items.get(input.replacement_dish_id) ?? 0) + quantity);
      break;
    }
    case 'clear':
    case 'start_new': items.clear(); break;
  }
  if (items.size > 25) throw new ApiError(409, 'CART_ITEM_LIMIT', 'A cart can contain at most 25 different dishes.');
  return items;
}

export async function changeCart(db: PrismaClient, session: AccountSession, input: CartInput) {
  try {
    return await db.$transaction(async (tx) => {
      const { cart, session: freshSession } = await loadCart(tx, session);
      const priorVersion = cart?.version ?? 0;
      if (input.expected_version !== undefined && input.expected_version !== priorVersion) throw changedCart();

      const before = new Map(cart?.items.map(({ dishId, quantity }) => [dishId, quantity]));
      const next = editQuantities(before, input);
      const oldConstraints = currentConstraints(cart);
      const nextConstraints = applyConstraints(
        input.operation === 'start_new' ? openConstraints : oldConstraints,
        'constraints' in input ? input.constraints : undefined,
        input.operation === 'set_constraints',
      );
      const dishes = new Map(cart?.items.map(({ dish }) => [dish.id, dish]));
      const missing = [...next.keys()].filter((id) => !dishes.has(id));
      if (missing.length) {
        const added = await tx.dish.findMany({ where: { id: { in: missing } }, select: cartDishSelect });
        if (added.length !== missing.length) throw new ApiError(404, 'DISH_NOT_FOUND', 'No dish with that ID was found.');
        for (const dish of added) dishes.set(dish.id, dish);
      }
      const lines = [...next].sort(([a], [b]) => a.localeCompare(b)).map(([id, quantity]) => ({ dish: dishes.get(id)!, quantity }));
      const sameItems = next.size === before.size && [...next].every(([id, quantity]) => before.get(id) === quantity);
      const sameConstraints = JSON.stringify(oldConstraints) === JSON.stringify(nextConstraints);
      const version = sameItems && sameConstraints && input.operation !== 'start_new' ? priorVersion : priorVersion + 1;
      const snapshot = cartSnapshot(freshSession, lines, nextConstraints, version);
      const removing = input.operation === 'remove' || input.operation === 'clear'
        || (input.operation === 'set_quantity' && input.quantity < (before.get(input.dish_id) ?? 0) && !input.constraints);
      if (snapshot.issues.length && !removing) throw snapshot.issues[0].error;
      if (version === priorVersion) return snapshot.view;

      const userId = freshSession.user.id;
      if (cart) {
        const changed = await tx.cart.updateMany({ where: { userId, version: priorVersion }, data: { ...nextConstraints, version } });
        if (changed.count !== 1) throw changedCart();
      } else {
        await tx.cart.create({ data: { userId, ...nextConstraints, version } });
      }
      if (!sameItems) {
        await tx.cartItem.deleteMany({ where: { cartUserId: userId } });
        if (lines.length) await tx.cartItem.createMany({ data: lines.map(({ dish, quantity }) => ({ cartUserId: userId, dishId: dish.id, quantity })) });
      }
      if (freshSession.user.email) await tx.userActivity.create({ data: { userId, type: 'CART_UPDATED' } });
      return snapshot.view;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) throw changedCart();
    throw error;
  }
}
