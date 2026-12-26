import { randomUUID } from 'node:crypto';
import { formatPaise, type GenieCart, type GenieEvent, type GenieSuggestion } from '../../../src/genie-events.js';
import { ApiError } from '../http.js';
import type { OrderClock } from '../commerce/orders.js';
import { previewOutput } from '../mcp/schemas.js';
import type { GenieConversation } from './conversation.js';
import { cartRestrictions, extractFood, isApproval, isDecline, localPlan, type CartRestrictions, type FoodRequest } from './intent.js';
import type { genieMcp, ToolResult } from './mcp-client.js';
import type { GenieInterpreter, ModelUsage } from './model.js';

type CallTool = ReturnType<typeof genieMcp>['call'];
type Emit = (event: GenieEvent) => void;
type CartItem = GenieCart['items'][number];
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
    ...(food.query ? { query: food.query } : {}),
  };
}

function suggestions(menu: ToolResult<'get_menu'>, excludeId?: string) {
  if (!menu.restaurant.is_open) return [];
  return menu.dishes
    .filter((dish) => dish.id !== excludeId)
    .sort((a, b) => b.rating - a.rating || (a.eta_minutes ?? Infinity) - (b.eta_minutes ?? Infinity) || a.price - b.price)
    .map((dish): GenieSuggestion => ({
      dish_id: dish.id, name: dish.name, restaurant: menu.restaurant.name, price_paise: dish.price_paise,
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
  text: string; approval_id?: string;
}, state: GenieConversation, call: CallTool, emit: Emit, options: {
  clock: OrderClock; signal: AbortSignal; interpret?: GenieInterpreter;
}) {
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
    reply(second
      ? `Please confirm ${total} once more. Reply “yes” again to place this order.`
      : `Your order preview totals ${total}. ${preview.requires_second_confirmation ? 'This total requires two separate approvals. ' : ''}Reply “yes” to confirm the preview.`);
  }

  async function previewCart(cart: GenieCart) {
    if (!cart.items.length) return reply('Your cart is empty. What would you like to order?');
    const preview = await call('preview_order', { expected_version: cart.version });
    showPreview(preview);
  }

  if (isApproval(input.text)) {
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
      reply(`Order placed with ${result.order.restaurant.name} for ${formatPaise(result.order.total_paise)}.`);
      await readCart();
    }
    return noModelUsage;
  }

  if (isDecline(input.text)) {
    delete state.pending;
    delete state.pendingSearchBudgetPaise;
    emit({ type: 'preview', preview: null });
    reply('Your cart is still available. You can change it or ask for a new preview.');
    return noModelUsage;
  }

  delete state.pending;
  emit({ type: 'preview', preview: null });
  const message = input.text.replace(/^yes[,\s]+but\s+/i, '');
  const explicit = extractFood(message);
  let plan = localPlan(message, { ...explicit });
  let usage = noModelUsage;
  if (options.interpret && (plan.kind === 'find' || plan.kind === 'clarify')) {
    try {
      const interpreted = await options.interpret(message, explicit, options.signal);
      usage = interpreted.usage;
      if (plan.kind === 'find' && !plan.add) {
        if (interpreted.plan.kind === 'find') plan = { ...interpreted.plan, add: false };
      } else if (interpreted.plan.kind !== 'clarify' || plan.kind === 'clarify') {
        plan = interpreted.plan;
      }
    } catch (error) {
      if (options.signal.aborted) throw error;
      console.warn('Twiggy Genie is using its local interpreter for this turn.');
    }
  }

  async function execute() {
    if (plan.kind === 'clarify') return reply('What kind of food are you in the mood for?');
    if (plan.kind === 'clarify_new') return reply('Would you like a new preview of your current cart or different dishes?');
    if (plan.kind === 'track' || plan.kind === 'cancel') {
      const id = plan.orderId ?? state.lastOrderId;
      if (!id) return reply('Which order should I look up? Send its order ID.');
      const order = await call(plan.kind === 'track' ? 'track_order' : 'cancel_order', { order_id: id });
      emit({ type: 'order', order });
      return reply(`Your order from ${order.restaurant.name} is ${order.status.toLowerCase().replaceAll('_', ' ')}.`);
    }

    reply(plan.kind === 'find' ? 'I’ll check the menu against your preferences.\n\n' : 'I’ll check your cart.\n\n');
    const cart = await readCart();
    const change = async (args: Record<string, unknown>) => {
      const next = await call('add_to_cart', { ...args, expected_version: cart.version });
      showCart(next);
      delete state.options;
      return next;
    };
    const addDish = async (id: string, food: FoodRequest) => {
      const next = await change({ dish_id: id, quantity: food.quantity, constraints: cartRestrictions(food) });
      delete state.pendingSearchBudgetPaise;
      await previewCart(next);
    };

    switch (plan.kind) {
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
        const item = offer?.ids[plan.position - 1];
        if (!offer || !item) return reply('Which dish would you like? Ask for options to see the current menu.');
        return addDish(item, offer.food);
      }
      case 'quantity':
      case 'remove':
      case 'swap': {
        const item = pickCartItem(cart, plan.target);
        if (!item) return reply(cart.items.length ? 'Which dish in your cart should I change?' : 'Your cart is empty. Which dish would you like to add?');
        if (plan.kind === 'remove' || plan.kind === 'quantity') {
          if (plan.kind === 'quantity' && (plan.quantity < 0 || plan.quantity > 50)) return reply('How many portions would you like? I can set up to 50 per dish.');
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
        const food = budget === undefined ? plan.food : { ...plan.food, max_total_paise: budget };
        if (budget !== undefined) state.pendingSearchBudgetPaise = budget;
        delete state.options;
        if (food.quantity < 1 || food.quantity > 50) return reply('How many portions would you like? I can add between 1 and 50.');
        if (cart.restaurant && food.restaurant && !cart.restaurant.name.toLowerCase().includes(food.restaurant.toLowerCase())) {
          return reply(`Your cart is from ${cart.restaurant.name}. Would you like to clear it before ordering from ${food.restaurant}?`);
        }
        const menuFilters = filters(food, currentRestrictions(cart, food), cart.total_paise);
        const restaurants = cart.restaurant ? [cart.restaurant] : (await call('search_restaurants', {
          ...menuFilters, ...(food.restaurant ? { query: food.restaurant } : {}),
          ...(food.cuisine ? { cuisine: food.cuisine } : {}), limit: 6,
        })).restaurants;
        const found: GenieSuggestion[] = [];
        for (const restaurant of restaurants) {
          const menu = await call('get_menu', { ...menuFilters, restaurant_id: restaurant.id });
          const matches = suggestions(menu);
          if (add && matches.length) return addDish(matches[0].dish_id, food);
          found.push(...matches.slice(0, 3 - found.length));
          if (found.length >= 3) break;
        }
        if (!found.length) {
          if (food.restaurant) {
            return reply(`I couldn’t find an available match from ${food.restaurant} within your preferences and limits. Which other restaurants should I check?`);
          }
          const detail = food.query ? ` for “${food.query}”` : '';
          return reply(`I couldn’t find an available match${detail} within your preferences and limits. ${budget === undefined
            ? 'Would you like to try a different dish?'
            : 'Would you like to try a different dish or change your budget?'}`);
        }
        state.options = { ids: found.map(({ dish_id }) => dish_id), food };
        emit({ type: 'suggestions', suggestions: found });
        return reply('Here are the matches I found. Choose one to add it to your cart.');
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
