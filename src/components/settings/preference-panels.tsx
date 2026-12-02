'use client';

import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import {
  clearVideoCache,
  getCacheSummary,
  loadCacheSettings,
  saveCacheSettings,
  type CacheSummary,
} from '@/lib/video-cache';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../confirm-dialog';
import { ExternalPlayerSettings } from '../external-player-settings';
import { SectionTitle, SelectRow, ToggleRow } from '../settings-shared';
import { useToast } from '../toast';

export function PlaybackPanel() {
  const store = useAppStore();
  const { toast } = useToast();
  const [clearMarksOpen, setClearMarksOpen] = useState(false);
  const markCount = Object.keys(store.skipMarks).length;
  return (
    <section className="space-y-4">
      <SectionTitle title="播放设置" />
      <div className="mb-3">
        <ExternalPlayerSettings />
      </div>
      <div className="space-y-3">
        <ToggleRow
          label="广告切片过滤"
          description="剔除播放列表中的广告分片段落（按分片 URL 特征、片头插入与长片间超短中插识别，不动 DISCONTINUITY 时间轴）"
          checked={store.adFilter}
          onChange={(v) => store.updateSettings({ adFilter: v })}
        />
        <ToggleRow
          label="自动连播"
          description="单集播放结束后自动播放下一集"
          checked={store.autoplayNext}
          onChange={(v) => store.updateSettings({ autoplayNext: v })}
        />
        <ToggleRow
          label="自动跳过片段"
          description="命中片头/中段标记时跳到片段末尾，命中片尾标记时结束本集（是否连播下一集由「自动连播」决定）；关闭后三类都只显示跳过按钮（标记在播放页「跳过标记」中设置）"
          checked={store.autoSkipSegments}
          onChange={(v) => store.updateSettings({ autoSkipSegments: v })}
        />
        <ToggleRow
          label="音量增强"
          description="音量拉到 100% 仍偏小时用：经 Web Audio 增益链把输出再放大约 1.8 倍并软限幅防破音。增益与音量滑块相乘，会让所有档位的响度整体抬高，故默认关闭。跨域直连且未开启 CORS 的直播流受浏览器限制不生效（走代理或 hls.js 的源正常）"
          checked={store.volumeBoost}
          onChange={(v) => store.updateSettings({ volumeBoost: v })}
        />
        <ToggleRow
          label="底部细进度条"
          description="控制栏收起后，在画面底边常驻一条 3px 进度线，不开控件也能瞄一眼进度。关闭后鼠标移开即完全隐藏（全屏观影不留任何控件），需要看进度时把鼠标移回画面即可"
          checked={store.miniProgressBar}
          onChange={(v) => store.updateSettings({ miniProgressBar: v })}
        />
      </div>

      {markCount > 0 && (
        <div className="flex items-center justify-between gap-3 pt-3 mt-3 border-t border-line">
          <div className="min-w-0">
            <div className="text-sm text-content">跳过片段标记</div>
            <div className="text-xs text-faint">
              已记录 {markCount} 部；在播放页「跳过标记」中设置，可逐剧关闭
            </div>
          </div>
          <button
            className="btn-ghost btn-sm shrink-0"
            onClick={() => setClearMarksOpen(true)}
          >
            清除全部
          </button>
        </div>
      )}

      <ConfirmDialog
        open={clearMarksOpen}
        danger
        title="清除全部跳过片段？"
        message={`将删除已记录的 ${markCount} 部剧的跳过片段，之后播放不再自动跳过；可重新在播放页标记。`}
        confirmLabel="清除全部"
        onCancel={() => setClearMarksOpen(false)}
        onConfirm={() => {
          store.clearAllSkipMarks();
          setClearMarksOpen(false);
          toast('已清除全部跳过片段标记', 'success');
        }}
      />
    </section>
  );
}

