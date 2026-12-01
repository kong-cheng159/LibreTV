import { createHash, randomBytes } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { libraryFetch, limitedText, scopedLibraryUrl } from './network';
import { libraryProgress, readLibraryProgress } from './store';
import type { LibraryConfig, LibraryItem, LibraryPage } from './types';

const CLIENT =
  'MediaBrowser Client="LibreTV", Device="LibreTV", DeviceId="libretv-library", Version="2.25.0"';
export function libraryHeaders(config: LibraryConfig): Record<string, string> {
  if (config.kind === 'webdav')
    return config.token
      ? { Authorization: `Bearer ${config.token}` }
      : config.username || config.password
        ? {
            Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`,
          }
        : {};
  return {
    'X-Emby-Authorization': CLIENT,
    ...(config.token ? { 'X-Emby-Token': config.token } : {}),
  };
}
export function digestAuthorization(
  challenge: string,
  username: string,
  password: string,
  method: string,
  url: URL
): string {
  const values: Record<string, string> = {};
  for (const match of challenge
    .replace(/^Digest\s+/i, '')
    .matchAll(/(\w+)=(?:"((?:\\.|[^"])*)"|([^,\s]+))/g))
    values[match[1].toLowerCase()] = (match[2] ?? match[3]).replace(
      /\\(.)/g,
      '$1'
    );
  const algorithm = (values.algorithm || 'MD5').toUpperCase();
  const hashName = {
    MD5: 'md5',
    'SHA-256': 'sha256',
    'SHA-512-256': 'sha512-256',
  }[algorithm.replace(/-SESS$/, '')];
  if (
    !hashName ||
    !values.nonce ||
    !values.realm ||
    (values.qop &&
      !values.qop
        .split(',')
        .map((s) => s.trim())
        .includes('auth'))
  )
    throw new Error('WebDAV 服务器要求的 Digest 认证方式暂不支持');
  const h = (s: string) => createHash(hashName).update(s).digest('hex');
  const cnonce = randomBytes(16).toString('hex');
  const uri = url.pathname + url.search;
  let ha1 = h(`${username}:${values.realm}:${password}`);
  if (algorithm.endsWith('-SESS')) ha1 = h(`${ha1}:${values.nonce}:${cnonce}`);
  const response = values.qop
    ? h(
        `${ha1}:${values.nonce}:00000001:${cnonce}:auth:${h(`${method}:${uri}`)}`
      )
    : h(`${ha1}:${values.nonce}:${h(`${method}:${uri}`)}`);
  const quote = (v: string) => `"${v.replace(/["\\]/g, '\\$&')}"`;
  return (
    'Digest ' +
    Object.entries({
      username,
      realm: values.realm,
      nonce: values.nonce,
      uri,
      response,
      algorithm,
      ...(values.qop
        ? { qop: 'auth', nc: '00000001', cnonce }
        : algorithm.endsWith('-SESS')
          ? { cnonce }
          : {}),
      ...(values.opaque ? { opaque: values.opaque } : {}),
    })
      .map(
        ([k, v]) =>
          `${k}=${k === 'algorithm' || k === 'qop' || k === 'nc' ? v : quote(v)}`
      )
      .join(', ')
  );
}
export async function authenticatedFetch(
  config: LibraryConfig,
  input: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  } = {}
): Promise<Response> {
  const headers = { ...libraryHeaders(config), ...init.headers };
  let result = await libraryFetch(config, input, { ...init, headers });
  const challenge = result.headers.get('www-authenticate');
  if (
    result.status === 401 &&
    config.kind === 'webdav' &&
    challenge &&
    /^Digest /i.test(challenge)
  ) {
    await result.body?.cancel();
    headers.Authorization = digestAuthorization(
      challenge,
      config.username,
      config.password,
      init.method || 'GET',
      scopedLibraryUrl(config, input)
    );
    result = await libraryFetch(config, input, { ...init, headers });
  }
  return result;
}
export async function serverJson(
  config: LibraryConfig,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<Record<string, unknown>> {
  const response = await authenticatedFetch(config, path, {
    method: init.method,
    signal: init.signal,
    ...(init.body !== undefined
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(init.body),
        }
      : {}),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      response.status === 401 || response.status === 403
        ? '媒体服务器拒绝授权，请重新连接媒体库'
        : `媒体服务器请求失败（${response.status}）`
    );
  }
  const text = await limitedText(response);
  return text ? JSON.parse(text) : {};
}
export async function connectLibrary(
  config: LibraryConfig
): Promise<LibraryConfig> {
  if (config.kind === 'webdav') {
    await browseLibrary(config, '', '', 0);
    return config;
  }
  const auth = await serverJson(config, 'Users/AuthenticateByName', {
    method: 'POST',
    body: { Username: config.username, Pw: config.password },
  });
  const user = auth.User as Record<string, unknown> | undefined;
  if (typeof auth.AccessToken !== 'string' || typeof user?.Id !== 'string')
    throw new Error('媒体服务器未返回有效的登录凭据');
  return { ...config, password: '', token: auth.AccessToken, userId: user.Id };
}
export function webdavPath(config: LibraryConfig, id: string): URL {
  const path = id ? Buffer.from(id, 'base64url').toString('utf8') : '';
  if (id && Buffer.from(path).toString('base64url') !== id)
    throw new Error('目录标识无效');
  return scopedLibraryUrl(config, new URL(path, config.baseUrl).href);
}
function davId(config: LibraryConfig, url: URL) {
  return Buffer.from(
    url.pathname.slice(new URL(config.baseUrl).pathname.length)
  ).toString('base64url');
}
type DavNode = Record<string, unknown>;
const array = (v: unknown): DavNode[] =>
  (Array.isArray(v) ? v : v ? [v] : []).filter(
    (x): x is DavNode => !!x && typeof x === 'object'
  );
