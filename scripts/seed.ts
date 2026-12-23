import { openDatabase } from '../src/db.js';
import { loadDataset } from './dataset.js';

const { restaurants, dishes, intents } = await loadDataset();
const db = openDatabase();

try {
  const [insertedRestaurants, insertedDishes, storedRestaurants, storedDishes] = await db.$transaction([
    db.restaurant.createMany({
      data: restaurants.map(({ open_hours, is_open, price_band, ...restaurant }) => ({
        ...restaurant,
        openHours: open_hours,
        isOpen: is_open,
        priceBand: price_band,
      })),
      skipDuplicates: true,
    }),
    db.dish.createMany({
      data: dishes.map(({ restaurant_id, veg_type, jain_friendly, spice_level, prep_minutes, ...dish }) => ({
        ...dish,
        restaurantId: restaurant_id,
        vegType: veg_type,
        jainFriendly: jain_friendly,
        spiceLevel: spice_level,
        prepMinutes: prep_minutes,
      })),
      skipDuplicates: true,
    }),
    db.restaurant.count({ where: { id: { in: restaurants.map(({ id }) => id) } } }),
    db.dish.count({ where: { id: { in: dishes.map(({ id }) => id) } } }),
  ]);

  console.log(`Restaurants: ${storedRestaurants} (${insertedRestaurants.count} inserted)`);
  console.log(`Dishes: ${storedDishes} (${insertedDishes.count} inserted)`);
  console.log(`Sample intents validated: ${intents.length}`);
} finally {
  await db.$disconnect();
}
