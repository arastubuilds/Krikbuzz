import { Router, type Request, type RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Pool } from '../db/pool.js';
import { createUser, findLogin, findUser } from '../db/users.js';
import type { PublicUser } from '../protocol.js';
import { HttpError, parseBody } from './errors.js';
import { checkPassword, hashPassword } from './passwords.js';

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const signupBody = z.object({
  email,
  password: z.string().min(8, 'must be at least 8 characters').max(128),
  name: z.string().trim().min(1, 'is required').max(50),
});
const loginBody = z.object({ email, password: z.string().max(128) });

export interface Auth {
  router: Router;
  requireUser: RequestHandler;
  requireAdmin: RequestHandler[];
}

export function createAuth(pool: Pool, jwtSecret: string): Auth {
  const key = new TextEncoder().encode(jwtSecret);

  const session = async (user: PublicUser) => ({
    token: await new SignJWT().setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuedAt().setExpirationTime('7d').sign(key),
    user,
  });

  /** Loads the user each time, so a changed role or a deleted account counts at once. */
  const requireUser: RequestHandler = async (req, _res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new HttpError(401, 'log in first');
    const id = await jwtVerify(token, key, { algorithms: ['HS256'] }).then(
      ({ payload }) => payload.sub,
      () => undefined,
    );
    const user = id === undefined ? null : await findUser(pool, id);
    if (!user) throw new HttpError(401, 'your login has expired, log in again');
    req.user = user;
    next();
  };
  const adminOnly: RequestHandler = (req, _res, next) => {
    if (req.user?.role !== 'admin') throw new HttpError(403, 'admins only');
    next();
  };

  const router = Router();
  // Hashing is slow on purpose, so cap how much of it one address can ask for.
  router.use(['/signup', '/login'], limit({ windowMs: 60_000, limit: 120 }));
  const guesses = limit({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req: Request) =>
      `${ipKeyGenerator(req.ip ?? '')} ${String((req.body as { email?: unknown } | undefined)?.email).trim().toLowerCase()}`,
  });

  router.post('/signup', async (req, res) => {
    const { email, password, name } = parseBody(signupBody, req.body);
    const user = await createUser(pool, { email, name, passwordHash: await hashPassword(password) });
    if (!user) throw new HttpError(409, 'that email is already registered');
    res.status(201).json(await session(user));
  });

  router.post('/login', guesses, async (req, res) => {
    const { email, password } = parseBody(loginBody, req.body);
    const found = await findLogin(pool, email);
    if (!(await checkPassword(password, found?.passwordHash ?? null))) throw new HttpError(401, 'wrong email or password');
    res.json(await session(found!.user));
  });

  router.get('/me', requireUser, (req, res) => {
    res.json({ user: req.user });
  });

  return { router, requireUser, requireAdmin: [requireUser, adminOnly] };
}

export function limit(options: Parameters<typeof rateLimit>[0]): RequestHandler {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'too many tries, wait a little and try again')),
    ...options,
  });
}
