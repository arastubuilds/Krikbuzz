import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { predict, scorePredictions } from '../src/db/predictions.js';
import { BUCKETS, openOver, type Bucket, type OverId } from '../src/engine/predictions.js';
import type { BallMessage } from '../src/protocol.js';
import { ensureMatch, tick } from '../src/simulator.js';
import { startApp, watch, type TestApp } from './helpers.js';

let app: TestApp;
let asha: { token: string; id: string };
let ravi: { token: string; id: string };
beforeAll(async () => {
  app = await startApp('predictions');
  [asha, ravi] = await Promise.all([app.signUp('Asha'), app.signUp('Ravi')]);
});
afterAll(() => app.stop());

const send = (match: string, token: string | undefined, body: unknown) =>
  app.call('POST', `/api/matches/${match}/predictions`, { body, ...(token ? { token } : {}) });
const board = async (match: string) => (await app.call('GET', `/api/matches/${match}/leaderboard`)).body.leaderboard;
const mine = async (match: string, token: string) => (await app.call('GET', `/api/matches/${match}/predictions`, { token })).body;

/** The brief's rule, written out separately from the SQL that applies it. */
function pointsFor(guess: Bucket, runs: number): number {
  const right = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
  return [10, 3, 0][Math.abs(BUCKETS.indexOf(guess) - right)]!;
}

async function bowlUntil(match: string, done: (ball: BallMessage) => boolean): Promise<BallMessage> {
  for (;;) {
    const [ball] = await app.bowl(match);
    if (done(ball!)) {
      await app.server.scored();
      return ball!;
    }
  }
}

describe('making a prediction', () => {
  beforeAll(async () => {
    await ensureMatch(app.pool, 'rules', 'Rules');
    await app.bowl('rules', 1);
  });

  it('accepts one per fan for the next over, and no second try', async () => {
    const guess = { innings: 1, over: 2, bucket: '6-10' };
    const first = await send('rules', asha.token, guess);
    expect(first.status).toBe(201);
    expect(first.body.prediction).toEqual({ ...guess, runId: expect.any(Number), points: null, overRuns: null });
    expect((await send('rules', asha.token, { ...guess, bucket: '11+' })).status).toBe(409);
    expect((await send('rules', ravi.token, guess)).status).toBe(201);
    expect((await mine('rules', asha.token)).predictions).toEqual([first.body.prediction]);
  });

  it('keeps only one of many sent at once', async () => {
    await ensureMatch(app.pool, 'burst', 'Burst');
    await app.bowl('burst', 1);
    const all = await Promise.all(Array.from({ length: 10 }, () => send('burst', asha.token, { innings: 1, over: 2, bucket: '0-5' })));
    expect(all.map((r) => r.status).sort()).toEqual([201, ...Array(9).fill(409)]);
  });

  it('refuses the over in play, and overs further ahead', async () => {
    expect((await send('rules', asha.token, { innings: 1, over: 1, bucket: '0-5' })).body.error).toMatch(/started/);
    for (const later of [{ innings: 1, over: 3 }, { innings: 2, over: 1 }]) {
      const res = await send('rules', asha.token, { ...later, bucket: '0-5' });
      expect(res).toMatchObject({ status: 409, body: { error: expect.stringMatching(/next over/) } });
    }
  });

  it('needs a login, a real match and a valid body', async () => {
    const guess = { innings: 1, over: 2, bucket: '0-5' };
    expect((await send('rules', undefined, guess)).status).toBe(401);
    expect((await send('none', asha.token, guess)).status).toBe(404);
    expect((await app.call('GET', '/api/matches/none/leaderboard')).status).toBe(404);
    for (const bad of [{}, { ...guess, innings: 3 }, { ...guess, over: 0 }, { ...guess, over: 21 }, { ...guess, over: 1.5 }, { ...guess, bucket: '5-6' }]) {
      expect((await send('rules', asha.token, bad)).status).toBe(400);
    }
  });
});

it('never accepts a prediction sent after the first ball of the over was announced', async () => {
  await ensureMatch(app.pool, 'race', 'Race');
  let ball = (await app.bowl('race', 1))[0]!;
  let accepted = 0;
  for (let i = 0; i < 8; i++) {
    ball = await bowlUntil('race', (b) => b.endsOver && !b.endsInnings);
    const next = openOver(ball, 20)!;
    const fan = await app.signUp(`Racer ${i}`);
    // One fires together with the ball. The other fires once the ball is known.
    const together = predict(app.pool, 'race', fan.id, { ...next, bucket: '0-5' });
    const [first] = await app.bowl('race', 1);
    expect(first).toMatchObject(next);
    expect(await predict(app.pool, 'race', ravi.id, { ...next, bucket: '0-5' })).toEqual({ ok: false, why: 'started' });
    if ((await together).ok) accepted += 1;
    if (next.over >= 18) await bowlUntil('race', (b) => b.endsInnings);
  }
  expect(accepted).toBeGreaterThan(0);
});

