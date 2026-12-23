import { allergenLabels, type ProfileView } from '../../../src/profile-options.js';
import { ApiError } from '../http.js';

type DietaryDish = { vegType: 'veg' | 'egg' | 'nonveg'; jainFriendly: boolean; allergens: string[] };
type Diet = ProfileView['diet'];

export function matchesDiet(dish: DietaryDish, diet?: Diet | null) {
  switch (diet) {
    case 'jain': return dish.vegType === 'veg' && dish.jainFriendly;
    case 'veg': return dish.vegType === 'veg';
    case 'eggetarian': return dish.vegType === 'veg' || dish.vegType === 'egg';
    default: return true;
  }
}

export function restrictionsFor(profile: ProfileView, requestDiet?: Diet | null, requestAllergens?: string[]) {
  return { diet: profile.diet, requestDiet, allergens: [...new Set([...profile.allergens, ...(requestAllergens ?? [])])] };
}

export function unverifiedAllergens(labels: string[]) {
  return labels.some((label) => !Object.hasOwn(allergenLabels, label))
    ? new ApiError(409, 'ALLERGEN_UNVERIFIED', 'The catalogue cannot verify one of your allergens. No dish can be confirmed safe for this request.')
    : null;
}

export function checkFood(dish: DietaryDish, restrictions: ReturnType<typeof restrictionsFor>): ApiError | null {
  if (!matchesDiet(dish, restrictions.diet) || !matchesDiet(dish, restrictions.requestDiet)) {
    return new ApiError(409, 'DIET_CONFLICT', 'This dish does not fit your diet. Choose a compatible dish.');
  }
  const unverified = unverifiedAllergens(restrictions.allergens);
  if (unverified) return unverified;
  const tagged = dish.vegType === 'egg' ? [...dish.allergens, 'egg'] : dish.allergens;
  if (restrictions.allergens.some((label) => tagged.includes(label))) {
    return new ApiError(409, 'ALLERGEN_CONFLICT', 'This dish contains an allergen you avoid. Choose another dish.');
  }
  return null;
}
