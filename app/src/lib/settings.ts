import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { cloud } from './cloud';
import { Goal, GoalId, goalById, GOALS } from './goals';
import { Region, setRegion } from './region';

// User settings, stored on the phone for now (moves to Supabase with accounts).
export type Settings = {
  onboarded: boolean;
  goals: GoalId[]; // first one is the main goal (big ring on Today)
  targets: Partial<Record<GoalId, number>>;
  region?: Region; // where the user shops; missing = United Kingdom
};

const KEY = 'mediplate.settings.v1';
let settings: Settings = { onboarded: false, goals: ['salt'], targets: {} };
let loaded = false;
const listeners = new Set<() => void>();

const DEFAULTS: Settings = { onboarded: false, goals: ['salt'], targets: {} };
// A change made before the stored settings were read (a screen opened directly by a link)
// wins over them, and nothing is written before the read, so it never overwrites them.
let changedBeforeLoad = false;
let loading: Promise<void> | null = null;
export function loadSettings() {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (raw && !changedBeforeLoad) settings = { ...settings, ...JSON.parse(raw) };
      setRegion(settings.region);
    })
    .catch(() => {})
    .finally(() => {
      loaded = true;
      listeners.forEach((l) => l());
    });
  return loading;
}
const load = loadSettings;

function store(next: Settings) {
  if (!loaded) changedBeforeLoad = true;
  settings = next;
  setRegion(settings.region);
  listeners.forEach((l) => l());
  void load().then(() => AsyncStorage.setItem(KEY, JSON.stringify(settings))).catch(() => {});
}

export function updateSettings(patch: Partial<Settings>) {
  const prevRegion = settings.region;
  store({ ...settings, ...patch });
  if (settings.onboarded && (patch.goals || patch.targets || patch.onboarded)) cloud.goals(settings.goals, settings.targets);
  if (patch.region && patch.region !== prevRegion) cloud.region(patch.region);
}

// ---- used by sync.ts ----
export const getSettings = () => settings;
// Values from the account: goals and targets (null = keep the phone's) and the country, when stored.
export const settingsFromCloud = (fromCloud: { goals: GoalId[]; targets: Settings['targets'] } | null, region?: Region) =>
  store({
    ...settings,
    ...(fromCloud ? { onboarded: true, goals: fromCloud.goals, targets: fromCloud.targets } : {}),
    ...(region ? { region } : {}),
  });
export const resetSettings = () => store({ ...DEFAULTS });

export function targetOf(goal: Goal, s: Settings = settings): number {
  return s.targets[goal.id] ?? goal.defaultTarget;
}

export function activeGoals(s: Settings = settings): Goal[] {
  // medical goals first (in the order chosen), extras like protein after them
  const all = s.goals.map(goalById).filter((g): g is Goal => !!g);
  const health = all.filter((g) => !g.extra);
  // no health goal saved (only extras, or nothing): salt stays the main goal
  return [...(health.length ? health : [GOALS[0]]), ...all.filter((g) => g.extra)];
}

export function useSettings() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { ready: loaded, settings };
}
