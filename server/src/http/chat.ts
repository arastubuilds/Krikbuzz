import { Router } from 'express';
import { z } from 'zod';
import type { Moderator } from '../chat/moderation.js';
import { RateLimit } from '../chat/rate-limit.js';
import { recentChat, saveChat } from '../db/chat.js';
import { lastSeq } from '../db/matches.js';
import type { Pool } from '../db/pool.js';
import { CHAT_MAX_LENGTH, type ChatMessage } from '../protocol.js';
import type { Auth } from './auth.js';
import { HttpError, parseBody } from './errors.js';

const body = z.object({
  text: z
    .string('is required')
    .transform((text) => text.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'is required').max(CHAT_MAX_LENGTH, `must be ${CHAT_MAX_LENGTH} characters or fewer`)),
});

export function chatRoutes(pool: Pool, { requireUser }: Auth, moderate: Moderator, onChat: (message: ChatMessage) => void): Router {
  const limit = new RateLimit(5, 10_000);
  const router = Router();
  router.get('/matches/:id/chat', async (req, res) => {
    if ((await lastSeq(pool, req.params.id)) === null) throw new HttpError(404, 'no such match');
    res.json({ messages: await recentChat(pool, req.params.id) });
  });
  router.post('/matches/:id/chat', requireUser, async (req, res) => {
    const { text } = parseBody(body, req.body);
    const id = String(req.params.id);
    if ((await lastSeq(pool, id)) === null) throw new HttpError(404, 'no such match');
    // Before moderation, so refused messages count and nobody can flood the AI.
    const wait = limit.take(req.user!.id);
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      res.set('Retry-After', String(seconds));
      throw new HttpError(429, `you can send 5 messages every 10 seconds, try again in ${seconds} s`);
    }
    if (!(await moderate(text))) throw new HttpError(422, 'that message looks abusive, so it was not posted');
    const message = await saveChat(pool, id, req.user!, text);
    onChat(message);
    res.status(201).json({ message });
  });
  return router;
}
