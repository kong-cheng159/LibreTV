import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { FamilyStore } from './store';
import { FamilyGateway } from './gateway';
import { DEVICE_COOKIE } from './protocol';
let store: FamilyStore; let gateway: FamilyGateway; let base: string; const sockets: WebSocket[] = [];
const global = globalThis as unknown as Record<symbol, unknown>;
const storeKey = Symbol.for('libretv.family.store'); const gatewayKey = Symbol.for('libretv.family.gateway');
let previousStore: unknown; let previousGateway: unknown;
beforeEach(async () => {
  previousStore = global[storeKey]; previousGateway = global[gatewayKey];
  store = new FamilyStore(':memory:'); store.enabled = true; global[storeKey] = store;
  const probe = http.createServer(); await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port; await new Promise<void>((resolve) => probe.close(() => resolve()));
  const previous = process.env.FAMILY_PORT; process.env.FAMILY_PORT = String(port); gateway = new FamilyGateway();
  if (previous === undefined) delete process.env.FAMILY_PORT; else process.env.FAMILY_PORT = previous;
  global[gatewayKey] = gateway; await gateway.start('http://127.0.0.1:18083'); base = `http://127.0.0.1:${port}`;
});
afterEach(async () => { for (const socket of sockets.splice(0)) socket.terminate(); await gateway.stop(); store.close(); global[storeKey] = previousStore; global[gatewayKey] = previousGateway; });
async function request(path: string, body?: unknown, cookie?: string) {
  return fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: base }), ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function connect(token?: string, origin = base): Promise<WebSocket> {
  const socket = new WebSocket(base.replace('http:', 'ws:') + '/family-ws', { headers: { Origin: origin, ...(token ? { Cookie: `${DEVICE_COOKIE}=${token}` } : {}) } }); sockets.push(socket);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); }); return socket;
}
function message(socket: WebSocket, predicate: (data: Record<string, unknown>) => boolean) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('message', listener); reject(new Error('Message timeout')); }, 2000);
    const listener = (buffer: Buffer) => { const data = JSON.parse(buffer.toString()); if (predicate(data)) { clearTimeout(timer); socket.off('message', listener); resolve(data); } };
    socket.on('message', listener);
  });
}
describe('family HTTP and WebSocket integration', () => {
  it('completes confirmed pairing, blocks admin routes, and rejects revoked sync access', async () => {
    const pin = store.createPin();
    const pending = await request('/api/sync/pair', { pin: pin.pin, name: 'phone' }); expect(pending.status).toBe(200);
    const claimCookie = pending.headers.get('set-cookie')!.split(';')[0];
    expect((await (await request('/api/family/claim', {}, claimCookie)).json()).status).toBe('pending');
    const waiting = store.pending()[0] as { id: string }; store.approve(waiting.id, true);
    const issued = await request('/api/family/claim', {}, claimCookie); const deviceCookie = issued.headers.get('set-cookie')!.split(';')[0];
    expect(deviceCookie).toContain('ltv_device='); expect(issued.headers.get('set-cookie')).toContain('HttpOnly');
    const device = (await issued.json()).device;
    expect((await request('/api/family/status', undefined, deviceCookie)).status).toBe(200);
    expect((await request('/api/family/admin', { action: 'disable' }, deviceCookie)).status).toBe(403);
    store.revoke(device.id);
    expect((await request('/api/sync/pull', undefined, deviceCookie)).status).toBe(401);
  });
  it('rejects unpaired sockets and foreign origins', async () => {
    await expect(connect()).rejects.toThrow();
    const device = store.createDevice('phone');
    await expect(connect(device.token, 'http://attacker.example')).rejects.toThrow();
  });
  it('serializes concurrent gateway startup and rejects state-changing cross-origin requests', async () => {
    await gateway.stop();
    await Promise.all([gateway.start('http://127.0.0.1:18083'), gateway.start('http://127.0.0.1:18083')]);
    expect(gateway.started).toBe(true);
    const response = await fetch(base + '/api/sync/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://attacker.example' }, body: JSON.stringify({ pin: '000000', name: 'evil' }) });
    expect(response.status).toBe(403);
  });
  it('routes commands only to their target and forwards execution acknowledgements', async () => {
    const player = store.createDevice('TV'); const controller = store.createDevice('phone');
    const playerSocket = await connect(player.token); const phoneSocket = await connect(controller.token);
    const online = message(phoneSocket, (data) => data.type === 'players' && (data.players as unknown[]).length === 1);
    playerSocket.send(JSON.stringify({ type: 'state', state: { kind: 'vod', title: 'Film', paused: true, position: 0, duration: 100, volume: 1, rate: 1 } })); await online;
    const received = message(playerSocket, (data) => data.type === 'command');
    phoneSocket.send(JSON.stringify({ type: 'command', id: 'request-1', target: player.device.id, command: { type: 'play' } }));
    const command = await received; expect(command.command).toEqual({ type: 'play' });
    const acknowledged = message(phoneSocket, (data) => data.type === 'ack');
    playerSocket.send(JSON.stringify({ type: 'ack', id: command.id, ok: true })); expect((await acknowledged).ok).toBe(true);
    const denied = message(phoneSocket, (data) => data.type === 'error');
    phoneSocket.send(JSON.stringify({ type: 'command', id: 'request-2', target: player.device.id, command: { type: 'setPassword', value: 'bad' } })); expect((await denied).message).toContain('不支持');
  });
});
