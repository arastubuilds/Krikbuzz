import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { DATABASES } from './databases.js';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const ENV_FILE = fileURLToPath(new URL('../../.env', import.meta.url));

/** Gives each database test file its own empty database, so the files can run side by side. */
export default async function setup(project: TestProject): Promise<void> {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz_test');
  const base = url.pathname.slice(1);
  if (!/^\w+_test$/.test(base)) throw new Error('TEST_DATABASE_URL must name a database ending in _test');

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect().catch((err: Error) => {
    throw new Error(`No database to test against. Run "pnpm db:up" first. (${err.message})`);
  });
  for (const name of DATABASES) {
    await client.query(`DROP DATABASE IF EXISTS ${base}_${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${base}_${name}`);
  }
  await client.end();
  project.provide('databaseUrl', url.href);
}
