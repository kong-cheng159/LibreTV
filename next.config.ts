import type { NextConfig } from 'next';
import fs from 'node:fs';
import path from 'node:path';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

/** 版本号以 package.json 为单一来源，构建时注入 process.env.APP_VERSION（/api/status 使用） */
function readAppVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const nextConfig: NextConfig = {
  // standalone 仅在 Docker 镜像（DOCKER_BUILD=1）或桌面安装包（DESKTOP_BUILD=1）时输出。
  // 本地 next start 不支持 standalone，故按环境切换。
  output:
    process.env.MOBILE_BUILD === '1'
      ? 'export'
      : process.env.DOCKER_BUILD === '1' || process.env.DESKTOP_BUILD === '1'
        ? 'standalone'
        : undefined,
  reactStrictMode: true,
  serverExternalPackages: ['ws', 'qrcode'],
  env: { APP_VERSION: readAppVersion() },
  // 采集站/豆瓣等上游地址在运行时由用户配置，构建期无法枚举，关闭图片优化改用 <img>
  images: { unoptimized: true },
};

export default function config(phase: string): NextConfig {
  return {
    ...nextConfig,
    // 不同端口的开发服务不能共享 Webpack 输出；生产构建继续使用 .next。
    distDir: phase === PHASE_DEVELOPMENT_SERVER
      ? process.env.NEXT_DEV_DIST_DIR || `.next-dev-${process.env.PORT || (process.env.DESKTOP_MODE === '1' ? '18080' : '8080')}`
      : '.next',
  };
}
