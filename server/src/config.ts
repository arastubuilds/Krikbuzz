import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters, see .env.example'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  BALL_INTERVAL_MS: z.coerce.number().int().min(100).max(2800).default(2500),
  /** Without a key the match, chat and common questions still work, but nothing is written or checked by AI. */
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Bad configuration (see .env.example):\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
