import type { PublicUser } from '@krikbuzz/server/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, logIn, signUp } from './api.js';

export function AuthDialog({ onClose, onDone }: { onClose: () => void; onDone: (user: PublicUser) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (field: string) => String(form.get(field) ?? '');
    const login = { email: text('email'), password: text('password') };
    setBusy(true);
    setError(null);
    try {
      onDone(await (isNew ? signUp({ ...login, name: text('name') }) : logIn(login)));
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof ApiError ? sentence(err.message) : 'Can’t reach the server. Check your connection and try again.');
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{isNew ? 'Create your account' : 'Log in'}</h2>
        {isNew && (
          <label>
            Name
            <input name="name" autoComplete="name" required maxLength={50} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isNew ? 'new-password' : 'current-password'}
            required
            minLength={isNew ? 8 : undefined}
            maxLength={128}
            aria-describedby={isNew ? 'password-hint' : undefined}
          />
          {isNew && <small id="password-hint">At least 8 characters</small>}
        </label>
        <p className="form-error" role="alert">
          {error}
        </p>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'One moment…' : isNew ? 'Create account' : 'Log in'}
        </button>
        <div className="form-foot">
          <button
            type="button"
            className="link"
            onClick={() => {
              setIsNew(!isNew);
              setError(null);
            }}
          >
            {isNew ? 'I already have an account' : 'Create an account'}
          </button>
          <button type="button" className="link" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

function sentence(message: string): string {
  return `${message.charAt(0).toUpperCase()}${message.slice(1)}.`;
}
