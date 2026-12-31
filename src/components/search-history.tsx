'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addSearchHistory, clearSearchHistory, db, removeSearchHistory, restoreSearchHistory } from '@/lib/db';
import { cn } from '@/lib/utils';
import { useToast } from './toast';
import { Icon } from './icon';
import { useAppStore, resolveSource, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { api } from '@/lib/client-api';
import { useHomePreferences } from '@/lib/home-preferences';
import { validateSourceUrl } from '@/lib/utils';

/** 下拉最多展示条数，与 db 层 MAX_SEARCH_HISTORY 保持一致 */
const HISTORY_LIMIT = 10;

/**
 * 「最近搜索」下拉的交互逻辑：聚焦展开、输入时按关键字过滤（浏览器地址栏式交互）。
 * 首页搜索框与顶栏搜索框共用本 hook 与下方 SearchHistoryDropdown，避免两处实现分叉。
 */
export function useSearchHistory(input: string) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  /** 键盘高亮项下标，-1 表示未选中 */
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  const history = useQuery({
    queryKey: ['searchHistory'],
    queryFn: () => db.searchHistory.orderBy('timestamp').reverse().limit(HISTORY_LIMIT).toArray(),
  });

  const group = useHomePreferences(s => s.groups.find(g => g.name === s.active));
  const selected = useAppStore(s => s.selectedKeys);
  const privacy = useAppStore(s => s.privacyMode);
  const filterAdult = useAppStore(s => s.yellowFilter);
  const keyword = input.trim();
  const [term, setTerm] = useState('');
  useEffect(() => {
    if (!open || !keyword) return;
    const timer = window.setTimeout(() => setTerm(keyword), 420);
    return () => window.clearTimeout(timer);
  }, [open, keyword]);
  const suggestions = useQuery({
    queryKey: ['suggest', term, selected, group?.keys, filterAdult],
    enabled: open && !privacy && !!keyword && keyword === term,
    staleTime: 60000, retry: false,
    queryFn: async ({ signal }) => {
      const state = useAppStore.getState();
      const sources = selected.filter(key => (!group || group.keys.includes(key)) &&
        !isSourceDisabled(state, key) && !isInDisabledSubscription(state, key))
        .map(key => resolveSource(state, key))
        .filter((s): s is NonNullable<typeof s> => !!s && validateSourceUrl(s.url) && (!filterAdult || !s.isAdult))
        .slice(0, 3);
      if (!sources.length) return [];
      const response = await api.search(term, sources, filterAdult, { signal });
      return [...new Set(response.list.map(item => item.name.trim()).filter(name =>
        name.toLowerCase().includes(term.toLowerCase())))].slice(0, 6);
    },
  });
  const matches = useMemo(() => {
    if (privacy) return [];
    const recent = (history.data ?? []).filter(h => h.text.toLowerCase().includes(keyword.toLowerCase()));
    const names = term === keyword ? suggestions.data ?? [] : [];
    return [...recent, ...names.filter(name => !recent.some(h => h.text === name))
      .map(text => ({ text, suggestion: true }))];
  }, [history.data, keyword, term, suggestions.data, privacy]);

  // 唯一命中项与输入内容完全一致时不展开：否则会盖住用户刚敲进去的内容
  const hasSuggestions = matches.length > 0 && !(matches.length === 1 && matches[0].text === input.trim());
  const visible = open && hasSuggestions;

  // 点按下拉之外的任意位置收起
  useEffect(() => {
    if (!visible) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [visible]);

  const close = () => {
    setOpen(false);
    setActiveIndex(-1);
  };

  /** 记录一次搜索；顺带刷新下拉数据（历史也会在播放页被写入） */
  const record = (text: string) => {
    if (useAppStore.getState().privacyMode) return;
    addSearchHistory(text)
      .then(() => history.refetch())
      .catch(() => {});
  };

  const remove = (text: string) => {
    setActiveIndex(-1);
    removeSearchHistory(text).then(() => history.refetch());
  };

  const clearAll = async () => {
    const snapshot = history.data ?? [];
    if (snapshot.length === 0) return;
    close();
    await clearSearchHistory();
    await history.refetch();
    // 轻量破坏性操作：给一次撤销机会，不打断式弹确认
    toast('已清空搜索记录', 'info', {
      action: {
        label: '撤销',
        onClick: () => {
          restoreSearchHistory(snapshot).then(() => history.refetch());
        },
      },
    });
  };

  const onFocus = () => {
    setOpen(true);
    history.refetch();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, onPick: (text: string) => void) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (!visible) {
      if (e.key === 'ArrowDown' && hasSuggestions) {
        e.preventDefault();
        setOpen(true);
        setActiveIndex(0);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? matches.length - 1 : i - 1));
    } else if (e.key === 'Enter' && matches[activeIndex]) {
      // 有高亮项时 Enter 采用该条历史，不再提交输入框原文
      e.preventDefault();
      onPick(matches[activeIndex].text);
    }
  };

  return {
    visible,
    matches,
    activeIndex,
    containerRef,
    close,
    record,
    remove,
    clearAll,
    onFocus,
    onKeyDown,
    /** 输入变化时清掉键盘高亮，避免指向已过滤掉的项 */
    resetActive: () => {
      setActiveIndex(-1);
      setOpen(true);
    },
  };
}

