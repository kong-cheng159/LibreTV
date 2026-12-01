'use client';
import { useEffect } from 'react';
import { useAuth } from './auth';
import { useAppStore } from '@/lib/store';
import { refreshWatchlistUpdates } from '@/lib/watchlist-sync';

export function WatchlistUpdater() {
  const { verified } = useAuth();
  const privacyMode = useAppStore((state) => state.privacyMode);
  const sourceVersion = useAppStore((state) => [...state.selectedKeys, ...state.envSources.map((source) => source.url), ...state.customAPIs.map((source) => source.url)].join('|'));
  useEffect(() => {
    if (!verified || privacyMode) return;
    const refresh = () => { if (document.visibilityState === 'visible') void refreshWatchlistUpdates().catch(() => {}); };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [verified, privacyMode, sourceVersion]);
  return null;
}
