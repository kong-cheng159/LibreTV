'use client';
import { AppShell } from '@/components/app-shell';
import { WatchlistSection } from '@/components/watchlist-section';
import { useAppStore } from '@/lib/store';
export default function MyPage() {
  const count = useAppStore((state) => state.watchlist.length);
  return (
    <AppShell>
      <main className="shell py-5 space-y-5">
        <header>
          <h1 className="section-title">我的</h1>
          <p className="mt-2 text-sm text-muted">
            继续追剧，查看观看记录和离线下载。
          </p>
        </header>
        <WatchlistSection />
        {count === 0 && (
          <p className="py-12 text-center text-muted">
            还没有追剧。在影片详情中加入追剧后，会显示在这里。
          </p>
        )}
      </main>
    </AppShell>
  );
}
