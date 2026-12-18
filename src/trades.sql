CREATE TABLE IF NOT EXISTS skill_trades (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sender uuid NOT NULL REFERENCES skill_users,
 recipient uuid NOT NULL REFERENCES skill_users CHECK(recipient<>sender),
 offer_id uuid NOT NULL,
 want_id uuid NOT NULL CHECK(want_id<>offer_id),
 offer_title text NOT NULL, want_title text NOT NULL,
 note text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'pending'
   CHECK(status IN ('pending','accepted','withdrawn','declined','cancelled','completed')),
 lat float8, lon float8,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS active_pair ON skill_trades(offer_id,want_id)
 WHERE status IN ('pending','accepted');
CREATE INDEX IF NOT EXISTS trade_inbox ON skill_trades(recipient,updated_at);
CREATE INDEX IF NOT EXISTS trade_outbox ON skill_trades(sender,updated_at);

CREATE TABLE IF NOT EXISTS skill_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 trade_id uuid NOT NULL REFERENCES skill_trades,
 sender uuid NOT NULL REFERENCES skill_users,
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS message_history ON skill_messages(trade_id,id);
CREATE TABLE IF NOT EXISTS skill_notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 member uuid NOT NULL REFERENCES skill_users,
 trade_id uuid NOT NULL REFERENCES skill_trades,
 kind text NOT NULL,
 message_id bigint REFERENCES skill_messages,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 read_at timestamptz
);
CREATE INDEX IF NOT EXISTS notification_feed ON skill_notifications(member,id);
CREATE OR REPLACE VIEW trust_trades AS
 SELECT id::text, sender::text party_a, recipient::text party_b, status='completed' completed FROM skill_trades;
CREATE OR REPLACE VIEW trade_meetups AS
 SELECT id::text trade_id,want_id::text listing_id,sender::text party_a,recipient::text party_b,status,lat,lon
 FROM skill_trades WHERE status='accepted';
