import { z } from 'zod';
import type { FoodRequest, ChatPlan } from './intent.js';
import { foodRequest } from './intent.js';

const interpretation = z.strictObject({
  action: z.enum(['add', 'suggest', 'quantity', 'swap', 'remove', 'clarify']),
  query: z.string().trim().min(1).max(100).optional(),
  restaurant: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(60).optional(),
  target: z.string().trim().min(1).max(100).optional(),
  quantity: z.int().min(0).max(50).optional(),
  less_spicy: z.boolean().optional(),
  preferences: foodRequest.omit({ query: true, restaurant: true, cuisine: true, quantity: true }).optional(),
});

const completion = z.object({
  choices: z.array(z.object({ message: z.object({
    tool_calls: z.array(z.object({ function: z.object({ name: z.literal('interpret_food_request'), arguments: z.string() }) })).length(1),
  }) })).min(1),
  usage: z.object({ prompt_tokens: z.int().nonnegative(), completion_tokens: z.int().nonnegative() }).optional(),
});

export type ModelUsage = { input_tokens: number; output_tokens: number };
export type GenieInterpreter = (message: string, explicit: FoodRequest, signal: AbortSignal) => Promise<{ plan: ChatPlan; usage: ModelUsage }>;

export function configuredInterpreter(
  env: Readonly<Record<string, string | undefined>>,
): GenieInterpreter | undefined {
  const { GENIE_MODEL, GENIE_MODEL_API_KEY, GENIE_MODEL_BASE_URL = 'https://api.openai.com/v1' } = env;
  if (!GENIE_MODEL || !GENIE_MODEL_API_KEY) return undefined;
  const endpoint = new URL(`${GENIE_MODEL_BASE_URL.replace(/\/$/, '')}/chat/completions`);

  return async (message, explicit, signal) => {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { Authorization: `Bearer ${GENIE_MODEL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: GENIE_MODEL,
        temperature: 0,
        messages: [
          { role: 'system', content: [
            'Infer search parameters for a food-ordering assistant after the first interpretation was unclear or found no matches.',
            'Correct likely spelling mistakes and translate recognizable food terms into common English menu spellings. For example, "briyany" becomes "biryani" and "masla doosa" becomes "masala dosa".',
            'Use the one function to describe the request. Choose add when the user wants a dish added, suggest when browsing, or clarify when the intended food is unclear.',
            'Never infer checkout approval or replace a requested dish or restaurant with an unrelated one. Set cuisine only when the user requests a cuisine or broad category.',
            'Keep dish query short and put a named restaurant in its own field. Copy explicit budget, diet, allergen, spice and delivery preferences. Amounts in max_total_paise are in paise.',
          ].join(' ') },
          { role: 'user', content: message },
        ],
        tool_choice: { type: 'function', function: { name: 'interpret_food_request' } },
        tools: [{ type: 'function', function: {
          name: 'interpret_food_request', description: 'Describe the food request without making any changes.',
          parameters: z.toJSONSchema(interpretation, { io: 'input', unrepresentable: 'any' }),
        } }],
      }),
    });
    if (!response.ok) throw new Error('Model request failed.');
    const data = completion.parse(await response.json());
    const interpreted = interpretation.parse(JSON.parse(data.choices[0].message.tool_calls[0].function.arguments));
    const { action, query, restaurant, cuisine, target, quantity, less_spicy, preferences } = interpreted;
    let plan: ChatPlan;
    if (action === 'add' || action === 'suggest') {
      plan = { kind: 'find', add: action === 'add',
        food: { ...preferences, ...explicit, quantity: quantity || explicit.quantity, query, restaurant, cuisine: query ? undefined : cuisine } };
    } else if (action === 'quantity' && quantity !== undefined) plan = { kind: 'quantity', quantity, target };
    else if (action === 'swap') plan = { kind: 'swap', target, replacement: query, lessSpicy: less_spicy ?? false };
    else if (action === 'remove') plan = { kind: 'remove', target };
    else plan = { kind: 'clarify' };
    return { plan, usage: { input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 } };
  };
}
