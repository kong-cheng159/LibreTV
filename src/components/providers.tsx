'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ToastProvider } from './toast';
import { AuthProvider } from './auth';
import { WatchlistUpdater } from './watchlist-updater';
import { FamilyAgent } from './family-agent';
import { DesktopHideShortcut } from './desktop-window';
import { SourceMaintenance } from './source-maintenance';
import { QuickSearch } from './home-tools';
import { DisplayController } from './display-controller';
import { TVPlaybackControls } from './tv-playback-controls';
import { ThemeProvider, useTheme } from './theme';
import { GlobalDownloadManager } from './download-manager';
import { DownloadSlotProvider } from './download-slot';
import { useAppStore, hydrateLiveProbeResults } from '@/lib/store';
import { api, STATUS_QUERY_KEY } from '@/lib/client-api';
import { applyEnvPresets } from '@/lib/subscription-sync';
import { syncOutboundProxyToServer } from '@/lib/outbound-proxy-sync';
import { ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 60_000 },
        },
      })
  );

  // store 配置了 skipHydration：等挂载后再读 localStorage，
  // 保证 hydration 阶段客户端与服务端渲染结果一致。
  useEffect(() => {
    // 先等持久化状态恢复，再拉服务端下发数据：
    // 避免 setEnvSources/setLiveEnvSources 的勾选合并发生在 rehydrate 之前被覆盖
    Promise.resolve(useAppStore.persist.rehydrate())
      .then(() => {
        // 测活缓存从 IndexedDB 恢复（并顺带搬迁旧 localStorage 快照里的存量），
        // 与下方 /api/status 拉取互不依赖，失败静默
        void hydrateLiveProbeResults();
        // 拉取部署者通过 DEFAULT_SOURCES / DEFAULT_LIVE_SOURCES 预置的源（失败时静默忽略）
        // 与 AuthProvider 共用同一 query key，/api/status 全站只发一次
        return queryClient.fetchQuery({ queryKey: STATUS_QUERY_KEY, queryFn: () => api.status() });
      })
      .then((d) => {
        // 已登录时把本地出站代理偏好推到 Node（重启 sidecar 后内存配置会丢）
        if (d?.verified) void syncOutboundProxyToServer().catch(() => {});
        // 预置数据（DEFAULT_SOURCES / DEFAULT_LIVE_SOURCES / DEFAULT_SUBSCRIPTIONS）
        // 预置订阅要经鉴权接口拉取，首屏这次可能发生在登录之前而 401 静默失败；
        // 登录成功后由 AuthProvider 再调一次 applyEnvPresets 补齐（函数幂等）
        if (d) return applyEnvPresets(d);
      })
      .catch(() => {});
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AntThemeBridge>
        <ToastProvider>
          {/* 全站常驻：下载事件监听（enqueueDownload）依赖它存在——
              挂在 Header 里会让 /watch 等不渲染 Header 的页面派发的事件凭空丢失 */}
          <DownloadSlotProvider>
            <GlobalDownloadManager />
            <AuthProvider><QuickSearch /><SourceMaintenance /><DesktopHideShortcut /><DisplayController /><TVPlaybackControls /><FamilyAgent /><WatchlistUpdater />{children}</AuthProvider>
          </DownloadSlotProvider>
        </ToastProvider>
        </AntThemeBridge>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function AntThemeBridge({ children }: { children: ReactNode }) {
  const { resolved } = useTheme();
  const dark = resolved === 'dark';
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: dark ? '#06b6d4' : '#2563eb',
          colorInfo: dark ? '#3b82f6' : '#2563eb',
          colorSuccess: dark ? '#22c55e' : '#16a34a',
          colorWarning: dark ? '#f59e0b' : '#d97706',
          colorError: dark ? '#ef4444' : '#dc2626',
          colorBgBase: dark ? '#090b10' : '#f6f7f9',
          colorBgContainer: dark ? '#10141f' : '#ffffff',
          colorBgElevated: dark ? '#131722' : '#ffffff',
          colorBorder: dark ? '#2a3244' : '#e0e3e8',
          colorText: dark ? '#f8fafc' : '#1a1a1a',
          colorTextSecondary: dark ? '#94a3b8' : '#5f6368',
          borderRadius: 10,
          controlHeight: 40,
          fontFamily: "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
        },
        components: {
          Button: { controlHeight: 40, paddingInline: 16 },
          Input: { activeBorderColor: dark ? '#22d3ee' : '#2563eb', hoverBorderColor: dark ? '#22d3ee' : '#2563eb' },
          Select: { optionSelectedBg: dark ? 'rgba(6,182,212,.16)' : 'rgba(37,99,235,.1)', optionActiveBg: dark ? '#1e2434' : '#e9ecf0' },
          Tabs: { itemSelectedColor: dark ? '#22d3ee' : '#2563eb', itemHoverColor: dark ? '#67e8f9' : '#1d4ed8' },
        },
      }}
    >
      {children}
    </ConfigProvider>
  );
}
