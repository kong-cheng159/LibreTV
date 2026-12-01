/** 家庭协议：客户端与服务端共用，禁止本地路径、凭据和任意设置字段进入同步。 */
export const DEVICE_COOKIE = 'ltv_device';
export const CLAIM_COOKIE = 'ltv_pair_claim';
export const DEVICE_TTL = 90 * 86400_000;
export const PAIR_TTL = 5 * 60_000;
export const REMOTE_IDLE = 30 * 60_000;
export const SYNC_SETTINGS = ['yellowFilter', 'adFilter', 'doubanEnabled', 'recommendSource', 'recommendSourceTouched', 'autoplayNext', 'volumeBoost', 'miniProgressBar', 'autoSkipSegments', 'imageProxyMode', 'imageProxyModeTouched'] as const;
export const SYNC_TYPES = ['setting', 'source', 'liveSource', 'subscription', 'watchlist', 'history', 'progress', 'skipMark', 'favorite', 'selectedSource', 'selectedLive', 'audioPreference'] as const;
export type SyncType = typeof SYNC_TYPES[number];
export interface SyncRecord { id: string; type: SyncType; value?: unknown; updatedAt: number; deviceId: string; deletedAt?: number; revision: number }
export interface FamilyDevice { id: string; name: string; createdAt: number; lastSeen: number; revokedAt?: number }
export interface SyncConflict { id: string; type: SyncType; recordId: string; current: SyncRecord; incoming: SyncRecord; createdAt: number }
export type RemoteCommand =
  | { type: 'play' | 'pause' | 'prev' | 'next' | 'switchSource' | 'livePrev' | 'liveNext' }
  | { type: 'seek' | 'skip' | 'volume' | 'rate' | 'episode' | 'liveSelect'; value: number }
  | { type: 'search'; query: string }
  | { type: 'playMedia'; sourceKey: string; vodId: string; title: string };
