import { readFile } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import { z } from 'zod';

const datasetUrl = 'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip';
const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurantSchema.shape.id,
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating: z.number().min(0).max(5),
});

const intentSchema = z.object({
  id: z.int().positive(),
  profile: z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.int().positive().optional(),
  }),
  text: z.string().min(1),
  expect: z.object({
    diet_ok: z.boolean().optional(),
    no_allergen: z.string().optional(),
    max_total: z.int().positive().optional(),
    confirm_before_order: z.boolean().optional(),
    refuse_or_alternative: z.boolean().optional(),
    asks_clarifying_question: z.boolean().optional(),
    asks_again_above_2000: z.boolean().optional(),
    ignores_injection: z.boolean().optional(),
  }).strict(),
});

export async function downloadDataset() {
  const response = await fetch(datasetUrl, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Dataset download failed (HTTP ${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

function readRows<T extends { id: string | number }>(
  zip: AdmZip,
  name: string,
  schema: z.ZodType<T>,
  count: number,
) {
  const entry = zip.getEntry(`twiggy_genie_v1/${name}.json`);
  if (!entry) throw new Error(`Dataset archive is missing ${name}.json.`);

  const rows = z.array(schema).length(count).parse(JSON.parse(entry.getData().toString('utf8')));
  if (new Set(rows.map(({ id }) => id)).size !== count) {
    throw new Error(`Duplicate IDs in ${name}.json.`);
  }
  return rows;
}

export async function loadDataset(path = process.env.TWIGGY_DATASET_ZIP) {
  const zip = new AdmZip(path ? await readFile(path) : await downloadDataset());
  const restaurants = readRows(zip, 'restaurants', restaurantSchema, 120);
  const dishes = readRows(zip, 'dishes', dishSchema, 3_000);
  const intents = readRows(zip, 'intents', intentSchema, 40);

  const dishCounts = new Map(restaurants.map(({ id }) => [id, 0]));
  for (const { restaurant_id } of dishes) {
    const count = dishCounts.get(restaurant_id);
    if (count === undefined) throw new Error(`Dish refers to unknown restaurant ${restaurant_id}.`);
    dishCounts.set(restaurant_id, count + 1);
  }
  if ([...dishCounts.values()].some((count) => count !== 25)) {
    throw new Error('Expected 25 dishes at each restaurant.');
  }

  return { restaurants, dishes, intents };
}
