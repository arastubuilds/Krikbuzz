import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantAdmin } from '../src/db/users.js';
import { ensureMatch } from '../src/simulator.js';
import { JWT_SECRET, startApp, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp('auth');
  await ensureMatch(app.pool, 'auth', 'Auth');
});
afterAll(() => app.stop());

const signup = (body: object) => app.call('POST', '/api/auth/signup', { body });
const fan = { email: 'Asha@Example.com', password: 'correct horse', name: ' Asha ' };

describe('signing up and logging in', () => {
  it('returns a token and the user, without the password hash', async () => {
    const { status, body } = await signup(fan);
    expect(status).toBe(201);
    expect(body.user).toEqual({ id: expect.any(String), email: 'asha@example.com', name: 'Asha', role: 'fan' });
    expect((await app.call('GET', '/api/auth/me', { token: body.token })).body.user).toEqual(body.user);

    const login = await app.call('POST', '/api/auth/login', { body: { email: 'ASHA@example.com', password: fan.password } });
    expect(login.status).toBe(200);
    expect(login.body).toEqual({ token: expect.any(String), user: body.user });
  });

  it('never stores the password itself', async () => {
    const { rows } = await app.pool.query('SELECT password_hash FROM users');
    for (const r of rows) expect(r.password_hash).not.toContain(fan.password);
  });

  it('rejects an email that is taken, whatever its case', async () => {
    expect((await signup({ ...fan, email: 'asha@EXAMPLE.com' })).status).toBe(409);
  });

  it.each([
    ['a bad email', { ...fan, email: 'nope' }],
    ['a short password', { ...fan, email: 'b@example.com', password: 'short' }],
    ['no name', { ...fan, email: 'b@example.com', name: '  ' }],
    ['nothing at all', {}],
  ])('rejects %s', async (_what, body) => {
    const res = await signup(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
  });

  it('rejects broken JSON without a server error', async () => {
    expect((await app.call('POST', '/api/auth/login', { body: '{oops' })).status).toBe(400);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await app.call('POST', '/api/auth/login', { body: { email: fan.email, password: 'wrong password' } });
    const unknown = await app.call('POST', '/api/auth/login', { body: { email: 'who@example.com', password: 'wrong password' } });
    expect(wrong.status).toBe(401);
    expect(unknown).toEqual(wrong);
  });

  it('stops repeated guesses at one account, but not other accounts', async () => {
    const guess = (email: string) => app.call('POST', '/api/auth/login', { body: { email, password: 'wrong password' } });
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await guess('target@example.com')).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
    expect((await guess('someone.else@example.com')).status).toBe(401);
  });
});

describe('roles', () => {
  const simulate = (token?: string) => app.call('POST', '/api/matches/auth/simulate', token ? { token } : {});

  it('ignores a role sent at signup', async () => {
    const { body } = await signup({ ...fan, email: 'sneaky@example.com', role: 'admin' });
    expect(body.user.role).toBe('fan');
    expect((await simulate(body.token)).status).toBe(403);
  });

  it('lets only admins simulate, and applies a new role to an existing login', async () => {
    expect((await simulate()).status).toBe(401);
    const { body } = await signup({ ...fan, email: 'boss@example.com' });
    expect((await simulate(body.token)).status).toBe(403);
    expect(await grantAdmin(app.pool, 'Boss@example.com')).toBe(true);
    const done = await simulate(body.token);
    expect(done.status).toBe(200);
    expect(done.body.ball).toMatchObject({ type: 'ball', matchId: 'auth', seq: 1 });
    expect((await app.call('POST', '/api/matches/none/simulate', { token: body.token })).status).toBe(404);
  });

  it('rejects tokens that are forged, expired, or for a deleted user', async () => {
    const { body } = await signup({ ...fan, email: 'gone@example.com' });
    const sign = (secret: string, expires: string) =>
      new SignJWT().setProtectedHeader({ alg: 'HS256' }).setSubject(body.user.id).setExpirationTime(expires).sign(new TextEncoder().encode(secret));
    const me = async (token: string) => (await app.call('GET', '/api/auth/me', { token })).status;
    expect(await me(await sign(JWT_SECRET, '1h'))).toBe(200);
    expect(await me(await sign('another-secret-that-is-long-enough!!', '1h'))).toBe(401);
    expect(await me(await sign(JWT_SECRET, '-1h'))).toBe(401);
    expect(await me('rubbish')).toBe(401);
    await app.pool.query('DELETE FROM users WHERE id = $1', [body.user.id]);
    expect(await me(body.token)).toBe(401);
  });
});
