import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import {
  clearQueue, cloud, dropQueuedUpserts, flush, getOwner, isNetworkError, lastFailure, logRow, onQueueChange, pendingCount, pendingOps,
  sentOpsMark, sentOpsSince, setCloudUser, setOwner,
} from './cloud';
import { GoalId } from './goals';
import { allEntries, loadLog, LogEntry, mergeEntries, resetLog } from './log';
import { allMyFoods, loadMyFoods, mergeMyFoods, resetMyFoods } from './myfoods';
import { allMyPortions, loadPortions, mergeMyPortions, resetMyPortions } from './portions';
import { allRecipes, loadRecipes, mergeRecipes, Recipe, resetRecipes } from './recipes';
import type { Region } from './region';
import { getSettings, loadSettings, resetSettings, settingsFromCloud } from './settings';
import { supabase } from './supabase';

// Which account the data on this phone belongs to is kept by cloud.ts (getOwner/setOwner).
// When another account signs in on the same phone, the local data is cleared first so it
// never mixes with someone else's.

export type SyncState = { status: 'off' | 'syncing' | 'synced' | 'error'; message?: string; at?: number };
let session: Session | null = null;
let state: SyncState = { status: 'off' };
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const setState = (s: SyncState) => {
  state = s;
  notify();
};

let syncedFor: string | null = null;
// The account whose full upload of this phone's data has succeeded (owner === this account).
// Until then the data on the phone is not in the account yet, whatever the queue says.
let backedUpFor: string | null = null;
// The account whose data was last downloaded successfully. Until then 'Synced' is not shown,
// and the next successful send tries the download again.
let downloadedFor: string | null = null;
const hasLocalData = () =>
  allEntries().length + allRecipes().length + allMyFoods().length + Object.keys(allMyPortions()).length > 0;
// Goes up when this account's data is wiped from the phone (sign out, account deleted), so a
// syncNow that is still waiting for the network stops instead of writing the old data back.
let generation = 0;

// After every send attempt: green when nothing is waiting, otherwise show why.
function updateFromQueue(force = false) {
  if (!session || (state.status === 'syncing' && !force)) return;
  const n = pendingCount();
  const uid = session.user.id;
  if (backedUpFor !== uid && hasLocalData()) {
    setState({ status: 'error', at: Date.now(), message: 'your data on this phone is not in your account yet. Tap Sync now to try again.' });
    return;
  }
  if (n === 0 && downloadedFor !== uid) {
    // a send worked, so the connection is back: try the download that failed again
    if (lastFailure === null && state.status === 'error') {
      void syncNow();
      return;
    }
    setState({ status: 'error', at: Date.now(), message: 'your account data has not been downloaded yet. Tap Sync now to try again.' });
    return;
  }
  setState(
    n === 0
      ? { status: 'synced', at: Date.now() }
      : {
          status: 'error',
          at: Date.now(),
          message: lastFailure === 'server'
            ? `${n} change(s) could not be saved to your account yet. Tap Sync now to try again.`
            : `${n} change(s) waiting for internet`,
        },
  );
}
onQueueChange(() => updateFromQueue());

async function loadAll() {
  await Promise.all([loadLog(), loadRecipes(), loadMyFoods(), loadPortions(), loadSettings()]);
}

async function resetLocal() {
  resetLog();
  resetRecipes();
  resetMyFoods();
  resetMyPortions();
  resetSettings();
  await clearQueue();
}

// Supabase returns at most 1000 rows per request (Max rows), so read in pages.
const PAGE = 1000;
async function selectAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

