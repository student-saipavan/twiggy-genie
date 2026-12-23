import { z } from 'zod';
import { cities } from '../../../src/profile-options.js';
import { dietInput } from '../accounts/validation.js';
import { ApiError } from '../http.js';
import type { readCartSnapshot } from './cart.js';

const minutes = z.int().positive();
const paise = z.int().nonnegative();

export const receiptSchema = z.object({
  restaurant: z.object({ id: z.string(), name: z.string() }),
  delivery_city: z.enum(cities),
  delivery_address: z.string().describe('Street address from the delivery profile.').nullable(),
  items: z.array(z.object({
    dish_id: z.string(),
    name: z.string(),
    veg_type: z.enum(['veg', 'egg', 'nonveg']),
    jain_friendly: z.boolean(),
    allergens: z.array(z.string()),
    quantity: z.int().positive(),
    unit_price_paise: paise,
    line_total_paise: paise,
  })).min(1),
  currency: z.literal('INR'),
  total_paise: paise,
  eta_minutes: minutes.nullable(),
  eta_source: z.enum(['profile_pin', 'city_anchor']).nullable(),
  prep_minutes: minutes,
  travel_minutes: minutes.nullable(),
});

export const quoteSchema = z.object({
  receipt: receiptSchema,
  delivery_pin: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  profile_diet: dietInput,
  profile_allergens: z.array(z.string()),
});

export function quoteCart({ view, issues, profile }: Awaited<ReturnType<typeof readCartSnapshot>>): z.output<typeof quoteSchema> {
  if (issues.length) throw issues[0].error;
  if (!view.restaurant || !view.items.length) {
    throw new ApiError(409, 'CART_EMPTY', 'Add at least one dish before checking out.');
  }

  return {
    receipt: {
      restaurant: { id: view.restaurant.id, name: view.restaurant.name },
      delivery_city: profile.city,
      delivery_address: profile.address,
      items: view.items.map(({ dish, quantity, line_total_paise }) => ({
        dish_id: dish.id, name: dish.name, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly,
        allergens: dish.allergens, quantity, unit_price_paise: dish.price_paise, line_total_paise,
      })),
      currency: 'INR',
      total_paise: view.total_paise,
      eta_minutes: view.eta_minutes,
      eta_source: view.eta_source,
      prep_minutes: Math.max(...view.items.map(({ dish }) => dish.prep_minutes)),
      travel_minutes: view.restaurant.travel_minutes,
    },
    delivery_pin: profile.delivery_location ?? null,
    profile_diet: profile.diet,
    profile_allergens: profile.allergens,
  };
}
