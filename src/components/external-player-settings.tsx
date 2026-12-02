'use client';
import { useEffect, useState } from 'react';
import { useToast } from './toast';
import { useDeviceCapabilities } from './use-device-capabilities';
export function ExternalPlayerSettings() {
  const [enabled, setEnabled] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const { platform } = useDeviceCapabilities();
  const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  useEffect(() => {
    if (platform !== 'windows' || !isDesktop) return;
    setEnabled(true);
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<string | null>('desktop_external_player'))
      .then(setPath)
      .catch(() => setPath(null));
  }, [toast, platform, isDesktop]);
  if (!enabled) return null;
  const choose = async (reset: boolean) => {
    if (!isDesktop) {
      toast('外部播放器配置仅支持桌面端应用', 'info');
      return;
    }
    setBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      setPath(await invoke<string | null>('desktop_choose_external_player', { reset }));
    } catch (error) { toast(String(error), 'error'); }
    finally { setBusy(false); }
  };
  return <div className="card p-4"><p className="text-sm font-medium text-content">外部播放器</p><p className="mt-1 text-xs text-faint break-all">{path ?? '使用系统默认播放器'}</p><p className="mt-1 text-xs text-faint">在播放信息或本地媒体中打开外部播放器时使用此程序。</p><div className="mt-3 flex gap-2"><button type="button" disabled={busy} className="btn-ghost btn-sm" onClick={() => void choose(false)}>选择播放器</button>{path && <button type="button" disabled={busy} className="btn-ghost btn-sm" onClick={() => void choose(true)}>恢复系统默认</button>}</div></div>;
}
