CREATE TABLE IF NOT EXISTS skill_vouches (
  trade_id text NOT NULL,
  giver text NOT NULL,
  recipient text NOT NULL CHECK (recipient <> giver),
  weight integer NOT NULL DEFAULT 1 CHECK (weight > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trade_id, giver)
);
CREATE INDEX IF NOT EXISTS skill_vouches_incoming ON skill_vouches(recipient);
CREATE TABLE IF NOT EXISTS skill_scores (
  member text PRIMARY KEY,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  computed_at timestamptz NOT NULL DEFAULT now()
);
