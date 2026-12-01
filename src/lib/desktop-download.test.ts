import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickSaveTarget } from './download-saver';
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
beforeEach(() => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  invoke.mockReset();
});
afterEach(() => vi.unstubAllGlobals());
describe('desktop download targets', () => {
  it('uses the configured directory handle without a save dialog and checks disk space', async () => {
    invoke.mockImplementation(async (command: string) => command === 'desktop_download_default' ? { id: 4, path: 'D:\\Videos\\film.mp4' } : undefined);
    const target = await pickSaveTarget('film.mp4', undefined, true);
    expect(target.filename).toBe('D:\\Videos\\film.mp4');
    expect(invoke).not.toHaveBeenCalledWith('desktop_download_pick', expect.anything());
    await target.ensureSpace?.(1000);
    expect(invoke).toHaveBeenCalledWith('desktop_download_check_space', { id: 4, bytes: 1000 });
    await target.abort();
  });
  it('uses a save dialog when no default directory is configured', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'desktop_download_default') return null;
      if (command === 'desktop_download_pick') return 'D:\\film.ts';
      if (command === 'desktop_download_open') return 5;
    });
    const target = await pickSaveTarget('film.ts', undefined, true);
    expect(invoke).toHaveBeenCalledWith('desktop_download_pick', expect.objectContaining({ defaultName: 'film.ts' }));
    await target.abort();
  });
  it('keeps screenshots out of the automatic video directory', async () => {
    invoke.mockResolvedValueOnce('D:\\shot.png').mockResolvedValueOnce(6);
    const target = await pickSaveTarget('shot.png');
    expect(invoke).not.toHaveBeenCalledWith('desktop_download_default', expect.anything());
    await target.abort();
  });
  it('surfaces native errors instead of silently falling back to memory', async () => {
    invoke.mockRejectedValue(new Error('磁盘空间不足'));
    await expect(pickSaveTarget('film.mp4', undefined, true)).rejects.toThrow('磁盘空间不足');
  });
  it('still aborts the native handle when flushing on close fails', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'desktop_download_default') return { id: 8, path: 'D:\\film.ts' };
      if (command === 'desktop_download_write') throw new Error('磁盘已满');
    });
    const target = await pickSaveTarget('film.ts', undefined, true);
    await target.write(new Uint8Array([71]));
    await expect(target.close()).rejects.toThrow('磁盘已满');
    await target.abort();
    expect(invoke).toHaveBeenCalledWith('desktop_download_abort', { id: 8 });
  });
});
