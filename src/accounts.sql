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

-- SKILL-3 can replace these empty views with projections of its trade records.
-- Until then there are no completed trades or authorized meetups.
DO $$
BEGIN
 IF to_regclass('trust_trades') IS NULL THEN
  CREATE VIEW trust_trades AS SELECT NULL::text id, NULL::text party_a,
   NULL::text party_b, false completed WHERE false;
 END IF;
 IF to_regclass('trade_meetups') IS NULL THEN
  CREATE VIEW trade_meetups AS SELECT NULL::text trade_id, NULL::text listing_id,
   NULL::text party_a, NULL::text party_b, NULL::text status,
   NULL::float8 lat, NULL::float8 lon WHERE false;
 END IF;
END $$;
