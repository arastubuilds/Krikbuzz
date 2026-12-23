import type { ChatMessage } from '@krikbuzz/server/protocol';
import { expect, it } from 'vitest';
import { withChat } from '../src/extras.js';

const message = (id: number): ChatMessage => ({ type: 'chat', matchId: 'demo', id, user: { id: 'u', name: 'Asha' }, text: `m${id}`, at: '' });
const ids = (chat: ChatMessage[]) => chat.map((m) => m.id);

it('merges history with live messages, in order and without repeats', () => {
  const live = withChat(null, [message(5)]);
  expect(ids(withChat(live, [3, 4, 5].map(message)))).toEqual([3, 4, 5]);
  expect(ids(withChat(withChat(live, [message(7)]), [message(6), message(7)]))).toEqual([5, 6, 7]);
});

it('keeps the latest 200', () => {
  const chat = withChat(null, Array.from({ length: 250 }, (_, i) => message(i + 1)));
  expect(chat).toHaveLength(200);
  expect(chat.at(-1)!.id).toBe(250);
});
