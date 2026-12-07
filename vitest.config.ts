import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { '@core': fileURLToPath(new URL('./core/src', import.meta.url)) } },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 180000, hookTimeout: 180000, pool: 'forks' },
});
