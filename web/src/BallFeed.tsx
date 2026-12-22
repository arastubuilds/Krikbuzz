import type { BallMessage } from '@krikbuzz/server/protocol';
import { memo } from 'react';
import { mark, outcome, plural, tone } from './describe.js';

/** Every ball of this match, newest first, grouped by over. */
export function BallFeed({ balls }: { balls: BallMessage[] }) {
  const overs = Map.groupBy(balls, (b) => `${b.innings}.${b.over}`);
  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      <Announcer latest={balls.at(-1)!} />
      {[...overs.entries()].reverse().map(([key, over]) => (
        <Over key={key} balls={over} />
      ))}
    </section>
  );
}

const Over = memo(
  function Over({ balls }: { balls: BallMessage[] }) {
    const last = balls.at(-1)!;
    return (
      <section className="feed-over" aria-label={`${last.battingTeam}, over ${last.over}`}>
        <h3>
          <span>Over {last.over}</span>
          <span>
            {plural(last.overRuns, 'run')} · {last.battingTeam} {last.score.runs}/{last.score.wickets}
          </span>
        </h3>
        <ol reversed>
          {[...balls].reverse().map((b) => (
            <li key={b.seq} className={`ball ball-${tone(b)}`}>
              <span className="ball-number">
                {b.over - 1}.{b.ball}
              </span>
              <span className={`chip chip-${tone(b)}`} aria-hidden="true">
                {mark(b)}
              </span>
              <div>
                <p>
                  {b.bowler} to {b.striker}, <strong>{outcome(b)}</strong>
                  {b.freeHit && ' (free hit)'}
                </p>
                {b.commentary && <p className="commentary">{b.commentary}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>
    );
  },
  // Finished overs never change, so only the current one is drawn again.
  (before, after) => before.balls.length === after.balls.length && before.balls.at(-1)!.seq === after.balls.at(-1)!.seq,
);

/** Tells screen readers about wickets, boundaries and ends of overs. Every ball would be too much. */
function Announcer({ latest: b }: { latest: BallMessage }) {
  const worthSaying = b.wicket || b.boundary || b.endsOver;
  const score = `${b.battingTeam} ${b.score.runs} for ${b.score.wickets} after ${b.score.overs} overs`;
  return (
    <p className="hidden" aria-live="polite">
      {worthSaying ? `${outcome(b)}. ${b.result?.text ?? score}.` : ''}
    </p>
  );
}
