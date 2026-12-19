import { createClient } from '@supabase/supabase-js';

// Public (publishable) key only; access is limited by row level security in the database.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined;
export const supabase = url && key ? createClient(url, key) : null;

// ---- Same goal logic as the app (app/src/lib/goals.ts). Targets are [placeholder] until reviewed. ----
export type Product = {
  name: string;
  brand?: string;
  imageUrl?: string | null;
  unit?: 'g' | 'ml';
  containsGluten?: boolean | null;
  glutenTraces?: boolean; // 'may contain gluten' on the label; never counts as gluten-free
  per100: { saltG: number | null; satFatG: number | null; carbsG: number | null; sugarsG: number | null; fiberG: number | null; potassiumMg: number | null; proteinG?: number | null; energyKcal?: number | null };
  // missing on products logged before Dec 2026 (those came from Open Food Facts)
  source?: 'openfoodfacts' | 'user' | 'nevo' | 'cofid'; // 'user' = entered by the patient; 'nevo' / 'cofid' = generic food
  // potassium taken from a similar generic food (shown with ≈); potassiumSource = the database it came from
  // (estimates saved before Dec 2026 lack it)
  estimated?: { potassium?: string; potassiumSource?: 'cofid' | 'nevo' };
};

// Generic foods (CoFID for the UK, NEVO for NL) have no brand or barcode.
export const isGeneric = (p: Product) => p.source === 'nevo' || p.source === 'cofid';
export const genericName = (p: Product) => (p.source === 'cofid' ? 'CoFID' : 'NEVO');

// The database a potassium estimate came from, or null for older estimates that did not store it.
export function estimateSourceName(p: Product) {
  const s = p.estimated?.potassiumSource;
  return s === 'cofid' ? 'CoFID 2021 (OHID)' : s === 'nevo' ? 'NEVO-online (RIVM)' : null;
}

export function brandLabel(p: Product) {
  if (isGeneric(p)) return `Generic food (${genericName(p)})`;
  if (p.source === 'user') return p.brand ? `${p.brand} · patient's own entry` : "Patient's own entry";
  return p.brand || 'Unknown brand';
}

// The value is an estimate: potassium taken from a similar generic food, or gluten guessed
// from the type of a generic food (CoFID and NEVO have no allergen data).
export function isEstimate(goal: Goal, p: Product) {
  if (goal.direction === 'avoid') return isGeneric(p) && p.containsGluten != null;
  return goal.id === 'kidney' && !!p.estimated?.potassium;
}

// 'may contain gluten' on a product whose allergen list has no gluten
export const mayContainGluten = (p: Product) => !!p.glutenTraces && !p.containsGluten;

export type GoalId = 'salt' | 'chol' | 'sugar' | 'kidney' | 'fiber' | 'gluten' | 'protein' | 'energy';
export type Goal = {
  id: GoalId;
  name: string;
  nutrient: string;
  unit: 'g' | 'mg' | 'kcal' | 'items';
  extra?: boolean; // protein, calories: tracked on the side, never the main goal
  direction: 'max' | 'min' | 'avoid';
  defaultTarget: number;
  per100: (p: Product) => number | null;
};

