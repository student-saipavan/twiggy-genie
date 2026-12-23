import { z } from 'zod';
import { cities } from '../../../src/profile-options.js';
import { dietInput } from '../accounts/validation.js';
import { receiptSchema } from '../commerce/order-quote.js';
import { orderId } from '../commerce/orders.js';

const etaMinutes = z.int().positive().nullable();
const etaSource = receiptSchema.shape.eta_source;
const paise = z.int().nonnegative();
const allergens = z.array(z.string());

const restaurant = z.strictObject({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: z.int(),
  distance_km: z.number().nonnegative().nullable(),
  travel_minutes: etaMinutes,
});

const dish = z.strictObject({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: receiptSchema.shape.items.element.shape.veg_type,
  jain_friendly: z.boolean(),
  spice_level: z.int(),
  allergens,
  price: z.int().nonnegative(),
  price_paise: paise,
  prep_minutes: z.int().positive(),
  eta_minutes: etaMinutes,
  rating: z.number(),
});

export const searchOutput = z.strictObject({
  city: z.enum(cities),
  eta_source: etaSource,
  count: z.int().nonnegative(),
  restaurants: z.array(restaurant.extend({
    matching_dishes: z.int().positive(),
    from_price: z.int().nonnegative(),
    fastest_eta_minutes: etaMinutes,
    within_default_budget: z.boolean(),
  })),
});

export const menuOutput = z.strictObject({ restaurant, eta_source: etaSource, dishes: z.array(dish) });

export const cartOutput = z.strictObject({
  version: z.int().nonnegative(),
  restaurant: restaurant.nullable(),
  items: z.array(z.strictObject({ dish, quantity: z.int().positive(), line_total_paise: paise })),
  currency: z.literal('INR'),
  total_paise: paise,
  eta_minutes: etaMinutes,
  eta_source: etaSource,
  constraints: z.strictObject({
    max_total_paise: paise.nullable(),
    max_eta_minutes: etaMinutes,
    diet: dietInput.nullable(),
    exclude_allergens: allergens,
  }),
  issues: z.array(z.strictObject({ code: z.string(), message: z.string(), dish_id: z.string().optional() })),
});

export const previewOutput = receiptSchema.extend({
  confirmation_id: z.uuidv4(),
  expires_at: z.iso.datetime(),
  cart_version: z.int().positive(),
  requires_second_confirmation: z.boolean(),
}).strict();

const orderStatus = z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']);
export const orderInput = z.strictObject({ order_id: orderId });
export const orderOutput = receiptSchema.extend({
  id: orderId,
  status: orderStatus,
  placed_at: z.iso.datetime(),
  cancelled_at: z.iso.datetime().nullable(),
  can_cancel: z.boolean(),
  history: z.array(z.strictObject({ status: orderStatus, at: z.iso.datetime() })),
}).strict();

export const placeOutput = previewOutput.partial().extend({
  outcome: z.enum(['placed', 'second_confirmation_required']),
  order: orderOutput.optional(),
});
