import { generateMatch } from '@krikbuzz/server/engine/generate';
import type { BallMessage, MatchDetail } from '@krikbuzz/server/protocol';
import { describe, expect, it } from 'vitest';
import { emptyFeed, withBalls, withDetail } from '../src/feed.js';

/** Match 1 is seq 1 to N as run 1, and match 2 follows it as run 2. */
const scripts = [generateMatch(1), generateMatch(2)];
const all: BallMessage[] = scripts
  .flatMap((s, i) => s.balls.map((b) => ({ ...b, runId: i + 1 })))
  .map((b, i) => ({ ...b, type: 'ball', matchId: 'demo', seq: i + 1, commentary: null, at: '' }));
const firstMatch = scripts[0]!.balls.length;

function detail(run: 1 | 2): MatchDetail {
  const s = scripts[run - 1]!;
  return {
    id: 'demo',
    name: 'Demo',
    lastSeq: 0,
    run: { id: run, firstSeq: run === 1 ? 1 : firstMatch + 1, teams: [s.battingFirst, s.battingSecond], oversPerInnings: 20 },
    score: null,
    previousResult: null,
  };
}

describe('the feed', () => {
  it('rebuilds the exact scorecard from the balls', () => {
    const { feed, gap } = withBalls(withDetail(emptyFeed, detail(1)), all.slice(0, firstMatch));
    expect(gap).toBe(false);
    expect(feed.match).toEqual(scripts[0]!.final);
  });

  it('ignores repeats', () => {
    const start = withBalls(withDetail(emptyFeed, detail(1)), all.slice(0, 10)).feed;
    expect(withBalls(start, all.slice(4, 10)).feed).toBe(start);
    expect(withBalls(start, all.slice(4, 12)).feed.balls).toEqual(all.slice(0, 12));
  });

  it('stops at a missing ball and says so, keeping the seq to resume from', () => {
    const start = withDetail(emptyFeed, detail(1));
    const { feed, gap } = withBalls(start, [...all.slice(0, 5), ...all.slice(6, 9)]);
    expect(gap).toBe(true);
    expect(feed.lastSeq).toBe(5);
    const caughtUp = withBalls(feed, all.slice(5, 9));
    expect(caughtUp).toMatchObject({ gap: false, feed: { balls: all.slice(0, 9) } });
  });

  it('keeps the first balls of the next match until its teams are known', () => {
    const { feed } = withBalls(withDetail(emptyFeed, detail(1)), all.slice(0, firstMatch + 2));
    expect(feed.match!.result).not.toBeNull();
    expect(feed.upcoming).toHaveLength(2);
    const next = withDetail(feed, detail(2));
    expect(next.balls).toEqual(all.slice(firstMatch, firstMatch + 2));
    expect(next).toMatchObject({ lastSeq: firstMatch + 2, upcoming: [] });
    expect(withBalls(next, all.slice(firstMatch + 2)).feed.match).toEqual(scripts[1]!.final);
  });

  it('skips finished matches after a long break', () => {
    const before = withBalls(withDetail(emptyFeed, detail(1)), all.slice(0, 20)).feed;
    const after = withDetail(before, detail(2));
    expect(after).toMatchObject({ lastSeq: firstMatch, balls: [] });
  });
});