export function parseDavItems(
  config: LibraryConfig,
  directory: URL,
  xml: string
): LibraryItem[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('WebDAV 响应含有不支持的 XML 声明');
  const parsed = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: true,
    parseTagValue: false,
  }).parse(xml);
  const entries = array(parsed.multistatus?.response);
  if (entries.length > 10000) throw new Error('目录条目超过 10000，请拆分目录');
  const items: LibraryItem[] = [];
  for (const entry of entries) {
    if (typeof entry.href !== 'string') continue;
    let url: URL;
    try {
      url = scopedLibraryUrl(config, new URL(entry.href, directory).href);
    } catch {
      continue;
    }
    if (
      url.pathname.replace(/\/$/, '') === directory.pathname.replace(/\/$/, '')
    )
      continue;
    const remaining = url.pathname
      .slice(directory.pathname.length)
      .replace(/\/$/, '');
    if (
      !url.pathname.startsWith(directory.pathname) ||
      !remaining ||
      remaining.includes('/')
    )
      continue;
    const props = array(entry.propstat).find(
      (part) => typeof part.status === 'string' && /\s2\d\d\s/.test(part.status)
    )?.prop as DavNode | undefined;
    if (!props) continue;
    const folder =
      !!props.resourcetype &&
      typeof props.resourcetype === 'object' &&
      'collection' in props.resourcetype;
    if (
      !folder &&
      !/\.(mp4|m4v|mkv|webm|mov|avi|ts|m2ts|mpeg|mpg|m3u8)$/i.test(
        decodeURIComponent(url.pathname)
      )
    )
      continue;
    const id = davId(config, url);
    items.push({
      id,
      title: String(props.displayname || decodeURIComponent(remaining)),
      folder,
      type: folder ? 'folder' : 'file',
    });
  }
  return items.sort(
    (a, b) =>
      Number(b.folder) - Number(a.folder) ||
      a.title.localeCompare(b.title, 'zh-CN', { numeric: true })
  );
}
export function serverItem(
  config: LibraryConfig,
  value: Record<string, unknown>
): LibraryItem {
  const data = value.UserData as Record<string, unknown> | undefined;
  const id = String(value.Id);
  return {
    id,
    title: String(value.Name || '未命名'),
    folder: value.IsFolder === true,
    type: String(value.Type || ''),
    image:
      value.ImageTags &&
      typeof value.ImageTags === 'object' &&
      'Primary' in value.ImageTags
        ? `/api/libraries/${config.id}/image?item=${encodeURIComponent(id)}`
        : undefined,
    year:
      typeof value.ProductionYear === 'number'
        ? value.ProductionYear
        : undefined,
    duration:
      typeof value.RunTimeTicks === 'number'
        ? value.RunTimeTicks / 1e7
        : undefined,
    position:
      typeof data?.PlaybackPositionTicks === 'number'
        ? data.PlaybackPositionTicks / 1e7
        : 0,
    favorite: data?.IsFavorite === true,
  };
}
const directories = new Map<string, { at: number; items: LibraryItem[] }>();
export async function browseLibrary(
  config: LibraryConfig,
  parent: string,
  search: string,
  start: number,
  signal?: AbortSignal,
  view = 'all',
  refresh = false
): Promise<LibraryPage> {
  if (config.kind === 'webdav') {
    const directory = webdavPath(config, parent);
    if (!directory.pathname.endsWith('/')) directory.pathname += '/';
    const key = `${config.id}:${directory.href}`;
    const cached = directories.get(key);
    let metadata: LibraryItem[];
    if (config.id && cached && Date.now() - cached.at < 300000 && !refresh)
      metadata = cached.items;
    else {
      const response = await authenticatedFetch(config, directory.href, {
        method: 'PROPFIND',
        signal,
        headers: {
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`WebDAV 目录读取失败（${response.status}）`);
      }
      metadata = parseDavItems(config, directory, await limitedText(response));
      if (config.id) {
        if (directories.size >= 16)
          directories.delete(directories.keys().next().value!);
        directories.set(key, { at: Date.now(), items: metadata });
      }
    }
    const progress = config.id ? libraryProgress(config.id) : new Map();
    const items = metadata
      .map((item) => ({ ...item, ...progress.get(item.id) }))
      .filter(
        (item) =>
          item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()) &&
          (view !== 'resume' || (item.position || 0) > 0)
      );
    return {
      items: items.slice(start, start + 60),
      total: items.length,
      start,
      parent,
    };
  }
  const query = new URLSearchParams({
    UserId: config.userId!,
    StartIndex: String(start),
    Limit: '60',
    Fields: 'PrimaryImageAspectRatio,MediaSources',
    EnableUserData: 'true',
    SortBy: 'SortName',
    SortOrder: 'Ascending',
  });
  if (parent) query.set('ParentId', parent);
  if (search) {
    query.set('SearchTerm', search);
    query.set('Recursive', 'true');
  }
  if (view === 'favorites') {
    query.set('Filters', 'IsFavorite');
    query.set('Recursive', 'true');
  }
  const data = await serverJson(
    config,
    `Users/${encodeURIComponent(config.userId!)}/Items${view === 'resume' ? '/Resume' : ''}?${query}`,
    { signal }
  );
  return {
    items: array(data.Items).map((item) => serverItem(config, item)),
    total: Number(data.TotalRecordCount || 0),
    start,
    parent,
  };
}
export async function libraryItem(
  config: LibraryConfig,
  id: string
): Promise<LibraryItem> {
  if (config.kind !== 'webdav')
    return serverItem(
      config,
      await serverJson(
        config,
        `Users/${encodeURIComponent(config.userId!)}/Items/${encodeURIComponent(id)}`
      )
    );
  const url = webdavPath(config, id);
  if (
    url.pathname.endsWith('/') ||
    !/\.(mp4|m4v|mkv|webm|mov|avi|ts|m2ts|mpeg|mpg|m3u8)$/i.test(url.pathname)
  )
    throw new Error('请选择视频文件');
  const progress = readLibraryProgress(config.id, id);
  return {
    id,
    title: decodeURIComponent(url.pathname.split('/').at(-1)!),
    folder: false,
    type: 'file',
    ...progress,
  };
}
