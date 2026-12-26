import { defineConfig } from 'vitest/config';

/** Runs against a preview that is already up: SPRAWL_URL=http://… pnpm test:browser */
export default defineConfig({
  test: { include: ['tests/browser/*.test.ts'], environment: 'node', testTimeout: 60_000, hookTimeout: 30_000, maxConcurrency: 3 }
});
