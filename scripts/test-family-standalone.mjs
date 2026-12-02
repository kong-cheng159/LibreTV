import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standalone = path.join(root, '.next', 'standalone');
assert.ok(existsSync(path.join(standalone, 'server.js')), 'Run DESKTOP_BUILD=1 next build first');
cpSync(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'), { recursive: true });
cpSync(path.join(root, 'public'), path.join(standalone, 'public'), { recursive: true });
const familyRoot = path.join(root, '.family');
const fixture = path.join(familyRoot, `qa-standalone-${randomUUID()}`);
assert.ok(fixture.startsWith(familyRoot + path.sep));
mkdirSync(fixture, { recursive: true });
const bundledNode = path.join(root, 'src-tauri', 'binaries', 'node-x86_64-pc-windows-msvc.exe');
const executable = existsSync(bundledNode) ? bundledNode : process.execPath;
async function freePort() {
  const server = http.createServer(); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise((resolve) => server.close(resolve)); return port;
}
const mainPort = await freePort(); let familyPort = await freePort(); while (familyPort === mainPort) familyPort = await freePort();
const main = `http://127.0.0.1:${mainPort}`; const family = `http://127.0.0.1:${familyPort}`;
let child; let logs = ''; const sockets = [];
let mediaServer;
let proxyServer;
async function start() {
  child = spawn(executable, [path.join(standalone, 'server.js')], { cwd: standalone, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', HOSTNAME: '127.0.0.1', PORT: String(mainPort), PASSWORD: 'family-qa-only', PROXY_SECRET: 'family-qa-only-secret', FAMILY_PORT: String(familyPort), FAMILY_PUBLIC_URL: '', FAMILY_DB_PATH: path.join(fixture, 'family.sqlite') } });
  logs = ''; child.stdout.on('data', (data) => { logs = (logs + data).slice(-10000); }); child.stderr.on('data', (data) => { logs = (logs + data).slice(-10000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Standalone exited: ${logs}`);
    try { if ((await fetch(main + '/api/status')).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Standalone did not become ready: ${logs}`);
}
async function stop() {
  for (const socket of sockets.splice(0)) socket.terminate();
  if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
}
async function request(origin, route, body, cookie) {
  const response = await fetch(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }), ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text(); let data; try { data = JSON.parse(raw); } catch { data = { error: raw }; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
async function socket(cookie, origin) {
  const ws = new WebSocket(family.replace('http:', 'ws:') + '/family-ws', { headers: { Cookie: cookie, Origin: origin } }); sockets.push(ws);
  await once(ws, 'open'); return ws;
}
function message(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', listener); reject(new Error('WebSocket response timeout')); }, 5000);
    const listener = (buffer) => { const data = JSON.parse(buffer.toString()); if (predicate(data)) { clearTimeout(timer); ws.off('message', listener); resolve(data); } };
    ws.on('message', listener);
  });
}
try {
  await start();
  const login = await request(main, '/api/auth', { password: 'family-qa-only' }); assert.equal(login.status, 200); const admin = login.cookie;
  const tunnels = [];
  proxyServer = http.createServer();
  proxyServer.on('connect', (req, socket) => {
    tunnels.push(req.url);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => {
      const body = JSON.stringify({ code: 1, list: [] });
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
    });
  });
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const savedProxy = await fetch(main + '/api/outbound-proxy', { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true, url: `http://127.0.0.1:${proxyServer.address().port}` }) });
  assert.equal(savedProxy.status, 200);
  const sourceProbe = await request(main, '/api/source/test', { url: 'http://source.invalid/api.php/provide/vod' }, admin);
  assert.equal(sourceProbe.data.ok, true, sourceProbe.data.error); assert.deepEqual(tunnels, ['source.invalid:80']);
  await fetch(main + '/api/outbound-proxy', { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
  const enabled = await request(main, '/api/family/admin', { action: 'enable' }, admin); assert.equal(enabled.status, 200, enabled.data.error);
  const host = await request(main, '/api/family/device', { name: 'QA desktop' }, admin); assert.equal(host.status, 200);
  const pin = await request(main, '/api/family/admin', { action: 'pin' }, admin);
  const pending = await request(family, '/api/sync/pair', { pin: pin.data.pin, name: 'QA phone' }); assert.equal(pending.status, 200);
  const state = await request(main, '/api/family/admin', undefined, admin); assert.equal(state.data.pending.length, 1);
  await request(main, '/api/family/admin', { action: 'approve', id: state.data.pending[0].id }, admin);
  const phone = await request(family, '/api/family/claim', {}, pending.cookie); assert.equal(phone.data.status, 'approved'); assert.ok(phone.cookie);
  mediaServer = http.createServer((req, res) => {
    if (req.headers.authorization !== `Basic ${Buffer.from('qa:media-secret').toString('base64')}`) { res.writeHead(401).end(); return; }
    if (req.method === 'PROPFIND') { res.writeHead(207, { 'Content-Type': 'application/xml' }).end('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/movie.mp4</d:href><d:propstat><d:prop><d:displayname>QA movie</d:displayname><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>'); return; }
    assert.equal(req.headers.range, 'bytes=2-4'); res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 2-4/6' }).end(Buffer.from([2, 3, 4]));
  });
  await new Promise((resolve) => mediaServer.listen(0, '127.0.0.1', resolve));
  const added = await request(main, '/api/libraries', { name: 'QA WebDAV', kind: 'webdav', baseUrl: `http://127.0.0.1:${mediaServer.address().port}/dav/`, allowPrivate: true, username: 'qa', password: 'media-secret' }, admin);
  assert.equal(added.status, 200, added.data.error); const libraryId = added.data.library.id;
  const libraries = await request(family, '/api/libraries', undefined, phone.cookie); assert.equal(libraries.status, 200); assert.equal(libraries.data.libraries.length, 1); assert.ok(!JSON.stringify(libraries.data).includes('media-secret'));
  assert.equal((await request(family, '/api/libraries', { name: 'Unauthorized' }, phone.cookie)).status, 403);
  const media = await request(family, `/api/libraries/${libraryId}/browse`, undefined, phone.cookie); assert.equal(media.status, 200, media.data.error); assert.equal(media.data.items[0].title, 'QA movie');
  const playback = await request(family, `/api/libraries/${libraryId}/playback`, { item: media.data.items[0].id }, phone.cookie); assert.equal(playback.status, 200, playback.data.error);
  const stream = await fetch(family + playback.data.url, { headers: { Cookie: phone.cookie, Range: 'bytes=2-4' } }); assert.equal(stream.status, 206, await stream.clone().text()); assert.deepEqual([...new Uint8Array(await stream.arrayBuffer())], [2, 3, 4]);
  assert.equal((await request(family, `/api/libraries/${libraryId}/progress`, { session: playback.data.session, position: 42, duration: 100 }, phone.cookie)).status, 200);
  const now = Date.now();
  const pushed = await request(main, '/api/sync/push', { records: [{ type: 'progress', id: 'qa_movie_0', value: { key: 'qa_movie_0', position: 42, duration: 100, updatedAt: now }, updatedAt: now, revision: 0 }] }, host.cookie); assert.equal(pushed.status, 200);
  const player = await socket(host.cookie, main); const controller = await socket(phone.cookie, family);
  const visible = message(controller, (data) => data.type === 'players' && data.players.length === 1);
  player.send(JSON.stringify({ type: 'state', state: { kind: 'vod', title: 'QA', paused: false, position: 42, duration: 100, volume: 1, rate: 1 } })); await visible;
  const received = message(player, (data) => data.type === 'command');
  controller.send(JSON.stringify({ type: 'command', id: 'qa-command', target: host.data.device.id, command: { type: 'pause' } }));
  const command = await received; assert.deepEqual(command.command, { type: 'pause' });
  const ack = message(controller, (data) => data.type === 'ack'); player.send(JSON.stringify({ type: 'ack', id: command.id, ok: true })); assert.equal((await ack).ok, true);
  for (const route of ['/family', '/remote', '/tv', '/more', '/libraries', '/libraries/watch', '/browse', '/my', '/sources', '/sources/vod', '/sources/live', '/sources/subscriptions', '/settings', '/settings/playback', '/settings/display', '/settings/network', '/settings/home', '/settings/storage', '/settings/privacy', '/settings/update', '/local', '/history', '/downloads', '/family?tab=pairing', '/family?tab=sync']) {
    const page = await fetch(main + route); assert.equal(page.status, 200); const html = await page.text();
    const chunks = [...html.matchAll(/src="([^"]+_next[^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&'));
    assert.ok(chunks.length); for (const chunk of chunks) assert.equal((await fetch(new URL(chunk, main))).status, 200);
  }
  for (const route of ['/sources/unknown-section', '/settings/unknown-section']) assert.equal((await fetch(main + route)).status, 404);
  await stop(); await start();
  // 不访问主管理页，验证进程重启时 instrumentation 自动恢复家庭监听。
  const restored = await request(family, '/api/family/status', undefined, phone.cookie); assert.equal(restored.status, 200);
  const pull = await request(family, '/api/sync/pull?cursor=0', undefined, phone.cookie); assert.ok(pull.data.records.some((record) => record.value?.position === 42));
  const restoredLibraries = await request(family, '/api/libraries', undefined, phone.cookie); assert.equal(restoredLibraries.status, 200); assert.equal(restoredLibraries.data.libraries[0].id, libraryId);
  const resumedMedia = await request(family, `/api/libraries/${libraryId}/playback`, { item: media.data.items[0].id }, phone.cookie); assert.equal(resumedMedia.status, 200); assert.equal(resumedMedia.data.position, 42);
  assert.equal((await request(family, '/api/family/admin', { action: 'disable' }, phone.cookie)).status, 403);
  await request(main, '/api/family/admin', { action: 'revoke', id: phone.data.device.id }, admin);
  assert.equal((await request(family, '/api/sync/pull', undefined, phone.cookie)).status, 401);
  await request(main, '/api/family/admin', { action: 'disable' }, admin);
  console.log('PASS standalone: pairing, sync, remote, TV/mobile/library page chunks, encrypted WebDAV library, paired browsing and Range streaming, progress, restart, persistence, admin isolation and revocation');
} finally {
  await stop();
  if (mediaServer) await new Promise((resolve) => mediaServer.close(resolve));
  if (proxyServer) await new Promise((resolve) => proxyServer.close(resolve));
  assert.ok(path.resolve(fixture).startsWith(path.resolve(familyRoot) + path.sep));
  rmSync(fixture, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
