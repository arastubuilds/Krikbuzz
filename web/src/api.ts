import type { PublicUser } from '@krikbuzz/server/protocol';

const TOKEN_KEY = 'krikbuzz.token';
const TIMEOUT_MS = 10_000;

/** An answer from the server that says no, with a message fit to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** What to tell the fan when a request fails. */
export function explain(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Can’t reach the server. Check your connection and try again.';
  return `${err.message.charAt(0).toUpperCase()}${err.message.slice(1)}.`;
}

export async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = savedToken();
  const res = await fetch(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? null : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new ApiError(res.status, data?.error ?? 'the server did not answer properly');
  return data;
}

interface Session {
  token: string;
  user: PublicUser;
}

export async function signUp(details: { name: string; email: string; password: string }): Promise<PublicUser> {
  return keep(await api<Session>('POST', '/api/auth/signup', details));
}

export async function logIn(details: { email: string; password: string }): Promise<PublicUser> {
  return keep(await api<Session>('POST', '/api/auth/login', details));
}

/** The user from last time, or null. Forgets a login the server no longer accepts. */
export async function restoreUser(): Promise<PublicUser | null> {
  if (!savedToken()) return null;
  try {
    return (await api<{ user: PublicUser }>('GET', '/api/auth/me')).user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) logOut();
    return null;
  }
}

export function logOut(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage is blocked, so nothing was saved.
  }
}

function keep({ token, user }: Session): PublicUser {
  localStorage.setItem(TOKEN_KEY, token);
  return user;
}

function savedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
