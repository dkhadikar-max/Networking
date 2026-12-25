-- Connected accounts, and the rule that a new member connects one to join.
--
-- connected_accounts: an outside account (LinkedIn or GitHub) or a work email address that a member showed they
-- control. It holds only: the account id, name or username, photo address, and for LinkedIn and work email the
-- email address. GitHub's email is never requested.
--
-- Rules the database itself enforces:
--   * one outside account or work address belongs to at most one BYN account (UNIQUE provider + provider_user_id);
--   * a BYN account has at most one connection per provider (the primary key).
--
-- work_email_codes: the code last sent to a work address, as a keyed hash, with the counters that limit how often
-- codes are sent. One row per member, removed a day after the last code.
--
-- users.joined_with_proof: this member joined under the rule, so they must keep at least one connection.
-- Everyone already here stays false and keeps their access whatever they connect or disconnect.
--
-- DEPLOY ORDER: 030 -> application code -> the switches (LINKEDIN_ENABLED, GITHUB_ENABLED, WORK_EMAIL_ENABLED,
-- and last JOIN_PROOF_REQUIRED). The application works without this migration while all of them are off.
-- Idempotent and purely additive: no existing value is changed.
--
-- Why a separate table and not columns on users: users rows are read with select('*') across the server, so
-- an outside id or email there could leak through any response that returns the row.
--
-- BYN deletes accounts by ANONYMIZING the users row, so ON DELETE CASCADE only covers a true hard delete;
-- anonymization is cleaned up in code (server.js deleteConnectedAccounts, retried hourly).
-- Row level security is on with no policies: only the server's service role can read or write.

BEGIN;

CREATE TABLE IF NOT EXISTS connected_accounts (
  user_id           text        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider          text        NOT NULL CHECK (provider IN ('linkedin', 'github', 'work_email')),
  provider_user_id  text        NOT NULL,
  name              text,
  email             text,
  picture_url       text,
  -- work_email only: the member lets others see the part after the @.
  show_domain       boolean     NOT NULL DEFAULT false,
  connected_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider),
  UNIQUE (provider, provider_user_id)
);
ALTER TABLE connected_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS work_email_codes (
  user_id            text        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email              text        NOT NULL,
  code_hash          text,
  expires_at         timestamptz NOT NULL,
  attempts           int         NOT NULL DEFAULT 0,
  last_sent_at       timestamptz NOT NULL,
  hour_count         int         NOT NULL DEFAULT 1,
  hour_window_start  timestamptz NOT NULL,
  day_count          int         NOT NULL DEFAULT 1,
  day_window_start   timestamptz NOT NULL
);
ALTER TABLE work_email_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_with_proof boolean NOT NULL DEFAULT false;

COMMIT;
