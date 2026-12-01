'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { AppShell } from '@/components/app-shell';
import { RecommendSection } from '@/components/douban-section';
import { useAppStore } from '@/lib/store';
import { db } from '@/lib/db';
import { buildWatchUrl } from '@/lib/utils';
export default function TVPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const watchlist = useAppStore((state) => state.watchlist);
  const recent = useLiveQuery(
    () => db.history.orderBy('timestamp').reverse().limit(12).toArray(),
    []
  );
  useEffect(() => {
    useAppStore.getState().updateSettings({ displayMode: 'tv' });
  }, []);
  return (
    <AppShell>
      <main className="tv-home">
        <header className="tv-home-header">
          <div>
            <h1>电视</h1>
            <p>方向键选择内容，按确认键播放</p>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (search.trim())
                router.push(`/?s=${encodeURIComponent(search.trim())}`);
            }}
          >
            <input
              data-tv-autofocus
              aria-label="搜索影片"
              className="input"
              value={search}
              placeholder="搜索影片"
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" className="btn-primary">
              搜索
            </button>
          </form>
        </header>
        {recent && recent.length > 0 && (
          <section className="tv-home-section">
            <h2>继续观看</h2>
            <ol className="tv-media-rail">
              {recent.map((entry) => (
                <li key={entry.id}>
                  <Link
                    data-focus-key={`recent:${entry.id}`}
                    href={buildWatchUrl({
                      sourceKey: entry.sourceKey,
                      vodId: entry.vodId,
                      index: entry.episodeIndex,
                      title: entry.title,
                      sourceUrl: entry.sourceUrl,
                    })}
                  >
                    <div className="tv-media-poster">
                      {entry.pic ? (
                        <Image
                          unoptimized
                          src={entry.pic}
                          fill
                          sizes="230px"
                          alt=""
                          className="object-cover"
                        />
                      ) : (
                        <span>继续观看</span>
                      )}
                    </div>
                    <strong>{entry.title}</strong>
                    <span>
                      第 {entry.episodeIndex + 1} 集 ·{' '}
                      {Math.floor(entry.playbackPosition / 60)} 分钟
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}
        {watchlist.length > 0 && (
          <section className="tv-home-section">
            <h2>我的追剧</h2>
            <ol className="tv-media-rail">
              {watchlist.slice(0, 24).map((entry) => (
                <li key={entry.id}>
                  <Link
                    data-focus-key={`watchlist:${entry.id}`}
                    href={buildWatchUrl({
                      sourceKey:
                        entry.lastSuccessfulSourceKey ?? entry.sourceKey,
                      vodId: entry.lastSuccessfulVodId ?? entry.vodId,
                      index: entry.lastViewedEpisodeIndex ?? 0,
                      title: entry.title,
                      sourceUrl:
                        entry.lastSuccessfulSourceUrl ?? entry.sourceUrl,
                    })}
                  >
                    <div className="tv-media-poster">
                      {entry.pic ? (
                        <Image
                          unoptimized
                          src={entry.pic}
                          fill
                          sizes="230px"
                          alt=""
                          className="object-cover"
                        />
                      ) : (
                        <span>我的追剧</span>
                      )}
                    </div>
                    <strong>{entry.title}</strong>
                    <span>
                      {entry.totalEpisodes
                        ? `共 ${entry.totalEpisodes} 集`
                        : '打开详情'}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}
        <section className="tv-discover">
          <RecommendSection
            onPick={(title) => router.push(`/?s=${encodeURIComponent(title)}`)}
          />
        </section>
      </main>
    </AppShell>
  );
}
