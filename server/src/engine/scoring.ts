import type {
  BallEvent,
  BatterCard,
  BowlerCard,
  Delivery,
  InningsState,
  MatchResult,
  MatchState,
  Team,
} from './types.js';

export const BALLS_PER_OVER = 6;
export const WICKETS_PER_INNINGS = 10;

/** 20 legal balls is "3.2": three overs and two balls, not a decimal. */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** Runs per over, to two decimals, from legal balls only. */
export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : Math.round((runs * BALLS_PER_OVER * 100) / legalBalls) / 100;
}

/** No bowler may bowl more than a fifth of the innings. */
export function maxOversPerBowler(oversPerInnings: number): number {
  return Math.ceil(oversPerInnings / 5);
}

export function startMatch(battingFirst: Team, battingSecond: Team, oversPerInnings: number): MatchState {
  return {
    oversPerInnings,
    teams: [battingFirst, battingSecond],
    innings: [startInnings(1, battingFirst, battingSecond, null)],
    result: null,
  };
}

/** The innings the next ball belongs to. */
export function currentInnings(match: MatchState): InningsState {
  return match.innings[match.innings.length - 1]!;
}

/**
 * Applies one delivery and returns the new state with the event to store.
 * Never changes the state it was given. It does not check that the delivery is
 * legal: the generator makes only legal ones.
 */
export function applyDelivery(match: MatchState, delivery: Delivery): { match: MatchState; ball: BallEvent } {
  if (match.result) throw new Error('the match is over');
  const next = structuredClone(match);
  const inn = currentInnings(next);

  if (inn.over.complete) {
    inn.previousBowler = inn.over.bowler;
    inn.over = { number: inn.over.number + 1, bowler: null, runs: 0, bowlerRuns: 0, complete: false };
  }

  const { runs, wicket } = delivery;
  const striker = inn.striker!;
  const nonStriker = inn.nonStriker!;
  const freeHit = inn.freeHit;
  const total = runs.batter + runs.wides + runs.noBalls + runs.byes + runs.legByes;
  const legal = runs.wides === 0 && runs.noBalls === 0;
  const ballNumber = (inn.legalBalls % BALLS_PER_OVER) + 1;
  const bowlerRuns = runs.batter + runs.wides + runs.noBalls;

  inn.runs += total;
  inn.extras.wides += runs.wides;
  inn.extras.noBalls += runs.noBalls;
  inn.extras.byes += runs.byes;
  inn.extras.legByes += runs.legByes;
  if (legal) inn.legalBalls += 1;

  const batter = batterCard(inn, striker);
  batter.runs += runs.batter;
  // A no-ball counts as a ball faced. A wide does not.
  if (runs.wides === 0) batter.balls += 1;
  if (delivery.boundary && runs.batter === 4) batter.fours += 1;
  if (delivery.boundary && runs.batter === 6) batter.sixes += 1;

  const bowler = bowlerCard(inn, delivery.bowler);
  bowler.runs += bowlerRuns;
  if (legal) bowler.legalBalls += 1;

  inn.over.bowler = delivery.bowler;
  inn.over.runs += total;
  inn.over.bowlerRuns += bowlerRuns;

  // Batters change ends once per run they ran. The wide penalty is not run.
  const ran = (delivery.boundary ? 0 : runs.batter) + Math.max(0, runs.wides - 1) + runs.byes + runs.legByes;
  if ((ran + (wicket?.crossed ? 1 : 0)) % 2 === 1) swapEnds(inn);

  if (wicket) {
    inn.wickets += 1;
    batterCard(inn, wicket.playerOut).dismissal = {
      kind: wicket.kind,
      bowler: delivery.bowler,
      fielder: wicket.fielder,
    };
    if (wicket.kind !== 'run out') bowler.wickets += 1;
    inn.fallOfWickets.push({
      wicket: inn.wickets,
      runs: inn.runs,
      overs: formatOvers(inn.legalBalls),
      playerOut: wicket.playerOut,
    });
    // The new batter takes the end the dismissed batter was at. For a catch that
    // is always the striker's end, even if the batters crossed.
    const incoming = inn.waiting.shift() ?? null;
    if (inn.striker === wicket.playerOut) inn.striker = incoming;
    else inn.nonStriker = incoming;
    if (incoming) batterCard(inn, incoming);
  }

  // A free hit follows a no-ball and lasts until a legal ball is bowled.
  inn.freeHit = runs.noBalls > 0 || (freeHit && !legal);

  if (legal && inn.legalBalls % BALLS_PER_OVER === 0) {
    inn.over.complete = true;
    if (inn.over.bowlerRuns === 0) bowler.maidens += 1;
    swapEnds(inn);
  }

  const chased = inn.target !== null && inn.runs >= inn.target;
  inn.complete =
    chased ||
    inn.wickets === WICKETS_PER_INNINGS ||
    inn.legalBalls === next.oversPerInnings * BALLS_PER_OVER;

  const ball: BallEvent = {
    innings: inn.number,
    over: inn.over.number,
    ball: ballNumber,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    striker,
    nonStriker,
    bowler: delivery.bowler,
    runs: { ...runs, total },
    legal,
    freeHit,
    boundary: delivery.boundary,
    wicket: wicket ? { ...wicket } : null,
    score: {
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: formatOvers(inn.legalBalls),
      runRate: runRate(inn.runs, inn.legalBalls),
      target: inn.target,
    },
    overRuns: inn.over.runs,
    endsOver: inn.over.complete || inn.complete,
    endsInnings: inn.complete,
    result: null,
  };

  if (inn.complete) {
    if (inn.number === 1) {
      next.innings.push(startInnings(2, next.teams[1], next.teams[0], inn.runs + 1));
    } else {
      next.result = decideResult(next);
      ball.result = next.result;
    }
  }
  return { match: next, ball };
}

