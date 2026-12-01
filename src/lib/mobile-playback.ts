/** 仅在用户点击时调用；不支持方向锁时仍保留全屏播放。 */
export async function enterLandscapePlayback(
  container?: HTMLElement | null
): Promise<{ fullscreen: boolean; landscape: boolean; native: boolean }> {
  const video = (container?.querySelector('video') ??
    document.querySelector('video')) as
    (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
  if (!video) throw new Error('请等待视频加载后再进入横屏播放');
  const target =
    container ?? video.closest<HTMLElement>('.artplayer-app') ?? video;
  if (target.requestFullscreen) {
    if (!document.fullscreenElement)
      await target.requestFullscreen({ navigationUI: 'hide' });
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (mode: string) => Promise<void>;
    };
    let locked = false;
    try {
      if (orientation?.lock) {
        await orientation.lock('landscape');
        locked = true;
      }
    } catch {
      /* 部分浏览器只允许用户旋转屏幕 */
    }
    if (locked) {
      const release = () => {
        if (!document.fullscreenElement) {
          orientation.unlock?.();
          document.removeEventListener('fullscreenchange', release);
        }
      };
      document.addEventListener('fullscreenchange', release);
    }
    return {
      fullscreen: true,
      landscape: locked || window.innerWidth > window.innerHeight,
      native: false,
    };
  }
  if (video.webkitEnterFullscreen) {
    video.webkitEnterFullscreen();
    return { fullscreen: true, landscape: false, native: true };
  }
  throw new Error('此浏览器不支持全屏，请旋转设备横屏观看');
}
