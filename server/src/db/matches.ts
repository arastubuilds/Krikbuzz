import type { BallEvent, MatchResult, Team } from '../engine/types.js';
import type { MatchDetail } from '../protocol.js';
import type { Pool } from './pool.js';

interface MatchRow {
  id: string;
  name: string;
  last_seq: number;
  run_id: number | null;
  first_seq: number;
  batting_first: Team;
  batting_second: Team;
  overs_per_innings: number;
  last_event: BallEvent;
  previous_result: MatchResult | null;
}

/** All matches, or just the one with this id. */
export async function matchDetails(pool: Pool, id: string | null = null): Promise<MatchDetail[]> {
  const { rows } = await pool.query<MatchRow>(
    `SELECT m.id, m.name, m.last_seq, run.id AS run_id, first.seq AS first_seq,
            s.batting_first, s.batting_second, s.overs_per_innings,
            latest.event AS last_event, previous.result AS previous_result
     FROM matches m
     LEFT JOIN LATERAL (
       -- The next run exists before its first ball. It is not public until then.
       SELECT id, script_id FROM runs WHERE match_id = m.id AND next_idx > 0 ORDER BY id DESC LIMIT 1
     ) run ON true
     LEFT JOIN scripts s ON s.id = run.script_id
     LEFT JOIN balls first ON first.run_id = run.id AND first.idx = 0
     LEFT JOIN balls latest ON latest.match_id = m.id AND latest.seq = m.last_seq
     -- The ball just before this run is the last ball of the run before it.
     LEFT JOIN LATERAL (
       SELECT event->'result' AS result FROM balls WHERE match_id = m.id AND seq = first.seq - 1
     ) previous ON true
     WHERE $1::text IS NULL OR m.id = $1
     ORDER BY m.created_at, m.id`,
    [id],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    lastSeq: r.last_seq,
    run:
      r.run_id === null
        ? null
        : {
            id: r.run_id,
            firstSeq: r.first_seq,
            teams: [r.batting_first, r.batting_second],
            oversPerInnings: r.overs_per_innings,
          },
    score:
      r.run_id === null
        ? null
        : { ...r.last_event.score, battingTeam: r.last_event.battingTeam, innings: r.last_event.innings },
    previousResult: r.previous_result?.text ?? null,
  }));
}

/** Null if the match does not exist. */
export async function lastSeq(pool: Pool, id: string): Promise<number | null> {
  const { rows } = await pool.query<{ last_seq: number }>('SELECT last_seq FROM matches WHERE id = $1', [id]);
  return rows[0]?.last_seq ?? null;
}
