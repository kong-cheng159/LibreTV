'use client';
import type { RefObject } from 'react';
import { enterLandscapePlayback } from '@/lib/mobile-playback';
import { useToast } from './toast';
export function MobilePlaybackActions({
  containerRef,
  disabled = false,
}: {
  containerRef?: RefObject<HTMLElement | null>;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  return (
    <button
      type="button"
      disabled={disabled}
      className="btn-ghost btn-sm lg:hidden"
      onClick={() => {
        void enterLandscapePlayback(containerRef?.current)
          .then((result) => {
            if (!result.landscape)
              toast(
                result.native
                  ? '已打开系统全屏播放器，可旋转设备横屏观看'
                  : '已进入全屏，请旋转设备横屏观看',
                'info'
              );
          })
          .catch((error) =>
            toast(
              error instanceof Error ? error.message : '无法进入全屏',
              'warning'
            )
          );
      }}
    >
      横屏播放
    </button>
  );
}
