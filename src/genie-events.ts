import type { output } from 'zod';
import type { cartOutput, orderOutput, previewOutput } from '../apps/api/mcp/schemas.js';
import type { McpToolName } from './generated/prisma/enums.js';
import type { DishPriority } from './dish-ranking.js';

export type GenieCart = output<typeof cartOutput>;
export type GenieOrder = output<typeof orderOutput>;
export const orderStatusLabels: Record<GenieOrder['status'], string> = {
  PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
};

export function isFinalOrderStatus(status: GenieOrder['status']) {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

export type GeniePreview = Omit<output<typeof previewOutput>, 'confirmation_id'> & {
  approval_id: string;
  approval_step: 'first' | 'second';
};
export const maxDishQuantity = 50;

export type GenieSuggestion = {
  dish_id: string;
  name: string;
  restaurant: string;
  price_paise: number;
  eta_minutes: number | null;
  prep_minutes?: number;
  rating?: number;
  spice_level: number;
  veg_type: 'veg' | 'egg' | 'nonveg';
  allergens: string[];
  recommendation?: DishPriority;
  position?: number;
  quantity?: number;
};
export type GenieTool = McpToolName;
export type WeatherSource = 'open-meteo' | 'met-norway';

type GenieMessageTimes = { sentAt?: string; replyAt?: string };

export type GenieEvent =
  | ({ type: 'delta'; text: string } & GenieMessageTimes)
  | { type: 'tool'; id: number; name: GenieTool; status: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'cart'; cart: GenieCart }
  | { type: 'preview'; preview: GeniePreview | null }
  | { type: 'suggestions'; suggestions: GenieSuggestion[]; weatherSource?: WeatherSource }
  | { type: 'order'; order: GenieOrder }
  | ({ type: 'error'; message: string } & GenieMessageTimes)
  | { type: 'done'; usage: { input_tokens: number; output_tokens: number } };

export type GenieTurn = GenieMessageTimes & {
  user: string;
  assistant: string;
  tools: Extract<GenieEvent, { type: 'tool' }>[];
  suggestions?: GenieSuggestion[];
  weatherSource?: WeatherSource;
  order?: GenieOrder;
  error?: string;
};

export type GenieChatTurn = GenieTurn & { id: number };
export type GenieHistory = { turns: GenieChatTurn[]; preview: GeniePreview | null; busy: boolean };

export function applyGenieEvent<Turn extends GenieTurn>(turn: Turn, event: GenieEvent): Turn {
  switch (event.type) {
    case 'delta': return {
      ...turn, assistant: turn.assistant + event.text, sentAt: event.sentAt ?? turn.sentAt, replyAt: event.replyAt ?? turn.replyAt,
    };
    case 'tool': return {
      ...turn, tools: event.status === 'running' ? [...turn.tools, event] : turn.tools.map((tool) => tool.id === event.id ? event : tool),
    };
    case 'suggestions': return { ...turn, suggestions: event.suggestions, ...(event.weatherSource ? { weatherSource: event.weatherSource } : {}) };
    case 'order': return { ...turn, order: event.order };
    case 'error': return {
      ...turn, error: event.message, sentAt: event.sentAt ?? turn.sentAt, replyAt: event.replyAt ?? turn.replyAt,
    };
    default: return turn;
  }
}

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export function formatPaise(paise: number) {
  return rupees.format(paise / 100);
}
