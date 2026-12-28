import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Direct-connection tests control DNS locally. Proxy tests configure their own proxy.
    env: { LIBRETV_HTTP_PROXY: '', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' },
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
});
