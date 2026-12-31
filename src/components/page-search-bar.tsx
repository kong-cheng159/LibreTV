'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SearchHistoryDropdown, useSearchHistory } from './search-history';
import { Icon } from './icon';
import { cn } from '@/lib/utils';

/** 页内轻量搜索条（直播等非首页场景），替代旧 Header 的 showSearch */
export function PageSearchBar({ className, onSubmitSearch }: { className?: string; onSubmitSearch?: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const searchHistory = useSearchHistory(query);

  const submitSearch = (text: string) => {
    const q = text.trim().slice(0, 100);
    if (!q) return;
    searchHistory.close();
    onSubmitSearch?.();
    router.push(`/?s=${encodeURIComponent(q)}`, { scroll: false });
    searchHistory.record(q);
  };

  return (
    <form
      className={cn('w-full max-w-xl', className)}
      onSubmit={(e) => {
        e.preventDefault();
        submitSearch(query);
      }}
    >
      <div ref={searchHistory.containerRef} className="relative" onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) searchHistory.close();
      }}>
        <div
          className={cn(
            'search-shell flex items-center gap-2 p-1.5',
            searchHistory.visible && 'rounded-b-none'
          )}
        >
          <div className="pl-2.5 text-muted flex items-center pointer-events-none">
            <Icon name="search" className="w-4 h-4" />
          </div>
          <input
            ref={inputRef}
            className="w-full bg-transparent border-none outline-none text-sm text-content placeholder:text-faint py-2 px-1"
            aria-label="搜索影片"
            placeholder="搜索影片..."
            value={query}
            maxLength={100}
            onChange={(e) => {
              setQuery(e.target.value);
              searchHistory.resetActive();
            }}
            onFocus={searchHistory.onFocus}
            onKeyDown={(e) => searchHistory.onKeyDown(e, (t) => {
              setQuery(t);
              submitSearch(t);
            })}
            role="combobox"
            aria-expanded={searchHistory.visible}
            aria-controls={onSubmitSearch ? 'quick-history' : 'page-search-history'}
            aria-activedescendant={searchHistory.visible && searchHistory.matches[searchHistory.activeIndex]
              ? `${onSubmitSearch ? 'quick-history' : 'page-search-history'}-${searchHistory.activeIndex}` : undefined}
            aria-autocomplete="list"
          />
          {query && (
            <button type="button" aria-label="清空搜索词" title="清空搜索词"
              className="shrink-0 p-1.5 rounded-full text-muted hover:text-content hover:bg-hover"
              onClick={() => {
                setQuery('');
                searchHistory.resetActive();
                inputRef.current?.focus();
              }}>
              <Icon name="close" className="w-3.5 h-3.5" />
            </button>
          )}
          <button type="submit" className="btn-gradient text-[13px] font-medium px-4 py-2 rounded-[10px] shrink-0">
            搜索
          </button>
        </div>
        {searchHistory.visible && (
          <SearchHistoryDropdown
            id={onSubmitSearch ? 'quick-history' : 'page-search-history'}
            matches={searchHistory.matches}
            activeIndex={searchHistory.activeIndex}
            onPick={(t) => {
              setQuery(t);
              submitSearch(t);
            }}
            onRemove={searchHistory.remove}
            onClearAll={searchHistory.clearAll}
          />
        )}
      </div>
    </form>
  );
}
