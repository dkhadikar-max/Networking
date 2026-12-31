-- The address of a picture sent in a chat (POST /api/messages/:connId/picture). Null for ordinary messages.
--
-- DEPLOY ORDER: apply BEFORE the application code. Without it, sending a picture answers "try again";
-- ordinary messages keep working. Purely additive, safe to re-run.

BEGIN;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS image text;

COMMIT;

-- Make PostgREST notice the new column immediately.
NOTIFY pgrst, 'reload schema';
