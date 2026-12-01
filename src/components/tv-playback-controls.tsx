'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useAppStore } from '@/lib/store';
import { getRemoteContext, handleRemoteCommand } from '@/lib/family/remote';
import type { RemoteCommand } from '@/lib/family/protocol';
import { closeTopOverlay } from '@/lib/navigation-back';
import { useToast } from './toast';
export function TVPlaybackControls() {
  const tv = useAppStore((state) => state.displayMode === 'tv');
  const router = useRouter();
  const { toast } = useToast();
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [target, setTarget] = useState<Element | null>(null);
  const [paused, setPaused] = useState(true);
  useEffect(() => {
    if (!tv) return;
    const update = () => {
      const element = document.querySelector('video');
      setVideo(element);
      setPaused(element?.paused ?? true);
      setTarget(document.fullscreenElement || document.body);
    };
    update();
    const timer = setInterval(update, 1000);
    document.addEventListener('fullscreenchange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('fullscreenchange', update);
    };
  }, [tv]);
  if (!tv || !video || !target) return null;
  const action = (command: RemoteCommand) => {
    void handleRemoteCommand(command).catch((error) =>
      toast(String(error), 'error')
    );
  };
  const live = getRemoteContext().kind === 'live';
  return createPortal(
    <nav className="tv-playback-controls" aria-label="电视播放控制">
      <button
        data-focus-key="tv:back"
        type="button"
        onClick={() => {
          if (closeTopOverlay()) return;
          if (document.fullscreenElement) {
            void document.exitFullscreen();
            return;
          }
          if (history.length > 1) router.back();
          else router.replace('/tv');
        }}
      >
        返回
      </button>
      <button
        data-focus-key="tv:previous"
        type="button"
        onClick={() => action({ type: live ? 'livePrev' : 'prev' })}
      >
        {live ? '上一台' : '上一集'}
      </button>
      {!live && (
        <button
          data-focus-key="tv:rewind"
          type="button"
          onClick={() => action({ type: 'skip', value: -10 })}
        >
          后退 10 秒
        </button>
      )}
      <button
        data-focus-key="tv:toggle"
        type="button"
        onClick={() => action({ type: paused ? 'play' : 'pause' })}
      >
        {paused ? '播放' : '暂停'}
      </button>
      {!live && (
        <button
          data-focus-key="tv:forward"
          type="button"
          onClick={() => action({ type: 'skip', value: 10 })}
        >
          快进 10 秒
        </button>
      )}
      <button
        data-focus-key="tv:next"
        type="button"
        onClick={() => action({ type: live ? 'liveNext' : 'next' })}
      >
        {live ? '下一台' : '下一集'}
      </button>
      <button
        data-focus-key="tv:volume-down"
        type="button"
        onClick={() =>
          action({ type: 'volume', value: Math.max(0, video.volume - 0.1) })
        }
      >
        音量 −
      </button>
      <button
        data-focus-key="tv:volume-up"
        type="button"
        onClick={() =>
          action({ type: 'volume', value: Math.min(1, video.volume + 0.1) })
        }
      >
        音量 ＋
      </button>
      <button
        data-focus-key="tv:fullscreen"
        type="button"
        onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen();
          else {
            const element =
              video.closest('.artplayer-app,[data-library-player]') || video;
            if (!element.requestFullscreen) {
              toast('此浏览器不支持网页全屏', 'warning');
              return;
            }
            void element
              .requestFullscreen()
              .catch(() => toast('此浏览器不支持网页全屏', 'warning'));
          }
        }}
      >
        全屏
      </button>
    </nav>,
    target
  );
}
