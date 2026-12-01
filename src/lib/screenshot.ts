import { pickSaveTarget, UserCancelledError } from './download-saver';

export function screenshotFilename(title: string, episodeKey: string | undefined, seconds: number): string {
  const safeTitle = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 100) || 'LibreTV';
  const index = episodeKey?.match(/:(\d+)$/)?.[1];
  const time = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${safeTitle}${index ? `-第${Number(index) + 1}集` : ''}-${Math.floor(time / 3600)}时${Math.floor(time / 60) % 60}分${time % 60}秒.png`;
}

export async function savePlaybackScreenshot(video: HTMLVideoElement, filename: string): Promise<boolean> {
  if (!video.videoWidth || !video.videoHeight) throw new Error('画面尚未就绪，请开始播放后截图');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前环境无法创建截图');
  context.drawImage(video, 0, 0);
  let data: string;
  try { data = canvas.toDataURL('image/png'); }
  catch { throw new Error('视频源未允许跨域截图，请尝试代理播放后重试'); }
  const target = await pickSaveTarget(filename);
  try {
    const binary = atob(data.slice(data.indexOf(',') + 1));
    await target.write(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    await target.close();
    return true;
  } catch (error) {
    await target.abort();
    throw error;
  }
}
export { UserCancelledError };
