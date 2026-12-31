'use client';
import { DesktopWindowSettings } from '../desktop-window';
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
import { InputNumber, Select } from 'antd';
import { useEffect, useState } from 'react';

const DOWNLOAD_CONCURRENCY_KEY = 'libretv-download-concurrency';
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
        <DownloadConcurrencySetting />
        <Link href="/downloads" className="btn-ghost">
          打开下载中心
        </Link>
      </div>
    );
  return (
    <div className="space-y-5">
      <DesktopWindowSettings />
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

function DownloadConcurrencySetting() {
  const [value, setValue] = useState(3);
  useEffect(() => {
    const saved = Number(localStorage.getItem(DOWNLOAD_CONCURRENCY_KEY));
    if (Number.isFinite(saved) && saved >= 1 && saved <= 10) setValue(Math.floor(saved));
  }, []);
  return <section className="card p-4 flex items-center justify-between gap-4"><div><h3 className="text-sm text-content">最大同时下载数</h3><p className="mt-1 text-xs text-faint">控制后台并行下载任务数量，其他任务会排队等待。</p></div><InputNumber min={1} max={10} value={value} onChange={(next) => { const normalized = Math.max(1, Math.min(10, Number(next) || 1)); setValue(normalized); localStorage.setItem(DOWNLOAD_CONCURRENCY_KEY, String(normalized)); }} /></section>;
}
function ThemeSettings() {
  const { theme, setTheme } = useTheme();
  return (
    <section className="card p-4">
      <label className="flex items-center justify-between gap-3 text-sm">
        外观主题
        <Select
          value={theme}
          className="min-w-32"
          options={[
            { value: 'system', label: '跟随系统' },
            { value: 'dark', label: '深色' },
            { value: 'light', label: '浅色' },
          ]}
          onChange={(value) => setTheme(value as 'light' | 'dark' | 'system')}
        />
      </label>
    </section>
  );
}
