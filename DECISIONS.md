# Decisions and assumptions

The hackathon brief is the specification. Where it is silent or can be read two ways, this file says what we chose and why. How the code works is in the [README](README.md).

Each entry is marked:

- **Brief**: stated in the brief. Listed only where the way we meet it needs explaining.
- **Assumption**: the brief is silent or unclear, and this is our reading.
- **Choice**: a technical decision that was ours to make.

## Project

| | Decision | Why |
| --- | --- | --- |
| Choice | React, Node with TypeScript, Postgres, native WebSockets (`ws`) | From the brief's suggested list. One language, and scoring rules shared by server and client. |
| Choice | Gemini Flash Lite on the free tier for all AI | No cost. Its request limits shape the AI plan below. |
| Choice | One always-on server runs everything in Docker, with Caddy for HTTPS | A server that sleeps when idle would stop the demo match. |
| Choice | Redis scaling (G1) and innings summaries (G2) come last | They are "good to have" and have no points listed. |

## Match and live feed (M2, M3)

| | Decision | Why |
| --- | --- | --- |
| Brief | Every ball is kept for ever, and `since` returns every ball after it | "Every delivery stored", "every ball after seq". Nothing is deleted. The cost is that `since=0` grows by about 19 MB for each day the demo runs. |
| Assumption | `seq` keeps rising when the demo starts a new match | The brief wants an increasing integer and a demo that loops forever. Restarting at 1 would break replay. |
| Assumption | Each loop is a separate run, and every ball carries a `runId` | Otherwise over 3 of this loop and over 3 of the next would be the same over. |
| Choice | A ball every 2.5 seconds | The brief allows at most 3. This leaves room for a slow write. |
| Choice | The demo plays 12 generated T20 matches in shuffled order | AI commentary can be written once and reused. The matches do repeat, about every two hours, so past balls can give away what comes next. |
| Assumption | `over` starts at 1 | It matches how the API names overs. The scoreboard still shows overs as 3.2. |
| Assumption | Watching, the leaderboard and reading chat need no login | The brief asks for login but does not say reading needs it. |
| Choice | The WebSocket also carries `chat` and `leaderboard` messages | The brief fixes only the shape of balls. Clients should act on `type`. Only balls have a `seq` and are replayed. |
| Choice | A tied match stays tied | No super over. |

## Accounts (M1)

| | Decision | Why |
| --- | --- | --- |
| Assumption | Signup always creates a fan. Admins are made with `pnpm admin:grant` | The brief does not say how admins are made. A role sent to signup is ignored. |
| Assumption | `/simulate` bowls the next ball at once | The brief says only that it is for admins. |
| Assumption | Passwords need at least 8 characters, and logins last 7 days | Not in the brief. |
| Choice | 10 wrong passwords for one account in 15 minutes gives 429 | Slows down guessing. |

## Predictions and leaderboard (M4)

| | Decision | Why |
| --- | --- | --- |
| Brief | Only the next over is open | "Before each over, fans predict the runs bucket for the next over." Overs further ahead are refused. |
| Assumption | "3 for the next one" means the bucket on either side | So 6-10 always scores at least 3, and 0-5 against 11+ scores 0. |
| Assumption | Late, too early and duplicate predictions return 409. A bad body returns 400 | The brief gives no codes. |
| Assumption | A prediction is final | "One prediction per fan per over." A second try is refused, not treated as a change. |
| Assumption | All runs in the over count, including extras | "Runs bucket for the next over" does not limit it to runs off the bat. |
| Assumption | An over cut short by the end of an innings is scored on the runs it had | It has ended. |
| Assumption | A prediction for an over that is never bowled, because the innings ended, is never scored, and is left out of the "right" count | There is nothing to score it against. |
| Assumption | The leaderboard adds up every loop of the demo | The contract has one leaderboard per match id, and the demo is one match id. |
| Assumption | Fans on the same points share a rank, and the top 20 are returned | Not in the brief. A fan further down still sees their own row in the app. |
| Choice | An over starts when its first ball is stored | The insert itself checks this. Fans are sent a ball only after it is stored, so nobody can predict after seeing it. |
| Choice | Predicting never locks the match, and scoring runs after the ball has been sent | Neither can delay a ball. If scoring fails, the next over catches up. |

Known effect: the demo never pauses, so when an innings or a match ends early, the next opening over is open for only about 2.5 seconds.

## Chat (M5)

| | Decision | Why |
| --- | --- | --- |
| Brief | 5 messages in any 10 seconds, and 422 for abuse | Counted over a sliding window, so a fan cannot send 10 across a boundary. |
| Assumption | Going over the limit returns 429 with `Retry-After` | The brief gives no code. |
| Assumption | The limit is per fan across all matches, and blocked messages count | Otherwise abuse could be used to flood the AI check. |
| Assumption | Messages are 1 to 300 characters, and the latest 50 are loaded | Not in the brief. |
| Choice | Chat skips a fan whose connection is far behind | Balls come first. Chat reloads on reconnect. |
| Choice | A short word list runs first, then Gemini judges the rest | The list is instant and free. Only Gemini can tell "we will kill you in the next over" from a real threat. |
| Assumption | If Gemini is slow (5 seconds), down or out of quota, the word list's yes stands and the message is posted | The free tier can run out during a match, and refusing everything would close the chat. The cost is that abuse without swear words can get through at those times. |
| Choice | If Gemini's own safety filter refuses to read a message, it is blocked | That is a verdict, not an outage. |

## AI commentary (M6a)

| | Decision | Why |
| --- | --- | --- |
| Choice | Lines for the 12 generated matches are written once, ahead of time, five overs in each call, and reused | One call per ball would be 34,000 a day. This is about 100 calls in total, plus some for refused lines. A new database needs them again. Google does not publish the free limits. Users report about 15 calls a minute and 500 a day. |
| Choice | It runs apart from the simulator, one call every 10 seconds, starting with the balls about to be bowled | A ball never waits for its line, and chat and questions keep most of the quota. |
| Assumption | A ball whose line is not ready is sent without one, and the app still shows what happened. The stored ball gets its line later | "Never blocking the live feed." This affects the first balls after the very first start, or a long Gemini outage. |
| Choice | Gemini gets only who bowled, who faced and what happened, and may not use figures | It cannot get a total wrong if it never gives one. |
| Choice | Code checks every line, and refuses figures, people who were not involved, outcomes that did not happen, and shots or directions we have no data for | A prompt alone is not a guarantee. Refused lines are asked for again, up to 5 times. It is a word check, so it can miss a subtle claim. |

## Ask the match (M6b)

| | Decision | Why |
| --- | --- | --- |
| Choice | Code writes every answer from stored balls. Gemini only says which of 17 topics a question is about, and which player, team or over | It has no way to put a number in an answer. It could still misread a question, so answers name the player, team or over they are about. |
| Choice | The most common questions are recognised without Gemini | They are instant, use no quota, and work when Gemini is down. |
| Assumption | Questions are about the match being played. Of earlier matches, only the last result is available | "From your stored data" could mean every past match. This is the simplest useful reading. |
| Assumption | What the data cannot answer gets a normal 200 with an answer that says so | The contract has only `answer`. |
| Assumption | No login is needed, and one address can ask 20 questions a minute | The same as watching. The limit protects the quota. |

## Planned, not built yet

- **Bonus:** a scorecard that works offline.
