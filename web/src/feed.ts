import { applyDelivery, startMatch } from '@krikbuzz/server/engine/scoring';
import type { MatchState } from '@krikbuzz/server/engine/types';
import type { BallMessage, MatchDetail } from '@krikbuzz/server/protocol';

/** Everything the page knows about the match, built from stored balls only. */
export interface Feed {
  detail: MatchDetail | null;
  /** The full scorecard so far, worked out with the server's own scoring rules. */
  match: MatchState | null;
  /** Balls of the match being shown, oldest first. */
  balls: BallMessage[];
  /** Where to resume from after losing the connection. */
  lastSeq: number;
  /** Balls of a newer match, kept until we know which teams are playing it. */
  upcoming: BallMessage[];
}

export const emptyFeed: Feed = { detail: null, match: null, balls: [], lastSeq: 0, upcoming: [] };

/** Takes in what the server says about the match. Starts a fresh scorecard if a new one has begun. */
export function withDetail(feed: Feed, detail: MatchDetail): Feed {
  const { run } = detail;
  if (!run || run.id === feed.detail?.run?.id) return { ...feed, detail };
  const fresh: Feed = {
    detail,
    match: startMatch(...run.teams, run.oversPerInnings),
    balls: [],
    lastSeq: run.firstSeq - 1,
    upcoming: [],
  };
  return withBalls(fresh, feed.upcoming).feed;
}

/**
 * Adds balls in order. Ignores repeats, and stops with `gap` set at the first
 * missing ball, because a scorecard with a hole in it would be wrong.
 */
export function withBalls(feed: Feed, incoming: BallMessage[]): { feed: Feed; gap: boolean } {
  let { match, lastSeq } = feed;
  const balls: BallMessage[] = [];
  const upcoming: BallMessage[] = [];
  let gap = false;
  for (const ball of incoming) {
    if (ball.seq <= lastSeq) continue;
    if (ball.seq !== lastSeq + 1) {
      gap = true;
      break;
    }
    lastSeq = ball.seq;
    if (match && ball.runId === feed.detail?.run?.id) {
      match = applyDelivery(match, ball).match;
      balls.push(ball);
    } else {
      upcoming.push(ball);
    }
  }
  if (lastSeq === feed.lastSeq) return { feed, gap };
  return {
    feed: { ...feed, match, lastSeq, balls: [...feed.balls, ...balls], upcoming: [...feed.upcoming, ...upcoming] },
    gap,
  };
}