/** 片段缓存：开启/关闭 + 用量展示 + 清理（数据在浏览器本地，独立于配置导出） */
export function VideoCachePanel() {
  const [enabled, setEnabled] = useState(() => loadCacheSettings().enabled);
  const [summary, setSummary] = useState<CacheSummary>({
    segments: 0,
    bytes: 0,
    episodes: 0,
  });
  const [clearing, setClearing] = useState(false);

  const refresh = useCallback(() => {
    void getCacheSummary().then(setSummary);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const formatBytes = (bytes: number): string => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  };

  return (
    <div className="space-y-3 pt-3 mt-3 border-t border-line">
      <ToggleRow
        label="片段本地缓存"
        description="暂停或观看时把后续分片缓存到浏览器本地，二次播放与断网卡顿时直接命中（存储于本机，不计入配置导出）"
        checked={enabled}
        onChange={(v) => {
          const next = saveCacheSettings({ enabled: v });
          setEnabled(next.enabled);
        }}
      />
      <div className="flex items-center justify-between text-xs text-faint">
        <span>
          已缓存 {summary.segments} 个分片 · {formatBytes(summary.bytes)} ·{' '}
          {summary.episodes} 集
        </span>
        <button
          type="button"
          className="px-2 py-1 rounded bg-chip text-content hover:bg-hover transition-colors disabled:opacity-50"
          disabled={clearing || summary.segments === 0}
          onClick={async () => {
            setClearing(true);
            await clearVideoCache();
            refresh();
            setClearing(false);
          }}
        >
          清理缓存
        </button>
      </div>
    </div>
  );
}

export function ImagePanel() {
  const store = useAppStore();
  const mode = store.imageProxyMode;
  const description: Record<'direct' | 'proxy' | 'custom', string> = {
    direct:
      '原站直连；豆瓣封面自动换公共镜像，仍失败回退内置代理。最省服务器流量',
    proxy:
      '封面优先经本站服务器转发并伪装来源，失败自动回退公共镜像/直连。最稳定，消耗服务器流量',
    custom: '使用你填写的模板转发封面图',
  };
  return (
    <section className="space-y-4">
      <SectionTitle title="封面图加载" />
      <div className="space-y-2">
        <SelectRow
          label="加载方式"
          value={mode}
          description={description[mode]}
          onChange={(v) =>
            store.updateSettings({
              imageProxyMode: v as 'direct' | 'proxy' | 'custom',
            })
          }
          options={[
            { value: 'direct', label: '直连优先', hint: '最省服务器流量' },
            { value: 'proxy', label: '内置代理', hint: '最稳定' },
            { value: 'custom', label: '自定义', hint: '自建转发模板' },
          ]}
        />
        {mode === 'custom' && <CustomProxyInput />}
      </div>
    </section>
  );
}

/**
 * 自定义代理模板输入：本地即时回显 + 300ms 防抖写 store。
 * 直接每次按键写 store 会让全站封面 URL 重算并触发一轮图片重载（模板输入时缩略图持续闪烁）。
 */
function CustomProxyInput() {
  const value = useAppStore((s) => s.customImageProxy);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const [draft, setDraft] = useState(value);

  // 外部值变化（如导入配置）时同步回显
  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(
      () => updateSettings({ customImageProxy: draft }),
      300
    );
    return () => clearTimeout(timer);
  }, [draft, value, updateSettings]);

  return (
    <input
      className="input w-full"
      aria-label="自定义代理模板"
      placeholder="代理模板，如 https://p.example.com/?url={url}"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  );
}

export function HomePanel() {
  const store = useAppStore();
  return (
    <section className="space-y-4">
      <SectionTitle title="首页与内容过滤" />
      <div className="space-y-3">
        <ToggleRow
          label="成人内容过滤"
          description="过滤“伦理片”等分类的结果"
          checked={store.yellowFilter}
          onChange={(v) => store.updateSettings({ yellowFilter: v })}
        />
        <ToggleRow
          label="首页推荐"
          description="在首页展示推荐内容"
          checked={store.doubanEnabled}
          onChange={(v) => store.updateSettings({ doubanEnabled: v })}
        />
        <SelectRow
          label="推荐数据源"
          value={store.recommendSource}
          onChange={(v) =>
            store.updateSettings({
              recommendSource: v as 'douban' | 'bangumi' | 'hot-list',
            })
          }
          options={[
            { value: 'douban', label: '豆瓣', hint: '热门电影与剧集' },
            {
              value: 'bangumi',
              label: 'Bangumi',
              hint: '每日新番放送（免 key）',
            },
            {
              value: 'hot-list',
              label: '影视榜单',
              hint: '豆瓣周榜 / 百度热播',
            },
          ]}
        />
      </div>
    </section>
  );
}

/**
 * 出站代理：Node 侧搜索/详情/拉流不走 Windows「系统代理」，
 * 需在此填写 Clash 等本地 HTTP 端口并同步到 sidecar。
 * 关闭路径单独推 enabled:false，不被坏地址挡住。
 */
