import { BUCKETS, EXACT_POINTS, openOver, pointsFor, type Bucket, type OverId } from '../engine/predictions.js';
import type { BallEvent } from '../engine/types.js';
import type { LeaderboardRow, Prediction } from '../protocol.js';
import type { Pool } from './pool.js';

const LEADERBOARD_ROWS = 20;

interface Row {
  run_id: number;
  innings: 1 | 2;
  over_no: number;
  bucket: Bucket;
  points: number | null;
  over_runs: number | null;
}

const COLUMNS = 'run_id, innings, over_no, bucket, points, over_runs';

function toPrediction(r: Row): Prediction {
  return { runId: r.run_id, innings: r.innings, over: r.over_no, bucket: r.bucket, points: r.points, overRuns: r.over_runs };
}

export type PredictResult =
  | { ok: true; prediction: Prediction }
  | { ok: false; why: 'no match' | 'not started' | 'started' | 'too early' | 'duplicate' };

/**
 * Saves a prediction if that over is the next to start.
 *
 * The lock needs no lock on the match, so a rush of predictions cannot hold up a
 * ball. The insert itself checks that no ball of the over is stored. Fans are only
 * sent a ball after it is stored, so nobody who has seen the over begin can pass.
 */
export async function predict(
  pool: Pool,
  matchId: string,
  userId: string,
  { innings, over, bucket }: OverId & { bucket: Bucket },
): Promise<PredictResult> {
  const { rows } = await pool.query<{ run_id: number | null; overs: number; latest: BallEvent | null }>(
    `SELECT run.id AS run_id, s.overs_per_innings AS overs, latest.event AS latest
     FROM matches m
     LEFT JOIN runs run ON run.match_id = m.id AND run.ended_at IS NULL
     LEFT JOIN scripts s ON s.id = run.script_id
     LEFT JOIN balls latest ON latest.run_id = run.id AND latest.idx = run.next_idx - 1
     WHERE m.id = $1`,
    [matchId],
  );
  const now = rows[0];
  if (!now) return { ok: false, why: 'no match' };
  if (now.run_id === null) return { ok: false, why: 'not started' };
  const open = openOver(now.latest, now.overs);
  if (open?.innings !== innings || open.over !== over) {
    const at = now.latest ?? { innings: 1, over: 0 };
    const begun = innings < at.innings || (innings === at.innings && over <= at.over);
    return { ok: false, why: begun ? 'started' : 'too early' };
  }

  const saved = await pool.query<Row>(
    `INSERT INTO predictions (run_id, innings, over_no, user_id, bucket)
     SELECT $1::bigint, $2::smallint, $3::smallint, $4::uuid, $5::text
     WHERE NOT EXISTS (
       SELECT 1 FROM balls WHERE run_id = $1 AND (innings, over_no) >= ($2, $3)
     )
     ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
    [now.run_id, innings, over, userId, bucket],
  );
  if (saved.rows[0]) return { ok: true, prediction: toPrediction(saved.rows[0]) };
  const existing = await pool.query(
    'SELECT 1 FROM predictions WHERE run_id = $1 AND innings = $2 AND over_no = $3 AND user_id = $4',
    [now.run_id, innings, over, userId],
  );
  return { ok: false, why: existing.rowCount ? 'duplicate' : 'started' };
}

/**
 * Scores every prediction whose over has finished. An over that was never bowled,
 * because the innings ended first, scores 0. Safe to repeat: anything missed, for
 * example in a crash, is picked up next time. Returns how many were scored.
 */
export async function scorePredictions(pool: Pool, matchId: string): Promise<number> {
  const { rows } = await pool.query<{ run_id: number; innings: number; over_no: number; over_runs: number | null }>(
    `SELECT p.run_id, p.innings, p.over_no, final.over_runs
     FROM (
       SELECT DISTINCT p.run_id, p.innings, p.over_no, r.ended_at
       FROM predictions p JOIN runs r ON r.id = p.run_id
       WHERE r.match_id = $1 AND p.points IS NULL
     ) p
     LEFT JOIN LATERAL (
       SELECT (event->>'overRuns')::int AS over_runs FROM balls b
       WHERE b.run_id = p.run_id AND b.innings = p.innings AND b.over_no = p.over_no AND (event->>'endsOver')::boolean
     ) final ON true
     WHERE final.over_runs IS NOT NULL OR p.ended_at IS NOT NULL OR EXISTS (
       SELECT 1 FROM balls b WHERE b.run_id = p.run_id AND (b.innings, b.over_no) > (p.innings, p.over_no)
     )`,
    [matchId],
  );
  let scored = 0;
  for (const o of rows) {
    const points = BUCKETS.map((b) => (o.over_runs === null ? 0 : pointsFor(b, o.over_runs)));
    const { rowCount } = await pool.query(
      `UPDATE predictions SET over_runs = $4, points = ($6::int[])[array_position($5::text[], bucket)]
       WHERE run_id = $1 AND innings = $2 AND over_no = $3 AND points IS NULL`,
      [o.run_id, o.innings, o.over_no, o.over_runs, BUCKETS, points],
    );
    scored += rowCount ?? 0;
  }
  return scored;
}

/** Totals across every play-through of the match. With `userId`, only that fan's row. */
export async function leaderboard(pool: Pool, matchId: string, userId: string | null = null): Promise<LeaderboardRow[]> {
  const { rows } = await pool.query<LeaderboardRow>(
    `SELECT t.rank, u.id AS "userId", u.name, t.points, t.scored, t.correct
     FROM (
       SELECT p.user_id,
              coalesce(sum(p.points), 0)::int AS points,
              count(p.over_runs)::int AS scored,
              count(*) FILTER (WHERE p.points = $4)::int AS correct,
              rank() OVER (ORDER BY coalesce(sum(p.points), 0) DESC)::int AS rank
       FROM predictions p JOIN runs r ON r.id = p.run_id
       WHERE r.match_id = $1 GROUP BY p.user_id
     ) t JOIN users u ON u.id = t.user_id
     WHERE $2::uuid IS NULL OR u.id = $2
     ORDER BY t.rank, u.name, u.id LIMIT $3`,
    [matchId, userId, LEADERBOARD_ROWS, EXACT_POINTS],
  );
  return rows;
}

/** One fan's predictions in the play-through on screen, and in the next one if it is open. */
export async function currentPredictions(pool: Pool, matchId: string, userId: string): Promise<Prediction[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM predictions
     WHERE user_id = $2 AND run_id >= (
       SELECT id FROM runs WHERE match_id = $1 AND next_idx > 0 ORDER BY id DESC LIMIT 1
     ) AND run_id IN (SELECT id FROM runs WHERE match_id = $1 ORDER BY id DESC LIMIT 2)
     ORDER BY run_id, innings, over_no`,
    [matchId, userId],
  );
  return rows.map(toPrediction);
}
