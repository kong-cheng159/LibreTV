import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DEVICE_TTL, PAIR_TTL, stableJson, text, validateSyncRecord, type FamilyDevice, type SyncConflict, type SyncRecord } from './protocol';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
interface DeviceRow { id: string; name: string; created_at: number; last_seen: number; revoked_at: number | null; expires_at: number }
function publicDevice(row: DeviceRow): FamilyDevice { return { id: row.id, name: row.name, createdAt: row.created_at, lastSeen: row.last_seen, ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}) }; }
export class FamilyStore {
  readonly db: SqliteDatabase;
  constructor(filename: string) {
    // 延迟加载，旧 Node 上保留普通本地模式，并明确提示家庭服务的版本要求。
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
    if (!sqlite?.DatabaseSync) throw new Error('家庭同步需要 Node.js 22.13 或更新版本');
    const { DatabaseSync } = sqlite;
    if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER);
      CREATE TABLE IF NOT EXISTS pairing (id TEXT PRIMARY KEY, pin_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, pairing_id TEXT NOT NULL, name TEXT NOT NULL, claim_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS changes (revision INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, payload TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
    `);
    if (!this.meta('household')) this.setMeta('household', randomUUID());
  }
  meta(key: string): string | undefined { return (this.db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined)?.value; }
  setMeta(key: string, value: string) { this.db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run(key, value); }
  get enabled() { return this.meta('enabled') === '1'; }
  set enabled(value: boolean) { this.setMeta('enabled', value ? '1' : '0'); }
  createDevice(name: string, now = Date.now()) {
    const token = secret(); const id = randomUUID();
    this.db.prepare('INSERT INTO devices(id,name,token_hash,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?)').run(id, text(name, 60), hash(token), now, now, now + DEVICE_TTL);
    return { device: { id, name, createdAt: now, lastSeen: now }, token };
  }
  authenticate(token: string | undefined, now = Date.now()): FamilyDevice | undefined {
    if (!this.enabled || !token || token.length > 200) return;
    const row = this.db.prepare('SELECT * FROM devices WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?').get(hash(token), now) as unknown as DeviceRow | undefined;
    if (!row) return;
    if (now - row.last_seen > 60_000) this.db.prepare('UPDATE devices SET last_seen=? WHERE id=?').run(now, row.id);
    return publicDevice(row);
  }
  devices(): FamilyDevice[] { return (this.db.prepare('SELECT * FROM devices WHERE revoked_at IS NULL ORDER BY created_at').all() as unknown as DeviceRow[]).map(publicDevice); }
  rename(id: string, name: string) { this.db.prepare('UPDATE devices SET name=? WHERE id=? AND revoked_at IS NULL').run(text(name, 60), id); }
  revoke(id: string) { this.db.prepare('UPDATE devices SET revoked_at=? WHERE id=?').run(Date.now(), id); }
  createPin(now = Date.now()) {
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.db.exec('DELETE FROM pairing; DELETE FROM claims;');
    this.db.prepare('INSERT INTO pairing(id,pin_hash,expires_at) VALUES(?,?,?)').run(randomUUID(), hash(pin), now + PAIR_TTL);
    return { pin, expiresAt: now + PAIR_TTL };
  }
  requestPair(pin: string, name: string, now = Date.now()) {
    const rate = JSON.parse(this.meta('pair-rate') || '{"at":0,"count":0}') as { at: number; count: number };
    const next = now - rate.at > 60_000 ? { at: now, count: 1 } : { at: rate.at, count: rate.count + 1 };
    this.setMeta('pair-rate', JSON.stringify(next));
    if (next.count > 20) throw new Error('配对尝试过于频繁，请稍后重试');
    const row = this.db.prepare('SELECT id,expires_at FROM pairing WHERE pin_hash=? AND expires_at>? AND used=0').get(hash(pin), now) as { id: string; expires_at: number } | undefined;
    if (!row) throw new Error('配对码无效或已过期');
    // 一个 PIN 只接受一个新设备，随后必须在主设备上确认。
    this.db.prepare('UPDATE pairing SET used=1 WHERE id=?').run(row.id);
    const claim = secret(); const id = randomUUID();
    this.db.prepare('INSERT INTO claims VALUES(?,?,?,?,?,?)').run(id, row.id, text(name, 60), hash(claim), row.expires_at, 'pending');
    return { id, claim, expiresAt: row.expires_at };
  }
  pending(now = Date.now()) { return this.db.prepare("SELECT id,name,expires_at AS expiresAt FROM claims WHERE status='pending' AND expires_at>?").all(now); }
  approve(id: string, approved: boolean, now = Date.now()) { this.db.prepare("UPDATE claims SET status=? WHERE id=? AND status='pending' AND expires_at>?").run(approved ? 'approved' : 'rejected', id, now); }
  claim(token: string | undefined, now = Date.now()) {
    if (!token) throw new Error('配对请求不存在');
    const row = this.db.prepare('SELECT * FROM claims WHERE claim_hash=?').get(hash(token)) as { id: string; name: string; expires_at: number; status: string } | undefined;
    if (!row || row.expires_at <= now || row.status === 'claimed') throw new Error('配对请求已过期');
    if (row.status !== 'approved') return { status: row.status, device: undefined, token: undefined };
    const result = this.createDevice(row.name, now);
    this.db.prepare("UPDATE claims SET status='claimed' WHERE id=?").run(row.id);
    return { status: 'approved', ...result };
  }
  conflicts(): SyncConflict[] { return this.db.prepare('SELECT payload FROM conflicts WHERE resolved=0 ORDER BY rowid DESC LIMIT 100').all().map((row) => JSON.parse(row.payload as string)); }
  private write(record: SyncRecord): SyncRecord {
    const result = this.db.prepare('INSERT INTO changes(payload) VALUES(?)').run(JSON.stringify(record));
    const updated = { ...record, revision: Number(result.lastInsertRowid) };
    this.db.prepare('UPDATE changes SET payload=? WHERE revision=?').run(JSON.stringify(updated), updated.revision);
    this.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?)').run(`${record.type}:${record.id}`, JSON.stringify(updated));
    return updated;
  }
  push(deviceId: string, input: unknown[], now = Date.now()) {
    if (input.length > 100) throw new Error('每次最多同步 100 个条目');
    const records = input.map((item) => ({ ...validateSyncRecord(item, now), deviceId }));
    const accepted: SyncRecord[] = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const incoming of records) {
        const row = this.db.prepare('SELECT payload FROM records WHERE key=?').get(`${incoming.type}:${incoming.id}`);
        const current: SyncRecord | undefined = row ? JSON.parse(row.payload as string) : undefined;
        if (incoming.revision > (current?.revision ?? 0)) throw new Error('同步基础版本无效，请重新拉取数据');
        if (current && stableJson([current.value, current.deletedAt]) === stableJson([incoming.value, incoming.deletedAt])) { accepted.push(current); continue; }
        const concurrent = current && current.deviceId !== deviceId && incoming.revision < current.revision;
        if (current && concurrent && ['source', 'liveSource', 'subscription', 'skipMark'].includes(incoming.type)) {
          const conflict: SyncConflict = { id: randomUUID(), type: incoming.type, recordId: incoming.id, current, incoming, createdAt: now };
          this.db.prepare('INSERT INTO conflicts(id,payload) VALUES(?,?)').run(conflict.id, JSON.stringify(conflict));
          if (incoming.type !== 'skipMark') { accepted.push(current); continue; }
        }
        // 新加入设备的默认设置不覆盖家庭已有设置；历史与进度使用原始时间。
        if (current && (incoming.updatedAt < current.updatedAt || (incoming.type === 'setting' && incoming.revision === 0))) { accepted.push(current); continue; }
        accepted.push(this.write(incoming));
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return accepted;
  }
  pull(cursor: number, limit = 200): { records: SyncRecord[]; cursor: number; more: boolean } {
    const rows = this.db.prepare('SELECT revision,payload FROM changes WHERE revision>? ORDER BY revision LIMIT ?').all(cursor, limit + 1);
    const page = rows.slice(0, limit);
    return { records: page.map((row) => JSON.parse(row.payload as string)), cursor: page.length ? Number(page[page.length - 1].revision) : cursor, more: rows.length > limit };
  }
  resolve(id: string, choice: 'current' | 'incoming', deviceId: string) {
    const row = this.db.prepare('SELECT payload FROM conflicts WHERE id=? AND resolved=0').get(id);
    if (!row) throw new Error('冲突已处理或不存在');
    const conflict = JSON.parse(row.payload as string) as SyncConflict;
    const latestRow = this.db.prepare('SELECT payload FROM records WHERE key=?').get(`${conflict.type}:${conflict.recordId}`);
    const latest = latestRow ? JSON.parse(latestRow.payload as string) as SyncRecord : conflict.current;
    const selected = choice === 'current' ? latest : conflict.incoming;
    const result = this.push(deviceId, [{ ...selected, revision: latest.revision, updatedAt: Date.now() }]);
    this.db.prepare('UPDATE conflicts SET resolved=1 WHERE id=?').run(id);
    return result;
  }
  close() { this.db.close(); }
}
const FAMILY_STORE = Symbol.for('libretv.family.store');
export function getFamilyStore(): FamilyStore {
  const g = globalThis as unknown as Record<symbol, FamilyStore>;
  if (!g[FAMILY_STORE]) g[FAMILY_STORE] = new FamilyStore(process.env.FAMILY_DB_PATH || path.join(process.cwd(), '.family', 'family.sqlite'));
  return g[FAMILY_STORE];
}
export function cookieValue(header: string | null, name: string): string | undefined {
  try { return header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1); } catch { return undefined; }
}
