'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Hls from 'hls.js';
import { AppShell } from '@/components/app-shell';
import { MobilePlaybackActions } from '@/components/mobile-playback-actions';
import { libraryRequest } from '@/lib/libraries/client';
import type { LibraryInfo, LibraryPlayback } from '@/lib/libraries/types';
import { publishRemoteContext } from '@/lib/family/remote';
import { upsertHistory, updateHistoryProgress } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import { formatTime } from '@/lib/utils';

export default function LibraryWatchPage() {
  return (
    <Suspense fallback={<p className="p-8 text-muted">正在打开媒体…</p>}>
      <LibraryWatch />
    </Suspense>
  );
}
function LibraryWatch() {
  const params = useSearchParams();
  const library = params.get('library') || '';
  const item = params.get('item') || '';
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ position: 0, duration: 0 });
  const [playback, setPlayback] = useState<LibraryPlayback>();
  const [info, setInfo] = useState<LibraryInfo>();
  const [transcode, setTranscode] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [progressError, setProgressError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let disposed = false;
    void libraryRequest<{ libraries: LibraryInfo[] }>('/api/libraries')
      .then((data) => {
        if (!disposed)
          setInfo(data.libraries.find((value) => value.id === library));
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [library]);
  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setPlayback(undefined);
    setError('');
    setProgressError('');
    if (!library || !item) {
      setError('播放链接缺少媒体库或条目信息');
      setLoading(false);
      return;
    }
    void libraryRequest<LibraryPlayback>(`/api/libraries/${library}/playback`, {
      item,
      transcode,
    })
      .then((data) => {
        if (!disposed) setPlayback(data);
      })
      .catch((error) => {
        if (!disposed) setError(error.message);
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [library, item, transcode, revision]);
  useEffect(() => {
    if (!playback) return;
    return publishRemoteContext({
      kind: 'vod',
      title: playback.title,
      sourceName: info?.name || '媒体库',
    });
  }, [playback, info]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playback) return;
    let hls: Hls | undefined;
    let lastSave = 0;
    let restoring = true;
    let hidden = false;
    latest.current = {
      position: playback.position,
      duration: playback.duration || 0,
    };
    const privacy = () => useAppStore.getState().privacyMode;
    if (!privacy())
      void upsertHistory({
        sourceKey: `library:${library}`,
        vodId: item,
        title: playback.title,
        episodeIndex: 0,
        totalEpisodes: 1,
        playbackPosition: playback.position,
        duration: playback.duration || 0,
        timestamp: Date.now(),
      }).catch(() => {});
    const report = (stopped: boolean) => {
      if (privacy() || latest.current.duration <= 0) return;
      const payload = { session: playback.session, ...latest.current, stopped };
      void libraryRequest(`/api/libraries/${library}/progress`, payload)
        .then(() => setProgressError(''))
        .catch((error) => {
          if (!hidden) setProgressError(`进度未同步到服务器：${error.message}`);
        });
      void updateHistoryProgress(
        `library:${library}`,
        item,
        latest.current.position,
        latest.current.duration
      ).catch(() => {});
    };
    const metadata = () => {
      if (restoring && Number.isFinite(video.duration) && video.duration > 0) {
        restoring = false;
        if (playback.position > 1 && playback.position < video.duration - 3)
          video.currentTime = playback.position;
        void video.play().catch(() => {});
      }
    };
    const update = () => {
      latest.current = {
        position: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      };
      if (Date.now() - lastSave > 15000) {
        lastSave = Date.now();
        report(false);
      }
    };
    const stopped = () => {
      update();
      report(true);
    };
    const failed = () =>
      setError(
        '此视频暂时无法播放。请检查服务器连接或使用服务器转码；WebDAV 文件的编码需要浏览器支持。'
      );
    video.addEventListener('loadedmetadata', metadata);
    video.addEventListener('durationchange', metadata);
    video.addEventListener('timeupdate', update);
    video.addEventListener('pause', stopped);
    video.addEventListener('ended', stopped);
    video.addEventListener('error', failed);
    if (/\.m3u8(?:$|\?)/i.test(playback.url) && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(playback.url);
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) failed();
      });
    } else video.src = playback.url;
    return () => {
      hidden = true;
      video.removeEventListener('loadedmetadata', metadata);
      video.removeEventListener('durationchange', metadata);
      video.removeEventListener('timeupdate', update);
      video.removeEventListener('pause', stopped);
      video.removeEventListener('ended', stopped);
      video.removeEventListener('error', failed);
      if (!privacy() && latest.current.duration > 0)
        void fetch(`/api/libraries/${library}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session: playback.session,
            ...latest.current,
            stopped: true,
          }),
          keepalive: true,
        }).catch(() => {});
      hls?.destroy();
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [playback, library, item]);
  return (
    <AppShell>
      <div className="max-w-6xl mx-auto w-full p-4 md:p-7 space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/libraries" className="text-sm text-accent">
              返回媒体库
            </Link>
            <h1 className="mt-2 text-xl font-semibold text-content">
              {playback?.title || '媒体库播放'}
            </h1>
            <p className="text-xs text-muted mt-1">
              {info?.name}
              {playback && playback.position > 1
                ? ` · 从 ${formatTime(playback.position)} 继续`
                : ''}
            </p>
          </div>
          <MobilePlaybackActions containerRef={frameRef} disabled={!playback} />
        </header>
        <div
          data-library-player
          ref={frameRef}
          className="relative bg-black rounded-2xl overflow-hidden aspect-video border border-line flex items-center justify-center"
        >
          <video
            ref={videoRef}
            controls
            playsInline
            autoPlay
            className="w-full h-full"
            aria-label={playback?.title || '媒体库视频'}
          />
          {loading && (
            <span className="absolute text-sm text-white/70 pointer-events-none">
              正在准备播放…
            </span>
          )}
        </div>
        {error && (
          <p
            role="alert"
            className="text-danger text-sm p-4 border border-danger/30 rounded-xl"
          >
            {error}
          </p>
        )}
        {progressError && (
          <p role="status" className="text-sm text-amber-400">
            {progressError}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            className="btn-ghost"
            onClick={() => setRevision((value) => value + 1)}
            disabled={loading}
          >
            重新连接
          </button>
          {info && info.kind !== 'webdav' && (
            <button
              className="btn-ghost"
              aria-pressed={transcode}
              disabled={loading}
              onClick={() => setTranscode((value) => !value)}
            >
              {transcode ? '切换为直接播放' : '使用服务器转码'}
            </button>
          )}
        </div>
        <p className="text-xs text-faint">
          {info?.kind === 'webdav'
            ? 'WebDAV 直接播放原文件。浏览器无法解码的文件可通过 Jellyfin 或 Emby 服务器转码播放。'
            : '直接播放优先使用原文件；不兼容时可切换服务器转码。服务器需要允许当前账户转码。'}
        </p>
      </div>
    </AppShell>
  );
}
