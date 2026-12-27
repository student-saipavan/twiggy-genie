import type { CurrentWeather } from './weather.js';

const istHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' });

export function mealPicks(now: Date) {
  const hour = Number(istHour.format(now));
  if (hour >= 5 && hour < 11) return { name: 'breakfast', matches: /\b(?:idli|dosa|uttapam|upma|poha|paratha|vada)\b/i };
  if (hour >= 11 && hour < 16) return { name: 'lunch', matches: /\b(?:thali|biryani|rice|dal|khichdi|combo)\b/i };
  if (hour >= 16 && hour < 19) return { name: 'an evening snack', matches: /\b(?:chaat|samosa|pakora|sandwich|momos|vada|bhel)\b/i };
  return { name: 'dinner', matches: /\b(?:thali|curry|biryani|rice|roti|pulao|dal|masala)\b/i };
}

const rainyCodes = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

export function weatherPicks({ temperatureC, code }: CurrentWeather) {
  if (rainyCodes.has(code)) {
    return { condition: 'rainy weather', matches: /\b(?:soup|sambar|rasam|momos|pakora|samosa|khichdi|chai)\b/i };
  }
  if (temperatureC >= 30) {
    return { condition: 'hot weather', matches: /\b(?:salad|raita|lassi|buttermilk|curd|juice|fruit|smoothie|chilled)\b/i };
  }
  if (temperatureC <= 20) {
    return { condition: 'cool weather', matches: /\b(?:soup|sambar|rasam|curry|dal|khichdi|chai|thali)\b/i };
  }
}
