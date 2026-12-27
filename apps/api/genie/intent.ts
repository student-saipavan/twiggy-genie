import { z } from 'zod';
import { dishPriorities } from '../../../src/dish-ranking.js';
import { maxDishQuantity } from '../../../src/genie-events.js';
import { allergenList, dietInput } from '../accounts/validation.js';

const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countValues = '\\d{1,2}|' + numberWords.join('|');
const countPattern = '(' + countValues + ')';
const quantityWord = '(?:qty|quantity|qualty)';
const portionSuffix = new RegExp('\\s+(?:' + quantityWord + '\\s+' + countPattern + '|'
  + countPattern + '\\s+(?:' + quantityWord + '|portions?|servings?))\\s*[,;]?\\s*$', 'i');
export const maxRecommendations = 50;
const recommendationCount = '(\\d{1,3}|' + numberWords.join('|') + ')';
const listVerb = '(?:show(?: me)?|find(?: me)?|list|suggest|recommend|browse|can (?:i|we) see)';
const topCount = new RegExp('\\b(?:the\\s+)?top\\s+' + recommendationCount + '\\b', 'i');
const optionCount = new RegExp('\\b(' + listVerb + '|give me|i want)\\s+(?:the\\s+)?' + recommendationCount + '\\s+options?(?:\\s+(?:for|of))?\\b', 'i');
const listCount = new RegExp('\\b(' + listVerb + ')\\s+(?:the\\s+)?' + recommendationCount
  + '\\b(?=\\s+(?!(?:portions?|servings?|x)\\b)\\p{L})', 'iu');
const anotherRequest = /^(?:(?:can you|could you)\s+)?(?:(?:show|give) (?:me )?|(?:can|could) (?:i|we) see )?(?:one more(?: (?:dish|option))?|some more(?: (?:dishes|options))?|more(?: (?:dishes|options))?|another(?: (?:one|dish|option))?|(?:the )?next(?: (?:one|dish|option))?)$|^what else (?:do you have|is available)$/i;
const moreCount = new RegExp('^(?:(?:' + listVerb + '|give me)\\s+)?' + recommendationCount + '\\s+more(?:\\s+(?:dishes|options))?$', 'i');
const anotherDish = /^(?:show(?: me)?|find(?: me)?|give me)\s+another\s+(.+)$/i;
const cuisines = ['South Indian', 'North Indian', 'Street Food', 'Chinese', 'Biryani', 'Healthy', 'Desserts', 'Seafood'];
const dessertCategory = /^(?:(?:a\s+)?(?:simple|plain)\s+)?(?:desserts?|deserts?|sweets?)$/i;

export const foodRequest = z.strictObject({
  query: z.string().trim().min(1).max(100).optional(),
  restaurant: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(60).optional(),
  quantity: z.int().min(1).max(maxDishQuantity).default(1),
  max_total_paise: z.int().min(0).max(100_000_000).optional(),
  max_eta_minutes: z.int().min(1).max(1_440).optional(),
  min_spice_level: z.int().min(0).max(5).optional(),
  max_spice_level: z.int().min(0).max(5).optional(),
  prefer_hottest: z.boolean().optional(),
  rank_by: z.enum(dishPriorities).optional(),
  diet: dietInput.optional(),
  exclude_allergens: allergenList.optional(),
});

export type FoodRequest = z.output<typeof foodRequest>;
export type CartRestrictions = Pick<FoodRequest, 'max_total_paise' | 'max_eta_minutes' | 'diet' | 'exclude_allergens'>;
export type ChatPlan =
  | { kind: 'find'; add: boolean; food: FoodRequest; limit?: number }
  | { kind: 'usual'; restaurant?: string }
  | { kind: 'meal'; limit?: number }
  | { kind: 'group'; suggestionId: string }
  | { kind: 'quantity'; quantity: number; target?: string }
  | { kind: 'swap'; target?: string; replacement?: string; lessSpicy: boolean }
  | { kind: 'remove'; target?: string }
  | { kind: 'choose'; position?: number; quantity?: number }
  | { kind: 'more'; limit?: number; query?: string }
  | { kind: 'track' | 'cancel'; orderId?: string }
  | { kind: 'cart' | 'clear' | 'preview' | 'clarify' | 'clarify_new' };

