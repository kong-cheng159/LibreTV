import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const next = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
console.log('构建 Android 静态 Web 资源（不使用 Windows Node sidecar）');
execFileSync(process.execPath, [next, 'build'], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, MOBILE_BUILD: '1', NEXT_TELEMETRY_DISABLED: '1' },
});

const out = path.join(root, 'resources', 'mobile-web');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const exported = path.join(root, 'out');
if (!fs.existsSync(exported)) {
  throw new Error('Next.js 未生成 out/ 静态目录，Android 构建无法继续');
}
fs.cpSync(exported, out, { recursive: true });
