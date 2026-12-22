import { describe, expect, it } from 'vitest';
import { applyDelivery, currentInnings, formatOvers, replay, runRate, ScoringError, startMatch } from '../src/engine/scoring.js';
import { TEAMS } from '../src/engine/teams.js';
import type { Delivery, DeliveryRuns, MatchState, Wicket } from '../src/engine/types.js';

const [A, B] = TEAMS as [(typeof TEAMS)[0], (typeof TEAMS)[0]];
const name = (team: typeof A, i: number) => team.players[i]!.name;
const [a1, a2, a3] = [name(A, 0), name(A, 1), name(A, 2)];
const X = name(B, 10);
const Y = name(B, 9);

type Shot = Partial<DeliveryRuns> & { by?: string; boundary?: boolean; wicket?: Partial<Wicket> & Pick<Wicket, 'kind'> };

function ball(match: MatchState, shot: Shot = {}): Delivery {
  const { by = X, boundary = false, wicket, ...runs } = shot;
  return {
    bowler: by,
    runs: { batter: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, ...runs },
    boundary,
    wicket: wicket ? { playerOut: currentInnings(match).striker!, fielder: null, crossed: false, ...wicket } : null,
  };
}

function play(shots: Shot[], overs = 20, match = startMatch(A, B, overs)) {
  const events = shots.map((shot) => {
    const step = applyDelivery(match, ball(match, shot));
    match = step.match;
    return step.ball;
  });
  return { match, events, inn: match.innings[0]!, last: events[events.length - 1]! };
}
const dots = (n: number, by = X): Shot[] => Array.from({ length: n }, () => ({ by }));
const batter = (m: { inn: ReturnType<typeof currentInnings> }, who: string) => m.inn.batters.find((b) => b.name === who)!;
const bowler = (m: { inn: ReturnType<typeof currentInnings> }, who: string) => m.inn.bowlers.find((b) => b.name === who)!;

describe('overs and run rate', () => {
  it('writes overs as overs.balls', () => {
    expect([0, 5, 6, 20, 120].map(formatOvers)).toEqual(['0.0', '0.5', '1.0', '3.2', '20.0']);
  });
  it('works out run rate from balls, not from the "3.2" notation', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(20, 20)).toBe(6);
    expect(runRate(10, 7)).toBe(8.57);
  });
  it('does not count wides or no-balls towards the over', () => {
    const m = play([...dots(5), { wides: 1 }, { noBalls: 1 }, {}]);
    expect(m.events.map((e) => e.ball)).toEqual([1, 2, 3, 4, 5, 6, 6, 6]);
    expect(m.events.map((e) => e.endsOver)).toEqual([false, false, false, false, false, false, false, true]);
    expect(m.events.every((e) => e.over === 1)).toBe(true);
    expect(m.last.score).toMatchObject({ runs: 2, legalBalls: 6, overs: '1.0', runRate: 2 });
    expect(m.last.overRuns).toBe(2);
  });
  it('starts the next over at ball 1 with its own run count', () => {
    const m = play([{ batter: 4, boundary: true }, ...dots(5), { by: Y, batter: 2 }]);
    expect(m.last).toMatchObject({ over: 2, ball: 1, overRuns: 2, endsOver: false });
  });
});

describe('strike', () => {
  it('changes on odd runs and at the end of the over', () => {
    expect(play([{ batter: 1 }]).inn.striker).toBe(a2);
    expect(play([{ batter: 2 }]).inn.striker).toBe(a1);
    expect(play(dots(6)).inn.striker).toBe(a2);
    expect(play([...dots(5), { batter: 1 }]).inn.striker).toBe(a1);
  });
  it('changes on odd byes and leg byes', () => {
    expect(play([{ byes: 1 }]).inn.striker).toBe(a2);
    expect(play([{ legByes: 3 }]).inn.striker).toBe(a2);
  });
  it('ignores the wide penalty but counts runs run on a wide', () => {
    expect(play([{ wides: 1 }]).inn.striker).toBe(a1);
    expect(play([{ wides: 2 }]).inn.striker).toBe(a2);
    expect(play([{ wides: 5 }]).inn.striker).toBe(a1);
  });
  it('counts runs hit off a no-ball', () => {
    expect(play([{ noBalls: 1 }]).inn.striker).toBe(a1);
    expect(play([{ noBalls: 1, batter: 1 }]).inn.striker).toBe(a2);
  });
});

