import { Router } from 'express';
import { z } from 'zod';
import { lastSeq } from '../db/matches.js';
import type { Pool } from '../db/pool.js';
import { currentPredictions, leaderboard, predict, type PredictResult } from '../db/predictions.js';
import { BUCKETS } from '../engine/predictions.js';
import type { Auth } from './auth.js';
import { HttpError, parseBody } from './errors.js';

const body = z.object({
  innings: z.union([z.literal(1), z.literal(2)], 'must be 1 or 2'),
  over: z.int('must be a whole number').min(1, 'starts at 1').max(20, 'must be 20 or less'),
  bucket: z.enum(BUCKETS, `must be one of ${BUCKETS.join(', ')}`),
});

const REFUSALS: Record<Extract<PredictResult, { ok: false }>['why'], [status: number, message: string]> = {
  'no match': [404, 'no such match'],
  'not started': [409, 'the match has not started'],
  started: [409, 'that over has started, so predictions for it are locked'],
  'too early': [409, 'only the next over is open for predictions'],
  duplicate: [409, 'you have already predicted this over'],
};

export function predictionRoutes(pool: Pool, { requireUser }: Auth): Router {
  const router = Router();
  router.post('/matches/:id/predictions', requireUser, async (req, res) => {
    const result = await predict(pool, String(req.params.id), req.user!.id, parseBody(body, req.body));
    if (!result.ok) throw new HttpError(...REFUSALS[result.why]);
    res.status(201).json({ prediction: result.prediction });
  });
  router.get('/matches/:id/predictions', requireUser, async (req, res) => {
    const id = String(req.params.id);
    if ((await lastSeq(pool, id)) === null) throw new HttpError(404, 'no such match');
    const [predictions, [standing]] = await Promise.all([
      currentPredictions(pool, id, req.user!.id),
      leaderboard(pool, id, req.user!.id),
    ]);
    res.json({ predictions, standing: standing ?? null });
  });
  router.get('/matches/:id/leaderboard', async (req, res) => {
    if ((await lastSeq(pool, req.params.id)) === null) throw new HttpError(404, 'no such match');
    res.json({ leaderboard: await leaderboard(pool, req.params.id) });
  });
  return router;
}
