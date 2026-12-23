import { toBallMessage, type BallRow } from './db/balls.js';
import { transaction, type Client, type Pool } from './db/pool.js';
import { GENERATOR_VERSION } from './engine/generate.js';
import type { BallMessage } from './protocol.js';

export interface SimulatorOptions {
  matchId: string;
  intervalMs: number;
  poolSize: number;
}

export type TickResult = { ball: BallMessage; waitMs: number } | { ball: null; waitMs: number };

export async function ensureMatch(pool: Pool, id: string, name: string): Promise<void> {
  await pool.query('INSERT INTO matches (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [id, name]);
}

/**
 * Bowls the next ball if it is due, and stores it.
 *
 * All progress lives in the database and the match row is locked while a ball is
 * bowled. So a restart carries on from the next ball, two servers never bowl the
 * same one, and balls are committed in seq order: a reader who has seen seq N can
 * never have an earlier ball appear behind them.
 */
export async function tick(pool: Pool, { matchId, intervalMs, poolSize }: SimulatorOptions): Promise<TickResult> {
  return transaction(pool, async (db) => {
    // NO KEY, so saving a chat message, which refers to this row, never waits or makes us wait.
    const match = await db.query<{ last_seq: number }>('SELECT last_seq FROM matches WHERE id = $1 FOR NO KEY UPDATE', [matchId]);
    if (!match.rows[0]) throw new Error(`match ${matchId} does not exist`);

    // Read the clock only once the lock is held: another server may have just bowled.
    const due = await db.query<{ wait: number | null }>(
      `SELECT ($2 - extract(epoch FROM clock_timestamp() - last_ball_at) * 1000)::float8 AS wait
       FROM matches WHERE id = $1`,
      [matchId, intervalMs],
    );
    const wait = due.rows[0]?.wait ?? 0;
    if (wait > 0) return { ball: null, waitMs: Math.min(wait, intervalMs) };

    const run = (await liveRun(db, matchId)) ?? (await startRun(db, matchId, poolSize));
    const stored = await db.query<BallRow>(
      `INSERT INTO balls (match_id, seq, run_id, idx, innings, over_no, event, commentary, created_at)
       SELECT $1, $2, $3, idx, (event->>'innings')::smallint, (event->>'over')::smallint,
              event, commentary, clock_timestamp()
       FROM script_balls WHERE script_id = $4 AND idx = $5
       RETURNING match_id, seq, run_id, event, commentary, created_at`,
      [matchId, match.rows[0].last_seq + 1, run.id, run.script_id, run.next_idx],
    );
    const row = stored.rows[0];
    if (!row) throw new Error(`script ${run.script_id} has no ball ${run.next_idx}`);

    await db.query('UPDATE matches SET last_seq = $2, last_ball_at = $3 WHERE id = $1', [matchId, row.seq, row.created_at]);
    await db.query(
      'UPDATE runs SET next_idx = next_idx + 1, ended_at = CASE WHEN $2 THEN $3::timestamptz END WHERE id = $1',
      [run.id, row.event.result !== null, row.created_at],
    );
    // The next match is set up now, so its first over can be predicted before it starts.
    if (row.event.result) await startRun(db, matchId, poolSize);
    return { ball: toBallMessage(row), waitMs: intervalMs };
  });
}

interface Run {
  id: number;
  script_id: number;
  next_idx: number;
}

async function liveRun(db: Client, matchId: string): Promise<Run | undefined> {
  const { rows } = await db.query<Run>(
    'SELECT id, script_id, next_idx FROM runs WHERE match_id = $1 AND ended_at IS NULL',
    [matchId],
  );
  return rows[0];
}

/** Picks at random from the least played scripts, and never the same one twice in a row. */
async function startRun(db: Client, matchId: string, poolSize: number): Promise<Run> {
  const { rows } = await db.query<Run>(
    `INSERT INTO runs (match_id, script_id)
     SELECT $1, s.id FROM scripts s
     WHERE s.generator_version = $2 AND s.seed <= $3
     ORDER BY
       s.id IS NOT DISTINCT FROM (SELECT script_id FROM runs WHERE match_id = $1 ORDER BY id DESC LIMIT 1),
       (SELECT count(*) FROM runs r WHERE r.match_id = $1 AND r.script_id = s.id),
       random()
     LIMIT 1
     RETURNING id, script_id, next_idx`,
    [matchId, GENERATOR_VERSION, poolSize],
  );
  if (!rows[0]) throw new Error('the script pool is empty');
  return rows[0];
}

/**
 * Keeps a match going until stopped. `onBall` is called after the ball is stored,
 * one ball at a time and in order.
 */
export function startSimulator(
  pool: Pool,
  options: SimulatorOptions,
  onBall: (ball: BallMessage) => void,
): { stop: () => Promise<void> } {
  const stopping = new AbortController();
  let failures = 0;

  const loop = async () => {
    while (!stopping.signal.aborted) {
      let waitMs: number;
      try {
        const started = performance.now();
        const result = await tick(pool, options);
        failures = 0;
        if (result.ball) {
          try {
            onBall(result.ball);
          } catch (err) {
            console.error(`onBall failed for seq ${result.ball.seq}:`, err);
          }
          // Take off the time spent writing, so balls do not drift apart.
          waitMs = result.waitMs - (performance.now() - started);
        } else {
          waitMs = result.waitMs;
        }
      } catch (err) {
        failures += 1;
        waitMs = Math.min(2_000, 100 * 2 ** failures);
        console.error(`could not bowl a ball, retrying in ${waitMs} ms:`, reason(err));
      }
      await sleep(waitMs, stopping.signal);
    }
  };
  const finished = loop();

  return {
    stop: () => {
      stopping.abort();
      return finished;
    },
  };
}

/** A refused connection has an empty message and only a code. */
function reason(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  return err.message || (err as NodeJS.ErrnoException).code || err.name;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, Math.ceil(ms)));
    signal.addEventListener('abort', done);
  });
}
