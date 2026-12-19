import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LogEntry } from './log';
import type { Product } from './openfoodfacts';
import type { Recipe } from './recipes';
import type { Region } from './region';
import { supabase } from './supabase';

// Offline-first sync: every change is saved on the phone right away and put in this queue.
// When the user is signed in, the queue is sent to Supabase; if that fails (no internet)
// it stays in the queue and is sent later. Stores only import this file, not sync.ts.

export type Op =
  | { kind: 'upsert'; table: string; row: Record<string, unknown>; onConflict: string }
  | { kind: 'delete'; table: string; match: Record<string, string> }
  | { kind: 'goals'; goals: { goal_id: string; rank: number; target: number | null }[] }
  | { kind: 'profile'; patch: Record<string, unknown> };

const KEY = 'mediplate.queue.v1';
// Which account the data on this phone belongs to (set by sync.ts at the first sign-in).
const OWNER_KEY = 'mediplate.owner.v1';
let queue: Op[] = [];
let loaded: Promise<void> | null = null;
let userId: string | null = null;
let owned = false;
let flushing = false;

function loadQueue() {
  loaded ??= Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(OWNER_KEY)])
    .then(([raw, owner]) => {
      queue = [...(raw ? JSON.parse(raw) : []), ...queue];
      owned ||= !!owner;
    })
    .catch(() => {});
  return loaded;
}

// Waits for the stored queue first, so the first change after an app start never overwrites it.
const persist = async () => {
  await loadQueue();
  await AsyncStorage.setItem(KEY, JSON.stringify(queue)).catch(() => {});
};

// Called by sync.ts when the signed-in user changes (null = signed out: nothing is sent).
export function setCloudUser(id: string | null) {
  userId = id;
  if (id) flush();
}

export const getOwner = () => AsyncStorage.getItem(OWNER_KEY).catch(() => null);
export async function setOwner(id: string | null) {
  await loadQueue();
  owned = !!id;
  await (id ? AsyncStorage.setItem(OWNER_KEY, id) : AsyncStorage.removeItem(OWNER_KEY)).catch(() => {});
}

export async function clearQueue() {
  await loadQueue();
  queue = [];
  await persist();
}

// First sign-in on this phone: the full upload covers every row upsert, so those are dropped.
// Deletes, goals and country changes still waiting from an earlier attempt that failed are kept
// and sent first (sending them twice is harmless).
export async function dropQueuedUpserts() {
  await loadQueue();
  queue = queue.filter((op) => op.kind !== 'upsert');
  await persist();
}

export function pendingCount() {
  return queue.length;
}

// What is still waiting to be sent (sync.ts uses it so a download never undoes a waiting change).
export const pendingOps = (): readonly Op[] => queue;

// Deletes, goals and country changes that were sent, so a download that was already running does
// not bring the old rows or values back. sync.ts takes a mark before it downloads and later asks
// for the ops sent since that mark. (Upserts are not kept: the download returns them anyway.)
const sentOps: Op[] = [];
export const sentOpsMark = () => sentOps.length;
export const sentOpsSince = (mark: number): readonly Op[] => sentOps.slice(mark);

function enqueue(op: Op) {
  void loadQueue().then(() => {
    // Nobody has signed in on this phone: nothing to queue, the first sign-in uploads everything.
    if (!userId && !owned) return;
    queue.push(op);
    void persist();
    void flush();
  });
}

// No connection (the request never reached the server), as opposed to the server refusing it.
// An error with a server code (e.g. 57014 statement timeout) came from the server, so it is not one.
export function isNetworkError(e: unknown) {
  const err = (e ?? {}) as { message?: unknown; name?: unknown; code?: unknown };
  return err.name === 'AuthRetryableFetchError'
    || (!err.code && /network|fetch|load failed|timed? ?out|offline/i.test(String(err.message ?? e)));
}

// Why the last send failed, for the Account screen: 'offline' or 'server' (details go to the console).
export let lastFailure: 'offline' | 'server' | null = null;
const queueListeners = new Set<() => void>();
export function onQueueChange(l: () => void) {
  queueListeners.add(l);
  return () => queueListeners.delete(l);
}

// Only one flush runs at a time; callers that come in meanwhile wait for the same one.
let current: Promise<void> | null = null;
export function flush(): Promise<void> {
  current ??= runFlush().finally(() => {
    current = null;
    queueListeners.forEach((l) => l());
  });
  return current;
}

