import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { collectFamilySnapshot, syncFamilyNow } from './client';
import { SYNC_SETTINGS, stableJson } from './protocol';
const mock = vi.hoisted(() => {
  const state: Record<string, unknown> = {};
  const table = () => {
    const rows = new Map<string, Record<string, unknown>>();
    return { rows, toArray: async () => [...rows.values()], get: async (key: string) => rows.get(key), put: async (value: Record<string, unknown>) => { rows.set(String(value.key ?? value.id), value); }, bulkPut: async (values: Record<string, unknown>[]) => { values.forEach((value) => rows.set(String(value.key ?? value.id), value)); }, delete: async (key: string) => { rows.delete(key); }, where: (field: string) => ({ equals: (household: string) => ({ toArray: async () => [...rows.values()].filter((row) => row[field] === household) }) }) };
  };
  return { state, db: { history: table(), progress: table(), familyLedger: table(), familyCursor: table() } };
});
vi.mock('../store', () => ({ useAppStore: { getState: () => mock.state, setState: (update: (state: Record<string, unknown>) => Record<string, unknown>) => Object.assign(mock.state, update(mock.state)) } }));
vi.mock('../db', () => ({ db: mock.db }));
beforeEach(() => {
  Object.keys(mock.state).forEach((key) => delete mock.state[key]);
  Object.assign(mock.state, Object.fromEntries(SYNC_SETTINGS.map((key) => [key, key === 'recommendSource' ? 'hot-list' : key === 'imageProxyMode' ? 'direct' : false])), {
    privacyMode: false, customAPIs: [], envSources: [], liveSubscriptions: [], subscriptions: [], watchlist: [], skipMarks: {}, audioLanguagePreferences: {}, liveFavorites: [], selectedKeys: [], liveSelectedUrls: [],
  });
  for (const table of Object.values(mock.db)) table.rows.clear();
  vi.stubGlobal('localStorage', { getItem: () => '1' });
});
afterEach(() => vi.unstubAllGlobals());
describe('family client snapshots and merge', () => {
  it('excludes local media, credentials and proxy configuration', async () => {
    mock.state.outboundProxyUrl = 'http://127.0.0.1:7890';
    mock.state.customAPIs = [{ key: 'normal', name: 'normal', url: 'https://example.com/api' }, { key: 'private', name: 'private', url: 'https://example.com/api?token=secret' }];
    await mock.db.history.put({ id: 'local_video', sourceKey: 'local' });
    await mock.db.progress.put({ key: 'local_video_0', position: 1, duration: 100, updatedAt: Date.now() });
    const result = await collectFamilySnapshot();
    expect(result.values.has('source:normal')).toBe(true);
    expect(result.excluded.has('source:private')).toBe(true);
    expect([...result.values.keys()].some((key) => key.includes('local_') || key.includes('outboundProxy'))).toBe(false);
  });
  it('does not send or pull anything while privacy mode is active', async () => {
    mock.state.privacyMode = true; const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await syncFamilyNow(); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('preserves a local edit made while its earlier value is being pushed', async () => {
    let revision = 0;
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/status')) return Response.json({ householdId: 'home', device: { id: 'device' } });
      if (path.endsWith('/push')) {
        const { records } = JSON.parse(init!.body as string);
        mock.state.volumeBoost = true;
        return Response.json({ records: records.map((record: Record<string, unknown>) => ({ ...record, revision: ++revision })) });
      }
      return Response.json({ records: [], cursor: revision, more: false });
    }));
    await syncFamilyNow();
    expect(mock.state.volumeBoost).toBe(true);
    const row = mock.db.familyLedger.rows.get('home:setting:volumeBoost');
    expect(row?.observedHash).toBe('false');
  });
  it('keeps original playback timestamps when queued changes reconnect later', async () => {
    const previous = { key: 's_v_0', position: 10, duration: 100, updatedAt: 500 };
    await mock.db.progress.put({ ...previous, position: 50, updatedAt: 1000 });
    await mock.db.familyLedger.put({ key: 'home:progress:s_v_0', household: 'home', record: { type: 'progress', id: 's_v_0', value: previous, updatedAt: 500, revision: 2 }, observedHash: stableJson(previous), pending: false });
    const pushed: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/status')) return Response.json({ householdId: 'home', device: { id: 'device' } });
      if (path.endsWith('/push')) { const { records } = JSON.parse(init!.body as string); pushed.push(...records); return Response.json({ records: records.map((record: Record<string, unknown>) => ({ ...record, revision: 3 })) }); }
      return Response.json({ records: [], cursor: 3, more: false });
    }));
    await syncFamilyNow();
    expect(pushed.find((record) => record.type === 'progress')?.updatedAt).toBe(1000);
  });
  it('retains pending local changes when the family server is offline', async () => {
    await mock.db.familyCursor.put({ key: 'last-session', cursor: 0, householdId: 'home', deviceId: 'device' });
    mock.state.volumeBoost = true;
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(syncFamilyNow()).rejects.toThrow('offline');
    expect(mock.db.familyLedger.rows.get('home:setting:volumeBoost')).toMatchObject({ pending: true, observedHash: 'true' });
  });

});
