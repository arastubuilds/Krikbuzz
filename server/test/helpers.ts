import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { ensureScriptPool } from '../src/db/scripts.js';
import type { BallMessage } from '../src/protocol.js';
import { createKrikbuzzServer, type KrikbuzzServer } from '../src/server.js';
import { tick } from '../src/simulator.js';
import { databaseUrl } from './databases.js';

export const SCRIPTS = 3;
export const JWT_SECRET = 'test-secret-that-is-long-enough-to-use';

export interface TestApp {
  pool: Pool;
  server: KrikbuzzServer;
  url: string;
  wsUrl: string;
  call: (method: string, path: string, options?: { body?: unknown; token?: string }) => Promise<{ status: number; body: any }>;
  /** Bowls and publishes balls, as the simulator does. */
  bowl: (matchId: string, count?: number) => Promise<BallMessage[]>;
  stop: () => Promise<void>;
}

export async function startApp(database: Parameters<typeof databaseUrl>[0]): Promise<TestApp> {
  const pool = createPool(databaseUrl(database));
  await migrate(pool);
  await ensureScriptPool(pool, SCRIPTS);
  const server = createKrikbuzzServer({ pool, jwtSecret: JWT_SECRET, trustProxy: 0, scriptPoolSize: SCRIPTS });
  await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  const { port } = server.http.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    pool,
    server,
    url,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    call: async (method, path, { body, token } = {}) => {
      const res = await fetch(url + path, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      });
      return { status: res.status, body: await res.json() };
    },
    bowl: async (matchId, count = 1) => {
      const balls: BallMessage[] = [];
      while (balls.length < count) {
        const { ball } = await tick(pool, { matchId, intervalMs: 0, poolSize: SCRIPTS });
        if (!ball) continue;
        void server.hub.publish(ball);
        balls.push(ball);
      }
      return balls;
    },
    stop: async () => {
      await server.close();
      await pool.end();
    },
  };
}

export interface TestFan {
  socket: WebSocket;
  balls: BallMessage[];
  /** Resolves once this many balls have arrived. */
  received: (count: number) => Promise<BallMessage[]>;
  leave: () => Promise<void>;
}

export async function watch(url: string): Promise<TestFan> {
  const socket = new WebSocket(url);
  const balls: BallMessage[] = [];
  let check = () => {};
  socket.on('message', (data) => {
    balls.push(JSON.parse(String(data)));
    check();
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return {
    socket,
    balls,
    received: (count) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`got ${balls.length} of ${count} balls`)), 10_000);
        check = () => {
          if (balls.length < count) return;
          clearTimeout(timer);
          resolve(balls);
        };
        check();
      }),
    leave: () =>
      new Promise((resolve) => {
        socket.once('close', () => resolve());
        socket.close();
      }),
  };
}

export function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}
