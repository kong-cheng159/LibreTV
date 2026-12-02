'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import { TVPersonalMenu } from './tv-personal-menu';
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
          ['/my', '我的'],
          ['/settings/playback', '设置'],
        ].map(([href, label]) =>
          href === '/my' ? (
            <TVPersonalMenu
              key={href}
              active={['/my', '/history', '/downloads'].includes(pathname)}
            />
          ) : (
            <Link
              key={href}
              href={href}
              prefetch={false}
              aria-current={
                pathname === href ||
                pathname.startsWith(href + '/') ||
                (href === '/my' &&
                  ['/history', '/downloads'].includes(pathname)) ||
                (href === '/libraries' && pathname === '/local')
                  ? 'page'
                  : undefined
              }
            >
              {label}
            </Link>
          )
        )}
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