async function runFlush() {
  await loadQueue();
  if (!supabase || !userId || flushing) return;
  flushing = true;
  lastFailure = null;
  try {
    while (queue.length) {
      const op = queue[0];
      let error: unknown = null;
      if (op.kind === 'upsert') {
        ({ error } = await supabase.from(op.table).upsert({ ...op.row, patient_id: userId }, { onConflict: op.onConflict }));
      } else if (op.kind === 'delete') {
        ({ error } = await supabase.from(op.table).delete().match({ ...op.match, patient_id: userId }));
      } else if (op.kind === 'profile') {
        ({ error } = await supabase.from('profiles').update(op.patch).eq('id', userId));
        // column missing (migration 0006 not run yet): drop the change instead of blocking the queue
        const code = (error as { code?: string } | null)?.code;
        if (code === 'PGRST204' || code === '42703') {
          console.warn('Profile field not in the database yet, skipped', op.patch);
          error = null;
        }
      } else {
        const ids = op.goals.map((g) => g.goal_id);
        const del = await supabase.from('patient_goals').delete().eq('patient_id', userId).is('set_by', null)
          .not('goal_id', 'in', `(${ids.map((i) => `"${i}"`).join(',')})`);
        error = del.error;
        if (!error && op.goals.length) {
          ({ error } = await supabase.from('patient_goals')
            .upsert(op.goals.map((g) => ({ ...g, patient_id: userId })), { onConflict: 'patient_id,goal_id' }));
        }
      }
      if (error) {
        const e = error as { message?: string; code?: string };
        const table = 'table' in op ? op.table : op.kind === 'profile' ? 'profiles' : 'patient_goals';
        lastFailure = isNetworkError(e) ? 'offline' : 'server';
        console.warn('Sync failed, will retry later', `${op.kind} ${table}: ${e.message ?? String(error)}${e.code ? ` (${e.code})` : ''}`);
        break;
      }
      if (op.kind !== 'upsert') sentOps.push(op);
      // remove this op itself: dropQueuedUpserts/clearQueue may have replaced the queue meanwhile
      const i = queue.indexOf(op);
      if (i !== -1) queue.splice(i, 1);
      await persist();
    }
  } finally {
    flushing = false;
  }
}

// ---------- rows ----------
export const logRow = (e: LogEntry) => ({
  client_id: e.id,
  product: e.product,
  eaten_on: e.date,
  meal: e.meal,
  grams: e.grams,
  portion: e.portion ?? null,
  group_id: e.group?.id ?? null,
  group_name: e.group?.name ?? null,
});

export const cloud = {
  logUpsert: (e: LogEntry) => enqueue({ kind: 'upsert', table: 'food_logs', row: logRow(e), onConflict: 'patient_id,client_id' }),
  logDelete: (id: string) => enqueue({ kind: 'delete', table: 'food_logs', match: { client_id: id } }),
  mealUpsert: (r: Recipe) =>
    enqueue({ kind: 'upsert', table: 'saved_meals', row: { client_id: r.id, name: r.name, items: r.items, updated_at: new Date(r.updatedAt).toISOString() }, onConflict: 'patient_id,client_id' }),
  mealDelete: (id: string) => enqueue({ kind: 'delete', table: 'saved_meals', match: { client_id: id } }),
  foodUpsert: (p: Product) =>
    enqueue({ kind: 'upsert', table: 'my_foods', row: { barcode: p.barcode, product: p, updated_at: new Date().toISOString() }, onConflict: 'patient_id,barcode' }),
  foodDelete: (barcode: string) => enqueue({ kind: 'delete', table: 'my_foods', match: { barcode } }),
  portionUpsert: (barcode: string, label: string, grams: number) =>
    enqueue({ kind: 'upsert', table: 'my_portions', row: { barcode, label, grams }, onConflict: 'patient_id,barcode,label' }),
  portionDelete: (barcode: string, label: string) => enqueue({ kind: 'delete', table: 'my_portions', match: { barcode, label } }),
  goals: (goals: string[], targets: Record<string, number | undefined>) =>
    enqueue({ kind: 'goals', goals: goals.map((goal_id, rank) => ({ goal_id, rank, target: targets[goal_id] ?? null })) }),
  // the country the user shops in, stored on their profile so it comes back on a new phone
  region: (region: Region) => enqueue({ kind: 'profile', patch: { region } }),
};
