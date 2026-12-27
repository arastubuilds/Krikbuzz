# Krikbuzz Live

**Live:** https://krikbuzz.13-235-169-91.sslip.io

A real-time cricket match centre. So far it has the match engine and simulator, accounts, the live feed with reconnect replay, over predictions with a live leaderboard, fan chat, AI commentary and moderation, "Ask the match", and a mobile web client.

[DECISIONS.md](DECISIONS.md) lists what we assumed where the brief leaves room, and what is still to do.

## Run it

You need Node 22 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env   # then set JWT_SECRET, and GEMINI_API_KEY for the AI parts
pnpm db:up             # Postgres in Docker
pnpm dev               # the server on port 4000 and the web client on port 5173
```

Open http://localhost:5173. For production, `pnpm build` then `pnpm start` serves everything on port 4000.

`pnpm test` runs everything (needs `pnpm db:up`). `pnpm test:unit` runs the tests that need no database. Database tests use separate `krikbuzz_test_*` databases, which they drop and recreate.

To check the realtime promise on any server, local or live:

```sh
pnpm check:realtime https://your-server.example
```

It connects 50 clients and fails unless every ball reaches all of them, in order, within 1 second. It also drops 10 more clients mid-match and checks that they catch up with nothing missing or repeated.

To make an admin, sign up in the app, then run `pnpm admin:grant <email>`. Signup can only create fans.

## Deploy

You need a fresh Ubuntu 24.04 server that lets you in with an SSH key, as root or as `ubuntu` (AWS). Ports 22, 80 and 443 must be open.

```sh
deploy/deploy.sh <server ip>            # https://krikbuzz.<ip, with dashes>.sslip.io
deploy/deploy.sh <server ip> <domain>   # once the domain points at the server
```

It sends the current commit, installs Docker, makes the secrets, and starts everything. Run it again with the same address to update. The match carries on from the next ball. `SSH_KEY=<file>` picks a key. `GEMINI_API_KEY` is copied from your `.env`.

- Settings are in `/srv/krikbuzz/.env` on the server. Keep that file: the database password is in it.
- To make an admin: `ssh <root or ubuntu>@<server ip> sudo docker exec krikbuzz-live-app-1 node dist/grant-admin.js <email>`.
- To host another project, run it in Docker on the `web` network with no published ports, and add a file like `/srv/proxy/sites/krikbuzz.caddy`. Then run `docker exec proxy-caddy-1 caddy reload --config /etc/caddy/Caddyfile`.

## API

Errors are `{ "error": "..." }` with a matching status code. Watching needs no login.

| Endpoint | Notes |
| --- | --- |
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` | `{ email, password, name }` gives 201 and `{ token, user }`. 409 if the email is taken. |
| `POST /api/auth/login` | `{ email, password }` gives `{ token, user }`. 429 after 10 wrong passwords in 15 minutes. |
| `GET /api/auth/me` | The logged-in user |
| `GET /api/matches`, `GET /api/matches/:id` | Teams, score, `lastSeq`, and `run.firstSeq` where the current match began |
| `GET /api/matches/:id/balls?since=<seq>` | `{ "balls": [...] }`, every ball after `since` |
| `POST /api/matches/:id/simulate` | Admins only. Bowls the next ball at once. |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }`, login needed. Gives 201 and `{ prediction }`. 409 if the over is not the next one, or already predicted. |
| `GET /api/matches/:id/predictions` | Login needed. Your own `{ predictions, standing }`. |
| `GET /api/matches/:id/leaderboard` | `{ "leaderboard": [...] }`, the top 20 |
| `POST /api/matches/:id/chat` | `{ text }`, login needed. Gives 201 and `{ message }`. 422 for abuse, 429 after 5 messages in 10 seconds. |
| `POST /api/matches/:id/ask` | `{ question }` gives `{ answer }`. 429 after 20 questions in a minute. |
| `GET /api/matches/:id/chat` | `{ "messages": [...] }`, the latest 50, oldest first |
| `WS /ws?matchId=<id>&since=<seq>` | Every ball after `since`, then live ones. Without `since`, live ones only. Also sends new `chat` and `leaderboard` messages, so check `type`. |

## How it works

- `server/src/hub.ts` sends balls to fans. `server/src/http` holds the API and accounts.
- `web/src/live.ts` keeps the connection alive, and `web/src/feed.ts` turns balls into a scorecard using the server's own scoring rules.
- `server/src/engine/scoring.ts` holds the rules. `applyDelivery` takes the match so far and one delivery, and returns the new match and the ball to store. It trusts the generator to bowl only legal deliveries. `replay` rebuilds the full scorecard from stored balls.
- `server/src/engine/generate.ts` plays whole T20 matches from a seed. The same seed always gives the same match.
- `server/src/simulator.ts` bowls one stored ball at a time.
- `server/src/engine/predictions.ts` holds the buckets, the points and which over is open. The web client uses it too. `server/src/db/predictions.ts` works out who gets which points.
- `server/src/chat` holds the chat rate limit and moderation.
- `server/src/ai` holds the Gemini client, the commentary writer and Ask the match.
- `server/src/db` holds migrations, queries and the match pool.

### How a reconnecting fan misses nothing

1. The client reconnects with the last `seq` it has.
2. The hub adds the fan to the match first, and holds back any live ball that arrives.
3. It reads the missed balls from the database and sends them in order.
4. It then sends the held balls, skipping any the replay already covered.

The client checks too. If a `seq` is ever skipped, it reconnects from the last good one. If nothing arrives for 9 seconds, it treats the connection as dead.

### How the AI is kept from inventing things

- **Ask the match:** Gemini only picks a topic (`ai/ask.ts`). Code writes the answer from the scorecard (`ai/answers.ts`), so no number ever comes from Gemini.
- **Commentary:** Gemini sees one ball's facts and may not use figures. `isGrounded` in `ai/commentary.ts` checks each line against its ball before it is saved.
- **When Gemini fails:** balls go out without a line, chat falls back to the word list, and common questions still work.

### Decisions worth knowing

- **Roles are read from the database on every request**, not from the token, so a change applies at once.
- **The simulator has its own database connections**, so a rush of fans cannot delay a ball.
- **A fan who falls too far behind is disconnected** and catches up from the database, so one slow phone cannot use up the server's memory.
- **`seq` never goes back.** It is a counter on the match row, so it keeps rising when the demo starts a new match and when the server restarts.
- **Each play-through is a run.** Every ball has a `runId`, which changes when a new match starts. Predictions are keyed by run, innings and over. The next run is created when a match ends, so its first over can be predicted.
- **Stored first, then sent.** `onBall` fires only after the ball is committed. If the server dies between the two, the hub notices the jump in `seq` and fetches the missing ball before sending the next one.
- **The database decides whose turn it is.** The match row is locked while a ball is bowled, so an admin's `/simulate` and the simulator never bowl the same ball. Running two servers is not supported yet: see the limits below.
- **`over` starts at 1**, and `ball` is 1 to 6. A wide or no-ball shares its number with the ball that replaces it, so use `seq` as the unique key.
- **`endsOver` marks when to score predictions.** It is also true when an innings ends partway through an over. `overRuns` includes extras.
- **Commentary is saved per scripted ball** in `script_balls.commentary` and copied each time that ball is played, so the AI writes each line only once.
- **`scripts` and `script_balls` contain future results.** Never expose them through the API.

### Known limits

- The demo adds about 34,000 balls a day at the default speed. Every ball is kept, so `since=0` returns about 19 MB for each day the demo has run. The web client starts from the current match instead.
- One server only for now. With two, each would send only its own balls and chat, and count the chat limit separately, until Redis is added.
- Tied matches stay tied. There is no super over.
