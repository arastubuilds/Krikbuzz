# Krikbuzz Live

A real-time cricket match centre. So far this repository holds the match engine: the scoring rules, the database and the simulator that keeps the `demo` match always live.

## Run it

You need Node 22 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env
pnpm db:up      # Postgres in Docker
pnpm dev        # migrates, generates the match pool and starts bowling
```

`pnpm test` runs everything (needs `pnpm db:up`). `pnpm test:unit` runs the scoring tests without a database. Database tests use a separate `krikbuzz_test` database, which they drop and recreate.

## How it works

- `server/src/engine/scoring.ts` holds the rules. `applyDelivery` takes the match so far and one delivery, and returns the new match and the ball to store. It rejects any delivery that the laws don't allow. `replay` rebuilds the full scorecard from stored balls.
- `server/src/engine/generate.ts` plays whole T20 matches from a seed. The same seed always gives the same match.
- `server/src/simulator.ts` bowls one stored ball at a time.
- `server/src/db` holds migrations, queries and the match pool.

### Decisions worth knowing

- **`seq` never goes back.** It is a counter on the match row, so it keeps rising when the demo starts a new match and when the server restarts.
- **Each play-through is a run.** Every ball has a `runId`, which changes when a new match starts. Predictions must be keyed by run, innings and over.
- **Stored first, then sent.** `onBall` fires only after the ball is committed. If the server dies between the two, connected fans see a jump in `seq` and need the missed ball replayed, so the WebSocket hub must check for gaps.
- **The database decides whose turn it is.** The match row is locked while a ball is bowled. Several servers can run the simulator together: each ball is bowled once, and only the server that bowled it gets the `onBall` call. The others will need Redis pub/sub.
- **`over` starts at 1**, and `ball` is 1 to 6. A wide or no-ball shares its number with the ball that replaces it, so use `seq` as the unique key.
- **`endsOver` marks when to score predictions.** It is also true when an innings ends partway through an over. `overRuns` includes extras.
- **Commentary is saved per scripted ball** in `script_balls.commentary` and copied each time that ball is played, so the AI writes each line only once.
- **`scripts` and `script_balls` contain future results.** Never expose them through the API.

### Known limits

- The demo adds about 34,000 balls a day at the default speed. `ballsSince(…, 0)` returns all of them, and old runs are never deleted.
- Tied matches stay tied. There is no super over.
