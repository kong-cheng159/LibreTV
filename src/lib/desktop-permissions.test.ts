import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('authorizes the native download commands for the actual remote desktop pages', () => {
  const root = path.resolve('src-tauri');
  const capability = JSON.parse(readFileSync(path.join(root, 'capabilities/default.json'), 'utf8'));
  expect(capability.remote.urls).toContain('http://127.0.0.1:18080/*');
  expect(capability.remote.urls).toContain('http://127.0.0.1:47321/*');
  const permissions = readFileSync(path.join(root, 'permissions/desktop-commands.toml'), 'utf8');
  const allowed = new Set<string>();
  for (const block of permissions.split('[[permission]]').slice(1)) {
    const id = block.match(/identifier\s*=\s*"([^"]+)"/)?.[1];
    if (!capability.permissions.includes(id)) continue;
    const commands = block.match(/commands\.allow\s*=\s*\[([^\]]*)\]/)?.[1] || '';
    for (const command of commands.matchAll(/"([^"]+)"/g)) allowed.add(command[1]);
  }
  const registered = readFileSync(path.join(root, 'src/lib.rs'), 'utf8');
const downloadCommands = ['desktop_download_directory', 'desktop_download_choose_directory', 'desktop_download_default', 'desktop_download_check_space', 'desktop_download_pick', 'desktop_download_open', 'desktop_download_write', 'desktop_download_close', 'desktop_download_abort', 'open_download_output', 'delete_download_output'];
  for (const command of downloadCommands) {
    expect(registered, `${command} must be registered`).toContain(command);
    expect(allowed.has(command), `${command} must be allowed from the desktop page`).toBe(true);
  }
});