export const GOALS: Goal[] = [
  { id: 'salt', name: 'Less salt', nutrient: 'Salt', unit: 'g', direction: 'max', defaultTarget: 6, per100: (p) => p.per100?.saltG ?? null },
  { id: 'chol', name: 'Lower cholesterol', nutrient: 'Saturated fat', unit: 'g', direction: 'max', defaultTarget: 20, per100: (p) => p.per100?.satFatG ?? null },
  { id: 'sugar', name: 'Blood sugar', nutrient: 'Carbohydrates', unit: 'g', direction: 'max', defaultTarget: 200, per100: (p) => p.per100?.carbsG ?? null },
  { id: 'kidney', name: 'Kidney diet', nutrient: 'Potassium', unit: 'mg', direction: 'max', defaultTarget: 2000, per100: (p) => p.per100?.potassiumMg ?? null },
  { id: 'fiber', name: 'More fibre', nutrient: 'Fibre', unit: 'g', direction: 'min', defaultTarget: 30, per100: (p) => p.per100?.fiberG ?? null },
  { id: 'gluten', name: 'Gluten-free', nutrient: 'Gluten', unit: 'items', direction: 'avoid', defaultTarget: 0, per100: () => null },
  { id: 'protein', name: 'Protein', nutrient: 'Protein', unit: 'g', direction: 'min', defaultTarget: 60, per100: (p) => p.per100?.proteinG ?? null, extra: true },
  { id: 'energy', name: 'Calories', nutrient: 'Calories', unit: 'kcal', direction: 'max', defaultTarget: 2000, per100: (p) => p.per100?.energyKcal ?? null, extra: true },
];
export const goalById = (id: string) => GOALS.find((g) => g.id === id);

export function amountFor(goal: Goal, p: Product, amount: number): number | null {
  if (goal.direction === 'avoid') return p.containsGluten == null ? null : p.containsGluten ? 1 : 0;
  const v = goal.per100(p);
  return v == null ? null : (v * amount) / 100;
}

export function fmt(goal: Goal, v: number, precise = false) {
  if (goal.unit === 'items') return `${Math.round(v)}`;
  if (goal.unit === 'mg') return `${Math.round(v)} mg`;
  if (goal.unit === 'kcal') return `${Math.round(v)} kcal`;
  return `${v.toFixed(precise ? 2 : 1)} g`;
}

export function fmtTarget(goal: Goal, t: number) {
  if (goal.direction === 'avoid') return 'none';
  return goal.unit === 'mg' || goal.unit === 'kcal' ? `${Math.round(t)} ${goal.unit}` : `${t} g`;
}

// A null target (or no goal row) means the default, which is a [placeholder] until reviewed.
export function fmtTargetOf(goal: Goal, target: number | null, short = false) {
  if (goal.direction === 'avoid' || target != null) return fmtTarget(goal, target ?? goal.defaultTarget);
  return `[${fmtTarget(goal, goal.defaultTarget)}]${short ? '' : ' (default, placeholder)'}`;
}

// ---- rows ----
export type LogRow = {
  client_id: string;
  eaten_on: string;
  meal: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  grams: number;
  product: Product;
  portion: { label: string; count: number } | null;
  group_name: string | null;
  created_at: string;
};
export type GoalRow = { goal_id: string; rank: number; target: number | null; set_by: string | null };
export type LinkRow = { id: string; code: string; status: 'pending' | 'active' | 'revoked'; share_log: boolean; patient_id: string | null; created_at: string };

export const MEALS = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snacks' },
] as const;

export function totalFor(goal: Goal, rows: LogRow[]) {
  let total = 0;
  let unknown = 0;
  let estimated = 0; // counted values that are estimates
  let traces = 0; // gluten goal: 'may contain gluten' items (not counted as gluten)
  for (const r of rows) {
    if (goal.direction === 'avoid' && mayContainGluten(r.product)) {
      traces++;
      continue;
    }
    const v = amountFor(goal, r.product, Number(r.grams));
    if (v == null) unknown++;
    else {
      total += v;
      if (isEstimate(goal, r.product)) estimated++;
    }
  }
  return { total, unknown, estimated, traces };
}

// The day's count for charts and averages. Gluten (avoid) also counts 'may contain gluten' items,
// as the app does, so a day with only those items never looks gluten-free.
export const countedTotal = (goal: Goal, t: { total: number; traces: number }) => (goal.direction === 'avoid' ? t.total + t.traces : t.total);

export function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function lastDays(n: number, end = new Date()) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(end);
    d.setDate(d.getDate() - (n - 1 - i));
    return isoDay(d);
  });
}
