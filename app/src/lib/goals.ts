import { Product } from './openfoodfacts';

// Health goals the app can track with the data we have today.
// All default targets are [placeholder] values until medically reviewed.

export type GoalId = 'salt' | 'chol' | 'sugar' | 'kidney' | 'fiber' | 'gluten' | 'protein' | 'energy';
export type Direction = 'max' | 'min' | 'avoid';

export type Goal = {
  id: GoalId;
  name: string;
  why: string;
  nutrient: string;
  unit: 'g' | 'mg' | 'kcal' | 'items';
  direction: Direction;
  defaultTarget: number;
  per100: (p: Product) => number | null;
  // extra = tracked on the side (protein, calories); never the main goal while a medical goal is chosen
  extra?: boolean;
};

export const GOALS: Goal[] = [
  { id: 'salt', name: 'Less salt', why: 'Blood pressure, heart, kidneys', nutrient: 'Salt', unit: 'g', direction: 'max', defaultTarget: 6, per100: (p) => p.per100.saltG },
  { id: 'chol', name: 'Lower cholesterol', why: 'High LDL, heart and vessels', nutrient: 'Saturated fat', unit: 'g', direction: 'max', defaultTarget: 20, per100: (p) => p.per100.satFatG },
  { id: 'sugar', name: 'Blood sugar', why: 'Diabetes, prediabetes', nutrient: 'Carbohydrates', unit: 'g', direction: 'max', defaultTarget: 200, per100: (p) => p.per100.carbsG },
  { id: 'kidney', name: 'Kidney diet', why: 'Chronic kidney disease', nutrient: 'Potassium', unit: 'mg', direction: 'max', defaultTarget: 2000, per100: (p) => p.per100.potassiumMg },
  { id: 'fiber', name: 'More fibre', why: 'Bowel health, cholesterol', nutrient: 'Fibre', unit: 'g', direction: 'min', defaultTarget: 30, per100: (p) => p.per100.fiberG },
  { id: 'gluten', name: 'Gluten-free', why: 'Coeliac disease', nutrient: 'Gluten', unit: 'items', direction: 'avoid', defaultTarget: 0, per100: () => null },
  // extras: shown below the medical goals
  { id: 'protein', name: 'Protein', why: 'Muscle, recovery, feeling full', nutrient: 'Protein', unit: 'g', direction: 'min', defaultTarget: 60, per100: (p) => p.per100.proteinG ?? null, extra: true },
  { id: 'energy', name: 'Calories', why: 'Body weight', nutrient: 'Calories', unit: 'kcal', direction: 'max', defaultTarget: 2000, per100: (p) => p.per100.energyKcal ?? null, extra: true },
];

export const goalById = (id: string) => GOALS.find((g) => g.id === id);

// Amount of the goal's nutrient in a portion. null = unknown (never counted as 0).
export function amountFor(goal: Goal, product: Product, amount: number): number | null {
  // 'may contain gluten' (traces) counts as gluten: it must never count as gluten-free
  if (goal.direction === 'avoid') return product.containsGluten || product.glutenTraces ? 1 : product.containsGluten === null ? null : 0;
  const v = goal.per100(product);
  return v === null ? null : (v * amount) / 100;
}

export function fmt(goal: Goal, v: number, precise = false): string {
  if (goal.unit === 'items') return `${Math.round(v)}`;
  if (goal.unit === 'mg') return `${Math.round(v)} mg`;
  if (goal.unit === 'kcal') return `${Math.round(v)} kcal`;
  return `${v.toFixed(precise ? 2 : 1)} g`;
}

// The default targets are placeholders until a doctor has reviewed them, so they are shown in
// [brackets]. A number the patient (or their dietitian) chose is shown as it is.
export function fmtTarget(goal: Goal, target: number): string {
  if (goal.direction === 'avoid') return 'none';
  const text = goal.unit === 'mg' || goal.unit === 'kcal' ? `${Math.round(target)} ${goal.unit}` : `${target} g`;
  return target === goal.defaultTarget ? `[${text}]` : text;
}

export type Meter = { pct: number; color: string; status: string; over: boolean };

export function meter(goal: Goal, total: number, target: number, palette: { ok: string; near: string; over: string }): Meter {
  if (goal.direction === 'avoid') {
    const over = total > 0;
    return { pct: over ? 1 : 0, color: over ? palette.over : palette.ok, over, status: over ? `${total} product(s) with gluten today` : 'No gluten logged today' };
  }
  const pct = target > 0 ? Math.min(1, total / target) : 0;
  if (goal.direction === 'min') {
    const done = total >= target;
    return { pct, color: palette.ok, over: false, status: done ? 'Goal reached' : `${fmt(goal, target - total)} to go` };
  }
  const left = target - total;
  return {
    pct,
    over: left < 0,
    color: left < 0 ? palette.over : pct >= 0.8 ? palette.near : palette.ok,
    status: left >= 0 ? `${fmt(goal, left)} left today` : `${fmt(goal, -left)} over your target`,
  };
}
