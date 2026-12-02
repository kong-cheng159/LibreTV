import { afterEach, expect, it, vi } from 'vitest';
import http from 'node:http';
import dns from 'node:dns/promises';
import { once } from 'node:events';

const originalFetch = globalThis.fetch;
const symbols = [
  'libretv.ssrf.fetch.wrapped',
  'libretv.ssrf.storage',
  'libretv.outbound-proxy.state',
].map(Symbol.for);
const globals = globalThis as unknown as Record<symbol, unknown>;
afterEach(() => {
  globalThis.fetch = originalFetch;
  symbols.forEach((key) => delete globals[key]);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('settings and a separately loaded source route share the proxy even when target DNS fails locally', async () => {
  vi.stubEnv('PASSWORD', 'proxy-regression-only');
  for (const name of [
    'LIBRETV_HTTP_PROXY',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'https_proxy',
    'http_proxy',
  ])
    vi.stubEnv(name, '');
  symbols.forEach((key) => delete globals[key]);
  vi.resetModules();
  const tunnels: string[] = [];
  const proxy = http.createServer();
  proxy.on('connect', (req, socket) => {
    tunnels.push(req.url || '');
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => {
      const body = JSON.stringify({ code: 1, list: [] });
      socket.end(
        `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
      );
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const port = (proxy.address() as import('node:net').AddressInfo).port;
  try {
    // 模拟 Next 不同路由 bundle / HMR 的独立模块实例。
    await import('./ssrf');
    const settingsRoute = await import('../app/api/outbound-proxy/route');
    const { signSession } = await import('./auth');
    const cookie = `ltv_session=${signSession().token}`;
    const saved = await settingsRoute.PUT(
      new Request('http://localhost/api/outbound-proxy', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          url: `http://127.0.0.1:${port}`,
        }),
      })
    );
    expect(saved.status).toBe(200);
    vi.resetModules();
    const probeRoute = await import('../app/api/source/test/route');
    const reloadedProxy = await import('./outbound-proxy');
    expect(reloadedProxy.getOutboundProxyConfig()).toMatchObject({
      enabled: true,
      url: `http://127.0.0.1:${port}`,
    });
    vi.spyOn(dns, 'lookup').mockRejectedValue(
      Object.assign(new Error('getaddrinfo ENOENT'), { code: 'ENOENT' })
    );
    const response = await probeRoute.POST(
      new Request('http://localhost/api/source/test', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'http://source.example/api.php/provide/vod',
        }),
      })
    );
    expect(await response.json()).toMatchObject({ ok: true, count: 0 });
    expect(tunnels).toEqual(['source.example:80']);
    // Next 开发服务在重新编译后恢复原始 fetch；模块安装标记仍然存在。
    globalThis.fetch = originalFetch;
    const afterRecompile = await probeRoute.POST(
      new Request('http://localhost/api/source/test', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'http://source.example/api.php/provide/vod',
        }),
      })
    );
    expect(await afterRecompile.json()).toMatchObject({ ok: true, count: 0 });
    expect(tunnels).toEqual(['source.example:80', 'source.example:80']);
    globalThis.fetch = originalFetch;
    reloadedProxy.setOutboundProxyConfig({ enabled: false });
    const reloadedProtection = await import('./ssrf');
    await expect(
      reloadedProtection.fetchWithSSRFProtection(
        `http://127.0.0.1:${port}/private`
      )
    ).rejects.toThrow();
    expect(tunnels).toHaveLength(2);
  } finally {
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});
