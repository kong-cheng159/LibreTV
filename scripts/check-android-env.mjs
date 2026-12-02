import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk');
const required = [
  ['platform-tools', path.join(sdk, 'platform-tools')],
  ['build-tools', path.join(sdk, 'build-tools')],
  ['platforms;android-35', path.join(sdk, 'platforms', 'android-35')],
  ['cmdline-tools', path.join(sdk, 'cmdline-tools')],
  ['NDK', path.join(sdk, 'ndk')],
];
const missing = required.filter(([, target]) => !fs.existsSync(target));
if (missing.length) {
  console.error('Android 构建环境不完整，缺少：');
  for (const [name] of missing) console.error(`  - ${name}`);
  console.error(`\nSDK 路径：${sdk}`);
  console.error('请安装 Android Studio，并在 SDK Manager 中安装 Android 35、Build-tools、Platform-tools、Command-line Tools 和 NDK。');
  process.exit(1);
}
console.log(`Android SDK 检查通过：${sdk}`);
