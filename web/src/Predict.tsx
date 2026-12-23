import { BUCKETS, openOver, type Bucket } from '@krikbuzz/server/engine/predictions';
import type { MatchState } from '@krikbuzz/server/engine/types';
import type { BallMessage, Prediction } from '@krikbuzz/server/protocol';
import { useState } from 'react';
import { api, ApiError, explain } from './api.js';
import { plural } from './describe.js';

interface Props {
  match: MatchState;
  latest: BallMessage;
  predictions: Prediction[];
  loggedIn: boolean;
  /** False while the connection is down, when we can't tell which over is next. */
  live: boolean;
  onLogIn: () => void;
  onSaved: (prediction: Prediction) => void;
}

export function Predict({ match, latest, predictions, loggedIn, live, onLogIn, onSaved }: Props) {
  const [error, setError] = useState<{ over: string; text: string } | null>(null);
  const [sending, setSending] = useState<Bucket | null>(null);

  const open = openOver(latest, match.oversPerInnings);
  const nextMatch = latest.result !== null;
  const inRun = (p: Prediction) => (p.runId === latest.runId) !== nextMatch;
  const picked = open && predictions.find((p) => inRun(p) && p.innings === open.innings && p.over === open.over);
  const inPlay = predictions.find((p) => p.runId === latest.runId && p.innings === latest.innings && p.over === latest.over);
  const lastScored = predictions.filter((p) => p.runId === latest.runId && p.points !== null).at(-1);
  const key = open ? `${nextMatch}.${open.innings}.${open.over}` : '';
  const team = open && !nextMatch ? match.teams[open.innings - 1]!.code : 'next match';

  async function choose(bucket: Bucket) {
    if (!loggedIn) return onLogIn();
    setSending(bucket);
    setError(null);
    try {
      const path = `/api/matches/${encodeURIComponent(latest.matchId)}/predictions`;
      onSaved((await api<{ prediction: Prediction }>('POST', path, { ...open, bucket })).prediction);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLogIn();
      setError({ over: key, text: explain(err) });
    } finally {
      setSending(null);
    }
  }

  return (
    <section className="predict" aria-labelledby="predict-title">
      <h2 id="predict-title">
        {open ? (
          <>
            Runs in over {open.over}? <small>{team}</small>
          </>
        ) : (
          'Last over of the match'
        )}
      </h2>
      {open ? (
        <div className="buckets" role="group" aria-labelledby="predict-title">
          {BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              aria-pressed={picked?.bucket === bucket}
              disabled={!live || sending !== null || Boolean(picked)}
              onClick={() => void choose(bucket)}
            >
              {bucket}
            </button>
          ))}
        </div>
      ) : (
        <p>Predictions open again with the next match.</p>
      )}
      <p className="predict-note" role="status">
        {error?.over === key && open
          ? error.text
          : picked
            ? `You picked ${picked.bucket} for over ${picked.over}. Locked in.`
            : open && '10 points for the right one, 3 for one next to it. Locks when the over starts.'}
      </p>
      {inPlay && inPlay.points === null && (
        <p className="predict-note">
          This over: you picked {inPlay.bucket}, {plural(latest.overRuns, 'run')} so far.
        </p>
      )}
      {lastScored && (
        <p className="predict-note" aria-live="polite">
          {lastScored.overRuns === null
            ? `Over ${lastScored.over} was not bowled, so it does not count.`
            : `Over ${lastScored.over} went for ${lastScored.overRuns}. You picked ${lastScored.bucket}: ${plural(lastScored.points!, 'point')}.`}
        </p>
      )}
    </section>
  );
}
