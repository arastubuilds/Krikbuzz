import type { ChatMessage, LeaderboardRow } from '@krikbuzz/server/protocol';

/** Chat and the leaderboard. Null until first loaded. */
export interface Extras {
  /** Oldest first. */
  chat: ChatMessage[] | null;
  leaderboard: LeaderboardRow[] | null;
  /** The last load failed. */
  failed: boolean;
}

export const noExtras: Extras = { chat: null, leaderboard: null, failed: false };

const KEEP = 200;

/** Adds messages in order. The same one can arrive twice: from history, our own post, and the live feed. */
export function withChat(chat: ChatMessage[] | null, incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...(chat ?? []), ...incoming].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-KEEP);
}
