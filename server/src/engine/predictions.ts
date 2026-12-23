import type { BallEvent } from './types.js';

/** In order, so buckets next to each other here are next to each other in runs. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const EXACT_POINTS = 10;
export const NEIGHBOUR_POINTS = 3;

export interface OverId {
  innings: 1 | 2;
  /** 1-based, as in BallEvent. */
  over: number;
}

export function bucketFor(overRuns: number): Bucket {
  return overRuns <= 5 ? '0-5' : overRuns <= 10 ? '6-10' : '11+';
}

/** 10 for the right bucket, 3 for one next to it, on either side. */
export function pointsFor(guess: Bucket, overRuns: number): number {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketFor(overRuns)));
  return distance === 0 ? EXACT_POINTS : distance === 1 ? NEIGHBOUR_POINTS : 0;
}

/**
 * The one over open for predictions: the next to start. Pass the latest ball of
 * the match, or null before the first. Null during the last over of a match.
 * After the winning ball it is the opening over of the next match.
 */
export function openOver(
  latest: Pick<BallEvent, 'innings' | 'over' | 'endsInnings' | 'result'> | null,
  oversPerInnings: number,
): OverId | null {
  if (!latest || latest.result) return { innings: 1, over: 1 };
  if (!latest.endsInnings && latest.over < oversPerInnings) return { innings: latest.innings, over: latest.over + 1 };
  return latest.innings === 1 ? { innings: 2, over: 1 } : null;
}
