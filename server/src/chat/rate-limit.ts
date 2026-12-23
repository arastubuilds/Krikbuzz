/**
 * Allows `limit` actions per person in any `windowMs`, not just in fixed slots,
 * so nobody can send a double burst across a boundary. Counts live in this
 * process: with several servers they must move to Redis.
 */
export class RateLimit {
  readonly #used = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  /** Uses one action and returns 0, or returns how many ms to wait. */
  take(who: string, now = Date.now()): number {
    if (this.#used.size > 10_000) this.#forgetIdle(now);
    const recent = (this.#used.get(who) ?? []).filter((at) => at > now - this.windowMs);
    if (recent.length >= this.limit) return recent[0]! + this.windowMs - now;
    recent.push(now);
    this.#used.set(who, recent);
    return 0;
  }

  #forgetIdle(now: number): void {
    for (const [who, times] of this.#used) if (times.at(-1)! <= now - this.windowMs) this.#used.delete(who);
  }
}
