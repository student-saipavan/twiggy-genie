import { z } from 'zod';
import type { WeatherSource } from '../../../src/genie-events.js';
import type { ProfileView } from '../../../src/profile-options.js';
import { cityAnchors } from '../commerce/eta.js';

type City = ProfileView['city'];
export type CurrentWeather = { temperatureC: number; rainy: boolean; source: WeatherSource };
export type WeatherForCity = (city: City) => Promise<CurrentWeather | null>;

const temperature = z.number().min(-60).max(60);
const openMeteoResponse = z.object({
  current: z.object({
    time: z.int().positive(),
    temperature_2m: temperature,
    weather_code: z.int().min(0).max(99),
  }),
});
const metNorwayResponse = z.object({
  properties: z.object({
    meta: z.object({ updated_at: z.iso.datetime() }),
    timeseries: z.array(z.object({
      time: z.iso.datetime(),
      data: z.object({
        instant: z.object({ details: z.object({ air_temperature: temperature }) }),
        next_1_hours: z.object({ summary: z.object({ symbol_code: z.string() }) }).optional(),
      }),
    })).min(1),
  }),
});
const rainyCodes = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const minutes = 60_000;

function weatherFailure(city: City, provider: WeatherSource, reason: string, status?: number) {
  console.warn('Twiggy weather provider unavailable', { city, provider, reason, ...(status ? { status } : {}) });
  return null;
}

export function createWeatherLookup(request = fetch): WeatherForCity {
  const cache = new Map<City, { expiresAt: number; weather: CurrentWeather | null }>();
  const forecasts = new Map<City, { expiresAt: number; data: z.output<typeof metNorwayResponse>['properties'] | null }>();
  const pending = new Map<City, Promise<CurrentWeather | null>>();

  async function fetchWeatherJson(url: URL, city: City, provider: WeatherSource, headers?: HeadersInit): Promise<unknown> {
    const signal = AbortSignal.timeout(2_500);
    try {
      const response = await request(url, { signal, headers });
      if (!response.ok) {
        await response.body?.cancel();
        return weatherFailure(city, provider, 'http_status', response.status);
      }
      return await response.json();
    } catch (error) {
      const code = error instanceof Error && error.cause && typeof error.cause === 'object' && 'code' in error.cause
        ? error.cause.code : undefined;
      const reason = signal.aborted ? 'timeout' : error instanceof SyntaxError ? 'invalid_json'
        : typeof code === 'string' && /^[A-Z_\d]{1,40}$/.test(code) ? code : 'request_failed';
      return weatherFailure(city, provider, reason);
    }
  }

  async function openMeteo(city: City): Promise<CurrentWeather | null> {
    const { lat, lng } = cityAnchors[city];
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: String(lat), longitude: String(lng),
      current: 'temperature_2m,weather_code', timeformat: 'unixtime',
    }).toString();
    const raw = await fetchWeatherJson(url, city, 'open-meteo');
    if (raw === null) return null;
    const result = openMeteoResponse.safeParse(raw);
    if (!result.success) return weatherFailure(city, 'open-meteo', 'invalid_payload');
    const { time, temperature_2m, weather_code } = result.data.current;
    const age = Date.now() - time * 1_000;
    if (age > 90 * minutes || age < -15 * minutes) return weatherFailure(city, 'open-meteo', 'invalid_timestamp');
    return { temperatureC: temperature_2m, rainy: rainyCodes.has(weather_code), source: 'open-meteo' };
  }

  async function metNorway(city: City): Promise<CurrentWeather | null> {
    let forecast = forecasts.get(city);
    if (!forecast || forecast.expiresAt <= Date.now()) {
      const { lat, lng } = cityAnchors[city];
      const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
      url.search = new URLSearchParams({ lat: lat.toFixed(4), lon: lng.toFixed(4) }).toString();
      const raw = await fetchWeatherJson(url, city, 'met-norway', {
        'User-Agent': 'TwiggyGenie/1.0 (https://github.com/student-saipavan/twiggy-genie)',
      });
      const result = metNorwayResponse.safeParse(raw);
      if (raw !== null && !result.success) weatherFailure(city, 'met-norway', 'invalid_payload');
      forecast = { data: result.success ? result.data.properties : null, expiresAt: Date.now() + (result.success ? 180 : 5) * minutes };
      forecasts.set(city, forecast);
    }
    if (!forecast.data) return null;
    const now = Date.now();
    const age = now - Date.parse(forecast.data.meta.updated_at);
    if (age > 12 * 60 * minutes || age < -15 * minutes) return weatherFailure(city, 'met-norway', 'invalid_timestamp');
    const hours = forecast.data.timeseries;
    let hourly = hours[0];
    for (const entry of hours) {
      if (Date.parse(entry.time) > now) break;
      hourly = entry;
    }
    const offset = now - Date.parse(hourly.time);
    if (offset >= 60 * minutes || offset < -60 * minutes) return weatherFailure(city, 'met-norway', 'missing_current_hour');
    return {
      temperatureC: hourly.data.instant.details.air_temperature,
      rainy: /rain|sleet|thunder/.test(hourly.data.next_1_hours?.summary.symbol_code ?? ''),
      source: 'met-norway',
    };
  }

  return (city) => {
    const saved = cache.get(city);
    if (saved && saved.expiresAt > Date.now()) return Promise.resolve(saved.weather);
    const inFlight = pending.get(city);
    if (inFlight) return inFlight;
    const result = openMeteo(city).then((weather) => weather ?? metNorway(city)).then((weather) => {
      cache.set(city, { weather, expiresAt: Date.now() + (weather ? 5 * 60_000 : 30_000) });
      return weather;
    }).finally(() => pending.delete(city));
    pending.set(city, result);
    return result;
  };
}
