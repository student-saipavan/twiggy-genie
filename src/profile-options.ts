export const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'] as const;

export const dietLabels = {
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Vegetarian with eggs',
  nonveg: 'Non-vegetarian',
} as const;

export const allergenLabels = {
  dairy: 'Dairy',
  egg: 'Egg',
  gluten: 'Gluten',
  peanut: 'Peanuts',
  shellfish: 'Shellfish',
  soy: 'Soy',
  tree_nut: 'Tree nuts',
} as const;

export type Coordinates = { lat: number; lng: number };

export type ProfileView = {
  address: string | null;
  city: (typeof cities)[number];
  diet: keyof typeof dietLabels;
  allergens: string[];
  budget: number;
  delivery_location?: Coordinates;
};

export type AccountView = { id: string; email: string | null; profile: ProfileView };
