import { randomUUID } from 'node:crypto';
import {
  authenticatedFetch,
  libraryItem,
  serverJson,
  webdavPath,
} from './adapters';
import { limitedText, scopedLibraryUrl } from './network';
import { libraryById, writeLibraryProgress } from './store';
import type { LibraryConfig, LibraryPlayback } from './types';

interface Ticket {
  id: string;
  library: string;
  item: string;
  created: number;
  resources: Map<string, string>;
  byUrl: Map<string, string>;
  sourceId?: string;
  playSessionId?: string;
  started: boolean;
  reporting?: Promise<void>;
}
const KEY = Symbol.for('libretv.library.playback');
const globals = globalThis as unknown as Record<symbol, Map<string, Ticket>>;
const tickets = (globals[KEY] ??= new Map());
function resource(
  ticket: Ticket,
  config: LibraryConfig,
  input: string
): string {
  const url = scopedLibraryUrl(config, input);
  url.searchParams.delete('api_key');
  url.searchParams.delete('AccessToken');
  const existing = ticket.byUrl.get(url.href);
  if (existing) return existing;
  if (ticket.resources.size >= 10000) throw new Error('播放列表资源数量过多');
  const extension = /\.([a-z0-9]{1,6})$/i.exec(url.pathname)?.[1] || 'bin';
  const id = `${randomUUID()}.${extension}`;
  ticket.resources.set(id, url.href);
  ticket.byUrl.set(url.href, id);
  return id;
}
export function rewriteLibraryPlaylist(
  text: string,
  base: string,
  register: (url: string) => string
): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith('#'))
        return line.replace(
          /URI="([^"]+)"/g,
          (_, value: string) => `URI="${register(new URL(value, base).href)}"`
        );
      if (!line.trim()) return line;
      return register(new URL(line.trim(), base).href);
    })
    .join('\n');
}
export async function createLibraryPlayback(
  config: LibraryConfig,
  itemId: string,
  transcode: boolean
): Promise<LibraryPlayback> {
  const item = await libraryItem(config, itemId);
  if (item.folder) throw new Error('请选择可播放的视频条目');
  let url: string;
  let sourceId: string | undefined;
  let playSessionId: string | undefined;
  if (config.kind === 'webdav') url = webdavPath(config, itemId).href;
  else {
    const playback = await serverJson(
      config,
      `Items/${encodeURIComponent(itemId)}/PlaybackInfo?UserId=${encodeURIComponent(config.userId!)}`,
      {
        method: 'POST',
        body: {
          UserId: config.userId,
          StartTimeTicks: Math.floor((item.position || 0) * 1e7),
          IsPlayback: true,
          AutoOpenLiveStream: true,
          EnableDirectPlay: !transcode,
          EnableDirectStream: !transcode,
          EnableTranscoding: true,
          MaxStreamingBitrate: 20000000,
          DeviceProfile: {
            Name: 'LibreTV Browser',
            MaxStreamingBitrate: 20000000,
            DirectPlayProfiles: [
              {
                Container: 'mp4,m4v,webm',
                Type: 'Video',
                VideoCodec: 'h264,vp8,vp9,av1',
                AudioCodec: 'aac,mp3,opus,vorbis',
              },
            ],
            TranscodingProfiles: [
              {
                Container: 'ts',
                Type: 'Video',
                VideoCodec: 'h264',
                AudioCodec: 'aac',
                Protocol: 'hls',
                Context: 'Streaming',
                MaxAudioChannels: '2',
                MinSegments: 2,
                BreakOnNonKeyFrames: true,
              },
            ],
          },
        },
      }
    );
    const sources = playback.MediaSources as
      Record<string, unknown>[] | undefined;
    const source = sources?.[0];
    if (!source) throw new Error('服务器没有返回可播放的媒体源');
    sourceId = String(source.Id || itemId);
    playSessionId =
      typeof playback.PlaySessionId === 'string'
        ? playback.PlaySessionId
        : undefined;
    if (transcode) {
      if (typeof source.TranscodingUrl !== 'string')
        throw new Error(
          '服务器未提供转码播放地址，请检查服务器转码权限和转码配置'
        );
      url = scopedLibraryUrl(config, source.TranscodingUrl).href;
    } else {
      const container =
        String(source.Container || 'mp4')
          .split(',')[0]
          .replace(/[^a-z0-9]/gi, '') || 'mp4';
      url = new URL(
        `Videos/${encodeURIComponent(itemId)}/stream.${container}?Static=true&MediaSourceId=${encodeURIComponent(sourceId)}`,
        config.baseUrl
      ).href;
    }
  }
  for (const [id, value] of tickets)
    if (Date.now() - value.created > 4 * 60 * 60 * 1000) tickets.delete(id);
  if (tickets.size >= 64) throw new Error('同时播放的媒体过多，请稍后重试');
  const ticket: Ticket = {
    id: randomUUID(),
    library: config.id,
    item: itemId,
    created: Date.now(),
    resources: new Map(),
    byUrl: new Map(),
    sourceId,
    playSessionId,
    started: false,
  };
  const first = resource(ticket, config, url);
  tickets.set(ticket.id, ticket);
  return {
    url: `/api/libraries/${config.id}/stream/${ticket.id}/${first}`,
    title: item.title,
    position: item.position || 0,
    duration: item.duration,
    session: ticket.id,
  };
}
function getTicket(library: string, id: string) {
  const ticket = tickets.get(id);
  if (
    !ticket ||
    ticket.library !== library ||
    Date.now() - ticket.created > 4 * 60 * 60 * 1000
  ) {
    tickets.delete(id);
    throw new Error('播放会话已过期，请重新打开视频');
  }
  return ticket;
}
export async function streamLibraryResource(
  req: Request,
  library: string,
  session: string,
  id: string
): Promise<Response> {
  const ticket = getTicket(library, session);
  const url = ticket.resources.get(id);
  if (!url) throw new Error('播放资源未授权');
  const config = libraryById(library);
  const range = req.headers.get('range');
  if (range && !/^bytes=\d*-\d*$/.test(range))
    return new Response('无效的范围请求', { status: 416 });
  const response = await authenticatedFetch(config, url, {
    signal: req.signal,
    headers: range ? { Range: range } : {},
  });
  if (!response.ok && response.status !== 416) {
    await response.body?.cancel();
    throw new Error(`媒体读取失败（${response.status}）`);
  }
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (
    /\.m3u8(?:$|\?)/i.test(url) ||
    /mpegurl/i.test(response.headers.get('content-type') || '')
  ) {
    if (range) {
      await response.body?.cancel();
      throw new Error('播放清单不接受范围请求');
    }
    const playlist = rewriteLibraryPlaylist(
      await limitedText(response),
      url,
      (value) =>
        `/api/libraries/${library}/stream/${session}/${resource(ticket, config, value)}`
    );
    headers.set('Content-Type', 'application/vnd.apple.mpegurl');
    return new Response(playlist, { headers });
  }
  for (const name of ['content-type', 'content-range', 'accept-ranges']) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  // fetch 自动解压后不能沿用上游的压缩长度。
  if (
    !response.headers.get('content-encoding') &&
    response.headers.get('content-length')
  )
    headers.set('Content-Length', response.headers.get('content-length')!);
  return new Response(response.body, { status: response.status, headers });
}
export async function reportLibraryProgress(
  library: string,
  session: string,
  position: number,
  duration: number,
  stopped: boolean
) {
  const ticket = getTicket(library, session);
  const config = libraryById(library);
  if (
    ![position, duration].every((v) => Number.isFinite(v) && v >= 0 && v < 1e9)
  )
    throw new Error('播放进度无效');
  const report = async () => {
    writeLibraryProgress(library, ticket.item, position, duration);
    if (config.kind === 'webdav') return;
    const payload = {
      ItemId: ticket.item,
      MediaSourceId: ticket.sourceId,
      PlaySessionId: ticket.playSessionId,
      PositionTicks: Math.floor(position * 1e7),
      IsPaused: stopped,
      CanSeek: true,
      PlayMethod: 'DirectStream',
    };
    if (!ticket.started) {
      await serverJson(config, 'Sessions/Playing', {
        method: 'POST',
        body: payload,
      });
      ticket.started = true;
    }
    await serverJson(
      config,
      stopped ? 'Sessions/Playing/Stopped' : 'Sessions/Playing/Progress',
      { method: 'POST', body: payload }
    );
    if (stopped) ticket.started = false;
  };
  const pending = (ticket.reporting || Promise.resolve())
    .catch(() => {})
    .then(report);
  ticket.reporting = pending;
  await pending;
}
