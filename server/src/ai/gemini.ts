import { z } from 'zod';

export interface Question<T> {
  /** The rules. Kept apart from `input`, which can hold text a fan wrote. */
  rules: string;
  input: string;
  /** Shape of the answer. Keep it plain: objects, arrays, strings, numbers, booleans and enums. */
  schema: z.ZodType<T>;
  timeoutMs: number;
  /** Gives up early, for example when the server stops. */
  signal?: AbortSignal;
}

/** Asks Gemini one question. Rejects when it is slow, down, out of quota or answers in the wrong shape. */
export type AskGemini = <T>(question: Question<T>) => Promise<T>;

/** Gemini's own safety filter refused the text. */
export class BlockedByGemini extends Error {}

const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const BLOCKED = ['safety', 'jailbreak', 'prohibited_content', 'blocklist'];

interface Reply {
  status?: string;
  steps?: { type: string; content?: { type: string; text?: string }[] }[];
  error?: { code?: unknown; message?: string };
}

export function createGemini(apiKey: string, model: string): AskGemini {
  return async ({ rules, input, schema, timeoutMs, signal }) => {
    const { $schema: _, ...shape } = z.toJSONSchema(schema);
    const res = await fetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model,
        system_instruction: rules,
        input,
        response_format: { type: 'text', mime_type: 'application/json', schema: shape },
        store: false,
      }),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    });
    // Some errors, such as a bad key, come wrapped in a list.
    const body = (await res.json().catch(() => ({}))) as Reply | [Reply];
    const reply = Array.isArray(body) ? body[0] : body;
    if (!res.ok) {
      const { code, message } = reply.error ?? {};
      if (BLOCKED.includes(String(code))) throw new BlockedByGemini(String(code));
      throw new Error(`Gemini answered ${res.status}: ${message?.slice(0, 200) ?? 'no reason given'}`);
    }
    const text = (reply.steps ?? [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .map((c) => c.text ?? '')
      .join('');
    if (reply.status !== 'completed' || !text) throw new Error(`Gemini gave no answer (${reply.status})`);
    return schema.parse(JSON.parse(text));
  };
}
