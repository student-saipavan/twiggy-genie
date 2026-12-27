import type { Coordinates, ProfileView } from '../../../src/profile-options.js';

export type Location = { point: Coordinates; source: 'profile_pin' | 'city_anchor' };

export const cityAnchors: Record<ProfileView['city'], Coordinates> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Delhi: { lat: 28.6139, lng: 77.2090 },
  Hyderabad: { lat: 17.3850, lng: 78.4867 },
  Mumbai: { lat: 19.0760, lng: 72.8777 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function deliveryLocation(profile: ProfileView, evalUser: boolean): Location | null {
  if (profile.delivery_location) return { point: profile.delivery_location, source: 'profile_pin' };
  return evalUser ? { point: cityAnchors[profile.city], source: 'city_anchor' } : null;
}

const radians = (degrees: number) => degrees * Math.PI / 180;

export function estimateTravel(restaurant: Coordinates, location: Location | null) {
  if (!location || !Number.isFinite(restaurant.lat) || !Number.isFinite(restaurant.lng)
    || Math.abs(restaurant.lat) > 90 || Math.abs(restaurant.lng) > 180) return null;

  const { lat, lng } = location.point;
  const a = Math.sin(radians(lat - restaurant.lat) / 2) ** 2
    + Math.cos(radians(restaurant.lat)) * Math.cos(radians(lat)) * Math.sin(radians(lng - restaurant.lng) / 2) ** 2;
  const distance = 2 * 6_371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
  return {
    distance_km: Math.round(distance * 10) / 10,
    travel_minutes: 3 + Math.ceil(distance * 1.25 * 60 / 27),
    source: location.source,
  };
}

export type Travel = ReturnType<typeof estimateTravel>;

export function estimateDelivery(prepMinutes: number, travel: Travel) {
  return travel && Number.isInteger(prepMinutes) && prepMinutes > 0 ? prepMinutes + travel.travel_minutes : null;
}
