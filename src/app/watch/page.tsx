'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Dropdown } from 'antd';
import { Modal, Checkbox } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { recordWatchlistPlayback } from '@/lib/watchlist-sync';
import { publishRemoteContext, registerRemoteHandler } from '@/lib/family/remote';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});
import { EmptyState, LoadingState, Spinner } from '@/components/states';
import {
  SwitchSourcePanel,
  peekNextSwitchCandidate,
  prepareSwitchNavigation,
} from '@/components/switch-source';
import { SkipMarkPanel } from '@/components/skip-mark-panel';
import {
  endingTailSeconds,
  skipMarkKey,
  validateSegment,
  withEndingTail,
  type SkipSegment,
} from '@/lib/skip-marks';
import type { PlayerSkipApi } from '@/components/player-shell';
import { useToast } from '@/components/toast';
import { MobilePlaybackActions } from '@/components/mobile-playback-actions';
import { enqueueDownload } from '@/components/download-manager';

function formatDownloadEstimate(bytes: number | null): string {
  if (bytes == null) return '计算中…';
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { isInWatchlist, isSourceDisabled, isInDisabledSubscription, resolveSource, useAppStore } from '@/lib/store';
import { normalizeTitle } from '@/lib/cms-parser';
import { qualityKey } from '@/lib/quality';
import {
  clearProgress,
  progressKeyOf,
  saveProgress,
  updateHistoryProgress,
  upsertHistory,
  db,
} from '@/lib/db';
import { cn, formatTime } from '@/lib/utils';

/**
 * 播放页（唯一入口，替代旧版 watch.html → player.html 跳转链）。
 * 状态全部由 URL 驱动：/watch?source=xx&id=..&index=..&title=..
 * 集数列表由服务端详情接口获取；进度与历史走 IndexedDB。
 */
export default function WatchPage() {
  return (
    <Suspense>
      <WatchContent />
    </Suspense>
  );
}

function WatchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const store = useAppStore();
  const queryClient = useQueryClient();
  const { verified } = useAuth();
  const { toast } = useToast();

  const sourceKey = searchParams.get('source') || '';
  const vodId = searchParams.get('id') || '';
  const directUrl = searchParams.get('url') || '';
  const titleParam = searchParams.get('title') || '';
  const indexParam = parseInt(searchParams.get('index') || '0', 10) || 0;
  const sourceHealth = useAppStore((s) => s.sourceHealth[sourceKey]);
  const sourceHealthText = sourceHealth
    ? sourceHealth.ok
      ? `正常${sourceHealth.ms === undefined ? '' : ` · ${sourceHealth.ms}ms`}`
      : `${sourceHealth.timedOut ? '超时' : '异常'}${sourceHealth.error ? ` · ${sourceHealth.error}` : ''}`
    : undefined;

  const [reversed, setReversed] = useState(false);
  const [skipPanelOpen, setSkipPanelOpen] = useState(false);
  const [downloadPickerOpen, setDownloadPickerOpen] = useState(false);
  const [downloadSelection, setDownloadSelection] = useState<number[]>([]);
  const [downloadEstimate, setDownloadEstimate] = useState<number | null>(null);
  // 播放器对外暴露的精确时间读取接口（「记录当前」用），随播放器卸载置空
  const playerApiRef = useRef<PlayerSkipApi | null>(null);
  // 播放框：小屏「跳过标记」抽屉要按它的底边算剩余高度，避免压住画面
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const switchPanelRef = useRef<HTMLDetailsElement | null>(null);
  const [sheetMaxHeight, setSheetMaxHeight] = useState<number | undefined>(undefined);

  const focusSwitchPanel = useCallback(() => {
    if (switchPanelRef.current) switchPanelRef.current.open = true;
    switchPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  useEffect(() => {
    if (!skipPanelOpen) return;
    const measure = () => {
      // 桌面端抽屉贴右侧、整屏高，不受播放器位置影响
      if (window.matchMedia('(min-width: 1024px)').matches) {
        setSheetMaxHeight(undefined);
        return;
      }
      const box = playerFrameRef.current?.getBoundingClientRect();
      if (!box) {
        setSheetMaxHeight(undefined);
        return;
      }
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const room = viewport - box.bottom - 12;
      // 不超过视口 60%；矮窗下最多压到 160px，再小就没法用了
      setSheetMaxHeight(Math.round(Math.max(160, Math.min(viewport * 0.6, room))));
    };
    measure();
    // 只在打开与尺寸变化时测：跟着滚动实时改高度会让抽屉边滚边长，很晃
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [skipPanelOpen]);

  const source = resolveSource(store, sourceKey, {
    url: searchParams.get('sourceUrl') || undefined,
    detail: searchParams.get('detail') || undefined,
  });

  // 详情查询：无 id（纯直连链接分享）时跳过
  const detailQuery = useQuery({
    queryKey: ['detail', sourceKey, vodId, source?.url],
    queryFn: ({ signal }) => api.detail(vodId, source!, signal),
    enabled: Boolean(source && vodId && verified),
    staleTime: 5 * 60_000,
  });

  const episodes = useMemo(() => detailQuery.data?.episodes ?? [], [detailQuery.data]);
  const videoTitle = titleParam || detailQuery.data?.videoInfo?.title || '未知视频';

  // 当前播放地址：优先取剧集列表中的当前集，其次直连 URL 参数
  const currentUrl = useMemo(() => {
    if (episodes.length > 0) {
      const idx = Math.min(Math.max(indexParam, 0), episodes.length - 1);
      return episodes[idx] || directUrl;
    }
    return directUrl;
  }, [episodes, indexParam, directUrl]);

  const currentIndex = useMemo(() => {
    if (episodes.length > 0) return Math.min(Math.max(indexParam, 0), episodes.length - 1);
    return indexParam;
  }, [episodes, indexParam]);
  useEffect(() => {
    if (episodes.length) recordWatchlistPlayback(sourceKey, vodId, episodes.length, currentIndex);
  }, [sourceKey, vodId, episodes.length, currentIndex]);

  // 跳过片段按剧名记忆：换集不变，换源到同名资源也能命中。
  // 标题缺失（直连链接）时退回 source:vodId，至少保证本源本片可用。
  const skipMarkFallback = `${sourceKey}:${vodId || currentUrl}`;
  const markKey = useMemo(
    () => skipMarkKey(videoTitle, skipMarkFallback),
    [videoTitle, skipMarkFallback]
  );
  const skipMark = store.skipMarks[markKey];
  // 新视频默认启用片头/片尾跳过，各 90 秒；用户保存自定义标记后以自定义值覆盖。
  const effectiveSkipMark = skipMark ?? {
    segments: [
      { type: 'opening' as const, start: 0, end: 90 },
      { type: 'ending' as const, start: 0, end: -1, tail: 90 },
    ],
    enabled: true,
    updatedAt: 0,
  };
  const markedCount = skipMark?.segments.length ?? 0;

  const watchId = vodId || currentUrl;
  const watching = useAppStore((s) => (watchId ? isInWatchlist(s, sourceKey, watchId) : false));

  // 中段两步态的起点：页面层持有，面板按钮与 Shift+S/E 共用同一份状态
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  // 换集清空中段两步态：起点属于上一集，不能和新集的位置拼成区间
  useEffect(() => setPendingStart(null), [sourceKey, vodId, currentIndex]);

  const goEpisode = useCallback(
    (index: number) => {
      const sp = new URLSearchParams(searchParams.toString());
      sp.set('index', String(index));
      sp.set('url', episodes[index] || directUrl);
      sp.delete('position');
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
    },
    [router, searchParams, episodes, directUrl]
  );

  const info = detailQuery.data?.videoInfo;
  const sharedProgressId = info?.title && info.year
    ? JSON.stringify([info.title.trim(), info.year, info.director ?? '', detailQuery.data?.episodeTitles?.[currentIndex] || currentIndex])
    : '';
  // 进度恢复优先级：URL position 参数 > IndexedDB 记录
  const getRestorePosition = useCallback(async () => {
    const urlPos = parseInt(searchParams.get('position') || '0', 10) || 0;
    if (urlPos > 0) return urlPos;
    if (store.privacyMode) return 0;
    if (!vodId) return 0;
    const keys = [progressKeyOf(sourceKey, vodId, currentIndex)];
    if (sharedProgressId) keys.push(progressKeyOf('@shared', sharedProgressId, 0));
    const entries = await db.progress.bulkGet(keys);
    const entry = entries.filter(Boolean).sort((a, b) => b!.updatedAt - a!.updatedAt)[0];
    return entry?.position ?? 0;
  }, [searchParams, store.privacyMode, sourceKey, vodId, currentIndex, sharedProgressId]);

  // 写入观看历史（进入页面即记录，进度后续增量更新）
  useEffect(() => {
    if (store.privacyMode || !verified || !sourceKey || !currentUrl) return;
    const timer = setTimeout(() => {
      upsertHistory({
        sourceKey,
        sourceUrl: source?.url,
        vodId: vodId || currentUrl,
        title: videoTitle,
        pic: detailQuery.data?.videoInfo?.cover,
        episodeIndex: currentIndex,
        totalEpisodes: episodes.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.privacyMode, verified, sourceKey, vodId, currentIndex, videoTitle, currentUrl]);

  // 播放中与暂停时的进度落盘逻辑一致，共用同一回调
  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (store.privacyMode) return;
      if (vodId) {
        if (sharedProgressId) saveProgress('@shared', sharedProgressId, 0, position, duration).catch(() => {});
        saveProgress(sourceKey, vodId, currentIndex, position, duration).catch(() => {});
        updateHistoryProgress(sourceKey, vodId || currentUrl, position, duration).catch(() => {});
      }
    },
    [store.privacyMode, sourceKey, vodId, currentIndex, currentUrl, sharedProgressId]
  );

  // 连播倒计时：可取消；卸载时清掉，避免离开后仍跳集
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const countdownTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const clearCountdown = useCallback(() => {
    if (countdownTimer.current) {
      clearInterval(countdownTimer.current);
      countdownTimer.current = null;
    }
    setNextCountdown(null);
  }, []);
  useEffect(() => () => clearCountdown(), [clearCountdown]);
  useEffect(() => {
    clearCountdown();
  }, [sourceKey, vodId, currentIndex, clearCountdown]);

  const handleEnded = useCallback(() => {
    if (!store.privacyMode && vodId) clearProgress(sourceKey, vodId, currentIndex).catch(() => {});
    if (!store.privacyMode && sharedProgressId) clearProgress('@shared', sharedProgressId, 0).catch(() => {});
    if (!store.autoplayNext || currentIndex >= episodes.length - 1) return;
    clearCountdown();
    setNextCountdown(5);
    countdownTimer.current = setInterval(() => {
      setNextCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (countdownTimer.current) {
            clearInterval(countdownTimer.current);
            countdownTimer.current = null;
          }
          // State updater 必须保持纯函数，导航放到当前渲染完成后执行。
          queueMicrotask(() => goEpisode(currentIndex + 1));
          return null;
        }
        return prev - 1;
      });
    }, 1000);
  }, [store.autoplayNext, store.privacyMode, currentIndex, episodes.length, goEpisode, sourceKey, vodId, clearCountdown, sharedProgressId]);

  const showSwitchResult = useCallback((result: NonNullable<ReturnType<typeof prepareSwitchNavigation>>) => {
    if (switchPanelRef.current) switchPanelRef.current.open = false;
    const episode = result.targetTitle || `第 ${result.index + 1} 集`;
    const message = `已切到 ${result.sourceName} · ${episode} · ${formatTime(result.position)}`;
    toast(result.inferred ? message + '（按集数匹配）' : message, 'info', result.inferred ? {
      action: { label: '查看选集', onClick: () => document.getElementById('watch-episodes')?.focus() },
    } : undefined);
  }, [toast]);

  const attemptedSources = useRef(new Set<string>());
  useEffect(() => { attemptedSources.current.clear(); }, [videoTitle, currentIndex]);
  const tryAutoSwitchSource = useCallback(() => {
    attemptedSources.current.add(sourceKey);
    const next = peekNextSwitchCandidate(videoTitle, sourceKey, vodId, attemptedSources.current);
    if (!next) {
      focusSwitchPanel();
      toast('没有其它可用源，请手动选择', 'warning');
      return;
    }
    const navigation = prepareSwitchNavigation(next, {
      currentTitle: videoTitle,
      currentIndex,
      position: playerApiRef.current?.getCurrentTime(),
      currentEpisodeTitle: detailQuery.data?.episodeTitles?.[currentIndex],
      queryClient,
    });
    if (!navigation) {
      toast('自动换源失败', 'error');
      return;
    }
    router.replace(navigation.href, { scroll: false });
    showSwitchResult(navigation);
  }, [
    focusSwitchPanel, showSwitchResult,
    videoTitle,
    sourceKey,
    vodId,
    currentIndex,
    detailQuery.data?.episodeTitles,
    queryClient,
    router,
    toast,
  ]);

  const downloadMany = useCallback(
    (mode: 'one' | 'remaining' | 'all') => {
      if (mode !== 'one' && episodes.length > 1) {
        const indices = episodes.map((_, i) => i).filter((i) => mode === 'all' || i >= currentIndex);
        setDownloadSelection(indices);
        setDownloadPickerOpen(true);
        return;
      }
      if (!episodes.length) {
        if (currentUrl) {
          enqueueDownload({
            url: currentUrl,
            title: videoTitle,
            videoTitle,
            cover: detailQuery.data?.videoInfo?.cover,
            sourceKey,
            vodId,
            episodeIndex: currentIndex,
            episodeTitle: detailQuery.data?.episodeTitles?.[currentIndex],
            totalEpisodes: episodes.length || 1,
            format: 'MP4',
          });
        }
        return;
      }
      const indices =
        mode === 'one'
          ? [currentIndex]
          : mode === 'remaining'
            ? episodes.map((_, i) => i).filter((i) => i >= currentIndex)
            : episodes.map((_, i) => i);
      for (const i of indices) {
        const url = episodes[i];
        if (!url) continue;
        enqueueDownload({
          url,
          title: `${videoTitle}${episodes.length > 1 ? ` 第${i + 1}集` : ''}`,
          videoTitle,
          cover: detailQuery.data?.videoInfo?.cover,
          sourceKey,
          vodId,
          episodeIndex: i,
          episodeTitle: detailQuery.data?.episodeTitles?.[i],
          totalEpisodes: episodes.length,
          format: 'MP4',
        });
      }
      toast(
        mode === 'one'
          ? '已加入本集下载'
          : mode === 'remaining'
            ? `已加入后续 ${indices.length} 集下载`
            : `已加入全部 ${indices.length} 集下载`,
        'success'
      );
    },
    [episodes, currentIndex, currentUrl, videoTitle, detailQuery.data?.videoInfo?.cover, detailQuery.data?.episodeTitles, sourceKey, vodId, toast]
  );

  const confirmDownloadSelection = useCallback(() => {
    const indices = downloadSelection.filter((i) => episodes[i]);
    if (!indices.length) return;
    void (async () => {
      const estimated = downloadEstimate ?? indices.length * 600 * 1024 * 1024;
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('desktop_download_check_directory_space', { bytes: estimated });
        } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); return; }
      }
      for (const i of indices) {
      enqueueDownload({ url: episodes[i], title: `${videoTitle} 第${i + 1}集`, videoTitle, cover: detailQuery.data?.videoInfo?.cover, sourceKey, vodId, episodeIndex: i, episodeTitle: detailQuery.data?.episodeTitles?.[i], totalEpisodes: episodes.length, format: 'MP4' });
      }
      setDownloadPickerOpen(false);
      toast(`已加入 ${indices.length} 集下载队列`, 'success');
    })();
  }, [downloadSelection, downloadEstimate, episodes, videoTitle, detailQuery.data?.videoInfo?.cover, detailQuery.data?.episodeTitles, sourceKey, vodId, toast]);

  useEffect(() => {
    if (!downloadPickerOpen) return;
    let cancelled = false;
    void Promise.all(downloadSelection.map(async (index) => {
      try { const response = await fetch(episodes[index], { method: 'HEAD' }); const value = Number(response.headers.get('content-length')); return Number.isFinite(value) && value >= 1024 * 1024 ? value : 600 * 1024 * 1024; } catch { return 600 * 1024 * 1024; }
    })).then((values) => { if (!cancelled) setDownloadEstimate(values.reduce((sum, value) => sum + value, 0)); });
    return () => { cancelled = true; };
  }, [downloadPickerOpen, downloadSelection, episodes]);

  // 快捷键（Shift+I/O/S/E）记录片段：校验后写入
  const handleRecordSegment = useCallback(
    (raw: SkipSegment) => {
      const duration = playerApiRef.current?.getDuration() ?? 0;
      const existing = useAppStore.getState().skipMarks[markKey]?.segments ?? [];
      // 与面板同一套规则：片尾写入前先换算成「距结尾多长」，跨集才能各自倒算起点
      const segment = withEndingTail(raw, duration);
      const error = validateSegment(segment, duration, existing);
      if (error) {
        toast(error, 'error');
        return;
      }
      useAppStore.getState().setSkipMark(markKey, [...existing, segment]);
      const label =
        segment.type === 'opening' ? '片头结束' : segment.type === 'ending' ? '片尾开始' : '中段片段';
      const tail = endingTailSeconds(segment);
      // 中段命中时的表现取决于全局「自动跳过片段」，记完就说清楚，避免"标了却没反应"
      const hint =
        segment.type === 'middle'
          ? useAppStore.getState().autoSkipSegments
            ? '，命中时将自动跳过'
            : '，命中时显示跳过按钮'
          : segment.type === 'ending' && tail !== null
            ? `，最后 ${formatTime(tail)} 会被跳过（各集按本集时长倒算起点）`
            : '';
      toast(`已记录${label}${hint}`, 'success');
    },
    [markKey, toast]
  );

  // Alt+←/→ 集数切换快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        goEpisode(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && currentIndex < episodes.length - 1) {
        e.preventDefault();
        goEpisode(currentIndex + 1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [currentIndex, episodes.length, goEpisode]);

  useEffect(() => publishRemoteContext({ kind: 'vod', title: videoTitle, episode: currentIndex, totalEpisodes: episodes.length, sourceName: source?.name }), [videoTitle, currentIndex, episodes.length, source?.name]);
  useEffect(() => registerRemoteHandler(async (command) => {
    if (command.type === 'episode') { if (command.value >= episodes.length) throw new Error('该剧集不存在'); goEpisode(command.value); return true; }
    if (command.type === 'prev') { if (currentIndex < 1) throw new Error('已经是第一集'); goEpisode(currentIndex - 1); return true; }
    if (command.type === 'next') { if (currentIndex >= episodes.length - 1) throw new Error('已经是最后一集'); goEpisode(currentIndex + 1); return true; }
    if (command.type === 'switchSource') {
      let candidate = peekNextSwitchCandidate(videoTitle, sourceKey, vodId);
      if (!candidate) {
        const state = useAppStore.getState();
        const alternatives = [...state.customAPIs, ...state.envSources].filter((item) => item.key !== sourceKey && state.selectedKeys.includes(item.key) && !isSourceDisabled(state, item.key) && !isInDisabledSubscription(state, item.key) && (!state.yellowFilter || !item.isAdult)).slice(0, 5);
        if (!alternatives.length) throw new Error('没有其他已启用来源');
        const signal = AbortSignal.timeout(20_000);
        const results = await api.search(videoTitle, alternatives, state.yellowFilter, { signal });
        const result = results.list.find((item) => normalizeTitle(item.name) === normalizeTitle(videoTitle));
        if (!result) throw new Error('没有找到可用的同名来源');
        const nextSource = alternatives.find((item) => item.key === result.sourceKey)!;
        const detail = await api.detail(result.vodId, nextSource, signal);
        candidate = { source: nextSource, result, detail };
      }
      const navigation = prepareSwitchNavigation(candidate, { currentTitle: videoTitle, currentIndex, position: playerApiRef.current?.getCurrentTime(), currentEpisodeTitle: detailQuery.data?.episodeTitles?.[currentIndex], queryClient });
      if (!navigation) throw new Error('其他来源没有对应剧集');
      router.replace(navigation.href, { scroll: false });
      showSwitchResult(navigation); return true;
    }
    return false;
  }), [episodes.length, currentIndex, goEpisode, videoTitle, sourceKey, vodId, detailQuery.data?.episodeTitles, queryClient, router, showSwitchResult]);

  const orderedEpisodes = reversed ? [...episodes].map((_, i) => episodes.length - 1 - i) : episodes.map((_, i) => i);

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-faint text-sm">等待访问验证...</p>
      </div>
    );
  }

  if (!source) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <h1 className="text-content font-medium mb-2">点播源不存在</h1>
          <p className="text-sm text-muted mb-4">
            该视频来自点播源「{sourceKey}」，但它可能已被删除。请在设置中重新添加后重试。
          </p>
          <Link href="/" className="btn-primary">返回首页</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-40 bg-surface/90 backdrop-blur border-b border-line">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 h-14 flex items-center gap-1.5 sm:gap-3">
          <BackButton />
          <HomeButton />
          <div className="min-w-0">
            <h1 className="text-sm font-medium text-content truncate">{videoTitle}</h1>
            <p className="text-xs text-faint">
              {source.name}
              {episodes.length > 0 && ` · 第 ${currentIndex + 1}/${episodes.length} 集`}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
            <MobilePlaybackActions containerRef={playerFrameRef} disabled={!currentUrl} />
            {sourceKey && watchId ? (
              <button
                type="button"
                className={cn('btn-ghost btn-sm', watching && 'text-accent')}
                aria-pressed={watching}
                onClick={() => {
                  if (store.privacyMode) {
                    toast('隐私模式下不会记录追剧行为', 'info');
                    return;
                  }
                  useAppStore.getState().toggleWatchlist({
                    sourceKey,
                    vodId: watchId,
                    title: videoTitle,
                    pic: detailQuery.data?.videoInfo?.cover,
                    sourceUrl: source?.url,
                    totalEpisodes: episodes.length > 0 ? episodes.length : undefined,
                  });
                }}
              >
                <span className="hidden sm:inline">{watching ? '已追剧' : '追剧'}</span>
                <span className="sm:hidden">{watching ? '已追' : '追剧'}</span>
              </button>
            ) : null}
            <Dropdown
              trigger={['click']}
              placement="bottomRight"
              menu={{ items: [
                { key: 'lines', label: '切换线路与测速', onClick: focusSwitchPanel },
                { key: 'skip', label: markedCount ? `片头片尾设置（已标记 ${markedCount} 段）` : '片头片尾设置', onClick: () => setSkipPanelOpen(true) },
                { key: 'one', label: '下载本集', onClick: () => void downloadMany('one') },
                ...(episodes.length > 1 ? [
                  { key: 'remaining', label: '下载未看后续', onClick: () => void downloadMany('remaining') },
                  { key: 'all', label: '下载全集', onClick: () => void downloadMany('all') },
                ] : []),
              ] }}
            >
              <button type="button" className="btn-ghost btn-sm" aria-haspopup="menu">
                更多
              </button>
            </Dropdown>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-4 min-w-0">
          <div className="min-w-0 max-w-full overflow-x-hidden">
            <div ref={playerFrameRef} className="relative aspect-video bg-black rounded-lg overflow-hidden">
              {currentUrl ? (
                <PlayerShell
                  sourceEndpoint={source?.url}
                  url={currentUrl}
                  title={videoTitle}
                  adFilter={store.adFilter}
                  autoplayNext={store.autoplayNext}
                  skipMark={effectiveSkipMark}
                  autoSkipSegments={store.autoSkipSegments}
                  volumeBoost={store.volumeBoost}
                  miniProgressBar={store.miniProgressBar}
                  pendingStart={pendingStart}
                  onPendingStart={setPendingStart}
                  onPlayerApi={(api) => { playerApiRef.current = api; }}
                  onRecordSegment={handleRecordSegment}
                  episodeKey={`${sourceKey}:${vodId}:${currentIndex}`}
                  nextUrl={currentIndex + 1 < episodes.length ? episodes[currentIndex + 1] : undefined}
                  nextEpisodeKey={currentIndex + 1 < episodes.length ? `${sourceKey}:${vodId}:${currentIndex + 1}` : undefined}
                  getRestorePosition={getRestorePosition}
                  onTimeUpdate={handleProgress}
                  onPause={handleProgress}
                  onEnded={handleEnded}
                  hasPrevEpisode={currentIndex > 0}
                  hasNextEpisode={episodes.length > 0 && currentIndex < episodes.length - 1}
                  onPrevEpisode={() => goEpisode(currentIndex - 1)}
                  onNextEpisode={() => goEpisode(currentIndex + 1)}
                  onQuality={(height) => {
                    // 播放实测是最权威的画质来源，回写后搜索列表里该「源 + 影片」直接显示
                    if (!sourceKey || !vodId) return;
                    useAppStore.getState().setQuality({
                      [qualityKey(sourceKey, vodId)]: { height, from: 'play', timestamp: Date.now() },
                    });
                  }}
                  onRequestSwitchSource={tryAutoSwitchSource}
                  onOpenSwitchPanel={focusSwitchPanel}
                  sourceHealth={sourceHealthText}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  {detailQuery.isLoading ? (
                    <Spinner size="lg" />
                  ) : (
                    <p className="text-faint text-sm">
                      {detailQuery.isError ? '视频加载失败，请尝试其他资源' : '无可用播放地址'}
                    </p>
                  )}
                </div>
              )}
              {nextCountdown !== null && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55">
                  <div className="rounded-2xl bg-black/80 px-5 py-4 text-center text-white shadow-lg">
                    <p className="text-sm">即将播放下一集</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{nextCountdown}s</p>
                    <div className="mt-3 flex items-center justify-center gap-2">
                      <button type="button" className="btn-primary btn-sm" onClick={() => { clearCountdown(); goEpisode(currentIndex + 1); }}>
                        立刻播放
                      </button>
                      <button type="button" className="btn-ghost btn-sm text-white" onClick={clearCountdown}>
                        取消
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 折叠时仍保留候选源缓存，供卡顿时自动换源。 */}
            {verified && videoTitle && (
              <details ref={switchPanelRef} className="min-w-0 max-w-full">
                <summary className="cursor-pointer text-sm text-muted py-2">播放线路与测速</summary>
                <SwitchSourcePanel
                  onSwitched={showSwitchResult}
                  getPosition={() => playerApiRef.current?.getCurrentTime() ?? 0}
                  currentTitle={videoTitle}
                  currentSourceKey={sourceKey}
                  currentVodId={vodId}
                  currentIndex={currentIndex}
                  currentEpisodeTitle={detailQuery.data?.episodeTitles?.[currentIndex]}
                  variant="inline"
                />
              </details>
            )}

            {/* 跳过面板挂在播放区：入口收到侧栏次级，默认不展开 */}
            <SkipMarkPanel
              open={skipPanelOpen}
              onClose={() => setSkipPanelOpen(false)}
              markKey={markKey}
              pendingStart={pendingStart}
              onPendingStart={setPendingStart}
              mobileMaxHeight={sheetMaxHeight}
              getPlayerClock={() => {
                const api = playerApiRef.current;
                if (!api) return null;
                return {
                  currentTime: api.getCurrentTime(),
                  duration: api.getDuration(),
                  seek: (s) => api.seek(s),
                  pause: () => api.pause(),
                  isPaused: () => api.isPaused(),
                };
              }}
            />
          </div>

          {/* 剧集侧栏 */}
          <aside className="bg-surface-raised rounded-lg p-3 h-fit">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 id="watch-episodes" tabIndex={-1} className="text-sm font-semibold text-content">
                剧集列表{episodes.length > 0 && `（${episodes.length}）`}
              </h2>
              {/* 排列开关紧贴它所作用的列表：放在这里才看得出它管的是这一栏的顺序 */}
              {episodes.length > 1 && (
                <button
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => setReversed((v) => !v)}
                  aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                  title="调整剧集列表的排列顺序"
                >
                  <Icon
                    name="arrowDown"
                    className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                  />
                  {reversed ? '正序排列' : '倒序排列'}
                </button>
              )}
            </div>
            {episodes.length === 0 ? (
              detailQuery.isLoading ? (
                <LoadingState />
              ) : (
                <EmptyState variant="plain" title={detailQuery.isError ? '获取剧集失败' : '暂无剧集信息'} />
              )
            ) : (
              <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-4 gap-1.5 max-h-[65vh] overflow-y-auto scrollbar-thin pr-1">
                {orderedEpisodes.map((realIndex) => (
                  <EpisodeButton
                    key={realIndex}
                    index={realIndex}
                    active={realIndex === currentIndex}
                    onClick={() => goEpisode(realIndex)}
                  />
                ))}
              </div>
            )}
            <details className="mt-3 pt-2 border-t border-line text-xs text-muted">
              <summary className="cursor-pointer py-1">播放选项</summary>
                <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[#2563eb]"
                    checked={store.autoplayNext}
                    onChange={(e) => store.updateSettings({ autoplayNext: e.target.checked })}
                  />
                  自动连播
                </label>

              <p className="hidden md:block text-[10px] text-faint leading-relaxed">
                快捷键：空格 播放/暂停 · ←/→ 快退/快进 5s · ↑/↓ 音量 · F 全屏 · Alt+←/→ 切换集数
              </p>
            </details>
          </aside>
        </div>
      </main>
      <Modal width={760} centered className="download-picker-modal" open={downloadPickerOpen} title={`选择下载集数 · 已选 ${downloadSelection.length}/${episodes.length} 集`} okText="确认加入队列" cancelText="取消" onOk={confirmDownloadSelection} onCancel={() => setDownloadPickerOpen(false)} okButtonProps={{ disabled: downloadSelection.length === 0 }}>
        <div className="mb-3 flex items-center justify-between text-sm"><span>预计大小约 {formatDownloadEstimate(downloadEstimate)}（已根据可获取的文件大小估算）</span><button type="button" className="text-accent" onClick={() => setDownloadSelection(downloadSelection.length === episodes.length ? [] : episodes.map((_, i) => i))}>{downloadSelection.length === episodes.length ? '取消全选' : '全选'}</button></div>
        <div className="max-h-80 overflow-y-auto grid grid-cols-2 sm:grid-cols-4 gap-2 p-1">{episodes.map((_, i) => <Checkbox key={i} className="!m-0 rounded-lg border border-line bg-card px-3 py-2 hover:border-accent" checked={downloadSelection.includes(i)} onChange={(event) => setDownloadSelection((current) => event.target.checked ? [...current, i].sort((a, b) => a - b) : current.filter((value) => value !== i))}>第{i + 1}集</Checkbox>)}</div>
      </Modal>

    </div>
  );
}

/** 集数按钮：激活时自动滚动进可视区（长剧列表） */
function EpisodeButton({ index, active, onClick }: { index: number; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return (
    <button
      ref={ref}
      className={cn('btn btn-sm !px-1', active ? 'episode-active' : 'btn-ghost')}
      onClick={onClick}
    >
      {index + 1}
    </button>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      className="p-2 -ml-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="返回"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

/** 首页按钮：直达首页，避免从外链进入时逐级 back */
function HomeButton() {
  return (
    <Link
      href="/"
      className="p-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      aria-label="回首页"
      title="回首页"
    >
      <Icon name="home" className="w-5 h-5" />
    </Link>
  );
}
