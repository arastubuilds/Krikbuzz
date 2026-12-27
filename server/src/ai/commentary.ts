import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Pool } from '../db/pool.js';
import { missingCommentary, playingNow, saveCommentary, type ScriptBall } from '../db/scripts.js';
import { outcome } from '../engine/describe.js';
import { TEAMS } from '../engine/teams.js';
import type { BallEvent } from '../engine/types.js';
import type { AskGemini } from './gemini.js';

/** One call covers this many overs. The 12 matches then need about 100 calls in all, once, and some more for refused lines. */
const OVERS_PER_CALL = 5;
/** Leaves most of the free tier's requests per minute to chat and questions. */
const PAUSE_MS = 10_000;
const MAX_PAUSE_MS = 15 * 60_000;
const MAX_TRIES = 5;

const RULES = `You write live cricket commentary. You get a list of balls. Write one line of 5 to 18 words for each, and return its id with it.
Sound like an excited TV commentator, not a scorer. The app already shows "bowler to batter, result" above your line, so never open with "X bowls to Y" and don't just restate the result. React to it: the mood, the crowd, the contest, the relief or the pain. Use one name, or none.
Use only what the ball's data says: who bowled, who faced, what happened, and any note. Nothing else is known.
- Never describe the shot, where the ball went, how it was caught, or the kind of delivery. The data does not say. So no nudges, clips, pushes, gaps, edges or beaten bats.
- Never say it is a player's or an over's first or last ball, or that someone gets off the mark.
- Never use digits, scores, totals, records or milestones. "single", "two", "four" and "six" are fine when that is what happened.
- Each line stands alone. Never mention any other ball, earlier or later, so never say "another" or "again".
- Name only people listed for that ball, spelled the same way.
- Vary the openings and the wording from line to line.`;

const answer = z.object({ lines: z.array(z.object({ id: z.number(), line: z.string() })) });

/** Writes lines for these balls. Leaves out any that fail the check, so they can be tried again. */
export async function writeLines(gemini: AskGemini, balls: ScriptBall[], signal?: AbortSignal): Promise<{ idx: number; line: string }[]> {
  const input = balls.map(({ idx, event: e }) => ({
    id: idx,
    bowler: e.bowler,
    batter: e.striker,
    happened: outcome(e),
    ...(e.freeHit && { note: 'free hit' }),
    ...(e.endsInnings && { note: e.result ? 'last ball of the match' : 'last ball of the innings' }),
  }));
  const { lines } = await gemini({ rules: RULES, input: JSON.stringify(input), schema: answer, timeoutMs: 60_000, ...(signal && { signal }) });
  const events = new Map(balls.map((b) => [b.idx, b.event]));
  return lines
    .map(({ id, line }) => ({ idx: id, line: line.replace(/\s+/g, ' ').trim() }))
    .filter(({ idx, line }) => events.has(idx) && isGrounded(line, events.get(idx)!));
}

const NAMES = TEAMS.flatMap((t) => t.players.map((p) => p.name));

/** Words that claim something, and when the claim is true. */
const CLAIMS: [RegExp, (b: BallEvent) => boolean][] = [
  [/\d|\b(?:five|seven|eight|nine|ten|eleven|twelve|fifty|half[- ]century|century|hundred|hat[- ]?trick|maiden|milestone)\b/i, () => false],
  // Not in the data: the shot, the direction, the delivery, or any other ball.
  [/\b(?:covers?|mid-?(?:wicket|on|off)|square|fine leg|third man|long[- ]o[nf]f?|point|slips?|gully|driv(?:e|es|en)|pull(?:s|ed)?|cuts?|sweeps?|swept|flick(?:s|ed)?|hook(?:s|ed)?|edge[sd]?|yorker|bouncer|full toss|googly|spin(?:s|ning)?|swing(?:s|ing)?|short ball|off stump|leg stump|nudg(?:e|es|ed)|clip(?:s|ped)?|pok(?:e|es|ed)|push(?:es|ed)?|gap|fence|deep|beat(?:s|en)?|off the mark|first|start(?:s|ed)?|opens?|appeal|infield|placement|throw)\b/i, () => false],
  [/\b(?:another|again|back[- ]to[- ]back|consecutive|in a row|next ball|previous|last ball)\b/i, (b) => b.endsInnings],
  [/\b(?:fours?|boundary)\b/i, (b) => b.boundary],
  [/\bfours?\b/i, (b) => b.runs.batter === 4],
  [/\b(?:six(?:es)?|maximum)\b/i, (b) => b.boundary && b.runs.batter === 6],
  [/\b(?:single|one run)\b/i, (b) => b.runs.total === 1 && b.legal],
  [/\b(?:two|couple|brace)\b/i, (b) => b.runs.total === 2],
  [/\bthree\b/i, (b) => b.runs.total === 3],
  [/\bdot\b|\bno runs?\b/i, (b) => b.runs.total === 0],
  [/\b(?:out|wickets?|dismiss\w*|departs?|gone|lbw|caught|stumped|run[- ]out)\b/i, (b) => b.wicket !== null],
  [/\bwides?\b/i, (b) => b.runs.wides > 0],
  [/\bno[- ]balls?\b/i, (b) => b.runs.noBalls > 0],
  [/\bfree hit\b/i, (b) => b.freeHit],
  [/\bbyes?\b/i, (b) => b.runs.byes + b.runs.legByes > 0],
  [/\b(?:wins? (?:it|the match|the game)|won|victory)\b/i, (b) => b.result !== null],
];

