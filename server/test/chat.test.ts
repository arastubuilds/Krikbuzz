import { describe, expect, it, vi } from 'vitest';
import { BlockedByGemini, type AskGemini } from '../src/ai/gemini.js';
import { createModerator, localFilter } from '../src/chat/moderation.js';
import { RateLimit } from '../src/chat/rate-limit.js';

describe('the word list', () => {
  it.each([
    'What a shot! 4 runs!!', 'we will kill you in the next over', 'That was a stupid run out', 'Pakistan need 40', 'Scunthorpe',
    'classic assessment by Alastair Cook', 'Shitanshu bowls next', 'क्या शॉट है!', 'chutney', '0-5 for me',
  ])('allows "%s"', (text) => {
    expect(localFilter(text)).toBe(true);
  });

  it.each(['fuck off', 'FUCKING hell', 'sh1t', 'b!tch', 'fück', 'fu\u200bck', 'madarchod', 'behenchod', 'chutiya', 'bhosdike', 'मादरचोद', 'चूतिया है तू', 'भोसड़ी के', 'भोसडीके'])(
    'blocks "%s"',
    (text) => {
      expect(localFilter(text)).toBe(false);
    },
  );
});

describe('moderation', () => {
  it('asks Gemini only about messages the word list allows', async () => {
    const asked: string[] = [];
    const gemini: AskGemini = async ({ input, schema }) => {
      asked.push((JSON.parse(input) as { message: string }).message);
      return schema.parse({ abusive: input.includes('subtle') });
    };
    const moderate = createModerator(gemini);
    expect(await moderate('fuck off')).toBe(false);
    expect(await moderate('subtle abuse')).toBe(false);
    expect(await moderate('nice ball')).toBe(true);
    expect(asked).toEqual(['subtle abuse', 'nice ball']);
  });

  it('falls back to the word list when Gemini does not answer, but not when it refuses the text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = createModerator(() => Promise.reject(new Error('quota')));
    expect(await down('nice ball')).toBe(true);
    expect(await down('fuck off')).toBe(false);
    expect(await createModerator(() => Promise.reject(new BlockedByGemini('safety')))('vile')).toBe(false);
    expect(await createModerator(null)('nice ball')).toBe(true);
    errors.mockRestore();
  });
});

describe('the rate limit', () => {
  it('allows 5 in any 10 seconds, not 5 per slot', () => {
    const limit = new RateLimit(5, 10_000);
    expect([0, 9_000, 9_100, 9_200, 9_300].map((at) => limit.take('a', at))).toEqual([0, 0, 0, 0, 0]);
    expect(limit.take('a', 9_400)).toBe(600);
    expect(limit.take('b', 9_400)).toBe(0);
    expect(limit.take('a', 10_000)).toBe(0); // The first has aged out, and only the first.
    expect(limit.take('a', 10_001)).toBe(8_999);
  });
});
