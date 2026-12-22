/** The JSON that crosses the network. The web client imports these types too. */
import type { BallEvent, Team } from './engine/types.js';

/** The message fans receive, live or replayed, over REST and WebSocket alike. */
export interface BallMessage extends BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  /** Changes when the demo starts a new match. */
  runId: number;
  commentary: string | null;
  at: string;
}

export interface MatchDetail {
  id: string;
  name: string;
  lastSeq: number;
  /** The match being played now, or the one that just ended. Null before the first ball. */
  run: {
    id: number;
    /** A client that only wants this match connects with since = firstSeq - 1. */
    firstSeq: number;
    /** The team batting first, then the team batting second. */
    teams: [Team, Team];
    oversPerInnings: number;
  } | null;
  /** The latest score, or null before the first ball. */
  score: (BallEvent['score'] & { battingTeam: string; innings: 1 | 2 }) | null;
  /** How the match before this one ended. */
  previousResult: string | null;
}

export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}
