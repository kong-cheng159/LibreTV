'use client';
import { enqueueDownload } from '@/components/download-manager';
import { readDeviceCapabilities } from './device-capabilities';
import { api } from './client-api';
import { isInDisabledSubscription, isSourceDisabled, useAppStore } from './store';
import { checkWatchlistEntry, observeWatchlist, WATCHLIST_CHECK_INTERVAL } from './watchlist-updates';

let activeCheck: Promise<{ checked: number; failed: number }> | undefined;
export function refreshWatchlistUpdates(force = false): Promise<{ checked: number; failed: number }> {
  if (activeCheck) return activeCheck;
  activeCheck = run(force).finally(() => { activeCheck = undefined; });
  return activeCheck;
}
async function run(force: boolean) {
  const snapshot = useAppStore.getState();
  if (snapshot.privacyMode) return { checked: 0, failed: 0 };
  const entries = snapshot.watchlist.filter((entry) => force || !entry.lastCheckedAt || Date.now() - entry.lastCheckedAt >= WATCHLIST_CHECK_INTERVAL);
  const sources = [...snapshot.customAPIs, ...snapshot.envSources].filter((source, index, all) =>
    all.findIndex((other) => other.key === source.key) === index && snapshot.selectedKeys.includes(source.key)
    && !isSourceDisabled(snapshot, source.key) && !isInDisabledSubscription(snapshot, source.key)
    && (!snapshot.yellowFilter || !source.isAdult));
  if (!sources.length) return { checked: 0, failed: 0 };
  let cursor = 0;
  let checked = 0;
  let failed = 0;
  await Promise.all(Array.from({ length: Math.min(2, entries.length) }, async () => {
    while (cursor < entries.length) {
      if (useAppStore.getState().privacyMode) return;
      const entry = entries[cursor++];
      const now = Date.now();
      try {
        const result = await checkWatchlistEntry(entry, sources, api, snapshot.yellowFilter, AbortSignal.timeout(20_000));
        const latest = useAppStore.getState();
        const current = latest.watchlist.find(w => w.id === entry.id && w.addedAt === entry.addedAt);
        if (readDeviceCapabilities().platform === 'windows' && !latest.privacyMode && current?.autoDownload && current.totalEpisodes
          && (current.lastCheckedAt ?? 0) <= now) {
          for (let i = current.totalEpisodes; i < result.count; i++) {
            await new Promise<void>((resolve, reject) => {
              const timeout = window.setTimeout(() => reject(new Error('下载队列未响应')), 30000);
              enqueueDownload({ onQueued: error => {
                window.clearTimeout(timeout);
                if (error) reject(error); else resolve();
              }, url: result.detail.episodes[i], title: current.title + ' 第' + (i + 1) + '集',
              videoTitle: current.title, sourceKey: result.source.key, vodId: result.vodId, episodeIndex: i,
              episodeTitle: result.detail.episodeTitles?.[i], totalEpisodes: result.count, format: 'MP4' });
            });
          }
        }
        useAppStore.setState((state) => state.privacyMode ? {} : ({ watchlist: state.watchlist.map((current) => current.id !== entry.id || current.addedAt !== entry.addedAt || (current.lastCheckedAt ?? 0) > now ? current : {
          ...observeWatchlist(current, result.count, now),
          lastSuccessfulSourceKey: result.source.key, lastSuccessfulSourceUrl: result.source.url, lastSuccessfulVodId: result.vodId,
        }) }));
        checked++;
      } catch (error) {
        failed++;
        useAppStore.setState((state) => state.privacyMode ? {} : ({ watchlist: state.watchlist.map((current) => current.id !== entry.id || current.addedAt !== entry.addedAt || (current.lastCheckedAt ?? 0) > now ? current : {
          ...current, lastCheckedAt: now, updateError: error instanceof Error ? error.message : '检查失败',
        }) }));
      }
    }
  }));
  return { checked, failed };
}
export function markWatchlistRead(id: string): void {
  useAppStore.setState((state) => state.privacyMode ? {} : ({ watchlist: state.watchlist.map((entry) => entry.id === id ? { ...entry, lastReadEpisodeCount: entry.totalEpisodes } : entry) }));
}
export function recordWatchlistPlayback(sourceKey: string, vodId: string, count: number, episodeIndex: number): void {
  useAppStore.setState((state) => state.privacyMode ? {} : ({ watchlist: state.watchlist.map((entry) =>
    (entry.sourceKey === sourceKey && entry.vodId === vodId) || (entry.lastSuccessfulSourceKey === sourceKey && entry.lastSuccessfulVodId === vodId)
      ? { ...observeWatchlist(entry, count, Date.now(), true), lastViewedEpisodeIndex: episodeIndex } : entry) }));
}
