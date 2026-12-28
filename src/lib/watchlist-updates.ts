import { normalizeTitle } from './cms-parser';
import type { WatchlistEntry } from './store';
import type { SourceConfig, VideoDetail, SearchResponse } from './types';

export const WATCHLIST_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
export function unreadEpisodes(entry: WatchlistEntry): number {
  return Math.max(0, (entry.totalEpisodes ?? 0) - (entry.lastReadEpisodeCount ?? entry.totalEpisodes ?? 0));
}
export function observeWatchlist(entry: WatchlistEntry, count: number, now: number, read = false): WatchlistEntry {
  if (!Number.isInteger(count) || count < 1) return entry;
  return {
    ...entry, totalEpisodes: count,
    lastReadEpisodeCount: read ? count : entry.lastReadEpisodeCount ?? entry.totalEpisodes ?? count,
    lastCheckedAt: now, updateError: undefined,
    updatedAt: count > (entry.totalEpisodes ?? count) ? now : entry.updatedAt,
  };
}
interface WatchlistApi {
  detail(id: string, source: SourceConfig, signal?: AbortSignal): Promise<VideoDetail>;
  search(title: string, sources: SourceConfig[], filterAdult: boolean, opts?: { signal?: AbortSignal }): Promise<SearchResponse>;
}
export interface WatchlistObservation { detail: VideoDetail; count: number; source: SourceConfig; vodId: string }

/** 先查询最近成功源；失败时只对已启用源作精确同名查询。 */
export async function checkWatchlistEntry(entry: WatchlistEntry, sources: SourceConfig[], api: WatchlistApi, filterAdult: boolean, signal: AbortSignal): Promise<WatchlistObservation> {
  const key = entry.lastSuccessfulSourceKey ?? entry.sourceKey;
  const preferred = sources.find((source) => source.key === key);
  const id = entry.lastSuccessfulVodId ?? entry.vodId;
  if (preferred) {
    try {
      const detail = await api.detail(id, preferred, signal);
      if (detail.episodes.length) return { detail, count: detail.episodes.length, source: preferred, vodId: id };
    } catch (error) { if (signal.aborted) throw error; }
  }
  if (signal.aborted) throw new DOMException('检查已取消', 'AbortError');
  if (!sources.length) throw new Error('没有可用的已启用源');
  const result = await api.search(entry.title, sources.slice(0, 5), filterAdult, { signal });
  // 同名有多个候选时不自动替用户选择，避免关联到不同年份的翻拍作品。
  const matches = result.list.filter((item) => normalizeTitle(item.name) === normalizeTitle(entry.title));
  const sameIdentity = matches.find((item) => item.sourceKey === entry.sourceKey && item.vodId === entry.vodId);
  const candidate = sameIdentity ?? (matches.length === 1 ? matches[0] : undefined);
  if (!candidate) throw new Error(matches.length ? '找到多个同名资源，请打开影片确认来源' : '没有找到可确认的同名资源');
  const source = sources.find((item) => item.key === candidate.sourceKey);
  if (!source) throw new Error('来源已移除');
  const detail = await api.detail(candidate.vodId, source, signal);
  if (!detail.episodes.length) throw new Error('来源未返回可播放剧集');
  return { detail, count: detail.episodes.length, source, vodId: candidate.vodId };
}
