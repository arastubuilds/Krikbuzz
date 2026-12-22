import { currentInnings, formatOvers, runRate } from '@krikbuzz/server/engine/scoring';
import type { MatchState } from '@krikbuzz/server/engine/types';
import type { BallMessage } from '@krikbuzz/server/protocol';
import { chase, mark, outcome, tone } from './describe.js';

export function Scoreboard({ match, balls, live }: { match: MatchState; balls: BallMessage[]; live: boolean }) {
  const latest = balls.at(-1)!;
  // Between innings the engine is already on the second, so show the one just played.
  const inn = match.innings[latest.innings - 1] ?? currentInnings(match);
  const first = latest.innings === 2 ? match.innings[0]! : null;
  const name = (code: string) => match.teams.find((t) => t.code === code)!.name;
  const thisOver = balls.filter((b) => b.innings === latest.innings && b.over === latest.over);
  const batters = inn.batters.filter((b) => b.name === inn.striker || b.name === inn.nonStriker);
  const bowler = inn.bowlers.find((b) => b.name === latest.bowler);

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-head">
        <h2>{name(inn.battingTeam)}</h2>
        <span className={live ? 'pill pill-live' : 'pill'}>{live ? 'Live' : 'Paused'}</span>
      </div>
      <p className="score">
        <span className="score-runs">
          {inn.runs}/{inn.wickets}
        </span>
        <span className="score-overs">
          {formatOvers(inn.legalBalls)} <small>overs</small>
        </span>
      </p>
      <p className="board-line">
        Run rate {runRate(inn.runs, inn.legalBalls).toFixed(2)}
        {first ? (
          <>
            {' · '}
            {first.battingTeam} {first.runs}/{first.wickets} ({formatOvers(first.legalBalls)})
          </>
        ) : (
          <> · v {name(inn.bowlingTeam)}</>
        )}
      </p>
      <p className="board-call">
        {match.result?.text ??
          chase(inn, match.oversPerInnings) ??
          (inn.complete ? `Innings over. Target ${inn.runs + 1}` : inn.freeHit ? 'Free hit next' : 'First innings')}
      </p>

      <div className="over">
        <h3>Over {latest.over}</h3>
        <ol>
          {thisOver.map((b) => (
            <li key={b.seq} className={`chip chip-${tone(b)}`} aria-label={outcome(b)}>
              {mark(b)}
            </li>
          ))}
        </ol>
        <span className="over-runs">{latest.overRuns} in the over</span>
      </div>

      <table>
        <caption className="hidden">At the crease</caption>
        <thead>
          <tr>
            <th scope="col">Batting</th>
            <th scope="col">R</th>
            <th scope="col">B</th>
            <th scope="col">
              <abbr title="Fours">4s</abbr>
            </th>
            <th scope="col">
              <abbr title="Sixes">6s</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {batters.map((b) => (
            <tr key={b.name}>
              <th scope="row">
                {b.name}
                {b.name === inn.striker && !inn.complete && (
                  <span className="on-strike">
                    <span className="hidden"> on strike</span>
                  </span>
                )}
              </th>
              <td>
                <b>{b.runs}</b>
              </td>
              <td>{b.balls}</td>
              <td>{b.fours}</td>
              <td>{b.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {bowler && (
        <p className="bowler">
          <span>{bowler.name}</span>
          <span>
            <b>
              {bowler.wickets}/{bowler.runs}
            </b>{' '}
            ({formatOvers(bowler.legalBalls)})
          </span>
        </p>
      )}
    </section>
  );
}
