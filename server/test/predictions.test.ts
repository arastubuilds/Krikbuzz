import { describe, expect, it } from 'vitest';
import { generateMatch } from '../src/engine/generate.js';
import { openOver } from '../src/engine/predictions.js';

describe('the open over', () => {
  it('is the opening over before a match and after one', () => {
    expect(openOver(null, 20)).toEqual({ innings: 1, over: 1 });
    expect(openOver(generateMatch(1).balls.at(-1)!, 20)).toEqual({ innings: 1, over: 1 });
  });

  it('is always the over that comes next, unless the innings ends early', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { balls } = generateMatch(seed);
      balls.slice(1).forEach((ball, i) => {
        const before = balls[i]!;
        if (ball.innings === before.innings && ball.over === before.over) return;
        expect(openOver(before, 20)).toEqual({ innings: ball.innings, over: ball.over });
      });
    }
  });

  it('is closed during the last over, and moves to the chase during over 20 of the first innings', () => {
    const during = { over: 20, endsInnings: false, result: null };
    expect(openOver({ ...during, innings: 1 }, 20)).toEqual({ innings: 2, over: 1 });
    expect(openOver({ ...during, innings: 2 }, 20)).toBeNull();
  });
});
