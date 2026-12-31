'use client';

import { copyToClipboard } from '@/lib/clipboard';
import { parseSubscriptionUrls } from '@/lib/source-list';
import {
  allLiveSources,
  isSourceDisabled,
  keyBelongsToSubscription,
  resolveSource,
  subKeyPrefix,
  useAppStore,
} from '@/lib/store';
import {
  AUTO_REFRESH_MAX_FAIL_STREAK,
  importLocalSourceListFile,
  isLocalSourceListId,
  LOCAL_SOURCE_LIST_PREFIX,
  syncSourceSubscription,
} from '@/lib/subscription-sync';
import { describeParseStats } from '@/lib/tvbox-parser';
import type { SourceConfig } from '@/lib/types';
import {
  cn,
  formatRelativeTime,
  hostnameOf,
  validateSourceUrl,
} from '@/lib/utils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../confirm-dialog';
import type { DropdownOption } from '../dropdown';
import { Select } from 'antd';
import { Icon } from '../icon';
import { SectionTitle, Switch } from '../settings-shared';
import { Spinner } from '../states';
import { useToast } from '../toast';

const REFRESH_OPTIONS: DropdownOption[] = [
  { value: 'off', label: '手动', hint: '只在点 ⟳ 时同步' },
  { value: '1', label: '每天', hint: '打开站点时检查' },
  { value: '3', label: '每 3 天' },
  { value: '7', label: '每 7 天' },
  { value: '14', label: '每 14 天' },
  { value: '30', label: '每 30 天' },
];

/**
 * 数据源订阅 / 分享：
 * - 订阅：填入远程订阅地址（LibreTV-SourceList JSON、TVBOX 配置 JSON 或接口目录 JSON，
 *   由服务端自动识别），一次拉取点播源与直播源，可随时重新同步；
 * - 批量：文本框支持多行 / 逗号 / 分号粘贴多条地址，逐个同步后汇总结果；
 * - 自动刷新：每个订阅可单独设周期（默认手动），到期才在打开站点时静默同步；
 * - 分享：把当前点播源 + 直播源导出为同格式 JSON 文件，托管到任意位置即可被他人订阅。
 */
