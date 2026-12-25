import type { output } from 'zod';
import type { cartOutput, orderOutput, previewOutput } from '../apps/api/mcp/schemas.js';

export type GenieCart = output<typeof cartOutput>;
export type GenieOrder = output<typeof orderOutput>;
export function isFinalOrderStatus(status: GenieOrder['status']) {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

export type GeniePreview = Omit<output<typeof previewOutput>, 'confirmation_id'> & {
  approval_id: string;
  approval_step: 'first' | 'second';
};
export type GenieSuggestion = {
  dish_id: string;
  name: string;
  restaurant: string;
  price_paise: number;
  eta_minutes: number | null;
  spice_level: number;
  veg_type: 'veg' | 'egg' | 'nonveg';
  allergens: string[];
};
export type GenieTool = 'search_restaurants' | 'get_menu' | 'add_to_cart' | 'view_cart'
  | 'preview_order' | 'place_order' | 'track_order' | 'cancel_order';

export type GenieEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; id: number; name: GenieTool; status: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'cart'; cart: GenieCart }
  | { type: 'preview'; preview: GeniePreview | null }
  | { type: 'suggestions'; suggestions: GenieSuggestion[] }
  | { type: 'order'; order: GenieOrder }
  | { type: 'error'; message: string }
  | { type: 'done'; usage: { input_tokens: number; output_tokens: number } };

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export function formatPaise(paise: number) {
  return rupees.format(paise / 100);
}
