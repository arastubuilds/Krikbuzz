import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startCommentary } from './ai/commentary.js';
import { createGemini } from './ai/gemini.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { ensureScriptPool } from './db/scripts.js';
import type { BallMessage } from './protocol.js';
import { createKrikbuzzServer } from './server.js';
import { ensureMatch, startSimulator } from './simulator.js';

const DEMO_MATCH = 'demo';
/** How many different matches the demo rotates through. */
const SCRIPTS = 12;
const WEB_ROOT = fileURLToPath(new URL('../../web/dist/', import.meta.url));

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
// The simulator has its own connections, so a rush of fans can never hold up a ball.
const simulatorPool = createPool(config.DATABASE_URL, 2);

const applied = await migrate(pool);
if (applied.length) console.log(`applied migrations: ${applied.join(', ')}`);
const added = await ensureScriptPool(pool, SCRIPTS);
if (added) console.log(`generated ${added} matches`);
await ensureMatch(pool, DEMO_MATCH, 'Krikbuzz Live Demo');

const gemini = config.GEMINI_API_KEY ? createGemini(config.GEMINI_API_KEY, config.GEMINI_MODEL) : null;
if (!gemini) console.warn('GEMINI_API_KEY is not set, so there is no commentary, and chat is checked by the word list only');

const server = createKrikbuzzServer({
  pool,
  jwtSecret: config.JWT_SECRET,
  trustProxy: config.TRUST_PROXY,
  gemini,
  webRoot: existsSync(WEB_ROOT) ? WEB_ROOT : undefined,
});
await new Promise<void>((resolve, reject) => {
  server.http.once('error', reject);
  server.http.listen(config.PORT, resolve);
});
console.log(`listening on port ${config.PORT}`);

const simulator = startSimulator(
  simulatorPool,
  { matchId: DEMO_MATCH, intervalMs: config.BALL_INTERVAL_MS },
  (ball) => {
    void server.announce(ball);
    logHighlights(ball);
  },
);
console.log(`simulating match "${DEMO_MATCH}", one ball every ${config.BALL_INTERVAL_MS} ms`);

const commentary = gemini && startCommentary(pool, gemini, DEMO_MATCH);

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
  await Promise.all([simulator.stop(), commentary?.stop()]);
  await server.close();
  await Promise.all([pool.end(), simulatorPool.end()]);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
