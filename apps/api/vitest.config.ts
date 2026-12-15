import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.e2e.ts', 'src/**/*.spec.ts'],
    globals: false,
    globalSetup: ['test/global-setup.ts'],
    env: { DATABASE_URL: 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', FISCAL_PROVIDER: 'mock' },
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
