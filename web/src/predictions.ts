import type { LeaderboardRow, Prediction, PublicUser } from '@krikbuzz/server/protocol';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

export interface MyPredictions {
  predictions: Prediction[];
  standing: LeaderboardRow | null;
}

const none: MyPredictions = { predictions: [], standing: null };

/** The logged-in fan's own predictions. Loads again whenever `refresh` changes. */
export function useMyPredictions(matchId: string, user: PublicUser | null, refresh: unknown) {
  const [mine, setMine] = useState(none);
  const userId = user?.id;
  useEffect(() => setMine(none), [userId]);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    api<MyPredictions>('GET', `/api/matches/${encodeURIComponent(matchId)}/predictions`).then(
      (loaded) => current && setMine(loaded),
      () => {}, // The next over tries again.
    );
    return () => {
      current = false;
    };
  }, [matchId, userId, refresh]);
  const add = useCallback(
    (p: Prediction) => setMine((m) => (m.predictions.some((q) => sameOver(p, q)) ? m : { ...m, predictions: [...m.predictions, p] })),
    [],
  );
  return { ...mine, add };
}

export function sameOver(a: Omit<Prediction, 'bucket' | 'points' | 'overRuns'>, b: typeof a): boolean {
  return a.runId === b.runId && a.innings === b.innings && a.over === b.over;
}
