import { plural } from '@krikbuzz/server/engine/describe';
import type { BallEvent, InningsState } from '@krikbuzz/server/engine/types';

export { outcome, plural } from '@krikbuzz/server/engine/describe';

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

/** "Need 34 from 22 balls", or null in the first innings or once it is over. */
export function chase(inn: InningsState, oversPerInnings: number): string | null {
  if (inn.target === null || inn.complete) return null;
  return `Need ${plural(inn.target - inn.runs, 'run')} from ${plural(oversPerInnings * 6 - inn.legalBalls, 'ball')}`;
}
