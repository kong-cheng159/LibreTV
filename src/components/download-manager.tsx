'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InputNumber } from 'antd';
import { useRouter } from 'next/navigation';
import { Drawer } from './drawer';
import { Icon } from './icon';
import { useToast } from './toast';
import { useDownloadSlot } from './download-slot';
import { db, type DownloadStatus, type DownloadTaskEntry } from '@/lib/db';
import { DownloadSegmentsError, PauseResumeController, clearDownloadChunks, runDownloadJob, supportsChunkCache, type DownloadProgress } from '@/lib/m3u8-downloader';
import { loadDownloadSettings, saveDownloadSettings } from '@/lib/download-settings';
import { mobileStorageInfo, requestPersistentStorage, saveMemoryDownload, type MobileStorageInfo } from '@/lib/mobile-storage';
import { detectSavingCapability, pickSaveTarget, releaseSavedBlob, type SaveTarget } from '@/lib/download-saver';
import { Switch } from './settings-shared';
import { cn } from '@/lib/utils';
import { groupDownloadTasks } from '@/lib/download-groups';

const MAX_CONCURRENT_DOWNLOADS = 3;
const DOWNLOAD_CONCURRENCY_KEY = 'libretv-download-concurrency';
const PROGRESS_PERSIST_INTERVAL_MS = 1000;
const ADD_TASK_EVENT = 'libretv:add-download';
const SHOW_MANAGER_EVENT = 'libretv:show-download-manager';
export const DOWNLOADS_UPDATED_EVENT = 'libretv:downloads-updated';

export interface AddDownloadPayload {
  onQueued?: (error?: Error) => void;
  url: string;
  title: string;
  videoTitle?: string;
  cover?: string;
  sourceKey?: string;
  vodId?: string;
  episodeIndex?: number;
  episodeTitle?: string;
  totalEpisodes?: number;
  format?: 'TS' | 'MP4';
}

