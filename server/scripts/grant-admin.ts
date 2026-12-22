/** Makes an existing user an admin: pnpm admin:grant someone@example.com */
import { createPool } from '../src/db/pool.js';
import { grantAdmin } from '../src/db/users.js';

const email = process.argv[2];
if (!email || !process.env.DATABASE_URL) {
  console.error('Usage: pnpm admin:grant <email>   (needs DATABASE_URL)');
  process.exit(1);
}
const pool = createPool(process.env.DATABASE_URL);
const granted = await grantAdmin(pool, email);
await pool.end();
console.log(granted ? `${email} is now an admin` : `Nobody has signed up as ${email} yet. Sign up first, then run this again.`);
if (!granted) process.exitCode = 1;
