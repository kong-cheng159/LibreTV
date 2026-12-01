import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FamilyStore } from './store';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SyncRecord } from './protocol';
let store: FamilyStore;
beforeEach(() => { store = new FamilyStore(':memory:'); store.enabled = true; });
afterEach(() => store.close());
const progress = (position: number, updatedAt: number, revision = 0): SyncRecord => ({ type: 'progress', id: 'source_film_0', value: { key: 'source_film_0', position, duration: 1000, updatedAt }, updatedAt, revision, deviceId: '' });
describe('family pairing and device sessions', () => {
  it('requires approval and permits one claim only', () => {
    const pin = store.createPin(1000);
    const pending = store.requestPair(pin.pin, 'phone', 1001);
    expect(store.claim(pending.claim, 1002).status).toBe('pending');
    store.approve(pending.id, true, 1003);
    const issued = store.claim(pending.claim, 1004);
    expect(issued.token).toBeTruthy();
    expect(store.authenticate(issued.token, 1005)?.name).toBe('phone');
    expect(() => store.claim(pending.claim, 1006)).toThrow();
    expect(() => store.requestPair(pin.pin, 'other', 1007)).toThrow();
  });
  it('rejects expired and refused requests', () => {
    const pin = store.createPin(1000);
    expect(() => store.requestPair(pin.pin, 'phone', pin.expiresAt + 1)).toThrow();
    const next = store.createPin(2000); const request = store.requestPair(next.pin, 'phone', 2001);
    store.approve(request.id, false, 2002);
    expect(store.claim(request.claim, 2003).status).toBe('rejected');
  });
  it('revokes active tokens and never stores a plaintext token', () => {
    const result = store.createDevice('desktop');
    expect(store.authenticate(result.token)?.id).toBe(result.device.id);
    const row = store.db.prepare('SELECT token_hash FROM devices').get();
    expect(row?.token_hash).not.toBe(result.token);
    store.revoke(result.device.id);
    expect(store.authenticate(result.token)).toBeUndefined();
  });
  it('limits PIN guessing independently of caller-supplied addresses', () => {
    for (let count = 0; count < 20; count++) { try { store.requestPair('invalid', 'phone', 1000); } catch {} }
    expect(() => store.requestPair('invalid', 'phone', 1000)).toThrow('频繁');
  });
});
describe('family incremental merge', () => {
  it('uses original timestamps and produces monotonically increasing revisions', () => {
    const first = store.push('a', [progress(50, 1000)], 2000)[0];
    const second = store.push('b', [progress(100, 1500, first.revision)], 2000)[0];
    expect(second.revision).toBeGreaterThan(first.revision);
    expect(store.push('a', [progress(20, 900, first.revision)], 2000)[0].value).toMatchObject({ position: 100 });
    expect(store.pull(first.revision).records).toHaveLength(1);
    expect(store.pull(0, 1).more).toBe(true);
  });
  it('keeps deletion tombstones instead of resurrecting stale offline progress', () => {
    const first = store.push('a', [progress(50, 1000)], 2000)[0];
    const deleted = store.push('b', [{ ...first, value: undefined, deletedAt: 1800, updatedAt: 1800 }], 2000)[0];
    expect(store.push('a', [progress(75, 1600, first.revision)], 2000)[0].deletedAt).toBe(1800);
    expect(store.pull(first.revision).records[0].revision).toBe(deleted.revision);
  });
  it('preserves source conflicts until the user chooses a version', () => {
    const record: SyncRecord = { type: 'source', id: 's', value: { key: 's', name: 'A', url: 'https://a.example/api' }, revision: 0, updatedAt: 1000, deviceId: '' };
    store.push('a', [record], 2000);
    store.push('b', [{ ...record, value: { key: 's', name: 'B', url: 'https://b.example/api' }, updatedAt: 1500 }], 2000);
    expect(store.conflicts()).toHaveLength(1);
    const conflict = store.conflicts()[0];
    expect(store.resolve(conflict.id, 'incoming', 'a')[0].value).toMatchObject({ name: 'B' });
    expect(store.conflicts()).toHaveLength(0);
  });
  it('does not let defaults on a new device replace existing field settings', () => {
    const setting: SyncRecord = { type: 'setting', id: 'volumeBoost', value: true, revision: 0, updatedAt: 1000, deviceId: '' };
    store.push('a', [setting], 2000);
    expect(store.push('b', [{ ...setting, value: false, updatedAt: 1900 }], 2000)[0].value).toBe(true);
  });
  it('validates the whole batch before writing any records', () => {
    expect(() => store.push('a', [progress(50, 1000), { type: 'setting', id: 'outboundProxyUrl', value: 'http://localhost:7890', revision: 0, updatedAt: 1000 }], 2000)).toThrow();
    expect(store.pull(0).records).toHaveLength(0);
  });
});

describe('family persistence', () => {
  it('retains household, device authentication, revisions and tombstones after reopening', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'libretv-family-'));
    try {
      const file = path.join(directory, 'family.sqlite');
      const first = new FamilyStore(file); first.enabled = true;
      const household = first.meta('household'); const device = first.createDevice('phone');
      const record = first.push(device.device.id, [progress(50, Date.now())])[0];
      first.push(device.device.id, [{ ...record, deletedAt: Date.now(), updatedAt: Date.now() }]); first.close();
      const second = new FamilyStore(file);
      try { expect(second.meta('household')).toBe(household); expect(second.authenticate(device.token)?.id).toBe(device.device.id); expect(second.pull(0).records.at(-1)?.deletedAt).toBeTruthy(); }
      finally { second.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
