ALTER TABLE skill_users ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE skill_users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS skill_email_links(
 member uuid REFERENCES skill_users, purpose text CHECK(purpose IN ('verify','reset')),
 digest text NOT NULL UNIQUE, issued timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(member,purpose));
CREATE TABLE IF NOT EXISTS skill_identities(
 provider text, subject text, member uuid NOT NULL REFERENCES skill_users,
 PRIMARY KEY(provider,subject),UNIQUE(member,provider));
CREATE TABLE IF NOT EXISTS skill_saved(
 member uuid REFERENCES skill_users, listing uuid REFERENCES skill_listings ON DELETE CASCADE,
 created_at timestamptz DEFAULT now(),PRIMARY KEY(member,listing));
ALTER TABLE skill_messages ADD COLUMN IF NOT EXISTS attachment jsonb;
CREATE TABLE IF NOT EXISTS skill_attachments(
 message bigint PRIMARY KEY REFERENCES skill_messages ON DELETE CASCADE,
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880));