export interface PlaybackState { title: string; kind: 'vod' | 'live' | 'local' | 'idle'; paused: boolean; position: number; duration: number; volume: number; rate: number; episode?: number; totalEpisodes?: number; channels?: Array<{ name: string; group?: string }>; sourceName?: string }
export interface PlayerState { deviceId: string; name: string; state: PlaybackState }
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要对象参数');
  return value as Record<string, unknown>;
}
export function text(value: unknown, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error('字符串参数无效');
  return value.trim();
}
function number(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('数值参数无效');
  return value;
}
export function safeSyncUrl(value: unknown): string {
  const raw = text(value, 4096);
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || [...url.searchParams.keys()].some((key) => /token|password|secret|credential|api.?key|auth|sign/i.test(key))) throw new Error('含凭据或本地路径的地址不参与同步');
  return raw;
}
export const SYNC_FIELDS: Record<string, string[]> = {
  source: ['key', 'name', 'url', 'detail', 'isAdult'],
  liveSource: ['url', 'name', 'epg', 'fromSubscription'],
  subscription: ['url', 'name', 'refreshDays', 'enabled'],
  watchlist: ['id', 'sourceKey', 'vodId', 'title', 'pic', 'sourceUrl', 'totalEpisodes', 'addedAt', 'lastReadEpisodeCount', 'lastCheckedAt', 'updatedAt', 'lastViewedEpisodeIndex', 'lastSuccessfulSourceKey', 'lastSuccessfulSourceUrl', 'lastSuccessfulVodId'],
  history: ['id', 'sourceKey', 'sourceUrl', 'vodId', 'title', 'pic', 'episodeIndex', 'totalEpisodes', 'playbackPosition', 'duration', 'timestamp'],
  progress: ['key', 'position', 'duration', 'updatedAt'],
  skipMark: ['segments', 'enabled', 'updatedAt'],
};
export function validateSyncRecord(input: unknown, now = Date.now()): SyncRecord {
  const raw = object(input);
  const type = text(raw.type) as SyncType;
  if (!SYNC_TYPES.includes(type)) throw new Error('不支持的同步对象');
  const id = text(raw.id, 4096);
  let decodedId = id; try { decodedId = decodeURIComponent(id); } catch {}
  if (/file:\/\/|[?&](?:token|password|secret|credential|api[_-]?key|auth|signature|sign)=/i.test(decodedId)) throw new Error('含凭据或本地路径的标识不参与同步');
  if (['__proto__', 'prototype', 'constructor'].includes(id) || ((type === 'history' || type === 'progress') && id.startsWith('local_'))) throw new Error('不允许同步该标识');
  const record: SyncRecord = { id, type, updatedAt: number(raw.updatedAt, 0, now + 60_000), revision: number(raw.revision), deviceId: typeof raw.deviceId === 'string' ? raw.deviceId.slice(0, 100) : '' };
  if (!Number.isSafeInteger(record.revision)) throw new Error('版本号无效');
  if (raw.deletedAt !== undefined) { record.deletedAt = number(raw.deletedAt, 0, now + 60_000); return record; }
  const value = raw.value;
  if (type === 'setting') {
    if (!(SYNC_SETTINGS as readonly string[]).includes(id)) throw new Error('此设置不允许同步');
    if (id === 'recommendSource') { if (!['douban', 'bangumi', 'hot-list'].includes(String(value))) throw new Error('推荐源无效'); }
    else if (id === 'imageProxyMode') { if (!['direct', 'proxy'].includes(String(value))) throw new Error('自定义封面代理不参与同步'); }
    else if (typeof value !== 'boolean') throw new Error('设置值无效');
  } else if (['favorite', 'selectedSource', 'selectedLive'].includes(type)) {
    if (value !== true) throw new Error('集合条目值无效');
    if (type !== 'selectedSource') safeSyncUrl(id);
  } else if (type === 'audioPreference') { text(value, 80); }
  else {
    const data = object(value);
    const fields = SYNC_FIELDS[type];
    if (Object.keys(data).some((key) => !fields.includes(key))) throw new Error('同步对象包含不允许的字段');
    for (const [key, field] of Object.entries(data)) {
      if (field === undefined) continue;
      if (['isAdult', 'enabled'].includes(key) && typeof field !== 'boolean') throw new Error('布尔字段类型无效');
      if (['totalEpisodes', 'addedAt', 'lastReadEpisodeCount', 'lastCheckedAt', 'updatedAt', 'lastViewedEpisodeIndex', 'episodeIndex', 'playbackPosition', 'duration', 'timestamp', 'position', 'refreshDays'].includes(key) && typeof field !== 'number') throw new Error('数值字段类型无效');
      if (['url', 'detail', 'sourceUrl', 'lastSuccessfulSourceUrl', 'pic', 'epg', 'fromSubscription'].includes(key)) safeSyncUrl(field);
      else if (typeof field === 'number') number(field, key === 'end' ? -1 : 0);
      else if (typeof field === 'string') text(field, 4096);
      else if (typeof field !== 'boolean' && key !== 'segments') throw new Error('字段类型无效');
    }
    if (type === 'source') { if (data.key !== id) throw new Error('源标识不一致'); text(data.name); safeSyncUrl(data.url); }
    if (type === 'liveSource' || type === 'subscription') { if (data.url !== id) throw new Error('订阅标识不一致'); safeSyncUrl(data.url); }
    if (type === 'watchlist' || type === 'history') { if (data.id !== id || data.sourceKey === 'local') throw new Error('影片标识不一致'); text(data.sourceKey); text(data.vodId); text(data.title, 500); }
    if (type === 'history') { for (const key of ['episodeIndex', 'totalEpisodes', 'playbackPosition', 'duration', 'timestamp']) number(data[key]); }
    if (type === 'watchlist') number(data.addedAt);
    if (type === 'progress') { if (data.key !== id) throw new Error('进度标识不一致'); number(data.position); number(data.duration); number(data.updatedAt); }
    if (type === 'skipMark') {
      if (!Array.isArray(data.segments) || data.segments.length > 100 || typeof data.enabled !== 'boolean') throw new Error('跳过标记无效');
      for (const segment of data.segments) { const s = object(segment); if (!['opening', 'middle', 'ending'].includes(String(s.type)) || Object.keys(s).some((k) => !['type', 'start', 'end', 'tail'].includes(k))) throw new Error('片段无效'); number(s.start); number(s.end, -1); if (s.tail !== undefined) number(s.tail); }
      number(data.updatedAt);
    }
  }
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 32_000) throw new Error('同步条目过大');
  record.value = value;
  return record;
}
export function validateRemoteCommand(input: unknown): RemoteCommand {
  const data = object(input);
  const type = text(data.type);
  if (['play', 'pause', 'prev', 'next', 'switchSource', 'livePrev', 'liveNext'].includes(type)) return { type } as RemoteCommand;
  const ranges: Record<string, [number, number]> = { seek: [0, 86400], skip: [-600, 600], volume: [0, 1], rate: [0.25, 4], episode: [0, 10000], liveSelect: [0, 10000] };
  if (ranges[type]) { const value = number(data.value, ...ranges[type]); if (['episode', 'liveSelect'].includes(type) && !Number.isInteger(value)) throw new Error('索引必须为整数'); return { type, value } as RemoteCommand; }
  if (type === 'search') return { type, query: text(data.query, 100) };
  if (type === 'playMedia') return { type, sourceKey: text(data.sourceKey), vodId: text(data.vodId), title: text(data.title, 500) };
  throw new Error('不支持的遥控命令');
}
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}
