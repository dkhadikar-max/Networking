-- Weekly company news reminder (server.js "COMPANY NEWS REMINDER", why-now.js newsReminderDue).
--
-- users.news_reminders     on for everyone unless the member turns it off (Edit profile > Why now).
-- users.news_reminded_at   when the last reminder went out, so a restart or a second server never sends two in a week.
--
-- DEPLOY ORDER: apply before or with the application code. Without it the reminder job logs once and sends nothing,
-- and profile saves still work. Purely additive, safe to re-run.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS news_reminders   boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS news_reminded_at timestamptz;

COMMIT;

-- Make PostgREST notice the new columns immediately.
NOTIFY pgrst, 'reload schema';
