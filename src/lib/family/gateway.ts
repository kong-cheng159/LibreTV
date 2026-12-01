import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { WebSocketServer, WebSocket } from 'ws';
import { signSession, SESSION_COOKIE } from '../auth';
import { cookieValue, getFamilyStore } from './store';
import { DEVICE_COOKIE, REMOTE_IDLE, object, text, validateRemoteCommand, type PlaybackState, type PlayerState } from './protocol';
import { handleFamilyRequest } from './http';

export function isLanPeer(address: string | undefined): boolean {
  const ip = (address || '').replace(/^::ffff:/, '').toLowerCase();
  if (ip === '::1') return true;
  if (/^(fc|fd)[0-9a-f]{2}:/.test(ip)) return true;
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) && (parts[0] === 127 || parts[0] === 10 || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31));
}
export function gatewayHostAllowed(host: string, port: number): boolean {
  try { const url = new URL(`http://${host}`); return Number(url.port) === port && (url.hostname === 'localhost' || isLanPeer(url.hostname.replace(/^\[|\]$/g, ''))); } catch { return false; }
}
export function gatewayPathAllowed(pathname: string, paired: boolean, method = 'GET'): boolean {
  if (pathname === '/remote' || pathname === '/family' || pathname === '/favicon.ico' || pathname.startsWith('/_next/') || pathname.startsWith('/icons/') || pathname === '/api/status') return true;
  if (pathname.startsWith('/api/family/') || pathname.startsWith('/api/sync/') || pathname.startsWith('/api/remote/')) return !pathname.startsWith('/api/family/admin') && !pathname.startsWith('/api/family/device');
  if (!paired) return false;
  if (pathname === '/api/libraries') return method === 'GET';
  if (pathname.startsWith('/api/libraries/')) return /^\/api\/libraries\/[^/]+\/(browse|item|image|stream)(\/|$)/.test(pathname) && method === 'GET' || /^\/api\/libraries\/[^/]+\/(playback|progress|favorite)$/.test(pathname) && method === 'POST';
  if (!pathname.startsWith('/api/')) return true;
  return /^\/api\/(search|detail|catalog|proxy|quality|douban|hot-list|bangumi|live\/(stream|playlist|epg|probe))(\/|$)/.test(pathname);
}
interface Peer { socket: WebSocket; token: string; deviceId: string; name: string; lastAction: number; state?: PlaybackState; seen: Set<string>; rateAt: number; rateCount: number }
export class FamilyGateway {
  private server?: http.Server;
  private wss?: WebSocketServer;
  private timer?: ReturnType<typeof setInterval>;
  private peers = new Set<Peer>();
  private pending = new Map<string, { controller: Peer; target: string; at: number }>();
  private origin = '';
  private starting?: Promise<void>;
  private mainOrigins = new Set<string>();
  readonly port = Number(process.env.FAMILY_PORT || 47322);
  readonly publicOrigin = process.env.FAMILY_PUBLIC_URL ? new URL(process.env.FAMILY_PUBLIC_URL).origin : undefined;
  socketUrl(origin: string) { return origin === this.publicOrigin ? this.publicOrigin.replace(/^http/, 'ws') + '/family-ws' : undefined; }
  get started() { return Boolean(this.server?.listening); }
  urls(preferredHost?: string) {
    if (this.publicOrigin) return [this.publicOrigin + '/remote'];
    const preferred = preferredHost && isLanPeer(preferredHost) && !preferredHost.startsWith('127.') && preferredHost !== '::1' ? [`http://${preferredHost}:${this.port}/remote`] : [];
    const interfaces = Object.values(networkInterfaces()).flatMap((items) => (items || []).filter((item) => item.family === 'IPv4' && !item.internal && isLanPeer(item.address)).map((item) => `http://${item.address}:${this.port}/remote`));
    return [...new Set([...preferred, ...interfaces])];
  }
  players(): PlayerState[] { return [...this.peers].filter((peer) => peer.state && peer.socket.readyState === WebSocket.OPEN).map((peer) => ({ deviceId: peer.deviceId, name: peer.name, state: peer.state! })); }
  private send(peer: Peer, payload: unknown) { if (peer.socket.readyState === WebSocket.OPEN) peer.socket.send(JSON.stringify(payload)); }
  private broadcast() { for (const peer of this.peers) this.send(peer, { type: 'players', players: this.players() }); }
  disconnect(id: string) { for (const peer of this.peers) if (peer.deviceId === id) peer.socket.close(4001, 'Device revoked'); }
  async start(origin: string) {
    if (this.started) { this.mainOrigins.add(new URL(origin).origin); return; }
    if (this.starting) return this.starting;
    this.starting = this.startInternal(origin).finally(() => { this.starting = undefined; });
    return this.starting;
  }
  private async startInternal(origin: string) {
    if (!Number.isInteger(this.port) || this.port < 1024 || this.port > 65535) throw new Error('FAMILY_PORT 必须为 1024–65535');
    const main = new URL(origin);
    this.origin = `http://127.0.0.1:${process.env.PORT || main.port || 8080}`;
    this.mainOrigins = new Set([main.origin, this.origin, `${main.protocol}//127.0.0.1:${main.port}`, `${main.protocol}//localhost:${main.port}`,
      ...Object.values(networkInterfaces()).flatMap((items) => (items || []).filter((item) => item.family === 'IPv4' && isLanPeer(item.address)).map((item) => `${main.protocol}//${item.address}:${main.port}`))]);
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false });
    this.server = http.createServer((req, res) => { void this.request(req, res); });
    this.server.on('upgrade', (req, socket, head) => {
      const store = getFamilyStore();
      const host = req.headers.host || '';
      const originHeader = req.headers.origin;
      const allowedOrigin = Boolean(originHeader) && (this.mainOrigins.has(originHeader!) || originHeader === this.publicOrigin || originHeader === `http://${host}`);
      const token = cookieValue(req.headers.cookie || null, DEVICE_COOKIE);
      const device = store.authenticate(token);
      if (!isLanPeer(req.socket.remoteAddress) || !gatewayHostAllowed(host, this.port) || !allowedOrigin || req.url !== '/family-ws' || !device || this.peers.size >= 32) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        for (const existing of this.peers) if (existing.deviceId === device.id) existing.socket.close(4000, 'Connection replaced');
        const peer: Peer = { socket: ws, token: token!, deviceId: device.id, name: device.name, lastAction: Date.now(), seen: new Set(), rateAt: Date.now(), rateCount: 0 };
        this.peers.add(peer);
        ws.on('error', () => ws.close());
        ws.on('close', () => { this.peers.delete(peer); this.broadcast(); });
        ws.on('message', (buffer) => {
          try {
            const authenticated = store.authenticate(peer.token);
            if (!authenticated) { ws.close(4001, 'Device revoked'); return; }
            peer.name = authenticated.name;
            if (Date.now() - peer.rateAt > 10_000) { peer.rateAt = Date.now(); peer.rateCount = 0; }
            if (++peer.rateCount > 60) { ws.close(4008, 'Too many messages'); return; }
            const message = object(JSON.parse(buffer.toString()));
            if (message.type === 'state') {
              const raw = object(message.state);
              const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(value, 86400)) : fallback;
              peer.state = { title: typeof raw.title === 'string' ? raw.title.slice(0, 500) : '', kind: ['vod', 'live', 'local'].includes(String(raw.kind)) ? raw.kind as PlaybackState['kind'] : 'idle', paused: raw.paused === true, position: finite(raw.position, 0), duration: finite(raw.duration, 0), volume: Math.min(1, finite(raw.volume, 1)), rate: Math.min(4, finite(raw.rate, 1)), episode: finite(raw.episode, 0), totalEpisodes: finite(raw.totalEpisodes, 0), sourceName: typeof raw.sourceName === 'string' ? raw.sourceName.slice(0, 100) : undefined,
                channels: Array.isArray(raw.channels) ? raw.channels.slice(0, 1000).map((item) => { const channel = object(item); return { name: text(channel.name, 200), group: typeof channel.group === 'string' ? channel.group.slice(0, 100) : undefined }; }) : undefined };
              this.broadcast();
            } else if (message.type === 'command') {
              const id = text(message.id, 80); const target = text(message.target, 80);
              if (peer.seen.has(id)) return;
              const command = validateRemoteCommand(message.command);
              const player = [...this.peers].find((item) => item.deviceId === target && item.state && item.socket.readyState === WebSocket.OPEN);
              if (!player) throw new Error('播放设备不在线');
              peer.lastAction = Date.now();
              peer.seen.add(id); if (peer.seen.size > 200) peer.seen.delete(peer.seen.values().next().value!);
              const key = `${peer.deviceId}:${id}`;
              this.pending.set(key, { controller: peer, target, at: Date.now() });
              this.send(player, { type: 'command', id: key, command });
            } else if (message.type === 'ack') {
              const key = text(message.id, 200); const pending = this.pending.get(key);
              if (pending?.target === peer.deviceId) { this.send(pending.controller, { type: 'ack', id: key.slice(key.indexOf(':') + 1), ok: message.ok === true, message: typeof message.message === 'string' ? message.message.slice(0, 300) : '' }); this.pending.delete(key); }
            }
          } catch (error) { this.send(peer, { type: 'error', message: error instanceof Error ? error.message : '命令无效' }); }
        });
        this.broadcast();
      });
    });
    const server = this.server;
    try { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(this.port, '0.0.0.0', () => { server.removeListener('error', reject); resolve(); }); }); }
    catch (error) { this.wss.close(); this.server = undefined; throw error; }
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const peer of this.peers) {
        if (!getFamilyStore().authenticate(peer.token) || (!peer.state && now - peer.lastAction > REMOTE_IDLE)) peer.socket.close(4001, 'Session expired');
        else peer.socket.ping();
      }
      for (const [id, item] of this.pending) if (now - item.at > 30_000) { this.send(item.controller, { type: 'ack', ok: false, message: '播放设备未及时响应' }); this.pending.delete(id); }
    }, 30_000);
    this.timer.unref();
    this.server.unref();
  }
  async stop() {
    if (this.starting) await this.starting.catch(() => {});
    if (this.timer) clearInterval(this.timer);
    for (const peer of this.peers) peer.socket.close(4001, 'Service disabled');
    this.peers.clear(); this.pending.clear();
    this.wss?.close();
    if (this.server?.listening) { this.server.closeAllConnections(); await new Promise<void>((resolve) => this.server!.close(() => resolve())); }
    this.server = undefined;
  }
  private async request(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      if (!isLanPeer(req.socket.remoteAddress) || !gatewayHostAllowed(req.headers.host || '', this.port)) { res.writeHead(403).end(); return; }
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const store = getFamilyStore();
      if (!store.enabled) { res.writeHead(503).end('Family service disabled'); return; }
      const origin = req.headers.origin;
      if (origin && origin !== url.origin && origin !== this.origin && origin !== this.publicOrigin) { res.writeHead(403).end('Origin denied'); return; }
      const device = store.authenticate(cookieValue(req.headers.cookie || null, DEVICE_COOKIE));
      if (!gatewayPathAllowed(url.pathname, Boolean(device), req.method)) { res.writeHead(403).end('Route denied'); return; }
      if (url.pathname === '/api/status') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ passwordRequired: true, verified: Boolean(device), version: process.env.APP_VERSION, defaultSources: [], defaultLiveSources: [], defaultSubscriptions: [], defaultRecommendSource: null, defaultImageMode: null })); return; }
      let size = 0; const buffers: Buffer[] = [];
      for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) { res.writeHead(413).end(); return; } buffers.push(chunk); }
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value && !['host', 'connection', 'content-length', 'accept-encoding'].includes(key)) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      if (/^\/api\/(family|sync|remote)\//.test(url.pathname)) {
        const request = new Request(this.publicOrigin ? this.publicOrigin + url.pathname + url.search : url, { method: req.method, headers, ...(['GET', 'HEAD'].includes(req.method || 'GET') ? {} : { body: Buffer.concat(buffers) }) });
        const response = await handleFamilyRequest(request, false);
        res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
      }
      if (!['GET', 'HEAD'].includes(req.method || 'GET') && !url.pathname.startsWith('/api/')) { res.writeHead(405).end(); return; }
      // 仅给白名单内容 API 代理会话，管理员 API 始终不可从此入口访问。
      if (url.pathname.startsWith('/api/')) {
        if (!device) { res.writeHead(401).end(); return; }
        headers.set('cookie', `${SESSION_COOKIE}=${signSession().token}`);
        // 外部 Origin 已在网关验证；转发后使用主管理服务自身的 Origin 做同源校验。
        headers.set('origin', this.origin);
        headers.delete('x-forwarded-proto');
      } else headers.delete('cookie');
      const upstream = await fetch(this.origin + url.pathname + url.search, { method: req.method, headers, redirect: 'manual', ...(['GET', 'HEAD'].includes(req.method || 'GET') ? {} : { body: Buffer.concat(buffers) }) });
      const outHeaders = Object.fromEntries([...upstream.headers].filter(([key]) => !['transfer-encoding', 'content-encoding', 'content-length', 'set-cookie'].includes(key)));
      res.writeHead(upstream.status, outHeaders);
      // pipeline 保留背压；慢速手机或长时间直播不会在网关无限堆积视频字节。
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), res);
      else res.end();
    } catch { if (res.destroyed) return; if (!res.headersSent) res.writeHead(502); res.end('Family request failed'); }
  }
}
const KEY = Symbol.for('libretv.family.gateway');
export function getFamilyGateway(): FamilyGateway { const global = globalThis as unknown as Record<symbol, FamilyGateway>; return global[KEY] ??= new FamilyGateway(); }
