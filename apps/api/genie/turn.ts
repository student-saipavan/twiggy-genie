import { randomUUID } from 'node:crypto';
import { compareDishes, recommendationLabels, type DishPriority } from '../../../src/dish-ranking.js';
import { formatPaise, maxDishQuantity, type GenieCart, type GenieEvent, type GenieSuggestion, type WeatherSource } from '../../../src/genie-events.js';
import type { ProfileView } from '../../../src/profile-options.js';
import { ApiError } from '../http.js';
import type { OrderClock } from '../commerce/orders.js';
import type { ownedGroupSuggestion } from '../groups/routes.js';
import { previewOutput } from '../mcp/schemas.js';
import type { GenieConversation } from './conversation.js';
import { isHinglishApproval, isHinglishDecline, normalizeHinglish } from './hinglish.js';
import { cartRestrictions, extractFood, isApproval, isDecline, localPlan, maxRecommendations, refineRecommendation, type CartRestrictions, type ChatPlan, type FoodRequest } from './intent.js';
import { mealPicks, weatherPicks } from './meal-time.js';
import type { genieMcp, ToolResult } from './mcp-client.js';
import type { GenieInterpreter, ModelUsage } from './model.js';
import type { UsualDish } from './order-memory.js';
import type { WeatherForCity } from './weather.js';

type CallTool = ReturnType<typeof genieMcp>['call'];
type Emit = (event: GenieEvent) => void;
type CartItem = GenieCart['items'][number];
type MenuSuggestion = GenieSuggestion & { restaurantId: string };
const noModelUsage: ModelUsage = { input_tokens: 0, output_tokens: 0 };

function currentRestrictions(cart: GenieCart, food: FoodRequest): CartRestrictions {
  const { max_total_paise, max_eta_minutes, diet, exclude_allergens } = cart.constraints;
  const requested = cartRestrictions(food);
  const budget = Math.min(requested.max_total_paise ?? Infinity, max_total_paise ?? Infinity);
  const eta = Math.min(requested.max_eta_minutes ?? Infinity, max_eta_minutes ?? Infinity);
  const allergens = [...new Set([...exclude_allergens, ...(requested.exclude_allergens ?? [])])];
  return {
    ...requested,
    ...(Number.isFinite(budget) ? { max_total_paise: budget } : {}),
    ...(Number.isFinite(eta) ? { max_eta_minutes: eta } : {}),
    ...(requested.diet ?? diet ? { diet: requested.diet ?? diet ?? undefined } : {}),
    ...(allergens.length ? { exclude_allergens: allergens } : {}),
  };
}

function filters(food: FoodRequest, constraints: CartRestrictions, alreadyInCart: number) {
  const { max_total_paise, ...rest } = constraints;
  return {
    ...rest,
    ...(max_total_paise !== undefined ? { max_price: Math.max(0, Math.floor((max_total_paise - alreadyInCart) / (food.quantity * 100))) } : {}),
    ...(food.min_spice_level !== undefined ? { min_spice_level: food.min_spice_level } : {}),
    ...(food.max_spice_level !== undefined ? { max_spice_level: food.max_spice_level } : {}),
    ...(food.query ? { dish_query: food.query } : {}),
  };
}

function suggestions(menu: ToolResult<'get_menu'>, excludeId?: string) {
  if (!menu.restaurant.is_open) return [];
  return menu.dishes
    .filter((dish) => dish.id !== excludeId)
    .sort((a, b) => b.rating - a.rating || (a.eta_minutes ?? Infinity) - (b.eta_minutes ?? Infinity) || a.price - b.price)
    .map((dish): MenuSuggestion => ({
      dish_id: dish.id, name: dish.name, restaurant: menu.restaurant.name, restaurantId: menu.restaurant.id, price_paise: dish.price_paise,
      eta_minutes: dish.eta_minutes, prep_minutes: dish.prep_minutes, rating: dish.rating,
      spice_level: dish.spice_level, veg_type: dish.veg_type, allergens: dish.allergens,
    }));
}

