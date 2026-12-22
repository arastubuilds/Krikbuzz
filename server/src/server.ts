import { createServer, type Server } from 'node:http';
import type { Pool } from './db/pool.js';
import { createApp, type AppOptions } from './http/app.js';
import { Hub } from './hub.js';
import { tick } from './simulator.js';

export interface KrikbuzzServer {
  http: Server;
  hub: Hub;
  close: () => Promise<void>;
}

/** The API and the WebSocket hub on one port. Does not start the simulator. */
export function createKrikbuzzServer(
  options: Omit<AppOptions, 'bowlNow'> & { pool: Pool; scriptPoolSize: number },
): KrikbuzzServer {
  const hub = new Hub(options.pool);
  const app = createApp({
    ...options,
    bowlNow: async (matchId) => {
      const { ball } = await tick(options.pool, { matchId, intervalMs: 0, poolSize: options.scriptPoolSize });
      if (!ball) throw new Error('no ball was bowled');
      await hub.publish(ball);
      return ball;
    },
  });
  const http = createServer(app);
  hub.attach(http);
  return {
    http,
    hub,
    close: () => {
      hub.close();
      return new Promise((resolve) => {
        http.close(() => resolve());
        http.closeIdleConnections();
      });
    },
  };
}
