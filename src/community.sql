ALTER TABLE skill_users ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false;
ALTER TABLE skill_trades ADD COLUMN IF NOT EXISTS credit boolean NOT NULL DEFAULT false;
ALTER TABLE skill_trades ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE skill_trades ADD COLUMN IF NOT EXISTS proposed_by uuid;
ALTER TABLE skill_trades ADD COLUMN IF NOT EXISTS confirmed boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS active_booking ON skill_trades(sender,offer_id) WHERE credit AND status IN ('pending','accepted');
-- Trade rows are the ledger. A pending or active booking reserves one credit.
CREATE OR REPLACE VIEW skill_wallet AS
SELECT u.id,1 + (SELECT count(*)::int FROM skill_trades WHERE credit AND recipient=u.id AND status='completed')
- (SELECT count(*)::int FROM skill_trades WHERE credit AND sender=u.id AND status IN ('pending','accepted','completed')) AS balance
FROM skill_users u;
CREATE TABLE IF NOT EXISTS skill_reviews(
 trade uuid REFERENCES skill_trades, author uuid REFERENCES skill_users, partner uuid NOT NULL REFERENCES skill_users,
 stars int NOT NULL CHECK(stars BETWEEN 1 AND 5), feedback text NOT NULL CHECK(length(trim(feedback)) BETWEEN 1 AND 600),
 created_at timestamptz DEFAULT now(), PRIMARY KEY(trade,author), CHECK(author<>partner));
CREATE TABLE IF NOT EXISTS skill_profiles(
 member uuid PRIMARY KEY REFERENCES skill_users, photo text NOT NULL, portfolio text NOT NULL,
 experience text NOT NULL, credentials text NOT NULL, interests text NOT NULL);
CREATE TABLE IF NOT EXISTS skill_reports(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reporter uuid NOT NULL REFERENCES skill_users, subject uuid NOT NULL REFERENCES skill_users,
 reason text NOT NULL, resolved boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now(), CHECK(reporter<>subject));