describe('who gets the runs and wickets', () => {
  it('charges wides and no-balls to the bowler but not byes or leg byes', () => {
    const m = play([{ wides: 5 }, { noBalls: 1, batter: 4, boundary: true }, { byes: 4 }, { legByes: 1 }]);
    expect(m.inn.runs).toBe(15);
    expect(bowler(m, X).runs).toBe(10);
    expect(m.inn.extras).toEqual({ wides: 5, noBalls: 1, byes: 4, legByes: 1 });
    expect(batter(m, a1)).toMatchObject({ runs: 4, balls: 3, fours: 1 });
  });
  it('counts a no-ball as a ball faced, and a wide as none', () => {
    expect(batter(play([{ wides: 1 }]), a1).balls).toBe(0);
    expect(batter(play([{ noBalls: 1 }]), a1).balls).toBe(1);
  });
  it('counts a four only when it reached the boundary', () => {
    expect(batter(play([{ batter: 4 }]), a1).fours).toBe(0);
  });
  it('gives a maiden despite byes, but not after a wide', () => {
    expect(bowler(play([{ byes: 4 }, ...dots(5)]), X).maidens).toBe(1);
    expect(bowler(play([{ wides: 1 }, ...dots(6)]), X).maidens).toBe(0);
  });
  it('credits the bowler for every wicket except a run out', () => {
    expect(bowler(play([{ wicket: { kind: 'bowled' } }]), X).wickets).toBe(1);
    const runOut = play([{ wicket: { kind: 'run out' } }]);
    expect(bowler(runOut, X).wickets).toBe(0);
    expect(runOut.inn.wickets).toBe(1);
  });
});

describe('wickets', () => {
  it('puts the new batter on strike, or at the other end after the sixth ball', () => {
    expect(play([{ wicket: { kind: 'caught' } }]).inn).toMatchObject({ striker: a3, nonStriker: a2 });
    expect(play([...dots(5), { wicket: { kind: 'caught' } }]).inn).toMatchObject({ striker: a2, nonStriker: a3 });
  });
  it.each([
    // Completed runs, crossed, who is out, then who is on strike and who is not.
    [0, false, a1, a3, a2],
    [0, true, a1, a2, a3],
    [1, false, a1, a2, a3],
    [1, false, a2, a3, a1],
    [1, true, a2, a1, a3],
  ])('run out after %i runs, crossed %s, %s out', (runs, crossed, playerOut, striker, nonStriker) => {
    const m = play([{ batter: runs, wicket: { kind: 'run out', playerOut, crossed } }]);
    expect(m.inn).toMatchObject({ runs, striker, nonStriker });
  });
  it('records the score and over at the fall of the wicket', () => {
    const m = play([{ batter: 2 }, { wicket: { kind: 'lbw' } }]);
    expect(m.inn.fallOfWickets).toEqual([{ wicket: 1, runs: 2, overs: '0.2', playerOut: a1 }]);
  });
});

describe('free hit', () => {
  it('follows a no-ball, survives a wide and ends with a legal ball', () => {
    const m = play([{ noBalls: 1 }, { wides: 1 }, {}, {}]);
    expect(m.events.map((e) => e.freeHit)).toEqual([false, true, true, false]);
  });
  it('allows only a run out', () => {
    expect(() => play([{ noBalls: 1 }, { wicket: { kind: 'bowled' } }])).toThrow(ScoringError);
    expect(play([{ noBalls: 1 }, { wicket: { kind: 'run out' } }]).inn.wickets).toBe(1);
  });
});

