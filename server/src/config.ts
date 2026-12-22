import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  BALL_INTERVAL_MS: z.coerce.number().int().min(100).max(2800).default(2500),
  SCRIPT_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(12),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Bad configuration (see .env.example):\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
