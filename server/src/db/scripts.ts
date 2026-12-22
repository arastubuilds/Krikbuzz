import { generateMatch, GENERATOR_VERSION } from '../engine/generate.js';
import { transaction, type Pool } from './pool.js';

/** Makes sure scripts 1 to `size` exist for this generator version. Returns how many were added. */
export async function ensureScriptPool(pool: Pool, size: number): Promise<number> {
  const { rows } = await pool.query<{ seed: number }>('SELECT seed FROM scripts WHERE generator_version = $1', [
    GENERATOR_VERSION,
  ]);
  const existing = new Set(rows.map((r) => r.seed));
  let added = 0;
  for (let seed = 1; seed <= size; seed++) {
    if (existing.has(seed)) continue;
    const script = generateMatch(seed);
    await transaction(pool, async (db) => {
      const inserted = await db.query<{ id: number }>(
        `INSERT INTO scripts (generator_version, seed, batting_first, batting_second, overs_per_innings, ball_count)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (generator_version, seed) DO NOTHING RETURNING id`,
        [GENERATOR_VERSION, seed, script.battingFirst, script.battingSecond, script.oversPerInnings, script.balls.length],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) return; // Another server added it first.
      await db.query(
        `INSERT INTO script_balls (script_id, idx, event)
         SELECT $1, ordinality - 1, value FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY`,
        [id, JSON.stringify(script.balls)],
      );
      added += 1;
    });
  }
  return added;
}
