import type { PublicUser } from '@krikbuzz/server/protocol';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { logOut, restoreUser } from './api.js';
import { Ask } from './Ask.js';
import { AuthDialog } from './AuthDialog.js';
import { Announcer, BallFeed } from './BallFeed.js';
import { Chat } from './Chat.js';
import { Leaderboard } from './Leaderboard.js';
import { LiveMatch, type Connection } from './live.js';
import { Predict } from './Predict.js';
import { useMyPredictions } from './predictions.js';
import { Scoreboard } from './Scoreboard.js';
import { Tabs } from './Tabs.js';

const live = new LiveMatch('demo');

export function App() {
  const { feed, connection, extras } = useSyncExternalStore(live.subscribe, live.getState);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [askingToLogIn, setAskingToLogIn] = useState(false);
  useEffect(() => {
    void restoreUser().then((restored) => setUser((current) => current ?? restored));
  }, []);

  const mine = useMyPredictions(live.matchId, user, extras.leaderboard);
  const askToLogIn = () => setAskingToLogIn(true);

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
            <button type="button" onClick={askToLogIn}>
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
            <Predict
              match={match}
              latest={balls.at(-1)!}
              predictions={mine.predictions}
              loggedIn={user !== null}
              live={connection === 'live'}
              onLogIn={askToLogIn}
              onSaved={mine.add}
            />
            <Announcer latest={balls.at(-1)!} />
            <Tabs
              label="Match centre"
              tabs={[
                { id: 'balls', label: 'Ball by ball', content: <BallFeed balls={balls} /> },
                {
                  id: 'leaders',
                  label: 'Leaderboard',
                  content: extras.leaderboard ? (
                    <Leaderboard rows={extras.leaderboard} standing={mine.standing} />
                  ) : (
                    <ExtrasWaiting failed={extras.failed} />
                  ),
                },
                {
                  id: 'chat',
                  label: 'Chat',
                  content: extras.chat ? (
                    <Chat matchId={live.matchId} messages={extras.chat} user={user} onLogIn={askToLogIn} onSent={live.addChat} />
                  ) : (
                    <ExtrasWaiting failed={extras.failed} />
                  ),
                },
                { id: 'ask', label: 'Ask', content: <Ask matchId={live.matchId} /> },
              ]}
            />
          </>
        ) : (
          connection !== 'offline' && <Loading />
        )}
      </main>

      {askingToLogIn && <AuthDialog onClose={() => setAskingToLogIn(false)} onDone={setUser} />}
    </>
  );
}

function ExtrasWaiting({ failed }: { failed: boolean }) {
  if (!failed) return <div className="row-loading" aria-busy="true" aria-label="Loading" />;
  return (
    <p className="empty">
      This didn’t load.{' '}
      <button type="button" className="link" onClick={() => void live.loadExtras()}>
        Try again
      </button>
    </p>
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
