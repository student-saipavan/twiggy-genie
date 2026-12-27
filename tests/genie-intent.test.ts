import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHinglish } from '../apps/api/genie/hinglish.js';
import { localPlan, type FoodRequest } from '../apps/api/genie/intent.js';

const searches: Array<[message: string, expected: Partial<FoodRequest>]> = [
  ['Show me veg options under Rs. 300', { diet: 'veg', max_total_paise: 29_999 }],
  ['Show only vegetarian food under 400 rupees', { diet: 'veg', max_total_paise: 39_999 }],
  ['Show me plain vegetarian biryani for less than INR 500', { query: 'biryani', diet: 'veg', max_total_paise: 49_999 }],
  ['What vegetarian options are available for under ₹500?', { diet: 'veg', max_total_paise: 49_999 }],
  ['Find vegetarian biryani that gets here in 30 mins', { query: 'biryani', diet: 'veg', max_eta_minutes: 30 }],
  ['Show me dosa delivered within 30 mins under ₹350', { query: 'dosa', max_eta_minutes: 30, max_total_paise: 34_999 }],
  ['Find a mild dosa ready in 30 min', { query: 'dosa', max_eta_minutes: 30, max_spice_level: 2 }],
  ['Show me something that arrives in half an hour under ₹500', { max_eta_minutes: 30, max_total_paise: 49_999 }],
  ['Find dosa under 2 hrs', { query: 'dosa', max_eta_minutes: 120 }],
  ['Find an egg-free dosa for under Rs 400', { query: 'dosa', max_total_paise: 39_999, exclude_allergens: ['egg'] }],
  ['Show me dosa without peanuts and under ₹400', { query: 'dosa', max_total_paise: 39_999, exclude_allergens: ['peanut'] }],
  ['Find dosa under ₹400. I am allergic to peanuts and eggs.', { query: 'dosa', max_total_paise: 39_999, exclude_allergens: ['egg', 'peanut'] }],
  ['Show me dosa, hold the peanuts', { query: 'dosa', exclude_allergens: ['peanut'] }],
  ['Show me something spicy except peanuts', { min_spice_level: 3, exclude_allergens: ['peanut'] }],
  ['Find dosa with no peanuts or sesame under ₹500', { query: 'dosa', max_total_paise: 49_999, exclude_allergens: ['peanut', 'sesame'] }],
  ['Find dosa with no peanuts, sesame under ₹500', { query: 'dosa', max_total_paise: 49_999, exclude_allergens: ['peanut', 'sesame'] }],
  ['Find sesame-free dosa under ₹500', { query: 'dosa', max_total_paise: 49_999, exclude_allergens: ['sesame'] }],
  ['Show me dairy-free, egg-free dosa under 350', { query: 'dosa', max_total_paise: 34_999, exclude_allergens: ['dairy', 'egg'] }],
  ['No eggs please, show dosa under Rs 350', { query: 'dosa', max_total_paise: 34_999, exclude_allergens: ['egg'] }],
  ['Show me dosa not too spicy under ₹400', { query: 'dosa', max_total_paise: 39_999, max_spice_level: 2 }],
  ['Find Veg Dum Biryani from Royal Corner 4 below 300', { query: 'Veg Dum Biryani', restaurant: 'Royal Corner 4', diet: 'veg', max_total_paise: 29_999 }],
  ['Find Veg Dum Biryani from Royal Corner 4 in 30 mins', { query: 'Veg Dum Biryani', restaurant: 'Royal Corner 4', diet: 'veg', max_eta_minutes: 30 }],
  ['Show me dosa for ₹300 or less', { query: 'dosa', max_total_paise: 30_000 }],
  ['Show me dosa with a budget of Rs 350', { query: 'dosa', max_total_paise: 35_000 }],
  ['My budget is 250', { max_total_paise: 25_000 }],
  ['Can I see some dosa under ₹300?', { query: 'dosa', max_total_paise: 29_999 }],
  ['Which spicy food can I get under ₹300?', { max_total_paise: 29_999, min_spice_level: 3 }],
  ['₹300 ke andar sabse teekha dikhao', { max_total_paise: 29_999, min_spice_level: 3, prefer_hottest: true }],
  ['30 minute ke andar veg biryani dikhao', { query: 'biryani', diet: 'veg', max_eta_minutes: 30 }],
  ['₹500 ke andar egg nahi chahiye veg biryani dikhao', { query: 'biryani', diet: 'veg', max_total_paise: 49_999, exclude_allergens: ['egg'] }],
  ['I want simple sweet under Rs 100', { cuisine: 'Desserts', max_total_paise: 9_999 }],
  ['I want a plain dessert for ₹100 or less', { cuisine: 'Desserts', max_total_paise: 10_000 }],
  ['i want desert under 1000', { cuisine: 'Desserts', max_total_paise: 99_999 }],
  ['Show simple deserts under ₹100', { cuisine: 'Desserts', max_total_paise: 9_999 }],
  ['Show Desert Rose Cake', { query: 'Desert Rose Cake' }],
  ['I want Mysore Masala Dosa under 400', { query: 'Mysore Masala Dosa', max_total_paise: 39_999 }],
  ['Show me the fastest delivery for veg biryani under ₹400', { query: 'biryani', diet: 'veg', rank_by: 'delivery', max_total_paise: 39_999 }],
  ['What is the highest-rated biryani under ₹300?', { cuisine: 'Biryani', rank_by: 'rating', max_total_paise: 29_999 }],
];

