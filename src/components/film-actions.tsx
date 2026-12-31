'use client';

import { useState, type ReactNode } from 'react';
import { Dropdown, Popover } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { buildWatchUrl } from '@/lib/utils';
import { useAppStore } from '@/lib/store';
import type { SearchResultItem, SourceConfig } from '@/lib/types';
import { enqueueDownload } from './download-manager';
import { useToast } from './toast';

export function FilmActions({ item, source, play, children }: {
  item: SearchResultItem; source?: SourceConfig; play: () => void; children: ReactNode;
}) {
  const [preview, setPreview] = useState(false);
  const [menu, setMenu] = useState(false);
  const { toast } = useToast();
  const client = useQueryClient();
  const saved = useAppStore(s => s.watchlist.some(w => w.id === item.sourceKey + '_' + item.vodId ||
    (w.lastSuccessfulSourceKey === item.sourceKey && w.lastSuccessfulVodId === item.vodId)));
  const query = {
    queryKey: ['detail', item.sourceKey, item.vodId, source?.url],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.detail(item.vodId, source!, signal),
    staleTime: 300000, retry: false,
  };
  const detail = useQuery({ ...query, enabled: preview && !!source });
  const info = detail.data?.videoInfo;
  const actions = [
    { key: 'play', label: '直接播放' },
    { key: 'save', label: saved ? '取消收藏' : '收藏到我的追剧' },
    { key: 'download', label: '下载首集', disabled: !source },
    { key: 'copy', label: '复制影片链接' },
    { key: 'window', label: '新窗口打开' },
  ];
  async function act(key: string) {
    setPreview(false);
    setMenu(false);
    const { sourceKey, vodId, name: title } = item;
    const href = buildWatchUrl({ sourceKey, vodId, title, index: 0, sourceUrl: source?.url, detail: source?.detail });
    try {
      if (key === 'play') return play();
      if (key === 'save') {
        const state = useAppStore.getState();
        if (state.privacyMode) return toast('隐私模式下无法收藏', 'info');
        state.toggleWatchlist({ sourceKey, vodId, title, pic: item.pic, sourceUrl: source?.url, totalEpisodes: detail.data?.episodes.length });
        toast(saved ? '已取消收藏' : '已加入我的追剧', 'success');
      } else if (key === 'copy') {
        const link = new URL(buildWatchUrl({ sourceKey, vodId, title, index: 0 }), location.href);
        await navigator.clipboard.writeText(link.href);
        toast('已复制影片链接', 'success');
      } else if (key === 'window') {
        if ('__TAURI_INTERNALS__' in window) {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('open_watch_window', { href });
        } else window.open(href, '_blank', 'noopener');
      } else if (key === 'download' && source) {
        const data = await client.fetchQuery(query);
        if (!data.episodes[0]) return toast('没有可下载的剧集', 'warning');
        enqueueDownload({ sourceKey, vodId, url: data.episodes[0], title: data.episodes.length > 1 ? title + ' 第1集' : title,
          videoTitle: title, cover: item.pic, episodeIndex: 0, episodeTitle: data.episodeTitles?.[0], totalEpisodes: data.episodes.length });
      }
    } catch (error) { toast('操作失败，' + String(error), 'error'); }
  }
  const content = <div className="w-72 max-w-[75vw] space-y-2 text-sm">
    <strong>{item.name}</strong>
    <p>{[info?.year || item.year, item.area, info?.typeName || item.typeName, item.sourceName].filter(Boolean).join(' · ')}</p>
    {info?.actor && <p className="line-clamp-2">主演 {info.actor}</p>}
    <p className="line-clamp-5">{detail.isLoading ? '正在加载简介…' : info?.desc?.replace(/<[^>]*>/g, '') || item.remarks || '暂无简介'}</p>
    <div className="flex gap-3 text-accent">{actions.slice(0,3).map(action =>
      <button key={action.key} disabled={action.disabled} onClick={() => void act(action.key)}>{action.label}</button>)}</div>
  </div>;
  return <Dropdown trigger={['contextMenu']} open={menu} onOpenChange={open => { setMenu(open); setPreview(false); }}
    menu={{ items: actions, onClick: ({ key }) => void act(key) }}>
    <div className="min-w-0 h-full">
      <Popover placement="right" mouseEnterDelay={0.55} open={preview && !menu} content={content}
        onOpenChange={value => setPreview(value && !menu && window.matchMedia('(hover: hover)').matches)}>
        <div className="h-full">{children}</div>
      </Popover>
    </div>
  </Dropdown>;
}
