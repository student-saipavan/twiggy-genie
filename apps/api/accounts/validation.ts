import { z } from 'zod';
import { cities } from '../../../src/profile-options.js';

const cityNames = new Map<string, string>(cities.map((city) => [city.toLowerCase(), city]));
cityNames.set('bangalore', 'Bengaluru');
cityNames.set('new delhi', 'Delhi');

const aliases = new Map<string, string[]>([
  ['peanuts', ['peanut']], ['groundnut', ['peanut']], ['groundnuts', ['peanut']],
  ['tree_nuts', ['tree_nut']], ['treenut', ['tree_nut']], ['treenuts', ['tree_nut']],
  ['nut', ['peanut', 'tree_nut']], ['nuts', ['peanut', 'tree_nut']],
  ['eggs', ['egg']], ['milk', ['dairy']], ['crustacean', ['shellfish']],
  ['crustaceans', ['shellfish']], ['soya', ['soy']], ['soybean', ['soy']],
  ['soybeans', ['soy']],
]);

function normalizeAllergens(values: string[]) {
  const labels = values.flatMap((value) => aliases.get(value) ?? [value]);
  return [...new Set(labels)].sort();
}

const allergenInput = z.string().trim().min(1).max(40)
  .transform((value) => value.normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '_'))
  .pipe(z.string().max(40).regex(/^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)*$/u, 'Enter an allergen name.'));

export const allergenList = z.array(allergenInput).max(20).transform(normalizeAllergens).pipe(z.array(z.string()).max(20));
export const dietInput = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const evalFields = {
  city: z.string().trim().toLowerCase().transform((city) => cityNames.get(city) ?? city)
    .pipe(z.enum(cities, { error: `Choose one of ${cities.join(', ')}.` })),
  diet: dietInput,
  allergens: allergenList,
  budget: z.int().min(1).max(100_000),
};

const profileSchema = z.strictObject({
  ...evalFields,
  address: z.string().trim().min(4).max(300),
  delivery_location: z.strictObject({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
});
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const evalProfileSchema = z.strictObject(evalFields);
export const signupSchema = z.strictObject({
  email,
  password: z.string().min(12).max(128),
  profile: profileSchema,
});
export const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) });
export const updateProfileSchema = profileSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: 'Provide at least one profile field to update.',
});