// Runs once per app start for the signed-in user. The first time this account signs in on this
// phone, everything on the phone is uploaded; after that changes only go through the queue.
// Then download what is in the cloud (e.g. after installing on a new phone).
export async function syncNow() {
  const sb = supabase;
  const user = session?.user;
  if (!sb || !user) return;
  const uid = user.id;
  const gen = generation;
  // false once this user signed out (or the phone was wiped) while this sync was waiting:
  // then stop and leave the phone alone, the sign-out has already set the state
  const current = () => gen === generation && session?.user.id === uid;
  setState({ status: 'syncing' });
  try {
    await loadAll();
    const owner = await getOwner();
    if (!current()) return;
    if (owner === uid) backedUpFor = uid;
    if (owner && owner !== uid) {
      await resetLocal();
      await setOwner(null);
    }
    const first = owner !== uid;
    // first sign-in: the full upload below covers every row; deletes, goals and country changes
    // left by an earlier attempt that failed halfway are kept
    if (first) await dropQueuedUpserts();
    if (!current()) return;
    setCloudUser(uid);

    // 1. first sign-in on this phone: upload everything on it (upserts, so running this twice is harmless)
    if (first) {
      // send kept deletes before the upload, so a portion or own product that was deleted and
      // then added again is not deleted from the account after the upload
      await flush();
      if (!current()) return;
      const withUser = <T extends object>(rows: T[]) => rows.map((r) => ({ ...r, patient_id: uid }));
      const up = async (table: string, rows: object[], onConflict: string) => {
        if (!rows.length || !current()) return;
        const { error } = await sb.from(table).upsert(withUser(rows), { onConflict });
        if (error) throw error;
      };
      await up('food_logs', allEntries().map(logRow), 'patient_id,client_id');
      await up('saved_meals', allRecipes().map((r) => ({ client_id: r.id, name: r.name, items: r.items, updated_at: new Date(r.updatedAt).toISOString() })), 'patient_id,client_id');
      await up('my_foods', allMyFoods().map((p) => ({ barcode: p.barcode, product: p })), 'patient_id,barcode');
      await up('my_portions', Object.entries(allMyPortions()).flatMap(([barcode, list]) => list.map((x) => ({ barcode, label: x.label, grams: x.grams }))), 'patient_id,barcode,label');
      // only now: if the upload failed, the next start uploads everything again
      if (!current()) return;
      await setOwner(uid);
      backedUpFor = uid;
    }
    // send waiting changes first, so a delete in the queue is not undone by the download
    await flush();
    if (!current()) return;

    // 2. download
    const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    // deletes sent while the download runs are left out below as well
    const mark = sentOpsMark();
    const [logs, meals, foods, portions, goals, profile] = await Promise.all([
      selectAll((a, b) => sb.from('food_logs').select('*').eq('patient_id', uid).gte('eaten_on', since)
        .order('eaten_on', { ascending: false }).order('client_id').range(a, b)),
      selectAll((a, b) => sb.from('saved_meals').select('*').eq('patient_id', uid).order('client_id').range(a, b)),
      selectAll((a, b) => sb.from('my_foods').select('*').eq('patient_id', uid).order('barcode').range(a, b)),
      selectAll((a, b) => sb.from('my_portions').select('*').eq('patient_id', uid).order('barcode').order('label').range(a, b)),
      sb.from('patient_goals').select('*').eq('patient_id', uid).order('rank'),
      sb.from('profiles').select('region').eq('id', uid).maybeSingle(),
    ]);
    if (!current()) return;
    if (goals.error) throw goals.error;

    // rows with a delete still waiting in the queue, or sent during the download, stay deleted;
    // the same for goals and country changed on this phone while the download ran
    const waiting = [...pendingOps(), ...sentOpsSince(mark)];
    const deletes = waiting.flatMap((op) => (op.kind === 'delete' ? [op] : []));
    const keep = (table: string) => (row: Record<string, unknown>) =>
      !deletes.some((d) => d.table === table && Object.entries(d.match).every(([k, v]) => row[k] === v));

    mergeEntries(
      logs.filter(keep('food_logs')).map((r): LogEntry => ({
        id: r.client_id,
        date: r.eaten_on,
        meal: r.meal,
        grams: Number(r.grams),
        product: r.product,
        portion: r.portion ?? undefined,
        group: r.group_id ? { id: r.group_id, name: r.group_name ?? 'Meal' } : undefined,
      })),
    );
    mergeRecipes(meals.filter(keep('saved_meals')).map((r): Recipe => ({ id: r.client_id, name: r.name, items: r.items, updatedAt: Date.parse(r.updated_at) })));
    mergeMyFoods(foods.filter(keep('my_foods')).map((r) => r.product));
    mergeMyPortions(portions.filter(keep('my_portions')));

    // Goals, targets and country: the account is the source of truth (a returning user keeps
    // what is in their account, also after tapping 'Get started' on a new phone). Only a change
    // on this phone that has not been sent yet wins. An account without goals gets the phone's.
    const s = getSettings();
    const cloudGoals = goals.data ?? [];
    let fromCloud: Parameters<typeof settingsFromCloud>[0] = null;
    if (cloudGoals.length && !waiting.some((op) => op.kind === 'goals')) {
      const targets: Partial<Record<GoalId, number>> = {};
      for (const g of cloudGoals) if (g.target !== null) targets[g.goal_id as GoalId] = Number(g.target);
      fromCloud = { goals: cloudGoals.map((g) => g.goal_id as GoalId), targets };
    } else if (!cloudGoals.length && s.onboarded) {
      cloud.goals(s.goals, s.targets);
    }
    // undefined = unknown (column not there yet or the request failed): leave it alone
    const cloudRegion = profile.error || !profile.data ? undefined : ((profile.data.region ?? null) as Region | null);
    let region: Region | undefined;
    if (cloudRegion === null && s.region) cloud.region(s.region);
    else if (cloudRegion && cloudRegion !== s.region && !waiting.some((op) => op.kind === 'profile')) region = cloudRegion;
    if (fromCloud || region) settingsFromCloud(fromCloud, region);

    downloadedFor = uid;
    await flush();
    if (!current()) return;
    updateFromQueue(true);
  } catch (e) {
    if (!current()) return; // signed out meanwhile: the failure is expected, nothing to show
    downloadedFor = null;
    console.warn('Sync failed', e);
    setState({
      status: 'error',
      message: isNetworkError(e) ? 'no internet connection' : 'something went wrong. Tap Sync now to try again.',
      at: Date.now(),
    });
  }
}

