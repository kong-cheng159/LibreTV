import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import { syncDesktopVersion } from './desktop-shared.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION_FILES = [
  'package.json',
  'package-lock.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
  'src-tauri/tauri.conf.json',
];

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const executable = process.platform === 'win32' && command === 'npm' ? 'npm.cmd' : command;
    const quote = (value) => {
      const text = String(value);
      return /[\s"]/.test(text) ? `"${text.replaceAll('"', '\\"')}"` : text;
    };
    const spawnCommand = process.platform === 'win32' ? 'cmd.exe' : executable;
    const spawnArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', [executable, ...args].map(quote).join(' ')]
      : args;
    const child = spawn(spawnCommand, spawnArgs, {
      cwd: ROOT,
      stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      shell: false,
      env: process.env,
    });
    let output = '';
    if (options.capture) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => (output += chunk));
    }
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve(output.trim());
      else reject(new Error(`${command} ${args.join(' ')} 退出码 ${code ?? 1}`));
    });
  });
}

function usage() {
  console.log(`用法：
  npm run release:desktop              （交互选择，直接回车默认 patch）
  npm run release:desktop -- patch
  npm run release:desktop -- minor
  npm run release:desktop -- major
  npm run release:desktop -- 2.24.0

该命令会：检查工作区 → 更新版本 → 运行检查 → 提交 → 打 tag → 推送。
推送 v* tag 后，GitHub Actions 自动生成签名安装包和 latest.json。`);
}

let requested = process.argv[2];
if (requested === '--help' || requested === '-h') {
  usage();
  process.exit(0);
}
if (!requested) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('选择发布版本（直接回车默认小版本 patch）：');
  console.log('  1) 小版本 patch（推荐）');
  console.log('  2) 中版本 minor');
  console.log('  3) 大版本 major');
  console.log('  4) 自定义版本号');
  const choice = (await rl.question('请选择 [1]: ')).trim() || '1';
  if (choice === '1') requested = 'patch';
  else if (choice === '2') requested = 'minor';
  else if (choice === '3') requested = 'major';
  else if (choice === '4') requested = (await rl.question('请输入版本号（如 2.26.0）：')).trim();
  else {
    rl.close();
    throw new Error(`无效选项：${choice}`);
  }
  rl.close();
}
if (!/^(patch|minor|major|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.test(requested)) {
  throw new Error(`无效版本参数：${requested}`);
}

const branch = await run('git', ['branch', '--show-current'], { capture: true });
if (!branch) throw new Error('当前处于 detached HEAD，不能执行一键发版');

const dirty = await run('git', ['status', '--porcelain'], { capture: true });
if (dirty) {
  throw new Error('工作区存在未提交修改。请先提交或暂存处理后再发版。');
}

await run('git', ['fetch', 'origin', branch]);
const localHead = await run('git', ['rev-parse', 'HEAD'], { capture: true });
const remoteHead = await run('git', ['rev-parse', `origin/${branch}`], { capture: true });
if (localHead !== remoteHead) {
  throw new Error(`本地 ${branch} 与 origin/${branch} 不一致，请先同步后再发版`);
}

// 先验证再改版本，检查失败时不会在工作区留下半成品版本号。
await run('npm', ['run', 'typecheck']);
await run('npm', ['test']);

// 只改文件，不让 npm 自己提交或打 tag；桌面端版本随后由共享脚本统一同步。
const currentPackage = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
if (currentPackage.version !== requested && !['patch', 'minor', 'major'].includes(requested)) {
  await run('npm', ['version', requested, '--no-git-tag-version']);
} else if (currentPackage.version !== requested) {
  await run('npm', ['version', requested, '--no-git-tag-version']);
} else {
  console.log(`版本已是 ${requested}，跳过版本号更新`);
}
await syncDesktopVersion();

const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version);
const tag = `v${version}`;

try {
  await run('git', ['rev-parse', '--verify', `refs/tags/${tag}`], { capture: true });
  throw new Error(`tag ${tag} 已存在`);
} catch (error) {
  if (error instanceof Error && error.message === `tag ${tag} 已存在`) throw error;
}

await run('git', ['add', '--', ...VERSION_FILES]);
await run('git', ['commit', '--allow-empty', '-m', `release: ${tag}`]);
await run('git', ['tag', '-a', tag, '-m', `LibreTV ${version}`]);

console.log(`\n正在推送 ${branch} 和 ${tag}，GitHub Actions 将开始桌面热更新构建……`);
await run('git', ['push', 'origin', branch, tag]);
console.log(`\n已完成：${tag}`);
console.log('可在 GitHub Actions 查看 desktop-updater 工作流；成功后客户端即可检测到更新。');
