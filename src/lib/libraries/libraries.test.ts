import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { once } from 'node:events';
import { signSession } from '../auth';
import { getFamilyStore } from '../family/store';
import { gatewayPathAllowed } from '../family/gateway';
import { handleLibraryRequest } from './http';
import {
  decryptLibrary,
  encryptLibrary,
  libraryById,
  listLibraries,
} from './store';
import {
  normalizeLibraryUrl,
  permittedLibraryAddress,
  scopedLibraryUrl,
} from './network';
import { digestAuthorization, parseDavItems } from './adapters';
import { rewriteLibraryPlaylist } from './playback';
import type { LibraryConfig, LibraryPlayback } from './types';

let server: http.Server;
let base: string;
const received: {
  path: string;
  auth?: string;
  body: string;
  method: string;
}[] = [];
const davXml = (origin: string) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:response><d:href>/dav/movie.mp4</d:href><d:propstat><d:prop><d:displayname>电影 &amp; 收藏</d:displayname><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:response><d:href>${origin}/outside/secret.mp4</d:href><d:propstat><d:prop/><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
beforeEach(async () => {
  vi.stubEnv('PASSWORD', 'test-secret');
  vi.stubEnv('FAMILY_DB_PATH', ':memory:');
  received.length = 0;
  server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts).toString();
    const path = req.url!;
    received.push({
      path,
      auth:
        req.headers.authorization || String(req.headers['x-emby-token'] || ''),
      body,
      method: req.method!,
    });
    if (req.method === 'PROPFIND') {
      if (
        req.headers.authorization !==
        `Basic ${Buffer.from('user:pass').toString('base64')}`
      ) {
        res.writeHead(401).end();
        return;
      }
      res
        .writeHead(207, { 'Content-Type': 'application/xml' })
        .end(davXml(base));
      return;
    }
    if (path.includes('AuthenticateByName')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          AccessToken: 'server-only-token',
          User: { Id: 'user-id' },
        })
      );
      return;
    }
    if (path.includes('/master.m3u8')) {
      res
        .writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
        .end(
          '#EXTM3U\n#EXT-X-MAP:URI="init.mp4?api_key=server-only-token"\n#EXTINF:4,\n#EXT-X-BYTERANGE:3@2\nsegment.mp4?api_key=server-only-token\n#EXT-X-ENDLIST'
        );
      return;
    }
    if (path.startsWith('/dav/movie.mp4') || path.includes('/Videos/')) {
      if (req.headers.range) {
        res
          .writeHead(206, {
            'Content-Type': 'video/mp4',
            'Content-Range': 'bytes 2-4/6',
            'Accept-Ranges': 'bytes',
          })
          .end(Buffer.from([2, 3, 4]));
      } else
        res
          .writeHead(200, { 'Content-Type': 'video/mp4' })
          .end(Buffer.from([0, 1, 2, 3, 4, 5]));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (path.includes('PlaybackInfo'))
      res.end(
        JSON.stringify({
          MediaSources: [
            {
              Id: 'source-id',
              Container: 'mp4',
              TranscodingUrl:
                '/Videos/movie/master.m3u8?api_key=server-only-token',
            },
          ],
          PlaySessionId: 'play-id',
        })
      );
    else if (path.includes('/Items/movie'))
      res.end(
        JSON.stringify({
          Id: 'movie',
          Name: 'Test movie',
          RunTimeTicks: 120e7,
          UserData: { PlaybackPositionTicks: 30e7 },
        })
      );
    else if (path.includes('/Items'))
      res.end(
        JSON.stringify({
          Items: [
            {
              Id: 'movie',
              Name: 'Test movie',
              UserData: { IsFavorite: true },
              ImageTags: { Primary: 'image' },
            },
          ],
          TotalRecordCount: 1,
        })
      );
    else res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections();
  const globals = globalThis as unknown as Record<
    symbol,
    { close: () => void }
  >;
  const symbol = Symbol.for('libretv.family.store');
  globals[symbol]?.close();
  delete globals[symbol];
  vi.unstubAllEnvs();
});
const request = (
  path: string,
  data?: unknown,
  method = data === undefined ? 'GET' : 'POST'
) =>
  handleLibraryRequest(
    new Request(`http://localhost/api/libraries${path}`, {
      method,
      headers: {
        Cookie: `ltv_session=${signSession().token}`,
        Origin: 'http://localhost',
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
  );
async function add(kind = 'webdav') {
  const response = await request('', {
    name: 'Home',
    kind,
    baseUrl: `${base}${kind === 'webdav' ? '/dav/' : '/'}`,
    username: 'user',
    password: 'pass',
    allowPrivate: true,
  });
  const result = await response.json();
  expect(response.status).toBe(200);
  return result.library as LibraryConfig;
}

describe('external library access boundaries', () => {
  it('requires administrator login and blocks cross-site mutations', async () => {
    expect(
      (
        await handleLibraryRequest(
          new Request('http://localhost/api/libraries')
        )
      ).status
    ).toBe(401);
    expect(
      (
        await handleLibraryRequest(
          new Request('http://localhost/api/libraries', {
            method: 'POST',
            headers: {
              Cookie: `ltv_session=${signSession().token}`,
              Origin: 'https://other.example',
            },
          })
        )
      ).status
    ).toBe(403);
    expect(gatewayPathAllowed('/api/libraries', true, 'GET')).toBe(true);
    expect(gatewayPathAllowed('/api/libraries', true, 'POST')).toBe(false);
    expect(gatewayPathAllowed('/api/libraries/id', true, 'DELETE')).toBe(false);
    expect(gatewayPathAllowed('/api/libraries/id/playback', true, 'POST')).toBe(
      true
    );
    expect(
      gatewayPathAllowed('/api/libraries/id/stream/a/b', false, 'GET')
    ).toBe(false);
  });
  it('allows only registered roots and refuses metadata/private defaults', () => {
    const config = { baseUrl: 'https://nas.example/dav/' };
    expect(normalizeLibraryUrl('https://nas.example/dav')).toBe(config.baseUrl);
    for (const target of [
      'https://other.example/dav/a',
      '../private',
      '/dav/%2e%2e/private',
      '/dav/%5cprivate',
      'https://user:pass@nas.example/dav/a',
    ])
      expect(() => scopedLibraryUrl(config, target)).toThrow();
    expect(permittedLibraryAddress('192.168.1.2', false)).toBe(false);
    expect(permittedLibraryAddress('192.168.1.2', true)).toBe(true);
    expect(permittedLibraryAddress('169.254.169.254', true)).toBe(false);
    expect(permittedLibraryAddress('::ffff:169.254.169.254', true)).toBe(false);
    expect(permittedLibraryAddress('fe80::1', true)).toBe(false);
  });
  it('encrypts saved credentials, checks authentication tags, and hides secrets in lists', async () => {
    const info = await add();
    const config = libraryById(info.id);
    const encrypted = encryptLibrary(config);
    expect(encrypted).not.toContain('pass');
    expect(decryptLibrary(encrypted).password).toBe('pass');
    const damaged = Buffer.from(encrypted, 'base64');
    damaged[20] ^= 1;
    expect(() => decryptLibrary(damaged.toString('base64'))).toThrow('解密');
    const payload = String(
      getFamilyStore().db.prepare('SELECT payload FROM libraries').get()
        ?.payload
    );
    expect(payload).not.toContain('pass');
    expect(JSON.stringify(listLibraries())).not.toContain('password');
  });
});
describe('WebDAV library', () => {
  it('authenticates, decodes names, ignores escaped roots and streams exact byte ranges', async () => {
    const info = await add();
    const page = await (await request(`/${info.id}/browse`)).json();
    expect(page.items).toHaveLength(1);
    expect(page.items[0].title).toBe('电影 & 收藏');
    const play: LibraryPlayback = await (
      await request(`/${info.id}/playback`, { item: page.items[0].id })
    ).json();
    expect(play.url).not.toContain('pass');
    expect(play.url).not.toContain(base);
    const response = await handleLibraryRequest(
      new Request(`http://localhost${play.url}`, {
        headers: {
          Cookie: `ltv_session=${signSession().token}`,
          Range: 'bytes=2-4',
        },
      })
    );
    expect(response.status).toBe(206);
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      2, 3, 4,
    ]);
    expect(response.headers.get('content-range')).toBe('bytes 2-4/6');
    await request(`/${info.id}/progress`, {
      session: play.session,
      position: 35,
      duration: 120,
    });
    const next = await (
      await request(`/${info.id}/playback`, { item: page.items[0].id })
    ).json();
    expect(next.position).toBe(35);
    expect(
      (await request(`/${info.id}/stream/${play.session}/unregistered.mp4`))
        .status
    ).toBe(400);
    await request(`/${info.id}`, undefined, 'DELETE');
    expect((await request(`/${info.id}/browse`)).status).toBe(400);
  });
  it('rejects external XML declarations and supports Digest auth challenges', () => {
    const config = { id: '', baseUrl: `${base}/dav/` } as LibraryConfig;
    expect(() =>
      parseDavItems(
        config,
        new URL(config.baseUrl),
        '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///secret">]><a/>'
      )
    ).toThrow('XML');
    const auth = digestAuthorization(
      'Digest realm="test", nonce="abc", qop="auth,auth-int", algorithm=SHA-256',
      'u',
      'p',
      'PROPFIND',
      new URL(`${base}/dav/`)
    );
    expect(auth).toMatch(/^Digest /);
    expect(auth).toContain('qop=auth');
    expect(auth).toContain('uri="/dav/"');
  });
});
describe.each(['jellyfin', 'emby'])('%s library', (kind) => {
  it('proxies server transcoding playlists and byte-range resources without exposing access tokens', async () => {
    const info = await add(kind);
    const playback = await (
      await request(`/${info.id}/playback`, { item: 'movie', transcode: true })
    ).json();
    const route = playback.url.slice('/api/libraries'.length);
    const response = await request(route);
    expect(response.status).toBe(200);
    const playlist = await response.text();
    expect(playlist).toContain('#EXT-X-BYTERANGE:3@2');
    expect(playlist).not.toContain('server-only-token');
    expect(playlist).not.toContain(base);
    const segment = playlist
      .split('\n')
      .find((line) => line.startsWith('/api/'))!;
    const stream = await handleLibraryRequest(
      new Request(`http://localhost${segment}`, {
        headers: {
          Cookie: `ltv_session=${signSession().token}`,
          Range: 'bytes=2-4',
        },
      })
    );
    expect(stream.status).toBe(206);
    expect([...new Uint8Array(await stream.arrayBuffer())]).toEqual([2, 3, 4]);
    const upstream = received.find((entry) =>
      entry.path.includes('segment.mp4')
    );
    expect(upstream?.auth).toBe('server-only-token');
    expect(upstream?.path).not.toContain('api_key');
  });
  it('authenticates without exposing tokens, browses, plays and writes favorites/progress', async () => {
    const info = await add(kind);
    const list = await (await request('')).text();
    expect(list).not.toContain('server-only-token');
    expect(list).not.toContain('password');
    const page = await (
      await request(`/${info.id}/browse?search=Test&start=0`)
    ).json();
    expect(page.items[0]).toMatchObject({
      title: 'Test movie',
      favorite: true,
    });
    const playback = await (
      await request(`/${info.id}/playback`, { item: 'movie' })
    ).json();
    expect(playback.position).toBe(30);
    await request(`/${info.id}/progress`, {
      session: playback.session,
      position: 40,
      duration: 120,
      stopped: true,
    });
    await request(`/${info.id}/favorite`, { item: 'movie', favorite: false });
    expect(
      received.find((value) => value.path === '/Sessions/Playing/Stopped')?.body
    ).toContain('400000000');
    expect(
      received.find((value) => value.path.includes('FavoriteItems'))?.method
    ).toBe('DELETE');
    expect(
      received
        .filter((value) => value.path.includes('/Items?'))
        .every((value) => value.auth === 'server-only-token')
    ).toBe(true);
    expect(libraryById(info.id).password).toBe('');
  });
});
it('rewrites HLS variants, keys, maps and segments through opaque registered resources', () => {
  const targets: string[] = [];
  const text = rewriteLibraryPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-STREAM-INF:BANDWIDTH=100\nchild.m3u8\nseg.ts',
    'https://nas.example/video/master.m3u8',
    (url) => {
      targets.push(url);
      return `/resource/${targets.length}`;
    }
  );
  expect(targets).toHaveLength(4);
  expect(text).toContain('URI="/resource/1"');
  expect(text).not.toContain('nas.example');
});
