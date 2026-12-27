import { z } from 'zod';
import type { ProfileView } from '../../../src/profile-options.js';
import { cityAnchors } from '../commerce/eta.js';

type City = ProfileView['city'];
export type CurrentWeather = { temperatureC: number; code: number };
export type WeatherForCity = (city: City) => Promise<CurrentWeather | null>;

const responseSchema = z.object({
  current: z.object({
    time: z.int().positive(),
    temperature_2m: z.number().min(-60).max(60),
    weather_code: z.int().min(0).max(99),
  }),
});

export function createWeatherLookup(request = fetch): WeatherForCity {
  const cache = new Map<City, { expiresAt: number; weather: CurrentWeather | null }>();
  const pending = new Map<City, Promise<CurrentWeather | null>>();

  async function fetchWeather(city: City): Promise<CurrentWeather | null> {
    const { lat, lng } = cityAnchors[city];
    const params = new URLSearchParams({
      latitude: String(lat), longitude: String(lng),
      current: 'temperature_2m,weather_code', timeformat: 'unixtime',
    });
    try {
      const response = await request(`https://api.open-meteo.com/v1/forecast?${params}`, {
        signal: AbortSignal.timeout(2_500),
      });
      if (!response.ok) return null;
      const data = responseSchema.safeParse(await response.json());
      if (!data.success) return null;
      const { time, temperature_2m, weather_code } = data.data.current;
      const ageMs = Date.now() - time * 1_000;
      if (ageMs > 90 * 60_000 || ageMs < -15 * 60_000) return null;
      return { temperatureC: temperature_2m, code: weather_code };
    } catch {
      return null;
    }
  }

  return (city) => {
    const saved = cache.get(city);
    if (saved && saved.expiresAt > Date.now()) return Promise.resolve(saved.weather);
    const inFlight = pending.get(city);
    if (inFlight) return inFlight;
    const result = fetchWeather(city).then((weather) => {
      cache.set(city, { weather, expiresAt: Date.now() + (weather ? 5 * 60_000 : 30_000) });
      return weather;
    }).finally(() => pending.delete(city));
    pending.set(city, result);
    return result;
  };
}