// Start listening to the auth session (called once from the root layout).
let started = false;
export function startSync() {
  if (started || !supabase) return;
  started = true;
  supabase.auth.onAuthStateChange((_event, s) => {
    session = s;
    notify();
    const id = s?.user.id ?? null;
    if (!id) {
      syncedFor = null;
      setCloudUser(null);
      setState({ status: 'off' });
      return;
    }
    if (syncedFor !== id) {
      syncedFor = id;
      // don't call Supabase inside the auth callback itself
      setTimeout(() => void syncNow(), 0);
    }
  });
}

// Remove this account's data from the phone (after the session is gone). A syncNow that is
// still running sees the new generation and stops before it merges anything back.
async function wipeLocal() {
  generation++;
  backedUpFor = null;
  downloadedFor = null;
  setCloudUser(null);
  await resetLocal();
  await setOwner(null);
}

// Sign out: send what is still waiting first. Changes that could not be sent are never thrown
// away silently: the caller gets their number back, and why they were not sent ('offline' or
// 'server'), and must ask before calling again with discardPending. The same when the first
// upload of this phone's data to the account has not succeeded yet (notUploaded).
// Returns null when signed out.
export async function signOut(
  discardPending = false,
): Promise<{ pending: number; reason: typeof lastFailure; notUploaded?: boolean } | { error: string } | null> {
  if (!supabase) return null;
  await flush();
  const pending = pendingCount();
  // never uploaded (the first upload failed): everything on the phone would be lost, not only the queue
  const notUploaded = !!session && backedUpFor !== session.user.id && hasLocalData();
  if (!discardPending && (pending || notUploaded)) return { pending, reason: lastFailure, notUploaded };
  // 'local' removes the session from this phone before calling the server, so it also works offline
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (e) {
    console.warn('Sign out failed', e);
  }
  if (session) return { error: 'Could not sign out. Please try again.' };
  await wipeLocal();
  return null;
}

// Delete the account and everything in it (the database removes the rows), then clear the phone.
// Returns an error message, or null when done.
export async function deleteAccount(): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.rpc('delete_my_account');
  if (error) {
    console.warn('Delete account failed', error);
    return isNetworkError(error)
      ? 'Could not delete your account: no internet connection. Nothing was deleted.'
      : 'Could not delete your account. Nothing was deleted. Please try again later.';
  }
  // the account is gone: stop sending, and stop a syncNow that is still running
  generation++;
  setCloudUser(null);
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (e) {
    console.warn('Sign out after delete failed', e);
  }
  await wipeLocal();
  return null;
}

export function useAccount() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { session, email: session?.user.email ?? null, sync: state };
}
