'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { SmartImage } from './smart-image';
import { db } from '@/lib/db';
import { buildWatchUrl, cn } from '@/lib/utils';
import { unreadEpisodes } from '@/lib/watchlist-updates';
import { markWatchlistRead, refreshWatchlistUpdates } from '@/lib/watchlist-sync';
import { readDeviceCapabilities } from '@/lib/device-capabilities';
import { useAuth } from './auth';
import { useToast } from './toast';
import { resolveSource, useAppStore, type WatchlistEntry } from '@/lib/store';

/**
 * 首页「我的追剧」：横向海报行，点击进入播放页（集数优先读观看历史）。
 */
export function WatchlistSection({ className }: { className?: string }) {
  const watchlist = useAppStore((s) => s.watchlist);
  const privacyMode = useAppStore((s) => s.privacyMode);
  const { verified } = useAuth();
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const recent = useMemo(() => watchlist.filter((entry) => unreadEpisodes(entry) > 0).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)), [watchlist]);
  const refresh = async () => {
    setChecking(true);
    try {
      const result = await refreshWatchlistUpdates(true);
      toast(`已检查 ${result.checked} 部${result.failed ? `，${result.failed} 部检查失败` : ''}`, result.failed ? 'warning' : 'success');
    } catch { toast('检查更新失败', 'error'); }
    finally { setChecking(false); }
  };
  const ids = useMemo(() => watchlist.map((w) => w.id), [watchlist]);

  const historyById = useLiveQuery(
    async () => {
      if (ids.length === 0) return {} as Record<string, { episodeIndex: number }>;
      const rows = await db.history.bulkGet(ids);
      const map: Record<string, { episodeIndex: number }> = {};
      for (let i = 0; i < ids.length; i++) {
        const row = rows[i];
        if (row) map[ids[i]] = { episodeIndex: row.episodeIndex };
      }
      return map;
    },
    [ids.join('|')]
  );

  if (watchlist.length === 0) return null;

  return (
    <section className={cn('shell py-3 sm:py-4 shrink-0', className)} aria-label="我的追剧">
      <div className="flex items-center justify-between gap-3 mb-3"><h2 className="section-title text-left">我的追剧</h2><button type="button" disabled={checking || !verified || privacyMode} className="btn-ghost btn-sm" onClick={() => void refresh()}>{checking ? '检查中…' : '检查更新'}</button></div>
      {recent.length > 0 && <div className="mb-4"><h3 className="text-sm text-muted mb-2">最近更新</h3><ul className="flex gap-3 overflow-x-auto scrollbar-thin pb-1">{recent.map((entry) => <WatchlistCard key={entry.id} entry={entry} episodeIndex={historyById?.[entry.id]?.episodeIndex ?? entry.lastViewedEpisodeIndex ?? 0} />)}</ul></div>}
      <ul className="flex gap-3 overflow-x-auto scrollbar-thin pb-1 overscroll-x-contain">
        {watchlist.map((entry) => (
          <WatchlistCard
            key={entry.id}
            entry={entry}
            episodeIndex={historyById?.[entry.id]?.episodeIndex ?? entry.lastViewedEpisodeIndex ?? 0}
          />
        ))}
      </ul>
    </section>
  );
}

function WatchlistCard({
  entry,
  episodeIndex,
}: {
  entry: WatchlistEntry;
  episodeIndex: number;
}) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const [imgFailed, setImgFailed] = useState(false);

  const playbackSourceKey = entry.lastSuccessfulSourceKey ?? entry.sourceKey;
  const source = resolveSource({ customAPIs, envSources }, playbackSourceKey, {
    url: entry.lastSuccessfulSourceUrl ?? entry.sourceUrl,
  });

  const href = buildWatchUrl({
    sourceKey: playbackSourceKey,
    vodId: entry.lastSuccessfulVodId ?? entry.vodId,
    index: episodeIndex,
    title: entry.title,
    sourceUrl: source?.url ?? entry.sourceUrl,
    detail: source?.detail,
  });

  return (
    <li className="shrink-0 w-[132px] sm:w-[148px]">
      <Link
        href={href}
        onClick={() => markWatchlistRead(entry.id)}
        className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded-xl"
      >
        <div className="poster-card-frame aspect-[2/3] w-full relative">
          {unreadEpisodes(entry) > 0 && <span className="absolute top-2 right-2 z-10 rounded bg-accent px-1.5 py-0.5 text-xs text-white">新增 {unreadEpisodes(entry)} 集</span>}
          {entry.pic && !imgFailed ? (
            <SmartImage
              url={entry.pic}
              mode={imageProxyMode}
              customProxy={customImageProxy}
              alt=""
              className="poster-artwork"
              onExhausted={() => setImgFailed(true)}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-chip">
              <svg className="w-8 h-8 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M7 4v16m10-16v16M7 8h10M7 12h10"
                />
              </svg>
            </div>
          )}
        </div>
        <div className="pt-2 px-0.5">
          <div className="text-[13px] font-medium text-content line-clamp-2 leading-snug" title={entry.title}>
            {entry.title}
          </div>
          {entry.totalEpisodes != null && entry.totalEpisodes > 1 && (
            <p className="text-[11px] text-faint mt-0.5">共 {entry.totalEpisodes} 集</p>
          )}
        </div>
      </Link>
      {entry.updateError && <p className="mt-1 text-[11px] text-warning line-clamp-2" title={entry.updateError}>更新检查失败：{entry.updateError}</p>}
      {readDeviceCapabilities().platform === 'windows' && <label className="flex gap-1 items-center text-xs text-muted mt-1"><input type="checkbox" checked={!!entry.autoDownload}
        onChange={e => useAppStore.setState(s => ({ watchlist: s.watchlist.map(w => w.id === entry.id ? { ...w, autoDownload: e.target.checked } : w) }))}/>更新时下载</label>}
      {unreadEpisodes(entry) > 0 && <button type="button" className="mt-1 text-xs text-accent" onClick={() => markWatchlistRead(entry.id)}>标记已读</button>}
    </li>
  );
}