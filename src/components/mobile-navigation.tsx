'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from './icon';
const links: Array<{ href: string; title: string; icon: IconName }> = [
  { href: '/', title: '首页', icon: 'home' },
  { href: '/browse', title: '分类', icon: 'filter' },
  { href: '/live', title: '直播', icon: 'tv' },
  { href: '/libraries', title: '媒体库', icon: 'link' },
  { href: '/more', title: '更多', icon: 'menu' },
];
export function MobileNavigation() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="手机底部导航"
      className="mobile-bottom-navigation lg:hidden"
    >
      {links.map(({ href, title, icon }) => {
        const active =
          href === '/'
            ? pathname === '/'
            : pathname === href ||
              pathname.startsWith(href + '/') ||
              (href === '/libraries' && pathname === '/local') ||
              (href === '/more' &&
                [
                  '/my',
                  '/history',
                  '/downloads',
                  '/sources',
                  '/settings',
                  '/family',
                  '/about',
                ].some(
                  (root) => pathname === root || pathname.startsWith(root + '/')
                ));
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={active ? 'page' : undefined}
          >
            <Icon name={icon} className="w-5 h-5" />
            <span>{title}</span>
          </Link>
        );
      })}
    </nav>
  );
}