describe('innings and result', () => {
  // One-over matches. Team A bats first, then X's team chases.
  const chase = (first: Shot[], second: Shot[]) => {
    const one = play(first, 1);
    return play(second.map((s) => ({ ...s, by: name(A, 10) })), 1, one.match);
  };
  it('ends after the last legal ball and sets a target one higher', () => {
    const { match, last } = play([{ batter: 6, boundary: true }, ...dots(5)], 1);
    expect(last).toMatchObject({ endsInnings: true, endsOver: true, result: null });
    expect(match.innings[1]).toMatchObject({ number: 2, battingTeam: B.code, target: 7 });
  });
  it('ends when the tenth wicket falls, partway through an over', () => {
    const out: Shot = { wicket: { kind: 'bowled' } };
    const m = play([...Array(6).fill(out), ...Array(4).fill({ ...out, by: Y })]);
    expect(m.last).toMatchObject({ endsInnings: true, endsOver: true, score: { wickets: 10, overs: '1.4' } });
    expect(m.match.innings).toHaveLength(2);
  });
  it('ends as soon as the target is reached', () => {
    const m = chase([{ batter: 3 }, ...dots(5)], [{ batter: 4, boundary: true }]);
    expect(m.last.result).toMatchObject({ kind: 'won', winner: B.code, by: 10, unit: 'wickets' });
    expect(() => applyDelivery(m.match, ball(m.match))).toThrow(/match is over/);
  });
  it('gives the margin in runs when the chase falls short, singular for one', () => {
    const m = chase([{ batter: 3 }, ...dots(5)], [{ batter: 2 }, ...dots(5)]);
    expect(m.last.result?.text).toBe(`${A.name} won by 1 run`);
  });
  it('is a tie when scores are level', () => {
    const m = chase([{ batter: 2 }, ...dots(5)], [{ batter: 2 }, ...dots(5)]);
    expect(m.last.result).toEqual({ kind: 'tie', text: 'Match tied' });
  });
});

describe('impossible balls are rejected', () => {
  it.each<[string, Shot[]]>([
    ['negative runs', [{ batter: -1 }]],
    ['a fraction', [{ batter: 0.5 }]],
    ['a wide hit off the bat', [{ wides: 1, batter: 1 }]],
    ['a two-run no-ball penalty', [{ noBalls: 2 }]],
    ['a boundary worth 5', [{ batter: 5, boundary: true }]],
    ['bowled off a wide', [{ wides: 1, wicket: { kind: 'bowled' } }]],
    ['caught off a no-ball', [{ noBalls: 1, wicket: { kind: 'caught' } }]],
    ['a non-striker out caught', [{ wicket: { kind: 'caught', playerOut: a2 } }]],
    ['someone who is not batting', [{ wicket: { kind: 'run out', playerOut: a3 } }]],
    ['a bowler from the batting side', [{ by: a3 }]],
    ['a new bowler mid-over', [{ by: X }, { by: Y }]],
    ['the same bowler twice in a row', dots(7)],
  ])('%s', (_label, shots) => {
    expect(() => play(shots)).toThrow(ScoringError);
  });
  it('a fifth over from one bowler', () => {
    const spell = Array.from({ length: 8 }, (_, i) => dots(6, i % 2 ? Y : X)).flat();
    expect(() => play([...spell, { by: X }])).toThrow(/no overs left/);
  });
});

it('never changes the state it was given, and replay gives the same scorecard', () => {
  const before = startMatch(A, B, 20);
  const copy = structuredClone(before);
  const m = play([{ batter: 1 }, { wicket: { kind: 'bowled' } }], 20, before);
  expect(before).toEqual(copy);
  // Stored events carry extra fields and must still replay cleanly.
  expect(replay(A, B, 20, m.events)).toEqual(m.match);
});
