-- One fan's guess at the runs in one over. Keyed by run, so over 3 of this
-- play-through and over 3 of the next are different overs.
CREATE TABLE predictions (
  run_id     bigint   NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no    smallint NOT NULL CHECK (over_no >= 1),
  user_id    uuid     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  bucket     text     NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null until the over ends.
  points     smallint,
  -- What the over went for. Stays null if the innings ended before it was bowled.
  over_runs  smallint,
  -- One prediction per fan per over, whatever the timing.
  PRIMARY KEY (run_id, innings, over_no, user_id)
);
CREATE INDEX predictions_unscored ON predictions (run_id) WHERE points IS NULL;
CREATE INDEX predictions_user ON predictions (user_id, run_id);

CREATE TABLE chat_messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_recent ON chat_messages (match_id, id DESC);