export function NetworkProxyPanel() {
  const store = useAppStore();
  const { toast } = useToast();
  const [draftUrl, setDraftUrl] = useState(store.outboundProxyUrl);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(
    () => setDraftUrl(store.outboundProxyUrl),
    [store.outboundProxyUrl]
  );

  const disableProxy = async () => {
    if (saving) return;
    setSaving(true);
    const prev = store.outboundProxyEnabled;
    try {
      await api.outboundProxy.put({ enabled: false });
      store.updateSettings({ outboundProxyEnabled: false });
      toast('已关闭出站代理', 'success');
    } catch (e) {
      store.updateSettings({ outboundProxyEnabled: prev });
      toast(e instanceof Error ? e.message : '关闭失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const enableProxy = async (url: string) => {
    if (saving) return;
    const nextUrl = url.trim() || 'http://127.0.0.1:7890';
    setSaving(true);
    const prevEnabled = store.outboundProxyEnabled;
    const prevUrl = store.outboundProxyUrl;
    try {
      await api.outboundProxy.put({ enabled: true, url: nextUrl });
      store.updateSettings({
        outboundProxyEnabled: true,
        outboundProxyUrl: nextUrl,
      });
      setDraftUrl(nextUrl);
      toast('已启用出站代理', 'success');
    } catch (e) {
      store.updateSettings({
        outboundProxyEnabled: prevEnabled,
        outboundProxyUrl: prevUrl,
      });
      toast(e instanceof Error ? e.message : '启用失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveUrl = async (url: string) => {
    if (saving) return;
    const nextUrl = url.trim() || 'http://127.0.0.1:7890';
    if (nextUrl === store.outboundProxyUrl && store.outboundProxyEnabled)
      return;
    if (!store.outboundProxyEnabled) {
      store.updateSettings({ outboundProxyUrl: nextUrl });
      setDraftUrl(nextUrl);
      return;
    }
    setSaving(true);
    const prevUrl = store.outboundProxyUrl;
    try {
      await api.outboundProxy.put({ enabled: true, url: nextUrl });
      store.updateSettings({ outboundProxyUrl: nextUrl });
      setDraftUrl(nextUrl);
      toast('代理地址已更新', 'success');
    } catch (e) {
      store.updateSettings({ outboundProxyUrl: prevUrl });
      setDraftUrl(prevUrl);
      toast(e instanceof Error ? e.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4">
      <SectionTitle
        title="网络代理"
        hint={store.outboundProxyEnabled ? '当前：已启用' : '当前：已关闭'}
      />
      <div className="space-y-3">
        <ToggleRow
          label="启用出站代理"
          description="搜索、详情、封面与拉流等由本机 Node 发出的请求将经下方 HTTP 代理转发。适用于 Clash / V2RayN 等；请填 HTTP 端口（常见 7890），不要用 SOCKS。可随时关闭开关恢复直连。"
          checked={store.outboundProxyEnabled}
          onChange={(v) => {
            if (v) void enableProxy(draftUrl);
            else void disableProxy();
          }}
        />
        <div className="space-y-2">
          <label
            className="block text-sm text-content"
            htmlFor="outbound-proxy-url"
          >
            代理地址
          </label>
          <input
            id="outbound-proxy-url"
            className="input w-full"
            placeholder="http://127.0.0.1:7890"
            value={draftUrl}
            disabled={saving}
            onChange={(e) => setDraftUrl(e.target.value)}
            onBlur={() => {
              void saveUrl(draftUrl);
            }}
          />
          <p className="text-xs text-faint">
            推荐本机回环地址。也可启动时设置环境变量 HTTP_PROXY /
            LIBRETV_HTTP_PROXY（界面关闭后仍以界面为准，直到重启进程才重新读环境变量）。
          </p>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {store.outboundProxyEnabled ? (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={saving}
              onClick={() => {
                void disableProxy();
              }}
            >
              {saving ? '处理中…' : '关闭代理'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={saving}
              onClick={() => {
                void enableProxy(draftUrl);
              }}
            >
              {saving ? '处理中…' : '启用代理'}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={saving || !store.outboundProxyEnabled}
            onClick={() => {
              void saveUrl(draftUrl);
            }}
          >
            保存地址
          </button>
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={testing || saving || !store.outboundProxyEnabled}
            onClick={async () => {
              setTesting(true);
              try {
                await api.outboundProxy.put({
                  enabled: true,
                  url: draftUrl.trim() || 'http://127.0.0.1:7890',
                });
                const r = await api.outboundProxy.test();
                if (r.ok)
                  toast(
                    `代理连通正常${r.status ? `（HTTP ${r.status}）` : ''}`,
                    'success'
                  );
                else
                  toast(
                    r.error ||
                      '代理探测失败，请检查 Clash 是否开启允许局域网/系统代理端口',
                    'error'
                  );
              } catch (e) {
                toast(e instanceof Error ? e.message : '探测失败', 'error');
              } finally {
                setTesting(false);
              }
            }}
          >
            {testing ? '探测中…' : '测试连通'}
          </button>
        </div>
      </div>
    </section>
  );
}

export function PrivacyPanel() {
  const store = useAppStore();
  return (
    <section className="space-y-3">
      <SectionTitle title="隐私" />
      <div>
        <ToggleRow
          label="隐私模式"
          description="开启后不再写入观看历史、播放进度、搜索历史、直播最近观看和追剧行为；已有记录不会被删除，关闭后可继续使用。"
          checked={store.privacyMode}
          onChange={(v) => store.updateSettings({ privacyMode: v })}
        />
      </div>
    </section>
  );
}
