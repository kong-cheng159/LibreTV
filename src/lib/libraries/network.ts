import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, fetch as upstreamFetch } from 'undici';
import { isPrivateIP } from '../ssrf';
import type { LibraryConfig } from './types';

export function normalizeLibraryUrl(input: string): string {
  const url = new URL(input);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('请输入不含凭据和查询参数的 HTTP/HTTPS 服务器地址');
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  return url.href;
}
export function scopedLibraryUrl(
  config: Pick<LibraryConfig, 'baseUrl'>,
  input: string
): URL {
  const root = new URL(config.baseUrl);
  const url = new URL(input, root);
  const decoded = decodeURIComponent(url.pathname);
  if (
    url.origin !== root.origin ||
    !url.pathname.startsWith(root.pathname) ||
    !decoded.startsWith(decodeURIComponent(root.pathname)) ||
    /[\\\0]/.test(decoded) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/.test(decoded) ||
    url.username ||
    url.password
  )
    throw new Error('媒体资源超出已授权的服务器目录');
  url.hash = '';
  return url;
}
export function permittedLibraryAddress(
  address: string,
  allowPrivate: boolean
): boolean {
  let ip = address.toLowerCase();
  if (isIP(ip) === 6) {
    ip = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    const mapped = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (mapped) {
      const number =
        ((parseInt(mapped[1], 16) << 16) | parseInt(mapped[2], 16)) >>> 0;
      ip = [
        number >>> 24,
        (number >>> 16) & 255,
        (number >>> 8) & 255,
        number & 255,
      ].join('.');
    }
  }
  if (!isIP(ip)) return false;
  // 即使允许家庭网络，也拒绝链路本地、云元数据、未指定和组播地址。
  if (/^(?:0\.|169\.254\.|fe[89ab][0-9a-f]:|ff|::$)/i.test(ip)) return false;
  const first = Number(ip.split('.')[0]);
  if (isIP(ip) === 4 && first >= 224) return false;
  if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return false;
  if (allowPrivate) return true;
  return !isPrivateIP(ip);
}
/** 每次连接固定到经过验证的 DNS 结果；重定向也必须留在同一库根目录。 */
export async function libraryFetch(
  config: LibraryConfig,
  input: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  } = {}
): Promise<Response> {
  let url = scopedLibraryUrl(config, input);
  for (let redirects = 0; redirects < 5; redirects++) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await dns.lookup(host, { all: true });
    if (
      !addresses.length ||
      addresses.some(
        ({ address }) => !permittedLibraryAddress(address, config.allowPrivate)
      )
    )
      throw new Error('目标地址被拒绝；家庭服务器需要明确允许局域网连接');
    const agent = new Agent({
      connect: {
        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        },
      },
      headersTimeout: 15000,
      bodyTimeout: 60000,
    });
    const controller = new AbortController();
    const abort = () => controller.abort(init.signal?.reason);
    init.signal?.addEventListener('abort', abort, { once: true });
    if (init.signal?.aborted) abort();
    const timer = setTimeout(() => controller.abort(), 15000);
    const close = () => {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
      void agent.close();
    };
    try {
      const response = await upstreamFetch(url, {
        ...init,
        signal: controller.signal,
        dispatcher: agent,
        redirect: 'manual',
      });
      clearTimeout(timer);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        close();
        if (!location) throw new Error('服务器返回了无效的重定向');
        url = scopedLibraryUrl(config, new URL(location, url).href);
        continue;
      }
      const reader = response.body?.getReader();
      const body = reader
        ? new ReadableStream<Uint8Array>({
            async pull(stream) {
              try {
                const next = await reader.read();
                if (next.done) {
                  stream.close();
                  close();
                } else stream.enqueue(next.value);
              } catch (error) {
                stream.error(error);
                close();
              }
            },
            async cancel(reason) {
              await reader.cancel(reason);
              close();
            },
          })
        : null;
      if (!body) close();
      return new Response(body, {
        status: response.status,
        headers: [...response.headers],
      });
    } catch {
      close();
      throw new Error('媒体服务器连接失败，请检查地址、网络权限和证书');
    }
  }
  throw new Error('媒体服务器重定向次数过多');
}
export async function limitedText(
  response: Response,
  max = 8 * 1024 * 1024
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error('媒体服务器响应过大');
    }
    parts.push(next.value);
  }
  return Buffer.concat(parts).toString('utf8');
}