export function isApproval(text: string) {
  return /^(?:yes(?:,?\s+please|,?\s+place (?:it|the order))?|confirm(?: (?:it|the order))?|place (?:it|the order))[.!]?$/i.test(text.trim());
}

export function isDecline(text: string) {
  return /^(?:no(?:,?\s+thanks?)?|not yet|don['’]t place (?:it|the order)|stop checkout)[.!]?$/i.test(text.trim());
}

function count(value?: string) {
  if (!value) return 1;
  return /^\d+$/.test(value) ? Number(value) : numberWords.indexOf(value.toLowerCase());
}

function limit(value: string | undefined, maximum: number) {
  if (!value) return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) && parsed <= maximum ? parsed : undefined;
}

const moneyPattern = /(?:\b(?:under|below|less than|up to|at most|max(?:imum)?|budget(?: of| is)?|within)\s*(?:₹|\brs\.?|\binr)?\s*((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)(?![\d]|[,.]\d|\s*(?:min(?:ute)?s?|hours?|hrs?)\b)(?:\s*(?:rupees?|inr|rs)\b)?|(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d{1,2})?)|\b(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rupees?|inr|rs)\b)/i;
const pricePhrase = new RegExp(/(?:\b(?:for|with(?: an?)?|my|and)\s+)?/.source + moneyPattern.source + /(?:\s+or less\b)?/.source, 'i');
const etaPattern = /\b(?:(?:that\s+)?(?:arrives?|gets? here|delivered|ready)\s+)?(?:(?:within|in|under|by|less than|at most)\s+)?(?:(\d{1,4})\s*(?:minutes?|mins?)|(\d{1,2})\s*(?:hours?|hrs?)|(half an hour|an hour|one hour))\b/i;
const highSpicePreference = /\b(?:(?:the\s+)?most spicy|more spicy|spiciest)\b/i;
const mildSpicePreference = /\b(?:mild(?:er)?|not (?:too )?spicy|less spicy|low spice|no spice|bland)\b/i;
const deliveryPriority = /\b(?:the\s+)?(?:fastest|quickest)(?:\s+delivery(?:\s+for)?)?\b/i;
const pricePriority = /\b(?:the\s+)?(?:cheapest|least expensive|lowest[- ](?:price|priced)|most affordable)\b/i;
const ratingPriority = /\b(?:the\s+)?(?:(?:highest|top|best)[ -]rated|best)\b/i;
const delegateChoice = /^(?:(?:can you|could you|please)\s+)*(?:pick|choose|select)(?:\s+(?:for me|me))?\b/i;
const anyDishPhrase = /\bany\s+(?:dish(?:es)?|foods?|meals?)\b/i;
const ingredientName = /\b(?:tree nuts?|peanuts?|groundnuts?|nuts?|dairy|milk|eggs?|gluten|shellfish|prawns?|shrimp|crabs?|soy(?:a|beans?)?|sesame(?: seeds?)?|mustard|celery)\b/gi;
const ingredientFree = /\b(gluten|dairy|milk|egg|peanut|nut|soy|shellfish|sesame|mustard|celery)[ -]free\b/gi;
const restrictionStart = /\b(?:with\s+)?(?:allergic to|allerg(?:y|ies)\s*(?:to|:)|without|avoid|no|hold(?: the)?|except|(?:and\s+)?i\s+(?:don['’]t|do not)\s+want)\s+/;
const restrictionPhrase = new RegExp(restrictionStart.source +
  /([^,.!?;]+?)(?=\s+(?:and\s+)?(?:under|below|within|that|because|in \d|and i|i am|i'm|i’m|please|show|find)\b|[,.!?;]|$)/.source, 'gi');
const allergenListPhrase = new RegExp(
  restrictionStart.source + '(' + ingredientName.source +
  '(?:(?:,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+|\\s*[/&]\\s*)' + ingredientName.source + ')*)', 'gi',
);
const allergenSynonyms: Record<string, string> = { prawn: 'shellfish', prawns: 'shellfish', shrimp: 'shellfish', crab: 'shellfish', crabs: 'shellfish' };

export function extractFood(text: string): FoodRequest {
  const lowered = text.toLowerCase();
  const money = text.match(moneyPattern);
  const rupees = limit(money?.[1] ?? money?.[2] ?? money?.[3], 1_000_000);
  const eta = text.match(etaPattern);
  const minutes = eta?.[1] ? limit(eta[1], 1_440) : eta?.[2] ? limit(String(Number(eta[2]) * 60), 1_440)
    : eta?.[3] ? (/^half/i.test(eta[3]) ? 30 : 60) : undefined;
  const diet = /\bjain\b/.test(lowered) ? 'jain'
    : /\bno (?:meat|non[- ]?veg(?:etarian)?)\b/.test(lowered) ? 'veg'
    : /\b(?:non[- ]?veg(?:etarian)?|nonvegetarian)\b/.test(lowered) ? 'nonveg'
      : /\beggetarian\b/.test(lowered) ? 'eggetarian'
        : /\b(?:veg|vegetarian|meat[- ]free|no meat)\b/.test(lowered) ? 'veg' : undefined;
  const avoid = [...lowered.matchAll(restrictionPhrase)].flatMap(([, phrase]) => {
    return phrase.split(/\s+(?:or|and)\s+|[/&]/).map((part) => part.trim()).flatMap((part) => {
      if (/^(?:meat|non[- ]?veg|spice|spicy|problem|thanks|thank you)\b/.test(part)) return [];
      const matches = [...part.matchAll(ingredientName)].map(([name]) => allergenSynonyms[name] ?? name);
      return matches.length ? matches : part.length <= 40 && /^[\p{L}\s_-]+$/u.test(part) ? [part] : ['unverified ingredient'];
    });
  });
  for (const [, phrase] of lowered.matchAll(allergenListPhrase)) {
    for (const [name] of phrase.matchAll(ingredientName)) avoid.push(allergenSynonyms[name] ?? name);
  }
  for (const match of lowered.matchAll(ingredientFree)) avoid.push(match[1]);
  const allergens = allergenList.safeParse([...new Set(avoid)]);
  const mild = mildSpicePreference.test(text);
  const preferHottest = !mild && highSpicePreference.test(text);
  const spicy = !mild && (preferHottest || /\b(?:spicy|high spice|extra hot|teekha|tikha)\b/.test(lowered));
  return {
    quantity: 1,
    ...(rupees !== undefined ? { max_total_paise: Math.max(0, Math.round(rupees * 100) - (/^\s*(?:under|below|less than)\b/i.test(money![0]) ? 1 : 0)) } : {}),
    ...(minutes ? { max_eta_minutes: minutes } : {}),
    ...(diet ? { diet } : {}),
    ...(avoid.length ? { exclude_allergens: allergens.success ? allergens.data : ['unverified ingredient'] } : {}),
    ...(mild ? { max_spice_level: 2 } : {}),
    ...(spicy ? { min_spice_level: 3 } : {}),
    ...(preferHottest ? { prefer_hottest: true } : {}),
    ...(deliveryPriority.test(text) ? { rank_by: 'delivery' }
      : pricePriority.test(text) ? { rank_by: 'price' }
      : ratingPriority.test(text) ? { rank_by: 'rating' } : {}),
  };
}

export function cartRestrictions(food: FoodRequest): CartRestrictions {
  const { max_total_paise, max_eta_minutes, diet, exclude_allergens } = food;
  return Object.fromEntries(Object.entries({ max_total_paise, max_eta_minutes, diet, exclude_allergens }).filter(([, value]) => value !== undefined));
}

export function refineRecommendation(food: FoodRequest, request: FoodRequest): FoodRequest {
  const diets = ['nonveg', 'eggetarian', 'veg', 'jain'] as const;
  const narrowed = { ...food };
  if (request.max_total_paise !== undefined) {
    narrowed.max_total_paise = Math.min(request.max_total_paise, food.max_total_paise ?? Infinity);
  }
  if (request.max_eta_minutes !== undefined) {
    narrowed.max_eta_minutes = Math.min(request.max_eta_minutes, food.max_eta_minutes ?? Infinity);
  }
  if (request.diet && diets.indexOf(request.diet) > diets.indexOf(food.diet ?? 'nonveg')) narrowed.diet = request.diet;
  if (request.exclude_allergens?.length) {
    const merged = allergenList.safeParse([...new Set([...(food.exclude_allergens ?? []), ...request.exclude_allergens])]);
    narrowed.exclude_allergens = merged.success ? merged.data : ['unverified_ingredient'];
  }
  if (request.min_spice_level !== undefined) {
    narrowed.min_spice_level = Math.max(request.min_spice_level, food.min_spice_level ?? 0);
  }
  if (request.max_spice_level !== undefined) {
    narrowed.max_spice_level = Math.min(request.max_spice_level, food.max_spice_level ?? 5);
  }
  return narrowed;
}

function foodName(text: string) {
  return text.replace(/\b(biryani|dosa|idli)s\b/gi, '$1')
    .replace(/\b(?:please|for the office|for dinner|for lunch|tonight)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^[\s,.!?]+|[\s,.!?]+$/g, '');
}

export function localPlan(text: string, food = extractFood(text)): ChatPlan {
  const normalized = text.trim().replace(/[.!?]+$/g, '').replace(/,?\s+please$/i, '');
  const requested = normalized.match(topCount)?.[1] ?? normalized.match(optionCount)?.[2] ?? normalized.match(listCount)?.[2];
  const requestedCount = requested === undefined ? undefined : count(requested);
  const resultLimit = requestedCount === undefined ? {} : { limit: Math.max(1, requestedCount) };
  if (/^(?:suggest a meal for now|what should i eat now|what can i eat right now)(?:$|[\s,])/i.test(normalized)) {
    return { kind: 'meal', ...resultLimit };
  }
  const orderId = normalized.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i)?.[0];
  if (/^(?:track|where is|status of|check on)\b/i.test(normalized) && /\border\b/i.test(normalized)) return { kind: 'track', orderId };
  if (/^cancel\b/i.test(normalized) && /\border\b/i.test(normalized)) return { kind: 'cancel', orderId };
  if (/^(?:clear|empty)(?: my| the)? cart$/i.test(normalized)) return { kind: 'clear' };
  if (/^(?:view|show|what'?s in)(?: my| the)? cart$/i.test(normalized)) return { kind: 'cart' };
  if (/^(?:checkout|check out|(?:review|preview)(?: my| the)? (?:cart|order)|i.m ready to order)$/i.test(normalized)) return { kind: 'preview' };
  if (/^(?:(?:show me |give me |can i get )?(?:a )?(?:new|fresh) (?:cart |order )?preview|preview again|refresh (?:my |the )?preview)(?: please)?$/i.test(normalized)) return { kind: 'preview' };
  if (/^new$/i.test(normalized)) return { kind: 'clarify_new' };
  if (/^(?:add|take) (?:it|this(?: one)?|that(?: one)?)$/i.test(normalized)) return { kind: 'choose' };
  const option = normalized.match(new RegExp('^(?:add |take |i want |get me |choose )?(?:the )?(?:(?:option|number)\\s+)?#?(first|second|third|fourth|fifth|'
    + countValues + ')(?: one| option)?(?:\\s+' + quantityWord + '\\s+' + countPattern + ')?$', 'i'));
  if (option) return {
    kind: 'choose', position: ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(option[1].toLowerCase()) + 1 || count(option[1]),
    ...(option[2] ? { quantity: count(option[2]) } : {}),
  };

  const editText = normalized.replace(pricePhrase, ' ').replace(etaPattern, ' ').trim();
  const quantityEdit = editText.match(new RegExp('^(?:make|set|change)\\s+(?:the\\s+)?(.+?)\\s+(?:quantity\\s+)?(?:to\\s+)?' + countPattern + '(?:\\s+(?:portions?|servings?))?$', 'i'));
  if (quantityEdit) return { kind: 'quantity', target: /^(?:it|that|that one|quantity)$/i.test(quantityEdit[1]) ? undefined : quantityEdit[1], quantity: count(quantityEdit[2]) };
  const swap = normalized.match(/^(?:swap|replace|change)\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)$/i);
  if (swap) {
    const lessSpicy = mildSpicePreference.test(swap[2]) || /\bnot as spicy\b/i.test(swap[2]);
    return { kind: 'swap', target: /^(?:it|that|that one)$/i.test(swap[1]) ? undefined : swap[1],
      replacement: /^(?:something|anything|a different|another)\b|^(?:a )?(?:mild(?:er)?|less spicy)(?: one| dish| option)?$/i.test(swap[2])
        ? undefined : foodName(swap[2]), lessSpicy };
  }
  if (/^(?:something|make it) (?:milder|less spicy)$/i.test(normalized)) return { kind: 'swap', lessSpicy: true };
  const remove = normalized.match(/^remove\s+(?:the\s+)?(.+)$/i);
  if (remove) return { kind: 'remove', target: /^(?:it|that|that one)$/i.test(remove[1]) ? undefined : remove[1] };

  let description = normalized.replace(allergenListPhrase, ' ').replace(restrictionPhrase, ' ')
    .replace(pricePhrase, ' ').replace(etaPattern, ' ').trim().replace(/^[\s,.!?;]+/, '');
  const followUp = foodName(description.replace(mildSpicePreference, ' ').replace(ingredientFree, ' '));
  if (anotherRequest.test(followUp)) return { kind: 'more' };
  const additional = followUp.match(moreCount);
  if (additional) return { kind: 'more', limit: Math.max(1, count(additional[1])) };
  const alternative = followUp.match(anotherDish);
  if (alternative) return { kind: 'more', query: foodName(alternative[1].replace(/\bdish(?:es)?\b/gi, ' ')) };
  description = description.replace(topCount, ' ').replace(optionCount, '$1 ').replace(listCount, '$1 ').trim();
  const usual = normalized.match(/^(?:please\s+)?(?:(?:order|reorder|add|get me|give me|can i have|i want|i['’]ll have|i['’]d like)\s+)?my usual(?:\s+(?:dish|meal|order))?\b[\s,]*(.*)$/i);
  if (usual && (!usual[1] || /^(?:from|under|below|less than|up to|at most|within|in \d|no|without|avoid|allergic to|please)\b|^₹/i.test(usual[1]))) {
    const restaurant = description.match(/\bfrom\s+([^,.!?;]+)/i);
    return { kind: 'usual', restaurant: restaurant ? foodName(restaurant[1]).slice(0, 100) : undefined };
  }
  const orderPrefix = /^(?:(?:can you|could you|please)\s+)*(?:order|add|get me|give me)\b/i;
  const browsePrefix = new RegExp('^(?:(?:can you|could you|please)\\s+)*(?:' + listVerb + '|what|which)\\b', 'i');
  const budgetOnly = /^(?:my\s+)?budget\b/i.test(normalized);
  const browse = browsePrefix.test(description.replace(/^please\b[\s,]*/i, ''));
  const delegated = delegateChoice.test(description);
  if (delegated) food.rank_by ??= 'rating';
  const countPrefix = description.match(new RegExp('^(?:(?:please )?(?:order|add|get me|i want|i.d like|give me|show me|find)\\s+)?'
    + countPattern + '\\s*(?:(?:x|×)\\s+|\\s+(?:portions?|servings?)\\s+of\\s+|\\s+)(?=[\\p{L}])', 'iu'));
  const explicitPortions = description.match(portionSuffix);
  if (explicitPortions) description = description.slice(0, explicitPortions.index);
  const countSuffix = description.match(new RegExp('\\bfor\\s+' + countPattern + '(?=\\s*(?:[,;.!?]|$))', 'i'));
  food.quantity = count(countPrefix?.[1] ?? explicitPortions?.[1] ?? explicitPortions?.[2] ?? countSuffix?.[1]);
  if (countSuffix) description = description.replace(countSuffix[0], ' ');
  if (countPrefix) description = description.replace(countPrefix[0], ' ');
  const from = description.match(/\bfrom\s+([^,.!?;]+)/i);
  if (from) description = description.replace(from[0], ' ');
  const dishDescription = foodName(description
    .replace(/^\s*please\b[\s,]*/i, '')
    .replace(delegateChoice, '')
    .trimStart()
    .replace(/^(?:can (?:i|we) see|what(?: is| are)?|which)\s+/i, '')
    .replace(/^(?:(?:can you|could you|please)\s+)*(?:order|add|find|show|list|browse|suggest|recommend|get me|give me|i want|i.d like|i.ll have)(?:\s+(?:me\s+)?|$)/i, '')
    .replace(/\b(?:are available|can (?:i|we) get)\b/gi, ' ')
    .replace(/(?:^|,?\s+)and wait for (?:my )?(?:confirmation|approval)\s*$/i, ' ')
    .replace(highSpicePreference, ' ')
    .replace(mildSpicePreference, ' ')
    .replace(deliveryPriority, ' ')
    .replace(pricePriority, ' ')
    .replace(ratingPriority, ' ')
    .replace(anyDishPhrase, ' ')
    .replace(/^\s*(?:a\s+)?(?:simple|plain)\s+(?=(?:veg(?:etarian)?\s+)?biryani\b)/i, '')
    .replace(ingredientFree, ' ')
    .replace(/\b(?:whatever (?:they|you) recommend|that arrives|within|arrives|budget|food|dish(?:es)?|meals?|options?|(?:varieties|types) of|dinner|lunch|vegetarian|non[- ]?veg(?:etarian)?|eggetarian|jain|nice|something|anything|light|spicy|quick|fast|mild|less|an?|some|veg only|i am|i.m|i)\b/gi, ' ')
    .replace(/\b(?:for me|for|and|with)\s*[,.!?;]*$/i, ' '));
  const vegetarianBiryani = food.diet === 'veg' && /^(?:veg )?biryani$/i.test(dishDescription);
  const query = vegetarianBiryani ? 'biryani' : /^(?:veg(?: only)?|only(?: veg)?)$/i.test(dishDescription) ? '' : dishDescription;
  const cuisine = vegetarianBiryani ? undefined : cuisines.find((item) => query.toLowerCase() === item.toLowerCase())
    ?? (dessertCategory.test(query) ? 'Desserts' : /^(?:salad|healthy)$/i.test(query) ? 'Healthy' : undefined);
  if (!from && !cuisine && !/[a-z]{2}/i.test(query) && !Object.keys(cartRestrictions(food)).length
      && food.min_spice_level === undefined && food.max_spice_level === undefined && food.rank_by === undefined && requestedCount === undefined) return { kind: 'clarify' };
  if (!from && !cuisine && /^(?:hi|hey|hello|what can you do|thanks|thank you|okay|ok|order|anything good)$/i.test(query)) return { kind: 'clarify' };
  const asksForOptions = browse || budgetOnly || requestedCount !== undefined
    || /^i\s+want\b/i.test(normalized)
    || (!delegated && !orderPrefix.test(normalized) && (vegetarianBiryani || anyDishPhrase.test(normalized)));
  return {
    kind: 'find', add: !asksForOptions, ...resultLimit,
    food: { ...food, ...(from ? { restaurant: foodName(from[1]).slice(0, 100) } : {}),
      ...(cuisine ? { cuisine } : /[\p{L}]{2}/u.test(query) ? { query: query.slice(0, 100) } : {}) },
  };
}
