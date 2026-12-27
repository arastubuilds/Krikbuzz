import { generateMatch } from '@krikbuzz/server/engine/generate';
import type { BallMessage, MatchDetail } from '@krikbuzz/server/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../src/api.js';
import { LiveMatch } from '../src/live.js';

vi.mock('../src/api.js', () => ({ api: vi.fn() }));

/** Match 1 is run 1, and match 2 follows it as run 2. */
const scripts = [generateMatch(1), generateMatch(2)];
const all: BallMessage[] = scripts
  .flatMap((s, i) => s.balls.map((b) => ({ ...b, runId: i + 1 })))
  .map((b, i) => ({ ...b, type: 'ball', matchId: 'demo', seq: i + 1, commentary: null, at: '' }));
const firstMatch = scripts[0]!.balls.length;

class FakeSocket {
  static opened: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  readonly since: number;
  closed = false;

  constructor(url: URL) {
    this.since = Number(url.searchParams.get('since'));
    FakeSocket.opened.push(this);
  }
  close(): void {
    this.closed = true;
  }
  send(balls: BallMessage[]): void {
    for (const ball of balls) this.onmessage?.({ data: JSON.stringify(ball) });
  }
}

let run: 1 | 2;
let offline: boolean;
let live: LiveMatch;
let leave: () => void;

function detail(): MatchDetail {
  const s = scripts[run - 1]!;
  return {
    id: 'demo', name: 'Demo', lastSeq: 0, score: null, previousResult: null,
    run: { id: run, firstSeq: run === 1 ? 1 : firstMatch + 1, teams: [s.battingFirst, s.battingSecond], oversPerInnings: 20 },
  };
}

/** Waits for the client's next connection, and opens it. */
async function connected(count: number): Promise<FakeSocket> {
  await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(count), { timeout: 20_000, interval: 50 });
  const socket = FakeSocket.opened.at(-1)!;
  socket.onopen!();
  return socket;
}
const seqs = () => live.getState().feed.balls.map((b) => b.seq);
const upTo = (last: number) => Array.from({ length: last }, (_, i) => i + 1);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  }));
  vi.stubGlobal('location', { href: 'https://example.com/', protocol: 'https:' });
  FakeSocket.opened = [];
  run = 1;
  offline = false;
  vi.mocked(api).mockImplementation(async (_method, path) => {
    if (offline) throw new Error('offline');
    if (path.endsWith('/chat')) return { messages: [] };
    if (path.endsWith('/leaderboard')) return { leaderboard: [] };
    return { match: detail() };
  });
  live = new LiveMatch('demo');
  leave = live.subscribe(() => {});
});
afterEach(() => {
  leave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('resumes from the last ball it counted, losing and repeating none', async () => {
  const first = await connected(1);
  expect(first.since).toBe(0);
  first.send(all.slice(0, 10));
  await vi.advanceTimersByTimeAsync(100);
  first.send(all.slice(10, 12)); // The connection drops before these are drawn.
  first.onclose!();
  expect(live.getState().connection).toBe('offline');
  expect(seqs()).toEqual(upTo(10));

  const second = await connected(2);
  expect(second.since).toBe(10);
  second.send(all.slice(10, 20));
  await vi.advanceTimersByTimeAsync(100);
  expect(live.getState().connection).toBe('live');
  expect(seqs()).toEqual(upTo(20));
});

it('reconnects from the last good ball when one is missing', async () => {
  const first = await connected(1);
  first.send([...all.slice(0, 5), ...all.slice(6, 8)]);
  await vi.advanceTimersByTimeAsync(100);
  const second = await connected(2);
  expect(first.closed).toBe(true);
  expect(second.since).toBe(5);
  second.send(all.slice(5, 8));
  await vi.advanceTimersByTimeAsync(100);
  expect(seqs()).toEqual(upTo(8));
});

it('treats 9 seconds of silence as a lost connection', async () => {
  const first = await connected(1);
  first.send(all.slice(0, 1));
  await vi.advanceTimersByTimeAsync(8_900);
  expect(live.getState().connection).toBe('live');
  await vi.advanceTimersByTimeAsync(200);
  expect(live.getState().connection).toBe('offline');
  expect((await connected(2)).since).toBe(1);
});

it('keeps trying while the server cannot be reached', async () => {
  const first = await connected(1);
  offline = true;
  first.onclose!();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(FakeSocket.opened).toHaveLength(1);
  offline = false;
  await vi.advanceTimersByTimeAsync(8_000); // The longest wait between tries.
  await connected(2);
  expect(live.getState().connection).toBe('live');
});

it('moves on to the next match without reconnecting', async () => {
  const socket = await connected(1);
  socket.send(all.slice(0, firstMatch));
  await vi.advanceTimersByTimeAsync(100);
  run = 2;
  socket.send(all.slice(firstMatch, firstMatch + 2));
  await vi.advanceTimersByTimeAsync(100);
  expect(live.getState().feed.detail!.run!.id).toBe(2);
  expect(seqs()).toEqual([firstMatch + 1, firstMatch + 2]);
  expect(FakeSocket.opened).toHaveLength(1);
});
