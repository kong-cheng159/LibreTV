'use client';

import { useEffect } from 'react';
import { useAuth } from './auth';
import { useSourceProbe } from './use-source-probe';
import { useAppStore, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { autoRefreshSubscriptions } from '@/lib/subscription-sync';
import { endpoint, patchPolicy, playRate, usePolicies } from '@/lib/source-policy';

export function SourceMaintenance() {
  const {verified} = useAuth();
  const {probe} = useSourceProbe();
  const minutes = usePolicies(s => s.minutes);
  useEffect(() => {
    if (!verified || window.location.pathname.startsWith('/watch') && window.opener) return;
    let busy = false;
    let next = Date.now() + minutes * 60000;
    async function tick() {
      if (busy || !navigator.onLine) return;
      busy = true;
      try {
        await autoRefreshSubscriptions();
        if (!minutes || Date.now() < next) return;
        next = Date.now() + minutes * 60000;
        const s = useAppStore.getState();
        const targets = [...s.envSources, ...s.customAPIs].filter(x =>
          s.selectedKeys.includes(x.key) && !(s.yellowFilter && x.isAdult) &&
          !isInDisabledSubscription(s,x.key) && !isSourceDisabled(s,x.key));
        if (targets.length) await probe(targets);
      } finally { busy = false; }
    }
    const timer = setInterval(tick, 60000);
    return () => clearInterval(timer);
  }, [verified, minutes, probe]);
  return null;
}

export function SitePolicy({url, id}: {url:string; id:string}) {
  const p = usePolicies(s => s.sites[endpoint(url)]);
  const h = useAppStore(s => s.sourceHealth[id]);
  const label = (b?:boolean) => b === undefined ? '未测' : b ? '正常' : '失败';
  return <div className="flex flex-wrap items-center gap-2 text-xs text-muted mt-1">
    <span>搜索 {label(h?.ok)} {h?.attempts ? Math.round(100*(h.successes??0)/h.attempts)+'%' : ''}</span>
    <span>详情 {label(p?.detail)}</span>
    <span>起播 {p?.plays ? Math.round(playRate(url)*100)+'% · '+p.plays+'次' : '未测'}</span>
    <select className="bg-surface" aria-label="搜索和详情超时" value={p?.timeoutMs??0}
      onChange={e=>patchPolicy(url,{timeoutMs:Number(e.target.value)||undefined})}>
      <option value={0}>默认超时</option>
      {[3,5,10,15].map(n=><option key={n} value={n*1000}>{n} 秒</option>)}
    </select>
    <select className="bg-surface" aria-label="HLS 播放策略" value={p?.proxy??'auto'}
      onChange={e=>patchPolicy(url,{proxy:e.target.value})}>
      <option value="auto">自动代理</option><option value="direct">仅直连</option><option value="proxy">优先代理</option>
    </select>
  </div>;
}
