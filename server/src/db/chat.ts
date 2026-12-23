import type { ChatMessage, PublicUser } from '../protocol.js';
import type { Pool } from './pool.js';

const HISTORY = 50;

interface Row {
  id: number;
  match_id: string;
  user_id: string;
  name: string;
  text: string;
  created_at: Date;
}

function toChatMessage(r: Row): ChatMessage {
  return {
    type: 'chat',
    matchId: r.match_id,
    id: r.id,
    user: { id: r.user_id, name: r.name },
    text: r.text,
    at: r.created_at.toISOString(),
  };
}

export async function saveChat(pool: Pool, matchId: string, user: PublicUser, text: string): Promise<ChatMessage> {
  const { rows } = await pool.query<Omit<Row, 'name'>>(
    `INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3)
     RETURNING id, match_id, user_id, text, created_at`,
    [matchId, user.id, text],
  );
  return toChatMessage({ ...rows[0]!, name: user.name });
}

/** The latest messages, oldest first. */
export async function recentChat(pool: Pool, matchId: string): Promise<ChatMessage[]> {
  const { rows } = await pool.query<Row>(
    `SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
     FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`,
    [matchId, HISTORY],
  );
  return rows.reverse().map(toChatMessage);
}
