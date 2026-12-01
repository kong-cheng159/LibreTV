import { describe, expect, it, vi } from 'vitest';
import { checkWatchlistEntry, observeWatchlist, unreadEpisodes } from './watchlist-updates';
import type { WatchlistEntry } from './store';
import type { VideoDetail } from './types';
const entry: WatchlistEntry = { id: 'a_1', sourceKey: 'a', vodId: '1', title: '测试剧', totalEpisodes: 10, addedAt: 1 };
const sources = [{ key: 'a', name: 'A', url: 'https://a.example/api' }, { key: 'b', name: 'B', url: 'https://b.example/api' }];
const detail = (count: number): VideoDetail => ({ episodes: Array.from({ length: count }, () => 'https://video.example/v.m3u8'), videoInfo: { sourceKey: 'a', sourceName: 'A' } });
describe('watchlist observations', () => {
  it('migrates old counts and reports only genuinely new episodes', () => {
    const updated = observeWatchlist(entry, 12, 100);
    expect(unreadEpisodes(updated)).toBe(2);
    expect(updated.updatedAt).toBe(100);
    expect(unreadEpisodes(observeWatchlist(updated, 12, 200, true))).toBe(0);
  });
  it('establishes an unknown baseline without flagging all episodes as new', () => {
    expect(unreadEpisodes(observeWatchlist({ ...entry, totalEpisodes: undefined }, 12, 100))).toBe(0);
  });
  it('preserves unread count on repeated refresh and ignores invalid counts', () => {
    const updated = observeWatchlist(entry, 12, 100);
    expect(unreadEpisodes(observeWatchlist(updated, 12, 200))).toBe(2);
    expect(observeWatchlist(updated, 0, 300)).toBe(updated);
    expect(observeWatchlist(updated, NaN, 300)).toBe(updated);
  });
  it('does not manufacture updates when the upstream count shrinks', () => {
    expect(unreadEpisodes(observeWatchlist(entry, 5, 100))).toBe(0);
  });
});
describe('watchlist source checks', () => {
  it('checks the last successful source before attempting search', async () => {
    const api = { detail: vi.fn(async () => detail(12)), search: vi.fn() };
    const result = await checkWatchlistEntry({ ...entry, lastSuccessfulSourceKey: 'b', lastSuccessfulVodId: '2' }, sources, api, true, new AbortController().signal);
    expect(api.detail).toHaveBeenCalledWith('2', sources[1], expect.any(AbortSignal));
    expect(api.search).not.toHaveBeenCalled();
    expect(result.count).toBe(12);
  });
  it('falls back to an unambiguous exact-title candidate', async () => {
    const api = {
      detail: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(detail(13)),
      search: vi.fn(async () => ({ list: [{ sourceKey: 'b', sourceName: 'B', vodId: '2', name: entry.title }], failures: [] })),
    };
    const result = await checkWatchlistEntry(entry, sources, api, true, new AbortController().signal);
    expect(result.source.key).toBe('b');
    expect(result.vodId).toBe('2');
  });
  it('refuses ambiguous remakes and near-title matches', async () => {
    const api = {
      detail: vi.fn(async () => { throw new Error('offline'); }),
      search: vi.fn(async () => ({ list: [2, 3].map((id) => ({ sourceKey: 'b', sourceName: 'B', vodId: String(id), name: entry.title })), failures: [] })),
    };
    await expect(checkWatchlistEntry(entry, sources, api, true, new AbortController().signal)).rejects.toThrow('多个同名');
    api.search.mockResolvedValueOnce({ list: [{ sourceKey: 'b', sourceName: 'B', vodId: '4', name: `${entry.title}第二季` }], failures: [] });
    await expect(checkWatchlistEntry(entry, sources, api, true, new AbortController().signal)).rejects.toThrow('没有找到');
  });
  it('does not fall back after cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    const api = { detail: vi.fn(async () => { throw new Error('cancelled'); }), search: vi.fn() };
    await expect(checkWatchlistEntry(entry, sources, api, true, controller.signal)).rejects.toThrow();
    expect(api.search).not.toHaveBeenCalled();
  });
});
