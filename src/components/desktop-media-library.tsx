'use client';
import { useEffect, useState } from 'react';
import { useToast } from './toast';
import { useDeviceCapabilities } from './use-device-capabilities';

export interface DesktopMediaFile { path: string; name: string; size: number; lastModified: number }
interface DesktopLibrary { roots: string[]; files: DesktopMediaFile[]; warnings: string[] }
export function DesktopMediaLibrary({ onLoad }: { onLoad: (files: DesktopMediaFile[]) => void }) {
  const [library, setLibrary] = useState<DesktopLibrary>();
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const { platform } = useDeviceCapabilities();
  useEffect(() => {
    if (platform !== 'windows') return;
    let cancelled = false;
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke<DesktopLibrary>('desktop_library_load')).then((value) => {
      if (cancelled) return;
      setLibrary(value);
      if (value.files.length) onLoad(value.files);
    }).catch(() => { if (!cancelled) toast('本地媒体索引读取失败', 'error'); });
    return () => { cancelled = true; };
  }, [onLoad, toast, platform]);
  if (!library) return null;
  const update = async (command: string, root?: string) => {
    setBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<DesktopLibrary>(command, root ? { root } : undefined);
      setLibrary(result);
      onLoad(result.files);
    } catch (error) { toast(String(error), 'error'); }
    finally { setBusy(false); }
  };
  return <div className="mt-3 rounded-xl border border-line bg-card p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium text-content">桌面媒体库 · {library.files.length} 个视频</p><div className="flex gap-2"><button type="button" disabled={busy} className="btn-ghost btn-sm" onClick={() => void update('desktop_library_add')}>添加媒体目录</button><button type="button" disabled={busy || !library.roots.length} className="btn-ghost btn-sm" onClick={() => void update('desktop_library_refresh')}>{busy ? '扫描中…' : '重新扫描'}</button></div></div>
    <p className="mt-1 text-xs text-faint">目录和视频索引保存在本机，下次启动可直接浏览；新增或移动文件后重新扫描。</p>
    <ul className="max-h-24 overflow-auto mt-2 space-y-1">{library.roots.map((root) => <li key={root} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-xs text-muted" title={root}>{root}</span><button type="button" disabled={busy} className="text-xs text-faint hover:text-danger" onClick={() => { if (window.confirm('移除此目录的媒体索引？磁盘上的视频不会删除。')) void update('desktop_library_remove', root); }}>移除</button></li>)}</ul>
    {library.warnings.length > 0 && <p className="mt-2 text-xs text-warning">{library.warnings.join('；')}</p>}
  </div>;
}
