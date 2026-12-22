import {
  applyDelivery,
  BALLS_PER_OVER,
  currentInnings,
  maxOversPerBowler,
  startMatch,
} from './scoring.js';
import { TEAMS } from './teams.js';
import type { BallEvent, Delivery, InningsState, MatchState, Role, Team, WicketKind } from './types.js';

/**
 * Raise this whenever a change here, in teams.ts or in scoring.ts alters the
 * balls a seed produces. Matches from older versions then stop being picked.
 */
export const GENERATOR_VERSION = 1;
export const OVERS_PER_INNINGS = 20;

export interface MatchScript {
  battingFirst: Team;
  battingSecond: Team;
  oversPerInnings: number;
  balls: BallEvent[];
  final: MatchState;
}

/** Every pairing of teams. Stepping through them by seed gives each team a fair share of matches. */
const FIXTURES = TEAMS.flatMap((a, i) => TEAMS.slice(i + 1).map((b): [Team, Team] => [a, b]));

/** Plays a whole match. The same seed always gives the same match. */
export function generateMatch(seed: number, oversPerInnings = OVERS_PER_INNINGS): MatchScript {
  const random = mulberry32(seed);
  const pair = FIXTURES[(seed * 7) % FIXTURES.length]!;
  const [battingFirst, battingSecond] = random() < 0.5 ? pair : [pair[1], pair[0]];

  let match = startMatch(battingFirst, battingSecond, oversPerInnings);
  const balls: BallEvent[] = [];
  while (!match.result) {
    const step = applyDelivery(match, nextDelivery(match, random));
    match = step.match;
    balls.push(step.ball);
  }
  return { battingFirst, battingSecond, oversPerInnings, balls, final: match };
}

const SKILL: Record<Role, { scoring: number; risk: number }> = {
  bat: { scoring: 1.1, risk: 0.85 },
  keep: { scoring: 1.1, risk: 1 },
  all: { scoring: 1, risk: 1.15 },
  bowl: { scoring: 0.65, risk: 2 },
};

function nextDelivery(match: MatchState, random: () => number): Delivery {
  const inn = currentInnings(match);
  const batting = match.teams.find((t) => t.code === inn.battingTeam)!;
  const fielding = match.teams.find((t) => t.code === inn.bowlingTeam)!;
  const bowler = inn.over.bowler !== null && !inn.over.complete ? inn.over.bowler : pickBowler(match, inn, fielding, random);
  const skill = SKILL[batting.players.find((p) => p.name === inn.striker)!.role];
  const attack = aggression(match, inn);
  const needed = inn.target === null ? Infinity : inn.target - inn.runs;

  const delivery: Delivery = {
    bowler,
    runs: { batter: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    boundary: false,
    wicket: null,
  };
  const { runs } = delivery;

  const kind = random();
  if (kind < 0.035) {
    // The penalty can win the match, and then the ball is dead.
    const extra = pick(random, [[0, 90], [1, 5], [4, 5]] as const);
    runs.wides = Math.min(1 + extra, needed);
    return delivery;
  }
  if (kind < 0.04) {
    runs.noBalls = 1;
    if (needed === 1) return delivery;
  } else if (kind < 0.055) {
    const extra = pick(random, [[1, 80], [2, 10], [4, 10]] as const);
    if (random() < 0.7) runs.legByes = Math.min(extra, needed);
    else runs.byes = Math.min(extra, needed);
    return delivery;
  }

  const protectedBall = runs.noBalls === 1 || inn.freeHit;
  if (random() < 0.046 * skill.risk * attack) {
    if (!protectedBall) {
      const how = pick<WicketKind>(random, [['caught', 62], ['bowled', 18], ['lbw', 10], ['stumped', 3], ['run out', 6.5], ['hit wicket', 0.5]]);
      if (how !== 'run out') {
        const keeper = fielding.players.find((p) => p.role === 'keep')!.name;
        const fielder = how === 'stumped' ? keeper : how === 'caught' ? anyPlayer(fielding, random) : null;
        delivery.wicket = { kind: how, playerOut: inn.striker!, fielder, crossed: false };
        return delivery;
      }
      // Run out going for the next run.
      runs.batter = Math.min(pick(random, [[0, 55], [1, 45]] as const), needed);
      if (runs.batter < needed) {
        delivery.wicket = {
          kind: 'run out',
          playerOut: random() < 0.5 ? inn.striker! : inn.nonStriker!,
          fielder: anyPlayer(fielding, random),
          crossed: random() < 0.4,
        };
      }
      return delivery;
    }
  }

  const power = skill.scoring * attack * (protectedBall ? 1.4 : 1);
  const hit = pick(random, [[0, 34 / power], [1, 39], [2, 7], [3, 0.5], [4, 12 * power], [6, 5.5 * power * power]] as const);
  if (hit === 4 || hit === 6) {
    // A boundary counts in full even when fewer runs were needed.
    runs.batter = hit;
    delivery.boundary = true;
  } else {
    runs.batter = Math.min(hit, needed - runs.noBalls);
  }
  return delivery;
}

/** How hard the batters are swinging: about 1 is normal. */
function aggression(match: MatchState, inn: InningsState): number {
  const total = match.oversPerInnings * BALLS_PER_OVER;
  const progress = inn.legalBalls / total;
  const phase = progress < 0.3 ? 1.05 : progress < 0.75 ? 0.9 : 1.3;
  if (inn.target === null) return phase;
  const required = ((inn.target - inn.runs) * BALLS_PER_OVER) / (total - inn.legalBalls);
  return Math.min(1.7, Math.max(0.75, phase * (0.45 + required / 18)));
}

/** Six bowlers share the overs, so there is always one who may bowl next. */
function pickBowler(match: MatchState, inn: InningsState, fielding: Team, random: () => number): string {
  const limit = maxOversPerBowler(match.oversPerInnings);
  const last = inn.over.complete ? inn.over.bowler : inn.previousBowler;
  const options = fielding.players
    .filter((p) => (p.role === 'bowl' || p.role === 'all') && p.name !== last)
    .map((p) => {
      const bowled = (inn.bowlers.find((b) => b.name === p.name)?.legalBalls ?? 0) / BALLS_PER_OVER;
      return [p.name, Math.max(0, limit - bowled) * (p.role === 'bowl' ? 2 : 1)] as const;
    })
    .filter(([, weight]) => weight > 0);
  return pick(random, options);
}

function anyPlayer(team: Team, random: () => number): string {
  return team.players[Math.floor(random() * team.players.length)]!.name;
}

function pick<T>(random: () => number, options: readonly (readonly [T, number])[]): T {
  let roll = random() * options.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of options) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return options[options.length - 1]![0];
}

/** Small seeded random number generator, so matches can be reproduced. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
