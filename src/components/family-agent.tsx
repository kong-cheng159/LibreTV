'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { FAMILY_CHANGED, familyRequest, syncEnabled, syncFamilyNow, type FamilyStatus } from '@/lib/family/client';
import { familySocketUrl, getRemoteContext, handleRemoteCommand } from '@/lib/family/remote';
import { validateRemoteCommand } from '@/lib/family/protocol';
import { resolveSource, useAppStore } from '@/lib/store';
import { buildWatchUrl } from '@/lib/utils';

export function FamilyAgent() {
  const router = useRouter();
  const pathname = usePathname();
  const privacy = useAppStore((state) => state.privacyMode);
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const update = () => setEnabled(syncEnabled()); update();
    window.addEventListener(FAMILY_CHANGED, update); window.addEventListener('storage', update);
    return () => { window.removeEventListener(FAMILY_CHANGED, update); window.removeEventListener('storage', update); };
  }, []);
  useEffect(() => {
    if (!enabled || privacy) return;
    let cancelled = false; let socket: WebSocket | undefined; let snapshotTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      if (pathname === '/remote') return;
      try {
        const status = await familyRequest<FamilyStatus>('/api/family/status');
        if (cancelled) return;
        socket = new WebSocket(familySocketUrl(status.wsPort, status.wsUrl));
        const publish = () => {
          if (socket?.readyState !== WebSocket.OPEN || location.pathname === '/remote') return;
          const video = document.querySelector('video');
          socket.send(JSON.stringify({ type: 'state', state: { ...getRemoteContext(), paused: video?.paused ?? true, position: video?.currentTime ?? 0, duration: Number.isFinite(video?.duration) ? video!.duration : 0, volume: video?.volume ?? 1, rate: video?.playbackRate ?? 1 } }));
        };
        socket.onopen = () => { publish(); snapshotTimer = setInterval(publish, 2000); };
        socket.onclose = (event) => { if (snapshotTimer) clearInterval(snapshotTimer); if (!cancelled && event.code !== 4000 && event.code !== 4001) reconnectTimer = setTimeout(() => void connect(), 5000); };
        socket.onerror = () => socket?.close();
        socket.onmessage = (event) => {
          void (async () => {
            const message = JSON.parse(event.data);
            if (message.type !== 'command') return;
            let ok = true; let detail = '';
            try {
              const command = validateRemoteCommand(message.command);
              if (command.type === 'search') router.push(`/?s=${encodeURIComponent(command.query)}`);
              else if (command.type === 'playMedia') {
                const source = resolveSource(useAppStore.getState(), command.sourceKey);
                if (!source) throw new Error('播放设备未配置此来源，请先同步源配置');
                router.push(buildWatchUrl({ sourceKey: source.key, vodId: command.vodId, title: command.title, index: 0, sourceUrl: source.url, detail: source.detail }));
              } else await handleRemoteCommand(command);
            } catch (error) { ok = false; detail = error instanceof Error ? error.message : '操作失败'; }
            if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ack', id: message.id, ok, message: detail }));
          })().catch(() => {});
        };
      } catch { if (!cancelled) reconnectTimer = setTimeout(() => void connect(), 10_000); }
    };
    const sync = () => { if (document.visibilityState === 'visible') void syncFamilyNow().catch(() => {}); };
    sync(); void connect();
    const interval = setInterval(sync, 15_000); document.addEventListener('visibilitychange', sync);
    return () => { cancelled = true; clearInterval(interval); if (snapshotTimer) clearInterval(snapshotTimer); if (reconnectTimer) clearTimeout(reconnectTimer); socket?.close(); document.removeEventListener('visibilitychange', sync); };
  }, [enabled, privacy, router, pathname]);
  return null;
}
