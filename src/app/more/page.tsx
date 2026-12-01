'use client';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DisplaySettings } from '@/components/display-settings';
export default function MorePage() {
  return (
    <AppShell>
      <main className="shell py-5 space-y-5">
        <h1 className="section-title">更多</h1>
        <nav aria-label="常用功能" className="grid grid-cols-2 gap-3">
          {[
            ['/history', '观看历史'],
            ['/downloads', '下载中心'],
            ['/local', '本地媒体'],
            ['/family', '家庭互联'],
            ['/remote', '手机遥控'],
            ['/settings', '源与系统设置'],
            ['/tv', '电视模式'],
            ['/about', '关于 LibreTV'],
          ].map(([href, name]) => (
            <Link
              key={href}
              href={href}
              className="card p-5 min-h-20 flex items-center text-content font-medium"
            >
              {name}
            </Link>
          ))}
        </nav>
        <DisplaySettings />
      </main>
    </AppShell>
  );
}