test('shopping language preserves filters and keeps modifiers out of the dish query', () => {
  for (const [message, food] of searches) {
    assert.deepEqual(localPlan(normalizeHinglish(message)), { kind: 'find', add: false, food: { quantity: 1, ...food } }, message);
  }
});

test('ranked lists keep dish wording and option counts separate from the cart quantity', () => {
  const examples: Array<[string, number, Partial<FoodRequest>]> = [
    ['Show me top 4 paneer dishes under ₹500, no peanuts', 4, { query: 'paneer', max_total_paise: 49_999, exclude_allergens: ['peanut'] }],
    ['Show me 4 options for paneer under ₹500', 4, { query: 'paneer', max_total_paise: 49_999 }],
    ['List 4 paneer dishes under ₹500', 4, { query: 'paneer', max_total_paise: 49_999 }],
    ['Show me 3 dosas under ₹300', 3, { query: 'dosa', max_total_paise: 29_999 }],
    ['Recommend three desserts under ₹300', 3, { cuisine: 'Desserts', max_total_paise: 29_999 }],
    ['Show me the top four paneer dishes under ₹500', 4, { query: 'paneer', max_total_paise: 49_999 }],
    ['List the four cheapest dishes under ₹500', 4, { rank_by: 'price', max_total_paise: 49_999 }],
    ['Show top 3 vegetarian dishes under ₹300', 3, { diet: 'veg', max_total_paise: 29_999 }],
    ['Show top 4 varieties of dosa under ₹500', 4, { query: 'dosa', max_total_paise: 49_999 }],
    ['Show top 4 idlis under ₹500', 4, { query: 'idli', max_total_paise: 49_999 }],
    ['Give me 3 options', 3, {}],
  ];
  for (const [message, limit, food] of examples) {
    assert.deepEqual(localPlan(message), { kind: 'find', add: false, limit, food: { quantity: 1, ...food } }, message);
  }
});

test('portion counts and polite follow-ups resolve to the intended cart action', () => {
  const orders: Array<[string, number]> = [
    ['Give me two servings of Mysore Masala Dosa under ₹900', 89_999],
    ['Order Mysore Masala Dosa for two under ₹600', 59_999],
    ['Order 2 x Mysore Masala Dosa under ₹600', 59_999],
    ['Add Mysore Masala Dosa 2 qualty under ₹600', 59_999],
    ['Add Mysore Masala Dosa quantity two under ₹600', 59_999],
  ];
  for (const [message, max_total_paise] of orders) {
    assert.deepEqual(localPlan(message), {
      kind: 'find', add: true, food: { query: 'Mysore Masala Dosa', quantity: 2, max_total_paise },
    }, message);
  }
  for (const message of ['Make it 2 please', 'Change the quantity to two', 'Make it two under ₹400']) {
    assert.deepEqual(localPlan(message), { kind: 'quantity', target: undefined, quantity: 2 }, message);
  }
  assert.deepEqual(localPlan('Add the second one'), { kind: 'choose', position: 2 });
  assert.deepEqual(localPlan('Add option 4'), { kind: 'choose', position: 4 });
  assert.deepEqual(localPlan('Add option #4'), { kind: 'choose', position: 4 });
  assert.deepEqual(localPlan('Add option 1 quantity 2'), { kind: 'choose', position: 1, quantity: 2 });
  assert.deepEqual(localPlan('Add 2 dosas'), { kind: 'find', add: true, food: { query: 'dosa', quantity: 2 } });
  for (const message of ['show another', 'some more', 'one more', 'Can you show me another?', 'Could I see another option?',
    'What else do you have?', 'One more, no peanuts', 'Show another under ₹250']) {
    assert.deepEqual(localPlan(message), { kind: 'more' }, message);
  }
  assert.deepEqual(localPlan('Show another dosa under ₹300, no eggs'), { kind: 'more', query: 'dosa' });
  assert.deepEqual(localPlan('Show me two more'), { kind: 'more', limit: 2 });
  assert.deepEqual(localPlan('I want top 4 biryani under 300'), {
    kind: 'find', add: false, limit: 4, food: { quantity: 1, cuisine: 'Biryani', max_total_paise: 29_999 },
  });
  assert.deepEqual(localPlan('Swap the dosa for a milder one'), {
    kind: 'swap', target: 'dosa', replacement: undefined, lessSpicy: true,
  });
  assert.deepEqual(localPlan('Order under ₹300 and wait for my confirmation'), {
    kind: 'find', add: true, food: { quantity: 1, max_total_paise: 29_999 },
  });
  assert.deepEqual(localPlan('Pick the cheapest veg biryani under ₹300 for me'), {
    kind: 'find', add: true, food: { quantity: 1, query: 'biryani', diet: 'veg', rank_by: 'price', max_total_paise: 29_999 },
  });
});
