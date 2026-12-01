'use client';
import { db, type FamilyLedgerEntry, type HistoryEntry, type ProgressEntry } from '../db';
import { useAppStore, type WatchlistEntry, type SourceSubscription, type LiveSubscription } from '../store';
import type { SourceConfig } from '../types';
import type { SkipMark } from '../skip-marks';
import { SYNC_FIELDS, SYNC_SETTINGS, stableJson, validateSyncRecord, type FamilyDevice, type SyncRecord, type SyncType } from './protocol';
export const SYNC_ENABLED_KEY = 'libretv-family-sync-enabled';
export const FAMILY_CHANGED = 'libretv:family-changed';
export interface FamilyStatus { enabled: boolean; device: FamilyDevice; householdId: string; wsPort: number; wsUrl?: string }
export async function familyRequest<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `请求失败 ${response.status}`);
  return data;
}
export function syncEnabled() { try { return localStorage.getItem(SYNC_ENABLED_KEY) === '1'; } catch { return false; } }
export function setSyncEnabled(enabled: boolean) { localStorage.setItem(SYNC_ENABLED_KEY, enabled ? '1' : '0'); window.dispatchEvent(new Event(FAMILY_CHANGED)); }
const entityKey = (type: SyncType, id: string) => `${type}:${id}`;
const ledgerKey = (household: string, type: SyncType, id: string) => `${household}:${entityKey(type, id)}`;
const absent = 'null';
function clean(type: SyncType, value: unknown): unknown {
  if (!SYNC_FIELDS[type]) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key, item]) => SYNC_FIELDS[type].includes(key) && item !== undefined));
}
export async function collectFamilySnapshot(): Promise<{ values: Map<string, { type: SyncType; id: string; value: unknown; timestamp?: number }>; skipped: number; excluded: Set<string> }> {
  const state = useAppStore.getState(); const values = new Map<string, { type: SyncType; id: string; value: unknown; timestamp?: number }>(); const excluded = new Set<string>(); let skipped = 0;
  const add = (type: SyncType, id: string, value: unknown, timestamp?: number) => {
    try { const record = validateSyncRecord({ type, id, value: clean(type, value), updatedAt: timestamp ?? Date.now(), deviceId: '', revision: 0 }); values.set(entityKey(type, id), { type, id, value: record.value, timestamp }); }
    catch { skipped++; excluded.add(entityKey(type, id)); }
  };
  for (const field of SYNC_SETTINGS) add('setting', field, state[field]);
  const sourceKeys = new Set<string>();
  for (const source of [...state.customAPIs, ...state.envSources]) if (!sourceKeys.has(source.key)) { sourceKeys.add(source.key); add('source', source.key, source); }
  for (const source of state.liveSubscriptions) add('liveSource', source.url, source);
  for (const subscription of state.subscriptions) add('subscription', subscription.url, subscription);
  for (const entry of state.watchlist) add('watchlist', entry.id, entry, entry.updatedAt ?? entry.addedAt);
  for (const [id, mark] of Object.entries(state.skipMarks)) add('skipMark', id, mark, mark.updatedAt);
  for (const [id, preference] of Object.entries(state.audioLanguagePreferences)) add('audioPreference', id, preference);
  for (const id of state.liveFavorites) add('favorite', id, true);
  for (const id of state.selectedKeys) add('selectedSource', id, true);
  for (const id of state.liveSelectedUrls) add('selectedLive', id, true);
  const [history, progress] = await Promise.all([db.history.toArray(), db.progress.toArray()]);
  for (const entry of history) if (entry.sourceKey !== 'local') add('history', entry.id, entry, entry.timestamp);
  for (const entry of progress) if (!entry.key.startsWith('local_')) add('progress', entry.key, entry, entry.updatedAt);
  return { values, skipped, excluded };
}
function replace<T>(items: T[], id: string, key: (item: T) => string, value?: T): T[] { return value === undefined ? items.filter((item) => key(item) !== id) : [...items.filter((item) => key(item) !== id), value]; }
async function apply(record: SyncRecord) {
  const deleted = record.deletedAt !== undefined; const value = record.value;
  if (record.type === 'history') { if (deleted) await db.history.delete(record.id); else await db.history.put(value as HistoryEntry); return; }
  if (record.type === 'progress') { if (deleted) await db.progress.delete(record.id); else await db.progress.put(value as ProgressEntry); return; }
  useAppStore.setState((state) => {
    if (state.privacyMode) return {};
    switch (record.type) {
      case 'setting': return deleted ? {} : { [record.id]: value };
      case 'source': return { customAPIs: replace(state.customAPIs, record.id, (item) => item.key, deleted ? undefined : value as SourceConfig) };
      case 'liveSource': return { liveSubscriptions: replace(state.liveSubscriptions, record.id, (item) => item.url, deleted ? undefined : value as LiveSubscription) };
      case 'subscription': return { subscriptions: replace(state.subscriptions, record.id, (item) => item.url, deleted ? undefined : value as SourceSubscription) };
      case 'watchlist': return { watchlist: replace(state.watchlist, record.id, (item) => item.id, deleted ? undefined : value as WatchlistEntry) };
      case 'skipMark': { const marks = { ...state.skipMarks }; if (deleted) delete marks[record.id]; else Object.defineProperty(marks, record.id, { value: value as SkipMark, enumerable: true, configurable: true, writable: true }); return { skipMarks: marks }; }
      case 'audioPreference': { const preferences = { ...state.audioLanguagePreferences }; if (deleted) delete preferences[record.id]; else Object.defineProperty(preferences, record.id, { value: value as string, enumerable: true, configurable: true, writable: true }); return { audioLanguagePreferences: preferences }; }
      case 'favorite': return { liveFavorites: replace(state.liveFavorites, record.id, (item) => item, deleted ? undefined : record.id) };
      case 'selectedSource': return { selectedKeys: replace(state.selectedKeys, record.id, (item) => item, deleted ? undefined : record.id) };
      case 'selectedLive': return { liveSelectedUrls: replace(state.liveSelectedUrls, record.id, (item) => item, deleted ? undefined : record.id) };
      default: return {};
    }
  });
}
async function currentHash(type: SyncType, id: string): Promise<string> {
  const state = useAppStore.getState(); let value: unknown;
  switch (type) {
    case 'history': value = await db.history.get(id); break;
    case 'progress': value = await db.progress.get(id); break;
    case 'setting': value = state[id as typeof SYNC_SETTINGS[number]]; break;
    case 'source': value = [...state.customAPIs, ...state.envSources].find((item) => item.key === id); break;
    case 'liveSource': value = state.liveSubscriptions.find((item) => item.url === id); break;
    case 'subscription': value = state.subscriptions.find((item) => item.url === id); break;
    case 'watchlist': value = state.watchlist.find((item) => item.id === id); break;
    case 'skipMark': value = state.skipMarks[id]; break;
    case 'audioPreference': value = state.audioLanguagePreferences[id]; break;
    case 'favorite': value = state.liveFavorites.includes(id) ? true : undefined; break;
    case 'selectedSource': value = state.selectedKeys.includes(id) ? true : undefined; break;
    case 'selectedLive': value = state.liveSelectedUrls.includes(id) ? true : undefined; break;
  }
  if (value === undefined) return absent;
  try { return stableJson(validateSyncRecord({ type, id, value: clean(type, value), updatedAt: Date.now(), revision: 0 }).value); }
  catch { return absent; }
}
let syncing: Promise<{ skipped: number }> | undefined;
export function syncFamilyNow(): Promise<{ skipped: number }> {
  if (syncing) return syncing;
  syncing = runSync().finally(() => { syncing = undefined; }); return syncing;
}
async function runSync() {
  if (!syncEnabled() || useAppStore.getState().privacyMode) return { skipped: 0 };
  let session: { householdId: string; device: { id: string } }; let connectionError: unknown;
  try {
    session = await familyRequest<FamilyStatus>('/api/family/status');
    await db.familyCursor.put({ key: 'last-session', cursor: 0, householdId: session.householdId, deviceId: session.device.id });
  } catch (error) {
    const cached = await db.familyCursor.get('last-session');
    if (!cached?.householdId || !cached.deviceId) throw error;
    session = { householdId: cached.householdId, device: { id: cached.deviceId } }; connectionError = error;
  }
  const { householdId, device } = session;
  const snapshot = await collectFamilySnapshot();
  const ledger = await db.familyLedger.where('household').equals(householdId).toArray();
  const previous = new Map(ledger.map((entry) => [entityKey(entry.record.type, entry.record.id), entry]));
  const now = Date.now();
  const outbox: FamilyLedgerEntry[] = [];
  for (const [key, item] of snapshot.values) {
    const old = previous.get(key); const hash = stableJson(item.value);
    if (!old || old.observedHash !== hash) outbox.push({ key: ledgerKey(householdId, item.type, item.id), household: householdId, record: { type: item.type, id: item.id, value: item.value, updatedAt: ['history', 'progress'].includes(item.type) ? item.timestamp ?? now : old ? now : item.timestamp ?? now, deviceId: device.id, revision: old?.record.revision ?? 0 }, observedHash: hash, pending: true });
    else if (old.pending) outbox.push(old);
  }
  for (const old of ledger) if (!snapshot.values.has(entityKey(old.record.type, old.record.id)) && !snapshot.excluded.has(entityKey(old.record.type, old.record.id))) {
    if (old.observedHash !== absent) outbox.push({ ...old, record: { ...old.record, value: undefined, deletedAt: now, updatedAt: now, deviceId: device.id }, observedHash: absent, pending: true });
    else if (old.pending) outbox.push(old);
  }
  await db.familyLedger.bulkPut(outbox);
  if (connectionError) throw connectionError;
  const receive = async (records: SyncRecord[], sent?: Map<string, string>) => {
    for (const raw of records) {
      if (useAppStore.getState().privacyMode) return;
      const record = validateSyncRecord(raw); const key = ledgerKey(householdId, record.type, record.id);
      const old = await db.familyLedger.get(key);
      if (old && record.revision < old.record.revision) continue;
      const localHash = await currentHash(record.type, record.id);
      if (useAppStore.getState().privacyMode) return;
      const baseline = sent?.get(key) ?? old?.observedHash;
      const changedWhileSyncing = baseline !== undefined && baseline !== localHash;
      if (!changedWhileSyncing) await apply(record);
      await db.familyLedger.put({ key, household: householdId, record, pending: false, observedHash: changedWhileSyncing ? baseline! : record.deletedAt !== undefined ? absent : stableJson(record.value) });
    }
  };
  for (let offset = 0; offset < outbox.length;) {
    if (useAppStore.getState().privacyMode) return { skipped: snapshot.skipped };
    const batch: FamilyLedgerEntry[] = []; let bytes = 0;
    while (offset < outbox.length && batch.length < 100) {
      const item = outbox[offset]; const size = new TextEncoder().encode(JSON.stringify(item.record)).byteLength;
      if (batch.length && bytes + size > 512_000) break;
      batch.push(item); bytes += size; offset++;
    }
    const result = await familyRequest<{ records: SyncRecord[] }>('/api/sync/push', { records: batch.map((entry) => entry.record) });
    await receive(result.records, new Map(batch.map((entry) => [entry.key, entry.observedHash])));
  }
  let cursor = (await db.familyCursor.get(householdId))?.cursor ?? 0;
  for (let page = 0; page < 100; page++) {
    if (useAppStore.getState().privacyMode) break;
    const result = await familyRequest<{ records: SyncRecord[]; cursor: number; more: boolean }>(`/api/sync/pull?cursor=${cursor}`);
    await receive(result.records); cursor = result.cursor;
    if (useAppStore.getState().privacyMode) break;
    await db.familyCursor.put({ key: householdId, cursor });
    if (!result.more) break;
  }
  return { skipped: snapshot.skipped };
}

export async function persistNativeFamilySession(clear = false) {
  if (!('__TAURI_INTERNALS__' in window)) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke(clear ? 'desktop_clear_family_session' : 'desktop_save_family_session');
}
