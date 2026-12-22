import type { BallEvent } from '../engine/types.js';
import type { Pool } from './pool.js';

/** The message fans receive, live or replayed. */
export interface BallMessage extends BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  /** Changes when the demo starts a new match. */
  runId: number;
  commentary: string | null;
  at: string;
}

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

/** Every stored ball after `since`, oldest first. */
export async function ballsSince(pool: Pool, matchId: string, since: number): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT match_id, seq, run_id, event, commentary, created_at
     FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq`,
    [matchId, since],
  );
  return rows.map(toBallMessage);
}
