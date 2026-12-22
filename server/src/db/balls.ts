import type { BallEvent } from '../engine/types.js';
import type { BallMessage } from '../protocol.js';
import type { Pool } from './pool.js';

export interface BallRow {
  match_id: string;
  seq: number;
  run_id: number;
  event: BallEvent;
  commentary: string | null;
  created_at: Date;
}

export function toBallMessage(row: BallRow): BallMessage {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: row.seq,
    runId: row.run_id,
    ...row.event,
    commentary: row.commentary,
    at: row.created_at.toISOString(),
  };
}

/** Stored balls after `since`, oldest first: all of them, or the first `limit`. */
export async function ballsSince(
  pool: Pool,
  matchId: string,
  since: number,
  limit: number | null = null,
): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT match_id, seq, run_id, event, commentary, created_at
     FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`,
    [matchId, since, limit],
  );
  return rows.map(toBallMessage);
}

const PAGE = 500;

/**
 * Every stored ball after `since`, a page at a time. Days of balls do not fit in
 * memory, so anything that sends them to a client should send page by page.
 */
export async function* ballPages(pool: Pool, matchId: string, since: number): AsyncGenerator<BallMessage[]> {
  for (;;) {
    const page = await ballsSince(pool, matchId, since, PAGE);
    if (page.length) yield page;
    if (page.length < PAGE) return;
    since = page.at(-1)!.seq;
  }
}
