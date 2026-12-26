import { generateMatch, GENERATOR_VERSION } from '../engine/generate.js';
import type { BallEvent } from '../engine/types.js';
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

export interface ScriptBall {
  scriptId: number;
  idx: number;
  event: BallEvent;
}

/** Every ball the demo can play that has no line yet, in order. */
export async function missingCommentary(pool: Pool): Promise<ScriptBall[]> {
  const { rows } = await pool.query<ScriptBall>(
    `SELECT b.script_id AS "scriptId", b.idx, b.event FROM script_balls b JOIN scripts s ON s.id = b.script_id
     WHERE b.commentary IS NULL AND s.generator_version = $1 ORDER BY b.script_id, b.idx`,
    [GENERATOR_VERSION],
  );
  return rows;
}

export async function playingNow(pool: Pool, matchId: string): Promise<{ scriptId: number; nextIdx: number } | undefined> {
  const { rows } = await pool.query<{ scriptId: number; nextIdx: number }>(
    'SELECT script_id AS "scriptId", next_idx AS "nextIdx" FROM runs WHERE match_id = $1 AND ended_at IS NULL',
    [matchId],
  );
  return rows[0];
}

/** Saves lines for later plays of the match, and fills in balls already bowled without one. */
export async function saveCommentary(pool: Pool, scriptId: number, lines: { idx: number; line: string }[]): Promise<void> {
  const values = [scriptId, lines.map((l) => l.idx), lines.map((l) => l.line)];
  const from = 'unnest($2::int[], $3::text[]) AS l (idx, line)';
  await pool.query(`UPDATE script_balls b SET commentary = l.line FROM ${from} WHERE b.script_id = $1 AND b.idx = l.idx`, values);
  await pool.query(
    `UPDATE balls b SET commentary = l.line FROM ${from}, runs r
     WHERE r.script_id = $1 AND b.run_id = r.id AND b.idx = l.idx AND b.commentary IS NULL`,
    values,
  );
}
