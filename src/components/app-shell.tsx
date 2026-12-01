'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppSidebar } from './app-sidebar';
import { TVNavigation } from './tv-navigation';
import { MobileNavigation } from './mobile-navigation';
import { useAppStore } from '@/lib/store';
import Link from 'next/link';
import { cn } from '@/lib/utils';

const COLLAPSE_KEY = 'libretv-sidebar-collapsed';

/**
 * 全站壳：左侧可折叠侧栏 + 主区环境光晕。
 * 设置 / 历史 / 下载均为独立路由，不再在此挂抽屉。
 */
export function AppShell({
  children,
  className,
  /** 主区不整页滚动，由子页面自己分配内部滚动（设置页等） */
  fill = false,
}: {
  children: ReactNode;
  className?: string;
  fill?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const tv = useAppStore((state) => state.displayMode === 'tv');

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
    } catch {
      /* ignore */
    }
  }, []);

  // 壳层自己滚主栏：锁住 html/body，避免双滚动条；离开壳（如 /watch）时还原
  useEffect(() => {
    document.documentElement.classList.add('app-shell-lock');
    return () => document.documentElement.classList.remove('app-shell-lock');
  }, []);


  const toggleCollapse = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  return (
    <div className={cn('h-dvh flex overflow-hidden', tv && 'tv-app-shell flex-col', className)}>
      {tv ? <TVNavigation /> : <div className="hidden lg:contents"><AppSidebar
        collapsed={collapsed}
        mobileOpen={false}
        onToggleCollapse={toggleCollapse}
        onCloseMobile={() => {}}
      /></div>}

      <div
        className={cn(
          'app-shell-main flex-1 min-w-0 min-h-0 main-ambient-bg flex flex-col overflow-x-hidden',
          fill ? 'overflow-hidden' : 'overflow-y-auto'
        )}
        data-app-scroll
      >
        {!tv && <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 h-14 bg-page/80 backdrop-blur-md border-b border-line/60 shrink-0">
          <span className="text-sm font-bold brand-gradient">LibreTV</span><Link href="/remote" className="text-xs text-accent">手机遥控</Link>
        </div>}


        {children}
      </div>
      {!tv && <MobileNavigation />}
    </div>
  );
}
