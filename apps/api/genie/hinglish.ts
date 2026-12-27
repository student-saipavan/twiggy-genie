const portions: Record<string, string> = {
  ek: '1', do: '2', teen: '3', char: '4', chaar: '4', panch: '5', paanch: '5',
};
const portion = '(\\d{1,2}|ek|do|teen|chaar|char|paanch|panch)';
const twice = new RegExp(`^(?:(?:isko|ise|quantity|(.+?) ko)\\s+)?${portion}\\s+(?:kar do|karo|kar dena)[.!]?$`, 'i');
const choice = new RegExp(`^option\\s+${portion}\\s+(?:add karo|le lo|chahiye|cart mein daalo)[.!]?$`, 'i');

export const isHinglishApproval = (text: string) =>
  /^(?:haan|han|हाँ|हां)(?:,?\s+(?:please|confirm (?:kar do|karo)|order (?:kar do|karo))|,?\s+confirm)?[.!]?$/iu.test(text.trim());

export const isHinglishDecline = (text: string) =>
  /^(?:nahi|nahin|abhi nahi|abhi nahin|order mat karo)[.!]?$/i.test(text.trim());

export function normalizeHinglish(text: string) {
  let message = text.trim().replace(/^(?:haan|han)[,\s]+(?:lekin|par)\s+/i, '');
  const quantity = message.match(twice);
  if (quantity) return `set ${quantity[1] ?? 'it'} quantity to ${portions[quantity[2].toLowerCase()] ?? quantity[2]}`;
  const option = message.match(choice);
  if (option) return `add option ${portions[option[1].toLowerCase()] ?? option[1]}`;

  if (/^(?:order(?:\s+[a-f0-9-]{36})?\s+cancel (?:karo|kar do)|cancel (?:mera |kar do )?order)[.!]?$/i.test(message)) {
    const orderId = message.match(/\b[a-f0-9-]{36}\b/i);
    return orderId ? `cancel order ${orderId[0]}` : 'cancel order';
  }
  if (/^(?:mera )?order (?:kaha[n]? hai|track karo)[?!]?$/i.test(message)) return 'track order';
  if (/^(?:mera )?cart dikhao[.!]?$/i.test(message)) return 'show my cart';
  if (/^(?:mera )?(?:cart|order) preview (?:dikhao|karo)[.!]?$/i.test(message)) return 'review my order';
  if (/^abhi kya (?:khaun|khaoon|khau)[?!]?$/i.test(message)) return 'suggest a meal for now';
  if (/^(?:(?:ek|kuch) )?aur dikhao[.!?]?$/i.test(message)) return 'show another';

  message = message
    .replace(/\b(?:moongphali|moongfali|mungfali)\b/gi, 'peanuts')
    .replace(/\b(?:doodh)\b/gi, 'milk')
    .replace(/\b(?:anda|ande)\b/gi, 'egg')
    .replace(/\b([\d,.]+)(?:\s*(?:rupaye|rupees?))?\s+ke\s+(?:andar|neeche|niche|kam)\b/gi, 'under ₹$1')
    .replace(/₹\s*(?=under\s+₹)/gi, '')
    .replace(/\b(\d+)\s+(?:minutes?|mins?|minut)\s+(?:mein|me|ke andar)\b/gi, 'within $1 minutes')
    .replace(/\b(?:main|mein)\s+(vegetarian|veg|jain|non[- ]?veg)\s+(?:hoon|hun|hu)\b/gi, 'I am $1')
    .replace(/\b((?:tree nuts?|peanuts?|groundnuts?|nuts?|dairy|milk|eggs?|gluten|shellfish|prawns?|shrimp|soy)(?:\s+(?:aur|and)\s+(?:peanuts?|nuts?|dairy|milk|eggs?|gluten|shellfish|soy))*)\s+(?:mat\s+daa?l(?:na|o)|nahi chahiye)\b/gi,
      (_match, names: string) => `no ${names.replace(/\baur\b/gi, 'and')}`)
    .replace(/(^|[,;]\s*)([\p{L}][\p{L}\p{M} -]{0,39}?)\s+(?:mat\s+daa?l(?:na|o)|nahi chahiye)(?=[,.!?;]|$)/giu, '$1no $2')
    .replace(/\bkam\s+(?:teekha|tikha|spicy)\b/gi, 'less spicy')
    .replace(/\bsabse\s+(?:teekha|tikha|teekhi|spicy)\b/gi, 'most spicy')
    .replace(/\b(?:teekha|tikha|teekhi)\b/gi, 'spicy')
    .replace(/\bkuch\b/gi, 'something');

  const swap = message.match(/^(.+?)\s+ki jagah\s+(.+?)(?:\s+(?:de do|do|chahiye))?[.!]?$/i);
  if (swap) return `swap ${swap[1]} for ${swap[2]}`;
  if (/^(?:isko |ise )?less spicy (?:chahiye|kar do)[.!]?$/i.test(message)) return 'something milder';

  if (/\b(?:dikhao|batao|suggest karo)\b/i.test(message)) {
    return `show ${message.replace(/\b(?:dikhao|batao|suggest karo)\b/gi, '').trim()}`;
  }
  if (/\b(?:order kar do|order karo|mangao|de do|cart mein daalo)\b/i.test(message)) {
    return `order ${message.replace(/\b(?:order kar do|order karo|mangao|de do|cart mein daalo)\b/gi, '').trim()}`;
  }
  return message;
}
