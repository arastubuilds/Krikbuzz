import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { startCommentary } from '../src/ai/commentary.js';
import type { AskGemini } from '../src/ai/gemini.js';
import { ballsSince } from '../src/db/balls.js';
import { ensureMatch } from '../src/simulator.js';
import { startApp, watch, type TestApp } from './helpers.js';

let app: TestApp;
const topics: AskGemini = async ({ input, schema }) => {
  const { question } = JSON.parse(input) as { question: string };
  return schema.parse({ topic: question.includes('extras') ? 'extras' : 'unsupported', player: '', team: '', over: 0 });
};
beforeAll(async () => {
  app = await startApp('ai', { gemini: topics });
});
afterAll(() => app.stop());

const ask = (question: unknown, match = 'ask') => app.call('POST', `/api/matches/${match}/ask`, { body: { question } });

it('answers questions about the match being played from stored balls', async () => {
  await ensureMatch(app.pool, 'ask', 'Ask');
  expect((await ask('What is the score?')).body).toEqual({ answer: 'The match has not started yet.' });
  const last = (await app.bowl('ask', 30)).at(-1)!;
  const { status, body } = await ask('What is the score?');
  expect(status).toBe(200);
  expect(body.answer).toContain(`${last.score.runs}/${last.score.wickets} in ${last.score.overs} overs`);
  expect((await ask('how many extras have they given away')).body.answer).toContain('extra');
  expect((await ask('Who won the 2011 World Cup?')).body.answer).toContain('isn’t in it');
  expect((await ask('hi', 'none')).status).toBe(404);
  for (const bad of ['', '  ', 5, undefined, 'a'.repeat(301)]) expect((await ask(bad)).status).toBe(400);
});

it('writes a line for every ball, starting with the match being played, and never holds up a ball', async () => {
  await ensureMatch(app.pool, 'talk', 'Talk');
  await app.bowl('talk', 3); // Bowled before any line exists.
  const { rows: [run] } = await app.pool.query<{ script_id: number }>(`SELECT script_id FROM runs WHERE match_id = 'talk'`);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  let calls = 0;
  let release = () => {};
  const gemini: AskGemini = async ({ input, schema }) => {
    calls += 1;
    if (calls === 1) await new Promise<void>((resolve) => (release = resolve));
    if (calls === 2) throw new Error('quota');
    const balls = JSON.parse(input) as { id: number; bowler: string; batter: string }[];
    // One line in each first answer is refused, and must be asked for again.
    return schema.parse({ lines: balls.map((b, i) => ({ id: b.id, line: calls % 2 && i === 0 && balls.length > 1 ? 'He has 99 now, incredible.' : `${b.bowler} comes in to ${b.batter}.` })) });
  };
  const commentary = startCommentary(app.pool, gemini, 'talk', 0);
  try {
    await vi.waitFor(() => expect(calls).toBe(1));
    const fan = await watch(`${app.wsUrl}?matchId=talk&since=0`);
    await app.bowl('talk', 5); // Gemini is stuck, and balls still go out.
    expect((await fan.received(8)).every((b) => b.commentary === null)).toBe(true);
    await fan.leave();
    release();

    const missing = async (where = 'true') => (await app.pool.query(`SELECT 1 FROM script_balls WHERE commentary IS NULL AND ${where}`)).rowCount;
    await vi.waitFor(async () => expect(await missing(`script_id = ${run!.script_id}`)).toBe(0), 20_000);
    await vi.waitFor(async () => expect(await missing()).toBe(0), 20_000);
  } finally {
    await commentary.stop();
    errors.mockRestore();
  }
  expect((await ballsSince(app.pool, 'talk', 0)).every((b) => b.commentary)).toBe(true); // The early balls were filled in.
  expect((await app.bowl('talk'))[0]!.commentary).toContain('comes in to');
});
