import { outcome, plural } from '../engine/describe.js';
import { BALLS_PER_OVER, currentInnings, formatOvers, runRate } from '../engine/scoring.js';
import type { BallEvent, BatterCard, BowlerCard, InningsState, MatchState } from '../engine/types.js';

export const TOPICS = [
  'score', 'top_scorer', 'top_bowler', 'most_sixes', 'most_fours', 'player', 'batters', 'bowler', 'run_rate', 'extras',
  'chase', 'result', 'previous_result', 'last_wicket', 'over', 'teams', 'unsupported',
] as const;

export interface Intent {
  topic: (typeof TOPICS)[number];
  /** A full name, or "". */
  player: string;
  /** A team code, or "". */
  team: string;
  /** 1-based. 0 is the latest over. */
  over: number;
}

export const CANNOT_ANSWER = 'I can only answer from this match’s scorecard, and that isn’t in it.';

/** What an answer may use. All of it comes from stored balls. */
export interface Facts {
  match: MatchState;
  balls: BallEvent[];
  /** How the match before this one ended. */
  previousResult: string | null;
}

/** Turns a topic into an answer. Every number here is worked out by this code. */
export function answerFrom(intent: Intent, facts: Facts): string {
  const { topic, player, team } = intent;
  const { match, balls, previousResult } = facts;
  const name = (code: string) => match.teams.find((t) => t.code === code)!.name;
  if (team && !match.teams.some((t) => t.code === team)) return CANNOT_ANSWER;
  // The engine moves to the second innings as soon as the first ends.
  const started = match.innings.filter((i) => i.number === 1 || i.batters.some((b) => b.balls > 0) || i.runs > 0);
  const now = started.at(-1)!;
  const batting = started.filter((i) => !team || i.battingTeam === team);
  const bowling = started.filter((i) => !team || i.bowlingTeam === team);
  const total = (i: InningsState) => `${i.runs}/${i.wickets} in ${formatOvers(i.legalBalls)} overs`;
  if (team && !batting.length && ['score', 'top_scorer', 'most_sixes', 'most_fours', 'run_rate', 'extras', 'over'].includes(topic)) {
    return `${name(team)} have not batted yet.`;
  }

  switch (topic) {
    case 'score':
      return batting.map((i) => `${name(i.battingTeam)} ${i.complete ? 'made' : 'are'} ${total(i)}.`).reverse().join(' ');

    case 'top_scorer': {
      const best = leaders(batting.flatMap((i) => i.batters), (b) => b.runs, (b) => -b.balls);
      return best.length ? `${best.map((b) => `${b.name}, with ${batted(b)}`).join('; and ')}.` : 'Nobody has scored a run yet.';
    }
    case 'top_bowler': {
      const best = leaders(bowling.flatMap((i) => i.bowlers), (b) => b.wickets, (b) => -b.runs);
      return best.length ? `${best.map((b) => `${b.name}, with ${bowled(b)}`).join('; and ')}.` : 'Nobody has taken a wicket yet.';
    }
    case 'most_sixes':
    case 'most_fours': {
      const [key, noun] = topic === 'most_sixes' ? (['sixes', 'six'] as const) : (['fours', 'four'] as const);
      const best = leaders(batting.flatMap((i) => i.batters), (b) => b[key]);
      if (!best.length) return `Nobody has hit a ${noun} yet.`;
      const count = best[0]![key];
      return `${list(best.map((b) => b.name))}, with ${count} ${count === 1 ? noun : key}${best.length > 1 ? ' each' : ''}.`;
    }

    case 'player': {
      const side = match.teams.find((t) => t.players.some((p) => p.name === player));
      if (!side) return CANNOT_ANSWER;
      const bat = started.flatMap((i) => i.batters).find((b) => b.name === player);
      const bowl = started.flatMap((i) => i.bowlers).find((b) => b.name === player);
      const parts = [
        bat && `${bat.dismissal ? 'made' : 'has made'} ${batted(bat)}${bat.balls ? `, strike rate ${((bat.runs * 100) / bat.balls).toFixed(1)}` : ''}`,
        bowl && `has bowled ${bowled(bowl)}, economy ${runRate(bowl.runs, bowl.legalBalls).toFixed(2)}`,
      ].filter(Boolean);
      return parts.length ? `${player} ${parts.join(', and ')}.` : `${player} has not batted or bowled in this match yet.`;
    }
    case 'batters': {
      if (now.complete) return 'Nobody is batting right now. The innings is over.';
      const pair = now.batters.filter((b) => b.name === now.striker || b.name === now.nonStriker);
      return `${list(pair.map((b) => `${b.name} (${plural(b.runs, 'run')} from ${plural(b.balls, 'ball')})`))} are batting for ${name(now.battingTeam)}.`;
    }
    case 'bowler': {
      const bowler = now.bowlers.find((b) => b.name === now.over.bowler);
      return bowler ? `${bowler.name} ${now.over.complete || now.complete ? 'bowled the latest over' : 'is bowling'}, with ${bowled(bowler)}.` : 'Nobody has bowled yet.';
    }

    case 'run_rate':
      return batting.map((i) => `${name(i.battingTeam)} ${i.complete ? 'scored' : 'are scoring'} at ${runRate(i.runs, i.legalBalls).toFixed(2)} an over.`).reverse().join(' ');
    case 'extras':
      return batting
        .map(({ battingTeam, extras: e }) => {
          const sum = e.wides + e.noBalls + e.byes + e.legByes;
          return `${name(battingTeam)} have had ${plural(sum, 'extra')}: ${plural(e.wides, 'wide')}, ${plural(e.noBalls, 'no-ball')}, ${plural(e.byes, 'bye')} and ${plural(e.legByes, 'leg bye')}.`;
        })
        .reverse()
        .join(' ');

    case 'chase': {
      if (match.result) return `${match.result.text}.`;
      const chasing = currentInnings(match);
      if (chasing.target === null) return `There is no target yet. ${name(chasing.battingTeam)} are batting first.`;
      const [runs, left] = [chasing.target - chasing.runs, match.oversPerInnings * BALLS_PER_OVER - chasing.legalBalls];
      return `${name(chasing.battingTeam)} need ${plural(runs, 'run')} from ${plural(left, 'ball')} to reach ${chasing.target}, a rate of ${runRate(runs, left).toFixed(2)} an over.`;
    }
    case 'result':
      if (match.result) return `${match.result.text}.`;
      return `The match is not over. ${answerFrom({ ...intent, topic: currentInnings(match).target === null ? 'score' : 'chase', team: '' }, facts)}`;
    case 'previous_result':
      return previousResult ? `The match before this one: ${previousResult}.` : CANNOT_ANSWER;

    case 'last_wicket': {
      const innings = batting.findLast((i) => i.fallOfWickets.length);
      if (!innings) return 'No wicket has fallen yet.';
      const fall = innings.fallOfWickets.at(-1)!;
      const out = innings.batters.find((b) => b.name === fall.playerOut)!;
      return `${out.name}, ${howOut(out)} for ${plural(out.runs, 'run')}, at ${fall.runs}/${fall.wicket} after ${fall.overs} overs.`;
    }
    case 'over': {
      const bowledTo = balls.filter((b) => !team || b.battingTeam === team);
      const last = bowledTo.findLast((b) => !intent.over || b.over === intent.over);
      if (!last) return 'That over has not been bowled yet.';
      const over = balls.filter((b) => b.innings === last.innings && b.over === last.over);
      const wickets = over.filter((b) => b.wicket).length;
      return `Over ${last.over} to ${name(last.battingTeam)}, bowled by ${last.bowler}: ${plural(last.overRuns, 'run')} and ${plural(wickets, 'wicket')}${last.endsOver ? '' : ' so far'} (${over.map(outcome).join(' | ')}).`;
    }
    case 'teams': {
      const side = match.teams.find((t) => t.code === team);
      if (side) return `${side.name}: ${list(side.players.map((p) => p.name))}.`;
      return `${match.teams[0].name} against ${match.teams[1].name}. ${match.teams[0].name} batted first.`;
    }
    case 'unsupported':
      return CANNOT_ANSWER;
  }
}

/** Everyone with the highest `value`, unless it is 0. `then` splits those who are level. */
function leaders<T>(cards: T[], value: (card: T) => number, then: (card: T) => number = () => 0): T[] {
  const best = Math.max(0, ...cards.map(value));
  const level = best ? cards.filter((c) => value(c) === best) : [];
  const most = Math.max(...level.map(then));
  return level.filter((c) => then(c) === most);
}

function batted(b: BatterCard): string {
  return `${plural(b.runs, 'run')} from ${plural(b.balls, 'ball')} (${plural(b.fours, 'four')}, ${b.sixes} ${b.sixes === 1 ? 'six' : 'sixes'})${b.dismissal ? '' : ' not out'}`;
}

function bowled(b: BowlerCard): string {
  return `${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')} in ${formatOvers(b.legalBalls)} overs`;
}

function howOut({ dismissal }: BatterCard): string {
  const { kind, bowler, fielder } = dismissal!;
  if (kind === 'run out') return `run out${fielder ? ` by ${fielder}` : ''}`;
  return `${kind}${fielder ? ` by ${fielder}` : ''}, bowled by ${bowler},`.replace('bowled, bowled', 'bowled');
}

function list(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');
}
