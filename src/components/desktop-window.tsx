'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

function isDesktop() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function DesktopHideShortcut() {
  useEffect(() => {
    if (!isDesktop()) return;
    const hide = (event: KeyboardEvent) => {
      if (event.code !== 'KeyH' || !event.ctrlKey || !event.shiftKey || event.repeat) return;
      event.preventDefault();
      document.querySelectorAll('video, audio').forEach(media => (media as HTMLMediaElement).pause());
      void invoke('desktop_window_action', {action:'hide'});
    };
    window.addEventListener('keydown', hide);
    return () => window.removeEventListener('keydown', hide);
  }, []);
  return null;
}

export function DesktopWindowSettings() {
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [top, setTop] = useState(false);
  useEffect(() => {
    if (isDesktop()) invoke<string>('desktop_window_action',{action:'read'}).then(setMode, error => setError(String(error)));
  }, []);
  if (!mode && !error) return null;
  return <section className="card p-4 space-y-3">
    <h3 className="font-medium">Windows 窗口</h3>
    <label className="flex justify-between gap-3">关闭主窗口
      <select value={mode} className="bg-surface" onChange={async event => {
        const action = event.target.value;
        try { await invoke('desktop_window_action',{action}); setMode(action); setError(''); }
        catch (error) {setError(String(error));}
      }}><option value="tray">隐藏到托盘</option><option value="exit">退出应用</option><option value="ask">每次询问</option></select>
    </label>
    <label className="flex justify-between gap-3">当前窗口置顶
      <input type="checkbox" checked={top} onChange={async event => {
        const checked = event.target.checked;
        try { await invoke('desktop_window_action',{action:checked ? 'pin' : 'unpin'}); setTop(checked); setError(''); }
        catch (error) {setError(String(error));}
      }}/>
    </label>
    <p className="text-xs text-muted">窗口内按 Ctrl + Shift + H 暂停播放并隐藏，可从托盘恢复。</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}

