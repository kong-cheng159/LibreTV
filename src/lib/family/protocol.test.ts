import { describe, expect, it } from 'vitest';
import { safeSyncUrl, validateRemoteCommand, validateSyncRecord } from './protocol';
describe('family validation', () => {
  it.each(['file:///C:/private.mp4', 'https://user:password@example.com/api', 'https://example.com/api?token=private', 'javascript:alert(1)'])('rejects paths and credentials: %s', (url) => { expect(() => safeSyncUrl(url)).toThrow(); });
  it('allows ordinary configured source URLs', () => { expect(safeSyncUrl('https://example.com/api.php/provide/vod')).toContain('example.com'); });
  it('rejects forbidden settings, local history and prototype keys', () => {
    for (const record of [{ type: 'setting', id: 'privacyMode', value: false }, { type: 'progress', id: 'local_file_0', value: {} }, { type: 'source', id: '__proto__', value: {} }]) expect(() => validateSyncRecord({ ...record, revision: 0, updatedAt: Date.now() })).toThrow();
  });
  it.each([{ type: 'volume', value: 2 }, { type: 'seek', value: -1 }, { type: 'rate', value: NaN }, { type: 'episode', value: 1.5 }, { type: 'setPassword', value: 'x' }, { type: 'proxy', value: 'x' }])('rejects invalid or privileged remote commands', (command) => { expect(() => validateRemoteCommand(command)).toThrow(); });
  it('allows bounded playback commands and search', () => { expect(validateRemoteCommand({ type: 'skip', value: -10 })).toEqual({ type: 'skip', value: -10 }); expect(validateRemoteCommand({ type: 'search', query: 'film' })).toMatchObject({ query: 'film' }); });
});
