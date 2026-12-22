import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/*.test.ts'], exclude: ['test/*.db.test.ts'] } },
      {
        test: {
          name: 'db',
          include: ['test/*.db.test.ts'],
          globalSetup: ['test/db.setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
