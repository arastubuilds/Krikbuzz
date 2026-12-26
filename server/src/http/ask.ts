import { Router } from 'express';
import { z } from 'zod';
import { ask } from '../ai/ask.js';
import type { AskGemini } from '../ai/gemini.js';
import { ballsSince } from '../db/balls.js';
import { matchDetails } from '../db/matches.js';
import type { Pool } from '../db/pool.js';
import { replay } from '../engine/scoring.js';
import { limit } from './auth.js';
import { HttpError, parseBody } from './errors.js';

const body = z.object({
  question: z.string('is required').trim().min(1, 'is required').max(300, 'must be 300 characters or fewer'),
});

export function askRoutes(pool: Pool, gemini: AskGemini | null): Router {
  const router = Router();
  router.post('/matches/:id/ask', limit({ windowMs: 60_000, limit: 20 }), async (req, res) => {
    const { question } = parseBody(body, req.body);
    const [detail] = await matchDetails(pool, String(req.params.id));
    if (!detail) throw new HttpError(404, 'no such match');
    const { run, previousResult } = detail;
    if (!run) {
      res.json({ answer: 'The match has not started yet.' });
      return;
    }
    // A new match can begin between the two reads.
    const balls = (await ballsSince(pool, detail.id, run.firstSeq - 1)).filter((b) => b.runId === run.id);
    const match = replay(...run.teams, run.oversPerInnings, balls);
    res.json({ answer: await ask(gemini, question, { match, balls, previousResult }) });
  });
  return router;
}
