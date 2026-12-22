-- Pre-generated matches the simulator plays from. These hold results that have
-- not happened yet, so never expose them through the API.
CREATE TABLE scripts (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  generator_version integer NOT NULL,
  seed              integer NOT NULL,
  batting_first     jsonb   NOT NULL,
  batting_second    jsonb   NOT NULL,
  overs_per_innings integer NOT NULL,
  ball_count        integer NOT NULL,
  UNIQUE (generator_version, seed)
);

CREATE TABLE script_balls (
  script_id  integer NOT NULL REFERENCES scripts (id) ON DELETE CASCADE,
  idx        integer NOT NULL,
  event      jsonb   NOT NULL,
  -- Written once by the AI, then reused every time this match is played.
  commentary text,
  PRIMARY KEY (script_id, idx)
);

CREATE TABLE matches (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  -- Never reset, so seq keeps rising across loops and restarts.
  last_seq     bigint NOT NULL DEFAULT 0,
  last_ball_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- One play-through of a script. Predictions belong to a run, so the same over in
-- the next loop is a different over.
CREATE TABLE runs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text    NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  script_id  integer NOT NULL REFERENCES scripts (id),
  next_idx   integer NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz
);
CREATE UNIQUE INDEX runs_one_live_per_match ON runs (match_id) WHERE ended_at IS NULL;
CREATE INDEX runs_match_script ON runs (match_id, script_id);

CREATE TABLE balls (
  match_id   text    NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  seq        bigint  NOT NULL,
  run_id     bigint  NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  idx        integer NOT NULL,
  innings    smallint NOT NULL,
  over_no    smallint NOT NULL,
  event      jsonb   NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (match_id, seq),
  UNIQUE (run_id, idx)
);
CREATE INDEX balls_run_over ON balls (run_id, innings, over_no);
