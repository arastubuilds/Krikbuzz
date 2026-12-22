/**
 * Checks the realtime promise against any running server, local or live:
 *
 *   pnpm check:realtime https://example.com [--clients 50] [--seconds 40] [--match demo]
 *
 * 1. Fan-out: every client gets every ball, in order, within 1 second.
 * 2. Reconnect: clients drop, miss balls, come back with their last seq, and end
 *    up with exactly the balls they would have had. Some also ask for a long replay.
 *
 * Exits with 1 if anything fails.
 */
import { parseArgs } from 'node:util';
import { WebSocket } from 'ws';
import type { BallMessage, MatchDetail } from '../src/protocol.js';

const LIMIT_MS = 1_000;
const RECONNECTING = 10;
const LONG_REPLAYS = 5;
const LONG_REPLAY_BALLS = 200;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    clients: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '40' },
    match: { type: 'string', default: 'demo' },
  },
});
const base = new URL(positionals.find((p) => p !== '--') ?? 'http://localhost:4000');
const matchId = values.match;
const clientCount = Number(values.clients);
const seconds = Number(values.seconds);
if (!Number.isInteger(clientCount) || clientCount < 1 || !(seconds >= 20)) {
  console.error('--clients must be 1 or more, and --seconds 20 or more');
  process.exit(1);
}

const problems: string[] = [];
const check = (ok: boolean, problem: string) => {
  if (!ok) problems.push(problem);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Arrival {
  ball: BallMessage;
  at: number;
}

class Client {
  readonly arrivals: Arrival[] = [];
  closedEarly = false;
  #socket: WebSocket | undefined;

  constructor(readonly name: string) {}

  get lastSeq(): number | undefined {
    return this.arrivals.at(-1)?.ball.seq;
  }

  async connect(since?: number): Promise<void> {
    const url = new URL('/ws', base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('matchId', matchId);
    if (since !== undefined) url.searchParams.set('since', String(since));
    const socket = new WebSocket(url, { handshakeTimeout: 10_000 });
    this.#socket = socket;
    socket.on('message', (data) => {
      const at = Date.now();
      const message = JSON.parse(String(data)) as { type: string };
      if (message.type === 'ball') this.arrivals.push({ ball: message as BallMessage, at });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.#socket === socket) this.closedEarly = true;
    });
  }

  /** Cuts the connection without a goodbye, as losing signal does. */
  drop(): void {
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.terminate();
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(new URL(path, base));
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

const matchPath = `/api/matches/${encodeURIComponent(matchId)}`;
const { match } = await get<{ match: MatchDetail }>(matchPath);
const startSeq = match.lastSeq;
console.log(`${base.origin}, match "${matchId}" at seq ${startSeq}. Running for ${seconds} s.`);

const steady = Array.from({ length: clientCount }, (_, i) => new Client(`client ${i + 1}`));
const droppers = Array.from({ length: RECONNECTING }, (_, i) => new Client(`reconnecting client ${i + 1}`));
const replayers = Array.from({ length: LONG_REPLAYS }, (_, i) => new Client(`replaying client ${i + 1}`));

const connecting = performance.now();
await Promise.all([...steady, ...droppers].map((c) => c.connect(startSeq)));
console.log(`${steady.length + droppers.length} clients connected in ${Math.round(performance.now() - connecting)} ms`);
const watchingFrom = Date.now();
const endAt = watchingFrom + seconds * 1_000;

// Each one drops at a different moment, so some come back just as a ball lands.
const reconnects = droppers.map(async (client, i) => {
  await sleep(4_000 + i * 370);
  client.drop();
  await sleep(6_000 + i * 230);
  await client.connect(client.lastSeq ?? startSeq);
});
const replaySince = Math.max(0, startSeq - LONG_REPLAY_BALLS);
const replays = replayers.map(async (client, i) => {
  await sleep(5_000 + i * 610);
  await client.connect(replaySince);
});
const joined = await Promise.allSettled([...reconnects, ...replays]);
for (const j of joined) if (j.status === 'rejected') check(false, `could not reconnect: ${String(j.reason)}`);
await sleep(endAt - Date.now());

// Judge only balls that every client has had a full second to receive.
const cutoff = Date.now() - LIMIT_MS;
const { balls: stored } = await get<{ balls: BallMessage[] }>(`${matchPath}/balls?since=${replaySince}`);
const expected = stored.filter((b) => b.seq > startSeq && Date.parse(b.at) <= cutoff);
const lastSeq = expected.at(-1)?.seq ?? startSeq;
check(expected.length >= Math.floor(seconds / 3) - 1, `only ${expected.length} balls in ${seconds} s: the brief wants one every 3 s`);
stored.forEach((b, i) => check(b.seq === replaySince + i + 1, `REST: expected seq ${replaySince + i + 1}, got ${b.seq}`));

const bySeq = new Map(stored.map((b) => [b.seq, b]));
/** Commentary can be added after a ball is sent, so it may differ. */
const facts = (b: BallMessage | undefined) => JSON.stringify({ ...b, commentary: null });

function checkSequence(client: Client, since: number): void {
  const got = client.arrivals.map((a) => a.ball).filter((b) => b.seq <= lastSeq);
  const wrong = got.findIndex((b, i) => b.seq !== since + 1 + i);
  if (wrong >= 0) check(false, `${client.name}: expected seq ${since + 1 + wrong}, got ${got[wrong]!.seq}`);
  else check(got.length === lastSeq - since, `${client.name}: got ${got.length} of ${lastSeq - since} balls`);
  check(got.every((b) => facts(b) === facts(bySeq.get(b.seq))), `${client.name}: a ball differs from the REST copy`);
  check(!client.closedEarly, `${client.name}: the server closed the connection`);
}
for (const c of [...steady, ...droppers]) checkSequence(c, startSeq);
for (const c of replayers) checkSequence(c, replaySince);

// Two views of speed. The spread uses one clock. The delay since the ball was
// stored compares two, so it is only as good as this computer's clock.
const spreads: number[] = [];
const delays: number[] = [];
for (const ball of expected) {
  if (Date.parse(ball.at) < watchingFrom) continue; // Stored while clients were still connecting.
  const times = steady.flatMap((c) => c.arrivals.filter((a) => a.ball.seq === ball.seq).map((a) => a.at));
  if (!times.length) continue;
  spreads.push(Math.max(...times) - Math.min(...times));
  delays.push(...times.map((t) => t - Date.parse(ball.at)));
}
const slowest = (list: number[]) => (list.length ? Math.max(...list) : NaN);
const p95 = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.95)] ?? NaN;
check(slowest(spreads) <= LIMIT_MS, `clients got the same ball up to ${slowest(spreads)} ms apart`);
check(slowest(delays) <= LIMIT_MS, `a ball took ${slowest(delays)} ms to arrive`);

console.log(`balls checked:               ${expected.length} (seq ${startSeq + 1} to ${lastSeq}), ${steady.length} clients each`);
console.log(`stored to received:          p95 ${p95(delays)} ms, slowest ${slowest(delays)} ms`);
console.log(`first to last client:        slowest ${slowest(spreads)} ms`);
console.log(`reconnected without a gap:   ${droppers.length} clients, plus ${replayers.length} replaying from seq ${replaySince + 1}`);
if (delays.some((d) => d < 0)) console.log('note: some delays are negative, so this computer and the server disagree on the time');

if (problems.length) {
  console.error(`\nFAILED, ${problems.length} problems:\n${problems.slice(0, 20).map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('\nPASSED');
process.exit(0);
