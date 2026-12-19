import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { cloud } from './cloud';
import { Goal } from './goals';
import { Total, totalFor } from './log';
import { Product } from './openfoodfacts';

// Saved meals ("recipes"): a named list of ingredients with amounts.
// Logging a saved meal adds each ingredient to the food log as one group.

export type Ingredient = { key: string; product: Product; amount: number };
export type Recipe = { id: string; name: string; items: Ingredient[]; updatedAt: number };

// Ingredients with the user's own version of each product (corrected values, potassium estimate)
// instead of the copy saved with the meal. Pass the list from useMyFoods().
export function freshItems<T extends Ingredient>(items: T[], mine: Product[]): T[] {
  if (!mine.length) return items;
  return items.map((it) => {
    const own = it.product.barcode ? mine.find((p) => p.barcode === it.product.barcode) : undefined;
    return own ? { ...it, product: own } : it;
  });
}

// Total for a goal over ingredients (see totalFor). An amount that is not a number (an empty or
// half-typed field) counts as unknown; for an 'avoid' goal (gluten) the amount does not matter.
export function mealTotal(goal: Goal, items: { product: Product; amount: number }[]): Total {
  const counted = goal.direction === 'avoid' ? items : items.filter((it) => Number.isFinite(it.amount));
  const t = totalFor(goal, counted.map((it) => ({ product: it.product, grams: Number.isFinite(it.amount) ? it.amount : 0 })));
  return { ...t, unknown: t.unknown + items.length - counted.length };
}

const KEY = 'mediplate.recipes.v1';
let recipes: Recipe[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

// A change can come before the stored data is read (a screen opened directly by a link or a
// web reload). Then the stored data is merged with it, and nothing is written before the read,
// so the change never overwrites what was stored. 'wiped' = cleared on purpose (sign out).
let wiped = false;
let loading: Promise<void> | null = null;
export function loadRecipes() {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const stored: Recipe[] = raw ? JSON.parse(raw) : [];
      if (wiped) return;
      const ids = new Set(recipes.map((r) => r.id));
      recipes = [...recipes, ...stored.filter((r) => !ids.has(r.id))];
    })
    .catch(() => {})
    .finally(() => {
      loaded = true;
      notify();
    });
  return loading;
}
const load = loadRecipes;

function save() {
  notify();
  void load().then(() => AsyncStorage.setItem(KEY, JSON.stringify(recipes))).catch(() => {});
}

export function saveRecipe(r: Omit<Recipe, 'updatedAt'>) {
  const next = { ...r, updatedAt: Date.now() };
  recipes = recipes.some((x) => x.id === r.id) ? recipes.map((x) => (x.id === r.id ? next : x)) : [next, ...recipes];
  save();
  cloud.mealUpsert(next);
}

export function deleteRecipe(id: string) {
  recipes = recipes.filter((r) => r.id !== id);
  save();
  cloud.mealDelete(id);
}

// ---- used by sync.ts ----
export const allRecipes = () => recipes;
export function mergeRecipes(remote: Recipe[]) {
  // newest version wins
  const byId = new Map(recipes.map((r) => [r.id, r]));
  let changed = false;
  for (const r of remote) {
    const mine = byId.get(r.id);
    if (!mine || r.updatedAt > mine.updatedAt) {
      byId.set(r.id, r);
      changed = true;
    }
  }
  if (changed) {
    recipes = [...byId.values()];
    save();
  }
}
export function resetRecipes() {
  wiped = true;
  recipes = [];
  save();
}

export function getRecipe(id: string | undefined) {
  return recipes.find((r) => r.id === id);
}

export function useRecipes() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { ready: loaded, recipes: [...recipes].sort((a, b) => b.updatedAt - a.updatedAt) };
}

// ---- Draft: the meal being created/edited. Product screens add ingredients to it. ----
export type Draft = { id: string; name: string; items: Ingredient[] };
let draft: Draft = { id: newKey(), name: '', items: [] };
const draftListeners = new Set<() => void>();

export function startDraft(from?: Recipe) {
  draft = from
    ? { id: from.id, name: from.name, items: from.items.map((i) => ({ ...i })) }
    : { id: newKey(), name: '', items: [] };
  draftListeners.forEach((l) => l());
}

export function updateDraft(patch: Partial<Draft>) {
  draft = { ...draft, ...patch };
  draftListeners.forEach((l) => l());
}

export function addToDraft(product: Product, amount: number) {
  updateDraft({ items: [...draft.items, { key: newKey(), product, amount }] });
}

export function useDraft() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    draftListeners.add(l);
    return () => {
      draftListeners.delete(l);
    };
  }, []);
  return draft;
}
