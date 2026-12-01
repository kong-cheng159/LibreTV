'use client';
import { db } from '../db';
import { useAppStore } from '../store';
export async function libraryRequest<T>(
  path: string,
  data?: unknown,
  method = data === undefined ? 'GET' : 'POST',
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '媒体库请求失败');
  return value;
}
export async function cachedLibraryRequest<T>(
  path: string,
  signal?: AbortSignal
): Promise<{ data: T; cached: boolean }> {
  try {
    const data = await libraryRequest<T>(path, undefined, 'GET', signal);
    if (!useAppStore.getState().privacyMode)
      await (async () => {
        await db.libraryCache.put({ key: path, data, updatedAt: Date.now() });
        const count = await db.libraryCache.count();
        if (count > 200)
          await db.libraryCache.bulkDelete(
            await db.libraryCache
              .orderBy('updatedAt')
              .limit(count - 200)
              .primaryKeys()
          );
      })().catch(() => {});
    return { data, cached: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    const entry = useAppStore.getState().privacyMode
      ? undefined
      : await db.libraryCache.get(path).catch(() => undefined);
    if (!entry) throw error;
    return { data: entry.data as T, cached: true };
  }
}
