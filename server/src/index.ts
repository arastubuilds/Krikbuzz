import { loadConfig } from './config.js';
import type { BallMessage } from './db/balls.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { ensureScriptPool } from './db/scripts.js';
import { ensureMatch, startSimulator } from './simulator.js';

const DEMO_MATCH = 'demo';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

const applied = await migrate(pool);
if (applied.length) console.log(`applied migrations: ${applied.join(', ')}`);
const added = await ensureScriptPool(pool, config.SCRIPT_POOL_SIZE);
if (added) console.log(`generated ${added} matches`);
await ensureMatch(pool, DEMO_MATCH, 'Krikbuzz Live Demo');

const simulator = startSimulator(
  pool,
  { matchId: DEMO_MATCH, intervalMs: config.BALL_INTERVAL_MS, poolSize: config.SCRIPT_POOL_SIZE },
  logBall, // The WebSocket hub plugs in here.
);
console.log(`simulating match "${DEMO_MATCH}", one ball every ${config.BALL_INTERVAL_MS} ms`);

function logBall(b: BallMessage): void {
  const what = b.wicket ? `WICKET ${b.wicket.playerOut} (${b.wicket.kind})` : `${b.runs.total}${b.legal ? '' : b.runs.wides ? ' wd' : ' nb'}`;
  console.log(
    `#${b.seq} run ${b.runId} ${b.battingTeam} ${b.score.runs}/${b.score.wickets} (${b.score.overs}) ${b.bowler} to ${b.striker}: ${what}${b.result ? ` | ${b.result.text}` : ''}`,
  );
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await simulator.stop();
  await pool.end();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
