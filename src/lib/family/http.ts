import { getFamilyStore, cookieValue } from './store';
import { getFamilyGateway } from './gateway';
import { CLAIM_COOKIE, DEVICE_COOKIE, DEVICE_TTL, PAIR_TTL, object, text } from './protocol';
const json = (body: unknown, status = 200, cookie?: string) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
function setCookie(req: Request, name: string, token: string, ttl: number) {
  const secure = new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
  return `${name}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(ttl / 1000)}${secure ? '; Secure' : ''}`;
}
async function body(req: Request) {
  if (!req.body) return {};
  const reader = req.body.getReader(); let size = 0; const parts: Uint8Array[] = [];
  for (;;) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > 1024 * 1024) { await reader.cancel(); throw new Error('请求超过 1 MiB'); } parts.push(next.value); }
  return object(JSON.parse(Buffer.concat(parts).toString('utf8')));
}
export async function handleFamilyRequest(req: Request, admin: boolean): Promise<Response> {
  try {
    const url = new URL(req.url);
    // Next 开发服务的内部 URL 可能使用 localhost，浏览器实际访问的是 Host。
    if (req.headers.get('host')) url.host = req.headers.get('host')!;
    if (req.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https') url.protocol = 'https:';
    const route = url.pathname; const store = getFamilyStore(); const gateway = getFamilyGateway();
    if (!['GET', 'HEAD'].includes(req.method) && req.headers.get('origin') && req.headers.get('origin') !== url.origin) return json({ error: '跨站请求被拒绝' }, 403);
    const device = store.authenticate(cookieValue(req.headers.get('cookie'), DEVICE_COOKIE));
    if (route === '/api/family/admin') {
      if (!admin) return json({ error: '需要主设备管理员授权' }, 403);
      if (req.method === 'POST') {
        const data = await body(req);
        if (data.action === 'enable') { await gateway.start(url.origin); store.enabled = true; }
        else if (data.action === 'disable') { store.enabled = false; await gateway.stop(); }
        else {
          if (!store.enabled) return json({ error: '请先开启家庭互联' }, 409);
          if (data.action === 'pin') return json(store.createPin());
          if (data.action === 'approve' || data.action === 'reject') store.approve(text(data.id), data.action === 'approve');
          else if (data.action === 'rename') store.rename(text(data.id), text(data.name, 60));
          else if (data.action === 'revoke') { const id = text(data.id); store.revoke(id); gateway.disconnect(id); }
          else return json({ error: '操作无效' }, 400);
        }
      }
      let gatewayError: string | undefined;
      if (store.enabled) { try { await gateway.start(url.origin); } catch (error) { gatewayError = error instanceof Error ? error.message : '家庭连接端口无法启动'; } }
      return json({ gatewayError, enabled: store.enabled, urls: gateway.urls(url.hostname), port: gateway.port, devices: store.devices(), pending: store.pending(), conflicts: store.conflicts(), householdId: store.meta('household') });
    }
    if (!store.enabled) return json({ error: '家庭互联未开启', enabled: false }, 503);
    if (admin) await gateway.start(url.origin);
    if (route === '/api/family/device' && req.method === 'POST') {
      if (!admin) return json({ error: '需要主设备授权' }, 403);
      if (device) return json({ device, householdId: store.meta('household') });
      const data = await body(req); const result = store.createDevice(text(data.name, 60));
      return json({ device: result.device, householdId: store.meta('household') }, 200, setCookie(req, DEVICE_COOKIE, result.token, DEVICE_TTL));
    }
    if (route === '/api/sync/pair' && req.method === 'POST') {
      const data = await body(req); const result = store.requestPair(text(data.pin, 6), text(data.name, 60));
      return json({ status: 'pending', expiresAt: result.expiresAt }, 200, setCookie(req, CLAIM_COOKIE, result.claim, PAIR_TTL));
    }
    if (route === '/api/family/claim' && req.method === 'POST') {
      const result = store.claim(cookieValue(req.headers.get('cookie'), CLAIM_COOKIE));
      return json({ status: result.status, device: result.device, householdId: store.meta('household') }, 200, result.token ? setCookie(req, DEVICE_COOKIE, result.token, DEVICE_TTL) : undefined);
    }
    if (!device) return json({ error: '设备未配对或授权已撤销' }, 401);
    if (route.startsWith('/api/sync/device/') && req.method === 'DELETE') {
      if (!admin) return json({ error: '需要主设备管理员授权' }, 403);
      const id = text(decodeURIComponent(route.slice('/api/sync/device/'.length))); store.revoke(id); gateway.disconnect(id);
      return json({ success: true });
    }
    if (route === '/api/family/status' && req.method === 'GET') return json({ enabled: true, device, householdId: store.meta('household'), wsPort: gateway.port, wsUrl: gateway.socketUrl(url.origin) });
    if (route === '/api/remote/players' && req.method === 'GET') return json({ players: gateway.players() });
    if (route === '/api/sync/push' && req.method === 'POST') { const data = await body(req); if (!Array.isArray(data.records)) throw new Error('同步记录无效'); return json({ records: store.push(device.id, data.records), conflicts: store.conflicts() }); }
    if (route === '/api/sync/pull' && req.method === 'GET') {
      const cursor = Number(url.searchParams.get('cursor') || 0); if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('同步游标无效');
      return json(store.pull(cursor));
    }
    if (route === '/api/sync/resolve' && req.method === 'POST') { const data = await body(req); if (data.choice !== 'current' && data.choice !== 'incoming') throw new Error('请选择保留版本'); return json({ records: store.resolve(text(data.id), data.choice, device.id) }); }
    if (route === '/api/family/rename' && req.method === 'POST') { const data = await body(req); store.rename(device.id, text(data.name, 60)); return json({ success: true }); }
    if (route === '/api/family/logout' && req.method === 'POST') return json({ success: true }, 200, setCookie(req, DEVICE_COOKIE, '', 0));
    return json({ error: '接口不存在' }, 404);
  } catch (error) { return json({ error: error instanceof Error ? error.message : '家庭服务请求失败' }, 400); }
}
