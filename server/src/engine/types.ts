/** Runs on one delivery, split the way a scorer writes them down. */
export interface DeliveryRuns {
  /** Off the bat. */
  batter: number;
  /** All runs on a wide, including the 1-run penalty. */
  wides: number;
  /** The no-ball penalty only: 0 or 1. Runs hit off a no-ball go in `batter`. */
  noBalls: number;
  byes: number;
  legByes: number;
}

export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'hit wicket' | 'run out';

export interface Wicket {
  kind: WicketKind;
  playerOut: string;
  /** Catcher, stumper or thrower. */
  fielder: string | null;
  /** Run outs only: had the batters crossed on the run that was not completed? */
  crossed: boolean;
}

/** What happened on one ball. Everything else is calculated from this. */
export interface Delivery {
  bowler: string;
  runs: DeliveryRuns;
  /** The bat sent the ball to or over the rope. */
  boundary: boolean;
  wicket: Wicket | null;
}

export type Role = 'bat' | 'keep' | 'all' | 'bowl';

export interface Player {
  name: string;
  role: Role;
}

export interface Team {
  code: string;
  name: string;
  /** In batting order. */
  players: Player[];
}

export interface BatterCard {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissal: { kind: WicketKind; bowler: string; fielder: string | null } | null;
}

export interface BowlerCard {
  name: string;
  legalBalls: number;
  maidens: number;
  /** Byes and leg byes are not charged to the bowler. */
  runs: number;
  /** Run outs are not credited to the bowler. */
  wickets: number;
}

export interface InningsState {
  number: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  /** Runs needed to win. Null in the first innings. */
  target: number | null;
  striker: string | null;
  nonStriker: string | null;
  /** Batters still to come, in order. */
  waiting: string[];
  batters: BatterCard[];
  bowlers: BowlerCard[];
  fallOfWickets: { wicket: number; runs: number; overs: string; playerOut: string }[];
  /** The over in progress. Reset by the first ball of the next over. */
  over: { number: number; bowler: string | null; runs: number; bowlerRuns: number; complete: boolean };
  previousBowler: string | null;
  freeHit: boolean;
  complete: boolean;
}

export type MatchResult =
  | { kind: 'won'; winner: string; by: number; unit: 'runs' | 'wickets'; text: string }
  | { kind: 'tie'; text: string };

export interface MatchState {
  oversPerInnings: number;
  /** The team batting first, then the team batting second. */
  teams: [Team, Team];
  innings: InningsState[];
  result: MatchResult | null;
}

/** One ball as stored and broadcast, before it is given a seq and a time. */
export interface BallEvent {
  innings: 1 | 2;
  /** 1-based: the first over is 1. This is the number predictions use. */
  over: number;
  /** 1 to 6. A wide or no-ball has the same number as the ball that replaces it. */
  ball: number;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  runs: DeliveryRuns & { total: number };
  legal: boolean;
  freeHit: boolean;
  boundary: boolean;
  wicket: Wicket | null;
  /** The innings score after this ball. */
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    /** Scoreboard notation, such as "3.2". */
    overs: string;
    runRate: number;
    target: number | null;
  };
  /** All runs in this over so far, extras included. Decides prediction buckets. */
  overRuns: number;
  /** No more balls in this over: six legal balls, or the innings ended. */
  endsOver: boolean;
  endsInnings: boolean;
  result: MatchResult | null;
}