it('scores every over of a whole match, sends the leaderboard live, and starts afresh in the next run', async () => {
  await ensureMatch(app.pool, 'full', 'Full');
  const fan = await watch(`${app.wsUrl}?matchId=full&since=0`);
  const guesses: { token: string; id: string; bucket: Bucket }[] = [{ ...asha, bucket: '6-10' }, { ...ravi, bucket: '11+' }];
  const expected = new Map([[asha.id, 0], [ravi.id, 0]]);
  const open: OverId[] = [];
  let ball = (await app.bowl('full', 1))[0]!;
  for (;;) {
    const next = openOver(ball, 20);
    if (next && !ball.result) {
      open.push(next);
      for (const g of guesses) expect((await send('full', g.token, { ...next, bucket: g.bucket })).status).toBe(201);
    }
    const inPlay = open.at(-1);
    ball = await bowlUntil('full', (b) => b.endsOver && (b.over > 1 || b.innings === 2));
    if (inPlay?.innings === ball.innings && inPlay.over === ball.over) {
      for (const g of guesses) expected.set(g.id, expected.get(g.id)! + pointsFor(g.bucket, ball.overRuns));
    }
    const rows = await board('full');
    expect(Object.fromEntries(rows.map((r: any) => [r.userId, r.points]))).toEqual(Object.fromEntries(expected));
    if (ball.result) break;
  }
  await vi.waitFor(async () => expect(fan.extras.at(-1)).toEqual({ type: 'leaderboard', matchId: 'full', leaderboard: await board('full') }));
  await fan.leave();
  expect(JSON.stringify(await board('full'))).not.toContain('@');

  // The opening over of the next match is open before its first ball, and is a new over.
  const opener = { innings: 1, over: 1, bucket: '0-5' };
  const early = await send('full', asha.token, opener);
  expect(early.status).toBe(201);
  expect(early.body.prediction.runId).toBeGreaterThan(ball.runId);
  const [first] = await app.bowl('full', 1);
  expect(first!.runId).toBe(early.body.prediction.runId);
  expect((await send('full', ravi.token, opener)).status).toBe(409);
  expect(await mine('full', asha.token)).toMatchObject({ predictions: [early.body.prediction], standing: { points: expected.get(asha.id) } });
}, 60_000);

it('catches up on a whole match of missed scoring', async () => {
  await ensureMatch(app.pool, 'void', 'Void');
  // Balls are stored but never announced, as if the server died each time.
  const quiet = async () => (await tick(app.pool, { matchId: 'void', intervalMs: 0 })).ball!;
  let ball = await quiet();
  const guessed: OverId[] = [];
  while (!ball.result) {
    const next = openOver(ball, 20);
    if (next && (await predict(app.pool, 'void', asha.id, { ...next, bucket: '0-5' })).ok) guessed.push(next);
    ball = await quiet();
  }
  const scored = await scorePredictions(app.pool, 'void');
  expect(await scorePredictions(app.pool, 'void')).toBe(0);
  const { predictions } = await mine('void', asha.token);
  expect(predictions).toHaveLength(guessed.length);
  const { rows } = await app.pool.query(
    `SELECT innings, over_no, (event->>'overRuns')::int AS runs FROM balls WHERE match_id = 'void' AND (event->>'endsOver')::boolean`,
  );
  expect(scored).toBe(predictions.filter((p: { points: number | null }) => p.points !== null).length);
  for (const p of predictions) {
    const runs = rows.find((r) => r.innings === p.innings && r.over_no === p.over)?.runs ?? null;
    expect(p).toMatchObject({ overRuns: runs, points: runs === null ? null : pointsFor('0-5', runs) });
  }
});

it('gives 10, 3 or 0 at the edges of each bucket, and leaves an over that was never bowled unscored', async () => {
  await ensureMatch(app.pool, 'edges', 'Edges');
  const [ball] = await app.bowl('edges', 1);
  const sam = await app.signUp('Sam');
  const fans = [asha, ravi, sam];
  const scores: [runs: number, points: number[]][] = [
    [0, [10, 3, 0]], [5, [10, 3, 0]], [6, [3, 10, 3]], [10, [3, 10, 3]], [11, [0, 3, 10]], [36, [0, 3, 10]],
  ];
  for (const [i, bucket] of BUCKETS.entries()) {
    await app.pool.query(
      'INSERT INTO predictions (run_id, innings, over_no, user_id, bucket) SELECT $1, 1, n, $2, $3 FROM generate_series(2, 8) n',
      [ball!.runId, fans[i]!.id, bucket],
    );
  }
  // Overs 2 to 7 end with these totals. Over 8 is never bowled, because the innings ends first.
  for (const [i, [runs]] of scores.entries()) {
    await app.pool.query(
      `INSERT INTO balls (match_id, seq, run_id, idx, innings, over_no, event, created_at)
       SELECT match_id, $1::int, run_id, $1::int, 1, $1::int, event || jsonb_build_object('overRuns', $2::int, 'endsOver', true), now()
       FROM balls WHERE match_id = 'edges' AND seq = 1`,
      [i + 2, runs],
    );
  }
  expect(await scorePredictions(app.pool, 'edges')).toBe(18);
  const all = await Promise.all(fans.map(async (f) => (await mine('edges', f.token)).predictions as { points: number | null; overRuns: number | null }[]));
  scores.forEach(([runs, points], over) => {
    expect(all.map((p) => p[over])).toMatchObject(points.map((n) => ({ points: n, overRuns: runs })));
  });
  expect(all.map((p) => p[6])).toMatchObject(Array(3).fill({ points: null, overRuns: null }));
  expect((await board('edges')).map((r: any) => [r.name, r.points, r.correct, r.scored])).toEqual([['Ravi', 32, 2, 6], ['Asha', 26, 2, 6], ['Sam', 26, 2, 6]]);
});

it('shares a rank between fans on the same points', async () => {
  await ensureMatch(app.pool, 'ties', 'Ties');
  await app.bowl('ties', 1);
  const guess = { innings: 1, over: 2, bucket: '6-10' };
  await send('ties', ravi.token, guess);
  await send('ties', asha.token, guess);
  expect((await board('ties')).map((r: any) => [r.rank, r.name, r.points])).toEqual([[1, 'Asha', 0], [1, 'Ravi', 0]]);
});
