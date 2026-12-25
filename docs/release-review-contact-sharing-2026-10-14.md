# Release review — Contact Sharing (2026-10-14)

Scope: uncommitted working tree on `main` (base `ea42103`). **Nothing committed, pushed, deployed, or applied to Supabase.** The 2026-10-08 release audit and deployment hold stay in force. This feature ships only after them, and only with the owner's approval (`CLAUDE.md`: security review before deployment, QA approval before release).

## 1. Verdict

**Code complete, tested, and reviewed. NOT releasable until the approvals in §6 are given.** No known open code defect.

## 2. Passed checks

| Check | Result |
|---|---|
| `test-contact-sharing.mjs` (new) | **63/63** on the final code (§7) |
| Full regression, final code (all `test-*.mjs` except the two prod-writing files) | **43/43 files pass, 1,283 checks, 0 failed, 0 skipped**; started after the last code change |
| Frontend `tsc --noEmit` | clean |
| ESLint on changed files (ChatWindow, ContactSharing, ContactSharingSettings, privacy page, BynIcons, types) | clean (the two `ProfileView.tsx` warnings already existed) |
| `node --check server.js` | ok; server.js diff is +348 / −0 lines |
| Browser flow against an isolated local backend (seeded test users, no `.env`; production never contacted) | header icons; sheet preselects the tapped field; pending card shows no values; recipient Share/Decline per field; email-only approval → requester gets email, no phone; settings save persisted (`auto`, email auto-share) |

### Security review of the diff (item-by-item)

| Area | Verified in code | Covered by test |
|---|---|---|
| Authorization | Every route is behind `auth` (banned → 403, deleted → 401). The conversation gate requires membership (403 otherwise). Only the recipient can answer; anyone else gets 404, so the request's existence isn't revealed. Values are returned only to the requester, only for granted fields. | outsider list/request → 403; requester/outsider answering → 404; no-leak checks on profile, connection detail, connection list, pushes and export |
| Connection expiry | `!active && expires_at < now` → 400, on reads and writes; the same rule as `POST /api/messages`. The 24h pending window counts as live. | expired → 400 (list and request); pending-window connection may request |
| Blocking | `isBlockedEitherWay` in the gate (404). `POST /api/block` deletes the conversation's `contact_requests` with a checked write, before deleting the connection. | block → rows gone, reads denied |
| Banned / deleted counterpart | `isLiveTarget` in the gate → 404, which hides values shared by a now-banned or deleted user | banned recipient → 404 |
| Rate limits | `msgLimiter` (30/min per IP) on create and respond. One pending request per requester per conversation, enforced by a partial unique index (race-safe). 7-day cooldown on a declined field, including one left out of an approval. | 5 concurrent creates → 1; re-request after decline → 429; after 8 days → allowed |
| Concurrency of answers | `UPDATE … WHERE status='pending'` decides which answer applies | 3 concurrent answers → exactly 1 applies |
| Data cleanup | Block: checked delete. All 3 account-deletion paths (self, admin, inactivity job): `deleteContactSharingData()` deletes the settings row and every request involving the account. It is not fatal, matching its neighbours and so a database without 028 can't block deletion, but it **logs** any failure. | self-delete → settings and requests gone |
| Data export | Own settings (including phone / contact email) and own requests (fields and status, **no counterpart values**) | export contents and absence of other users' values |
| Storage isolation | Values live only in `contact_sharing_settings`, never on `users`. No generic table-reader route exists (searched). | profile, connection and list responses contain no values |
| Login email | Returned only to its owner, as a settings pre-fill. Never stored as `contact_email` unless saved, and never disclosed. | default settings check |

## 3. Fixed during this review

