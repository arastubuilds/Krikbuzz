import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { ensureScriptPool } from './db/scripts.js';
import type { BallMessage } from './protocol.js';
import { createKrikbuzzServer } from './server.js';
import { ensureMatch, startSimulator } from './simulator.js';

const DEMO_MATCH = 'demo';
const WEB_ROOT = fileURLToPath(new URL('../../web/dist/', import.meta.url));

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
// The simulator has its own connections, so a rush of fans can never hold up a ball.
const simulatorPool = createPool(config.DATABASE_URL, 2);

const applied = await migrate(pool);
if (applied.length) console.log(`applied migrations: ${applied.join(', ')}`);
const added = await ensureScriptPool(pool, config.SCRIPT_POOL_SIZE);
if (added) console.log(`generated ${added} matches`);
await ensureMatch(pool, DEMO_MATCH, 'Krikbuzz Live Demo');

const server = createKrikbuzzServer({
  pool,
  jwtSecret: config.JWT_SECRET,
  trustProxy: config.TRUST_PROXY,
  webRoot: existsSync(WEB_ROOT) ? WEB_ROOT : undefined,
  scriptPoolSize: config.SCRIPT_POOL_SIZE,
});
await new Promise<void>((resolve, reject) => {
  server.http.once('error', reject);
  server.http.listen(config.PORT, resolve);
});
console.log(`listening on port ${config.PORT}`);

const simulator = startSimulator(
  simulatorPool,
  { matchId: DEMO_MATCH, intervalMs: config.BALL_INTERVAL_MS, poolSize: config.SCRIPT_POOL_SIZE },
  (ball) => {
    void server.hub.publish(ball);
    logHighlights(ball);
  },
);
console.log(`simulating match "${DEMO_MATCH}", one ball every ${config.BALL_INTERVAL_MS} ms`);

/** One line per over, plus wickets and results. */
function logHighlights(b: BallMessage): void {
  if (!b.endsOver && !b.wicket) return;
  const wicket = b.wicket ? ` | ${b.wicket.playerOut} ${b.wicket.kind}` : '';
  const result = b.result ? ` | ${b.result.text}` : '';
  console.log(`#${b.seq} ${b.battingTeam} ${b.score.runs}/${b.score.wickets} (${b.score.overs})${wicket}${result}`);
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await simulator.stop();
  await server.close();
  await Promise.all([pool.end(), simulatorPool.end()]);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