function pickCartItem(cart: GenieCart, target?: string): CartItem | undefined {
  if (!target) return cart.items.length === 1 ? cart.items[0] : undefined;
  const match = (name: string) => name.toLowerCase().trim();
  const exact = cart.items.find(({ dish }) => match(dish.name) === match(target));
  if (exact) return exact;
  const matches = cart.items.filter(({ dish }) => match(dish.name).includes(match(target)));
  return matches.length === 1 ? matches[0] : undefined;
}

export async function runGenieTurn(input: {
  text: string; approval_id?: string; group_suggestion_id?: string;
}, state: GenieConversation, call: CallTool, emit: Emit, options: {
  clock: OrderClock; signal: AbortSignal; interpret?: GenieInterpreter;
  usualDish: (restaurant?: string) => Promise<UsualDish | undefined>;
  defaultBudgetPaise: number;
  city: ProfileView['city'];
  weatherForCity: WeatherForCity;
  groupSuggestion: (id: string) => ReturnType<typeof ownedGroupSuggestion>;
}) {
  const normalized = normalizeHinglish(input.text);
  const hinglishApproval = isHinglishApproval(input.text);
  const hinglish = hinglishApproval || normalized !== input.text.trim();
  const reply = (text: string) => emit({ type: 'delta', text });
  const showCart = (cart: GenieCart) => emit({ type: 'cart', cart });
  const readCart = async () => {
    const cart = await call('view_cart');
    showCart(cart);
    return cart;
  };

  function showPreview(result: ToolResult<'preview_order'>, second = false) {
    const { confirmation_id, ...preview } = result;
    const approvalId = randomUUID();
    state.pending = { approvalId, confirmationId: confirmation_id, expiresAt: result.expires_at };
    emit({ type: 'preview', preview: { ...preview, approval_id: approvalId, approval_step: second ? 'second' : 'first' } });
    const total = formatPaise(preview.total_paise);
    reply(hinglish ? (second
      ? `Total ${total} hai. Order place karne ke liye ek baar aur “haan” bhejein.`
      : `Aapke order ka total ${total} hai. ${preview.requires_second_confirmation ? 'Is total ke liye do confirmations chahiye. ' : ''}Preview confirm karne ke liye “haan” bhejein.`) : second
      ? `Please confirm ${total} once more. Reply “yes” again to place this order.`
      : `Your order preview totals ${total}. ${preview.requires_second_confirmation ? 'This total requires two separate approvals. ' : ''}Reply “yes” to confirm the preview.`);
  }

  async function previewCart(cart: GenieCart) {
    if (!cart.items.length) return reply('Your cart is empty. What would you like to order?');
    const preview = await call('preview_order', { expected_version: cart.version });
    showPreview(preview);
  }

  if (!input.group_suggestion_id && (isApproval(input.text) || hinglishApproval)) {
    const pending = state.pending;
    if (!pending || input.approval_id !== pending.approvalId) {
      reply('Which order would you like to approve? Ask me to preview your current cart first.');
      return noModelUsage;
    }
    delete state.pending;
    emit({ type: 'preview', preview: null });
    if (Date.parse(pending.expiresAt) <= options.clock().getTime()) {
      reply('That preview has expired. Ask me to review your cart for a fresh total.');
      return noModelUsage;
    }
    const result = await call('place_order', { confirmation_id: pending.confirmationId });
    if (result.outcome === 'second_confirmation_required') {
      const { outcome: _outcome, ...preview } = result;
      showPreview(previewOutput.parse(preview), true);
    } else if (result.order) {
      state.lastOrderId = result.order.id;
      delete state.options;
      delete state.pendingSearchBudgetPaise;
      emit({ type: 'order', order: result.order });
      reply(hinglishApproval
        ? `${result.order.restaurant.name} par aapka ${formatPaise(result.order.total_paise)} ka order place ho gaya.`
        : `Order placed with ${result.order.restaurant.name} for ${formatPaise(result.order.total_paise)}.`);
      await readCart();
    }
    return noModelUsage;
  }

  if (!input.group_suggestion_id && (isDecline(input.text) || isHinglishDecline(input.text))) {
    delete state.pending;
    delete state.pendingSearchBudgetPaise;
    emit({ type: 'preview', preview: null });
    reply('Your cart is still available. You can change it or ask for a new preview.');
    return noModelUsage;
  }

  delete state.pending;
  emit({ type: 'preview', preview: null });
  const message = normalized.replace(/^yes[,\s]+but\s+/i, '');
  const explicit = extractFood(message);
  let plan: ChatPlan = input.group_suggestion_id ? { kind: 'group', suggestionId: input.group_suggestion_id }
    : localPlan(message, { ...explicit });
  let usage = noModelUsage;
  let triedModel = false;
  async function interpretSearch() {
    if (!options.interpret || triedModel) return;
    triedModel = true;
    try {
      const interpreted = await options.interpret(message, explicit, options.signal);
      usage = interpreted.usage;
      if (interpreted.plan.kind === 'find') return { ...interpreted.plan.food, ...explicit, quantity: interpreted.plan.food.quantity };
    } catch (error) {
      if (options.signal.aborted) throw error;
      console.warn('Twiggy Genie is using its local interpreter for this turn.');
    }
  }
  if (plan.kind === 'clarify') {
    const food = await interpretSearch();
    if (food) plan = { kind: 'find', add: false, food };
  }

  async function execute() {
    if (plan.kind === 'clarify') return reply(hinglish ? 'Aap kya khana pasand karenge?' : 'What kind of food are you in the mood for?');
    if (plan.kind === 'clarify_new') return reply('Would you like a new preview of your current cart or different dishes?');
    if (plan.kind === 'track' || plan.kind === 'cancel') {
      const id = plan.orderId ?? state.lastOrderId;
      if (!id) return reply('Which order should I look up? Send its order ID.');
      const order = await call(plan.kind === 'track' ? 'track_order' : 'cancel_order', { order_id: id });
      emit({ type: 'order', order });
      if (hinglish && order.status === 'CANCELLED') return reply('Aapka order cancel ho gaya.');
      return reply(`Your order from ${order.restaurant.name} is ${order.status.toLowerCase().replaceAll('_', ' ')}.`);
    }

    if (plan.kind !== 'more') reply(plan.kind === 'usual' ? 'I’ll check your past orders and the current menu.\n\n'
      : plan.kind === 'find' || plan.kind === 'meal' ? 'I’ll check the menu against your preferences.\n\n' : 'I’ll check your cart.\n\n');
    const cart = await readCart();
    const change = async (args: Record<string, unknown>) => {
      const next = await call('add_to_cart', { ...args, expected_version: cart.version });
      showCart(next);
      delete state.options;
      return next;
    };
    const addDish = async (id: string, food: FoodRequest) => {
      if (food.quantity < 1 || food.quantity > maxDishQuantity) {
        return reply(`How many portions would you like? I can add between 1 and ${maxDishQuantity}.`);
      }
      const next = await change({ dish_id: id, quantity: food.quantity, constraints: cartRestrictions(food) });
      delete state.pendingSearchBudgetPaise;
      await previewCart(next);
    };
    function showSuggestions(dishes: MenuSuggestion[], firstPosition: number, quantity: number, weatherSource?: WeatherSource) {
      const shown = dishes.map(({ restaurantId: _restaurantId, ...dish }, index) => ({ ...dish, position: firstPosition + index, quantity }));
      emit({ type: 'suggestions', suggestions: shown, ...(weatherSource ? { weatherSource } : {}) });
    }
    const requested = plan.kind === 'find' || plan.kind === 'meal' ? plan.limit ?? 1 : 1;
    const visible = Math.min(maxRecommendations, requested);
    const shortlistSize = Math.min(maxRecommendations, visible + 2);
    function showFirst(dishes: MenuSuggestion[], food: FoodRequest, weatherSource?: WeatherSource) {
      const shown = dishes.slice(0, visible);
      state.options = {
        ids: shown.map(({ dish_id }) => dish_id), food, city: options.city,
        remaining: dishes.slice(visible).map(({ dish_id, restaurantId }) => ({ id: dish_id, restaurantId })),
        ...(shown.length === 1 ? { focusId: shown[0].dish_id } : {}),
      };
      showSuggestions(shown, 1, food.quantity, weatherSource);
      const count = shown.length;
      if (count < requested) {
        reply(`I found ${count} ${count === 1 ? 'match' : 'matches'} within your preferences and limits. `);
      }
    }
    function choicePrompt() {
      return state.options?.remaining?.length ? 'Choose a dish or ask to see another.' : 'Choose a dish to add it to your cart.';
    }

    switch (plan.kind) {
      case 'group': {
        const suggestion = await options.groupSuggestion(plan.suggestionId);
        if (!suggestion) return reply('This group suggestion is unavailable. Check your current group link.');
        if (cart.restaurant && cart.restaurant.id !== suggestion.invite.restaurantId) {
          return reply('Your cart is from a different restaurant. Clear it before adding this group suggestion.');
        }
        return addDish(suggestion.dishId, { quantity: suggestion.quantity, max_total_paise: state.pendingSearchBudgetPaise });
      }
      case 'meal': {
        delete state.options;
        const food = {
          ...explicit, max_total_paise: explicit.max_total_paise ?? state.pendingSearchBudgetPaise
            ?? cart.constraints.max_total_paise ?? options.defaultBudgetPaise,
        };
        if (food.max_total_paise <= cart.total_paise) {
          return reply('There’s no room left in the budget for another dish. Would you like to change your cart or budget?');
        }
        const menuFilters = filters(food, currentRestrictions(cart, food), cart.total_paise);
        const [restaurants, weather] = await Promise.all([
          cart.restaurant ? [cart.restaurant] : call('search_restaurants', { ...menuFilters, limit: 6 }).then((result) => result.restaurants),
          options.weatherForCity(options.city),
        ]);
        const meal = mealPicks(options.clock());
        const weatherPreference = weather && weatherPicks(weather);
        const both: MenuSuggestion[] = [];
        const byWeather: MenuSuggestion[] = [];
        const byTime: MenuSuggestion[] = [];
        const other: MenuSuggestion[] = [];
        for (const restaurant of restaurants) {
          const menu = await call('get_menu', { ...menuFilters, restaurant_id: restaurant.id });
          for (const dish of suggestions(menu)) {
            const fitsTime = meal.matches.test(dish.name);
            if (weatherPreference?.matches.test(dish.name)) {
              (fitsTime ? both : byWeather).push(dish);
            } else {
              (fitsTime ? byTime : other).push(dish);
            }
          }
          if (weatherPreference ? both.length >= shortlistSize : byTime.length >= shortlistSize) break;
        }
        const weatherMatches = both.length + byWeather.length;
        const found = weatherMatches ? [...both, ...byWeather, ...byTime, ...other].slice(0, shortlistSize)
          : (byTime.length ? byTime : other).slice(0, shortlistSize);
        if (!found.length) {
          return reply('I couldn’t find anything available that fits your preferences and budget. Would you like to change your budget or try a specific dish?');
        }
        showFirst(found, food, weather?.source);
        if (weather) {
          const temperature = Math.round(weather.temperatureC);
          reply(weather.source === 'met-norway'
            ? `The current hourly forecast for ${options.city} is about ${temperature}°C. `
            : `It’s about ${temperature}°C in ${options.city}. `);
        }
        if (weatherMatches && weatherPreference) {
          return reply(`I ranked dishes for ${weatherPreference.condition} first. ${choicePrompt()}`);
        }
        return reply(byTime.length
          ? `Meal ideas for ${meal.name} within your preferences and budget. ${choicePrompt()}`
          : 'I found dishes that fit your preferences and budget. ' + choicePrompt());
      }
      case 'usual': {
        delete state.options;
        const budget = explicit.max_total_paise ?? state.pendingSearchBudgetPaise;
        if (budget !== undefined) state.pendingSearchBudgetPaise = budget;
        const usual = await options.usualDish(plan.restaurant);
        if (!usual) return reply(plan.restaurant
          ? `I couldn’t find a delivered order from ${plan.restaurant} in your current city. What would you like to look for?`
          : 'I couldn’t find a delivered order in your current city. What would you like to look for?');
        if (cart.restaurant && cart.restaurant.id !== usual.restaurantId) {
          return reply(`Your usual is from ${usual.restaurantName}, and your cart is from ${cart.restaurant.name}. Would you like to clear the cart first?`);
        }

        const existing = cart.items.find(({ dish }) => dish.id === usual.dishId);
        const food = { ...explicit, max_total_paise: budget, quantity: existing?.quantity ?? 1 };
        const { restaurant, dishes } = await call('get_menu', {
          ...filters(food, currentRestrictions(cart, food), cart.total_paise - (existing?.line_total_paise ?? 0)),
          restaurant_id: usual.restaurantId,
        });
        if (!restaurant.is_open) return reply(`${restaurant.name} is currently closed. Would you like me to look for another dish?`);
        const dish = dishes.find(({ id }) => id === usual.dishId);
        if (!dish) {
          return reply(`I couldn’t find ${usual.dishName} from ${restaurant.name} within your current preferences and limits. Would you like to look for another dish?`);
        }

        const next = await change({
          ...(existing ? { operation: 'set_quantity' } : {}),
          dish_id: dish.id, quantity: food.quantity, constraints: cartRestrictions(food),
        });
        delete state.pendingSearchBudgetPaise;
        reply(`I found ${dish.name} from ${restaurant.name} in ${usual.count === 1 ? 'one of your delivered orders' : `${usual.count} of your delivered orders`}. `);
        return previewCart(next);
      }
      case 'cart': return reply(cart.items.length
        ? `Your cart has ${cart.items.reduce((total, item) => total + item.quantity, 0)} portions and totals ${formatPaise(cart.total_paise)}.`
        : 'Your cart is empty. What would you like to look for?');
      case 'preview': return previewCart(cart);
      case 'clear':
        await change({ operation: 'start_new' });
        delete state.pendingSearchBudgetPaise;
        return reply('Your cart is empty. What should we look for next?');
      case 'choose': {
        const offer = state.options;
        if (offer?.city && offer.city !== options.city) return reply('Your delivery city changed. What would you like to search for here?');
        const item = plan.position === undefined ? offer?.focusId : offer?.ids[plan.position - 1];
        if (!offer || !item) return reply('Which dish would you like? Ask for options to see the current menu.');
        return addDish(item, { ...offer.food, quantity: plan.quantity ?? offer.food.quantity });
      }
      case 'more': {
        const offer = state.options;
        if (!offer?.remaining || offer.city !== options.city) {
          return reply(cart.items.length
            ? 'Would you like another serving of a dish in your cart or a different dish?'
            : 'What dish or kind of food would you like me to look for?');
        }
        offer.food = refineRecommendation(offer.food, explicit);
        if ((offer.food.min_spice_level ?? 0) > (offer.food.max_spice_level ?? 5)) {
          return reply('The spice preferences conflict. Would you like to start a new search with a different spice level?');
        }
        const menuFilters = filters(offer.food, currentRestrictions(cart, offer.food), cart.total_paise);
        const limit = plan.limit ?? 1;
        const query = plan.query?.toLowerCase();
        const shown: MenuSuggestion[] = [];
        const checked = new Set<string>();
        for (const next of offer.remaining) {
          if (cart.restaurant && cart.restaurant.id !== next.restaurantId) continue;
          const menu = await call('get_menu', { ...menuFilters, restaurant_id: next.restaurantId });
          const dish = suggestions(menu).find(({ dish_id }) => dish_id === next.id);
          if (dish && query && !dish.name.toLowerCase().includes(query)) continue;
          checked.add(next.id);
          if (!dish) continue;
          shown.push(dish);
          if (shown.length === limit) break;
        }
        offer.remaining = offer.remaining.filter(({ id }) => !checked.has(id));
        if (!shown.length) return reply('I couldn’t find another match in this list. What else would you like to look for?');
        const firstPosition = offer.ids.length + 1;
        offer.ids.push(...shown.map(({ dish_id }) => dish_id));
        offer.focusId = shown.length === 1 ? shown[0].dish_id : undefined;
        showSuggestions(shown, firstPosition, offer.food.quantity);
        return reply((shown.length === 1 ? 'Here’s the next match for your request. ' : 'Here are the next matches for your request. ') + choicePrompt());
      }
      case 'quantity':
      case 'remove':
      case 'swap': {
        const item = pickCartItem(cart, plan.target);
        if (!item) return reply(hinglish ? 'Kaunsi dish change karni hai?'
          : cart.items.length ? 'Which dish in your cart should I change?' : 'Your cart is empty. Which dish would you like to add?');
        if (plan.kind === 'remove' || plan.kind === 'quantity') {
          if (plan.kind === 'quantity' && (plan.quantity < 0 || plan.quantity > maxDishQuantity)) return reply(`How many portions would you like? I can set up to ${maxDishQuantity} per dish.`);
          const next = await change(plan.kind === 'remove'
            ? { operation: 'remove', dish_id: item.dish.id }
            : { operation: 'set_quantity', dish_id: item.dish.id, quantity: plan.quantity,
              ...(Object.keys(cartRestrictions(explicit)).length ? { constraints: cartRestrictions(explicit) } : {}) });
          if (!next.items.length) return reply('I removed the item. Your cart is empty.');
          return previewCart(next);
        }
        const food: FoodRequest = {
          ...explicit, quantity: item.quantity, query: plan.replacement,
          ...(plan.lessSpicy ? { max_spice_level: Math.min(explicit.max_spice_level ?? 5, item.dish.spice_level - 1) } : {}),
        };
        if (!food.query && !plan.lessSpicy) return reply('What would you like instead?');
        if ((food.max_spice_level ?? 0) < 0) return reply('This dish already has the lowest spice level. What would you like instead?');
        const menu = await call('get_menu', {
          ...filters(food, currentRestrictions(cart, food), cart.total_paise - item.line_total_paise),
          restaurant_id: item.dish.restaurant_id,
        });
        const replacement = suggestions(menu, item.dish.id)[0];
        if (!replacement) return reply('I couldn’t find a suitable replacement at this restaurant. What else would you like to try?');
        const next = await change({ operation: 'replace', dish_id: item.dish.id, replacement_dish_id: replacement.dish_id,
          constraints: cartRestrictions(food) });
        reply(`I swapped ${item.dish.name} for ${replacement.name}. `);
        return previewCart(next);
      }
      case 'find': {
        const { add } = plan;
        const budget = explicit.max_total_paise ?? state.pendingSearchBudgetPaise ?? plan.food.max_total_paise;
        let food = budget === undefined ? plan.food : { ...plan.food, max_total_paise: budget };
        if (budget !== undefined) state.pendingSearchBudgetPaise = budget;
        delete state.options;
        if (food.quantity < 1 || food.quantity > maxDishQuantity) return reply(`How many portions would you like? I can add between 1 and ${maxDishQuantity}.`);
        if (cart.restaurant && food.restaurant && !cart.restaurant.name.toLowerCase().includes(food.restaurant.toLowerCase())) {
          return reply(`Your cart is from ${cart.restaurant.name}. Would you like to clear it before ordering from ${food.restaurant}?`);
        }
        function priorityFor(request: FoodRequest): DishPriority {
          return request.rank_by ?? (request.prefer_hottest ? 'spice' : 'rating');
        }
        async function findDishes(request: FoodRequest, limit: number) {
          const constraints = currentRestrictions(cart, request);
          const priority = limit > 1 || request.rank_by || request.prefer_hottest || !request.query ? priorityFor(request) : undefined;
          if (priority === 'delivery' && !cart.eta_source) {
            throw new ApiError(409, 'DELIVERY_LOCATION_REQUIRED', 'Add a delivery pin in your profile so I can compare delivery times.');
          }
          const query = request.query ?? (request.cuisine === 'Biryani' ? 'biryani' : undefined);
          const minSpice = request.min_spice_level ?? 3;
          const maxSpice = request.max_spice_level ?? 5;
          const spiceLevels = request.prefer_hottest
            ? Array.from({ length: maxSpice - minSpice + 1 }, (_, index) => maxSpice - index)
            : [request.min_spice_level];
          const matches: MenuSuggestion[] = [];
          for (const spiceLevel of spiceLevels) {
            const menuFilters = filters({ ...request, query, min_spice_level: spiceLevel }, constraints, cart.total_paise);
            const restaurants = cart.restaurant ? [cart.restaurant] : (await call('search_restaurants', {
              ...menuFilters, ...(request.restaurant ? { query: request.restaurant } : {}),
              ...(request.cuisine && request.cuisine !== 'Biryani' ? { cuisine: request.cuisine } : {}),
              ...(priority ? { rank_dishes_by: priority } : {}), limit: priority ? limit : 6,
            })).restaurants;
            for (const restaurant of restaurants) {
              const menu = await call('get_menu', { ...menuFilters, restaurant_id: restaurant.id });
              const candidates = suggestions(menu);
              if (!priority && candidates.length) return candidates.slice(0, limit);
              matches.push(...candidates);
            }
            if (matches.length) break;
          }
          return priority ? matches.sort((a, b) => compareDishes(a, b, priority)).slice(0, limit) : matches;
        }
        let found = await findDishes(food, add ? 1 : shortlistSize);
        if (add && found.length) {
          const best = found[0];
          if (food.rank_by || food.prefer_hottest || !food.query) {
            reply(`${recommendationLabels[priorityFor(food)]}: ${best.name} from ${best.restaurant}. `);
          }
          return addDish(best.dish_id, food);
        }
        if (!found.length && food.query && !food.restaurant && !food.cuisine) {
          const interpreted = await interpretSearch();
          if (interpreted && (interpreted.cuisine || (interpreted.query && interpreted.query.toLowerCase() !== food.query.toLowerCase()))) {
            food = { ...interpreted, ...food, query: interpreted.query, cuisine: interpreted.cuisine };
            found = await findDishes(food, shortlistSize);
          }
        }
        if (!found.length) {
          if (food.restaurant) {
            return reply(`I couldn’t find an available match from ${food.restaurant} within your preferences and limits. Which other restaurants should I check?`);
          }
          if (cart.restaurant) {
            const cap = currentRestrictions(cart, food).max_total_paise;
            const remaining = cap === undefined ? '' : ` You have ${formatPaise(Math.max(0, cap - cart.total_paise))} left within your budget.`;
            return reply(`Your cart already has ${formatPaise(cart.total_paise)} of food from ${cart.restaurant.name}.${remaining} I couldn’t find a matching dish you can add from this restaurant. Would you like to clear your cart and search again?`);
          }
          const match = food.query ? `an available match for “${food.query}”`
            : food.cuisine === 'Desserts' ? 'an available dessert' : 'an available match';
          return reply(`I couldn’t find ${match} within your preferences and limits. ${budget === undefined
            ? 'Would you like to try a different dish?'
            : 'Would you like to try a different dish or change your budget?'}`);
        }
        const [first, ...others] = found;
        showFirst([{ ...first, recommendation: priorityFor(food) }, ...others], food);
        return reply(hinglish ? 'Yeh dish aapki preferences se match karti hai. Add karne ke liye ise choose karein.'
          : (visible === 1 ? 'Here’s the best match I found. ' : 'Here are the top matches I found. ') + choicePrompt());
      }
    }
  }

  try {
    await execute();
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    reply(error.message);
  }
  return usage;
}
