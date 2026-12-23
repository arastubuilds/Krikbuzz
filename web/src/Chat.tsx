import { CHAT_MAX_LENGTH, type ChatMessage, type PublicUser } from '@krikbuzz/server/protocol';
import { useState, type FormEvent } from 'react';
import { api, ApiError, explain } from './api.js';

interface Props {
  matchId: string;
  messages: ChatMessage[];
  user: PublicUser | null;
  onLogIn: () => void;
  onSent: (message: ChatMessage) => void;
}

/** Newest first, like the ball feed, so new messages appear next to the box you type in. */
export function Chat({ matchId, messages, user, onLogIn, onSent }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      onSent((await api<{ message: ChatMessage }>('POST', `/api/matches/${encodeURIComponent(matchId)}/chat`, { text })).message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLogIn();
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {user ? (
        <form className="composer" onSubmit={submit}>
          <label htmlFor="chat-text" className="hidden">
            Message
          </label>
          <input
            id="chat-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={CHAT_MAX_LENGTH}
            placeholder="Say something about the match"
            autoComplete="off"
            enterKeyHint="send"
            aria-describedby="chat-error"
          />
          <button type="submit" className="primary" disabled={busy || !text.trim()}>
            Send
          </button>
        </form>
      ) : (
        <button type="button" className="primary" onClick={onLogIn}>
          Log in to chat
        </button>
      )}
      <p id="chat-error" className="form-error" role="alert">
        {error}
      </p>
      {messages.length ? (
        <ol className="messages" role="log" aria-label="Messages, newest first">
          {[...messages].reverse().map((m) => (
            <li key={m.id} className={m.user.id === user?.id ? 'mine' : undefined}>
              <p className="from">
                <b>{m.user.name}</b> <time dateTime={m.at}>{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
              </p>
              <p>{m.text}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">No messages yet. Start the conversation.</p>
      )}
    </>
  );
}