/**
 * 最近搜索浮层：紧贴输入框下方，与输入框「拼成同一个面板」。
 * - 不留间隙、不画上边框、上角为直角：上圆角与上边框由输入框容器补齐，
 *   因此接缝处既不会出现缝隙，也不会出现双线；
 * - 外框取 accent 色，与输入框的聚焦边框同色，避免拼接处「上半蓝、下半灰」断色；
 * - 左右内边距与输入框文字（pl-4）对齐，使下拉文字与输入内容在同一条竖线上；
 * - 作为浮层不占文档流，出现/消失不会引起下方内容跳动。
 */
export function SearchHistoryDropdown({
  id,
  matches,
  activeIndex,
  onPick,
  onRemove,
  onClearAll,
}: {
  /** 同时作为 listbox 的 id 前缀：外部输入框用 aria-controls 指向它 */
  id: string;
  matches: { text: string; suggestion?: boolean }[];
  activeIndex: number;
  onPick: (text: string) => void;
  onRemove: (text: string) => void;
  onClearAll: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const option = list?.children[activeIndex];
    if (!list || !option) return;
    const bounds = list.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
    else if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top;
  }, [activeIndex]);

  return (
    <div
      className={cn(
        'absolute left-0 right-0 top-full z-40 overflow-hidden text-left',
        'rounded-b-xl border-x border-b border-accent bg-surface-raised shadow-2xl animate-fade-in'
      )}
    >
      <div className="flex items-center justify-between pl-4 pr-2 py-2 border-b border-line">
        <span className="flex items-center gap-1.5 text-xs text-faint">
          <Icon name="clock" className="w-3.5 h-3.5" />
          {matches.some(m => m.suggestion) ? '搜索建议' : '最近搜索'}
        </span>
        {matches.some(m => !m.suggestion) && <button
          type="button"
          className="px-2 py-1 rounded-md text-xs text-faint hover:text-danger hover:bg-hover transition-colors"
          onClick={onClearAll}
        >
          清空历史
        </button>}
      </div>
      <ul
        ref={listRef}
        id={id}
        role="listbox"
        aria-label="搜索建议"
        className="max-h-[min(70vh,400px)] overflow-y-auto scrollbar-thin py-1"
      >
        {matches.map((h, i) => (
          <li
            key={h.text}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === activeIndex}
            className={cn('flex items-center hover:bg-hover', i === activeIndex && 'bg-hover')}
          >
            <button
              type="button"
              className="flex-1 min-w-0 pl-4 pr-2 py-2.5 text-left text-sm text-content truncate"
              onClick={() => onPick(h.text)}
            >
              {h.text}
            </button>
            {h.suggestion ? <span className="text-xs text-muted mr-4">影片</span> : <button
              type="button"
              className="shrink-0 p-1.5 mr-2 rounded-md text-faint hover:text-danger hover:bg-chip transition-colors"
              aria-label={`删除搜索记录 ${h.text}`}
              onClick={() => onRemove(h.text)}
            >
              <Icon name="close" className="w-3.5 h-3.5" />
            </button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