| ID | Was | Now |
|---|---|---|
| D1 | **Push routing.** Contact notifications used `sendPush`, which sends **only Expo (mobile-app)** pushes. Web users, the only ones who can act, got nothing. Mobile users got `screen: 'ChatDetail'`, which NetworkApp routes to its Chat tab, which has no contact-sharing UI: a dead end. | `notifyContactEvent()` sends a **web push** that opens `/chat/:id` (sw.js), and a **mobile push with no `screen`** (it just opens the app) whose text says "Respond / View them at buildyournetwork.online". Asserted in the test with stubbed push libraries, including that no push contains a contact value. |
| D2 | Account-deletion cleanup of contact data could fail silently, leaving a phone number behind an "erased" account | Single helper `deleteContactSharingData()` in all three paths; failures are logged |
| D3 | An approval that left a field out did not start the cooldown, so that field could be re-requested at once | Counted as declined for the 7-day cooldown |
| D4 | Privacy Policy didn't cover the feature | Live page `frontend/app/(legal)/privacy/page.tsx` updated (§5) |

## 4. Unresolved items / known limitations

| ID | Severity | Item | Owner decision |
|---|---|---|---|
| U1 | Medium (product) | The mobile app (**NetworkApp** — the app with the push handler; NetworkMobile has none) still can't show or answer requests. Mobile users are now told to use the web instead of being dropped on a dead end. | Accept for v1, or schedule the mobile UI |
| U2 | Medium (legal) | Policy text changes are drafted, not legally reviewed. The chosen legal basis for disclosure is **Consent (Art. 6.1.a)**. The policy's own §10 promises **14 days' notice of material changes**; this likely is one. `LAST_UPDATED` is set to October 14, 2026 and must be the actual publication date. | Legal review; notice period; final date |
| U3 | Low | Shared details can't be revoked per match, only by removing the value (affects everyone), blocking, or account deletion. The policy now says so, and notes a match may already have copied a detail. | Accept or schedule |
| U4 | Low | Phone is unverified. It's labelled in settings; recipients aren't told. WhatsApp verification is the planned follow-up (`phone_verified_at` reserved). | — |
| U5 | Info | No per-user cap across many matches. Each match can decline, and the cooldown applies. `msgLimiter` is IP-keyed and in-memory (single replica, pre-existing). | — |
| U6 | Info | An open chat now polls a second endpoint every 4s alongside messages (same backoff). | — |
| U7 | Info | The root `privacy.html` (effective 2 May 2025) is **not served**; the live `/privacy` is the Next.js page (verified with a read-only GET, "Last updated: May 21, 2026"). I left the legacy file untouched. | Cleanup separately |
| U8 | Info — **checked 2026-10-14, passes** | 390×844 against the isolated local backend. Chat header: scrollWidth = clientWidth = 390, no element past the viewport. Phone and email buttons are 32×32, the same as the existing back button. "Fay Auto" / "Bob Sharer" show in full; the name area is ~133px, so names longer than ~14 characters truncate sooner than before. Request sheet: full-width bottom sheet, preselection correct. Outgoing partial auto-share card, outgoing pending card and incoming Share/Decline card all fit (card 17–374px). Trade-off to accept: earlier name truncation, and 32px tap targets (below the 44px guideline, matching the existing header). | Accept the trade-off in QA |

## 5. Privacy Policy changes (live page)

- **§2, data collected.** New item: an optional phone number (unverified) and a contact email that is separate from the login email (pre-filled but stored only when saved), plus a record of which details were requested and shared.
- **§3, purposes.** New row: sharing with a match who asks, as Contact Sharing settings allow. Basis: Consent.
- **§5, sharing.** Not on the profile. Only matches with a live connection can ask. Ask to Share (default) versus Auto-share (opt-in, per field). Visible only to that match, in that conversation, while connected and unblocked. Changes and removal take effect for everyone. Copies a match already made can't be recalled.
- **§6, rights.** Rectification through Profile → Contact Sharing.
- **§7, retention.** Values kept until removed or the account is deleted. Request records (never values) kept while the conversation exists; deleted on block or account deletion.

## 6. Required approvals and deploy order

