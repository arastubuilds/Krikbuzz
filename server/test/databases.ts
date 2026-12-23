import { inject } from 'vitest';

/** One database for each .db.test.ts file. */
export const DATABASES = ['auth', 'chat', 'feed', 'predictions', 'simulator'] as const;

export function databaseUrl(name: (typeof DATABASES)[number]): string {
  return `${inject('databaseUrl')}_${name}`;
}