/** Rebuilds the full scorecard from deliveries. Stored balls can be passed as they are. */
export function replay(
  battingFirst: Team,
  battingSecond: Team,
  oversPerInnings: number,
  deliveries: Iterable<Delivery>,
): MatchState {
  let match = startMatch(battingFirst, battingSecond, oversPerInnings);
  for (const delivery of deliveries) match = applyDelivery(match, delivery).match;
  return match;
}

function startInnings(number: 1 | 2, batting: Team, bowling: Team, target: number | null): InningsState {
  const [striker, nonStriker, ...waiting] = batting.players.map((p) => p.name);
  if (!striker || !nonStriker || waiting.length !== 9) throw new Error('a team needs 11 players');
  const inn: InningsState = {
    number,
    battingTeam: batting.code,
    bowlingTeam: bowling.code,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    target,
    striker,
    nonStriker,
    waiting,
    batters: [],
    bowlers: [],
    fallOfWickets: [],
    over: { number: 1, bowler: null, runs: 0, bowlerRuns: 0, complete: false },
    previousBowler: null,
    freeHit: false,
    complete: false,
  };
  batterCard(inn, striker);
  batterCard(inn, nonStriker);
  return inn;
}

function decideResult(match: MatchState): MatchResult {
  const [first, second] = match.innings as [InningsState, InningsState];
  const name = (code: string) => match.teams.find((t) => t.code === code)!.name;
  const won = (winner: string, by: number, unit: 'runs' | 'wickets'): MatchResult => ({
    kind: 'won',
    winner,
    by,
    unit,
    text: `${name(winner)} won by ${by} ${by === 1 ? unit.slice(0, -1) : unit}`,
  });
  if (second.runs > first.runs) return won(second.battingTeam, WICKETS_PER_INNINGS - second.wickets, 'wickets');
  if (second.runs < first.runs) return won(first.battingTeam, first.runs - second.runs, 'runs');
  return { kind: 'tie', text: 'Match tied' };
}

function swapEnds(inn: InningsState): void {
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function batterCard(inn: InningsState, name: string): BatterCard {
  let card = inn.batters.find((b) => b.name === name);
  if (!card) {
    card = { name, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null };
    inn.batters.push(card);
  }
  return card;
}

function bowlerCard(inn: InningsState, name: string): BowlerCard {
  let card = inn.bowlers.find((b) => b.name === name);
  if (!card) {
    card = { name, legalBalls: 0, maidens: 0, runs: 0, wickets: 0 };
    inn.bowlers.push(card);
  }
  return card;
}
