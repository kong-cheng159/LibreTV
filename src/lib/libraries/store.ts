import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scryptSync,
} from 'node:crypto';
import { getFamilyStore } from '../family/store';
import type { LibraryConfig, LibraryInfo } from './types';

function database() {
  const store = getFamilyStore();
  store.db.exec(
    'CREATE TABLE IF NOT EXISTS libraries(id TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS library_progress(library TEXT NOT NULL,item TEXT NOT NULL,position REAL NOT NULL,duration REAL NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(library,item));'
  );
  return store;
}
let cachedKey: { source: string; value: Buffer } | undefined;
function key() {
  const secret =
    process.env.LIBRARY_ENCRYPTION_KEY ||
    process.env.PROXY_SECRET ||
    process.env.PASSWORD;
  if (!secret)
    throw new Error('请先设置服务器访问密码或 LIBRARY_ENCRYPTION_KEY');
  const source = `${secret}\0${database().meta('household')}`;
  if (cachedKey?.source !== source)
    cachedKey = {
      source,
      value: scryptSync(
        secret,
        `libretv:libraries:${database().meta('household')}`,
        32
      ),
    };
  return cachedKey.value;
}
export function encryptLibrary(value: LibraryConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(value)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}
export function decryptLibrary(payload: string): LibraryConfig {
  try {
    const raw = Buffer.from(payload, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    cipher.setAuthTag(raw.subarray(-16));
    return JSON.parse(
      Buffer.concat([
        cipher.update(raw.subarray(12, -16)),
        cipher.final(),
      ]).toString()
    );
  } catch {
    throw new Error('媒体库凭据无法解密；请检查加密密钥或重新添加媒体库');
  }
}
export function publicLibrary(config: LibraryConfig): LibraryInfo {
  const { id, name, kind, baseUrl, allowPrivate } = config;
  return { id, name, kind, baseUrl, allowPrivate };
}
export function listLibraries(): LibraryInfo[] {
  return database()
    .db.prepare('SELECT payload FROM libraries ORDER BY rowid')
    .all()
    .map((row) => publicLibrary(decryptLibrary(String(row.payload))));
}
export function libraryById(id: string): LibraryConfig {
  const row = database()
    .db.prepare('SELECT payload FROM libraries WHERE id=?')
    .get(id);
  if (!row) throw new Error('媒体库不存在');
  return decryptLibrary(String(row.payload));
}
export function saveLibrary(config: Omit<LibraryConfig, 'id'>): LibraryInfo {
  const value = { ...config, id: randomUUID() };
  database()
    .db.prepare('INSERT INTO libraries VALUES(?,?)')
    .run(value.id, encryptLibrary(value));
  return publicLibrary(value);
}
export function deleteLibrary(id: string) {
  const db = database().db;
  db.prepare('DELETE FROM libraries WHERE id=?').run(id);
  db.prepare('DELETE FROM library_progress WHERE library=?').run(id);
}
export function readLibraryProgress(library: string, item: string) {
  return database()
    .db.prepare(
      'SELECT position,duration FROM library_progress WHERE library=? AND item=?'
    )
    .get(library, item) as { position: number; duration: number } | undefined;
}
export function libraryProgress(
  library: string
): Map<string, { position: number; duration: number }> {
  return new Map(
    database()
      .db.prepare(
        'SELECT item,position,duration FROM library_progress WHERE library=?'
      )
      .all(library)
      .map((row) => [
        String(row.item),
        { position: Number(row.position), duration: Number(row.duration) },
      ])
  );
}
export function writeLibraryProgress(
  library: string,
  item: string,
  position: number,
  duration: number
) {
  database()
    .db.prepare('INSERT OR REPLACE INTO library_progress VALUES(?,?,?,?,?)')
    .run(library, item, position, duration, Date.now());
}
