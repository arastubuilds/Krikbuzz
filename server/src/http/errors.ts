import type { ErrorRequestHandler } from 'express';
import type { z } from 'zod';

/** An error whose message is safe to show to the caller. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw new HttpError(400, [issue.path.join('.'), issue.message].filter(Boolean).join(': '));
}

/** Reads `since`. Undefined means it was not given. */
export function parseSince(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const since = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(since)) throw new HttpError(400, 'since must be a whole number, 0 or more');
  return since;
}

/** Every error leaves as { "error": "..." }. */
export const sendError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) {
    console.error('response cut short:', err);
    res.destroy(); // The caller sees a broken response, never a short list that looks complete.
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: 'the request could not be read' }); // Bad JSON, or too large.
  } else {
    console.error(err);
    res.status(500).json({ error: 'something went wrong' });
  }
};
