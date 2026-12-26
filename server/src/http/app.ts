import { once } from 'node:events';
import express, { type Express } from 'express';
import { ballPages } from '../db/balls.js';
import { lastSeq, matchDetails } from '../db/matches.js';
import type { Pool } from '../db/pool.js';
import type { AskGemini } from '../ai/gemini.js';
import type { Moderator } from '../chat/moderation.js';
import type { BallMessage, ChatMessage } from '../protocol.js';
import { askRoutes } from './ask.js';
import { createAuth } from './auth.js';
import { chatRoutes } from './chat.js';
import { HttpError, parseSince, sendError } from './errors.js';
import { predictionRoutes } from './predictions.js';

export interface AppOptions {
  pool: Pool;
  jwtSecret: string;
  /** How many proxies sit in front of the server. Rate limits need the caller's real address. */
  trustProxy: number;
  /** Folder with the built web client, if this server should serve it. */
  webRoot?: string | undefined;
  /** Bowls the next ball now and sends it to fans. */
  bowlNow: (matchId: string) => Promise<BallMessage>;
  moderate: Moderator;
  /** Null when there is no key. */
  gemini: AskGemini | null;
  /** Sends a saved chat message to fans. */
  onChat: (message: ChatMessage) => void;
}

export function createApp({ pool, jwtSecret, trustProxy, webRoot, bowlNow, moderate, gemini, onChat }: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const auth = createAuth(pool, jwtSecret);
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  api.use('/auth', auth.router);

  api.get('/matches', async (_req, res) => {
    res.json({ matches: await matchDetails(pool) });
  });
  api.get('/matches/:id', async (req, res) => {
    const [match] = await matchDetails(pool, req.params.id);
    if (!match) throw new HttpError(404, 'no such match');
    res.json({ match });
  });
  api.get('/matches/:id/balls', async (req, res) => {
    const since = parseSince(req.query.since) ?? 0;
    if ((await lastSeq(pool, req.params.id)) === null) throw new HttpError(404, 'no such match');
    // Written in pages because this can be days of balls.
    let separator = '{"balls":[';
    for await (const page of ballPages(pool, req.params.id, since)) {
      if (res.closed) return;
      if (separator !== ',') res.type('json');
      const more = res.write(separator + page.map((b) => JSON.stringify(b)).join(','));
      separator = ',';
      if (!more) await Promise.race([once(res, 'drain'), once(res, 'close')]);
    }
    if (separator === ',') res.end(']}');
    else res.json({ balls: [] });
  });
  api.post('/matches/:id/simulate', ...auth.requireAdmin, async (req, res) => {
    const id = String(req.params.id);
    if ((await lastSeq(pool, id)) === null) throw new HttpError(404, 'no such match');
    res.json({ ball: await bowlNow(id) });
  });
  api.use(predictionRoutes(pool, auth), chatRoutes(pool, auth, moderate, onChat), askRoutes(pool, gemini));
  api.use(() => {
    throw new HttpError(404, 'no such endpoint');
  });

  app.use('/api', api);
  if (webRoot) app.use(express.static(webRoot));
  app.use(sendError);
  return app;
}
