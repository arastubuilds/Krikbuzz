/** The JSON that crosses the network. The web client imports these types too. */
import type { Bucket, OverId } from './engine/predictions.js';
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

export interface Prediction extends OverId {
  runId: number;
  bucket: Bucket;
  /** Null until the over ends. */
  points: number | null;
  /** Null until the over ends, and for good if the innings ended before it was bowled. */
  overRuns: number | null;
}

export interface LeaderboardRow {
  /** Fans on the same points share a rank. */
  rank: number;
  userId: string;
  name: string;
  points: number;
  /** Predictions scored so far, and how many had the right bucket. */
  scored: number;
  correct: number;
}

/** Sent to everyone watching when an over's predictions have been scored. */
export interface LeaderboardMessage {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardRow[];
}

export const CHAT_MAX_LENGTH = 300;

export interface ChatMessage {
  type: 'chat';
  matchId: string;
  id: number;
  user: { id: string; name: string };
  text: string;
  at: string;
}

/** Everything the WebSocket sends. Only balls have a seq and are replayed. */
export type LiveMessage = BallMessage | LeaderboardMessage | ChatMessage;

export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}
