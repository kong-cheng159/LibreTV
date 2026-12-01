import { guardRequest } from '../api-guard';
import {
  authenticatedFetch,
  browseLibrary,
  connectLibrary,
  libraryItem,
  serverJson,
} from './adapters';
import { normalizeLibraryUrl } from './network';
import {
  createLibraryPlayback,
  reportLibraryProgress,
  streamLibraryResource,
} from './playback';
import {
  deleteLibrary,
  libraryById,
  listLibraries,
  saveLibrary,
} from './store';
import type { LibraryConfig } from './types';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
async function readBody(req: Request): Promise<Record<string, unknown>> {
  const reader = req.body?.getReader();
  if (!reader) return {};
  let size = 0;
  const parts: Uint8Array[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > 16384) {
      await reader.cancel();
      throw new Error('请求内容过大');
    }
    parts.push(next.value);
  }
  return JSON.parse(Buffer.concat(parts).toString());
}
export async function handleLibraryRequest(req: Request): Promise<Response> {
  const denied = guardRequest(req);
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    if (req.headers.get('host')) url.host = req.headers.get('host')!;
    if (req.headers.get('x-forwarded-proto') === 'https')
      url.protocol = 'https:';
    if (
      req.method !== 'GET' &&
      req.headers.get('origin') &&
      req.headers.get('origin') !== url.origin
    )
      return json({ error: '跨站请求被拒绝' }, 403);
    const parts = url.pathname
      .slice('/api/libraries'.length)
      .split('/')
      .filter(Boolean);
    const [id, action] = parts;
    if (!id) {
      if (req.method === 'GET') return json({ libraries: listLibraries() });
      if (req.method !== 'POST') return json({ error: '操作无效' }, 405);
      const data = await readBody(req);
      if (!['webdav', 'jellyfin', 'emby'].includes(String(data.kind)))
        throw new Error('请选择媒体库类型');
      if (
        typeof data.name !== 'string' ||
        !data.name.trim() ||
        data.name.length > 80 ||
        typeof data.baseUrl !== 'string'
      )
        throw new Error('请填写名称和服务器地址');
      const config: LibraryConfig = {
        id: '',
        name: data.name.trim(),
        kind: data.kind as LibraryConfig['kind'],
        baseUrl: normalizeLibraryUrl(data.baseUrl),
        allowPrivate: data.allowPrivate === true,
        username:
          typeof data.username === 'string' ? data.username.slice(0, 500) : '',
        password:
          typeof data.password === 'string' ? data.password.slice(0, 2000) : '',
        ...(data.kind === 'webdav' &&
        typeof data.token === 'string' &&
        data.token
          ? { token: data.token.slice(0, 4000) }
          : {}),
      };
      return json({ library: saveLibrary(await connectLibrary(config)) });
    }
    if (!action && req.method === 'DELETE') {
      deleteLibrary(id);
      return json({ success: true });
    }
    const config = libraryById(id);
    const item = url.searchParams.get('item') || '';
    if (action === 'browse' && req.method === 'GET') {
      const start = Number(url.searchParams.get('start') || 0);
      if (!Number.isSafeInteger(start) || start < 0 || start > 1e6)
        throw new Error('分页参数无效');
      return json(
        await browseLibrary(
          config,
          url.searchParams.get('parent') || '',
          (url.searchParams.get('search') || '').slice(0, 200),
          start,
          req.signal,
          url.searchParams.get('view') || 'all',
          url.searchParams.get('refresh') === '1'
        )
      );
    }
    if (action === 'item' && req.method === 'GET')
      return json(await libraryItem(config, item));
    if (action === 'playback' && req.method === 'POST') {
      const data = await readBody(req);
      return json(
        await createLibraryPlayback(
          config,
          String(data.item || ''),
          data.transcode === true
        )
      );
    }
    if (action === 'stream' && req.method === 'GET' && parts.length === 4)
      return await streamLibraryResource(req, id, parts[2], parts[3]);
    if (action === 'progress' && req.method === 'POST') {
      const data = await readBody(req);
      await reportLibraryProgress(
        id,
        String(data.session || ''),
        Number(data.position),
        Number(data.duration),
        data.stopped === true
      );
      return json({ success: true });
    }
    if (
      action === 'favorite' &&
      req.method === 'POST' &&
      config.kind !== 'webdav'
    ) {
      const data = await readBody(req);
      await serverJson(
        config,
        `Users/${encodeURIComponent(config.userId!)}/FavoriteItems/${encodeURIComponent(String(data.item || ''))}`,
        { method: data.favorite === true ? 'POST' : 'DELETE' }
      );
      return json({ success: true });
    }
    if (
      action === 'image' &&
      req.method === 'GET' &&
      config.kind !== 'webdav'
    ) {
      const response = await authenticatedFetch(
        config,
        `Items/${encodeURIComponent(item)}/Images/Primary?maxWidth=400&quality=85`,
        { signal: req.signal }
      );
      if (
        !response.ok ||
        !/^image\/(jpeg|png|webp|avif)/i.test(
          response.headers.get('content-type') || ''
        )
      ) {
        await response.body?.cancel();
        return new Response(null, { status: 404 });
      }
      return new Response(response.body, {
        headers: {
          'Content-Type': response.headers.get('content-type')!,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return json({ error: '接口不存在' }, 404);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : '媒体库操作失败' },
      400
    );
  }
}
