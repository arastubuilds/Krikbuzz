import { useState, type FormEvent } from 'react';
import { api, explain } from './api.js';

const SUGGESTIONS = ['Who is the top scorer?', 'Who is the best bowler?', 'What is the run rate?', 'Who got out last?'];

/** Questions about this match, answered from its scorecard. Newest first. */
export function Ask({ matchId }: { matchId: string }) {
  const [text, setText] = useState('');
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask(question: string) {
    if (!question.trim() || asking) return;
    setAsking(question);
    setError(null);
    try {
      const { answer } = await api<{ answer: string }>('POST', `/api/matches/${encodeURIComponent(matchId)}/ask`, { question });
      setAnswers((all) => [{ question, answer }, ...all]);
      setText('');
    } catch (err) {
      setError(explain(err));
    } finally {
      setAsking(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(text);
  }

  return (
    <>
      <form className="composer" onSubmit={submit}>
        <label htmlFor="ask-text" className="hidden">
          Your question
        </label>
        <input
          id="ask-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder="Ask about this match"
          autoComplete="off"
          enterKeyHint="send"
          aria-describedby="ask-error"
        />
        <button type="submit" className="primary" disabled={asking !== null || !text.trim()}>
          Ask
        </button>
      </form>
      <div className="try" role="group" aria-label="Questions to try">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" disabled={asking !== null} onClick={() => void ask(s)}>
            {s}
          </button>
        ))}
      </div>
      <p id="ask-error" className="form-error" role="alert">
        {error}
      </p>
      <ol className="answers" role="log" aria-label="Answers, newest first" aria-busy={asking !== null}>
        {asking && (
          <li>
            <p className="asked">{asking}</p>
            <p>Checking the scorecard…</p>
          </li>
        )}
        {answers.map((a, i) => (
          <li key={answers.length - i}>
            <p className="asked">{a.question}</p>
            <p>{a.answer}</p>
          </li>
        ))}
      </ol>
      {!answers.length && !asking && <p className="empty">Answers come only from this match’s scorecard.</p>}
    </>
  );
}
