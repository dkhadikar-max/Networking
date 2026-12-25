-- Why Now, Phase 1: a short insight on each match, for seven days (server.js "WHY NOW", why-now.js).
--
-- users: optional, member-written fields. They are NOT in server.js's PUBLIC_USER_FIELDS allow-list, so
-- they reach another member only through GET /api/connections/:connId/insight.
--   right_now        "Right now I'm...", up to 140 characters
--   can_help         {"modes":["decide","introduce","advise"], "topic":"..."}
--   company_name, company_website, careers_url
--   company_update   {"text":"...", "source_url":"https://...", "date":"YYYY-MM-DD"}
--
-- insight_reports: a member said a line isn't right. Deleted after 30 days by why_now_daily(), and with
-- either member's account (server.js clears it on every deletion path; accounts are soft-deleted, so the
-- cascade alone would not).
--
-- insight_daily_totals: one number per day per metric. No user id, no connection id, no message content.
--
-- The insight itself is never stored: it is worked out when somebody opens the match. The shared
-- company_insights table in the brief belongs to Phase 2 and is deliberately not created here.
--
-- DEPLOY ORDER: apply before setting WHY_NOW_ENABLED=true. The server runs without this migration while
-- the flag is off. Purely additive, no existing row is modified, safe to re-run.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS right_now       text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_help        jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name    text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_website text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS careers_url     text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_update  jsonb;

CREATE TABLE IF NOT EXISTS insight_reports (
  id             bigserial PRIMARY KEY,
  reporter_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  about_id       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_domain text,                         -- null when the line is not about a company with a website
  line_kind      text NOT NULL CHECK (line_kind IN ('company', 'reason', 'other')),
  reason         text NOT NULL CHECK (reason IN ('wrong', 'outdated', 'other')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reporter_id, about_id, line_kind)    -- a repeated tap is one report
);
CREATE INDEX IF NOT EXISTS insight_reports_about_idx   ON insight_reports (about_id);
CREATE INDEX IF NOT EXISTS insight_reports_created_idx ON insight_reports (created_at);
ALTER TABLE insight_reports ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS insight_daily_totals (
  day    date   NOT NULL,
  metric text   NOT NULL,
  total  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);
ALTER TABLE insight_daily_totals ENABLE ROW LEVEL SECURITY;

-- Adds one to today's total. Atomic, so simultaneous taps are all counted.
CREATE OR REPLACE FUNCTION why_now_count(p_metric text) RETURNS boolean
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_metric IS NULL OR p_metric NOT IN ('insight_shown', 'start_with_this', 'line_reported',
      'outcome_met', 'outcome_working', 'outcome_not_yet', 'outcome_not_fit') THEN
    RAISE EXCEPTION 'why_now_count: unknown metric' USING ERRCODE = '22023';
  END IF;
  INSERT INTO insight_daily_totals (day, metric, total)
  VALUES ((now() AT TIME ZONE 'UTC')::date, p_metric, 1)
  ON CONFLICT (day, metric) DO UPDATE SET total = insight_daily_totals.total + 1;
  RETURN true;
END;
$$;

-- The one daily job: drop reports over 30 days old, and total up matches whose first seven days are over.
-- Totals are stored under the day the matches were made and written as absolute numbers, so running it
-- twice (it also runs at every server start) changes nothing. It looks back a few days to cover downtime.
CREATE OR REPLACE FUNCTION why_now_daily() RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_today   date := (now() AT TIME ZONE 'UTC')::date;
  v_deleted int;
BEGIN
  DELETE FROM insight_reports WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  WITH made AS (
    SELECT c.id, c.user1, c.user2, c.created_at, (c.created_at AT TIME ZONE 'UTC')::date AS day
    FROM connections c
    WHERE c.created_at >= ((v_today - 10)::timestamp AT TIME ZONE 'UTC')
      AND c.created_at <  ((v_today - 7)::timestamp AT TIME ZONE 'UTC')
  ), judged AS (
    SELECT m.day,
      (SELECT count(*) FROM messages x WHERE x.connection_id = m.id AND x.sender_id = m.user1
         AND x.created_at < m.created_at + interval '7 days') >= 2
      AND
      (SELECT count(*) FROM messages x WHERE x.connection_id = m.id AND x.sender_id = m.user2
         AND x.created_at < m.created_at + interval '7 days') >= 2 AS two_way
    FROM made m
  ), totals AS (
    SELECT day, count(*) AS made, count(*) FILTER (WHERE two_way) AS two_way FROM judged GROUP BY day
  )
  INSERT INTO insight_daily_totals (day, metric, total)
  SELECT day, 'matches_made', made FROM totals
  UNION ALL
  SELECT day, 'matches_two_way', two_way FROM totals
  ON CONFLICT (day, metric) DO UPDATE SET total = EXCLUDED.total;

  RETURN jsonb_build_object('reports_deleted', v_deleted);
END;
$$;

-- Only the backend's service role may call these through the REST API. Guarded so this is a no-op on a
-- bare Postgres without Supabase's roles (this repo's own test harnesses).
REVOKE ALL ON FUNCTION why_now_count(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION why_now_daily()     FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION why_now_count(text) FROM anon;
    REVOKE ALL ON FUNCTION why_now_daily()     FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION why_now_count(text) FROM authenticated;
    REVOKE ALL ON FUNCTION why_now_daily()     FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION why_now_count(text) TO service_role;
    GRANT EXECUTE ON FUNCTION why_now_daily()     TO service_role;
  END IF;
END
$$;

COMMIT;

-- Make PostgREST notice the new columns, tables and functions immediately.
NOTIFY pgrst, 'reload schema';
