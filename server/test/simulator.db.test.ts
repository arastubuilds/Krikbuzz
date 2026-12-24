import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ballsSince } from '../src/db/balls.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { ensureScriptPool } from '../src/db/scripts.js';
import { replay } from '../src/engine/scoring.js';
import type { Team } from '../src/engine/types.js';
import type { BallMessage } from '../src/protocol.js';
import { ensureMatch, startSimulator, tick } from '../src/simulator.js';
import { databaseUrl } from './databases.js';

const POOL_SIZE = 2;
let pool: Pool;
const options = (matchId: string, intervalMs = 0) => ({ matchId, intervalMs });

beforeAll(async () => {
  pool = createPool(databaseUrl('simulator'));
  await Promise.all([migrate(pool), migrate(pool)]); // Two servers starting together.
  await Promise.all([ensureScriptPool(pool, POOL_SIZE), ensureScriptPool(pool, POOL_SIZE)]);
});
afterAll(() => pool.end());

async function bowl(matchId: string): Promise<BallMessage> {
  const { ball } = await tick(pool, options(matchId));
  return ball!;
}

describe('setup', () => {
  it('can be repeated without adding anything', async () => {
    expect(await migrate(pool)).toEqual([]);
    expect(await ensureScriptPool(pool, POOL_SIZE)).toBe(0);
    const { rows } = await pool.query(
      `SELECT s.ball_count, count(b.*)::int AS stored FROM scripts s JOIN script_balls b ON b.script_id = s.id GROUP BY s.id`,
    );
    expect(rows).toHaveLength(POOL_SIZE);
    for (const r of rows) expect(r.stored).toBe(r.ball_count);
  });
});

describe('the demo loop', () => {
  it('plays every match once per cycle, with seq rising by one and a new run each time', async () => {
    await ensureMatch(pool, 'loop', 'Loop');
    const sent: BallMessage[] = [];
    for (let finished = 0; finished < POOL_SIZE * 2; ) {
      const ball = await bowl('loop');
      sent.push(ball);
      if (ball.result) finished += 1;
    }
    expect(sent.map((b) => b.seq)).toEqual(sent.map((_, i) => i + 1));
    expect(await ballsSince(pool, 'loop', 0)).toEqual(sent);

    const { rows: runs } = await pool.query<{ id: number; script_id: number; ended_at: Date | null }>(
      `SELECT id, script_id, ended_at FROM runs WHERE match_id = 'loop' AND next_idx > 0 ORDER BY id`,
    );
    const order = runs.map((r) => r.script_id);
    expect(order).toHaveLength(POOL_SIZE * 2);
    expect(new Set(order.slice(0, POOL_SIZE)).size).toBe(POOL_SIZE);
    expect(new Set(order.slice(POOL_SIZE)).size).toBe(POOL_SIZE);
    order.forEach((id, i) => expect(id).not.toBe(order[i - 1]));
    expect(runs.every((r) => r.ended_at)).toBe(true);

    // The scorecard rebuilt from stored balls matches the last ball of each run.
    const { rows: teams } = await pool.query<{ id: number; batting_first: Team; batting_second: Team; overs_per_innings: number }>(
      `SELECT r.id, s.batting_first, s.batting_second, s.overs_per_innings
       FROM runs r JOIN scripts s ON s.id = r.script_id WHERE r.match_id = 'loop' AND r.next_idx > 0`,
    );
    for (const t of teams) {
      const balls = sent.filter((b) => b.runId === t.id);
      const card = replay(t.batting_first, t.batting_second, t.overs_per_innings, balls);
      expect(card.result).toEqual(balls.at(-1)!.result);
      expect(card.innings[1]).toMatchObject({ runs: balls.at(-1)!.score.runs, wickets: balls.at(-1)!.score.wickets });
    }
  });

  it('reuses saved commentary when a match is played', async () => {
    await pool.query(`UPDATE script_balls SET commentary = 'saved line' WHERE idx = 0`);
    await ensureMatch(pool, 'commentary', 'Commentary');
    expect((await bowl('commentary')).commentary).toBe('saved line');
    expect((await bowl('commentary')).commentary).toBeNull();
  });
});

describe('safety', () => {
  it('never bowls a ball twice when several servers tick at once', async () => {
    await ensureMatch(pool, 'race', 'Race');
    const results = await Promise.all(Array.from({ length: 40 }, () => bowl('race')));
    expect(results.map((b) => b.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(new Set(results.map((b) => b.runId)).size).toBe(1);
  });

  it('bowls only one ball per interval when several servers tick at once', async () => {
    await ensureMatch(pool, 'paced', 'Paced');
    const results = await Promise.all(Array.from({ length: 8 }, () => tick(pool, options('paced', 2_000))));
    expect(results.filter((r) => r.ball)).toHaveLength(1);
    for (const r of results) expect(r.waitMs).toBeLessThanOrEqual(2_000);
  });

  it('leaves no gap when storing a ball fails', async () => {
    await ensureMatch(pool, 'fails', 'Fails');
    await bowl('fails');
    await pool.query(`ALTER TABLE runs ADD CONSTRAINT boom CHECK (match_id <> 'fails' OR next_idx < 2) NOT VALID`);
    await expect(bowl('fails')).rejects.toThrow(/boom/);
    await pool.query('ALTER TABLE runs DROP CONSTRAINT boom');
    expect((await bowl('fails')).seq).toBe(2);
    expect((await ballsSince(pool, 'fails', 0)).map((b) => b.seq)).toEqual([1, 2]);
  });

  it('keeps bowling after the database fails for a while', async () => {
    await ensureMatch(pool, 'outage', 'Outage');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const heard: BallMessage[] = [];
    const sim = startSimulator(pool, options('outage', 20), (ball) => heard.push(ball));
    try {
      await vi.waitFor(() => expect(heard.length).toBeGreaterThan(1), 5_000);
      await pool.query(`ALTER TABLE balls ADD CONSTRAINT outage CHECK (match_id <> 'outage') NOT VALID`);
      await vi.waitFor(() => expect(errors.mock.calls.length).toBeGreaterThan(1), 5_000);
      const before = heard.length;
      await pool.query('ALTER TABLE balls DROP CONSTRAINT outage');
      await vi.waitFor(() => expect(heard.length).toBeGreaterThan(before + 1), 5_000);
    } finally {
      await sim.stop();
      errors.mockRestore();
    }
    expect(heard.map((b) => b.seq)).toEqual(heard.map((_, i) => i + 1));
  });

  it('carries on after a restart, and stores each ball before announcing it', async () => {
    await ensureMatch(pool, 'restart', 'Restart');
    const heard: BallMessage[] = [];
    const checks: Promise<void>[] = [];
    for (let session = 0; session < 3; session++) {
      const target = heard.length + 5;
      await new Promise<void>((resolve) => {
        const sim = startSimulator(pool, options('restart', 40), (ball) => {
          heard.push(ball);
          checks.push(ballsSince(pool, 'restart', ball.seq - 1).then((b) => expect(b[0]).toEqual(ball)));
          if (heard.length === target) void sim.stop().then(resolve);
        });
      });
    }
    await Promise.all(checks);
    expect(heard.map((b) => b.seq)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(new Set(heard.map((b) => b.runId)).size).toBe(1);
  });
});
