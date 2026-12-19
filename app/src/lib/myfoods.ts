import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { cloud } from './cloud';
import { Product } from './openfoodfacts';

// Products the user entered from the label, for products that are not in Open Food Facts.
// Stored on the phone for now; later in Supabase (foods.source = 'user').

const KEY = 'mediplate.myfoods.v1';
let foods: Product[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// A change can come before the stored data is read (a screen opened directly by a link or a
// web reload). Then the stored data is merged with it, and nothing is written before the read,
// so the change never overwrites what was stored. 'wiped' = cleared on purpose (sign out).
let wiped = false;
export function loadMyFoods() {
  if (loaded) return Promise.resolve();
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const stored: Product[] = raw ? JSON.parse(raw) : [];
      if (wiped) return;
      const codes = new Set(foods.map((p) => p.barcode));
      foods = [...foods, ...stored.filter((p) => !codes.has(p.barcode))];
    })
    .catch(() => {})
    .finally(() => {
      loaded = true;
      notify();
    });
  return loading;
}

function save() {
  notify();
  void loadMyFoods().then(() => AsyncStorage.setItem(KEY, JSON.stringify(foods))).catch(() => {});
}

export function saveMyFood(p: Product) {
  foods = [p, ...foods.filter((x) => x.barcode !== p.barcode)];
  save();
  cloud.foodUpsert(p);
}

export function deleteMyFood(barcode: string) {
  foods = foods.filter((x) => x.barcode !== barcode);
  save();
  cloud.foodDelete(barcode);
}

// ---- used by sync.ts ----
export const allMyFoods = () => foods;
export function mergeMyFoods(remote: Product[]) {
  const have = new Set(foods.map((f) => f.barcode));
  const add = remote.filter((p) => !have.has(p.barcode));
  if (add.length) {
    foods = [...foods, ...add];
    save();
  }
}
export function resetMyFoods() {
  wiped = true;
  foods = [];
  save();
}

// A 12-digit UPC-A code and the same code with a leading 0 (EAN-13) are the same product:
// the other form of the code, or the code itself when it has no other form.
const altCode = (c: string) => (/^\d{12}$/.test(c) ? `0${c}` : /^0\d{12}$/.test(c) ? c.slice(1) : c);

// The exact barcode first, then its other form.
const findMine = (barcode: string) =>
  foods.find((x) => x.barcode === barcode) ?? foods.find((x) => x.barcode === altCode(barcode));

export async function myFoodByBarcode(barcode: string) {
  await loadMyFoods();
  return findMine(barcode) ?? null;
}

// The user's own version of a product (corrected values, potassium estimate) instead of the
// Open Food Facts copy with the same barcode (or its other form). Use it on every product from a
// search, scan or swap list, after the list is loaded (loadMyFoods, myFoodByBarcode or searchMyFoods).
export const preferMine = (p: Product): Product => findMine(p.barcode) ?? p;

export async function searchMyFoods(query: string) {
  await loadMyFoods();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return foods.filter((p) => {
    const text = `${p.name} ${p.brand}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function useMyFoods() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    loadMyFoods();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return foods;
}
