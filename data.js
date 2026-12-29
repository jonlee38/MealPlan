// Structured data & constants for the January 2027 Weight-Loss Tracker

const APP_STORAGE_KEY = 'jan2027_weight_loss_tracker_v1';

const USER_GOALS = {
  planStartDate: '2026-12-28',
  startWeight: 212.0,
  checkpointWeight: 200.0,
  targetWeight: 190.0,
  targetWeeklyLoss: 2.0, // lbs/week steady pace reference
  height: '6\'0"',
  calorieMin: 1800,
  calorieTarget: 1850,
  wiggleRoomMax: 1950, // +100 kcal wiggle ceiling
  proteinMin: 160,
  proteinTarget: 170,
  proteinMax: 175,
  walkMinKm: 3.0,
  morningWalkKm: 1.5,
  weeklyWorkoutTarget: 5,
  waterTargetLiters: 2.5,
  milestones: [210, 205, 200, 195, 190],
};

const CONTEXT_TAGS = [
  { id: 'high_sodium', label: 'High Sodium' },
  { id: 'good_sleep', label: 'Good Sleep' },
  { id: 'hungry', label: 'Hungry' },
  { id: 'eating_out', label: 'Eating Out' },
  { id: 'sore', label: 'Sore' },
  { id: 'low_energy', label: 'Low Energy' },
  { id: 'crushed_it', label: 'Crushed It' },
];

const BREAKFAST_OPTIONS = [
  {
    id: 'vector',
    name: 'Vector Cereal + 2% Milk',
    tag: 'Workout Day · 5×/wk',
    details: '95g Kellogg\'s Vector cereal + ½ cup 2% milk',
    kcal: 440,
    protein: 14,
    carbs: 84,
    fat: 6.5,
  },
  {
    id: 'eggs_toast',
    name: 'Eggs & Whole Wheat Toast',
    tag: 'Rest Day · 2×/wk',
    details: '2 large eggs (no pan butter) + 1 slice whole wheat toast + 1 tsp butter',
    kcal: 270,
    protein: 16,
    carbs: 17,
    fat: 15,
  },
];

const POST_WORKOUT_ITEMS = [
  {
    id: 'fairlife',
    name: 'Fairlife 30g Chocolate Shake',
    details: '1 bottle · 2g sugar · 2.5g fat',
    kcal: 150,
    protein: 30,
    carbs: 4,
    fat: 2.5,
  },
  {
    id: 'yogurt',
    name: '0% Vanilla Greek Yogurt',
    details: '¾ cup / 175g · 16g carbs · 0g fat',
    kcal: 135,
    protein: 14.5,
    carbs: 16,
    fat: 0,
  },
];

const LUNCH_BASE = {
  id: 'turkey_sandwich',
  name: 'Turkey Sandwich + Apple',
  details: '170g Maple Leaf Natural Selections Oven Roasted Turkey Breast + 2 slices whole wheat + mustard + lettuce/tomato + cucumber/peppers + 1 whole apple',
  kcal: 480,
  protein: 45,
};

const LUNCH_ADDONS = {
  mayo: [
    { id: 'none', label: 'No Mayo', kcal: 0, protein: 0 },
    { id: 'light', label: 'Light Mayo (1 tsp)', kcal: 18, protein: 0 },
    { id: 'regular', label: 'Regular Mayo (1 tsp)', kcal: 33, protein: 0 },
  ],
  cheese: [
    { id: 'none', label: 'No Cheese', kcal: 0, protein: 0 },
    { id: 'light', label: 'Light Slice', kcal: 45, protein: 0 },
    { id: 'regular', label: 'Regular Slice', kcal: 95, protein: 6 },
  ],
};

const DRINKS_CONFIG = {
  coffee: {
    name: 'Coffee w/ Splash of 2% Milk',
    details: '2–3×/day (7am & 9am) · ~15 kcal per cup',
    kcalPerCup: 15,
    maxCups: 5,
  },
  biosteel: {
    id: 'biosteel',
    name: 'BioSteel Hydration Mix',
    details: '1 scoop across 2L water',
    kcal: 8,
    protein: 0,
  },
};

const SNACK_ITEMS = [
  {
    id: 'almonds',
    name: '15 Almonds',
    details: 'Skip on 95g Vector days; optional on Egg & Toast days',
    kcal: 105,
    protein: 4,
    warnOnVector: true,
  },
  {
    id: 'popcorn',
    name: 'Air-Popped Popcorn',
    details: 'Microwave · 25g unpopped kernels (~3 cups popped)',
    kcal: 95,
    protein: 3,
    warnOnVector: false,
  },
];