export function SourceSubscriptions() {
  const store = useAppStore();
  const { toast } = useToast();
  const [subUrl, setSubUrl] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [githubRawUrl, setGithubRawUrl] = useState('');
  useEffect(() => {
    setGithubToken(localStorage.getItem('libretv-github-source-token') || '');
    setGithubRawUrl(localStorage.getItem('libretv-github-source-url') || '');
  }, []);
  // 每个订阅独立的同步状态，允许多个订阅并行同步（此前单值状态会串台）
  const [syncing, setSyncing] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [importingFile, setImportingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 批量导入进度：仅多条订阅时展示 */
  const [batchProgress, setBatchProgress] = useState<{
    total: number;
    done: number;
    ok: number;
    fail: number;
    current?: string;
  } | null>(null);
  const batchCancelRef = useRef(false);

  const importFromFile = async (file: File) => {
    setImportingFile(true);
    try {
      const { vodCount, liveCount, stats, name } =
        await importLocalSourceListFile(file);
      const detail = describeParseStats(stats, { includeSamples: false });
      const formatLabel =
        stats?.format === 'tvbox'
          ? '（TVBOX 配置）'
          : stats?.format === 'source-catalog'
            ? '（接口源列表）'
            : '';
      toast(
        `已从「${name || file.name}」导入 ${vodCount} 个点播源、${liveCount} 个直播源${formatLabel}${detail ? `；${detail}` : ''}`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      setImportingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const sync = async (url: string, opts?: { silent?: boolean }) => {
    if (isLocalSourceListId(url)) {
      if (!opts?.silent)
        toast('本地导入的订阅无法在线同步，请重新选择 JSON 文件导入', 'info');
      return { ok: false as const, message: '本地订阅请重新导入文件' };
    }
    setSyncing((prev) => new Set(prev).add(url));
    try {
      const existing = useAppStore.getState().subscriptions.some(s => s.url === url && s.lastSync);
      const { vodCount, liveCount, stats, cancelled } = await syncSourceSubscription(url,
        existing && !opts?.silent ? summary => window.confirm('应用订阅更新？\n\n' + summary) : undefined);
      if (cancelled) return {ok:false as const, message:'已取消更新'};
      // 如实说明跳过/截断情况，避免用户疑惑「配置里站点很多，为何只导入了个位数」
      const detail = describeParseStats(stats, { includeSamples: false });
      const formatLabel =
        stats?.format === 'tvbox'
          ? '（TVBOX 配置）'
          : stats?.format === 'source-catalog'
            ? '（接口源列表）'
            : '';
      if (!opts?.silent) {
        toast(
          `已同步 ${vodCount} 个点播源、${liveCount} 个直播源${formatLabel}${detail ? `；${detail}` : ''}`,
          'success'
        );
      }
      return { ok: true as const, vodCount, liveCount };
    } catch (err) {
      if (!opts?.silent) {
        toast(err instanceof Error ? err.message : '订阅同步失败', 'error');
      }
      return {
        ok: false as const,
        message: err instanceof Error ? err.message : '订阅同步失败',
      };
    } finally {
      setSyncing((prev) => {
        const next = new Set(prev);
        next.delete(url);
        return next;
      });
    }
  };

  /** 单条或批量：按换行/逗号/分号解析，逐个同步后汇总提示 */
  const addAndSync = async () => {
    const { urls, invalid } = parseSubscriptionUrls(subUrl);
    if (urls.length === 0) {
      toast(
        invalid.length > 0
          ? '没有合法订阅地址（需以 http:// 或 https:// 开头）'
          : '请填写订阅地址',
        'warning'
      );
      return;
    }
    if (invalid.length > 0) {
      toast(
        `已忽略 ${invalid.length} 条非法地址，继续订阅其余 ${urls.length} 条`,
        'warning'
      );
    }

    if (urls.length === 1) {
      const result = await sync(urls[0]);
      if (result.ok) setSubUrl('');
      return;
    }

    batchCancelRef.current = false;
    setBatchProgress({ total: urls.length, done: 0, ok: 0, fail: 0 });

    let okCount = 0;
    let failCount = 0;
    let vodTotal = 0;
    let liveTotal = 0;
    let cancelled = false;
    for (const url of urls) {
      if (batchCancelRef.current) {
        cancelled = true;
        break;
      }
      setBatchProgress((prev) => (prev ? { ...prev, current: url } : prev));
      const result = await sync(url, { silent: true });
      if (result.ok) {
        okCount += 1;
        vodTotal += result.vodCount;
        liveTotal += result.liveCount;
      } else {
        failCount += 1;
      }
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              done: prev.done + 1,
              ok: okCount,
              fail: failCount,
              current: undefined,
            }
          : prev
      );
    }

    setBatchProgress(null);
    if (okCount > 0) setSubUrl('');
    if (cancelled) {
      toast(
        `已取消批量订阅：成功 ${okCount}、失败 ${failCount}、未处理 ${urls.length - okCount - failCount}`,
        'info'
      );
    } else if (failCount === 0) {
      toast(
        `已批量订阅 ${okCount} 条（合计 ${vodTotal} 点播 / ${liveTotal} 直播）`,
        'success'
      );
    } else if (okCount === 0) {
      toast(`批量订阅全部失败（${failCount} 条）`, 'error');
    } else {
      toast(
        `批量订阅完成：成功 ${okCount}、失败 ${failCount}（合计 ${vodTotal} 点播 / ${liveTotal} 直播）`,
        'warning'
      );
    }
  };

  const pendingUrls = useMemo(
    () => parseSubscriptionUrls(subUrl).urls,
    [subUrl]
  );

  // 发布状态：进行中 + 上一次的发布结果（链接、粘贴板来源与条数）
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<{
    url: string;
    provider: string;
    sources: number;
    liveSources: number;
  } | null>(null);

  /**
   * 发布当前「已勾选启用」的源：只把真正在参与搜索的源发出去
   * （未勾选的、以及被自动停用的都排除）。注意这与「导出数据源」的全量语义不同。
   */
  const publish = async () => {
    const seen = new Set<string>();
    const sources = store.selectedKeys
      .map((key) => resolveSource(store, key))
      .filter(
        (s): s is SourceConfig =>
          !!s && validateSourceUrl(s.url) && !isSourceDisabled(store, s.key)
      )
      .filter((s) => {
        const key = s.url.replace(/\/+$/, '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(({ name, url }) => ({ name, url }));

    const liveSeen = new Set<string>();
    const liveSources = allLiveSources(store)
      .filter((s) => store.liveSelectedUrls.includes(s.url))
      .filter((s) => {
        if (liveSeen.has(s.url)) return false;
        liveSeen.add(s.url);
        return true;
      })
      .map(({ name, url, epg }) => ({
        name: name || hostnameOf(url),
        url,
        epg,
      }));

    if (sources.length === 0 && liveSources.length === 0) {
      toast('没有已勾选启用的源可发布', 'warning');
      return;
    }

    if (!githubRawUrl.trim()) {
      toast('请先填写 GitHub Raw 订阅地址', 'info');
      return;
    }
    if (!githubToken.trim()) {
      setSubUrl(githubRawUrl);
      toast('未填写 GitHub Token，已填入只读订阅地址', 'info');
      return;
    }
    setPublishing(true);
    try {
      const payload = { name: 'LibreTV-SourceList', version: 2, exportedAt: Date.now(), sources, liveSources };
      const match = githubRawUrl.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
      if (!match) throw new Error('订阅地址必须是 GitHub Raw URL');
      const [, owner, repo, branch, filePath] = match;
      const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
      const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${githubToken.trim()}`, 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' };
      const current = await fetch(apiUrl, { headers });
      let sha: string | undefined;
      if (current.ok) sha = (await current.json()).sha;
      else if (current.status !== 404) throw new Error(`GitHub 读取失败（HTTP ${current.status}）`);
      const response = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify({ message: `sync: subscriptions ${new Date().toISOString()}`, content: btoa(unescape(encodeURIComponent(JSON.stringify(payload, null, 2)))), ...(sha ? { sha } : {}), branch }) });
      if (!response.ok) throw new Error(`GitHub 写入失败（HTTP ${response.status}）`);
      setPublished({ url: githubRawUrl, provider: 'GitHub', sources: sources.length, liveSources: liveSources.length });
      setSubUrl(githubRawUrl);
      toast(`已同步 ${sources.length} 个点播源、${liveSources.length} 个直播源到 GitHub`, 'success');
    } catch (err) {
      toast(`GitHub 同步失败：${err instanceof Error ? err.message : '未知错误'}`, 'error');
    } finally {
      setPublishing(false);
    }
  };

  const copyPublished = () => {
    if (!published) return;
    copyToClipboard(published.url).then((ok) =>
      ok
        ? toast('订阅链接已复制', 'success')
        : toast('复制失败，请手动选中复制', 'warning')
    );
  };

  const exportSources = () => {
    const all = [...store.envSources, ...store.customAPIs];
    const seen = new Set<string>();
    const sources = all
      .filter((s) => {
        const u = s.url.replace(/\/+$/, '');
        if (seen.has(u)) return false;
        seen.add(u);
        return true;
      })
      .map(({ name, url, detail, isAdult }) => ({
        name,
        url,
        detail,
        isAdult,
      }));

    // 直播源：预置 + 手动 + 订阅导入，按 URL 去重
    const liveSeen = new Set<string>();
    const liveSources = [...store.liveEnvSources, ...store.liveSubscriptions]
      .filter((s) => {
        if (liveSeen.has(s.url)) return false;
        liveSeen.add(s.url);
        return true;
      })
      .map(({ name, url, epg }) => ({
        name: name || hostnameOf(url),
        url,
        epg,
      }));

    const payload = {
      name: 'LibreTV-SourceList',
      version: 2,
      exportedAt: Date.now(),
      sources,
      liveSources,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LibreTV-SourceList_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast(
      `已导出 ${sources.length} 个点播源、${liveSources.length} 个直播源，托管后即可被他人订阅`,
      'success'
    );
  };

  const deleteImpact = (url: string) => {
    const prefix = subKeyPrefix(url);
    return {
      vod: store.customAPIs.filter((a) =>
        keyBelongsToSubscription(a.key, prefix)
      ).length,
      live: store.liveSubscriptions.filter((s) =>
        s.fromSubscriptions.includes(url)
      ).length,
    };
  };

  return (
    <section className="h-full min-h-0 flex flex-col overflow-hidden">
      <div className="shrink-0 space-y-3">
        <SectionTitle
          title="数据源订阅 / 分享"
          extra={
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="选择源列表 JSON 文件"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importFromFile(file);
                }}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={importingFile || syncing.size > 0}
                title="导入 LibreTV 源列表 / TVBOX 配置 / 接口目录 JSON 文件"
              >
                {importingFile ? '导入中…' : '导入 JSON'}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={exportSources}
                disabled={
                  store.customAPIs.length +
                    store.envSources.length +
                    store.liveSubscriptions.length +
                    store.liveEnvSources.length ===
                  0
                }
              >
                导出数据源
              </button>
            </div>
          }
        />

        {published && (
          <div className="rounded-lg border border-line bg-chip/60 p-2.5">
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={published.url}
                className="input flex-1 min-w-0 !py-1.5 text-xs"
                aria-label="已发布的订阅地址"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                className="btn-ghost btn-sm shrink-0"
                onClick={copyPublished}
              >
                复制
              </button>
              <button
                className="btn-ghost btn-sm shrink-0"
                onClick={() => {
                  setSubUrl(published.url);
                  void sync(published.url);
                }}
              >
                直接订阅
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-faint leading-relaxed">
              已发布到 {published.provider}（{published.sources} 个点播源、
              {published.liveSources} 个直播源）。
              链接内容公开可读，粘贴板也可能随时清理——长期使用建议自行托管。
            </p>
          </div>
        )}

        <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3 sm:p-3.5 space-y-2">
          <div className="flex gap-2 items-start">
            <textarea
              className="input flex-1 min-w-0 min-h-[4.5rem] resize-y"
              rows={3}
              placeholder={
                '订阅地址，支持批量：每行一条，或用逗号 / 分号分隔\n（LibreTV 源列表或 TVBOX 配置的 JSON URL）'
              }
              value={subUrl}
              onChange={(e) => setSubUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void addAndSync();
                }
              }}
              aria-label="订阅地址，支持批量粘贴"
            />
            <button
              className="btn-primary btn-sm shrink-0"
              disabled={!subUrl.trim() || syncing.size > 0}
              onClick={() => void addAndSync()}
              title="Ctrl / ⌘ + Enter 也可提交"
            >
              {batchProgress
                ? `导入中 ${batchProgress.done}/${batchProgress.total}`
                : syncing.size > 0
                  ? '同步中…'
                  : pendingUrls.length > 1
                    ? `批量订阅 (${pendingUrls.length})`
                    : '订阅'}
            </button>
          </div>
          <p className="text-[11px] text-faint leading-relaxed">
            可一次粘贴多条地址；Ctrl / ⌘ + Enter
            提交。重复地址会自动去重。也可点「导入
            JSON」选择本地源列表文件（需含 sources /
            liveSources，不是采集站接口返回的 list）。
          </p>
          {batchProgress && (
            <div className="space-y-1.5 pt-1 border-t border-white/[0.05]">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <div
                  className="flex-1 h-1.5 bg-chip rounded-full overflow-hidden"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={batchProgress.total}
                  aria-valuenow={batchProgress.done}
                >
                  <div
                    className="h-full bg-accent transition-[width] duration-200"
                    style={{
                      width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
                <span className="tabular-nums shrink-0">
                  {batchProgress.done}/{batchProgress.total}
                  {batchProgress.ok > 0 || batchProgress.fail > 0
                    ? ` · 成功 ${batchProgress.ok}${batchProgress.fail > 0 ? ` · 失败 ${batchProgress.fail}` : ''}`
                    : ''}
                </span>
                <button
                  type="button"
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => {
                    batchCancelRef.current = true;
                  }}
                >
                  取消
                </button>
              </div>
              {batchProgress.current && (
                <p
                  className="text-[11px] text-faint truncate"
                  title={batchProgress.current}
                >
                  正在导入：{batchProgress.current}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain scrollbar-thin mt-4">
        {store.subscriptions.length === 0 ? (
          <p className="text-xs text-faint">
            一份订阅可同时下发点播源与直播源，支持 LibreTV 源列表与 TVBOX
            配置（仅导入可直接使用的接口，Spider 类站点自动跳过）； 可用「导入
            JSON」读本地文件，或「导出数据源」后托管到任意 URL 再订阅。
          </p>
        ) : (
          <ul className="space-y-2 pb-1">
            {store.subscriptions.map((sub) => {
              const vodCount = store.customAPIs.filter((a) =>
                keyBelongsToSubscription(a.key, subKeyPrefix(sub.url))
              ).length;
              const liveCount = store.liveSubscriptions.filter((s) =>
                s.fromSubscriptions.includes(sub.url)
              ).length;
              const isSyncing = syncing.has(sub.url);
              const isLocal = isLocalSourceListId(sub.url);
              // 自动刷新状态：暂停（连续失败触顶）> 距下次刷新 > 未设周期不提示
              const paused = Boolean(
                sub.refreshDays &&
                (sub.failStreak ?? 0) >= AUTO_REFRESH_MAX_FAIL_STREAK
              );
              const nextAt =
                sub.refreshDays && sub.lastSync
                  ? sub.lastSync + sub.refreshDays * 86_400_000
                  : undefined;
              const remainingMs = nextAt ? nextAt - Date.now() : 0;
              const localFileLabel = isLocal
                ? sub.url.slice(LOCAL_SOURCE_LIST_PREFIX.length)
                : '';
              return (
                <li
                  key={sub.url}
                  className={cn(
                    'bg-card rounded-lg p-3 transition-colors hover:bg-hover/50',
                    // 与源列表的「未勾选」用同一套停用观感：淡显 + 徽章说明
                    sub.enabled === false && 'opacity-70'
                  )}
                >
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-content truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {sub.name ||
                            (isLocal ? localFileLabel : hostnameOf(sub.url))}
                        </span>
                        {isLocal && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-faint shrink-0">
                            本地文件
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-faint truncate">
                        {isLocal ? localFileLabel || sub.url : sub.url}
                        {sub.lastSync &&
                          ` · 同步于 ${formatRelativeTime(sub.lastSync)}`}
                      </div>
                      <div className="mt-1 flex items-center gap-1 flex-wrap">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent/10 text-accent">
                          点播 {vodCount}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent/10 text-accent">
                          直播 {liveCount}
                        </span>
                        {sub.enabled === false && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-warning/15 text-warning">
                            已停用
                          </span>
                        )}
                        {sub.lastStatus === 'error' ? (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded bg-danger/15 text-danger"
                            title={sub.lastError}
                          >
                            上次同步失败
                          </span>
                        ) : sub.lastStatus === 'ok' && sub.lastCounts ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-success/15 text-success">
                            上次导入 {sub.lastCounts.vod} 点播 /{' '}
                            {sub.lastCounts.live} 直播
                          </span>
                        ) : null}
                      </div>
                      {sub.lastStatus === 'error' && sub.lastError && (
                        <p className="text-[11px] text-danger mt-1 break-all">
                          {sub.lastError}
                        </p>
                      )}
                      {/* 本地文件不可远程刷新；在线订阅可设自动刷新周期 */}
                      {isLocal ? (
                        <p className="mt-1.5 text-[11px] text-faint">
                          更新请重新「导入 JSON」（同名文件会覆盖本组）
                        </p>
                      ) : (
                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap text-[11px] text-faint">
                          <Icon name="clock" className="w-3 h-3 shrink-0" />
                          <span>自动刷新</span>
                          <Select
                            value={
                              sub.refreshDays ? String(sub.refreshDays) : 'off'
                            }
                            onChange={(v) =>
                              store.setSubscriptionRefreshDays(
                                sub.url,
                                v === 'off' ? undefined : Number(v)
                              )
                            }
                            options={REFRESH_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                            aria-label="自动刷新周期"
                            showSearch
                            optionFilterProp="label"
                            popupMatchSelectWidth={false}
                            size="small"
                            className="min-w-20"
                          />
                          {paused ? (
                            <span className="text-warning">
                              已暂停：连续失败 {sub.failStreak}{' '}
                              次，手动同步成功即恢复
                            </span>
                          ) : remainingMs > 0 ? (
                            <span>
                              约{' '}
                              {Math.max(1, Math.ceil(remainingMs / 86_400_000))}{' '}
                              天后刷新
                            </span>
                          ) : sub.refreshDays ? (
                            <span>下次打开站点时刷新</span>
                          ) : null}
                        </div>
                      )}
                    </div>
                    <Switch
                      checked={sub.enabled !== false}
                      onChange={(v) => store.setSubscriptionEnabled(sub.url, v)}
                      label={
                        sub.enabled === false ? '启用该订阅' : '停用该订阅'
                      }
                      title={
                        sub.enabled === false
                          ? '当前已停用（其源不参与搜索），点击启用'
                          : '停用后该订阅下的源暂不参与搜索；已导入的数据与各源勾选状态都保留'
                      }
                    />
                    {!isLocal && (
                      <button
                        className="rounded-md p-2 shrink-0 text-muted transition-colors hover:bg-hover hover:text-accent disabled:opacity-40"
                        disabled={isSyncing}
                        onClick={() => sync(sub.url)}
                        aria-label="重新同步"
                        title="重新同步（以远端列表为准，整体替换该订阅名下的点播源与直播源）"
                      >
                        {isSyncing ? (
                          <Spinner size="sm" />
                        ) : (
                          <Icon name="refresh" className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    <button
                      className="rounded-md p-2 shrink-0 text-muted transition-colors hover:bg-hover hover:text-danger"
                      onClick={() => setPendingDelete(sub.url)}
                      aria-label="删除订阅"
                      title="删除订阅及其导入的点播源与直播源（保留收藏的频道）"
                    >
                      <Icon name="trash" className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 重操作：删除订阅会级联移除其导入的源，先确认并说明影响面 */}
      <ConfirmDialog
        open={pendingDelete !== null}
        danger
        title="删除该订阅？"
        message={
          pendingDelete
            ? (() => {
                const impact = deleteImpact(pendingDelete);
                const parts: string[] = [];
                if (impact.vod > 0) parts.push(`${impact.vod} 个点播源`);
                if (impact.live > 0) parts.push(`${impact.live} 个直播源`);
                return parts.length > 0
                  ? `将同时删除该订阅导入的 ${parts.join(' 与 ')}；你收藏的频道会保留。`
                  : '该订阅当前未导入任何源，删除后不影响其他数据。';
              })()
            : undefined
        }
        confirmLabel="删除订阅"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const url = pendingDelete;
          if (url) useAppStore.getState().removeSubscription(url);
          setPendingDelete(null);
          toast('订阅已删除', 'success');
        }}
      />
    </section>
  );
}
