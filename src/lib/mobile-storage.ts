import { triggerBrowserDownload, type SaveTarget } from './download-saver';
export interface MobileStorageInfo {
  quota?: number;
  usage?: number;
  persisted: boolean;
  canPersist: boolean;
  canShare: boolean;
  secure: boolean;
}
export async function mobileStorageInfo(): Promise<MobileStorageInfo> {
  let quota: number | undefined;
  let usage: number | undefined;
  let persisted = false;
  try {
    const estimate = await navigator.storage?.estimate?.();
    quota = estimate?.quota;
    usage = estimate?.usage;
    persisted = (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    /* 不提供配额时按未知显示 */
  }
  return {
    quota,
    usage,
    persisted,
    canPersist: typeof navigator.storage?.persist === 'function',
    canShare:
      typeof navigator.canShare === 'function' &&
      typeof navigator.share === 'function',
    secure: globalThis.isSecureContext === true,
  };
}
export async function requestPersistentStorage(): Promise<boolean> {
  return (await navigator.storage?.persist?.()) ?? false;
}
export async function saveMemoryDownload(
  target: SaveTarget
): Promise<'shared' | 'browser' | 'cancelled'> {
  const url = target.savedUrl();
  if (!url) throw new Error('暂存文件已失效，请重新下载');
  if (
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], target.filename, {
      type: target.filename.toLowerCase().endsWith('.ts')
        ? 'video/mp2t'
        : 'video/mp4',
    });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: target.filename });
        return 'shared';
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError')
          return 'cancelled'; /* 分享被浏览器限制时继续使用下载入口 */
      }
    }
  }
  triggerBrowserDownload(url, target.filename);
  return 'browser';
}
