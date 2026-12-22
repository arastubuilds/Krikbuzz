import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// One of the settings OWASP recommends for scrypt. Uses 32 MB per hash.
const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const KEY_BYTES = 32;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Typed on some keyboards as one character and on others as two.
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, COST, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

const NOBODY = `${randomBytes(16).toString('base64')}:${randomBytes(KEY_BYTES).toString('base64')}`;

/** Pass null when there is no such user: it takes as long as a wrong password, so timing gives nothing away. */
export async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  const [salt, key] = (stored ?? NOBODY).split(':').map((part) => Buffer.from(part, 'base64')) as [Buffer, Buffer];
  const matches = timingSafeEqual(await derive(password, salt), key);
  return matches && stored !== null;
}
