import { describe, expect, it } from 'vitest';
import { generateMatch } from '../src/engine/generate.js';
import { bucketFor, openOver, pointsFor } from '../src/engine/predictions.js';

describe('points', () => {
  it.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [36, '11+']] as const)('%i runs is %s', (runs, bucket) => {
    expect(bucketFor(runs)).toBe(bucket);
  });

  it.each([
    ['0-5', [10, 3, 0]],
    ['6-10', [3, 10, 3]],
    ['11+', [0, 3, 10]],
  ] as const)('%s scores 10 when right, 3 next door and 0 otherwise', (guess, points) => {
    expect([4, 8, 15].map((runs) => pointsFor(guess, runs))).toEqual(points);
  });
});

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
