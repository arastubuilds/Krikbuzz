import type { PublicUser } from '@krikbuzz/server/protocol';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { logOut, restoreUser } from './api.js';
import { AuthDialog } from './AuthDialog.js';
import { BallFeed } from './BallFeed.js';
import { LiveMatch, type Connection } from './live.js';
import { Scoreboard } from './Scoreboard.js';

const live = new LiveMatch('demo');

export function App() {
  const { feed, connection } = useSyncExternalStore(live.subscribe, live.getState);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [askingToLogIn, setAskingToLogIn] = useState(false);
  useEffect(() => {
    void restoreUser().then((restored) => setUser((current) => current ?? restored));
  }, []);

  const { detail, match, balls } = feed;
  const ready = match !== null && balls.length > 0;

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <h1>
            Krikbuzz <span>Live</span>
          </h1>
          {user ? (
            <div className="account">
              <span className="account-name">{user.name}</span>
              <button
                type="button"
                onClick={() => {
                  logOut();
                  setUser(null);
                }}
              >
                Log out
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAskingToLogIn(true)}>
              Log in
            </button>
          )}
        </div>
      </header>

      <main>
        <ConnectionNote connection={connection} hasScore={ready} />
        {ready ? (
          <>
            <Scoreboard match={match} balls={balls} live={connection === 'live'} />
            {detail?.previousResult && !match.result && <p className="previous">Last match: {detail.previousResult}</p>}
            <BallFeed balls={balls} />
          </>
        ) : (
          connection !== 'offline' && <Loading />
        )}
      </main>

      {askingToLogIn && <AuthDialog onClose={() => setAskingToLogIn(false)} onDone={setUser} />}
    </>
  );
}

function ConnectionNote({ connection, hasScore }: { connection: Connection; hasScore: boolean }) {
  return (
    <div role="status">
      {connection === 'offline' && (
        <div className={hasScore ? 'note' : 'note note-large'}>
          <p>
            {hasScore
              ? 'Connection lost. This score may be behind. You’ll get every ball you missed when it returns.'
              : 'Can’t reach the match right now. Still trying.'}
          </p>
          <button type="button" onClick={live.reconnect}>
            Try now
          </button>
        </div>
      )}
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="hidden">Loading the match</p>
      <div className="board board-loading" />
      <div className="row-loading" />
      <div className="row-loading" />
      <div className="row-loading" />
    </div>
  );
}
