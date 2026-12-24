import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BallMessage } from '../src/protocol.js';
import { ensureMatch, tick } from '../src/simulator.js';
import { range, startApp, watch, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp('feed');
});
afterAll(() => app.stop());

const seqs = (balls: BallMessage[]) => balls.map((b) => b.seq);
const feed = (matchId: string, since?: number | string) =>
  `${app.wsUrl}?matchId=${matchId}${since === undefined ? '' : `&since=${since}`}`;

describe('REST', () => {
  it('reports health', async () => {
    expect((await app.call('GET', '/api/health')).body).toEqual({ status: 'ok' });
  });

  it('returns every ball after since, across several pages', async () => {
    await ensureMatch(app.pool, 'rest', 'Rest');
    expect((await app.call('GET', '/api/matches/rest/balls')).body).toEqual({ balls: [] });
    await app.bowl('rest', 1);
    // Copies of the first ball. Bowling 1,000 more would take 15 seconds.
    await app.pool.query(
      `INSERT INTO balls (match_id, seq, run_id, idx, innings, over_no, event, commentary, created_at)
       SELECT match_id, n, run_id, n, innings, over_no, event, commentary, created_at
       FROM balls, generate_series(2, 1001) n WHERE match_id = 'rest' AND seq = 1`,
    );
    const get = async (query: string) => (await app.call('GET', `/api/matches/rest/balls${query}`)).body.balls;
    const all = await get('?since=0');
    expect(seqs(all)).toEqual(range(1, 1_001));
    expect(await get('')).toEqual(all);
    expect(await get('?since=1')).toEqual(all.slice(1)); // Exactly two full pages.
    expect(await get('?since=998')).toEqual(all.slice(998));
    expect(await get('?since=1001')).toEqual([]);
  });

  it('describes the match being played', async () => {
    await ensureMatch(app.pool, 'detail', 'Detail');
    const empty = { id: 'detail', name: 'Detail', lastSeq: 0, run: null, score: null, previousResult: null };
    expect((await app.call('GET', '/api/matches/detail')).body.match).toEqual(empty);

    const first: BallMessage[] = [];
    do first.push(...(await app.bowl('detail'))); while (!first.at(-1)!.result);
    const [next] = await app.bowl('detail');
    const { match } = (await app.call('GET', '/api/matches/detail')).body;
    expect(match).toMatchObject({
      lastSeq: next!.seq,
      run: { id: next!.runId, firstSeq: next!.seq, oversPerInnings: 20 },
      score: { ...next!.score, battingTeam: next!.battingTeam, innings: 1 },
      previousResult: first.at(-1)!.result!.text,
    });
    expect(match.run.teams.map((t: { code: string }) => t.code)).toEqual([next!.battingTeam, next!.bowlingTeam]);
    expect((await app.call('GET', '/api/matches')).body.matches).toContainEqual(match);
  });

  it('answers bad requests clearly', async () => {
    expect((await app.call('GET', '/api/matches/none/balls?since=0')).status).toBe(404);
    expect((await app.call('GET', '/api/matches/none')).status).toBe(404);
    expect((await app.call('GET', '/api/nothing')).status).toBe(404);
    for (const since of ['-1', 'abc', '1.5', '']) {
      expect((await app.call('GET', `/api/matches/rest/balls?since=${since}`)).status).toBe(400);
    }
  });
});

describe('WebSocket', () => {
  it('replays missed balls and then goes live, in the same shape as REST', async () => {
    await ensureMatch(app.pool, 'replay', 'Replay');
    const missed = await app.bowl('replay', 700);
    const fan = await watch(feed('replay', 100));
    await fan.received(600);
    const live = await app.bowl('replay', 5);
    expect(await fan.received(605)).toEqual([...missed.slice(100), ...live]);
    await fan.leave();
  });

  it('never drops, repeats or reorders a ball when fans join while balls are bowled', async () => {
    await ensureMatch(app.pool, 'busy', 'Busy');
    await app.bowl('busy', 550); // More than one page of replay.
    const bowling = app.bowl('busy', 400);
    const fans = [];
    for (let i = 0; i < 40; i++) {
      const since = (i * 13) % 550;
      fans.push(watch(feed('busy', since)).then((fan) => ({ fan, since })));
      await new Promise((r) => setTimeout(r, 5));
    }
    const last = (await bowling).at(-1)!.seq;
    for (const { fan, since } of await Promise.all(fans)) {
      await fan.received(last - since);
      expect(seqs(fan.balls)).toEqual(range(since + 1, last));
      await fan.leave();
    }
  });

  it('catches a fan up after a lost connection', async () => {
    await ensureMatch(app.pool, 'drop', 'Drop');
    const before = await watch(feed('drop', 0));
    await app.bowl('drop', 5);
    await before.received(5);
    before.socket.terminate();
    await app.bowl('drop', 7);
    const after = await watch(feed('drop', before.balls.at(-1)!.seq));
    await app.bowl('drop', 2);
    await after.received(9);
    expect(seqs([...before.balls, ...after.balls])).toEqual(range(1, 14));
    await after.leave();
  });

  it('sends only live balls when since is left out', async () => {
    await ensureMatch(app.pool, 'live', 'Live');
    await app.bowl('live', 3);
    const fan = await watch(feed('live'));
    await app.bowl('live', 2);
    await fan.received(2);
    expect(seqs(fan.balls)).toEqual([4, 5]);
    await fan.leave();
  });

  it('still sends live balls when since is ahead of the match', async () => {
    await ensureMatch(app.pool, 'ahead', 'Ahead');
    await app.bowl('ahead', 3);
    const fan = await watch(feed('ahead', 9_999));
    await app.bowl('ahead', 1);
    await fan.received(1);
    expect(seqs(fan.balls)).toEqual([4]);
    await fan.leave();
  });

  it('fills in balls that were stored but never announced', async () => {
    await ensureMatch(app.pool, 'silent', 'Silent');
    const fan = await watch(feed('silent', 0));
    await app.bowl('silent', 2);
    for (let i = 0; i < 3; i++) await tick(app.pool, { matchId: 'silent', intervalMs: 0 });
    const [next] = await app.bowl('silent', 1);
    await app.server.hub.publish(next!); // Announced twice.
    await app.bowl('silent', 1);
    await fan.received(7);
    expect(seqs(fan.balls)).toEqual(range(1, 7));
    await fan.leave();
  });

  it('keeps matches apart', async () => {
    await ensureMatch(app.pool, 'a', 'A');
    await ensureMatch(app.pool, 'b', 'B');
    const fan = await watch(feed('a', 0));
    await app.bowl('b', 3);
    await app.bowl('a', 1);
    await fan.received(1);
    expect(fan.balls.map((b) => b.matchId)).toEqual(['a']);
    await fan.leave();
  });

  it('refuses a match that does not exist, a bad since, or the wrong path', async () => {
    await expect(watch(feed('none', 0))).rejects.toThrow('404');
    await expect(watch(feed('live', 'abc'))).rejects.toThrow('400');
    await expect(watch(`${app.wsUrl}?since=0`)).rejects.toThrow('400');
    await expect(watch(app.wsUrl.replace('/ws', '/other'))).rejects.toThrow('404');
  });
});
