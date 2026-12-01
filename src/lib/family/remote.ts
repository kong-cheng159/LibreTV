'use client';
import type { PlaybackState, RemoteCommand } from './protocol';
export type RemoteContext = Pick<PlaybackState, 'kind' | 'title' | 'episode' | 'totalEpisodes' | 'channels' | 'sourceName'>;
let context: RemoteContext = { kind: 'idle', title: '' };
const handlers = new Set<(command: RemoteCommand) => boolean | Promise<boolean>>();
export function getRemoteContext() { return context; }
export function publishRemoteContext(value: RemoteContext) { context = value; return () => { if (context === value) context = { kind: 'idle', title: '' }; }; }
export function registerRemoteHandler(handler: (command: RemoteCommand) => boolean | Promise<boolean>) { handlers.add(handler); return () => { handlers.delete(handler); }; }
export async function handleRemoteCommand(command: RemoteCommand): Promise<void> {
  for (const handler of [...handlers].reverse()) if (await handler(command)) return;
  const video = document.querySelector('video');
  if (!video) throw new Error('当前没有正在播放的视频');
  switch (command.type) {
    case 'play': await video.play(); return;
    case 'pause': video.pause(); return;
    case 'seek': video.currentTime = Math.min(command.value, Number.isFinite(video.duration) ? video.duration : command.value); return;
    case 'skip': video.currentTime = Math.max(0, Math.min(video.currentTime + command.value, Number.isFinite(video.duration) ? video.duration : Infinity)); return;
    case 'volume': video.volume = command.value; video.muted = command.value === 0; return;
    case 'rate': video.playbackRate = command.value; return;
    default: throw new Error('当前页面不支持此遥控操作');
  }
}
export function familySocketUrl(port: number, configured?: string) { if (configured) return configured; return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.hostname}:${port}/family-ws`; }
