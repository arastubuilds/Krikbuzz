import { describe, expect, it } from 'vitest';
import { generateMatch } from '../src/engine/generate.js';
import { replay } from '../src/engine/scoring.js';
import { TEAMS } from '../src/engine/teams.js';

const scripts = Array.from({ length: 150 }, (_, i) => generateMatch(i + 1));

describe('generated matches', () => {
  it('are the same every time for the same seed', () => {
    expect(generateMatch(7)).toEqual(scripts[6]);
    expect(generateMatch(8).balls).not.toEqual(scripts[6]!.balls);
  });

  it('share the matches out between the teams', () => {
    const played = TEAMS.map((t) => scripts.slice(0, 12).filter((s) => s.battingFirst === t || s.battingSecond === t).length);
    expect(Math.min(...played)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...played)).toBeLessThanOrEqual(5);
  });

  it('add up when recounted ball by ball, separately from the scoring code', () => {
    for (const s of scripts) {
      for (const number of [1, 2]) {
        const balls = s.balls.filter((b) => b.innings === number);
        const state = s.final.innings[number - 1]!;
        let runs = 0;
        let wickets = 0;
        let legal = 0;
        for (const b of balls) {
          runs += b.runs.batter + b.runs.wides + b.runs.noBalls + b.runs.byes + b.runs.legByes;
          wickets += b.wicket ? 1 : 0;
          legal += b.runs.wides || b.runs.noBalls ? 0 : 1;
          expect(b.score).toMatchObject({ runs, wickets, legalBalls: legal });
        }
        const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
        const { wides, noBalls, byes, legByes } = state.extras;
        expect(sum(state.batters.map((b) => b.runs)) + wides + noBalls + byes + legByes).toBe(runs);
        expect(sum(state.bowlers.map((b) => b.runs)) + byes + legByes).toBe(runs);
        expect(sum(state.bowlers.map((b) => b.legalBalls))).toBe(legal);
        expect(Math.max(...state.bowlers.map((b) => b.legalBalls))).toBeLessThanOrEqual(24);

        const overs = Map.groupBy(balls, (b) => b.over);
        for (const over of overs.values()) {
          expect(over.at(-1)!.overRuns).toBe(sum(over.map((b) => b.runs.total)));
          expect(over.map((b) => b.endsOver)).toEqual(over.map((_, i) => i === over.length - 1));
        }
      }
      expect(s.balls.filter((b) => b.result)).toEqual([s.balls.at(-1)]);
      expect(replay(s.battingFirst, s.battingSecond, s.oversPerInnings, s.balls)).toEqual(s.final);
    }
  });

  it('look like T20 cricket, with neither side favoured', () => {
    const firsts = scripts.map((s) => s.final.innings[0]!.runs);
    const average = firsts.reduce((a, b) => a + b, 0) / firsts.length;
    const chases = scripts.filter((s) => s.final.result!.kind === 'won' && (s.final.result as { unit: string }).unit === 'wickets').length;
    expect(average).toBeGreaterThan(140);
    expect(average).toBeLessThan(185);
    expect(chases).toBeGreaterThan(55);
    expect(chases).toBeLessThan(90);
  });
});

it('has eleven players a side and no shared names', () => {
  const names = TEAMS.flatMap((t) => t.players.map((p) => p.name));
  expect(TEAMS.every((t) => t.players.length === 11)).toBe(true);
  expect(new Set(names).size).toBe(names.length);
});
