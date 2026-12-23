import { describe, expect, it } from 'vitest';
import { inOrder, localFilter } from '../src/chat/moderation.js';
import { RateLimit } from '../src/chat/rate-limit.js';

describe('the local filter', () => {
  it.each([
    'What a shot! 4 runs!!', 'Kohli killed it today', 'That was a stupid run out', 'Pakistan need 40', 'Scunthorpe', 'classic assessment by Alastair Cook',
    'a chink in his armour', 'you beauty', 'are you watching this?', 'short leg is in', 'we will kill this chase', 'Shitanshu bowls next', 'क्या शॉट है!', 'chutney', '0-5 for me', 'I a m here',
  ])('allows "%s"', (text) => {
    expect(localFilter(text)).toBe(true);
  });

  it.each([
    'fuck off', 'FUCKING hell', 'f.u.c.k you', 'f u c k', 'f*ck this', 'sh1t', 'b!tch', 'biiiitch', 'fuuuuuck', 'fück', 'you are an idiot', "you're such a loser",
    'I will kill you', "I'm going to kill you", 'kys', 'madarchod', 'behenchod', 'chutiya', 'bhosdike', 'मादरचोद', 'चूतिया है तू', 'भोसड़ी के', 'भोसडीके', 'हरामज़ादा', 'fu\u200bck',
  ])('blocks "%s"', (text) => {
    expect(localFilter(text)).toBe(false);
  });
});

it('asks later moderators only when earlier ones allow the message', async () => {
  const asked: string[] = [];
  const moderate = inOrder(localFilter, async (text) => (asked.push(text), text !== 'subtle abuse'));
  expect(await moderate('fuck off')).toBe(false);
  expect(await moderate('subtle abuse')).toBe(false);
  expect(await moderate('nice ball')).toBe(true);
  expect(asked).toEqual(['subtle abuse', 'nice ball']);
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
