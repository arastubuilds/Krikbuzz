import type { BallEvent, InningsState } from '@krikbuzz/server/engine/types';

type Ball = Pick<BallEvent, 'runs' | 'wicket' | 'boundary' | 'legal'>;

export type Tone = 'wicket' | 'six' | 'four' | 'extra' | 'runs' | 'dot';

/** The short mark a scorer would write: W, 4, 1wd, 2lb. */
export function mark({ runs, wicket }: Ball): string {
  if (wicket) return runs.total ? `${runs.total}W` : 'W';
  if (runs.wides) return `${runs.wides}wd`;
  if (runs.noBalls) return `${runs.total}nb`;
  if (runs.byes) return `${runs.byes}b`;
  if (runs.legByes) return `${runs.legByes}lb`;
  return String(runs.total);
}

export function tone({ runs, wicket, boundary, legal }: Ball): Tone {
  if (wicket) return 'wicket';
  if (boundary) return runs.batter === 6 ? 'six' : 'four';
  if (!legal || runs.byes || runs.legByes) return 'extra';
  return runs.total ? 'runs' : 'dot';
}

/** The outcome in words. Every number comes from the ball. */
export function outcome({ runs, wicket, boundary }: Ball): string {
  const parts: string[] = [];
  if (runs.wides) parts.push(runs.wides === 1 ? 'wide' : `${runs.wides} wides`);
  if (runs.noBalls) parts.push('no-ball');
  if (boundary) parts.push(runs.batter === 6 ? 'SIX' : 'FOUR');
  else if (runs.batter) parts.push(plural(runs.batter, 'run'));
  if (runs.byes) parts.push(plural(runs.byes, 'bye'));
  if (runs.legByes) parts.push(plural(runs.legByes, 'leg bye'));
  if (wicket) parts.push(`OUT, ${wicket.playerOut} ${wicket.kind}${wicket.fielder ? ` (${wicket.fielder})` : ''}`);
  return parts.join(', ') || 'no run';
}

/** "Need 34 from 22 balls", or null in the first innings or once it is over. */
export function chase(inn: InningsState, oversPerInnings: number): string | null {
  if (inn.target === null || inn.complete) return null;
  return `Need ${plural(inn.target - inn.runs, 'run')} from ${plural(oversPerInnings * 6 - inn.legalBalls, 'ball')}`;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
