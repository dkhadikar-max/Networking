-- Contact sharing: a user's phone / contact email, their sharing preference, and the per-request ledger.
-- Spec: the BYN "Contact Sharing" feature draft (decisions locked 2026-10-14):
--   * default mode 'ask' (Ask to Share); 'auto' (Auto-share) is an explicit opt-in with independent
--     phone / email permissions, both off by default;
--   * only a MATCH can request: someone holding a connection with the user that has not expired
--     (the same rule as sending a message);
--   * phone is user-entered and unverified for now - phone_verified_at is reserved for the planned
--     WhatsApp verification and nothing writes it yet;
--   * email is a separate contact email the user saves themselves (the settings UI pre-fills the login
--     email, but nothing is stored or shared until the user saves it). The login email is never shared.
--
-- DEPLOY ORDER: 028 -> application code. Idempotent (safe to re-run) and purely additive: two new tables,
-- no existing column or row is touched.
--
-- Why separate tables and not columns on users: users rows are read with select('*') across the server
-- (auth, admin, export, every profile path). Keeping phone / contact email out of that row means no
-- existing response can leak them, whatever it does with the row; they are only ever read by the
-- contact-sharing routes, which authorize every disclosure.
--
-- PREREQUISITES: users.id and connections.id are both text (the FKs below need matching types).
--
-- TRANSACTION: the whole file is one transaction (BEGIN ... COMMIT), so it applies all-or-nothing however it is
-- run - e.g. a users.id / connections.id type mismatch failing an FK cannot leave the other table behind.
-- Creating the FKs briefly takes a SHARE ROW EXCLUSIVE lock on users and connections (blocks their writes,
-- not reads); the new tables are empty, so validation is instant and the lock is held only for the commit. Every
-- statement here is transactional DDL. Run the file as a whole (do not split it) and on its own, NOT inside
-- another transaction: there PostgreSQL would only warn about the inner BEGIN, but this COMMIT would end the
-- outer transaction early. (No runner in this repo wraps migrations; they are applied by hand.)

BEGIN;

CREATE TABLE IF NOT EXISTS contact_sharing_settings (
  user_id            text        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode               text        NOT NULL DEFAULT 'ask' CHECK (mode IN ('ask', 'auto')),
  auto_share_phone   boolean     NOT NULL DEFAULT false,
  auto_share_email   boolean     NOT NULL DEFAULT false,
  phone              text,
  phone_verified_at  timestamptz,
  contact_email      text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE contact_sharing_settings ENABLE ROW LEVEL SECURITY;

-- One row per request. Values are NEVER copied in here: a granted field is read live from the sharer's
-- settings at view time, so removing your phone / email (or deleting your account) withdraws it from
-- every card that showed it.
--   status  pending      some requested field awaits the recipient's decision
--           approved     the recipient decided; granted_* says what they shared
--           declined     the recipient declined the fields that were awaiting a decision
--                        (fields already auto-shared on the same request stay granted)
--           auto_shared  every requested field was shared automatically; no decision was needed
--
-- Referential integrity is enforced by the database, not only by the application: a request cannot outlive
-- its conversation or either account, whatever code path (this server, the Orchestrator, manual SQL)
-- removes them. ON DELETE CASCADE matches every other users(id) FK in this schema. BYN deletes accounts by
-- ANONYMIZING the users row (no DELETE), so the cascade only fires on a true hard delete; anonymization is
-- still cleaned up in code (server.js deleteContactSharingData), as is POST /api/block (it deletes the
-- requests, then the connection - the cascade makes that order a belt-and-braces, not a requirement).
-- Each FK column is the leading column of an index below, so deletes on users/connections stay cheap.
CREATE TABLE IF NOT EXISTS contact_requests (
  id             text        PRIMARY KEY,
  connection_id  text        NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  requester_id   text        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id   text        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  want_phone     boolean     NOT NULL DEFAULT false,
  want_email     boolean     NOT NULL DEFAULT false,
  granted_phone  boolean     NOT NULL DEFAULT false,
  granted_email  boolean     NOT NULL DEFAULT false,
  status         text        NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'approved', 'declined', 'auto_shared')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  responded_at   timestamptz,
  CHECK (want_phone OR want_email),
  CHECK (requester_id <> recipient_id),
  CHECK (granted_phone <= want_phone AND granted_email <= want_email)
);
CREATE INDEX IF NOT EXISTS contact_requests_connection_idx ON contact_requests(connection_id, created_at);
CREATE INDEX IF NOT EXISTS contact_requests_requester_idx ON contact_requests(requester_id);
CREATE INDEX IF NOT EXISTS contact_requests_recipient_idx ON contact_requests(recipient_id);
-- At most one open request per requester per conversation: two concurrent sends cannot both create one
-- (the loser gets 23505 and the server answers with the request that won).
CREATE UNIQUE INDEX IF NOT EXISTS contact_requests_one_pending_idx
  ON contact_requests(connection_id, requester_id) WHERE status = 'pending';
ALTER TABLE contact_requests ENABLE ROW LEVEL SECURITY;

COMMIT;
