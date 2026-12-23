import type { LeaderboardRow } from '@krikbuzz/server/protocol';

export function Leaderboard({ rows, standing }: { rows: LeaderboardRow[]; standing: LeaderboardRow | null }) {
  if (!rows.length) return <p className="empty">Nobody has predicted yet. Pick a bucket above to be first.</p>;
  const missing = standing && !rows.some((r) => r.userId === standing.userId);
  return (
    <table className="leaders">
      <caption className="hidden">Prediction leaderboard</caption>
      <thead>
        <tr>
          <th scope="col">Fan</th>
          <th scope="col">Right</th>
          <th scope="col">Points</th>
        </tr>
      </thead>
      <tbody>
        {(missing ? [...rows, standing] : rows).map((r) => (
          <tr key={r.userId} className={r.userId === standing?.userId ? 'me' : undefined}>
            <th scope="row">
              <span className="rank">{r.rank}</span> {r.name}
              {r.userId === standing?.userId && ' (you)'}
            </th>
            <td>
              {r.correct} of {r.scored}
            </td>
            <td>
              <b>{r.points}</b>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