interface RunningHandle { abort: AbortController; pause: PauseResumeController }
function taskProgress(task: DownloadTaskEntry): number {
  if (task.status === 'completed') return 100;
  return task.total > 0 ? Math.min(100, Math.round((task.finished / task.total) * 100)) : 0;
}
function formatBytes(bytes?: number): string {
  if (bytes == null || bytes < 0) return '未知';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
function formatDuration(seconds?: number): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '未知';
  if (seconds < 60) return `${Math.ceil(seconds)} 秒`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

export function DownloadManager({ isOpen, onClose, portalTarget = null }: { isOpen: boolean; onClose: () => void; portalTarget?: HTMLElement | null }) {
  const panelVisible = isOpen || !!portalTarget;
  const { toast } = useToast();
  const [tasks, setTasks] = useState<DownloadTaskEntry[]>([]);
  const [capability, setCapability] = useState<'fs-access' | 'memory'>('memory');
  const [chunkCache, setChunkCache] = useState(true);
  const [proxy, setProxy] = useState(false);
  const [downloadDirectory, setDownloadDirectory] = useState<string | null>(null);
  const downloadDirectoryRef = useRef<string | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [maxConcurrentDownloads, setMaxConcurrentDownloads] = useState(MAX_CONCURRENT_DOWNLOADS);
  const [storageInfo, setStorageInfo] = useState<MobileStorageInfo>();
  const [overallSpeedLive, setOverallSpeedLive] = useState(0);
  const [tab, setTab] = useState<'active' | 'completed'>('active');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const running = useRef(new Map<string, RunningHandle>());
  const saveTargets = useRef(new Map<string, SaveTarget>());
  const targetPromises = useRef(new Map<string, Promise<SaveTarget>>());
  const savedTargets = useRef(new Map<string, SaveTarget>());
  const taskSizeEstimates = useRef(new Map<string, number>());
  const speedSamples = useRef(new Map<string, number>());
  const overallSpeedSample = useRef({ bytes: 0, at: 0, value: 0 });

  const createTargetOnce = useCallback(async (id: string, filename: string, totalBytes?: number) => {
    const existing = saveTargets.current.get(id);
    if (existing) return existing;
    const pending = targetPromises.current.get(id);
    if (pending) return pending;
    const promise = pickSaveTarget(filename, totalBytes, true).then((target) => {
      saveTargets.current.set(id, target);
      targetPromises.current.delete(id);
      return target;
    }).catch((error) => {
      targetPromises.current.delete(id);
      throw error;
    });
    targetPromises.current.set(id, promise);
    return promise;
  }, []);

  const refresh = useCallback(() => { void db.downloads.orderBy('createdAt').reverse().toArray().then(setTasks); }, []);
  const updateEntry = useCallback(async (id: string, patch: Partial<DownloadTaskEntry>) => {
    await db.downloads.update(id, { ...patch, updatedAt: Date.now() });
    refresh();
  }, [refresh]);
  useEffect(() => {
    const saved = Number(localStorage.getItem(DOWNLOAD_CONCURRENCY_KEY));
    if (Number.isFinite(saved) && saved >= 1 && saved <= 10) setMaxConcurrentDownloads(Math.floor(saved));
    setProxy(loadDownloadSettings().proxy);
    if (!('__TAURI_INTERNALS__' in window)) return;
    setDesktop(true);
    let disposed = false;
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<string | null>('desktop_download_directory'))
      .then((directory) => { if (!disposed) { downloadDirectoryRef.current = directory; setDownloadDirectory(directory); } })
      .catch((error: unknown) => {
        if (disposed) return;
        const detail = error instanceof Error ? error.message : String(error);
        toast(`无法读取默认下载目录：${detail}`, 'error');
      });
    return () => { disposed = true; };
  }, [toast]);
  const chooseDirectory = async (reset: boolean) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const directory = await invoke<string | null>('desktop_download_choose_directory', { reset });
      downloadDirectoryRef.current = directory;
      setDownloadDirectory(directory);
    } catch (error) { toast(String(error), 'error'); }
  };

  const scheduleNextRef = useRef<() => void>(() => {});
  const schedulingRef = useRef(false);
  const startTask = useCallback(async (entry: DownloadTaskEntry) => {
    if (running.current.has(entry.id)) return;
    const abort = new AbortController();
    const pause = new PauseResumeController();
    running.current.set(entry.id, { abort, pause });
    const startedAt = entry.startedAt ?? Date.now();
    await updateEntry(entry.id, { status: 'downloading', startedAt, errorMessage: undefined, failedSegments: undefined });
    const target = saveTargets.current.get(entry.id) ?? {
      kind: 'memory' as const, filename: '',
      write: async () => { throw new Error('保存位置已失效，请点击「继续」重新选择'); },
      close: async () => {}, abort: async () => {}, savedUrl: () => null,
    };
    const savedToDisk = target.kind === 'fs';
    let lastPersistAt = 0;
    let lastUiUpdateAt = 0;
    let lastSampleAt = Date.now();
    let lastSampleBytes = entry.downloadedBytes ?? 0;
    let smoothedSpeed = entry.bytesPerSecond ?? 0;
    const onProgress = (progress: DownloadProgress) => {
      const status: DownloadStatus = progress.status === 'done' ? 'completed' : progress.status === 'error' ? 'error' : 'downloading';
      const now = Date.now();
      const elapsed = Math.max(0.001, (now - lastSampleAt) / 1000);
      const deltaBytes = Math.max(0, progress.downloadedBytes - lastSampleBytes);
      if (deltaBytes > 0 && elapsed >= 0.25) {
        const instant = deltaBytes / elapsed;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instant * 0.35 : instant;
        lastSampleAt = now;
        lastSampleBytes = progress.downloadedBytes;
      }
      const estimatedTotal = progress.totalBytes
        ?? (progress.current > 0 ? progress.downloadedBytes / progress.current * progress.total : undefined);
      const remaining = estimatedTotal && smoothedSpeed > 0
        ? Math.max(0, (estimatedTotal - progress.downloadedBytes) / smoothedSpeed)
        : undefined;
      const patch: Partial<DownloadTaskEntry> = {
        finished: progress.current,
        total: progress.total,
        status,
        downloadedBytes: progress.downloadedBytes,
        totalBytes: progress.totalBytes ?? estimatedTotal,
        bytesPerSecond: status === 'downloading' ? smoothedSpeed : 0,
        estimatedSeconds: status === 'downloading' ? remaining : 0,
        ...(status === 'completed' ? { savedToDisk, completedAt: now, outputPath: target.kind === 'fs' ? target.filename : undefined } : null),
      };
      speedSamples.current.set(entry.id, progress.downloadedBytes);
      const aggregateBytes = [...speedSamples.current.values()].reduce((sum, value) => sum + value, 0);
      const previousSpeed = overallSpeedSample.current;
      if (previousSpeed.at === 0) {
        overallSpeedSample.current = { bytes: aggregateBytes, at: now, value: 0 };
      } else if (now - previousSpeed.at >= 250) {
        const instant = Math.max(0, aggregateBytes - previousSpeed.bytes) / ((now - previousSpeed.at) / 1000);
        const value = previousSpeed.value > 0 ? previousSpeed.value * 0.7 + instant * 0.3 : instant;
        overallSpeedSample.current = { bytes: aggregateBytes, at: now, value };
        setOverallSpeedLive(value);
      }
      // 分片回调可能在同一帧内连续触发，限制列表重渲染频率，避免批量下载时递归更新深度过大。
      if (progress.status !== 'downloading' || now - lastUiUpdateAt >= 100) {
        lastUiUpdateAt = now;
        setTasks((prev) => prev.map((task) => task.id === entry.id ? { ...task, ...patch } : task));
      }
      if (progress.status === 'downloading' && now - lastPersistAt < PROGRESS_PERSIST_INTERVAL_MS) return;
      lastPersistAt = now;
      void db.downloads.update(entry.id, { ...patch, updatedAt: now });
    };
    void (async () => {
      if (entry.totalBytes) await target.ensureSpace?.(Math.ceil(entry.totalBytes * (entry.format === 'MP4' ? 1.1 : 1)));
      return runDownloadJob({ taskId: entry.id, url: entry.url, title: entry.title, format: entry.format, signal: abort.signal, pause, proxy, onProgress, target });
    })()
      .then(async () => {
        if (abort.signal.aborted) { await target.abort(); return; }
        if (!savedToDisk && target.savedUrl()) savedTargets.current.set(entry.id, target);
        saveTargets.current.delete(entry.id);
        await updateEntry(entry.id, { status: 'completed', savedToDisk, completedAt: Date.now(), bytesPerSecond: 0, estimatedSeconds: 0, outputPath: target.kind === 'fs' ? target.filename : undefined });
        void clearDownloadChunks(entry.id);
        toast(savedToDisk ? `《${entry.title}》已保存` : `《${entry.title}》已生成，请确认浏览器已保存`, 'success');
      })
      .catch(async (error: Error) => {
        await target.abort();
        saveTargets.current.delete(entry.id);
        if (abort.signal.aborted) return;
        await updateEntry(entry.id, { status: 'error', failedSegments: error instanceof DownloadSegmentsError ? error.failedSegments : undefined, errorMessage: error.message || String(error), bytesPerSecond: 0, estimatedSeconds: undefined, errorNum: (entry.errorNum ?? 0) + 1 });
        toast(`《${entry.title}》下载失败：${error.message}`, 'error');
      })
      .finally(() => { running.current.delete(entry.id); speedSamples.current.delete(entry.id); if (speedSamples.current.size === 0) setOverallSpeedLive(0); scheduleNextRef.current(); });
  }, [proxy, toast, updateEntry]);

  const scheduleNext = useCallback(() => {
    if (schedulingRef.current) return;
    schedulingRef.current = true;
    void (async () => {
      try {
        const room = maxConcurrentDownloads - running.current.size;
        if (room <= 0) return;
        const all = await db.downloads.orderBy('createdAt').toArray();
        const seen = new Set<string>();
        const waiting = all.filter((task) => {
          const key = `${task.format}:${task.url}`;
          if (task.status !== 'waiting' || running.current.has(task.id) || !saveTargets.current.has(task.id) || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        for (const task of waiting.slice(0, room)) void startTask(task);
      } finally {
        schedulingRef.current = false;
      }
    })();
  }, [startTask, maxConcurrentDownloads]);
  scheduleNextRef.current = scheduleNext;

  useEffect(() => {
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddDownloadPayload>).detail;
      if (!detail?.url || !detail?.title) return;
      if (!supportsChunkCache()) toast('当前环境无断点缓存，将顺序下载；刷新后需要重新下载', 'info');
      void (async () => {
        const format = detail.format ?? 'MP4';
        const existingTasks = await db.downloads.toArray();
        const duplicate = existingTasks.find((task) => task.url === detail.url && task.format === format && (task.status === 'waiting' || task.status === 'downloading' || task.status === 'paused'));
        if (duplicate) {
          detail.onQueued?.();
          toast(`《${detail.title}》已在下载队列中`, 'info');
          return;
        }
        const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        try { await createTargetOnce(id, `${detail.videoTitle ? `${detail.videoTitle}\\` : ''}${detail.title}.${format.toLowerCase()}`); }
        catch (error) { detail.onQueued?.(new Error(String(error))); toast(String(error), 'error'); return; }
        const entry: DownloadTaskEntry = {
          id, url: detail.url, title: detail.title, videoTitle: detail.videoTitle, cover: detail.cover,
          sourceKey: detail.sourceKey, vodId: detail.vodId, episodeIndex: detail.episodeIndex,
          episodeTitle: detail.episodeTitle, totalEpisodes: detail.totalEpisodes, format,
          status: 'waiting', finished: 0, total: 0, errorNum: 0, createdAt: Date.now(), updatedAt: Date.now(),
        };
        await db.downloads.put(entry);
        detail.onQueued?.();
        refresh(); scheduleNextRef.current();
        toast(`《${detail.title}》已加入下载队列`, 'success');
      })().catch(error => { detail.onQueued?.(new Error(String(error))); toast(String(error), 'error'); });
    };
    window.addEventListener(ADD_TASK_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TASK_EVENT, onAdd);
  }, [createTargetOnce, refresh, toast]);

  useEffect(() => {
    if (!panelVisible) return;
    setCapability(detectSavingCapability()); setChunkCache(supportsChunkCache());
    setProxy(loadDownloadSettings().proxy); void mobileStorageInfo().then(setStorageInfo); refresh(); scheduleNext();
  }, [panelVisible, refresh, scheduleNext]);

  const chooseTarget = async (entry: DownloadTaskEntry): Promise<boolean> => {
    try { await createTargetOnce(entry.id, `${entry.videoTitle ? `${entry.videoTitle}\\` : ''}${entry.title}.${entry.format.toLowerCase()}`, entry.totalBytes); return true; }
    catch (error) { toast(String(error), 'error'); return false; }
  };
  const onPauseResume = async (entry: DownloadTaskEntry) => {
    const handle = running.current.get(entry.id);
    if (handle && entry.status === 'downloading') { handle.pause.pause(); await updateEntry(entry.id, { status: 'paused' }); return; }
    if (handle && entry.status === 'paused') { handle.pause.resume(); await updateEntry(entry.id, { status: 'downloading' }); return; }
    if (entry.status === 'paused' || entry.status === 'waiting' || entry.status === 'error') {
      if (!saveTargets.current.has(entry.id) && !(await chooseTarget(entry))) return;
      await updateEntry(entry.id, { status: 'waiting' }); scheduleNext();
    }
  };
  const onResave = async (entry: DownloadTaskEntry) => {
    const target = savedTargets.current.get(entry.id); const url = target?.savedUrl();
    if (!target || !url) { toast('暂存数据已失效，请重新下载', 'error'); return; }
    try { const result = await saveMemoryDownload(target); toast(result === 'cancelled' ? '已取消保存' : result === 'shared' ? '已交给系统保存，请确认保存位置' : `已再次发起《${entry.title}》保存`, 'info'); } catch (error) { toast(String(error), 'error'); }
  };
  const onRedownload = async (entry: DownloadTaskEntry) => {
    if (!(await chooseTarget(entry))) return;
    savedTargets.current.delete(entry.id); await updateEntry(entry.id, { status: 'waiting', finished: 0, downloadedBytes: 0, totalBytes: undefined, bytesPerSecond: 0, estimatedSeconds: undefined, startedAt: undefined, completedAt: undefined, errorMessage: undefined, outputPath: undefined }); scheduleNext();
  };
  const pauseGroup = async (entries: DownloadTaskEntry[]) => {
    for (const entry of entries) {
      if (entry.status === 'downloading') await onPauseResume(entry);
    }
    refresh();
  };
  const resumeGroup = async (entries: DownloadTaskEntry[]) => {
    for (const entry of entries) {
      if (entry.status === 'paused' || entry.status === 'waiting') await onPauseResume(entry);
    }
    refresh();
  };
  const retryGroup = async (entries: DownloadTaskEntry[]) => {
    for (const entry of entries) {
      if (entry.status === 'error') await onPauseResume(entry);
    }
    refresh();
  };
  const removeTasks = useCallback(async (entries: DownloadTaskEntry[]) => {
    for (const entry of entries) {
      if (entry.outputPath && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('delete_download_output', { path: entry.outputPath });
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), 'error');
        }
      }
      running.current.get(entry.id)?.abort.abort(); running.current.delete(entry.id); await saveTargets.current.get(entry.id)?.abort(); saveTargets.current.delete(entry.id);
      targetPromises.current.delete(entry.id);
      const pending = savedTargets.current.get(entry.id); if (pending) releaseSavedBlob(pending); savedTargets.current.delete(entry.id);
      await clearDownloadChunks(entry.id); await db.downloads.delete(entry.id);
    }
    refresh(); scheduleNextRef.current();
  }, [refresh, toast]);
  const onDelete = async (entries: DownloadTaskEntry[]) => {
    const label = entries.length > 1 ? `${entries.length} 个任务` : `《${entries[0]?.title ?? ''}》`;
    if (!window.confirm(`确定删除${label}的下载记录？已保存到磁盘的文件不会被删除。`)) return;
    await removeTasks(entries);
    setSelected((current) => { const next = new Set(current); entries.forEach((entry) => next.delete(entry.id)); return next; });
    toast(`已删除${label}`, 'info');
  };

  const activeTasks = useMemo(() => tasks.filter((task) => task.status !== 'completed'), [tasks]);
  const completedTasks = useMemo(() => tasks.filter((task) => task.status === 'completed'), [tasks]);
  const visibleTasks = tab === 'active' ? activeTasks : completedTasks;
  const groups = useMemo(() => groupDownloadTasks(visibleTasks), [visibleTasks]);
  const selectedTasks = useMemo(() => tasks.filter((task) => selected.has(task.id)), [selected, tasks]);
  const downloadingCount = tasks.filter((task) => task.status === 'downloading').length;
  const waitingCount = tasks.filter((task) => task.status === 'waiting').length;
  const pausedCount = tasks.filter((task) => task.status === 'paused').length;
  const overallBytes = tasks.reduce((sum, task) => sum + (task.totalBytes ?? 0), 0);
  const overallSpeed = overallSpeedLive;
  const sizedTaskCount = tasks.filter((task) => (task.totalBytes ?? 0) > 0).length;
  const averageTaskBytes = sizedTaskCount > 0 ? overallBytes / sizedTaskCount : 0;
  // 排队任务通常尚未拿到分片大小，用已知剧集的平均大小估算，避免总体统计只显示正在下载的几集。
  const estimatedOverallBytes = tasks.reduce((sum, task) => {
    const known = task.totalBytes ?? taskSizeEstimates.current.get(task.id);
    if (known != null) {
      taskSizeEstimates.current.set(task.id, known);
      return sum + known;
    }
    if (averageTaskBytes > 0) {
      taskSizeEstimates.current.set(task.id, averageTaskBytes);
      return sum + averageTaskBytes;
    }
    return sum;
  }, 0);
  const overallDownloaded = tasks.reduce((sum, task) => {
    if (task.downloadedBytes != null) return sum + task.downloadedBytes;
    if (task.status === 'completed') return sum + averageTaskBytes;
    return sum;
  }, 0);
  const overallEta = overallSpeed > 0 ? Math.max(0, estimatedOverallBytes - overallDownloaded) / overallSpeed : undefined;
  const pauseAll = async () => {
    const entries = tasks.filter((task) => task.status === 'downloading' || task.status === 'waiting');
    setTasks((current) => current.map((task) => entries.some((entry) => entry.id === task.id) ? { ...task, status: 'paused' } : task));
    for (const entry of entries) {
      const handle = running.current.get(entry.id);
      handle?.pause.pause();
      await db.downloads.update(entry.id, { status: 'paused', updatedAt: Date.now() });
    }
    refresh();
  };
  const resumeAll = async () => {
    const entries = tasks.filter((task) => task.status === 'paused' || task.status === 'waiting');
    for (const entry of entries) {
      const handle = running.current.get(entry.id);
      if (handle && entry.status === 'paused') {
        handle.pause.resume();
        await db.downloads.update(entry.id, { status: 'downloading', updatedAt: Date.now() });
      } else if (entry.status === 'paused' || entry.status === 'waiting') {
        await updateEntry(entry.id, { status: 'waiting' });
      }
    }
    refresh(); scheduleNext();
    if (entries.length === 0) toast('没有可继续的下载任务', 'info');
  };
  const openOutput = async (path: string, directory: boolean) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_download_output', { path, directory });
    } catch (error) { toast(error instanceof Error ? error.message : String(error), 'error'); }
  };
  const statusLabel: Record<DownloadStatus, string> = { waiting: '排队中', downloading: '下载中', paused: '已暂停', completed: '已完成', error: '下载失败' };
  const episodeLabel = (task: DownloadTaskEntry) => task.episodeTitle || (task.episodeIndex != null ? `第 ${task.episodeIndex + 1} 集` : task.title);
  const toggleSelected = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const panel = (
    <div className={portalTarget ? 'h-full min-h-0 flex flex-col overflow-hidden' : 'space-y-3'}>
      <div className="shrink-0 space-y-3 mb-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-xl bg-chip p-1 w-fit">
            <button type="button" className={cn('px-4 py-2 rounded-lg text-sm transition-colors', tab === 'active' ? 'bg-card text-content shadow-sm' : 'text-muted hover:text-content')} onClick={() => { setTab('active'); setEditing(false); }}>下载中 <span className="ml-1 text-xs text-faint">{activeTasks.length}</span></button>
            <button type="button" className={cn('px-4 py-2 rounded-lg text-sm transition-colors', tab === 'completed' ? 'bg-card text-content shadow-sm' : 'text-muted hover:text-content')} onClick={() => { setTab('completed'); setEditing(false); }}>已完成 <span className="ml-1 text-xs text-faint">{completedTasks.length}</span></button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {tab === 'active' && downloadingCount > 0 && <button type="button" className="btn-ghost btn-sm" onClick={() => void pauseAll()}>全部暂停</button>}
            {tab === 'active' && pausedCount > 0 && <button type="button" className="btn-ghost btn-sm" onClick={() => void resumeAll()}>全部继续</button>}
            <button type="button" className={cn('btn-ghost btn-sm', editing && '!border-accent !text-accent')} onClick={() => { setEditing((value) => !value); setSelected(new Set()); }}><Icon name="edit" className="w-3.5 h-3.5" />{editing ? '完成' : '管理'}</button>
            <button type="button" className={cn('btn-ghost btn-sm', settingsOpen && '!border-accent !text-accent')} onClick={() => setSettingsOpen((value) => !value)}><Icon name="gear" className="w-3.5 h-3.5" />设置</button>
          </div>
        </div>
        {tab === 'active' && <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {([['正在下载', downloadingCount, 'text-accent'], ['排队等待', waitingCount, 'text-warning'], ['已暂停', pausedCount, 'text-muted']] as const).map(([label, count, color]) => <div key={label} className="card px-3 py-2.5 sm:px-4"><p className="text-[11px] text-faint">{label}</p><p className={cn('mt-0.5 text-xl font-semibold font-display', color)}>{count}</p></div>)}
        </div>}
        {settingsOpen && <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"><div><p className="text-sm text-content">经服务器中转下载</p><p className="mt-1 text-xs text-faint">{capability === 'fs-access' ? '磁盘直写' : '内存聚合后由浏览器保存'} · {chunkCache ? '支持断点续传' : '当前环境不支持断点缓存'} · 并发上限 {MAX_CONCURRENT_DOWNLOADS}</p></div><Switch checked={proxy} onChange={(next) => { setProxy(saveDownloadSettings({ proxy: next }).proxy); toast(next ? '已开启下载中转' : '已关闭下载中转', 'info'); }} label="经服务器中转下载" /></div>}
        {settingsOpen && !desktop && storageInfo && <div className="card p-4 space-y-2"><p className="text-sm text-content">设备存储</p><p className="text-xs text-faint">{storageInfo.quota ? `浏览器可用配额约 ${formatBytes(Math.max(0, storageInfo.quota - (storageInfo.usage ?? 0)))}` : '浏览器未提供存储配额'} · {storageInfo.persisted ? '已允许保留离线数据' : '浏览器可自行清理临时缓存'}</p><p className="text-xs text-faint">{capability === 'fs-access' ? '可选择文件并直接写入设备。' : storageInfo.canShare ? '完成后点击“保存”，可使用系统共享面板保存到文件。' : '完成后由浏览器保存；请在浏览器下载列表中确认。'}</p>{storageInfo.canPersist && !storageInfo.persisted && <button type="button" className="btn-ghost btn-sm" onClick={() => { void requestPersistentStorage().then(async (granted) => { setStorageInfo(await mobileStorageInfo()); toast(granted ? '已允许保留离线数据' : '浏览器未授予持久保存，请及时保存完成的文件', 'info'); }).catch(() => toast('浏览器未提供此存储权限', 'info')); }}>申请保留离线数据</button>}</div>}
        {settingsOpen && desktop && <div className="card p-4 flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm text-content">默认下载目录</p><p className="mt-1 text-xs text-faint break-all">{downloadDirectory ?? '未设置，使用系统保存位置'}</p><p className="mt-1 text-xs text-faint">设置后自动保存至此目录，重名文件自动编号；写入前检查磁盘空间。</p></div><div className="flex gap-2 shrink-0"><button type="button" className="btn-ghost btn-sm" onClick={() => void chooseDirectory(false)}>选择目录</button>{downloadDirectory && <button type="button" className="btn-ghost btn-sm" onClick={() => void chooseDirectory(true)}>重置</button>}</div></div>}
        {editing && <div className="rounded-xl border border-accent/30 bg-accent/5 px-3 py-2 flex items-center justify-between gap-3"><button type="button" className="text-xs text-accent" onClick={() => setSelected(new Set(visibleTasks.map((task) => task.id)))}>全选当前页</button><div className="flex items-center gap-3"><span className="text-xs text-muted">已选 {selectedTasks.length} 项</span><button type="button" disabled={!selectedTasks.length} className="btn btn-sm bg-danger-solid text-white" onClick={() => void onDelete(selectedTasks)}><Icon name="trash" className="w-3.5 h-3.5" />删除</button></div></div>}
      </div>

      {tab === 'active' && (estimatedOverallBytes > 0 || overallSpeed > 0) && <div className="card px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"><span className="text-muted">总体下载（{tasks.length} 集）</span><span className="text-content">{formatBytes(overallDownloaded)} / {formatBytes(estimatedOverallBytes)} · {estimatedOverallBytes > 0 ? Math.min(100, Math.round(overallDownloaded / estimatedOverallBytes * 100)) : 0}%</span><span className="text-accent">{formatBytes(overallSpeed)}/s</span><span className="text-muted">预计 {formatDuration(overallEta)}</span><span className="flex-1 min-w-4" />{downloadingCount > 0 && <button type="button" className="btn-ghost btn-sm" onClick={() => void pauseAll()}>全部暂停</button>}{(pausedCount > 0 || waitingCount > 0) && <button type="button" className="btn-ghost btn-sm" onClick={() => void resumeAll()}>全部开始</button>}</div>}
      {settingsOpen && <div className="card px-4 py-3 flex items-center justify-between gap-3"><span className="text-sm text-content">最大同时下载数</span><InputNumber min={1} max={10} value={maxConcurrentDownloads} onChange={(value) => { const next = Math.max(1, Math.min(10, Number(value) || 1)); setMaxConcurrentDownloads(next); localStorage.setItem(DOWNLOAD_CONCURRENCY_KEY, String(next)); scheduleNext(); }} /></div>}
      <div className={portalTarget ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain scrollbar-thin space-y-3 pr-0.5' : 'space-y-3'}>
        {!groups.length && <div className="h-full min-h-56 flex flex-col items-center justify-center text-center text-faint"><div className="w-14 h-14 rounded-2xl bg-chip flex items-center justify-center mb-3"><Icon name={tab === 'active' ? 'download' : 'check'} className="w-7 h-7" /></div><p className="text-sm text-muted">{tab === 'active' ? '暂无下载任务' : '暂无已完成内容'}</p><p className="mt-1 text-xs">{tab === 'active' ? '在播放页点击“下载”即可添加离线内容' : '完成的影片会集中显示在这里'}</p></div>}
        {groups.map((group) => {
          const open = expanded.has(group.key);
          const totalBytes = group.tasks.reduce((sum, task) => sum + (task.totalBytes ?? 0), 0);
          const downloadedBytes = group.tasks.reduce((sum, task) => sum + (task.downloadedBytes ?? (task.status === 'completed' ? task.totalBytes ?? 0 : 0)), 0);
          const totalSpeed = group.tasks.reduce((sum, task) => sum + (task.status === 'downloading' ? task.bytesPerSecond ?? 0 : 0), 0);
          const estimatedSeconds = totalSpeed > 0 ? Math.max(0, totalBytes - downloadedBytes) / totalSpeed : undefined;
          const progress = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : group.tasks.length > 0 ? Math.round(group.tasks.reduce((sum, task) => sum + taskProgress(task), 0) / group.tasks.length) : 0;
          return <section key={group.key} className="card !rounded-2xl download-group-card">
            <div className="p-3 sm:p-4 flex gap-3 sm:gap-4">
              <div className="w-20 sm:w-24 aspect-[2/3] shrink-0 rounded-lg overflow-hidden bg-chip">{group.cover ? <img src={group.cover} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-faint"><Icon name="download" className="w-7 h-7" /></div>}</div>
              <div className="min-w-0 flex-1 flex flex-col"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="font-medium text-content truncate">{group.title}</h2><p className="mt-1 text-xs text-faint">{group.completed}/{group.tasks.length} 集完成{group.tasks[0]?.totalEpisodes ? ` · 共 ${group.tasks[0].totalEpisodes} 集` : ''}</p></div><div className="flex items-center gap-1 shrink-0">{editing && <input type="checkbox" aria-label={`选择 ${group.title}`} checked={group.tasks.every((task) => selected.has(task.id))} onChange={(event) => setSelected((current) => { const next = new Set(current); group.tasks.forEach((task) => event.target.checked ? next.add(task.id) : next.delete(task.id)); return next; })} className="w-4 h-4" />}<button type="button" aria-label={open ? '收起' : '展开'} className="p-2 rounded-lg hover:bg-hover text-muted" onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}><Icon name="chevronDown" className={cn('w-4 h-4 transition-transform', open && 'rotate-180')} /></button></div></div><div className="mt-auto pt-4"><div className="flex items-center justify-between text-xs mb-1.5"><span className="text-muted">总体进度</span><span className="text-content tabular-nums">{progress}%</span></div><div className="h-1.5 rounded-full bg-chip overflow-hidden"><div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} /></div><div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-[11px] text-faint">{group.tasks.filter((task) => task.status === 'downloading').length} 个下载中</span><span className="text-[11px] text-faint">{group.tasks.filter((task) => task.status === 'error').length} 个失败</span><span className="flex-1" />{group.tasks.some((task) => task.status === 'downloading') && <button type="button" className="btn-ghost btn-sm" onClick={() => void pauseGroup(group.tasks)}>全部暂停</button>}{group.tasks.some((task) => task.status === 'paused' || task.status === 'waiting') && <button type="button" className="btn-ghost btn-sm" onClick={() => void resumeGroup(group.tasks)}>全部继续</button>}{group.tasks.some((task) => task.status === 'error') && <button type="button" className="btn-ghost btn-sm" onClick={() => void retryGroup(group.tasks)}>重试失败</button>}<button type="button" className="btn-ghost btn-sm text-danger hover:text-danger" onClick={() => void onDelete(group.tasks)}>删除剧集</button></div></div></div>
            </div>
            {open && <div className="border-t border-line p-3 sm:p-4 bg-surface/40 grid grid-cols-1 xl:grid-cols-2 gap-2">
              {group.tasks.map((task) => {
                const label = task.status === 'completed' && task.savedToDisk === false ? '待确认保存' : statusLabel[task.status];
                return <div key={task.id} className={cn('rounded-xl border border-line bg-card p-3 flex items-center gap-3', selected.has(task.id) && 'border-accent bg-accent/5')}>
                  {editing && <input type="checkbox" aria-label={`选择 ${episodeLabel(task)}`} checked={selected.has(task.id)} onChange={() => toggleSelected(task.id)} className="w-4 h-4 shrink-0" />}
                  <div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><p className="text-sm text-content truncate">{episodeLabel(task)}</p><span className={cn('text-[11px] shrink-0', task.status === 'error' ? 'text-danger' : task.status === 'downloading' ? 'text-accent' : task.status === 'completed' ? 'text-success' : 'text-faint')}>{label}</span></div><div className="mt-1.5 flex items-center gap-2"><div className="h-1 flex-1 rounded-full bg-chip overflow-hidden"><div className={cn('h-full transition-all', task.status === 'error' ? 'bg-danger' : task.status === 'completed' ? 'bg-success' : 'bg-accent')} style={{ width: `${taskProgress(task)}%` }} /></div><span className="text-[10px] text-faint tabular-nums w-8 text-right">{taskProgress(task)}%</span></div><p className="mt-1 text-[10px] text-faint">{task.format}{task.total > 0 && task.status !== 'completed' ? ` · ${task.finished}/${task.total} 分片` : ''}{task.downloadedBytes != null ? ` · ${formatBytes(task.downloadedBytes)}${task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : ''}` : ''}</p>{task.status === 'downloading' && <p className="mt-1 text-[10px] text-accent">{formatBytes(task.bytesPerSecond)}/s · 预计剩余 {formatDuration(task.estimatedSeconds)}</p>}{task.status === 'error' && task.errorMessage && <p className="mt-1 text-[10px] text-danger line-clamp-2" title={task.errorMessage}>{task.errorMessage}</p>}{task.status === 'completed' && <p className="mt-1 text-[10px] text-faint">{task.completedAt ? `完成于 ${new Date(task.completedAt).toLocaleString()}` : '已完成'}{task.outputPath ? ` · ${task.outputPath}` : ''}</p>}</div>
                  {!editing && <div className="flex items-center gap-1 shrink-0">{(task.status === 'downloading' || task.status === 'paused' || task.status === 'waiting' || task.status === 'error') && <button type="button" className="btn-ghost btn-sm" onClick={() => void onPauseResume(task)}>{task.status === 'downloading' ? '暂停' : task.status === 'error' && task.failedSegments?.length ? '重试失败分片' : '继续'}</button>}{task.status === 'completed' && task.savedToDisk === false && savedTargets.current.has(task.id) && <button type="button" className="btn-ghost btn-sm" onClick={() => void onResave(task)}>保存</button>}{task.status === 'completed' && task.savedToDisk === false && !savedTargets.current.has(task.id) && <button type="button" className="btn-ghost btn-sm" onClick={() => void onRedownload(task)}>重下</button>}{task.status === 'completed' && task.outputPath && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && <><button type="button" className="btn-ghost btn-sm" onClick={() => void openOutput(task.outputPath!, false)}>打开</button><button type="button" className="btn-ghost btn-sm" onClick={() => void openOutput(task.outputPath!, true)}>所在目录</button></>}<button type="button" aria-label="删除任务" className="p-1.5 rounded-lg text-faint hover:text-danger hover:bg-danger/10" onClick={() => void onDelete([task])}><Icon name="trash" className="w-4 h-4" /></button></div>}
                </div>;
              })}
            </div>}
          </section>;
        })}
      </div>
    </div>
  );
  if (portalTarget) return createPortal(panel, portalTarget);
  return <Drawer open={isOpen} onClose={onClose} title="下载管理" width="max-w-4xl">{panel}</Drawer>;
}

export function enqueueDownload(payload: AddDownloadPayload): void { window.dispatchEvent(new CustomEvent(ADD_TASK_EVENT, { detail: payload })); }
export function requestShowDownloadManager(): void { window.dispatchEvent(new CustomEvent(SHOW_MANAGER_EVENT)); }
export function GlobalDownloadManager() {
  const router = useRouter(); const { slot } = useDownloadSlot();
  useEffect(() => { const onShow = () => router.push('/downloads'); window.addEventListener(SHOW_MANAGER_EVENT, onShow); return () => window.removeEventListener(SHOW_MANAGER_EVENT, onShow); }, [router]);
  return <DownloadManager isOpen={false} onClose={() => router.push('/')} portalTarget={slot} />;
}
