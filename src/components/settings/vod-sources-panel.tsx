'use client';

import { SitePolicy } from '../source-maintenance';
import { endpoint, usePolicies, playRate } from '@/lib/source-policy';
import { api } from '@/lib/client-api';
import { isSourceDisabled, useAppStore } from '@/lib/store';
import type { SourceConfig } from '@/lib/types';
import { cn, validateSourceUrl } from '@/lib/utils';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Switch } from 'antd';
import { Icon } from '../icon';
import {
  HealthBadge,
  SearchInput,
  TestBadge,
  useSourceTests,
  type TestState,
} from '../settings-shared';
import { EmptyState } from '../states';
import { useToast } from '../toast';
import { useSourceProbe } from '../use-source-probe';

type VodFilter = 'all' | 'enabled' | 'disabled' | 'healthy' | 'sub' | 'manual';
const VOD_FILTERS: { id: VodFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'enabled', label: '已启用' },
  { id: 'disabled', label: '已停用' },
  { id: 'sub', label: '来自订阅' },
  { id: 'manual', label: '手动添加' },
];
export function VodSourcesPanel() {
  const store = useAppStore();
  const { toast } = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<VodFilter>('all');
  const { tests, runTest } = useSourceTests();
  const { progress, probe, cancel, isProbing, concurrency } = useSourceProbe();

  const envKeys = useMemo(
    () => new Set(store.envSources.map((s) => s.key)),
    [store.envSources]
  );
  const all = useMemo(
    () => [...store.envSources, ...store.customAPIs],
    [store.envSources, store.customAPIs]
  );

  const [sort, setSort] = useState('');
  const {minutes, sites} = usePolicies();
  const duplicates = useMemo(() => {
    const seen = new Set<string>(), repeated = new Set<string>();
    for (const s of all) {
      const key = endpoint(s.url);
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
    return repeated;
  }, [all]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((s) => {
      if (sort === 'duplicate' && !duplicates.has(endpoint(s.url))) return false;
      const fromSub = s.key.startsWith('sub_');
      // 已启用 = 勾选中且当前未被自动停用（即真正在参与搜索的源）
      if (
        filter === 'enabled' &&
        !(store.selectedKeys.includes(s.key) && !isSourceDisabled(store, s.key))
      )
        return false;
      if (filter === 'disabled' && !isSourceDisabled(store, s.key))
        return false;
      if (filter === 'healthy' && !store.sourceHealth[s.key]?.ok) return false;
      if (filter === 'sub' && !fromSub) return false;
      // 手动添加 = 既非订阅导入、也非部署者预置
      if (filter === 'manual' && (fromSub || envKeys.has(s.key))) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) || s.url.toLowerCase().includes(q)
      );
    }).sort((a,b) => {
      const score = (s: typeof a) => {
        const h = store.sourceHealth[s.key];
        if (sort === 'speed') return h?.ok && h.ms != null ? -h.ms : -Infinity;
        if (sort === 'health') return h?.attempts ? (h.successes??0)/h.attempts : h ? Number(h.ok) : -1;
        if (sort === 'play') return sites[endpoint(s.url)] ? playRate(s.url) : -1;
        return 0;
      };
      return score(b)-score(a);
    });
  }, [all, query, filter, store, envKeys, sort, duplicates, sites]);
  const removable = filtered.filter(s => !envKeys.has(s.key) && !s.key.startsWith('sub_'));

  const visibleKeys = filtered.map((s) => s.key);
  const allSelected =
    visibleKeys.length > 0 &&
    visibleKeys.every((k) => store.selectedKeys.includes(k));

  const toggleAll = () => {
    if (allSelected) {
      store.setSelectedKeys(
        store.selectedKeys.filter((k) => !visibleKeys.includes(k))
      );
      return;
    }
    // 成人过滤开启时成人源不可勾选，与行内复选框保持一致
    const eligible = filtered
      .filter((s) => !(s.isAdult && store.yellowFilter))
      .map((s) => s.key);
    const skipped = filtered.length - eligible.length;
    store.setSelectedKeys([...new Set([...store.selectedKeys, ...eligible])]);
    if (skipped > 0)
      toast(
        `已启用 ${eligible.length} 个；${skipped} 个成人源因过滤开启被跳过`,
        'info'
      );
  };

  const runAll = async () => {
    if (isProbing) {
      cancel();
      return;
    }
    const result = await probe(
      filtered.map((s) => ({ key: s.key, url: s.url }))
    );
    if (!result) return; // 被取消则无汇总
    toast(
      `测活完成：${result.ok}/${result.total} 个可用`,
      result.ok === result.total ? 'success' : 'info'
    );
  };

  /** 一键恢复被自动停用的源（仅「已停用」筛选下提供） */
  const restoreAll = () => {
    const keys = filtered
      .filter((s) => isSourceDisabled(store, s.key))
      .map((s) => s.key);
    if (keys.length === 0) return;
    keys.forEach((k) => useAppStore.getState().clearSourceHealth(k));
    toast(`已恢复 ${keys.length} 个源`, 'success');
  };

  const empty = store.envSources.length === 0 && store.customAPIs.length === 0;

  const enabledCount = all.filter((s) =>
    store.selectedKeys.includes(s.key)
  ).length;
  const disabledCount = all.filter((s) => isSourceDisabled(store, s.key)).length;
  const healthyCount = all.filter((s) => store.sourceHealth?.[s.key]?.ok).length;

  return (
    <section className="h-full min-h-0 flex flex-col overflow-hidden">
      <div className="shrink-0 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-content tracking-tight">
              点播源
            </h3>
            {!empty && (
              <p className="mt-1 text-xs text-faint tabular-nums">
                共 {all.length} 个 · 已启用 {enabledCount}
                {filtered.length !== all.length &&
                  ` · 筛选显示 ${filtered.length}`}
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn-gradient inline-flex items-center justify-center gap-1.5 text-[13px] font-medium px-4 py-2 rounded-[10px] shrink-0 self-start sm:self-auto"
            onClick={() => setEditing('__new__')}
          >
            <Icon name="plus" className="w-3.5 h-3.5" />
            添加 API
          </button>
        </div>

        {!empty && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              ['全部源', all.length, 'all'],
              ['已启用', enabledCount, 'enabled'],
              ['可用', healthyCount, 'healthy'],
              ['异常/停用', disabledCount, 'disabled'],
            ].map(([label, value, id]) => (
              <button key={id} type="button" onClick={() => setFilter(id as VodFilter)} className={cn('rounded-xl border px-3 py-2 text-left transition-colors', filter === id ? 'border-accent/40 bg-accent/10' : 'border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.06]')}>
                <div className="text-[11px] text-faint">{label}</div>
                <div className="mt-0.5 text-lg font-semibold text-content tabular-nums">{value}</div>
              </button>
            ))}
          </div>
        )}

        <Modal open={editing === '__new__'} title="添加点播源" footer={null} onCancel={() => setEditing(null)} destroyOnHidden>
          <SourceForm modal visible onCancel={() => setEditing(null)} onSubmit={(data) => { store.addCustomApi(data); setEditing(null); }} />
        </Modal>

        {!empty && (
          <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3 sm:p-3.5 space-y-3">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索名称或地址"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <select aria-label="排序及查重" className="text-xs bg-surface" value={sort} onChange={e=>setSort(e.target.value)}>
                <option value="">默认顺序</option><option value="health">搜索可用率</option>
                <option value="speed">响应速度</option><option value="play">起播成功率</option>
                <option value="duplicate">重复地址（{duplicates.size}）</option>
              </select>
              <select aria-label="定时测活" className="text-xs bg-surface" value={minutes} onChange={e=>usePolicies.setState({minutes:Number(e.target.value)})}>
                <option value={0}>手动测活</option>
                {[15,30,60,180].map(n=><option key={n} value={n}>每 {n} 分钟测活</option>)}
              </select>
              {removable.length > 0 && <button className="btn-ghost text-xs" onClick={()=>{
                if (window.confirm('确认删除当前筛选下全部 '+removable.length+' 个手动源？\n'+removable.map(s=>s.name).join('、')))
                  removable.forEach(s=>store.removeCustomApi(s.key));
              }}>删除筛选内手动源 ({removable.length})</button>}
              {VOD_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-[12px] font-medium transition-colors',
                    filter === f.id
                      ? 'bg-accent/15 text-accent ring-1 ring-accent/25'
                      : 'text-muted hover:text-content hover:bg-white/[0.05]'
                  )}
                  onClick={() => setFilter(f.id)}
                  aria-pressed={filter === f.id}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-2.5 mt-0.5 border-t border-white/[0.05]">
              <button
                className="btn-ghost btn-sm"
                onClick={toggleAll}
                disabled={filtered.length === 0}
              >
                {allSelected ? '全部停用' : '全部启用'}
              </button>
              <button
                className="btn-ghost btn-sm"
                onClick={runAll}
                disabled={filtered.length === 0}
              >
                {isProbing ? '取消测活' : '批量测活'}
              </button>
              {filter === 'disabled' && (
                <button
                  className="btn-ghost btn-sm"
                  onClick={restoreAll}
                  disabled={filtered.length === 0}
                >
                  全部恢复
                </button>
              )}
            </div>
            {progress && (
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <div className="flex-1 h-1.5 bg-chip rounded-full overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-200"
                    style={{
                      width: `${Math.round((progress.done / progress.total) * 100)}%`,
                    }}
                  />
                </div>
                <span className="tabular-nums shrink-0">
                  {progress.done}/{progress.total} · 可用 {progress.ok}
                  {formatEta(
                    progress.done,
                    progress.total,
                    progress.startedAt
                  )}{' '}
                  · {concurrency} 路并发
                </span>
                <button className="btn-ghost btn-sm shrink-0" onClick={cancel}>
                  取消
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain scrollbar-thin mt-4">
        {empty && editing !== '__new__' ? (
          <EmptyState
            icon="link"
            title="还没有添加任何点播源"
            description="添加一个 Apple CMS 采集站 API 即可开始搜索影片；也可到「订阅与导入」一次导入点播源与直播源"
            action={
              <button
                className="btn-gradient text-sm font-medium px-4 py-2 rounded-[10px]"
                onClick={() => setEditing('__new__')}
              >
                添加第一个点播源
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState variant="plain" title="没有符合条件的源" />
        ) : (
          <ul className="space-y-2 pb-1">
            {filtered.map((source) => (
              <VodSourceRow
                key={source.key}
                api={source}
                isEnv={envKeys.has(source.key)}
                editing={editing === source.key}
                onEdit={setEditing}
                onCancelEdit={() => setEditing(null)}
                onUpdate={(data) => {
                  store.updateCustomApi(source.key, data);
                  setEditing(null);
                }}
                testState={tests[source.key]}
                onTest={() =>
                  runTest(source.key, async () => {
                    const r = await api.testSource(source.url);
                    useAppStore
                      .getState()
                      .recordSourceHealth([
                        {
                          sourceKey: source.key,
                          ok: r.ok,
                          ms: r.ms,
                          error: r.error,
                          list: [],
                        },
                      ]);
                    return r;
                  })
                }
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function formatEta(done: number, total: number, startedAt: number): string {
  if (done <= 0 || done >= total) return '';
  const elapsed = Date.now() - startedAt;
  const remainSec = Math.max(
    0,
    Math.round(((elapsed / done) * (total - done)) / 1000)
  );
  return remainSec > 0 ? ` · 约 ${remainSec}s` : '';
}

/** 单条点播源行：勾选 / 名称标签 / 健康度 / 探活 / 编辑删除（订阅源与预置源按来源限制操作） */
function VodSourceRow({
  api,
  isEnv,
  editing,
  onEdit,
  onCancelEdit,
  onUpdate,
  testState,
  onTest,
}: {
  api: SourceConfig;
  isEnv: boolean;
  editing: boolean;
  onEdit: (key: string) => void;
  onCancelEdit: () => void;
  onUpdate: (data: {
    name: string;
    url: string;
    detail?: string;
    isAdult?: boolean;
  }) => void;
  testState?: TestState;
  onTest: () => void;
}) {
  const selected = useAppStore((s) => s.selectedKeys.includes(api.key));
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const toast = useToast().toast;
  const fromSubscription = api.key.startsWith('sub_');
  const adultBlocked = !!api.isAdult && yellowFilter;

  const remove = () => {
    const snapshot = useAppStore.getState().removeCustomApi(api.key);
    if (!snapshot) return;
    // 轻操作：不做确认弹窗，给 6 秒撤销窗口
    toast(`已移除「${api.name}」`, 'info', {
      action: {
        label: '撤销',
        onClick: () => {
          const ok = useAppStore.getState().restoreCustomApi(snapshot);
          toast(
            ok ? '已恢复' : '恢复失败：该源位置已被重新占用',
            ok ? 'success' : 'warning'
          );
        },
      },
    });
  };

  return (
    <>
    <li
      className={cn(
        'group rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2.5 sm:px-3.5 sm:py-3',
        'transition-[background-color,border-color,opacity] duration-200',
        'hover:bg-white/[0.055] hover:border-white/[0.1]',
        // 未勾选 = 不参与搜索：整行淡显，长列表里才能一眼扫出哪些没启用
        !selected && 'opacity-55'
      )}
    >
      <div className="flex items-center gap-2.5 sm:gap-3">
        <Switch
          size="small"
          checked={selected}
          onChange={() => useAppStore.getState().toggleSourceSelected(api.key)}
          disabled={adultBlocked}
          title={
            adultBlocked
              ? '成人内容过滤开启中，需先关闭过滤才能启用此源'
              : undefined
          }
          aria-label={`选择 ${api.name}`}
        />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-content truncate flex items-center gap-1.5 flex-wrap">
            <span className="truncate">{api.name}</span>
            <SitePolicy url={api.url} id={api.key}/>
            {api.isAdult && (
              <span className="text-pink-400 text-[11px] shrink-0">(18+)</span>
            )}
            {isEnv && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-faint shrink-0">
                预置
              </span>
            )}
            {fromSubscription && (
              <span
                className="text-[10px] px-1.5 py-0.5 rounded-md bg-accent/12 text-accent shrink-0"
                title="来自数据源订阅，重新同步时此源的名称/地址会以订阅内容为准"
              >
                订阅
              </span>
            )}
          </div>
          <div className="text-[11px] sm:text-xs text-faint truncate mt-0.5 font-mono tracking-tight">
            {api.url}
          </div>
        </div>
        <HealthBadge sourceKey={api.key} />
        <TestBadge
          state={testState}
          onTest={onTest}
          title="测试可用性（搜索耗时与结果量）"
          badgeWhenOk={({ ms }) => `✓ ${ms}ms`}
        />
        {!isEnv &&
          (fromSubscription ? (
            // 订阅源由远端列表管理：编辑会被下次同步覆盖、删除会复活，故置为禁用态并说明去处
            <>
              <button
                className="rounded-md p-2 text-muted/30 cursor-not-allowed shrink-0"
                disabled
                aria-label="订阅源不可单独编辑"
                title="该源来自订阅，修改会在下次同步时被覆盖；请修改远端订阅后重新同步"
              >
                <Icon name="edit" className="w-4 h-4" />
              </button>
              <button
                className="rounded-md p-2 text-muted/30 cursor-not-allowed shrink-0"
                disabled
                aria-label="订阅源不可单独删除"
                title="该源来自订阅，单独删除会在下次同步时恢复；请到「订阅与导入」删除整个订阅"
              >
                <Icon name="trash" className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                className="rounded-md p-2 text-muted transition-colors hover:bg-hover hover:text-accent shrink-0"
                onClick={() => onEdit(api.key)}
                aria-label="编辑"
                title="编辑"
              >
                <Icon name="edit" className="w-4 h-4" />
              </button>
              <button
                className="rounded-md p-2 text-muted transition-colors hover:bg-hover hover:text-danger shrink-0"
                onClick={remove}
                aria-label="删除"
                title="移除（可在提示中撤销）"
              >
                <Icon name="trash" className="w-4 h-4" />
              </button>
            </>
          ))}
      </div>
    </li>
    <Modal open={editing} title={`编辑源：${api.name}`} footer={null} onCancel={onCancelEdit} destroyOnHidden>
      <SourceForm modal visible initial={api} onCancel={onCancelEdit} onSubmit={onUpdate} />
    </Modal>
    </>
  );
}

// —— 偏好设置面板 ——

function SourceForm({
  visible,
  modal = false,
  initial,
  onCancel,
  onSubmit,
}: {
  visible: boolean;
  modal?: boolean;
  initial?: {
    key: string;
    name: string;
    url: string;
    detail?: string;
    isAdult?: boolean;
  };
  onCancel: () => void;
  onSubmit: (data: {
    name: string;
    url: string;
    detail?: string;
    isAdult?: boolean;
  }) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [detail, setDetail] = useState(initial?.detail ?? '');
  const [isAdult, setIsAdult] = useState(initial?.isAdult ?? false);
  const { toast } = useToast();

  useEffect(() => {
    if (visible) {
      setName(initial?.name ?? '');
      setUrl(initial?.url ?? '');
      setDetail(initial?.detail ?? '');
      setIsAdult(initial?.isAdult ?? false);
    }
  }, [visible, initial]);

  if (!visible) return null;

  const submit = () => {
    const n = name.trim();
    const u = url.trim().replace(/\/+$/, '');
    if (!n || !u) {
      toast('请输入 API 名称和链接', 'warning');
      return;
    }
    if (!validateSourceUrl(u)) {
      toast('API 链接需以 http:// 或 https:// 开头', 'warning');
      return;
    }
    onSubmit({ name: n, url: u, detail: detail.trim() || undefined, isAdult });
  };

  return (
    <div className={cn('space-y-2 rounded-lg', modal ? 'p-2 sm:p-3' : 'border border-line p-3 bg-chip mb-2')}>
      <input
        className="input w-full"
        aria-label="点播源名称"
        placeholder="名称"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        className="input w-full"
        aria-label="API 地址"
        placeholder="API 地址，如 https://example.com/api.php/provide/vod"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <input
        className="input w-full"
        aria-label="详情页地址（可选）"
        placeholder="详情页地址（可选），如 https://example.com"
        value={detail}
        onChange={(e) => setDetail(e.target.value)}
      />
      <label className="flex items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-pink-500"
          checked={isAdult}
          onChange={(e) => setIsAdult(e.target.checked)}
        />
        标记为成人内容源（受成人过滤控制）
      </label>
      <div className="flex gap-2 justify-end">
        <button className="btn-ghost btn-sm" onClick={onCancel}>
          取消
        </button>
        <button className="btn-primary btn-sm" onClick={submit}>
          {initial ? '更新' : '添加'}
        </button>
      </div>
    </div>
  );
}
