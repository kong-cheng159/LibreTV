'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
export function TVNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <header className="tv-navigation">
      <Link href="/tv" className="tv-brand" prefetch={false}>
        LibreTV
      </Link>
      <nav aria-label="电视导航">
        {[
          ['/tv', '电视'],
          ['/browse', '分类'],
          ['/live', '直播'],
          ['/libraries', '媒体库'],
          ['/history', '历史'],
          ['/settings', '设置'],
        ].map(([href, label]) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={pathname === href ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <button
        type="button"
        onClick={() => {
          useAppStore.getState().updateSettings({ displayMode: 'auto' });
          router.push('/');
        }}
      >
        退出电视模式
      </button>
    </header>
  );
}
