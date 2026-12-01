import { afterEach, expect, it, vi } from 'vitest';
import { enterLandscapePlayback } from './mobile-playback';
import { mobileStorageInfo, requestPersistentStorage } from './mobile-storage';
afterEach(() => vi.unstubAllGlobals());
it('locks landscape only after entering fullscreen and unlocks on exit', async () => {
  const events = new Map<string, () => void>();
  const video = { closest: () => null };
  const lock = vi.fn(async () => {});
  const unlock = vi.fn();
  const doc = {
    fullscreenElement: {} as unknown,
    querySelector: () => video,
    addEventListener: (name: string, callback: () => void) =>
      events.set(name, callback),
    removeEventListener: vi.fn(),
  };
  const requestFullscreen = vi.fn(async () => {
    doc.fullscreenElement = {};
  });
  doc.fullscreenElement = null;
  vi.stubGlobal('document', doc);
  vi.stubGlobal('screen', { orientation: { lock, unlock } });
  vi.stubGlobal('window', { innerWidth: 400, innerHeight: 800 });
  const container = {
    querySelector: () => video,
    requestFullscreen,
  } as unknown as HTMLElement;
  expect(await enterLandscapePlayback(container)).toEqual({
    fullscreen: true,
    landscape: true,
    native: false,
  });
  expect(requestFullscreen).toHaveBeenCalled();
  expect(lock).toHaveBeenCalledWith('landscape');
  doc.fullscreenElement = null;
  events.get('fullscreenchange')!();
  expect(unlock).toHaveBeenCalled();
});
it('uses Safari native fullscreen when the standard API is unavailable', async () => {
  const webkitEnterFullscreen = vi.fn();
  const video = { closest: () => null, webkitEnterFullscreen };
  vi.stubGlobal('document', { querySelector: () => video });
  expect((await enterLandscapePlayback()).native).toBe(true);
  expect(webkitEnterFullscreen).toHaveBeenCalled();
});
it('reports unavailable storage without claiming a permission was granted', async () => {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('isSecureContext', false);
  expect(await mobileStorageInfo()).toMatchObject({
    canPersist: false,
    persisted: false,
    secure: false,
  });
  expect(await requestPersistentStorage()).toBe(false);
});
