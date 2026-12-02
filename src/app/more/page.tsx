'use client';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { personalLinks } from '@/lib/navigation';
export default function MorePage() {
  return (
    <AppShell>
      <main className="shell py-5 space-y-5">
        <h1 className="section-title">更多</h1>
        {[
          { title: '我的', links: personalLinks },
          {
            title: '管理',
            links: [
              { href: '/sources/vod', label: '源管理' },
              { href: '/family', label: '家庭互联' },
              { href: '/remote', label: '手机遥控' },
              { href: '/settings/playback', label: '系统设置' },
            ],
          },
          {
            title: '设备与帮助',
            links: [
              { href: '/tv', label: '电视模式' },
              { href: '/about', label: '关于 LibreTV' },
            ],
          },
        ].map((group) => (
          <section key={group.title} className="space-y-3">
            <h2 className="text-sm font-medium text-muted">{group.title}</h2>
            <nav aria-label={group.title} className="grid grid-cols-2 gap-3">
              {group.links.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  className="card p-5 min-h-20 flex items-center text-content font-medium"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </section>
        ))}
      </main>
    </AppShell>
  );
}
