import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const ENV_FILE = fileURLToPath(new URL('../../.env', import.meta.url));

/** Gives the database tests an empty database. */
export default async function setup(project: TestProject): Promise<void> {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz_test');
  const database = url.pathname.slice(1);
  if (!/^\w+_test$/.test(database)) throw new Error('TEST_DATABASE_URL must name a database ending in _test');

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect().catch((err: Error) => {
    throw new Error(`No database to test against. Run "pnpm db:up" first. (${err.message})`);
  });
  await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${database}`);
  await client.end();
  project.provide('databaseUrl', url.href);
}
