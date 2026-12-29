-- Birthday and gender, asked for once during onboarding.
--
-- Private: neither is in server.js's PUBLIC_USER_FIELDS allow-list, so no other member receives them. The
-- birthday is there to keep BYN to people aged 18 and over (server.js PUT /api/me checks it). Erased with the
-- account (clearWhyNowData) and included in the member's own data export.
--
-- DEPLOY ORDER: apply BEFORE the application code. The onboarding screen saves both, and saving fails without
-- these columns. Purely additive, no existing row is modified, safe to re-run.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date date;
ALTER TABLE users ADD COLUMN IF NOT EXISTS gender text CHECK (gender IN ('woman', 'man', 'nonbinary', 'undisclosed'));

COMMIT;

-- Make PostgREST notice the new columns immediately.
NOTIFY pgrst, 'reload schema';