| # | Step | Who |
|---|---|---|
| A1 | Clear the existing release hold (audit 2026-10-08) | owner |
| A2 | Legal review of the policy text and the notice period (U2) | owner |
| A3 | Accept U1 (mobile users answer on the web) for v1 | owner |
| A4 | QA approval (390px check done and passing; accept the U8 trade-offs) | owner |
| A5 | Apply `migrations/028_contact_sharing.sql` to Supabase **before** the code | owner |
| A6 | Commit, push, deploy backend then Frontend | owner's explicit go |
| A7 | Smoke test: two test accounts in one conversation; request, approve email only, confirm no phone shown; settings round-trip | after deploy |

### Preflight — FINAL RESULT (2026-10-15): ALL FOUR PASS

Checks 1, 2 and 4 were re-run with the owner's explicit approval through the signed-in Supabase dashboard in Chrome, on project "dkhadikar-max's Project" (ap-northeast-1, branch main/PRODUCTION; it matches the `.env` ref). Exactly one statement ran in the SQL editor, verified in the editor before running:
`begin read only; select …; rollback;`, read-only and rolled back.

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | `users.id` type; both target tables absent | **PASS** | `users_id_type = text`; `settings_absent = true`; `requests_absent = true` |
| 2 | 026 / 027 effects | **PASS** | `m026_refunded_amount = true`; `m027_payment_events = true` |
| 3 | Railway service-role variable presence | **PASS** | see the earlier run below |
| 4 | Supabase members and roles | **PASS** (recorded as shown) | Org "dkhadikar-max's Org" Team page: **1 member**, the owner's own account, role **Owner**, MFA shown as **not enabled (×)** |

Side effects, none on the database:
- The dashboard auto-saved the query as an "Untitled query" snippet in the owner's private SQL snippets. It can be deleted.
- The editor tab's "Leave site?" prompt may need dismissing in Chrome.

**New finding (security, outside this feature):** the only account that owns the production Supabase project has **no MFA**. Anyone who takes over that login gets full control of the production database. Enabling MFA is the owner's action.

### Earlier preflight attempt (2026-10-15, before dashboard access) — ALL FOUR BLOCKED, nothing reached production data

