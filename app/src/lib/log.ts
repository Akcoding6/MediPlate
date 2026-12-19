import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { cloud } from './cloud';
import { amountFor, fmt, Goal } from './goals';
import { Product } from './openfoodfacts';

// Local food log (stored on the phone). Moves to Supabase once accounts exist.

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MEALS: { id: Meal; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snack' },
];

export type LogEntry = {
  id: string;
  date: string; // YYYY-MM-DD (local)
  meal: Meal;
  grams: number;
  product: Product; // snapshot, so the log stays correct if the database changes
  group?: { id: string; name: string }; // set when logged as part of a saved meal
  portion?: { label: string; count: number }; // e.g. 2 x "slice"; grams is still the source of truth
};

const KEY = 'mediplate.log.v1';
let entries: LogEntry[] = [];
let loaded = false;
const listeners = new Set<() => void>();

// Products seen in search, so the product screen can open them without a new request.
export const productCache = new Map<string, Product>();

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// A change can come before the stored data is read (a screen opened directly by a link or a
// web reload). Then the stored data is merged with it, and nothing is written before the read,
// so the change never overwrites what was stored. 'wiped' = cleared on purpose (sign out).
let wiped = false;
let loading: Promise<void> | null = null;
export function loadLog() {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const stored: LogEntry[] = raw ? JSON.parse(raw) : [];
      if (wiped) return;
      const ids = new Set(stored.map((e) => e.id));
      entries = [...stored, ...entries.filter((e) => !ids.has(e.id))];
    })
    .catch(() => {})
    .finally(() => {
      loaded = true;
      listeners.forEach((l) => l());
    });
  return loading;
}
const load = loadLog;

function save() {
  listeners.forEach((l) => l());
  void load().then(() => AsyncStorage.setItem(KEY, JSON.stringify(entries))).catch(() => {});
}

// ---- used by sync.ts ----
export const allEntries = () => entries;
export function mergeEntries(remote: LogEntry[]) {
  const have = new Set(entries.map((e) => e.id));
  const add = remote.filter((e) => !have.has(e.id));
  if (add.length) {
    entries = [...entries, ...add];
    save();
  }
}
export function resetLog() {
  wiped = true;
  entries = [];
  save();
}

export function addEntry(e: Omit<LogEntry, 'id' | 'date'>) {
  const entry = { ...e, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date: today() };
  entries = [...entries, entry];
  save();
  cloud.logUpsert(entry);
}

// Log a saved meal: every ingredient becomes an entry in one group.
export function addGroup(name: string, meal: Meal, items: { product: Product; amount: number }[]) {
  const groupId = `g-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const date = today();
  const added: LogEntry[] = items.map((it, i) => ({
    id: `${groupId}-${i}`,
    date,
    meal,
    grams: it.amount,
    product: it.product,
    group: { id: groupId, name },
  }));
  entries = [...entries, ...added];
  save();
  added.forEach(cloud.logUpsert);
}

// Removed entries with their place in the log, so "Undo" can put them back where they were.
export type Removed = { entry: LogEntry; index: number }[];

function removeWhere(match: (e: LogEntry) => boolean): Removed {
  const gone: Removed = [];
  entries.forEach((entry, index) => {
    if (match(entry)) gone.push({ entry, index });
  });
  if (!gone.length) return gone;
  entries = entries.filter((e) => !match(e));
  save();
  gone.forEach((r) => cloud.logDelete(r.entry.id));
  return gone;
}

export function removeGroup(groupId: string): Removed {
  return removeWhere((e) => e.group?.id === groupId);
}

export function removeEntry(id: string): Removed {
  return removeWhere((e) => e.id === id);
}

// Undo a removal: the same entries (same ids) go back in their old place, also in the cloud.
export function restoreEntries(removed: Removed) {
  const have = new Set(entries.map((e) => e.id));
  const back = removed.filter((r) => !have.has(r.entry.id)).sort((a, b) => a.index - b.index);
  if (!back.length) return;
  const next = [...entries];
  for (const r of back) next.splice(Math.min(r.index, next.length), 0, r.entry);
  entries = next;
  save();
  back.forEach((r) => cloud.logUpsert(r.entry));
}

// The current day (YYYY-MM-DD). Changes at midnight and when the app comes back to the
// foreground on a new day, so screens never keep showing yesterday as "today".
export function useToday() {
  const [day, setDay] = useState(today);
  useEffect(() => {
    const check = () => setDay(today());
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
      timer = setTimeout(() => {
        check();
        schedule();
      }, next.getTime() - now.getTime());
    };
    schedule();
    return () => {
      sub.remove();
      clearTimeout(timer);
    };
  }, []);
  return day;
}

export function useLog(date = today()) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { ready: loaded, entries: entries.filter((e) => e.date === date) };
}

// All entries from `from` (YYYY-MM-DD) up to and including today.
export function useEntriesSince(from: string) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { ready: loaded, entries: entries.filter((e) => e.date >= from) };
}

export function dayString(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The last n days as YYYY-MM-DD, oldest first, ending on `end` (default today).
export function lastDays(n: number, end: string = today()) {
  const [y, m, d] = end.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => dayString(new Date(y, m - 1, d - (n - 1 - i))));
}

// A food amount: a log entry, or a saved-meal ingredient as { product, grams: amount }.
type Counted = { product: Product; grams: number };

// Whether the goal's value for this product is an estimate (a potassium value the user took
// from a similar generic food). Shown with ≈.
export const isEstimate = (goal: Goal, p: Product) => goal.id === 'kidney' && !!p.estimated?.potassium;

// Amount of a goal's nutrient in an entry; null if unknown.
export function entryAmount(goal: Goal, e: Counted): number | null {
  // 'may contain gluten' (traces) counts as gluten: it is never gluten-free
  if (goal.direction === 'avoid' && e.product.glutenTraces) return 1;
  // entries saved before these fields existed
  const product = { ...e.product, containsGluten: e.product.containsGluten ?? null };
  return amountFor(goal, product, e.grams);
}

export type Total = { total: number; unknown: number; estimated: number };

// Sum for a goal over entries; unknown values are skipped and counted separately.
// estimated = how many of the counted values are estimates.
export function totalFor(goal: Goal, list: Counted[]): Total {
  let total = 0;
  let unknown = 0;
  let estimated = 0;
  for (const e of list) {
    const v = entryAmount(goal, e);
    if (v === null) unknown++;
    else {
      total += v;
      if (isEstimate(goal, e.product)) estimated++;
    }
  }
  return { total, unknown, estimated };
}

// A total of `count` items: 'unknown' when no value is known, '≈ 950 mg' when it includes estimates.
export function fmtTotal(goal: Goal, t: Total, count: number, precise = false) {
  if (count > 0 && t.unknown === count) return 'unknown';
  return `${t.estimated ? '≈ ' : ''}${fmt(goal, t.total, precise)}`;
}

// The same with the nutrient: "0.40 g salt", "≈ 950 mg potassium" or "salt unknown".
export function totalText(goal: Goal, t: Total, count: number, precise = false) {
  const nutrient = goal.nutrient.toLowerCase();
  const v = fmtTotal(goal, t, count, precise);
  return v === 'unknown' ? `${nutrient} unknown` : `${v} ${nutrient}`;
}

// What a total leaves out or estimates: "2 unknown · includes 1 estimate" ('' when nothing).
export function totalNote(t: Total, count: number) {
  return [
    t.unknown > 0 && t.unknown < count ? `${t.unknown} unknown` : '',
    t.estimated > 0 ? `includes ${t.estimated} estimate${t.estimated === 1 ? '' : 's'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