const DINNER_ROTATION = [
  {
    id: 'turkey_tacos',
    dayNum: 1,
    name: 'Turkey Tacos (Taco Bowl)',
    kcal: 540,
    protein: 62,
    plating: '200g lean ground turkey, lettuce, salsa, jalapeños, 2 tbsp cheese, 2 tbsp 0% Greek yogurt.',
  },
  {
    id: 'spaghetti_meatballs',
    dayNum: 2,
    name: 'Spaghetti & Meatballs',
    kcal: 620,
    protein: 55,
    plating: '½ cup cooked spaghetti, extra marinara, 6–7 oz lean meatballs, big side salad or green beans.',
  },
  {
    id: 'naan_pizza',
    dayNum: 3,
    name: 'Homemade Naan Pizza',
    kcal: 610,
    protein: 58,
    plating: '1 naan, ⅓ cup part-skim mozzarella, 5–6 oz diced chicken breast, peppers/mushrooms/onions + side salad.',
  },
  {
    id: 'white_fish',
    dayNum: 4,
    name: 'Air-Fried White Fish',
    kcal: 550,
    protein: 55,
    plating: '7–8 oz white fish, ½ cup potatoes/fries, half plate broccoli, peas, or green beans.',
  },
  {
    id: 'hamburgers',
    dayNum: 5,
    name: 'Kirkland Hamburgers',
    kcal: 630,
    protein: 54,
    plating: '1.5 patties (bunless in lettuce wrap OR 1 thin bun + 3 oz chicken), pickles/tomato/mustard + roasted veggies.',
  },
  {
    id: 'sobeys_chicken',
    dayNum: 6,
    name: 'Sobeys Chicken & Potatoes',
    kcal: 530,
    protein: 64,
    plating: '7 oz skinless breast meat, ½ cup roasted potatoes, steamed veggies.',
  },
  {
    id: 'shrimp_paella',
    dayNum: 7,
    name: 'Shrimp & Rice Paella',
    kcal: 560,
    protein: 52,
    plating: '¾ cup paella rice, 7–8 oz shrimp, extra peas/peppers, 2–3 chorizo slices.',
  },
];

const TACTICAL_BACKUPS = [
  {
    id: 'extra_fairlife',
    name: 'Extra Fairlife 30g Shake',
    details: 'Tactical protein boost · 1 bottle',
    kcal: 150,
    protein: 30,
  },
  {
    id: 'whey_isolate',
    name: 'Whey Isolate Scoop',
    details: 'Tactical protein boost · 1 scoop',
    kcal: 125,
    protein: 26,
  },
];

// Ongoing YYYY-MM-DD local date helpers (starts 2026-12-28 and continues indefinitely)
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateKey(key) {
  if (typeof key !== 'string' || !DATE_KEY_RE.test(key)) return false;
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function toDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function getTodayDateKey() {
  return toDateKey(new Date());
}

function addDaysToKey(dateKey, deltaDays) {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toDateKey(dt);
}

function diffDaysBetweenKeys(startKey, endKey) {
  const a = parseDateKey(startKey);
  const b = parseDateKey(endKey);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function formatDateInfo(dateKey) {
  const dt = parseDateKey(dateKey);
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'short' });
  const weekdayLong = dt.toLocaleDateString('en-US', { weekday: 'long' });
  const monthShort = dt.toLocaleDateString('en-US', { month: 'short' });
  const monthLong = dt.toLocaleDateString('en-US', { month: 'long' });
  const day = dt.getDate();
  const year = dt.getFullYear();
  return {
    dateKey,
    year,
    monthIndex: dt.getMonth(),
    day,
    dayOfWeek: dt.getDay(), // 0 = Sun ... 6 = Sat
    weekday,
    weekdayLong,
    monthShort,
    monthLong,
    shortLabel: `${weekday}, ${monthShort} ${day}`,
    compactLabel: `${monthShort} ${day}`,
    monthYearLabel: `${monthLong} ${year}`,
    fullLabel: `${weekdayLong}, ${monthLong} ${day}, ${year}`,
  };
}

function getJanDateKey(dayNum) {
  return `2027-01-${String(dayNum).padStart(2, '0')}`;
}

function createEmptyDayLog() {
  return {
    breakfast: null, // 'vector' | 'eggs_toast' | null
    postWorkout: {
      fairlife: false,
      yogurt: false,
    },
    lunch: {
      turkeySandwich: false,
      mayo: 'none', // 'none' | 'light' | 'regular'
      cheese: 'none', // 'none' | 'light' | 'regular'
      customLunchId: null, // id from customLunches or null
    },
    drinks: {
      coffeeCups: 0,
      biosteel: false,
      waterLiters: 0,
    },
    snacks: {
      almonds: false,
      popcorn: false,
    },
    dinnerId: null, // one of DINNER_ROTATION ids or null
    backups: {
      extra_fairlife: false,
      whey_isolate: false,
    },
    customItems: [], // [{ id, name, kcal, protein }]
    activity: {
      morningWalk: false, // 1.5 km warm-up walk
      walk3km: false, // >= 3 km target completed
      walkKm: 0,
      workout30m: false,
    },
    weight: null, // number in lbs or null
    tags: [], // array of CONTEXT_TAGS ids
    notes: '',
  };
}