| # | Check | Result | Evidence / limitation |
|---|---|---|---|
| 1 | `users.id` type; both target tables absent | **BLOCKED** | No database connection string is configured, and neither `psql` nor the Supabase CLI is installed, so the required read-only SQL can't run. The API probes (GET, `limit=0`) were all **401**, including the control probe on `users`, so no schema conclusion is possible. Supabase's response: *"Legacy API keys are disabled … were disabled on 2026-10-10T17:04:20 UTC. Re-enable them in the Supabase dashboard, or use the new publishable and secret API keys."* The local `.env` key is a legacy `service_role` JWT (format checked; value never displayed). |
| 2 | 026 / 027 effects | **BLOCKED** | Same 401 on `payments?select=refunded_amount` and `payment_events`. This is an auth failure, **not** evidence of a missing column or table. |
| 3 | Railway service-role variable presence | **PASS** (re-run 2026-10-15 via the owner's signed-in Railway dashboard in Chrome; names only, no value revealed, no raw editor, nothing changed) | The CLI was blocked first ("Invalid RAILWAY_TOKEN"). BYN production is Railway project `honest-cooperation`, environment `production`, all four services Online. Each service's Variables panel was confirmed by its header. **`adequate-dedication`** (backend): `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`. **Orchestrator**: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`. **Frontend**: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL` (also `JWT_SECRET`, `ADMIN_SECRET`). **Postgres**: no Supabase variables (17 database variables). Presence only: it doesn't show the keys authenticate or what format they are. |
| 4 | Supabase members and roles | **BLOCKED** | Claude in Chrome not connected (2 attempts). The built-in browser has no Supabase session, and signing in would mean handling credentials, so not attempted. |

**Finding from check 3: the RLS-bypass boundary is three services wide, not one.** The service-role key is configured on `adequate-dedication`, Orchestrator **and Frontend**. The frontend code never uses it: no Supabase client or key anywhere in `frontend/app|components|lib|context`, and the name isn't `NEXT_PUBLIC_`, so Next.js doesn't send it to browsers. It is still an unneeded copy of an RLS-bypassing credential on a public-facing service (least-privilege). Removing it is a configuration change: owner decision, not done. If production's key is rotated to a new `sb_secret_` key, all three services that hold one must be considered. Whether the Orchestrator's own database access works today is unknown (its code is in `services/ai-orchestrator/`, see the correction below; its logs were not checked).

**Outage check (2026-10-15, owner-authorized read-only Railway log search via Chrome; nothing changed): production backend database access is WORKING, so there is no current outage.** In the `adequate-dedication` logs, last 7 days:
- No line contains "Legacy API keys".
- No `503` response lines.
- Every `/api/me 401` is 0–3 ms: the no-token reply to signed-out visitors, with no database call.
- Database-backed authenticated requests succeed: `GET /api/messages/… 200` at 2026-10-12 08:52 UTC, and `GET /api/me 200` seven times from Oct 12 11:39 to Oct 15 10:17 UTC.
- Window **not determinable**: Oct 10 17:04 → Oct 12 08:52 UTC (~40 h) has no signed-in traffic in the logs at all, so a gap then can be neither confirmed nor excluded.

The active deployment is commit `ea42103`, deployed ~Oct 12. The key **prefix was NOT checked**: Railway can only show it by revealing the full value, which the authorization excluded.

Inference, not verified: if Railway's `SUPABASE_URL` is the same project as `.env` (whose legacy keys are disabled), production must be using a new-format key, and supabase-js 2.105.3 must then work with `sb_secret_` keys in production. Railway's URL value is masked, so this wasn't confirmed.

**Superseded by the outage check above.** Original concern: `server.js` creates its only Supabase client from `SUPABASE_SERVICE_ROLE_KEY`. If production's Railway variable still holds a **legacy** key, every database call the live backend has made since **2026-10-10 17:04 UTC** fails with 401, which would be a full outage of all logged-in features. Not verified: checking the live site or Railway's value is outside the authorized scope. If production is down, the fix is a configuration change: set a new `sb_secret_…` key, or re-enable legacy keys. Either needs separate authorization. Separately, supabase-js must be confirmed compatible with the new key format.

### Agreed read-only preflight (2026-10-15) — scope as authorized

| Check | Required evidence |
|---|---|
| Schema compatibility | `users.id` is `text` |
| Clean starting state | Neither `contact_sharing_settings` nor `contact_requests` exists |
| Migration prerequisites (no ledger; effect checks) | 026: `payments.refunded_amount` exists; 027: `payment_events` exists |
| Credential distribution | Which Railway services have `SUPABASE_SERVICE_ROLE_KEY` configured, by **presence only**; the value is never retrieved or displayed. Presence ≠ proof the service authenticates; the aim is to map the potential RLS-bypass boundary. |
| Dashboard access | Supabase project members and their roles, as recorded, not assumed from repo access |
| Scope | Read-only; no migration, configuration or data changes |

Repository-side evidence already gathered (no production access):
- In the runtime code, only `server.js` creates a Supabase client, using the service-role key.
- The web frontend, NetworkApp and NetworkMobile have no Supabase client or key, so they reach data only through the API.
- `agents/`, `workflows/`, `projects/` and `outputs/` contain no Supabase client, no key, and no reference to the new tables.
- **CORRECTION (2026-10-15):** an earlier version of this review said the Orchestrator's code is not in this repo. **That was wrong**: it is `services/ai-orchestrator/` (Python, `supabase_client.py`). The earlier search only looked at JS/TS files there. Checked now: it reads and writes only its own tables (`langgraph_executions`, `langgraph_node_traces`, `langgraph_checkpoints`, `agent_memory`). It never touches `users`, `connections`, `contact_sharing_settings` or `contact_requests`. It still holds the service-role key, so the credential check above stands.

### Agreed post-apply verification (after 028 is separately authorized and applied as a standalone file)

| Check | Expected |
|---|---|
| New tables | 2 |
| Indexes | 6 (2 primary-key + the 4 in 028, one a partial unique index) |
| Constraints | the CHECK constraints in 028 and the FK `contact_sharing_settings.user_id → users(id)` |
| RLS | `relrowsecurity = true` on both tables |
| Policies | **0** rows in `pg_policies` for either table. Enabling RLS with no policies blocks roles that RLS applies to (anon / authenticated); access is only via the service-role key, i.e. the boundary mapped above. |
| Data | no production data changed by the verification |

### Gate 3 source review — rounds r1–r9 (2026-10-15 to 2026-10-26)

**r9 is the current bundle**: `outputs/gate3-review-bundle-028-r9.txt`, SHA-256 `3F6D3682FB161F2D6B9001204637352FD76A60B4BCB50A8FCF81F71D4360A6FC`.
- **Fix:** the auto-share consent race — an automatic grant must still be consented to when disclosed.
- **Procedure:** preflight wording reconciled, gate order corrected, exact grants rule, and frontend/privacy diffs included.
- **Regression (durable log `outputs/regression-r9-run2.log`):** 44/44 files, 1,383 checks, 0 failed, START 19:06:21 → DONE 19:25:07 on 2026-10-26.
- **Earlier r9 run, kept separately:** 43/44 plus one harness error, with that file passing 31/31 in isolation.
- **Checker:** 28/28, exit 0 (`outputs/gate3-review-bundle-028-r9.checker.txt`).
- **Tooling:** recreated on 2026-10-26 after the earlier session's scratch scripts were lost. Equivalence against the r8 artifact is documented in the bundle.

Earlier note (r8): **r8 was the current one.** It makes account-deletion cleanup non-fatal for thrown errors too (`runCleanupNonFatal`), adds the target-identity step 0, records the accepted residual, and includes the approval matrix and apply procedure. Final r8 regression: **44/44 files, 1,369 checks, 0 failed, 0 skipped**; contact sharing 124/124; sweep unit test 25/25. Earlier note: r7 makes the disclosure helper always read the sharer's settings itself at disclosure time, so a detail changed or removed mid-request is never shown in its old form. Final r7 regression: **44/44 files, 1,359 checks, 0 failed**; contact sharing 124/124. Changes made during the review, all local and uncommitted:
- three FKs with `ON DELETE CASCADE` on `contact_requests`;
- a narrow `23503` → 404 mapping;
- participant validation;
- contact cleanup after anonymization, plus a post-write deletion re-check;
- the reconciliation sweep (keyset paging, per-account isolation in `contact-sweep.js`);
- **ban policy** — deleted means erased (and swept); banned means kept but hidden;
- a **disclosure-time status check** (`sharerSettingsForDisclosure`) on every value-returning path. It fails closed.

Final evidence: full regression **44/44 files, 1,355 checks, 0 failed** on the final source (2026-10-16), with contact sharing at 120/120 and the sweep unit test at 15/15. A mutation check backs each safeguard.

### Agreed procedure for applying 028 (only after separate, explicit authorization)

**Gate order (corrected 2026-10-16; no step depends on one that can only happen later):**

| When | Gate |
|---|---|
| **Before step 0** (all required) | Owner MFA enabled and verified. **A1** release hold explicitly lifted. **A2** legal review of the policy text and notice period. **A3** mobile-on-web accepted for v1. **A4** QA approval. Independent review of the exact migration SQL closed (Gate 3). Owner's explicit authorization to **run the preflight**. Owner's explicit authorization to **apply 028**, which is what **A5** grants: A5 is the go-ahead for this procedure, not a step that must already have happened. |
| **This procedure** | Steps 0–5 below: verify the target, preflight, apply 028, verify, stop. |
| **Only after step 5** (separate decisions) | **A6** commit, push and deploy the backend, then Frontend: needs the owner's separate explicit go. **A7** post-deploy smoke test. |

0. **Verify the target, as its own gate, before any SQL runs.** The preflight's schema checks can't show *which* project the editor is connected to. In the Supabase dashboard confirm, without exposing credentials:
   - the project is **"dkhadikar-max's Project"** in "dkhadikar-max's Org", region **ap-northeast-1**;
   - the dashboard URL's project reference matches the backend's `SUPABASE_URL`, compared without printing it (on 2026-10-15 it matched the `.env` reference, "swyr…");
   - the branch indicator reads **main / PRODUCTION**;
   - the gates above are cleared.

   Stop on any mismatch.
1. Re-run the read-only preflight **immediately** before applying. **Approval status (single statement, 2026-10-16): the DESIGN of the query below is approved by the reviewer, with conditions. Run it only in the intended production project's SQL editor (after step 0), as a standalone read-only transaction, immediately before applying 028, and stop on any differing result or error. EXECUTION IS NOT AUTHORIZED**; running it needs the owner's explicit authorization. (This is the revised text, adding `connections.id` for migration 028's FKs. It is the text the approval refers to.) Query:
   `begin read only; select (select data_type from information_schema.columns where table_schema='public' and table_name='users' and column_name='id') as users_id_type, (select data_type from information_schema.columns where table_schema='public' and table_name='connections' and column_name='id') as connections_id_type, to_regclass('public.contact_sharing_settings') is null as settings_absent, to_regclass('public.contact_requests') is null as requests_absent, exists (select 1 from information_schema.columns where table_schema='public' and table_name='payments' and column_name='refunded_amount') as m026_refunded_amount, to_regclass('public.payment_events') is not null as m027_payment_events; rollback;`
   The earlier run checked `users.id` only. `connections.id` is `text` in `supabase_schema.sql`, but that hasn't been verified in production.
2. **Stop** if any result differs from expected (`text`, `text`, `true`, `true`, `true`, `true`).
3. Apply `migrations/028_contact_sharing.sql` whole, as a standalone transaction. Don't split it, and don't run it inside another transaction.
4. Verify:
   - 2 tables;
   - 6 indexes in total (2 primary-key + 4 explicit);
   - the expected constraints and **4 FKs**, all `ON DELETE CASCADE`: `contact_sharing_settings_user_id_fkey`, `contact_requests_connection_id_fkey`, `contact_requests_requester_id_fkey`, `contact_requests_recipient_id_fkey`;
   - `relrowsecurity = true` on both tables;
   - 0 rows in `pg_policies`.
   - **Effective grants: an explicit pass/fail rule (defined 2026-10-16).** Expected grants are not guessed from Supabase's defaults. The rule is that each new table's complete grant set (every grantee × privilege) must **equal** that of `payment_events`, the most recent table created in this project (migration 027) under the same default privileges. Run:
     `with g as (select table_name, grantee || ':' || privilege_type as gp from information_schema.role_table_grants where table_schema='public' and table_name in ('contact_sharing_settings','contact_requests','payment_events')) select t.n as table_name, (select array_agg(gp order by gp) from g where g.table_name = t.n) = (select array_agg(gp order by gp) from g where g.table_name = 'payment_events') as grants_equal_payment_events from (values ('contact_sharing_settings'),('contact_requests')) t(n);`
     - **PASS** = `true` for both rows.
     - **STOP** on `false` or `null` (null means no grants were found: investigate), or on any row in `pg_policies` for either table.
     - Also record the full grant list for the record: `select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema='public' and table_name in ('contact_sharing_settings','contact_requests') order by 1,2,3;`. It's evidence, not the pass/fail.
     - Why this is safe: whatever `anon` / `authenticated` hold on these tables, RLS with no policies denies them every row, exactly as on `payment_events` and the other RLS-enabled tables.
     - The server path is the service-role credential, held only server-side: Railway `adequate-dedication`, Orchestrator, Frontend (Frontend unneeded, see check 3). No browser or mobile client has a Supabase client or key (repo check).
5. **Stop before deployment** and report the evidence. Deployment is a separate decision.

### Migration risks (028)

- Additive and idempotent: two new tables, indexes, RLS enabled; nothing existing altered. Safe to apply while the old code serves; it ignores the tables.
- **Wrapped in one transaction (`BEGIN; … COMMIT;`, added 2026-10-15), schema unchanged.** Verified on embedded PostgreSQL:
  - with `users.id text`, it applies and re-applies with the same shape (2 tables, 6 indexes, RLS on both);
  - with `users.id uuid`, it fails with 42804 and leaves **nothing** behind;
  - for contrast, the same statements unwrapped and run one by one leave `contact_requests` behind.

  **Apply the file whole and on its own, not inside another transaction**, because its `COMMIT` would end an outer one. No runner in this repo wraps migrations.
- Assumes `users.id` is `text`, which matches `supabase_schema.sql` and other FKs. If it weren't, the FK would fail and, run whole as above, the migration would roll back entirely. The authorized-only, read-only preflight would confirm this first, along with:
  - both target tables absent;
  - 026 applied (`payments.refunded_amount` exists);
  - 027 applied (`payment_events` exists).

  There's no migration ledger to query.
- **Code before migration:** contact routes return 500 and the chat poll fails silently. Chat, matching and discovery are unaffected. Account deletion still works, because the cleanup is non-fatal and logged.
- Rollback: drop the two tables. They are referenced only by the new code. This is a clean rollback **only while they hold no data that needs preserving**. Once users have saved settings or made requests, dropping them deletes that data.

### Accepted residual risks (owner decision, 2026-10-16)

**Accepted residual risk — irreducible:** A contact-setting or account-status change that commits after the final disclosure-time read may race with a response already being delivered. That response reflects the state read by the server; the next read reflects the updated state. The disclosure-time settings read and status re-check mitigate stale-value exposure before the response is decided. No locking mechanism can retract a response already in flight.

This acceptance is limited to that residual window. It does not waive the disclosure-time settings read, the fresh account-status check, or their regression tests.

## 7. Test evidence

- `test-contact-sharing.mjs` **63/63** on the final code. It covers:
  - defaults and validation, and no leakage through profile, connection or list responses;
  - Ask to Share before and after approval, and field-level approval;
  - decline and the cooldown, including expiry after 7 days;
  - a missing value blocking approval;
  - partial and full Auto-share, and switching back to Ask;
  - live withdrawal of a removed value;
  - member, expired and banned gates;
  - concurrent creates and answers;
  - block and self-delete cleanup, and export contents;
  - **push routing**: web push opens the conversation, mobile push has no screen and points to the web, and no push carries a value.
- Full regression on the final code (run started after the last server.js / privacy-page edit): **43 of 43 files executed, all exit 0; 1,283 checks passed, 0 failed, 0 skipped.** Typecheck and lint were re-run on the same final code: clean.
- **Production-writing tests excluded and not run:** `test-registration-flow.mjs`, `test-onboarding-profile-completion.mjs`. The run script excludes them by name. Every other suite uses embedded PostgreSQL with no `.env`.
- **Preview environment issues, confirmed by log as setup-only:**
  - First preview run: `Not allowed by CORS` on the POST, because `localhost:3005` isn't in the server's allowlist. Fixed for the second run with `CORS_ORIGINS`. Production origins are allowlisted.
  - Second run: every 401 precedes the session-cookie reset at 17:34:30 (a stale httpOnly cookie from the first seed), and none follows it. After the reset, all contact-sharing calls returned 200/304, including the POST request, the respond and the PUT settings.
  - The recurring 503s are `/api/push/vapid-public-key` ("Push not configured" — no VAPID keys locally).
