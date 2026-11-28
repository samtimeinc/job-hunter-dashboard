import { defineConfig } from 'vitest/config';

/**
 * Discovery guard: `npm run build` emits compiled `__tests__` into dist/
 * (the build runs BEFORE the test step in CI), and Vitest's default glob
 * happily discovers both copies — doubling the file/test counts and running
 * stale compiled suites against fresh source. Keep tests to src/.
 */
export default defineConfig({
  test: {
    include: ['src/**/__tests__/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
