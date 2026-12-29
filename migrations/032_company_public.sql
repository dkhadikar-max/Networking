-- Whether a member's company (users.company_name, migration 029) is shown on their profile and Discover card.
--
-- False for everyone who already typed one: they were told only their matches would see it. It becomes true when
-- the member enters a company where the screen says it is shown, or ticks "Show my company on my profile".
--
-- DEPLOY ORDER: apply BEFORE the application code. Discover reads this column and shows nobody without it.
-- Purely additive, no company is made public by it, safe to re-run.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS company_public boolean NOT NULL DEFAULT false;

COMMIT;

-- Make PostgREST notice the new column immediately.
NOTIFY pgrst, 'reload schema';
