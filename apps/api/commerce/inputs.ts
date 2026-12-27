import { z } from 'zod';
import { dishPriorities } from '../../../src/dish-ranking.js';
import { allergenList, dietInput } from '../accounts/validation.js';

const queryNumber = (schema: z.ZodNumber) => z.union([
  schema, z.string().regex(/^\d+(\.\d+)?$/).transform(Number).pipe(schema),
]);
const queryBoolean = z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]);
const queryAllergens = z.union([allergenList, z.string().transform((value) => value.split(',')).pipe(allergenList)]);
const paiseLimit = z.int().min(0).max(100_000_000);
const minutesLimit = z.int().min(1).max(1_440);
const dishId = z.string().regex(/^D\d{4}$/);
export const restaurantId = z.string().regex(/^R\d{3}$/);

const dishFilters = {
  diet: dietInput.optional(),
  veg: queryBoolean.optional(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']).optional(),
  jain_friendly: queryBoolean.optional(),
  exclude_allergens: queryAllergens.optional(),
  min_price: queryNumber(z.int().min(0).max(100_000)).optional(),
  max_price: queryNumber(z.int().min(0).max(100_000)).optional(),
  max_eta_minutes: queryNumber(minutesLimit).optional(),
  min_spice_level: queryNumber(z.int().min(0).max(5)).optional(),
  max_spice_level: queryNumber(z.int().min(0).max(5)).optional(),
  query: z.string().trim().min(1).max(100).optional(),
  dish_query: z.string().trim().min(1).max(100).optional(),
};

function checkRange(filters: z.output<typeof menuFields>, context: z.RefinementCtx) {
  if (filters.min_price !== undefined && filters.max_price !== undefined && filters.min_price > filters.max_price) {
    context.addIssue({ code: 'custom', path: ['max_price'], message: 'Maximum price must be at least the minimum price.' });
  }
  if (filters.min_spice_level !== undefined && filters.max_spice_level !== undefined && filters.min_spice_level > filters.max_spice_level) {
    context.addIssue({ code: 'custom', path: ['max_spice_level'], message: 'Maximum spice level must be at least the minimum spice level.' });
  }
}

const menuFields = z.strictObject({ ...dishFilters, min_rating: queryNumber(z.number().min(0).max(5)).optional() });
export const menuInput = menuFields.superRefine(checkRange);
export const menuToolInput = menuInput.safeExtend({ restaurant_id: restaurantId });
export const searchInput = menuFields.extend({
  cuisine: z.string().trim().min(1).max(60).optional(),
  rank_dishes_by: z.enum(dishPriorities).optional(),
  open_only: queryBoolean.default(true),
  limit: queryNumber(z.int().min(1).max(50)).default(20),
}).superRefine(checkRange);

const restrictions = {
  max_total_paise: paiseLimit.optional(),
  max_eta_minutes: minutesLimit.optional(),
  diet: dietInput.optional(),
  exclude_allergens: allergenList.optional(),
};
const constrain = z.strictObject(restrictions);
const constraintPatch = z.strictObject({
  ...restrictions,
  max_total_paise: paiseLimit.nullish(),
  max_eta_minutes: minutesLimit.nullish(),
  diet: dietInput.nullish(),
});
const correctConstraints = constraintPatch.refine((data) => Object.keys(data).length > 0, 'Provide at least one request constraint to change.');

const version = { expected_version: z.int().min(0).optional() };
const normalEdit = { ...version, constraints: constrain.optional() };
const actions = z.discriminatedUnion('operation', [
  z.strictObject({ ...normalEdit, operation: z.literal('add'), dish_id: dishId, quantity: z.int().min(1).max(50).default(1) }),
  z.strictObject({ ...normalEdit, operation: z.literal('set_quantity'), dish_id: dishId, quantity: z.int().min(0).max(50) }),
  z.strictObject({ ...normalEdit, operation: z.literal('replace'), dish_id: dishId, replacement_dish_id: dishId }),
  z.strictObject({ ...version, operation: z.literal('remove'), dish_id: dishId }),
  z.strictObject({ ...version, operation: z.literal('clear') }),
  z.strictObject({ ...version, operation: z.literal('start_new'), constraints: constrain.optional() }),
  z.strictObject({ ...version, operation: z.literal('set_constraints'), constraints: correctConstraints }),
]);

export const cartToolInput = z.strictObject({
  ...version,
  operation: z.enum(['add', 'set_quantity', 'replace', 'remove', 'clear', 'start_new', 'set_constraints']).default('add'),
  dish_id: dishId.optional(),
  replacement_dish_id: dishId.optional(),
  quantity: z.int().min(0).max(50).optional(),
  constraints: constraintPatch.optional(),
});

export const cartInput = z.preprocess((input) => {
  if (typeof input === 'object' && input !== null && !Array.isArray(input) && !('operation' in input)) {
    return { ...input, operation: 'add' };
  }
  return input;
}, actions);

export type SearchInput = z.output<typeof searchInput>;
export type MenuInput = z.output<typeof menuInput>;
export type CartInput = z.output<typeof cartInput>;
