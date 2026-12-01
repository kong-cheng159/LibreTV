import { afterEach, beforeEach, expect, it, vi } from 'vitest';
let state: Record<string, unknown>;
let browser: {
  state: Record<string, unknown>;
  pushState: ReturnType<typeof vi.fn>;
  back: ReturnType<typeof vi.fn>;
};
beforeEach(() => {
  vi.resetModules();
  state = { __NA: true };
  browser = {
    get state() {
      return state;
    },
    pushState: vi.fn((next) => {
      state = next;
    }),
    back: vi.fn(),
  };
  vi.stubGlobal('window', {});
  vi.stubGlobal('location', { href: 'http://localhost/browse' });
  vi.stubGlobal('history', browser);
});
afterEach(() => vi.unstubAllGlobals());
it('does not add a history entry for a StrictMode effect that already cleaned up', async () => {
  const { registerBackAction } = await import('./navigation-back');
  const dispose = registerBackAction(vi.fn());
  dispose();
  await Promise.resolve();
  expect(browser.pushState).not.toHaveBeenCalled();
  expect(browser.back).not.toHaveBeenCalled();
});
it('closes the top dialog before the parent and leaves the route history untouched on browser back', async () => {
  const navigation = await import('./navigation-back');
  const parent = vi.fn();
  const child = vi.fn();
  const disposeParent = navigation.registerBackAction(parent);
  await Promise.resolve();
  const parentState = state;
  const disposeChild = navigation.registerBackAction(child);
  await Promise.resolve();
  state = parentState;
  expect(navigation.consumeOverlayPop(parentState)).toBe(true);
  expect(child).toHaveBeenCalledOnce();
  expect(parent).not.toHaveBeenCalled();
  disposeChild();
  expect(browser.back).not.toHaveBeenCalled();
  state = { __NA: true };
  expect(navigation.consumeOverlayPop(state)).toBe(true);
  expect(parent).toHaveBeenCalledOnce();
  disposeParent();
  expect(browser.back).not.toHaveBeenCalled();
});
it('removes button-closed overlay sentinels without closing the next dialog and does not undo route navigation', async () => {
  const navigation = await import('./navigation-back');
  const dispose = navigation.registerBackAction(vi.fn());
  await Promise.resolve();
  dispose();
  expect(browser.back).toHaveBeenCalledOnce();
  expect(navigation.consumeOverlayPop(null)).toBe(true);
  const next = navigation.registerBackAction(vi.fn());
  await Promise.resolve();
  navigation.markOverlayNavigation();
  next();
  expect(browser.back).toHaveBeenCalledOnce();
});
