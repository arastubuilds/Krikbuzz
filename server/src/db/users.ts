import type { PublicUser } from '../protocol.js';
import type { Pool } from './pool.js';

const PUBLIC = 'id, email, name, role';

/** Returns null if the email is taken. New users are always fans. */
export async function createUser(
  pool: Pool,
  user: { email: string; name: string; passwordHash: string },
): Promise<PublicUser | null> {
  const { rows } = await pool.query<PublicUser>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING ${PUBLIC}`,
    [user.email, user.name, user.passwordHash],
  );
  return rows[0] ?? null;
}

export async function findLogin(
  pool: Pool,
  email: string,
): Promise<{ user: PublicUser; passwordHash: string } | null> {
  const { rows } = await pool.query<PublicUser & { password_hash: string }>(
    `SELECT ${PUBLIC}, password_hash FROM users WHERE email = $1`,
    [email],
  );
  if (!rows[0]) return null;
  const { password_hash: passwordHash, ...user } = rows[0];
  return { user, passwordHash };
}

export async function findUser(pool: Pool, id: string): Promise<PublicUser | null> {
  const { rows } = await pool.query<PublicUser>(`SELECT ${PUBLIC} FROM users WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/** Returns false if nobody has signed up with that email. */
export async function grantAdmin(pool: Pool, email: string): Promise<boolean> {
  const { rowCount } = await pool.query(`UPDATE users SET role = 'admin' WHERE email = lower($1)`, [email]);
  return rowCount === 1;
}
