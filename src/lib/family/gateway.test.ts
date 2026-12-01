import { describe, expect, it } from 'vitest';
import { gatewayHostAllowed, gatewayPathAllowed, isLanPeer } from './gateway';
describe('family gateway network boundaries', () => {
  it.each(['127.0.0.1', '::1', '::ffff:192.168.1.2', '10.0.0.1', '172.20.0.1', 'fd12::1'])('allows private peers %s', (ip) => expect(isLanPeer(ip)).toBe(true));
  it.each(['8.8.8.8', '172.32.0.1', '192.168.1.300', 'localhost.attacker.example', undefined])('rejects non-LAN peers', (ip) => expect(isLanPeer(ip)).toBe(false));
  it('rejects DNS hostnames and wrong gateway ports', () => { expect(gatewayHostAllowed('attacker.example:47322', 47322)).toBe(false); expect(gatewayHostAllowed('192.168.1.2:47322', 47322)).toBe(true); expect(gatewayHostAllowed('127.0.0.1:8080', 47322)).toBe(false); });
  it('never forwards privileged APIs even for paired devices', () => { for (const path of ['/api/auth', '/api/outbound-proxy', '/api/family/admin', '/api/desktop-bootstrap', '/api/publish', '/api/family/device']) expect(gatewayPathAllowed(path, true)).toBe(false); });
  it('requires pairing for content APIs while permitting the pair UI', () => { expect(gatewayPathAllowed('/remote', false)).toBe(true); expect(gatewayPathAllowed('/api/search', false)).toBe(false); expect(gatewayPathAllowed('/api/search', true)).toBe(true); });
});
