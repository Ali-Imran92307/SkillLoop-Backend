CREATE TABLE IF NOT EXISTS skill_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email=lower(trim(email))) UNIQUE,
  password_hash text NOT NULL,
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 80),
  bio text NOT NULL DEFAULT '' CHECK (length(bio)<=160),
  created_at timestamptz NOT NULL DEFAULT now(),
  deactivated_at timestamptz
);

CREATE OR REPLACE VIEW trust_accounts AS
 SELECT id::text AS id FROM skill_users WHERE deactivated_at IS NULL;
