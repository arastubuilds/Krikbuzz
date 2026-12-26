import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AskGemini } from '../src/ai/gemini.js';
import { ensureMatch } from '../src/simulator.js';
import { startApp, watch, type TestApp } from './helpers.js';

let app: TestApp;
let release = () => {};
beforeAll(async () => {
  // Stands in for Gemini: slow for one message, and strict about another.
  const gemini: AskGemini = async ({ input, schema }) => {
    const { message } = JSON.parse(input) as { message: string };
    if (message === 'slow') await new Promise<void>((resolve) => (release = resolve));
    return schema.parse({ abusive: message === 'you are an idiot' });
  };
  app = await startApp('chat', { gemini });
  await ensureMatch(app.pool, 'chat', 'Chat');
  await ensureMatch(app.pool, 'other', 'Other');
});
afterAll(() => app.stop());

const say = (token: string | undefined, text: unknown, match = 'chat') =>
  app.call('POST', `/api/matches/${match}/chat`, { body: { text }, ...(token ? { token } : {}) });
const history = async (match = 'chat') => (await app.call('GET', `/api/matches/${match}/chat`)).body.messages;

describe('chat', () => {
  it('reaches everyone watching that match, and is stored', async () => {
    const asha = await app.signUp('Asha');
    const [here, there] = await Promise.all([watch(`${app.wsUrl}?matchId=chat`), watch(`${app.wsUrl}?matchId=other`)]);
    const { status, body } = await say(asha.token, '  What a   <b>shot</b>! ');
    expect(status).toBe(201);
    expect(body.message).toEqual({
      type: 'chat', matchId: 'chat', id: expect.any(Number), user: { id: asha.id, name: 'Asha' }, text: 'What a <b>shot</b>!', at: expect.any(String),
    });
    await vi.waitFor(() => expect(here.extras).toEqual([body.message]));
    expect(there.extras).toEqual([]);
    expect(await history()).toContainEqual(body.message);
    expect(await history('other')).toEqual([]);
    await Promise.all([here.leave(), there.leave()]);
  });

  it('blocks abuse with 422, and neither stores nor sends it', async () => {
    const fan = await app.signUp('Rude');
    const watcher = await watch(`${app.wsUrl}?matchId=chat`);
    expect((await say(fan.token, 'you are an idiot')).status).toBe(422); // Gemini
    expect((await say(fan.token, 'bastard')).status).toBe(422); // The word list
    const { body } = await say(fan.token, 'sorry');
    await vi.waitFor(() => expect(watcher.extras).toEqual([body.message]));
    expect(JSON.stringify(await history())).not.toMatch(/idiot|bastard/);
    await watcher.leave();
  });

  it('allows 5 messages in 10 seconds, even sent at once, for each fan', async () => {
    const [busy, calm] = await Promise.all([app.signUp('Busy'), app.signUp('Calm')]);
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => say(busy.token, `message ${i}`)));
    expect(all.map((r) => r.status).sort()).toEqual([...Array(5).fill(201), ...Array(3).fill(429)]);
    expect((await say(busy.token, 'elsewhere', 'other')).status).toBe(429);
    expect((await say(calm.token, 'hello')).status).toBe(201);
  });

  it('needs a login, a real match and some text', async () => {
    const fan = await app.signUp('Fan');
    expect((await say(undefined, 'hi')).status).toBe(401);
    expect((await say(fan.token, 'hi', 'none')).status).toBe(404);
    expect((await app.call('GET', '/api/matches/none/chat')).status).toBe(404);
    for (const bad of ['', '   ', 5, undefined, 'a'.repeat(301)]) expect((await say(fan.token, bad)).status).toBe(400);
    expect((await say(fan.token, 'a'.repeat(300))).status).toBe(201);
  });

  it('keeps balls moving while moderation is stuck', async () => {
    const fan = await app.signUp('Patient');
    const watcher = await watch(`${app.wsUrl}?matchId=chat&since=0`);
    const waiting = say(fan.token, 'slow');
    await app.bowl('chat', 30);
    await watcher.received(30);
    expect(watcher.extras).toEqual([]);
    release();
    expect((await waiting).status).toBe(201);
    await vi.waitFor(() => expect(watcher.extras).toHaveLength(1));
    await watcher.leave();
  });

  it('returns the latest 50, oldest first', async () => {
    const fan = await app.signUp('Chatty');
    await app.pool.query(
      `INSERT INTO chat_messages (match_id, user_id, text) SELECT 'other', $1, 'n' || n FROM generate_series(1, 60) n`,
      [fan.id],
    );
    expect((await history('other')).map((m: { text: string }) => m.text)).toEqual(Array.from({ length: 50 }, (_, i) => `n${i + 11}`));
  });
});
