import type { BallMessage, ChatMessage, LeaderboardRow, LiveMessage, MatchDetail } from '@krikbuzz/server/protocol';
import { api } from './api.js';
import { noExtras, withChat, type Extras } from './extras.js';
import { emptyFeed, withBalls, withDetail, type Feed } from './feed.js';

/** `offline` means we have tried and failed, and are still trying. */
export type Connection = 'connecting' | 'live' | 'offline';

export interface LiveState {
  feed: Feed;
  connection: Connection;
  extras: Extras;
}

/** A ball is due every 3 seconds, so silence this long means the connection is dead. */
const SILENCE_MS = 9_000;
const MAX_RETRY_MS = 8_000;
/** Balls are drawn in batches, so a replay of 250 is one update and not 250. */
const BATCH_MS = 40;

/** Keeps one match up to date, and recovers by itself when the connection drops. */
export class LiveMatch {
  #state: LiveState = { feed: emptyFeed, connection: 'connecting', extras: noExtras };
  readonly #listeners = new Set<() => void>();
  #socket: WebSocket | null = null;
  #retry: number | undefined;
  #silence: number | undefined;
  #batch: BallMessage[] = [];
  #batchTimer: number | undefined;
  #failures = 0;
  /** Goes up with each attempt, so answers to an abandoned one are ignored. */
  #attempt = 0;

  constructor(readonly matchId: string) {}

  readonly getState = (): LiveState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#start();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#stop();
    };
  };

  readonly reconnect = (): void => {
    this.#disconnect();
    void this.#connect();
  };

  #start(): void {
    window.addEventListener('online', this.reconnect);
    window.addEventListener('offline', this.#lost);
    void this.#connect();
  }

  #stop(): void {
    window.removeEventListener('online', this.reconnect);
    window.removeEventListener('offline', this.#lost);
    this.#disconnect();
  }

  async #connect(): Promise<void> {
    const attempt = this.#attempt;
    try {
      // Asking first means that after a long break we resume in the current match,
      // and skip hours of balls from matches that have finished.
      const detail = await this.#loadDetail();
      if (attempt !== this.#attempt) return;
      if (!detail.run) throw new Error('the match has not started');
      const since = Math.max(this.#state.feed.lastSeq, detail.run.firstSeq - 1);
      const url = new URL(`/ws?matchId=${encodeURIComponent(this.matchId)}&since=${since}`, location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url);
      this.#socket = socket;
      this.#watchForSilence();
      socket.onopen = () => {
        this.#watchForSilence();
        this.#update({ connection: 'live' });
        // Asked for once we are live, so nothing can slip between this and the first live message.
        void this.loadExtras();
      };
      socket.onmessage = ({ data }) => {
        this.#failures = 0;
        this.#watchForSilence();
        const message = JSON.parse(data as string) as LiveMessage;
        if (message.type === 'ball') this.#receive(message);
        else if (message.type === 'chat') this.addChat(message);
        else if (message.type === 'leaderboard') this.#updateExtras({ leaderboard: message.leaderboard });
      };
      socket.onclose = this.#lost;
    } catch {
      if (attempt === this.#attempt) this.#lost();
    }
  }

  readonly loadExtras = async (): Promise<void> => {
    this.#updateExtras({ failed: false });
    const path = `/api/matches/${encodeURIComponent(this.matchId)}`;
    try {
      const before = this.#state.extras.leaderboard;
      const [{ messages }, { leaderboard }] = await Promise.all([
        api<{ messages: ChatMessage[] }>('GET', `${path}/chat`),
        api<{ leaderboard: LeaderboardRow[] }>('GET', `${path}/leaderboard`),
      ]);
      const { extras } = this.#state;
      this.#updateExtras({
        chat: withChat(extras.chat, messages),
        // One that arrived live in the meantime is newer.
        leaderboard: extras.leaderboard === before ? leaderboard : extras.leaderboard,
      });
    } catch {
      this.#updateExtras({ failed: true });
    }
  };

  readonly addChat = (message: ChatMessage): void => {
    // Before history has loaded this would look like the whole chat, but history follows and fills it in.
    this.#updateExtras({ chat: withChat(this.#state.extras.chat, [message]) });
  };

  #updateExtras(change: Partial<Extras>): void {
    this.#update({ extras: { ...this.#state.extras, ...change } });
  }

  async #loadDetail(): Promise<MatchDetail> {
    const attempt = this.#attempt;
    const { match } = await api<{ match: MatchDetail }>('GET', `/api/matches/${encodeURIComponent(this.matchId)}`);
    if (attempt === this.#attempt) this.#update({ feed: withDetail(this.#state.feed, match) });
    return match;
  }

  #receive(ball: BallMessage): void {
    this.#batch.push(ball);
    this.#batchTimer ??= window.setTimeout(() => this.#flush(), BATCH_MS);
  }

  #flush(): void {
    window.clearTimeout(this.#batchTimer);
    this.#batchTimer = undefined;
    const waiting = this.#state.feed.upcoming.length;
    const { feed, gap } = withBalls(this.#state.feed, this.#batch);
    this.#batch = [];
    this.#update({ feed });
    if (gap) return this.reconnect();
    // A new match has begun. If this fails, the next ball asks again.
    if (feed.upcoming.length > waiting) void this.#loadDetail().catch(() => {});
  }

  readonly #lost = (): void => {
    this.#disconnect();
    this.#update({ connection: 'offline' });
    // The random part stops every fan returning at the same instant after an outage.
    const delay = Math.min(MAX_RETRY_MS, 500 * 2 ** this.#failures) * (0.5 + Math.random() / 2);
    this.#failures += 1;
    this.#retry = window.setTimeout(() => void this.#connect(), delay);
  };

  #disconnect(): void {
    this.#attempt += 1;
    window.clearTimeout(this.#retry);
    window.clearTimeout(this.#silence);
    if (this.#batch.length) this.#keepBatch();
    if (this.#socket) {
      this.#socket.onopen = this.#socket.onmessage = this.#socket.onclose = null;
      this.#socket.close();
      this.#socket = null;
    }
  }

  /** Balls that arrived just before the connection dropped still count. */
  #keepBatch(): void {
    window.clearTimeout(this.#batchTimer);
    this.#batchTimer = undefined;
    const { feed } = withBalls(this.#state.feed, this.#batch);
    this.#batch = [];
    this.#update({ feed });
  }

  #watchForSilence(): void {
    window.clearTimeout(this.#silence);
    this.#silence = window.setTimeout(this.#lost, SILENCE_MS);
  }

  #update(change: Partial<LiveState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}
