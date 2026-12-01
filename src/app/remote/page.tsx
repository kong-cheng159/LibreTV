'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { familyRequest, persistNativeFamilySession, setSyncEnabled, syncFamilyNow, type FamilyStatus } from '@/lib/family/client';
import { familySocketUrl } from '@/lib/family/remote';
import type { PlayerState, RemoteCommand } from '@/lib/family/protocol';
import { api } from '@/lib/client-api';
import { useAppStore, isSourceDisabled, isInDisabledSubscription } from '@/lib/store';
import type { SearchResultItem } from '@/lib/types';
export default function RemotePage() {
  const [status, setStatus] = useState<FamilyStatus>(); const [pin, setPin] = useState(''); const [name, setName] = useState('我的手机');
  const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [players, setPlayers] = useState<PlayerState[]>([]); const [target, setTarget] = useState(''); const [connected, setConnected] = useState(false);
  const [query, setQuery] = useState(''); const [results, setResults] = useState<SearchResultItem[]>([]); const [searching, setSearching] = useState(false); const [busy, setBusy] = useState(false);
  const socketRef = useRef<WebSocket | undefined>(undefined);
  const state = players.find((player) => player.deviceId === target)?.state;
  const initialize = useCallback(async () => { try { const value = await familyRequest<FamilyStatus>('/api/family/status'); setStatus(value); } catch { setStatus(undefined); } }, []);
  useEffect(() => {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (/^\d{6}$/.test(fragment.get('pin') || '')) { setPin(fragment.get('pin')!); history.replaceState(null, '', location.pathname); }
    void initialize();
  }, [initialize]);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { void familyRequest<{ status: string }>('/api/family/claim', {}).then(async (result) => {
      if (result.status === 'approved') { await persistNativeFamilySession(); setSyncEnabled(true); location.reload(); }
      if (result.status === 'rejected') { setPending(false); setError('主设备拒绝了此请求'); }
    }).catch((error) => { setPending(false); setError(String(error)); }); }, 2500);
    return () => clearInterval(timer);
  }, [pending]);
  useEffect(() => {
    if (!status) return;
    let cancelled = false; let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const socket = new WebSocket(familySocketUrl(status.wsPort, status.wsUrl)); socketRef.current = socket;
      socket.onopen = () => { setConnected(true); setError(''); };
      socket.onerror = () => socket.close();
      socket.onclose = (event) => { setConnected(false); if (!cancelled && event.code !== 4001 && event.code !== 4000) retry = setTimeout(connect, 5000); else if (!cancelled) setError('连接已失效，请重新连接或配对'); };
      socket.onmessage = (event) => {
        try { const data = JSON.parse(event.data); if (data.type === 'players') setPlayers(data.players.filter((player: PlayerState) => player.deviceId !== status.device.id));
          if (data.type === 'ack') { setMessage(data.ok ? '已执行' : data.message || '操作失败'); }
          if (data.type === 'error') setError(data.message);
        } catch { setError('收到无效的设备响应'); }
      };
    };
    connect(); return () => { cancelled = true; if (retry) clearTimeout(retry); socketRef.current?.close(); };
  }, [status]);
  useEffect(() => { if (!players.some((player) => player.deviceId === target)) setTarget(players[0]?.deviceId ?? ''); }, [players, target]);
  const send = (command: RemoteCommand) => {
    if (!target || socketRef.current?.readyState !== WebSocket.OPEN) { setError('请选择在线播放设备'); return; }
    setError(''); setMessage('正在发送…'); socketRef.current.send(JSON.stringify({ type: 'command', id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, target, command }));
  };
  const pair = async () => { setBusy(true); setError(''); try { await familyRequest('/api/sync/pair', { pin, name }); setPending(true); } catch (error) { setError(String(error)); } finally { setBusy(false); } };
  const search = async () => {
    if (!query.trim()) return; setSearching(true); setError('');
    try {
      await syncFamilyNow();
      const store = useAppStore.getState(); const sources = [...store.customAPIs, ...store.envSources].filter((source, index, all) => all.findIndex((item) => item.key === source.key) === index && store.selectedKeys.includes(source.key) && !isSourceDisabled(store, source.key) && !isInDisabledSubscription(store, source.key) && (!store.yellowFilter || !source.isAdult));
      if (!sources.length) throw new Error('尚无已同步的点播源，请在主设备启用同步');
      setResults((await api.search(query.trim(), sources.slice(0, 10), store.yellowFilter)).list);
    } catch (error) { setError(String(error)); }
    finally { setSearching(false); }
  };
  return <main className="mx-auto max-w-xl p-4 sm:p-6 pb-10 space-y-5"><header className="flex items-center justify-between gap-3"><div><h1 className="section-title">手机遥控</h1><p className="mt-1 text-sm text-muted">{status ? `${status.device.name} · ${connected ? '已连接' : '连接中'}` : '与主设备连接同一局域网'}</p></div><Link href="/family" className="text-sm text-accent">家庭互联</Link></header>
    {status && !connected && <button type="button" className="btn-ghost btn-sm" onClick={() => void initialize()}>重新连接</button>}
    {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
    {!status ? <section className="card p-5 space-y-4"><h2 className="font-medium text-content">配对此设备</h2><label className="block text-sm text-muted">设备名称<input className="input w-full mt-1" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label><label className="block text-sm text-muted">六位配对码<input className="input w-full mt-1 font-mono tracking-widest" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))} /></label><button type="button" disabled={busy || pending || pin.length !== 6 || !name.trim()} className="btn-primary w-full" onClick={() => void pair()}>{pending ? '等待主设备确认…' : '请求配对'}</button><p className="text-xs text-faint">在主设备“家庭互联”页生成配对码，并确认设备名称。配对后可同步家庭数据和遥控播放。</p></section> : <>
      <section className="card p-4 space-y-4"><label className="block text-sm text-muted">播放设备<select className="input w-full mt-1" value={target} onChange={(event) => setTarget(event.target.value)}><option value="">{players.length ? '选择设备' : '暂无在线播放设备'}</option>{players.map((player) => <option key={player.deviceId} value={player.deviceId}>{player.name}</option>)}</select></label>
      {state && <><div><h2 className="font-medium text-content">{state.title || '等待播放'}</h2><p className="mt-1 text-xs text-faint">{state.sourceName}{state.totalEpisodes ? ` · 第 ${(state.episode ?? 0) + 1}/${state.totalEpisodes} 集` : ''} · {state.paused ? '已暂停' : '播放中'}</p></div><div className="grid grid-cols-3 gap-3"><button type="button" className="btn-ghost min-h-14" onClick={() => send({ type: 'skip', value: -10 })}>后退 10 秒</button><button type="button" className="btn-primary min-h-14" onClick={() => send({ type: state.paused ? 'play' : 'pause' })}>{state.paused ? '播放' : '暂停'}</button><button type="button" className="btn-ghost min-h-14" onClick={() => send({ type: 'skip', value: 10 })}>快进 10 秒</button></div>
      {state.duration > 0 && <label className="block text-sm text-muted">进度 {Math.floor(state.position / 60)} / {Math.floor(state.duration / 60)} 分钟<input className="w-full mt-2" aria-label="播放进度" type="range" min={0} max={state.duration} defaultValue={state.position} key={`${target}-${Math.floor(state.position / 5)}`} onPointerUp={(event) => send({ type: 'seek', value: Number(event.currentTarget.value) })} onKeyUp={(event) => send({ type: 'seek', value: Number(event.currentTarget.value) })} /></label>}
      <label className="block text-sm text-muted">音量 {Math.round(state.volume * 100)}%<input aria-label="音量" className="w-full mt-2" type="range" min={0} max={1} step={0.05} defaultValue={state.volume} key={`${target}-${state.volume}`} onPointerUp={(event) => send({ type: 'volume', value: Number(event.currentTarget.value) })} onKeyUp={(event) => send({ type: 'volume', value: Number(event.currentTarget.value) })} /></label>
      {state.kind !== 'live' && <div className="flex flex-wrap gap-2"><select aria-label="倍速" className="input" value={state.rate} onChange={(event) => send({ type: 'rate', value: Number(event.target.value) })}>{[0.5, 1, 1.25, 1.5, 2, 3].map((rate) => <option key={rate} value={rate}>{rate} 倍速</option>)}</select><button type="button" className="btn-ghost btn-sm" onClick={() => send({ type: 'prev' })}>上一集</button><button type="button" className="btn-ghost btn-sm" onClick={() => send({ type: 'next' })}>下一集</button>{state.kind === 'vod' && <button type="button" className="btn-ghost btn-sm" onClick={() => send({ type: 'switchSource' })}>换源</button>}</div>}
      {Boolean(state.totalEpisodes) && <label className="block text-sm text-muted">选集<select className="input w-full mt-1" value={state.episode ?? 0} onChange={(event) => send({ type: 'episode', value: Number(event.target.value) })}>{Array.from({ length: Math.min(state.totalEpisodes!, 1000) }, (_, index) => <option key={index} value={index}>第 {index + 1} 集</option>)}</select></label>}
      {state.kind === 'live' && <><div className="flex gap-3"><button type="button" className="btn-ghost flex-1 min-h-12" onClick={() => send({ type: 'livePrev' })}>上一频道</button><button type="button" className="btn-ghost flex-1 min-h-12" onClick={() => send({ type: 'liveNext' })}>下一频道</button></div><select aria-label="选择直播频道" className="input w-full" defaultValue="" onChange={(event) => send({ type: 'liveSelect', value: Number(event.target.value) })}><option value="" disabled>选择频道</option>{state.channels?.map((channel, index) => <option key={index} value={index}>{channel.group ? `${channel.group} · ` : ''}{channel.name}</option>)}</select></>}
      </>}{message && <p role="status" className="text-sm text-accent">{message}</p>}</section>
      <section className="card p-4 space-y-3"><h2 className="font-medium text-content">搜索并发送影片</h2><form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search(); }}><input aria-label="影片名称" className="input min-w-0 flex-1" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} /><button type="submit" disabled={searching} className="btn-primary btn-sm">{searching ? '搜索中…' : '搜索'}</button></form><button type="button" disabled={!query.trim()} className="text-xs text-accent" onClick={() => send({ type: 'search', query })}>在播放设备上搜索</button><ul className="max-h-80 overflow-auto space-y-2">{results.map((result) => <li key={`${result.sourceKey}:${result.vodId}`}><button type="button" disabled={!target} className="w-full rounded-lg bg-chip p-3 text-left text-sm" onClick={() => send({ type: 'playMedia', sourceKey: result.sourceKey, vodId: result.vodId, title: result.name })}><span className="text-content">{result.name}</span><span className="ml-2 text-xs text-faint">{result.sourceName} · 发送播放</span></button></li>)}</ul></section>
      <button type="button" className="text-xs text-faint" onClick={() => { void familyRequest('/api/family/logout', {}).then(async () => { await persistNativeFamilySession(true); setSyncEnabled(false); location.reload(); }); }}>断开此设备会话</button>
    </>}
  </main>;
}
