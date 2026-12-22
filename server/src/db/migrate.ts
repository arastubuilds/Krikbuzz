import { readdir, readFile } from 'node:fs/promises';
import { transaction, type Pool } from './pool.js';

// Resolves to server/migrations from both src/db and dist/db.
const MIGRATIONS = new URL('../../migrations/', import.meta.url);
const LOCK = 727_001;

/** Applies new .sql files in name order. Safe when several servers start together. */
export async function migrate(pool: Pool): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
  return transaction(pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    await db.query(
      'CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await db.query<{ name: string }>('SELECT name FROM migrations');
    const done = new Set(rows.map((r) => r.name));
    const applied = files.filter((f) => !done.has(f));
    for (const file of applied) {
      await db.query(await readFile(new URL(file, MIGRATIONS), 'utf8'));
      await db.query('INSERT INTO migrations (name) VALUES ($1)', [file]);
    }
    return applied;
  });
}