/** A line may only name people in the ball and claim what happened. Anything doubtful is refused, which costs only a retry. */
export function isGrounded(line: string, ball: BallEvent): boolean {
  if (line.length < 10 || line.length > 200) return false;
  const present = [ball.striker, ball.nonStriker, ball.bowler, ball.wicket?.playerOut, ball.wicket?.fielder].flatMap((n) => n?.split(' ') ?? []);
  const words = new Set(line.match(/\p{L}+/gu));
  if (NAMES.some((name) => name.split(' ').some((part) => words.has(part) && !present.includes(part)))) return false;
  return CLAIMS.every(([claim, isTrue]) => !claim.test(line) || isTrue(ball));
}

/**
 * Writes the lines for every generated match ahead of time, starting with what is
 * about to be bowled. It is separate from the simulator: a ball never waits for its
 * line, and is sent without one if it is not ready.
 */
export function startCommentary(pool: Pool, gemini: AskGemini, matchId: string, pauseMs = PAUSE_MS): { stop: () => Promise<void> } {
  const stopping = new AbortController();
  const sleep = (ms: number) => delay(ms, undefined, { signal: stopping.signal }).catch(() => {});

  const work = async () => {
    let failures = 0;
    let blocks: { balls: ScriptBall[]; tries: number }[] | null = null;
    while (!stopping.signal.aborted) {
      try {
        blocks ??= [...Map.groupBy(await missingCommentary(pool), blockOf).values()].map((balls) => ({ balls, tries: 0 }));
        if (!blocks.length) return;
        const now = await playingNow(pool, matchId);
        const block = blocks.find(({ balls }) => balls[0]!.scriptId === now?.scriptId && balls.at(-1)!.idx >= now.nextIdx) ?? blocks[0]!;
        const lines = await writeLines(gemini, block.balls, stopping.signal);
        await saveCommentary(pool, block.balls[0]!.scriptId, lines);
        failures = 0;

        // Refused lines go to the back of the queue.
        blocks.splice(blocks.indexOf(block), 1);
        const written = new Set(lines.map((l) => l.idx));
        block.balls = block.balls.filter((b) => !written.has(b.idx));
        block.tries += 1;
        if (block.balls.length && block.tries < MAX_TRIES) {
          // Refused lines of one match share a call, to save quota.
          const others = blocks.find((b) => b.tries === block.tries && b.balls[0]!.scriptId === block.balls[0]!.scriptId && b.balls.length + block.balls.length <= 40);
          if (others) others.balls = [...others.balls, ...block.balls].sort((a, b) => a.idx - b.idx);
          else blocks.push(block);
        } else if (block.balls.length) console.error(`gave up on commentary for ${block.balls.length} balls until the next restart`);
      } catch (err) {
        if (stopping.signal.aborted) return;
        failures += 1;
        console.error('could not write commentary, will try again:', err instanceof Error ? err.message : err);
      }
      await sleep(Math.min(MAX_PAUSE_MS, pauseMs * 2 ** failures));
    }
  };
  const finished = work();
  return {
    stop: () => {
      stopping.abort();
      return finished;
    },
  };
}

function blockOf({ scriptId, event }: ScriptBall): string {
  return `${scriptId}.${event.innings}.${Math.floor((event.over - 1) / OVERS_PER_CALL)}`;
}
