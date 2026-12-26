import type { BallEvent } from './types.js';

/** The outcome of a ball in words. Every number comes from the ball. */
export function outcome({ runs, wicket, boundary }: Pick<BallEvent, 'runs' | 'wicket' | 'boundary'>): string {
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

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
