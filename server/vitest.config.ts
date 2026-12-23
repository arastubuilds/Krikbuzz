import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/*.test.ts'],
          exclude: ['test/*.db.test.ts'],
          testTimeout: 30_000, // Some check 150 whole matches, which is slow on a busy computer.
        },
      },
      {
        test: {
          name: 'db',
          include: ['test/*.db.test.ts'],
          globalSetup: ['test/db.setup.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
