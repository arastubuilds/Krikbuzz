import { createServer, type Server } from 'node:http';
import type { AskGemini } from './ai/gemini.js';
import { createModerator, type Moderator } from './chat/moderation.js';
import type { Pool } from './db/pool.js';
import { leaderboard, scorePredictions } from './db/predictions.js';
import { createApp, type AppOptions } from './http/app.js';
import { Hub } from './hub.js';
import type { BallMessage } from './protocol.js';
import { tick } from './simulator.js';

export interface KrikbuzzServer {
  http: Server;
  hub: Hub;
  /** Sends a stored ball to fans, then scores predictions if it ended an over. Resolves once the ball is sent. */
  announce: (ball: BallMessage) => Promise<void>;
  /** Resolves when all scoring asked for so far is done. */
  scored: () => Promise<void>;
  close: () => Promise<void>;
}

/** The API and the WebSocket hub on one port. Does not start the simulator. */
export function createKrikbuzzServer(
  options: Omit<AppOptions, 'bowlNow' | 'onChat' | 'moderate' | 'gemini'> & { moderate?: Moderator; gemini?: AskGemini | null },
): KrikbuzzServer {
  const hub = new Hub(options.pool);

  // One at a time, so an older leaderboard is never sent after a newer one.
  let scoring = Promise.resolve();
  const score = async (matchId: string) => {
    if (await scorePredictions(options.pool, matchId)) {
      hub.sendExtra({ type: 'leaderboard', matchId, leaderboard: await leaderboard(options.pool, matchId) });
    }
  };
  const announce = (ball: BallMessage) => {
    const sent = hub.publish(ball);
    if (ball.endsOver) {
      // The caller does not wait for this, so scoring can never hold up a ball. The next over retries a failure.
      scoring = Promise.all([scoring, sent])
        .then(() => score(ball.matchId))
        .catch((err: unknown) => console.error('could not score predictions:', err));
    }
    return sent;
  };

  const app = createApp({
    ...options,
    gemini: options.gemini ?? null,
    moderate: options.moderate ?? createModerator(options.gemini ?? null),
    onChat: (message) => hub.sendExtra(message),
    bowlNow: async (matchId) => {
      const { ball } = await tick(options.pool, { matchId, intervalMs: 0 });
      if (!ball) throw new Error('no ball was bowled');
      await announce(ball);
      return ball;
    },
  });
  const http = createServer(app);
  hub.attach(http);
  return {
    http,
    hub,
    announce,
    scored: () => scoring,
    close: async () => {
      hub.close();
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeIdleConnections();
      });
      await scoring;
    },
  };
}
