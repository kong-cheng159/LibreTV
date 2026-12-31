'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Modal, Select, Input, Button, Checkbox } from 'antd';
import { useLiveQuery } from 'dexie-react-hooks';
import { labels, useHomePreferences, type Group } from '@/lib/home-preferences';
import { db } from '@/lib/db';
import { buildWatchUrl, formatTime } from '@/lib/utils';
import { useAppStore } from '@/lib/store';
import type { SourceConfig } from '@/lib/types';
import { PageSearchBar } from './page-search-bar';
import { useAuth } from './auth';
import { WatchlistSection } from './watchlist-section';
import { RecommendSection } from './douban-section';
import { SiteFooter } from './site-footer';

export function HomeTools({ sources, home }: { sources: SourceConfig[]; home: boolean }) {
  const { groups, active, order, hidden } = useHomePreferences();
  const [panel, setPanel] = useState<'group' | 'layout'>();
  const [name, setName] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [editing, setEditing] = useState('');
  const update = useHomePreferences.setState;
  function edit(group?: Group) {
    setName(group?.name ?? '');
    setKeys(group?.keys ?? []);
    setEditing(group?.name ?? '');
    setPanel('group');
  }
  function move(index: number, delta: number) {
    const next = [...order];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    update({ order: next });
  }
  const duplicate = groups.some(g => g.name === name.trim() && g.name !== editing);
  return <div className="mt-2 flex flex-wrap gap-2 items-center text-xs text-muted">
    <Select size="small" aria-label="搜索源分组" className="w-36" value={active}
      options={[{ label: '全部启用源', value: '' }, ...groups.map(g => ({ label: g.name, value: g.name }))]}
      onChange={value => update({ active: value })} />
    <button className="hover:text-accent" onClick={() => edit(groups.find(g => g.name === active))}>{active ? '编辑分组' : '新建分组'}</button>
    {active && <button onClick={() => edit()}>新建分组</button>}
    {home && <button className="hover:text-accent" onClick={() => setPanel('layout')}>自定义首页</button>}
    <Modal title="自定义首页" open={panel === 'layout'} onCancel={() => setPanel(undefined)} footer={null}>
      {order.map((id, i) => <div key={id} className="flex items-center gap-2 py-2">
        <Checkbox checked={!hidden.includes(id)} onChange={e => update({ hidden: e.target.checked ? hidden.filter(x => x !== id) : [...hidden, id] })}>{labels[id]}</Checkbox>
        <Button className="ml-auto" disabled={!i} onClick={() => move(i,-1)}>上移</Button>
        <Button disabled={i === order.length - 1} onClick={() => move(i,1)}>下移</Button>
      </div>)}
    </Modal>
    <Modal title={editing ? '编辑搜索分组' : '新建搜索分组'} open={panel === 'group'} onCancel={() => setPanel(undefined)}
      cancelText="取消" okText="保存并使用" okButtonProps={{ disabled: !name.trim() || !keys.length || duplicate }}
      onOk={() => {
        const group = { name: name.trim(), keys };
        update({ groups: editing ? groups.map(g => g.name === editing ? group : g) : [...groups, group], active: group.name });
        setPanel(undefined);
      }}>
      <Input placeholder="分组名称，如动漫" maxLength={24} value={name} onChange={e => setName(e.target.value)} />
      {duplicate && <p>分组名称已存在</p>}
      <Select mode="multiple" className="w-full my-3" placeholder="选择已启用的源" optionFilterProp="label" value={keys} onChange={setKeys}
        options={sources.map(s => ({ label: s.name, value: s.key }))}/>
      {editing && <Button danger onClick={() => { update({ groups: groups.filter(g => g.name !== editing), active: '' }); setPanel(undefined); }}>删除分组</Button>}
    </Modal>
  </div>;
}

function RecentHistory() {
  const privacy = useAppStore(s => s.privacyMode);
  const rows = useLiveQuery(() => privacy ? [] : db.history.orderBy('timestamp').reverse().limit(10).toArray(), [privacy]);
  if (!rows?.length || privacy) return null;
  return <section className="shell py-3">
    <div className="flex justify-between mb-2"><h2 className="section-title">观看历史</h2><Link href="/history" className="text-sm text-muted">查看全部</Link></div>
    <div className="flex gap-3 overflow-x-auto scrollbar-thin pb-2">{rows.map(row =>
      <Link key={row.id} href={buildWatchUrl({ sourceKey: row.sourceKey, vodId: row.vodId, sourceUrl: row.sourceUrl, title: row.title, index: row.episodeIndex })}
        className="w-48 shrink-0 rounded-lg bg-card hover:bg-hover p-3">
        <div className="truncate text-sm">{row.title}</div><div className="mt-1 text-xs text-muted">第 {row.episodeIndex+1} 集 · {formatTime(row.playbackPosition)}</div>
      </Link>)}</div>
  </section>;
}

export function HomeSections({ onPick }: { onPick: (title: string) => void }) {
  const { order, hidden } = useHomePreferences();
  const recommendationsEnabled = useAppStore(s => s.doubanEnabled);
  return <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
    {order.filter(id => !hidden.includes(id)).map(id =>
      id === 'watchlist' ? <WatchlistSection key={id}/> : id === 'history' ? <RecentHistory key={id}/> :
      recommendationsEnabled && <RecommendSection key={id} className="!h-[65vh] min-h-80" onPick={onPick}/>)}
    <SiteFooter/>
  </div>;
}

export function QuickSearch() {
  const { verified } = useAuth();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!verified) return;
    function handle(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
      }
    }
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [verified]);
  return <Modal getContainer={() => document.fullscreenElement as HTMLElement || document.body} title="搜索影片" open={verified && open} footer={null} destroyOnHidden onCancel={() => setOpen(false)}
    afterOpenChange={visible => { if (visible) document.querySelector<HTMLInputElement>('#quick-search input')?.focus(); }}>
    <div id="quick-search"><PageSearchBar onSubmitSearch={() => setOpen(false)}/></div>
  </Modal>;
}
