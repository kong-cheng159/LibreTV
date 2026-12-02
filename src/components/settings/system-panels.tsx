'use client';
import Link from 'next/link';
import { DisplaySettings } from '../display-settings';
import { DesktopUpdaterPanel } from '../desktop-updater';
import { useTheme } from '../theme';
import { ConfigIoPanel } from './config-io-panel';
import {
  HomePanel,
  ImagePanel,
  NetworkProxyPanel,
  PlaybackPanel,
  PrivacyPanel,
  VideoCachePanel,
} from './preference-panels';
import type { SettingSection } from '@/lib/navigation';
import { GithubSyncPanel } from './github-sync-panel';
export function SystemPanel({ section }: { section: SettingSection }) {
  if (section === 'github-sync') return <GithubSyncPanel />;
  if (section === 'playback') return <PlaybackPanel />;
  if (section === 'display')
    return (
      <div className="space-y-5">
        <DisplaySettings />
        <ThemeSettings />
      </div>
    );
  if (section === 'network')
    return (
      <div className="space-y-8">
        <NetworkProxyPanel />
        <div className="border-t border-line pt-6">
          <ImagePanel />
        </div>
      </div>
    );
  if (section === 'home') return <HomePanel />;
  if (section === 'privacy')
    return (
      <div className="space-y-8">
        <PrivacyPanel />
        <div className="border-t border-line pt-6">
          <ConfigIoPanel />
        </div>
      </div>
    );
  if (section === 'storage')
    return (
      <div className="space-y-5">
        <h2 className="font-medium text-content">存储与缓存</h2>
        <p className="text-sm text-muted">
          播放缓存用于重复观看；下载文件和默认保存目录在下载中心管理。
        </p>
        <VideoCachePanel />
        <Link href="/downloads" className="btn-ghost">
          打开下载中心
        </Link>
      </div>
    );
  return (
    <div className="space-y-5">
      <DesktopUpdaterPanel />
      <h2 className="font-medium">更新与关于</h2>
      <p className="text-sm text-muted">
        桌面客户端可在此检查更新。网页版本由部署者更新服务。
      </p>
      <Link href="/about" className="btn-ghost">
        关于 LibreTV
      </Link>
    </div>
  );
}
function ThemeSettings() {
  const { theme, setTheme } = useTheme();
  return (
    <section className="card p-4">
      <label className="flex items-center justify-between gap-3 text-sm">
        外观主题
        <select
          className="input"
          value={theme}
          onChange={(event) =>
            setTheme(event.target.value as 'light' | 'dark' | 'system')
          }
        >
          <option value="system">跟随系统</option>
          <option value="dark">深色</option>
          <option value="light">浅色</option>
        </select>
      </label>
    </section>
  );
}
