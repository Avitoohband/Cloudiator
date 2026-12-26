# Local identity backend and migrations

## Follow-ups on answered feedback, the invitations mark and the Marketplace history (M66, patch 2.0.9), applied to production 2026-12-26

**Applied to production 2026-12-26 (09:20 Israel, 07:20 UTC; Avi's go: "Go A-F at 09:20 (Recommended)").** Right before the
push (07:20:06 UTC) `backfill-pre` read 85 closed listings (29 sold, 19 expired, 37 cancelled), 85 backfill rows, 0 that would
fail, the backfill SELECT itself 1,166 ms (1,519 ms at the 07:08 check), and `activity` was empty. The dry run named only this file
(no seeds, no roles), linked history read back with it (66 entries), and the hosted access audit matched the local reference
(1,281 hosted rows = M65's 1,256 + 25; 36 platform-default differences, no finding rows). `backfill-post`: 85 history rows = 85
closed listings, none closed without history, no mismatch, the same totals as before (received 1,236, 50 without an item left).
`m66-state` read back the four functions, no SECURITY DEFINER function, both tables with RLS, the invitations column, the three
CHECKs with escalated, the close trigger, 66 receipted kinds with escalate-feedback, the restated owner read and feedback review,
and 71 price-list rows (unchanged). **Measured on the populated database:** the push took about 3 s (07:20:22 to 07:20:25 UTC).
game-info v10 followed at 07:20:48 UTC, game-command v24 at 07:21:07, the client at 07:21 UTC (release 0131dff1, Pages
deployment 5c0c191f). Evidence: parent `logs/p209p1-release-20261226/` (go-times.txt, `audit-hosted/M66.csv`,
`audit-M66-compare.txt`, `functions-before.txt`, `functions-after-game-info.txt`, `functions-after.txt`).

**Not applied to production.** Built and tested on the local stack only; the release steps below need Avi's go.

`20261225154428_small_requests.sql` follows M65. It is generated from the whole of `supabase/sql/76-small-requests.sql` (SHA-256
`c040100a42654c23b3958206a9e49460c4cfe5f35dded98d4d90518f3fdec6da`) (plan `docs/superpowers/plans/2026-12-25-2-0-9-part-1.md`,
Task 1; design approved by Avi on 2026-12-25: Escalate on any answered report, not counted toward the 5 feedback a game day; 90 days of
the seller's own sales and listings; a sold row shows the price and what the seller received). The sealed migration SHA-256 is
`ea6ae4d70eb662588b97a9c77b5aba8ff9fa91b93a51d87d155eb5c02b62f498`. Evidence: parent `logs/m66-20261225/`.

- **What changes.** `public.feedback` gains the status `escalated` (the player wrote back on an answered report and the team has not
  answered that yet); `feedback_answered_check` and `feedback_answered_by_check` hold for answered and escalated alike (an escalated
  report keeps its first answer). New table `public.feedback_follow_ups` (at most three a report, `n` 1-3, 10-1,000 characters, the
  team's answer with its time, its team-reply message and who wrote it: all four or none): RLS, the owner reads six columns (never the
  answer, which reaches them as the message, or the account), the backend inserts and answers. `public.escalate_feedback` (the command
  `escalate-feedback`, receipted, in `send_feedback`'s shape: the account lock, the receipt replay by digest, then the report row)
  refuses another account's report or none as `not-found` and a report not answered, or with three follow-ups, as `conflict`; it
  never counts `public.feedback` rows, so the daily limit is untouched, and its receipt keeps the text's length, never the text
  (S-07); the daily action cap charges it. `public.notification_marks.invitations_seen_ms` and `public.see_invitations` (the command
  `see-invitations`, no receipt) move an invitations mark as `see_notifications` moves the notifications mark: never back, a future
  time cut to the database's now; until first moved it reads as the notifications mark, so nothing old turns new at release, and
  `public.owner_state`'s inbox adds `invitationsSeenMs` (the later of that mark and the gladiator's creation). New table
  `public.market_history`: one row per closed listing (sold, cancelled or expired) with the item as listed, the price, what the seller
  received (sold only: price minus `private.market_fee`, 5 % floored and at least 1), the listing and closing times, and no buyer
  column; the seller reads seven columns of their own rows closed in the last 90 days on the database clock. Only the invoker trigger
  `record_market_close` (after a listing's update from open; run by the market command as the backend and by the sweep as the cron's
  role) writes it; the 90-day listing purge's cascade removes it. A backfill writes the listings closed before M66 once (the closing
  time from the terminal receipt, or the expiry; received from the seller's `market-sale` receipt, else price minus the fee; the item
  from its row if it still exists, without its quantity or upgrade). The replay block restates `feedback_answered_by_check`,
  `public.review_feedback` (New and its count include escalated reports; each item carries its follow-ups and `latestAtMs`, and every
  filter lists by it; answering an escalated report answers its open follow-up with one team reply titled "New answer to ...", the
  report answered again with its suggestion cleared, and the same audit row), `public.owner_state` and `private.receipted_command_kinds`
  (with `escalate-feedback`). No function is SECURITY DEFINER; `private.record_market_close` is the owner's alone.
- **Generation.** The labelled stack was reset to M65; fingerprint (3,316 lines), audit (1,292 rows), history (65), registry (13),
  the gift row and the price list (148 rows) matched M65's replay byte for byte (`source-reset`). SQL76 was then applied once through
  the psql fallback (exit 0), with no test run in between; the source-applied state (`source-clean`: fingerprint 3,376, audit 1,317)
  added exactly 25 audit rows (the client's 13 column reads and the backend's 4 column updates on the two tables, the two owner-read
  policies, the backend's INSERT and SELECT on the follow-ups and INSERT on the history, and EXECUTE for `service_role` on
  `escalate_feedback`, `see_invitations` and `private.market_fee`); the functions changed are exactly four new and two restated with a
  change (`review_feedback`, `private.receipted_command_kinds`); registry, history, the gift row and the price list did not change;
  source lint passed; advisors INFO only (138, M65's 136 plus two unused-index notes for the new tables). CLI 2.120.0 ran `db pull
  small_requests --local --schema public,private --diff-engine pg-delta --yes` (15:44:26 to 15:44:36 UTC, image list unchanged from
  M65's). The draft (654 lines, 102 statements) dropped `public.owner_state` and the three feedback CHECKs first, created both tables
  with their CHECKs inline, emitted the six function bodies (character for character the source's), added the CHECKs and foreign
  keys after the functions, created the view again, the indexes, the trigger and the policies, then per-column revoke and grant pairs
  and owner grants; it had no backfill (the generator does not see a data step) and no reload.
- **Completion** (`complete-m66.mjs`, hashed before its run): a provenance header, `SET local check_function_bodies = off;`, SQL76's
  sections 1a-3e and its replay block verbatim, its trigger, backfill and replay block included, in place of the generated statements
  (checked to cover them one for one; against the clean M65 fingerprint no function is re-emitted unchanged; the generated trigger
  equals the source's; the trigger follows both functions it calls and the backfill follows the trigger; no CHECK calls a function;
  `public.owner_state` restated with `create or replace`, which keeps its grants, never dropped; the 12 dollar-quote delimiters
  intact), then the schema reload last. 437 lines, LF.
- **Round 1, superseded** (`round1/`, with its `README.txt`). The first generation (draft `20261225152044_small_requests.sql`, removed
  before the second) came from the same source with a wrong lock note in its header comment (SHARE ROW EXCLUSIVE for the trigger); its
  completion's first run had stopped on its own order check before writing anything (the check matched the trigger function's
  indented `insert` before the backfill's) and passed once the check was anchored to the line start; its replay matched the source
  byte for byte; its full `test:db` failed three existing exact-shape inbox assertions that lacked `invitationsSeenMs`
  (`tests/db/messages.test.ts`, `tests/db/notifications.test.ts`; fixed). A lock probe (`lock-probe.log`, a rolled-back transaction)
  then showed that `drop trigger if exists` takes ACCESS EXCLUSIVE on `private.market_listings` even with no trigger to drop. The
  source's header comment was corrected (its sections unchanged), and the second round reset to M65 again (byte-equal to M65's replay),
  applied the corrected source once (its capture byte-equal to round 1's), generated a byte-identical draft and completed it with only
  the draft's name and the source hash changed in the script.
- **Replay.** A clean M01-M66 reset matched the source-applied fingerprint, audit, registry, gift row and price list byte for byte
  and added exactly M66 to history (66 entries). Lint passed; advisors equal the source-applied state's (INFO only, no WARN or ERROR).
- **Tests.** RED before SQL76 (`red-commands.log`; `red-db.log`, where the fixture's truncate named the missing table; `red-db-2.log`,
  with that truncate held back, 22 cases failing for the missing functions, table and inbox key). "Ships M66"
  (`tests/db/small-requests-migration.test.ts`) passes on the completion. On the clean M66 replay, the full `npm run test:db`
  passed 1,332 with 23 skipped in 88 files (1,016 s; one skipped file with 23 cases, as M65's), with the Edge runtime settled and its
  start time unchanged (`full-db.log`). Vitest 5,788/5,788 (433 files); typecheck passed with no download (`typecheck.log`).
- **Release order** (not executed here; each step needs Avi's go). 1. DB: M66 to production with `--db-url`, `--skip-vault` and
  `--agent no --output-format json`: the dry run must give `dryRun` true, `upToDate` false, exactly the M66 filename and empty `seeds`
  and `roles`; then `db push`, and read M66 back from linked history. An older client and the live Edge functions are unaffected: the
  owner read gains one inbox key (the client keeps keys it does not know), no report is escalated until the new `game-command`, and
  the history is written but not read. 2. Edge, after M66 is verified: `game-info` first (it reads escalated reports and their
  follow-ups), then `game-command` (`escalate-feedback` and `see-invitations`). 3. Client: Pages, with the deployment proof. Locks
  (from PostgreSQL's lock rules, and the trigger's lock probed locally; not measured on a populated database): ACCESS EXCLUSIVE until
  the commit on `public.feedback` (its three CHECKs read every row once), `public.notification_marks` (the new column and its CHECK,
  which reads every row once), `public.owner_state` (the view restated) and `private.market_listings` (from `drop trigger if exists`,
  even with no trigger to drop), so no listing is listed, bought, cancelled or swept between the trigger and the backfill. While
  held, every owner read, `send-feedback`, the Game Info feedback review, `see-notifications`, every market command and the expiry
  sweep wait. Push at a quiet minute, 20-60 minutes after a slot cutoff with no open boundary; right before it,
  M28's `pg_stat_activity` query. After the push, the hosted access audit (`scripts/access-audit.sql`) must equal M65's plus exactly
  the 25 rows above, and `select count(*) from public.market_history` must equal the closed listings
  (`select count(*) from private.market_listings where status<>'open'`).

## The pet-line rule, the shared pet helpers and the Camp Advisor title (M65, patch 2.0.8), applied to production 2026-12-25

**Applied to production 2026-12-25 (09:00 Israel, 07:00 UTC; Avi's go: "Go A-F at 09:00 (Recommended)").** The pet-line check gave 0
right before the dry run (07:00:26 UTC) and 0 after the push (07:00:51). The dry run named only this file (no seeds, no roles), linked
history read back with it (65 entries), and the hosted access audit matched the local reference (1,256 hosted rows = M64's 1,253 + 3;
36 platform-default differences, no finding rows). `m65-state` read back the three helpers, no SECURITY DEFINER function, the line rule
with marks, `give_title` with one holder, 42 title rules with the Camp Advisor, the three CHECKs and the refund trigger on the helpers,
and 71 price-list rows (unchanged). **Measured on the populated database:** the push itself took about 3 s (07:00:37 to 07:00:40 UTC),
with only the monitoring exporter active right before (`activity`, 0.5 s). game-command v23 followed at 07:01 UTC, the client at 07:01
UTC (release 95c02f9b, Pages deployment ec33d0ae), and the Camp Advisor was given with the owner-run `private.give_title` at 07:07 UTC
(one holder; the gladiator is not named here). Evidence: parent `logs/p208-release-20261225/` (go-times.txt, `m65-*.json`,
`audit-hosted/M65.csv`, `audit-M65-compare.txt`, `functions-before.txt`, `functions-after.txt`).

`20261224215951_pet_words.sql` follows M64. It is generated from the whole of `supabase/sql/75-pet-words.sql` (SHA-256
`55a8f3a108636c1c121a2259f39e94530b55d87dca96733d0098157b5cf875a4`) (plan `docs/superpowers/plans/2026-12-24-2-0-8-her-armor.md`,
Task 8, from the 2.0.7 final review; the Camp Advisor: Avi, 2026-12-24, idea 243, "The title is unique"). The sealed migration
SHA-256 is `13e3cb08c74418240ac3fa05c58f56adeef1f6e14bcf42b219b82a2e8e773eae`. Evidence: parent `logs/m65-20261224/`.

- **What changes.** Three helpers, each `immutable`, invoker, an empty search path and EXECUTE for `service_role` only:
  `private.valid_pet_name` (the pet name rule, stated once), `private.is_pet_shop_sku` (the two cats and the owl, stated once) and
  `private.stacked_marks` (four or more marks, Unicode category M, in a row; its class lists the 321 `\p{M}` ranges of Node 22.19,
  Unicode 16.0, and `tests/domain/pets.test.ts` keeps it equal to `STACKED_MARKS` in `supabase/functions/_shared/domain/pets.ts`).
  A guard (a DO block) stops the migration with `pet lines with stacked marks exist` if a saved line already breaks the rule. Then
  `private.valid_pet_lines` refuses a line with stacked marks too (one to three marks stay: Hebrew niqqud, Thai, Devanagari).
  Restated to call the helpers, with no other change: `pet_words_name_check`, `public.set_pet`, `entitlement_products_check`,
  `paid_catalog_product_check`, the `clear_revoked_pet` trigger and `public.supporter_shop_v3`. The replay block restates
  `public.supporter_shop_v2` (the shop pets through the helper), `private.title_rules` (the Camp Advisor, measure `award`, after
  Quality Evaluation Lead: 42 rules) and `private.give_title` (the Camp Advisor has one holder: giving it to another gladiator is
  refused with 23505 `camp-advisor has one holder`, writing nothing, under the title's own advisory lock taken after the account lock
  and the gladiator row; given again to its holder it answers `given: false` as before; the other hand-given titles are given as
  before). `public.set_looks` is not restated: it names neither rule. No new table, column, policy or row; no function is SECURITY
  DEFINER.
- **Generation.** The labelled stack was reset to M64; fingerprint (3,313 lines), audit (1,289 rows), history (64), registry (13),
  the gift row and the price list (148 rows) matched M64's replay byte for byte (`source-reset`). SQL75's first application followed a
  RED `test:db` run on that reset, whose fixtures removed two `rules_versions` rows, so its capture (`source-clean`) is superseded
  (`NOTES.txt`). A fresh reset (`source-reset2`, equal to `source-reset`) then took SQL75 once through the psql fallback (exit 0); the
  source-applied state (`source-clean2`: fingerprint 3,316, audit 1,292) added exactly 3 audit rows (EXECUTE for `service_role` on the
  three helpers); the functions changed are exactly three new and six restated with a change (`give_title`, `title_rules`,
  `valid_pet_lines`, `set_pet`, `supporter_shop_v2`, `supporter_shop_v3`); registry, history, the gift row and the price list did not
  change; source lint passed; advisors equal M64's replay byte for byte. CLI 2.120.0 ran `db pull pet_words --local --schema
  public,private --diff-engine pg-delta --yes` (21:59:50 to 21:59:59 UTC, image list unchanged from M64's). The draft (405 lines, 29
  statements) dropped the trigger and the three restated CHECKs first, emitted the nine function bodies (character for character the
  source's) with ACL statements only for the three new helpers, created the trigger after the functions and added the three CHECKs
  last; it had no guard (the generator does not see a DO block) and no reload.
- **Completion** (`complete-m65.mjs`, hashed before its one run, which passed every check): a provenance header,
  `SET local check_function_bodies = off;`, SQL75's sections 1-6 and its replay block verbatim, its guard included, in place of the
  generated statements (checked to cover them one for one; against the clean M64 fingerprint no function is re-emitted unchanged; the
  generated trigger equals the source's; each CHECK and the trigger follow the helper they call; the guard follows
  `private.stacked_marks` and precedes the restated line rule; the 20 dollar-quote delimiters intact), then the schema reload last.
  365 lines, LF.
- **Replay.** A clean M01-M65 reset matched the source-applied fingerprint, audit, registry, gift row and price list byte for byte
  and added exactly M65 to history (65 entries). Lint passed; advisors equal the source-applied state's byte for byte (INFO only, no
  WARN or ERROR).
- **Tests.** RED before SQL75 and the domain change (`red-domain.log`, `red-db.log`). "Ships M65" (`tests/db/pets-words.test.ts`)
  failed on the as-generated draft (`ships-m65-red.log`) and passed on the completion. On the clean M65 replay, the full
  `npm run test:db` passed 1,307 with 23 skipped in 84 files (882 s; one skipped file with 23 cases, as M64's
  fake-PayPal Edge payments file), with the Edge runtime settled and its start time unchanged (`full-db.log`). Vitest
  5,766/5,766 (429 files); typecheck passed (`typecheck.log`).
- **Release order** (not executed here; each step needs Avi's go). 1. DB: M65 to production with `--db-url`, `--skip-vault` and
  `--agent no --output-format json`: with the pet-line check below before it and again after the push,
  the dry run must give `dryRun` true, `upToDate` false, exactly the M65 filename and empty
  `seeds` and `roles`; then `db push`, and read M65 back from linked history. If the guard stops the push, nothing is applied: read
  the offending lines with the owner first. 2. Edge, after M65 is verified: `game-command` (the stacked-marks rule in `petLineOf`,
  `PET_LINES_MAX`, and the Camp Advisor in `TITLES_V1`, which `wear-title` checks). The other functions bundle the changed domain files
  but use none of the changed parts, so they stay as they are. 3. Client: Pages, with the deployment proof (the pet editor's line rule
  and the title's name; an older client shows nothing for a title id it does not know). 4. Only after the client is live and on
  Avi's go: give the Camp Advisor with the owner-run `private.give_title`; no gladiator is named in the repo. Before the new
  `game-command`, a line with stacked marks reaches SQL and is answered `invalid` like any line outside the rule. Locks (from
  PostgreSQL's lock rules and M60's measurement; not measured for M65): the guard only reads every row of `public.pet_words`, under
  ACCESS SHARE, which stops no write; the table is locked against writers only from the ALTER TABLE that follows it. Each held until
  the commit: ACCESS EXCLUSIVE on `public.pet_words` (the restated name CHECK reads every row once), `private.entitlement_products` and
  `public.paid_catalog` (each restated CHECK reads every row once; all small) and `public.entitlements` (`drop trigger if exists`
  before the trigger). While held, `set-pet`, every owner read (`public.owner_state` reads `pet_words`) and every payment step and shop read wait. Push at a quiet minute,
  20-60 minutes after a slot cutoff with no open boundary; right before it, M28's `pg_stat_activity` query. After the push, the
  hosted access audit (`scripts/access-audit.sql`) must equal M64's plus exactly the 3 rows above.
- **Pet-line check** (read-only, one SELECT, twice: before the dry run, and once more after the push, because a line saved between
  the guard's read and the ALTER's lock would pass both). It counts the lines the guard raises on, and must give 0:

  ```sql
  select count(*) from public.pet_words w cross join lateral jsonb_array_elements(w.lines) as l(line)
  where private.stacked_marks(l.line#>>'{}');
  ```

  Before the push `private.stacked_marks` does not exist yet: write the test in its body (section 3 of
  `supabase/sql/75-pet-words.sql`, the pattern copied whole, with `(l.line#>>'{}')` for `line`) in place of that call. If either run
  finds a row, stop (no push, or no Edge and client steps): that row's lines must be cleared by a separately approved fix.

## Pets, coats, pet reports and the fox (M64, patch 2.0.7), applied to production 2026-12-24

**Applied to production 2026-12-24 (13:00 Israel, 11:00 UTC; Avi's go: "Today 13:00 Israel (Recommended)").** The dry run named
only this file (no seeds, no roles), linked history read back with it (64 entries), and the hosted access audit matched the
local reference (1,253 hosted rows = M63's 1,223 + 30; 36 platform-default differences, no finding rows). `m64-state` read back
the four new tables and the new column, the 10 functions, the 4 triggers, the 33 price-list rows at sort 70-102 (71 rows in all)
and the three receipted kinds. **Measured on the populated database:** the push itself took about 3 s (11:00:19 to 11:00:22 UTC;
the whole script, dry run to audit, 11:00:16 to 11:00:26), with no open transaction right before (`activity` empty). The six
functions followed at 11:01 UTC (game-command v22, game-info v9, game-worker v13, payments v6) and the client at 11:01 UTC
(release 8706ebc3, Pages deployment 8448223d). Evidence: parent `logs/p207-release-20261224/` (go-times.txt, `m64-*.json`,
`audit-hosted/M64.csv`, `audit-M64-compare.txt`, `functions-before.txt`, `functions-after.txt`).

`20261223115039_pets_fox.sql` follows M63. It is generated from the whole of `supabase/sql/74-pets-fox.sql` (SHA-256
`4cbe640d3118aafe3390c120e8a25b22162f8b700599c614217c842289c265e9`) (Avi, 2026-12-22: the design "Approve it (Recommended)", the
mockup "Looks good, build it (Recommended)" and the owl "2.0.7, $3.99 (Recommended)"; design:
`docs/superpowers/specs/2026-12-22-2-0-7-pets-design.md`). The sealed migration SHA-256 is
`d9e8ae5a15fc799a0c204a8b2e09d150128fec5988e96fc0b9d152ff277f6605`. Evidence: parent `logs/pets-m64-20261223/`.

- **What changes.** Section A: `private.pet_coats` (the six pets and their five coats each) and `private.valid_pet_lines` (the line
  rule), each EXECUTE for `service_role` only and created before the CHECK that calls the second; the six pets in
  `gladiators_look_pet_check` and the column `gladiators.look_pet_stays` (false); `public.pet_words` (each pet's name, lines and coat;
  its five checks, `pet_words_lines_check` calling `private.valid_pet_lines`) and `public.trip_pets` (the pet each published trip took,
  its owned coat and whether it went along), both with row security, a `player_read` policy and SELECT for `anon` and
  `authenticated`, written only by the backend (SELECT, INSERT and, on `pet_words`, UPDATE for `service_role`); `guard_frozen` on
  `trip_pets`; `private.record_trip_pet` and `private.drop_trip_pet` with their triggers on `public.activities`; `public.set_pet`.
  Section B: product types `shop-pet` and `pet-coat` in `entitlement_products_check` and their prices in
  `paid_catalog_product_check` (both restated); 33 `private.entitlement_products` and 33 `public.paid_catalog` rows (the two cats and
  the owl at 3.99, the 30 coats at 1.99, one each, PayPal only; sort 70-102; `on conflict (sku) do nothing`);
  `private.clear_revoked_pet` and its trigger on `public.entitlements`; `public.supporter_shop_v3` (now hides the new items and their
  orders from the 2.0.6 client, its ACL restated) and the new `public.supporter_shop_v4` (EXECUTE for `service_role` only). Section C:
  `private.pet_reports` and `private.fox_finds`, backend only (row security, a `backend_only` policy for `service_role`; SELECT, INSERT
  and the four close columns' UPDATE on reports, SELECT, INSERT on finds; the reports' identity sequence revoked from every API role;
  never readable by `anon` or `authenticated`); `private.game_info_audit` gains `gladiator_id` and `pet`, its action and tab checks
  widen, `game_info_audit_answer_version_check` is dropped and `game_info_audit_version_check` added (the same rule for the three old
  actions), and three pet checks are new; `public.report_pet`, `public.owner_pets` and `public.find_fox`, each EXECUTE for
  `service_role` only. The replay block restates, each with a change and its ACL as the source states it,
  `private.project_character`, `public.set_looks`, `public.owner_state` (create or replace, its grants kept),
  `public.reserve_payment_order`, `public.begin_payment_capture`, `public.redeem_coupon`, `public.supporter_shop_v2` and, last,
  `private.receipted_command_kinds` (`set-pet`, `report-pet`, `find-fox`). Last, the deferred constraint trigger
  `project_pet_words`. No function is SECURITY DEFINER.
- **Generation.** The labelled stack was reset to M63; fingerprint (3,212 lines), audit (1,259 rows), history (63), registry (13) and
  the gift row matched M63's replay byte for byte, and the price list (82 rows) M61's final capture (`source-reset`). SQL74 applied
  once through the psql fallback (exit 0); the source-applied state (`source-clean`: fingerprint 3,313, audit 1,289) added exactly
  30 audit rows (EXECUTE for `service_role` on `pet_coats`, `valid_pet_lines`, `set_pet`, `report_pet`, `owner_pets`, `find_fox` and
  `supporter_shop_v4`; the six policy rows; SELECT on `pet_words` and `trip_pets` for `anon` and `authenticated`; INSERT, SELECT and
  UPDATE on `pet_words`, INSERT and SELECT on `trip_pets`, `pet_reports` and `fox_finds` and UPDATE on the four `pet_reports` close
  columns for `service_role`) and 66 price-list rows; the functions changed are exactly ten new and eight restated with a change;
  registry, history and the gift row did not change; source lint passed; advisors were M63's plus three INFO `unused_index`
  (`trip_pets_gladiator`, `pet_reports_pet`, `pet_reports_reporter`). A `catalog.txt` capture (every `paid_catalog` and
  `entitlement_products` row) was added to M63's capture, because the fingerprint holds no data. CLI 2.120.0 ran `db pull pets_fox
  --local --schema public,private --diff-engine pg-delta --yes` (11:50:38 to 11:50:46 UTC, image list unchanged from M63's). The
  draft (1,617 lines, 133 statements) dropped `owner_state` and re-created it with its grants restated; dropped six CHECKs first
  (the five restated ones and `game_info_audit_answer_version_check`) and added the restated and new ones after the functions;
  created `pet_words` **without** `pet_words_lines_check` and added it as its last statement; re-created the two public tables'
  ACLs from Supabase's default privileges and only granted on the two private ones (no revoke, no sequence revoke); emitted the
  eighteen function bodies (character for character the source's) with ACL statements only for the ten new ones; and had no
  price-list rows (the generator emits no data) and no reload.
- **Completion** (`complete-m64.mjs`, hashed before its one run, which passed every check): a provenance header,
  `SET local check_function_bodies = off;`, SQL74's sections A1-A7, B1-B4, C1-C7 (with the replay block) and A8 verbatim, its 33 +
  33 price-list rows included, in place of the generated statements (checked to cover them one for one; against the clean M63
  fingerprint no function is re-emitted unchanged; the five generated triggers equal the source's; `private.valid_pet_lines` comes
  before `pet_words_lines_check`, the only CHECK that calls a function; each restated price-list CHECK comes before its rows and each
  trigger after its function; the 36 dollar-quote delimiters intact), then the schema reload last. 1,393 lines, LF.
- **Replay.** A clean M01-M64 reset matched the source-applied fingerprint, audit, registry, gift row and price list byte for byte
  and added exactly M64 to history (64 entries). Lint passed; advisors equal the source-applied state's byte for byte (136 INFO, no
  WARN or ERROR); the new tables raise no `rls_enabled_no_policy` (each has its policy).
- **Tests.** Tasks 3-5 ran the source red and green (`pets`, `pet-reports`, `fox` and the affected files). "Ships M64"
  (`tests/db/pets.test.ts`) failed on the as-generated draft (`ships-as-generated.log`) and passed on the completion
  (`ships-completed.log`). On the clean M64 replay, the full `npm run test:db` passed 1,295 with 23 skipped in 82 files (919 s;
  the skipped file is the fake-PayPal Edge payments file, as in M63), with the Edge runtime settled and its start time unchanged
  (`full-db.log`). Vitest 5,513/5,513 (413 files); typecheck passed (`tsc-m64.log`).
- **Release order** (not executed here; each step needs Avi's go). 1. DB: M64 to production with `--db-url`, `--skip-vault` and
  `--agent no --output-format json`: the dry run must give `dryRun` true, `upToDate` false, exactly the M64 filename and empty
  `seeds` and `roles`; then `db push`, and read M64 back from linked history. 2. Edge, only after M64 is verified in linked history:
  `game-command` (`set-pet`, `report-pet`, `find-fox`, the shop read version 4 from `supporter_shop_v4`, and the three kinds in
  `RECEIPTED_KINDS`), `game-info` (the pets tab), `game-worker` (it bundles the changed `_shared/backend/database.ts`) and the three
  payment functions, `payment-checkout`, `payment-webhook` and `payment-reconcile`, which bundle `_shared/contracts/payments.ts` (it
  now knows the cats, the owl and the coats; M61's lesson: a payment function left on the older bundle answers `invalid` at
  checkout). `crossovers` and `season-pass` also bundle the changed contracts but use none of the changed parts (crossovers reads only
  `isPaymentUuid`), so they stay as they are. 3. Client: Pages, with the deployment proof. Create cat, owl or coat codes only after
  the 2.0.7 client is live. The 2.0.6 client keeps working on M64: `supporter_shop_v2` and `v3` hide the
  new items, `set_looks` answers its pets as before, and its look readers ignore `petCoat` and `petInCamp`. `public.owner_state`'s
  `looks` gains `petStays` and `pets` (each pet's name, lines and coat); the 2.0.6 client's owner reader (`ownerLooksOf`) keeps only
  the keys it knows, so both are ignored there. Locks (not measured for
  M64; from PostgreSQL's lock rules and M60's measurement), each held until the commit: ACCESS EXCLUSIVE on `public.gladiators` (the
  column and the restated pet check, which reads every row once), `private.entitlement_products`, `public.paid_catalog` and
  `private.game_info_audit` (each restated check reads every row once; all small), `public.activities` and `public.entitlements`
  (`drop trigger if exists` before each new trigger, as M60 measured on `item_instances`) and `public.owner_state` (the restated
  view); SHARE ROW EXCLUSIVE on the tables the new foreign keys reference (`public.operation_receipts`, `auth.users`). This list
  supersedes the "Locks:" note in SQL74's header (`supabase/sql/74-pets-fox.sql` lines 96-100), which gives the triggers on
  `public.activities` and `public.entitlements` SHARE ROW EXCLUSIVE: that is `create trigger` alone, and the `drop trigger if exists`
  before it takes ACCESS EXCLUSIVE. While held, every owner read, trip publication and payment step waits, and so do every receipted
  command (its receipt row in `public.operation_receipts`), sign-ups and sign-in writes (`auth.users`) and every world and visitor read
  (`public.gladiators` and `public.activities` are ACCESS EXCLUSIVE). M64 was not timed on a populated database, so push at a quiet
  minute: 20-60 minutes after a slot cutoff, with no open boundary; right before it, M28's `pg_stat_activity` query. After the push,
  the hosted access audit (`scripts/access-audit.sql`) must equal M63's plus exactly the 30 rows above, and `public.paid_catalog`
  must list the 33 new rows at sort 70-102.
- **Release notes for later** (Task 14). Under All pets on the Pets page, the cats' and the owl's cards say "New · $3.99" until the
  player owns them (`petCards` in `src/features/character/pet-editor.ts`); after a while that "New" reads stale, so drop it in a later
  patch. The Wiki text and the Future Updates marks wait
  in `docs/game-info/wiki-2.0.7-pending.md`, to apply after the 2.0.7 client is live. Phone picture memory of a trip with a pet:
  [release evidence](release-evidence.md#patch-207-picture-memory-of-a-trip-with-a-pet-at-360-px-2026-12-24).

## Gifts and notices in Admin messages (M63, patch 2.0.5), applied to production 2026-12-21

**Applied to production 2026-12-21 (21:01 Israel, 19:01 UTC; Avi's go: "Go, database at 21:00 (Recommended)").** The dry run named
only this file (no seeds, no roles), linked history read back with it (63 entries), and the hosted access audit matched the
local reference plus exactly the 9 rows below (1,223 hosted rows; 36 platform-default differences, no finding rows). The gift
row read back as planned (200 gold, 3 + 3 potions, full stamina, 21 Dec 00:00 to 5 Jan 00:00 UTC, gladiators made before
08:10 UTC, no claims yet). `game-command` v21 followed at 21:01 and the client at 21:13 (release 73c5d227). Evidence: parent
`logs/p206-release-205gift-20261221/`.

**Not yet applied to production.** Each release step needs Avi's go.

`20261221132241_gifts.sql` follows M62. It is generated from the whole of `supabase/sql/72-gifts.sql` (SHA-256
`13d32108455cde4b530bce2d58f385ed797470a336a21b79db9066e9a900288a`) and `supabase/sql/73-notice-messages.sql` (SHA-256
`ec752215dea6b023a61a0c5d1ecfc2dd41113e3169ffdf70035a927e4901b5a8`) (Avi, 2026-12-21, through the question form: a reusable gift
card, first used for the frozen day, and each Known bug or Fixed notice copied to Admin messages; design:
`docs/superpowers/specs/2026-12-21-gifts-design.md`). The sealed migration SHA-256 is
`8da0ffcad2c36b1d21b3b1aad38997fe5a8e2a732c1a69b31bdd49acbe06170d`. Evidence: parent `logs/gift-20261221/` (`task3/` for the red
and green source runs, `m63/` for the migration).

- **What changes.** `public.gifts` (one row per gift; its window, what it gives and who may claim) and `public.gift_claims` (one row
  per gladiator and gift), both with row security: the signed-in player has SELECT on both, through the `player_read` policy on
  gifts (exactly the rows `public.open_gifts` lists; the view is security invoker, so it reads the table with the player's rights)
  and `owner_read` on claims; the backend has SELECT on gifts and SELECT, INSERT on claims; no API role writes a gift. The
  security-invoker view `public.open_gifts` (SELECT for `authenticated`); `public.claim_gift` (EXECUTE for `service_role` only);
  the replay block restating `private.receipted_command_kinds` (`claim-gift`); the first gift row `frozen-day-2026-12` (200 gold,
  3 + 3 potions, full stamina; open 2026-12-21 00:00 to 2027-01-05 00:00 UTC; gladiators created before 2026-12-21 08:10 UTC;
  `on conflict (id) do nothing`). SQL73 restates `public.owner_notices` (a post also inserts one Admin message, and takes the
  revision row before it reads the clock) and `private.guard_team_reply` (the backend may also insert exactly a notice's Admin
  copy), their ACLs unchanged. No function is SECURITY DEFINER. No new trigger; no CHECK calls a function.
- **Generation.** The labelled stack was reset to M62; fingerprint (3,163 lines), audit (1,250 rows), history (62) and registry
  (13) matched M62's replay byte for byte (`source-reset`). SQL72, then SQL73, applied once each through the psql fallback (exit 0);
  the source-applied state (`source-clean`: fingerprint 3,212, audit 1,259) added exactly 9 audit rows (`claim_gift` EXECUTE for
  `service_role`; the `owner_read` and `player_read` policies; SELECT on `gift_claims`, `gifts` and `open_gifts` for
  `authenticated`; INSERT and SELECT on `gift_claims` and SELECT on `gifts` for `service_role`); the changed functions are exactly
  `claim_gift` (new), `owner_notices`, `guard_team_reply` and `receipted_command_kinds`; registry and history did not change;
  source lint passed; advisors were M62's plus one INFO `unused_index` (`gift_claims_gladiator_idx`). CLI 2.120.0 ran `db pull
  gifts --local --schema public,private --diff-engine pg-delta --yes` (13:22:39 to 13:22:48 UTC, image list kept, unchanged from
  M62's). The draft (338 lines, 38 statements) created both tables with their checks, re-created the three relations' ACLs from
  Supabase's default privileges, added the foreign keys after the functions, emitted the four function bodies (character for
  character the sources') with ACL statements only for `claim_gift`, and had no gift row (the generator emits no data) and no
  reload. A `gifts.txt` capture (every `public.gifts` row in full) was added to the M62 capture, because the fingerprint holds no
  data.
- **Completion** (`complete-m63.mjs`, hashed before its one run, which passed every check): a provenance header,
  `SET local check_function_bodies = off;`, SQL72's sections 1-6 verbatim (the gift row included), SQL73's sections 1-2 verbatim,
  in place of the generated statements (checked to cover them one for one; against the clean M62 fingerprint no function is
  re-emitted unchanged; the eight dollar-quote delimiters intact), then the schema reload last. 325 lines, LF.
- **Replay.** A clean M01-M63 reset matched the source-applied fingerprint, audit, registry and gift row byte for byte and added
  exactly M63 to history (63 entries). Lint passed; advisors equal the source-applied state's (133 INFO, no WARN or ERROR); the
  new tables raise no `rls_enabled_no_policy`.
- **Tests.** The Task 3 source runs: red before SQL72/73, then 203/203 focused (gifts, bug-notices, messages, feedback,
  access-matrix, economy, action-cap, capacity, welcome-gift). On the clean M63 replay, the full `npm run test:db` passed 1,248 with 23 skipped in 79 files
  (932 s; the skipped file is the fake-PayPal Edge payments file, as in M62), with the Edge runtime settled and its start time
  unchanged (`full-db.log`). Vitest 5,227/5,227 (391 files); typecheck passed (`tsc-m63.log`).
- **Release order** (not executed here; each step needs Avi's go). 1. DB: M63 to production with `--db-url`, `--skip-vault` and
  `--agent no --output-format json`: the dry run must give `dryRun` true, `upToDate` false, exactly the M63 filename and empty
  `seeds` and `roles`; then `db push`, and read M63 back from linked history. 2. Edge, only after M63 is verified in linked
  history: `game-command` (it sends `claim-gift` to `public.claim_gift` and counts it in `RECEIPTED_KINDS`). 3. Client: Pages, with
  the deployment proof. Before M63 the client's `open_gifts` read fails and shows no card, and `claim-gift` has no function to
  call. Notices need no Edge or client change: after M63 each post also lists under Messages › Admin messages. Push 20-60 minutes
  after a slot cutoff, with no open boundary. After the push, the hosted access audit (`scripts/access-audit.sql`) must equal
  M62's plus exactly the 9 rows above, and `public.gifts` must hold the one `frozen-day-2026-12` row.

## Season close under older rules (M62, the 2.0.4 hotfix), applied to production 2026-12-21

**Applied to production 2026-12-21 (10:09 Israel, 08:09 UTC; Avi's go: "Yes, push when it passes (Recommended)").** The dry run
named only this file, linked history read back with it, and the hosted access audit equals M61's (1,214 rows; the 36 local-only
rows are the platform's default grants). Release `84f3f551` (database only; the client assets are unchanged).

`20261221075035_season_close.sql` follows M61. It is generated from the whole of `supabase/sql/71-season-close.sql` (SHA-256
`d0a03b713eb8353998c59dc6fb4e9f63df137e6694e3bf9befaef3e57e1bddc5`); the sealed migration SHA-256 is
`556e01e5c7daa014e9b2172ec4bbd4df8e9427191dda7c16e3fcc59b12f0c1bd`. Evidence: parent `logs/p206-season-fix-20261221/` (the red
and green runs, `m62/`) and the release kit `logs/p206-release-seasonfix-20261221/` (RUNBOOK.md, go-times.txt, catchup-watch.log).

- **What broke.** Season 1 opened under rules v2 (four leagues). The 2.0 switch to v4 added Platinum and Diamond during that
  season, so its close at boundary 374533 (20 Dec 09:20 UTC) found ratings in leagues `private.season_prizes('v2', …)` did not
  know. The close raised P0001, the coordinator retried every minute, and no slot was published for about 23 hours.
- **Fix.** A v2 season pays Platinum and Diamond Gold's table, as v3 and v4 do. Unknown versions and leagues still refuse.
- **Tests.** The new season cases failed first (3 of 45) and passed after the source (112 of 112 focused). Clean M01-M62
  replay: schema fingerprint (3,163 lines), access audit and function registry byte-equal to the source-applied capture; lint
  passed. Full `npm run test:db`: 1,229 passed, 23 skipped (78 files), with the Edge runtime settled and unchanged.
- **After the push.** Season 1 closed with 6 awards and season 2 opened under v4 at the next tick; the coordinator then played
  the missed slots in order (about one slot every 10 minutes).
- **Lesson.** A season that opens under older rules can outlive a rules switch. Any lookup keyed by the season's rules version
  must cover every league or value the newer rules can add while the season is open; test a close across a switch.

## Weapon skins and dyes (M61, patch 2.0.4), applied to production 2026-12-18

**Applied to production 2026-12-18 (21:03 Israel, 19:03 UTC; Avi's go), after M60.** The dry run named only this file, linked history read back with it, and the hosted access audit matched the local reference plus exactly the 19 rows below (1,214 hosted rows). The Edge functions followed at 21:18 and the client at about 23:18 (release f109539d). Evidence: parent `logs/p206-release-204-20261218/`.

`20261217165847_weapon_skins_dyes.sql` follows M60. It is generated from the whole of `supabase/sql/70-weapon-skins-dyes.sql` (SHA-256
`8e978493b0301f860de1575881f2683274cf90db130d6d2ffed079a2f5d94223`) (Avi, 2026-12-16: a dye is used when the player chooses and lasts
30 days, the same color again adds 30 days; 2026-12-17: "Armor and weapon"; the build design approved 2026-12-17: "Approve it"). The
sealed migration SHA-256 is `27d4ec6a4096f25a2dcf894597603aac1a35880cd7ddad1dadb3eb9044006439`. Evidence: in parent
`logs/p206-skins-dyes-20261217/m61/`.

- **What changes.** `public.dye_stock` (one row per dye unit; its origin is exactly one of a PayPal order, a code's redemption or a
  buy-dye receipt; unused, then used once or revoked once, which the BEFORE UPDATE OR DELETE trigger `guard_dye_stock` enforces: never
  deleted, identity and origin fixed) and `public.dye_colors` (one row per color an account has used, with its end), both with row
  security, an `owner_read` policy and column SELECT for the signed-in owner (the columns `public.owner_state` reads), and INSERT,
  SELECT and UPDATE for `service_role`; five `public.gladiators` columns (`look_weapon_skin`, `look_armor_dye` and `look_weapon_dye`
  with their checks, `look_show_weapon` and `look_show_shield` off by default); the price list: 12 weapon skins at 249, 11 dyes at 99
  or 200 renown and 4 packs of 3 at 199 (27 `private.entitlement_products` and 27 `public.paid_catalog` rows), with
  `entitlement_products_check`, `paid_catalog_product_check` and `entitlements_skin_source_check` restated and
  `entitlements_no_dye_check` new; `private.clear_revoked_weapon_skin` and its trigger; `private.dye_pack_colors`,
  `private.grant_dyes`, `public.buy_dye`, `public.use_dye` (time sampled after its four locks) and `public.supporter_shop_v3`, each
  EXECUTE for `service_role` only; the replay block restating `private.project_changed_character`, `private.project_character`,
  `public.set_looks`, `public.owner_state` (create or replace, its grants kept), `public.apply_payment_outcome`,
  `public.redeem_coupon`, `public.supporter_shop_v2` (now hides the new items from the 2.0.3 client) and
  `private.receipted_command_kinds` (`buy-dye`, `use-dye`); and the deferred constraint trigger `project_dye_colors` on
  `public.dye_colors`. No function is SECURITY DEFINER. No data step: the new columns take their defaults.
- **Generation.** The labelled stack was reset to M60; fingerprint (3,094 lines), audit (1,231 rows), history (60) and registry (13)
  matched M60's replay and final captures byte for byte (`source-reset`). SQL70 applied once through the psql fallback (exit 0); the
  source-applied state (`source-clean`: fingerprint 3,163, audit 1,250) added exactly 19 audit rows (six column SELECTs for
  `authenticated`, five `service_role` EXECUTEs, the two `owner_read` policies and six `service_role` table grants); registry and
  history did not change; source lint passed. CLI 2.120.0 ran `db pull weapon_skins_dyes --local --schema public,private
  --diff-engine pg-delta --yes` (16:58:46 to 16:58:54 UTC, image list kept). The draft (1,255 lines, 104 statements) dropped and
  re-created `owner_state` with its grants restated, dropped the three restated price-list constraints first and added them back
  after the functions, re-created the two tables' ACLs from Supabase's default privileges, and had no catalog rows (the generator
  emits no data) and no reload. The M60 Node steps ran again (copied and hashed first, `copied-from.txt`), with `catalog.mjs` added:
  every `paid_catalog` and `entitlement_products` row, which the fingerprint does not cover (its run 1 stopped on its own ORDER BY
  and wrote nothing).
- **Completion** (`complete-m61.mjs`, hashed before its one run): a provenance header, `SET local check_function_bodies = off;`,
  SQL70's sections 1-8 verbatim in place of the generated statements (checked to cover them one for one; the fourteen generated
  bodies equal the source's character for character; against the clean M60 fingerprint the functions it emits are exactly seven new
  and seven changed, so none is re-emitted unchanged; each trigger follows its function and no CHECK calls a function; the 28
  dollar-quote delimiters intact), then the schema reload last. 1,065 lines, LF.
- **Replay.** Two clean M01-M61 resets each matched the source-applied fingerprint, audit, registry and price list byte for byte and
  added exactly M61 to history (61 entries). Lint passed; advisors equal M60's plus three INFO `unused_index` lines for the new
  `dye_stock` indexes (132 INFO, no WARN or ERROR); the new tables raise no `rls_enabled_no_policy` (each has its policy).
- **Populated proof** (`populated.mjs`; run 1 stopped on its own miscount after the seed, before any lock probe or migration): on an
  M60 reset holding three fighters (A owns and wears a paid skin and the camp dog and has a pending skin order; B redeemed a
  bag-slots code, beside an unredeemed skin code; C's paid skin was refunded), `supabase migration up --local` (the push's code
  path) applied M61 (exit 0, history 61). Every seeded row (gladiators, entitlements, orders and their PayPal records, codes,
  redemptions, public actors and profiles) and `supporter_shop_v2` read the same; each gladiator adds only the five look columns at
  their defaults; each owner state adds only `weaponSkin` null, `showWeapon` and `showShield` false and `dyes`
  `{unused:{},running:{}}`; `supporter_shop_v3` lists v2's catalog plus the 27 new items (`populated-after.txt`). The public actors
  and profiles gain `weaponSkin`, `showWeapon` and `showShield` at their next projection (the contracts make them optional).
- **Tests.** The `use_dye` lock regression now proves the contender waited: `use_dye` is seen in `pg_stat_activity` waiting on the
  held color lock before the color's end and still waiting after it; with the call delayed past the end it fails (`lock-red.log`),
  restored the file passed 22/22 (`lock-green.log`). "Ships M61" (`tests/db/weapon-skins-dyes.test.ts`) failed before M61
  (`ships-red.log`) and on the as-generated draft (`ships-as-generated.log`) and passed on the completion (`ships-completed.log`). On
  a clean M61 reset, the full `npm run test:db` passed 1,228 in 77 files (1,036 s) with the Edge runtime settled and unchanged (`full-db.log`); its 23 skipped cases, the
  fake-PayPal Edge payments file, then passed 23/23 with `CLOUDIATOR_EDGE_ENV=.env.edge.fake.local` (`payments-edge-fake.log`), Edge
  unchanged. Vitest 4,882/4,882.
- **Release order** (not executed here; each step needs Avi's go). 1. DB: M60 in linked history first (its record), then M61 to
  production with `--db-url`, `--skip-vault` and `--agent no --output-format json`: the dry run must give `dryRun` true, `upToDate`
  false, exactly the M61 filename and empty `seeds` and `roles`; then `db push`, and read M61 back from linked history. 2. Edge, only
  after M61 is verified in linked history: deploy all four functions together, `game-command`, `payment-checkout`, `payment-webhook`
  and `payment-reconcile`, as M49 did. `game-command` sends `buy-dye`, `use-dye` and the new look keys and reads `supporter_shop_v3`.
  The three payment functions bundle `_shared/contracts/payments.ts`: `isSku` gates `parseCheckoutRequest` and PayPal order creation
  (`_shared/backend/paypal.ts`), and `skuName` names the PayPal item. A payment function left on the 2.0.3 bundle does not know the
  new items, so every weapon skin, dye and pack would answer `invalid` at checkout (found by the final review, 18 Dec). Post-deploy
  check, never a live charge: on staging (PayPal sandbox, the same function commit) or the local fake stack, one checkout `create`
  for a weapon skin (for example `weapon-skin:firebird-sword`) and one for a dye (`dye:gold`) must each return an order with its
  approval link, not `invalid`; leave both unapproved. `scripts/sandbox-purchase.mjs buy` does not take these items yet: extend it,
  or send the same `{ action: 'create', sku }` request it sends. 3. Client: Pages, with the deployment proof. 4. At release, take
  skins and dyes out of the Future Updates entry and publish the Wiki text. **Never deploy these functions before M61 is verified
  in linked history**: before M61, `buy_dye`, `use_dye` and `supporter_shop_v3` do not exist, `set_looks` refuses the new keys and
  the catalog has no rows for the new items. The 2.0.3 client keeps working on M61: `supporter_shop_v2` hides the new items and its look
  readers ignore keys they do not know. Locks, measured on the populated M60 reset in a rolled-back transaction
  (`locks-m60-state.txt`): ACCESS EXCLUSIVE on `public.gladiators` (the five columns; the new checks read every row once),
  `public.entitlements`, `private.entitlement_products` and `public.paid_catalog` (the restated constraints, each reading every row
  once; all three are small) and `public.owner_state` (the restated view); SHARE ROW EXCLUSIVE on `auth.users`,
  `public.payment_orders` and `private.coupon_redemptions` (the new tables' foreign keys); ACCESS SHARE on the relations the view and
  functions read. While held, every owner read, look change and payment step waits. Push 20-60 minutes after a slot cutoff, outside
  Wednesday and Saturday 17:20-20:00 UTC, with no open boundary; right before it, M28's `pg_stat_activity` query. After the push,
  the hosted access audit (`scripts/access-audit.sql`) must equal M60's plus exactly the 19 rows above.
- **Phone memory inputs** (for the phone memory check planned before 2.0.4; measured, not judged). The pets art sheet grows to
  3584×3584 (about 49 MiB decoded as RGBA, about 51 MB), loaded only when a look draws from it (a weapon skin, an eyes copy, dye
  boots or a pet); a sleeper puts a weapon skin away, so the home room does not load it for a gladiator asleep there (final review
  F3, 18 Dec; the camp draws each gladiator awake and asleep from one set of sprites, so it still loads it for a worn skin).
  `pets.json` is 761,814 bytes raw (22,622 gzip) and statically imported: the client's JS chunks grew from 6,816,374 to 7,708,430
  bytes raw (+892,056; the chunk holding the pets data is 2,185,756). Each dyed layer and color is one
  generated 576×512 texture, shared by everyone drawing that layer in that color and freed when the last one lets go. It was about
  3.4 MiB (its 1.125 MiB canvas, Phaser's 1.125 MiB CPU copy of the pixels and the 1.125 MiB GPU upload); since 18 Dec the CPU
  copy is dropped after the upload, so about 2.25 MiB. A fully dyed level-10 kit uses 7 (helmet, crest, armor, accent, dye boots,
  shield, sword), a spear, hood and light armor kit 4. Before the cap, a busy fixture camp of 43 players with 16 dyed in four kits
  and varied colors held **77** textures, one per distinct layer and color (desktop and 360 px alike), about 260 MiB. **Cap (final
  review F2, 18 Dec): at most 24 distinct dyed textures a Phaser game** (`DYED_TEXTURE_CAP` in `src/game/dye-textures.ts`); past it
  a layer draws as it would undyed (its atlas and usual tint), and a texture released by its last holder frees its slot for a new
  pair (a layer already drawn undyed stays so until its gladiator is drawn again). Worst case 24 × 3.4 MiB, about 82 MiB, as first
  measured; about 54 MiB with the CPU copy dropped. The camp keeps running under a replay, trip or dungeon, each its own game with
  its own cap, so with one open the worst case is twice that (a replay or party draws far fewer pairs). The busy camp now holds
  exactly 24 (`dyeTextureCount()`, browser case 12 in `tests/browser/weapon-skins-dyes.spec.ts`); a dyed gladiator who leaves frees
  his, and the count is back at 0 when no dyed gladiator is left.

## Level 17 armor (M60, patch 2.0.4), applied to production 2026-12-18

**Applied to production 2026-12-18 (21:02 Israel, 19:02 UTC; Avi's go), first of the two.** The dry run named only this file, linked history read back with it, the hosted access audit matched the local reference (1,195 hosted rows) and the armor read back as 12.5 and 4.25. Evidence: parent `logs/p206-release-204-20261218/`.

`20261217052112_level_17_armor.sql` follows M59. It is generated from the whole of `supabase/sql/69-level-17-armor.sql` (SHA-256
`820da3d2cf2f6e799617750a54523e5e9cc04459ecd823da6e1774b75b649b89`) (Avi, 2026-12-16: "make sure level 30 is better. check for all
items"; in the question form "Next update" and "12.5 and 4.25", owned pieces too). The sealed migration SHA-256 is
`bd72abaf571a55fa6d5c7c17a171fb19b7257e21a140fe56a219f0068b789503`. Evidence: in parent `logs/p206-level17-20261217/`.

- **What changes.** The same five steps as SQL67 (M58), for two pieces: `private.pve30_item_templates` gives Sluiceplate 12.5 and
  Mooring Boots 4.25 Common armor (they had the level 10 Heavy armor's 12 and Heavy boots' 4); `private.pve30_item_matches` accepts
  the original and the raised values (the level 30 originals stay valid too); `private.level_17_armor` (EXECUTE for `service_role`
  only) and the BEFORE INSERT trigger `raise_level_17_armor` (its function callable by no API role) store a late grant of the
  original armor raised; the data step raises every owned piece that still has its original armor once (Uncommon 14.38 and 4.89,
  Rare 16.25 and 5.53), worn pieces too, with `guard_inventory_item` and `guard_reserved_item` off for that one statement and
  `project_changed_character` run immediately before they come back on. No function is SECURITY DEFINER. The Arena is unchanged
  (it fights level 17 pieces with level 10 stats). A unit test now pins that every armor line rises with each level.
- **Generation.** The labelled stack was reset to M59; fingerprint (3,090 lines), audit (1,230 rows), history (59) and registry (13)
  matched M59's replay byte for byte (`source-reset`). SQL69 applied once through the psql fallback (exit 0); the source-applied
  state (`source-clean`: fingerprint 3,094, audit 1,231) added exactly the one grant `private.level_17_armor` to `service_role`;
  registry and history did not change; source lint passed. CLI 2.120.0 ran `db pull level_17_armor --local --schema
  public,private --diff-engine pg-delta --yes` (05:21:10 to 05:21:19 UTC, image list kept). The draft (112 lines) revoked nothing
  from `anon` and `authenticated` beyond `PUBLIC`, and had no data step.
- **Completion** (`complete-m60.mjs`, hashed before its run): a provenance header, `SET local check_function_bodies = off;`,
  SQL69's sections 1-5 verbatim in place of the generated statements (checked to cover them one for one; the four generated
  bodies equal the source's character for character), its data step included, then the schema reload last. 111 lines, LF.
- **Replay.** Two clean M01-M60 resets each matched the source-applied fingerprint, audit and registry byte for byte and added
  exactly M60 to history (60 entries). Lint passed; advisors equal M59's (129 INFO, no WARN or ERROR).
- **Populated proof** (`populated.mjs`): on an M59 reset holding a level 17 fighter with a worn Sluiceplate (Rare 15.6), Mooring
  Boots (Uncommon 4.6), a Sluiceplate (Common 12) and a Cistern Helm (Rare 8.45), `supabase migration up --local` (the push's code
  path) applied M60 (exit 0, history 60): armor 16.25, 4.89, 12.5 and 8.45, the plate still worn, every other field unchanged, both
  guards and both raise triggers enabled (`populated-after.txt`).
- **Tests.** "Ships M60" (`tests/db/pve30.test.ts`) failed on the as-generated draft (`ships-as-generated.log`) and passed on the
  completion (`ships-completed.log`). The level 17 cases failed before SQL69 (`db-red.log`), and the armor-line unit test failed on
  exactly the two pieces (`unit-red-2.log`). On a clean M60 reset, pve30, access-matrix, economy, bug-notices, game-info,
  owner-codes and projections passed 216/216 with the Edge runtime settled and unchanged (`green-db-replay.log`).
- **Release** (each step needs Avi's go). Push M60 first (`db push --dry-run --skip-vault --agent no --output-format json` must
  list exactly M60, then `db push --skip-vault`; verify it in linked history), then `game-worker` and `game-command` (they grant
  items and bundle the armor catalog), then the client. **Never deploy `game-worker` or `game-command` before M60 is verified in
  linked history**: before M60 the database accepts only the old level 17 armor, so the first new Sluiceplate or Mooring Boots drop
  would fail `settle_expedition` (the 4 Dec failure, see [release evidence](release-evidence.md)). Before that deploy, check on the
  hosted database that `private.pve30_item_templates()` lists Sluiceplate 12.5 and Mooring Boots 4.25 at Common. Locks, measured
  on the populated M59 reset in a rolled-back transaction (`locks-m59-state.txt`): the same as M58's, ACCESS EXCLUSIVE on
  `public.item_instances` (from `drop trigger if exists raise_level_17_armor`), SHARE ROW EXCLUSIVE from the guard pause, and the
  data step's ROW EXCLUSIVE on `item_instances` and, through `project_changed_character`, on the changed fighters' projections.
  Push outside a boundary, 20-60 minutes after a slot cutoff. After the push, the hosted access audit must equal M59's plus exactly
  the one row above.

## The Potions place (M59, patch 2.0.3), verified locally only

`20261211175950_potions_place.sql` follows M58. It is generated from the whole of `supabase/sql/68-potions-place.sql` (SHA-256
`729bdeae13bdda56b3014c78a5752e95accef34a6812c04dfa33d3c5e1cb8ece`) (Avi, 2026-12-08: "one place to mange potions for stamina and
health, auto consume for both"; the mockup approved 2026-12-11: "Looks good", "Own Potions section", "From next activity"). The sealed
migration SHA-256 is `bfcbf4cbd5ccdb42d14277df399feb9a1cfc0523e0651840b580eb284dbbb01d`. Evidence: in parent
`logs/potions-place-20261211/m59/`.

- **What changes.** The columns `public.gladiators.auto_stamina_potions` (boolean, default off) and
  `public.activities.stamina_potions_drunk` (0-2, default 0, with its check); `private.boundary_rest_and_cost` (the rest reason and
  stamina cost of one activity, shared by phases 5 and 6), `private.boundary_check_stamina` restated on it,
  `private.boundary_stamina_drink` (the fewest potions, 1 else 2, that cover the cost, within 2 a game day) and
  `private.boundary_snapshot` restated so that a human gladiator with the switch on drinks before the frozen snapshot;
  `public.owner_state` restated with `autoStaminaPotions` (create or replace, its grants kept); `public.set_auto_stamina_potions`;
  `private.receipted_command_kinds` restated with `set-auto-stamina-potions`. Each new function is for `service_role` alone. No
  function is SECURITY DEFINER. No data step: the columns take their defaults.
- **Generation.** The labelled stack was reset to M58; fingerprint, audit, history and registry matched M58's final capture byte
  for byte (`source-reset`). SQL68 applied once through the psql fallback (exit 0); the source-applied state (`source-clean`:
  fingerprint 3,090, audit 1,230) added exactly the three `service_role` EXECUTE rows to the audit; registry and history did not
  change; source lint passed. CLI 2.120.0 ran `db pull potions_place --local --schema public,private --diff-engine pg-delta --yes`
  (17:59:48 to 17:59:57 UTC). The draft (483 lines) dropped and re-created `owner_state` with its grants restated and had no data
  step. The M58 Node steps ran again (copied and hashed first, `copied-from.txt`).
- **Completion** (`complete-m59.mjs`, hashed before its one run): a provenance header, `SET local check_function_bodies = off;`,
  SQL68's sections 1-7 verbatim in place of the generated statements (checked to cover them one for one; the six generated bodies
  equal the source's character for character; no `drop view`), then the schema reload last. 378 lines, LF.
- **Replay.** Two clean M01-M59 resets each matched the source-applied fingerprint, audit and registry byte for byte and added
  exactly M59 to history (59 entries). Lint passed; advisors equal M58's (129 INFO, no WARN or ERROR).
- **Populated proof** (`populated.mjs`, then `populated-continue.mjs` and `-2`): on an M58 reset with a world at slot 300 (one fighter
  who played it, two who start at 301), `supabase migration up --local` applied M59 (exit 0, history 59, row counts unchanged); the
  audit, registry and history then equal the clean replay's, and the fingerprint too but for the rules versions v3/v4 that the seed's
  `resetWorld` deleted before the migration. The old row read 0 and every switch off; with the tired fighter's switch on (5
  stamina, 3 potions), slot 301 drank one and trained, and the fresh fighter drank none (`populated-after2.txt`).
- **Tests.** "Ships M59" (`tests/db/auto-stamina-potions.test.ts`) failed on the as-generated draft (`ships-as-generated.log`). On the
  M59 replay the first run of the affected files failed 2 cases: `tests/db/economy.test.ts`'s `reapplyEconomy()` closed its chain with
  SQL64's `receipted_command_kinds`, which drops `set-auto-stamina-potions`; it now closes with SQL68's (`economy-fix-green.log`).
  Then auto-stamina-potions, potions, health-potions, economy, activities, tournaments, access-matrix, action-cap, parties, raids,
  hard-mode, rotations, bug-notices, visitor-access and owner-codes passed 313/313 with the Edge runtime settled and unchanged
  (`green-db-replay-2.log`); the raids and rotations SQL scans passed 5/5.
- **Release** (each step needs Avi's go). Push M58, then M59 (`db push --dry-run --skip-vault --agent no --output-format json` lists
  exactly the approved migrations; verify them in linked history), then `game-command` (v19, the new command), then the client. The
  client must not ship before M59: its Notifications and Results reads select `activities.stamina_potions_drunk`. The live client keeps
  working on M59 (it spreads `owner_state`, so the new key is harmless). Locks, measured on the populated M58 reset in a rolled-back
  transaction (`locks-m58-state.txt`): ACCESS EXCLUSIVE on `public.activities` (the new column, and its check scans every row),
  `public.gladiators` (the new column) and `public.owner_state` (the restated view); ACCESS SHARE on 25 relations the restated view
  and functions read. While held, every owner read and boundary step waits. Push 20-60 minutes after a slot cutoff, outside Wednesday
  and Saturday 17:20-20:00 UTC, with no open boundary; right before it, M28's `pg_stat_activity` query. After the push, the hosted
  access audit (`scripts/access-audit.sql`) must equal M58's plus exactly the three rows above.

## Bug and fix notices, level 30 armor (M58, patch 2.0.3), verified locally only

`20261211122512_bug_notices.sql` follows M57. It is generated from the whole of `supabase/sql/66-bug-notices.sql` (SHA-256
`10e111d6395ab0e2c4555b81a6a05b67e4f05bd48087e3140d9371e1fdf26d3a`) and `supabase/sql/67-level-30-armor.sql` (SHA-256
`d3f1ab1ef589f835ec10317080bdd4a730e2e44aeacf15d23dc86101c7386c61`), one push instead of two (Avi, 2026-12-04: "I want the player
to feel involved with the bugs and fixes"; 2026-12-11: "the level 30 shield has the same stats as the level 27, should be better",
then "skip questions for now. do recommendations"). The sealed migration SHA-256 is
`e92623e01d821a0da8e786c49bd78f0932aae237b0331e0bbdbe95816e064f8a`. Evidence: in parent `logs/p205-m58-20261211/`.

- **What changes.** Notices: the backend-only table `private.game_notices` (kind `bug` or `fixed`, a one-line body of 1-140
  characters, start, end and End-now times, the author, `on delete set null`), row security with policy `backend_only` for
  `service_role`, which alone reads, inserts and updates it; the column `public.world_revision_state.notices` (a JSON array, `[]`),
  kept by the statement trigger `mirror_game_notices` as the 3 newest live notices; `public.world_revision` restated from SQL21 with
  the notices still live at the read; `public.owner_notices(actor_id, mcp, input)` (list, post, end; editors only, never the MCP
  credential; 3 live, 20 posted a UTC day) for `service_role` alone. Armor: `private.pve30_item_templates` gives Summit Shield 9.5,
  Summit Plate 15 and Crest Boots 5.5 Common armor; `private.pve30_item_matches` accepts the original and the raised values;
  `private.level_30_armor` and the BEFORE INSERT trigger `raise_level_30_armor` store a late grant of the original armor raised; the
  data step raises every owned piece that still has its original armor once (Uncommon x1.15, Rare x1.30), worn pieces too, with
  `guard_inventory_item` and `guard_reserved_item` off for that one statement and `project_changed_character` run immediately
  before they come back on. No function is SECURITY DEFINER. The Arena is unchanged (it fights level 30 pieces with level 10 stats).
- **Generation.** The labelled stack was reset to M57; fingerprint (3,053 lines), audit (1,220 rows), history (57) and registry (13)
  matched the M57 baseline byte for byte (`source-reset`). SQL66 and SQL67 applied once each through the psql fallback (exit 0);
  the source-applied state (`source-clean`: fingerprint 3,084, audit 1,227) added exactly the seven grants and the policy to the
  audit; registry and history did not change; source lint passed. CLI 2.120.0 ran `db pull bug_notices --local --schema
  public,private --diff-engine pg-delta --yes` (12:25:11 to 12:25:20 UTC, image list kept). The draft (323 lines) dropped and
  re-created `world_revision`, revoked nothing from the client roles on the table or `mirror_game_notices` beyond `PUBLIC`, and had
  no data step. The M57 Node steps ran again (copied and hashed first, `copied-from.txt`; `settle-edge.mjs`'s import path fixed).
- **Completion** (`complete-m58.mjs`, hashed before each run; run 1 stopped on its own over-strict check and wrote nothing): a
  provenance header, `SET local check_function_bodies = off;`, SQL66's sections 1-4 and SQL67's sections 1-5 verbatim in place of
  the generated statements (checked to cover them one for one; the seven generated bodies equal the sources' character for
  character), SQL67's data step included, then the schema reload last. 262 lines, LF.
- **Replay.** Two clean M01-M58 resets each matched the source-applied fingerprint, audit and registry byte for byte and added
  exactly M58 to history (58 entries). Lint passed; advisors equal M57's plus three INFO `unused_index` lines for the new table's
  indexes (129 INFO, no WARN or ERROR).
- **Populated proof** (`populated.mjs`): on an M57 reset holding a level 30 fighter with a worn Summit Plate (Rare 18.2), Crest
  Boots (Uncommon 5.75), a Summit Shield (Common 9) and a level 27 Bastion Shield (Rare 11.7), `supabase migration up --local`
  (the push's code path) applied M58 (exit 0, history 58): armor 19.5, 6.33, 9.5 and 11.7, the plate still worn, every other field
  unchanged, both guards and the new trigger enabled (`populated-after.txt`).
- **Tests.** "Ships M58" (`tests/db/bug-notices.test.ts`) failed on the as-generated draft (`ships-as-generated.log`) and passed
  on the completion (`ships-completed.log`). On the M58 replay, bug-notices, pve30, access-matrix, economy, game-info, owner-codes
  and projections passed 212/212 with the Edge runtime settled and unchanged (`green-db-replay.log`).
- **Release** (each step needs Avi's go). Push M58 first (`db push --dry-run --skip-vault --agent no --output-format json` must
  list exactly M58, then `db push --skip-vault`; verify it in linked history), then the Edge functions (`game-info` for the Notices
  tab, and `game-worker` and `game-command`, which grant items and bundle the armor catalog, so new level 30 armor is made with
  the new numbers; after M58 the database accepts both values and raises the old one, so this order is safe), then the client.
  **Never deploy `game-worker` or `game-command` before M58 is verified in linked history**, not even together with `game-info`:
  before M58 the database accepts only the old level 30 armor, so the first new Summit Shield, Summit Plate or Crest Boots drop
  fails `settle_expedition`, the job stops as `execution-failed`, and every player's commands wait for an operator (the 4 Dec
  failure, see [release evidence](release-evidence.md)). Before that deploy, check on the hosted database that
  `private.pve30_item_templates()` lists the new numbers (Summit Shield 9.5, Summit Plate 15, Crest Boots 5.5 at Common). Locks, measured on the populated M57 reset in a rolled-back
  transaction (`locks-m57-state.txt`): ACCESS EXCLUSIVE on `public.item_instances` (from `drop trigger if exists
  raise_level_30_armor`, taken even though the trigger does not exist yet), `public.world_revision_state` (the new column and its
  check) and `public.world_revision` (the restated view); SHARE ROW EXCLUSIVE on `auth.users` (the author key); the data step's
  update holds ROW EXCLUSIVE on `item_instances` and, through `project_changed_character`, on the changed fighters' projections
  (`arena_standings`, `public_profiles`, `recent_results`, `world_actors`), all until the commit. While held, every item read and
  write and the 30-second revision read wait. The data step reads all of `item_instances` once. Push 20-60 minutes after a slot
  cutoff, outside Wednesday and Saturday 17:20-20:00 UTC, with no open boundary; right before it, M28's `pg_stat_activity` query
  (no transaction older than a few seconds, or a `lock_timeout` on the push's session). After the push, the hosted access audit
  (`scripts/access-audit.sql`) must equal M57's plus exactly the seven rows above.

## Codes for the season rewards (M57, patch 2.0.3), deployed 2026-12-10

`20261210122330_codes_season_rewards.sql` follows M56. It is generated from the whole of `supabase/sql/65-codes-season-rewards.sql`
(SHA-256 `914a50df147ca24fabfdf496e01ca65037f2774c2ce3f16cabad5472a82c06da`) (Avi, 2026-12-10: "should be able to generate
everythin, lilke the dear it self"; through the question form, the Codes tab mockup "Approve, build it"). The sealed migration SHA-256
is `ce6f9f35341b4f617e93604beb4a15035007ac6947380a96b0ca803841aaf579`. Evidence: in parent `logs/p205-m57-20261210/`.

- **What changes.** `private.coupons.sku` references `private.entitlement_products(sku)` (`coupons_sku_product_fk`) in place of
  `public.paid_catalog(sku)` (`coupons_sku_fkey`), so a code can hold any product. `entitlements_season_origin_check` accepts source
  `coupon` beside `season-pass` for the six season rewards (Oak, Pine and Ember banners, Ember hound, Christmas deer, Winter
  Supporter); such a grant has no access SKU, so a pass refund never takes it. `public.redeem_coupon` also writes the Winter Supporter
  title row once (source `season-pass`, which the owner read knows). `public.season_pass_command` claims a reward the player already
  owns without a second grant. `public.owner_codes` lists the six rewards after the shop's items (`onSale` false, `pickable` true) and
  makes codes for them. No new table, no data, ACLs unchanged.
- **Generation.** The labelled stack was reset to M56; fingerprint (3,053 lines), audit (1,220 rows), history (56) and registry (13)
  matched the sealed M56 `replay2` files byte for byte. SQL65 applied once through the psql fallback (exit 0; a first attempt stopped
  on a syntax error and rolled back, `apply-source.log`). On a second clean M56 reset (`baseline2`), the source-applied state changed
  in exactly the three function bodies, the check and the key; audit, registry and history did not change; source lint passed. CLI
  2.120.0 ran `db pull codes_season_rewards --local --schema public,private --diff-engine pg-delta --yes` (12:23:29 to 12:23:37 UTC,
  image list unchanged). The draft (353 lines): drop and re-add of the key and the check, the three functions, no ACL statements.
  The M56 Node steps ran again (`steps.mjs` and helpers, copied and hashed first, `copied-from.txt`).
- **Completion** (`complete-m57.mjs`, hashed before its run): a provenance header, `SET local check_function_bodies = off;`, the
  source's sections 1-5 verbatim in place of the generated statements (checked to cover them one for one; the three generated bodies
  equal the source's character for character), then the schema reload last. 363 lines, LF.
- **Replay.** Two clean M01-M57 resets each matched the source-applied fingerprint, audit and registry byte for byte and added
  exactly M57 to history (57 entries). Lint passed; advisors equal M56's (126 INFO, no WARN or ERROR).
- **Tests.** "Ships M57" (`tests/db/owner-codes.test.ts`) failed on the as-generated draft (`ships-as-generated.log`) and passed on
  the completion (`ships-completed.log`). On M56 the four new cases failed for the right reasons (`db-red.log`). Two older cases
  pinned SQL61's refusal of season-reward codes; Avi's decision reverses it, so they now refuse non-products. `reapplyEconomy()`
  re-committed SQL53's `redeem_coupon` and dropped the Winter Supporter title (found when coupons ran after economy); SQL65's sections
  3-4 are its replay block and the chain ends with it. On the full M57 reset, owner-codes, coupons, season-pass, economy,
  access-matrix, welcome-gift and seasons passed 235/235 with the Edge runtime settled and unchanged (`green-db-replay.log`).
- **Release** (each step needs Avi's go). Push M57 after M56 (`db push --dry-run --skip-vault --agent no --output-format json` must
  list exactly M57, then `db push --skip-vault`; verify it in linked history), then the client (the Codes picker and the coupon
  lines). No Edge change. Locks, measured on an M56 reset in a rolled-back transaction (`locks-m56-state.txt`): ACCESS EXCLUSIVE on
  `private.coupons`, `public.entitlements` and `public.paid_catalog` (dropping the old key), SHARE ROW EXCLUSIVE on
  `private.entitlement_products`, until the commit; the key and the check each read their table once (both small). While held, coupon
  redemptions, shop reads of the catalog and every entitlement write (purchases, claims, refunds) wait. Push 20–60 minutes after a
  slot cutoff, outside Wednesday and Saturday 17:20–20:00 UTC, with no open boundary; right before it, M28's `pg_stat_activity`
  query (no transaction older than a few seconds, or a `lock_timeout` on the push's session). After the push, the hosted access audit
  (`scripts/access-audit.sql`) must equal M56's: M57 changes no grant.
- **Released 2026-12-10** (Avi: "Go at 19:45 Israel (Recommended)"). Before: last migration M56, the coupons key on
  `paid_catalog`, long transactions 0. Push 17:45:06-17:45:09 UTC (dry run exactly M57, no seeds or roles; history 57, none
  pending). AUDIT M57 MATCH (1,184 hosted vs 1,220 local, 36 platform-default, 0 findings); the hosted M57 audit file equals
  the hosted M56 one byte for byte. Read-back: key `coupons_sku_product_fk` on `private.entitlement_products`, the widened
  check, `owner_codes` and `redeem_coupon` carry the season rewards, long transactions 0. Evidence: parent
  `logs/p205-codes-release-20261210/` ([release evidence](release-evidence.md)).

## The welcome gift and two more ad links (M56, patch 2.0.3), deployed 2026-12-09

`20261209151038_welcome_gift.sql` follows M55. It is generated from the whole of `supabase/sql/64-welcome-gift.sql` (SHA-256
`2ffce0fea6fe1646a0e0221f58f44ff73af5672eec313a00084088d5870dd7ae`) (Avi, 2026-12-09: "we need to release SOS ASAP the starter
bundle"; through the question form "Free welcome gift", "Potions + gold", "Made from today on", "Welcome card with Claim", the mockup
approved, and "Together with the gift" for the ad links). The sealed migration SHA-256 is
`4d98017eb8c8a70c67b1affc7ed6f61b773b1189d9891d73542c24be661df807`. Evidence: in parent `logs/p205-m56-20261209/`.

- **What changes.** `public.welcome_gifts` (one row per gladiator that claimed; row security, owner-read; the backend's SELECT and
  INSERT only) and the security-invoker view `public.welcome_gift_state` (the caller's own gladiator: `ready` when it was created at
  or after 1,796,774,400,000 ms, 2026-12-09 00:00 UTC, `claimed`, else `none`; signed-in only). `public.claim_welcome_gift(actor_id,
  operation_id, input)` (the backend's alone, invoker, empty search path), in `claim_daily_reward`'s pattern: the account's advisory
  lock, receipt replay, the gladiator, wallet and items for update; 3 health and 3 stamina potions through
  `private.place_daily_units`, 100 gold with a `welcome-gift` ledger row, all or nothing (`inventory-full` when the potions cannot
  all fit; `redeemed` once claimed; `disabled` for an older gladiator). The gift row is only read, never locked: the backend has no
  UPDATE on the table (a `FOR UPDATE` read failed with 42501 through the handler in Task 2), and the advisory lock serializes claims.
  `private.receipted_command_kinds()` gains `claim-welcome-gift` (the daily action cap counts it). Section 5 adds the ad codes
  `meta-ad-01` and `google-games-01` to `private.signup_source_codes`.
- **Generation.** The labelled stack was reset to M55; fingerprint (3,037 lines), audit (1,214 rows), history (55) and registry (11)
  matched the sealed M55 `replay1` files byte for byte. SQL64 applied once through the psql fallback (exit 0). The fingerprint changed
  in exactly the new table (its columns, constraints, indexes and policy), the view, the claim and the kinds function's body; the audit
  gained exactly the five new grants and the policy; the registry gained the two codes; history did not change; both installed bodies
  equal SQL64's; source lint passed. CLI 2.120.0 ran `db pull welcome_gift --local --schema public,private --diff-engine pg-delta
  --yes` (15:10:37 to 15:10:46 UTC, image list unchanged). The draft (145 lines): the table, both functions, the view, the policy,
  the foreign keys and 16 ACL statements that revoke and re-grant `postgres` and `service_role` around the source's end state; no
  ad codes (data). The M54 Node steps ran again (`steps.mjs`, copied and hashed first).
- **Completion** (`complete-m56.mjs`, hashed before its run): a provenance header, `SET local check_function_bodies = off;`, the
  source's sections 1-5 verbatim in place of the generated statements (checked to cover them one for one; both generated bodies equal
  the source's character for character), then the schema reload last. 142 lines, LF.
- **Replay.** Two clean M01-M56 resets each matched the source-applied fingerprint (3,053 lines), audit (1,220 rows) and registry (13)
  byte for byte and added exactly M56 to history (56 entries); both replayed bodies equal SQL64's. Lint passed; advisors equal M55's
  (126 INFO, no WARN or ERROR; `advisors-vs-m55.txt`).
- **Tests.** "Ships M56" failed on the as-generated draft (`ships-as-generated.log`) and passed on the completion
  (`ships-completed.log`). On replay2, welcome-gift, access-matrix, action-cap and pioneer passed 75/75 with the Edge runtime settled
  and unchanged (`green-db-replay2.log`). `reapplyEconomy()` re-committed SQL50's kind list without `claim-welcome-gift`: the economy
  case failed and the list lost the kind (`economy-chain-red.txt`); the chain now ends with SQL64's section 4, and economy, action-cap
  and welcome-gift passed 85/85 in one run (`economy-green.log`). The new table is classed in the capacity model (Task 1).
- **Release** (each step needs Avi's go). Push M56 after M55 (`db push --dry-run --skip-vault --agent no --output-format json` must
  list exactly M56, then `db push --skip-vault`; verify it in linked history), then deploy the game-command Edge function (it serves
  `claim-welcome-gift`), then the client (the card and the two ad link pages). Creating the table's foreign keys takes SHARE ROW
  EXCLUSIVE on `public.gladiators` and `public.operation_receipts` until the commit (M39's shape on the same two tables): while it
  waits or holds them, every insert, update or delete on either table waits too, so every receipted command, settlement and new
  gladiator queues behind it. Push 20–60 minutes after a slot cutoff, outside Wednesday and Saturday 17:20–20:00 UTC, with no open
  boundary; right before it, M28's `pg_stat_activity` query (no transaction older than a few seconds, or a `lock_timeout` on the
  push's session). The seed takes ROW EXCLUSIVE on `private.signup_source_codes`. After the push, the hosted access audit
  (`scripts/access-audit.sql`) against M55's must differ by exactly the local delta (`baseline.audit.txt` to `source.audit.txt`):
  five new grants (`authenticated` SELECT on `public.welcome_gifts` and on `public.welcome_gift_state`, the backend's SELECT and
  INSERT on `public.welcome_gifts`, the backend's EXECUTE on `public.claim_welcome_gift`) and the policy
  `public.welcome_gifts.owner_read` (final review, Important 2 and Minor 11).

## The ad links (M55, patch 2.0.3), verified locally only

`20261209100203_ad_links.sql` follows M54. It adds the week-1 ad test's two campaign codes, `yt-ad-01` (YouTube Promote) and
`google-search-01` (Google Search), to `private.signup_source_codes`, so a character made after arriving by either link is counted
for its ad (Avi, 2026-12-09: "go ahead, add the ad links"; character creation records only a registered, active code and drops any
other). Source `supabase/sql/63-ad-links.sql` (SHA-256 `74fdfdd60ecf745a108a9b55d3e64cb8dad19cb409fb2a4f6ac99d9aacaff97b`); sealed migration SHA-256
`cff256d8c2e7cd7f6cd9382e974708ab20df2a13deb5413cdfef48a05de55c42`. The client issues the same codes with a page each
(`src/features/promo/source.ts`, `src/app/game/p/<code>/`). Evidence: in parent `logs/p205-m55-20261209/`.

- **Data only.** No definition, grant or table: `reapplyEconomy()` and the capacity model need no change. `db pull` cannot see
  data, so the CLI's `migration new ad_links` made the empty file and `complete-m55.mjs` (hashed before its run) filled it: a
  provenance header, then SQL63's statements between its `begin` and `commit`, verbatim.
- **Source.** Reset to M54 (twice; both captures equal the sealed M54 `replay2` files byte for byte), SQL63 applied once through the
  psql fallback (exit 0, INSERT 0 2): fingerprint, audit and history unchanged; the registry gained exactly the two codes (11 rows).
  The first source capture differed by one rules row only because a test ran between reset and capture; the second, with nothing
  between, is the evidence.
- **Tests.** RED on M54: the ad-link count and "ships M55" cases failed (`source-red-2.log`), and the two domain registry cases
  (`domain-red.log`); the count passed after SQL63 (`source-green.log`), "ships M55" failed on the empty created file
  (`ships-as-created.log`). On the clean M01-M55 replay the fingerprint, audit and registry equal the source's, history gained exactly
  M55 (55 entries), lint passed and the advisors equal M54's (126 INFO); pioneer and access-matrix passed 55/55 with the Edge runtime
  unchanged (`green-db-replay1.log`).
- **Release** (each step needs Avi's go). Push M55 right after M54 (`db push --dry-run --skip-vault --agent no --output-format json`
  must list exactly the expected migrations), then the Edge function and the client. A code's page exists only in the new client
  export, so the ads start after the client release.

## The owner Codes tab (M54, patch 2.0.3), verified locally only

`20261208201504_owner_codes.sql` follows M53. It is generated from the whole of `supabase/sql/62-owner-codes.sql` (SHA-256
`6d9f4e5af7acf7f4014239b3b9c4a32d68c4809b1963dc35b7f25e8594047c6a`) (Avi, 2026-12-08: "It should be like in-game menu or dashboard
for admins to generate redeem codes"; through the question form "Codes only", "Inside Game Info", and the design and mockup
approved). The sealed migration SHA-256 is `5507f924e673e315a3b5e9b7fc10a8fd1c767b5a56e2b2d2e52c634b754658d5`. Evidence: in parent
`logs/p205-m54-20261208/`.

- **What changes.** `private.coupons` gains `created_by` (the Game Info editor who made a code in the tab; null for the operator
  script's codes and after the account's deletion), with its foreign key to `auth.users` (on delete set null) and an index on
  (`created_by`, `created_at_ms`). `public.owner_codes(actor_id, mcp, input)` (the backend's alone, invoker, empty search path) lets
  a `private.game_info_editors` account, never the MCP credential, list every shop item with its sale state, list the 50 newest codes
  (never a code or a digest), make a code (1 to 1,000 uses, 1 to 90 days, a note; at most 50 tab-made codes a UTC day across editors,
  under an advisory lock; a Season pass only while it runs, ending at or before the pass) and cancel an active code once.
  `private.owner_code_json` shapes a code for the tab. The backend gains EXECUTE on `private.create_coupon` and INSERT on
  `private.coupons`; it reaches them only through `owner_codes`, since `private` is not in the Data API. `private.revoke_coupon`
  stays the database owner's: a cancel is `owner_codes`' own guarded update. No function is SECURITY DEFINER (the access matrix pins
  that, so the design's "security definer" was ruled out during the build).
- **Generation.** The labelled stack was reset to M53; fingerprint (3,032 lines), audit (1,210 rows) and history (53) matched the
  sealed M53 `replay2` files byte for byte. SQL62 applied once through the psql fallback (exit 0). The fingerprint changed in exactly
  the two new functions, `create_coupon`'s ACL, the table ACL, the column, its foreign key and its index; the audit gained exactly the
  four new backend grants; history did not change; both installed bodies equal SQL62's; source lint passed. CLI 2.120.0 ran `db pull
  owner_codes --local --schema public,private --diff-engine pg-delta --yes` (20:15:03 to 20:15:12 UTC, image list unchanged). The
  draft (162 lines): the column, both functions, the foreign key, the index and eleven ACL statements that revoke and re-grant
  `postgres` and `service_role` around the source's end state. The M53 Node steps ran again (`steps.mjs`, copied and hashed first).
- **Completion** (`complete-m54.mjs`, hashed before its run): a provenance header, `SET local check_function_bodies = off;`, the
  source's sections 1-3 verbatim in place of the generated statements (checked to cover them one for one; both generated bodies equal
  the source's character for character), then the schema reload last. 151 lines, LF. No CHECK is added.
- **Replay.** Two clean M01-M54 resets each matched the source-applied fingerprint (3,037 lines) and audit (1,214 rows) byte for byte
  and added exactly M54 to history (54 entries); both replayed bodies equal SQL62's. Lint passed; advisors gave 126 INFO and no WARN
  or ERROR: M53's set plus `unused_index` on the new `coupons_created_by_idx` (`advisors-vs-m53.txt`).
- **Tests.** RED first on M53: all 11 database cases failed for the missing function and column (`source-t1-red.log`), then
  passed (`source-t1-green.log`; the four affected files 112/112, `source-t1-step4.log`). "Ships M54…" failed on the as-generated
  draft (`ships-as-generated.log`) and passed on the completion (`ships-completed.log`). On replay1, owner-codes, access-matrix,
  coupons and season-pass passed 113/113 with the Edge runtime settled and unchanged during the run (`green-db-replay1.log`). SQL62
  restates nothing from SQL21-25 and no table is added, but `reapplyEconomy()` needed one step after all (the 2.0.3 gate,
  `3d4ec9d7`): re-committing SQL36 and SQL53 revokes the backend grants SQL62 section 2 gives, so the chain now ends with that
  section (see `tests/db/economy.test.ts`). SQL62's own header still says no change is needed; it stays as recorded.
- **Release** (each step needs Avi's go). Push M54 after M53 (`db push --dry-run --skip-vault --agent no --output-format json` must
  list exactly M54, then `db push --skip-vault`; verify it in linked history), then deploy the Edge function and the client that
  show the tab. Adding the column and its foreign key takes ACCESS EXCLUSIVE on `private.coupons` (small, no rewrite) and SHARE ROW
  EXCLUSIVE on `auth.users` briefly, to the commit.

## Codes for any shop item and a Winter pass that can be extended (M53, patch 2.0.2), verified locally only

`20261208113219_codes_any_item.sql` follows M52. It is generated from the whole of `supabase/sql/61-codes-any-item.sql` (SHA-256
`3e06f9871c09c389aa7d6a99ad0b927155ace237bcca91edd6cbd2e069f0e71c`) (Avi, 2026-12-08: "give indigo the season pass, cosmetic
track", then a redeem code mechanism for that, for Chuchi's gifts and for the draws; through the question form "Add an owner gift",
"Sale to 1 Jan, run to 31 Jan" and "Build it now"). The sealed migration SHA-256 is
`2c737a36c3c71e31fb0622a11374f3bd4bb6f2786146453e13016b4db6a6067e`. Evidence: in parent `logs/p204-m53-20261208/` (the source and
client tests in `logs/codes-any-item-20261208/`).

- **What changes.** `private.coupons` loses `coupons_legacy_sku_check`; its foreign key to `public.paid_catalog` still limits a code
  to an item the shop sells (the Winter pass, the skins, the Camp dog, the Supporter Banner, bag slots). `entitlements_season_origin_check`
  and `entitlements_skin_source_check` accept source `coupon` beside `paypal` for a pass or a skin; a Season pass reward still comes
  only from a claim, so no code holds one (a code for one is refused by the foreign key, 23503). `season_passes_check` lets a pass
  last 28 to 92 days and end at a UTC midnight. `private.guard_season_pass()` lets an operator move a published pass's sale end, end
  and claims end later, never earlier, while its sale runs; every other column stays fixed. `public.redeem_coupon` and the Edge are
  unchanged: every SKU but bag slots is one per account, refused with `owned` when already active.
- **Generation.** The labelled stack was reset to M52; fingerprint (3,033 lines), audit (1,210 rows) and history (52) matched the
  sealed M52 `replay2` files byte for byte. SQL61 applied once through the psql fallback (exit 0). The fingerprint changed in exactly
  the guard's hash and the four constraints (one dropped); audit and history did not change; the installed guard body equals SQL61's;
  source lint passed. CLI 2.120.0 ran `db pull codes_any_item --local --schema public,private --diff-engine pg-delta --yes` (11:32:18
  to 11:32:27 UTC, image list unchanged). The draft (74 lines): four constraint drops, the guard, three deparsed re-adds, no ACL.
  Windows script policy refused the M52 `.ps1` wrappers here, so the same steps ran from a Node port (`steps.mjs`, hashed first).
- **Completion** (`complete-m53.mjs`, hashed before its run), as M48: a provenance header, `SET local check_function_bodies = off;`,
  the source's sections 1-3 verbatim in place of the generated drops and re-adds (so no CHECK is deparsed), the guard as generated,
  its body byte-identical to the source's replay block, then the source's ACL (revoked from public, anon, authenticated and
  service_role), and the schema reload last. 89 lines, LF. No CHECK calls a function.
- **Replay.** Two clean M01-M53 resets each matched the source-applied fingerprint (3,032 lines) and audit (1,210 rows) byte for
  byte and added exactly M53 to history (53 entries); the replayed guard equals SQL61's. Lint passed; advisors gave 125 INFO and no
  WARN or ERROR, the same (name, level, cache key) set as M52's (`advisors-vs-m52.txt`).
- **Tests.** RED first on M52: five database cases failed for the missing SQL61 (`codes-any-item-20261208/red.log`), then 67/67
  (`green.log`); the client's 28-to-92-day parse and code texts failed, then passed 63/63 (`client-red.log`, `client-green.log`).
  "Ships M53…" failed on the as-generated draft (`ships-as-generated.log`) and passed on the completion (`ships-completed.log`). On
  replay1, season-pass, coupons, skins, economy and access-matrix passed 181/181 (`green-db-replay1.log`). SQL61's guard sits in a
  `SQL61 RESTATEMENTS` block, and `tests/db/economy.test.ts` `reapplyEconomy()` ends with `[61, 'codes-any-item']`, because SQL56's
  and SQL58's blocks hold the older guard; the constraints sit outside every replayed block. No table is added. Full DB on replay2
  (`CLOUDIATOR_EDGE_ENV=.env.edge.fake.local`): 1,163 passed in 72 files, Edge StartedAt unchanged during the run (`db-full.log`);
  Vitest 4,658/4,658 in 331 files (`vitest-final.log`); typecheck passed (`typecheck.log`).
- **Release** (each step needs Avi's go). Deploy the client first: the live client shows any pass that is not exactly 28 days as
  unavailable and names only three items after a code. Then push M53 after M52 (`db push --dry-run --skip-vault --agent no
  --output-format json` must list exactly M53, then `db push --skip-vault`; verify it in linked history). Replacing the constraints
  takes ACCESS EXCLUSIVE on `private.coupons`, `public.entitlements` and `private.season_passes` while they validate (small tables).
  Then extend the Winter pass ([payments.md](payments.md#extending-a-published-season-pass)), and publish the Wiki's new dates.

## A potion stack holds 999 and split stacks merge once (M52, patch 2.0.3), deployed 2026-12-06

Deployed 2026-12-06 11:07 UTC on Avi's go (hosted audit MATCH, 0 split potion groups; see the release evidence). Avi approved the lesson below as a rule on 2026-12-06 (AGENTS.md): a migration that locks tables puts the `LOCK TABLE` and its data step inside one `DO` block, because CLI 2.120.0 runs a migration in an implicit transaction and refuses a top-level `LOCK TABLE`.

`20261206090558_potion_stack.sql` follows M51. It is generated from the whole of `supabase/sql/60-potion-stack.sql` (SHA-256
`f4182fa98aa00e46b8bbf72c1e944dfbb09464e5b322c3dd7df95cd7449a6612`) (Avi, 2026-12-06, through the question form: "999, like salvage"
and "Merge at release", after his bag showed stamina 6 and 10 and health 10 and 10 in four slots: "this is wrong: should be at the
same slot"). The sealed migration SHA-256 is `3042d137bce183a720883ab10981b7b040473d2a25a8028533e116febb6a4037`. Evidence: in parent
`logs/p203-m52-20261206/`.

- **What changes.** Four functions are restated from their latest sources with the potion stack limit raised from 10 to 999 and
  nothing else changed but the comments that name it: `private.guard_inventory_item()` and `private.apply_inventory_plan(uuid,jsonb)`
  (42-pve30.sql's replay block), `private.inventory_command(uuid,uuid,jsonb,text)` (36-payments.sql: a potion purchase tops up the
  open stacks under 999, then opens rows of 999; its per-purchase check `(potion and quantity>10)` stays) and
  `private.place_daily_units(uuid,text,integer)` (58-winter-pass-daily-reward.sql section 5, Day 7's potions). Each keeps security
  invoker, `search_path=''`, its owner and its ACL (revoked from public, anon and authenticated; EXECUTE for service_role). The
  `item_instances` quantity CHECK already allows 1 to 999. The Edge's `POTION_STACK` is 999 (catalog `stackLimit`,
  `planInventoryGrant`, the shop card's stack room); the new `POTION_BUY_LIMIT`, 10, bounds one purchase in the buy-shop parser and
  the shop card's `maximum`.
- **The merge** (once, outside the SQL60 replay block, between `-- BEGIN SQL60 MERGE` and `-- END SQL60 MERGE`, carried verbatim by
  M52). Each gladiator's free catalog v1 potion rows of one kind (reservation JSON null, not in `pending_build_items`) join in item-id
  order: the lowest id keeps up to 999 of the kind's total, the next up to 999 of the rest; emptied rows are deleted, so no unit is
  lost. Listed, otherwise reserved and pending-build stacks stay apart, as do other catalog versions and salvage. Only a quantity
  changes. A second run changes nothing. It is one DO block: the first replay showed that CLI 2.120.0 applies a migration in an
  implicit transaction, where a top-level `LOCK TABLE` is refused ("LOCK TABLE can only be used in transaction blocks";
  `replay1-failed-lock-outside-block.log`; the CLI rolled the whole of M52 back, history stayed at 51). Inside the block the locks
  hold to the commit.
- **Generation.** The labelled stack was reset to M51 (`db reset --local --no-seed --yes`); fingerprint (3,033 lines), audit (1,210
  rows) and history (51) matched the sealed M51 `replay2` files byte for byte. SQL60 applied once through the psql fallback (label
  checked, `ON_ERROR_STOP=1`, exit 0). The fingerprint changed in exactly four lines, the four function hashes (ACL, invoker and
  `search_path` unchanged); audit and history did not change; the installed bodies equal SQL60's; source lint passed. CLI 2.120.0 ran
  `db pull potion_stack --local --schema public,private --diff-engine pg-delta --yes` (09:05:57 to 09:06:05 UTC, image list
  unchanged). The draft (324 lines) held only the four functions, each body byte-identical to the source's, and no ACL statement.
  The final SQL60 (DO-block merge) was applied again on a fresh M51 reset: its fingerprint, audit and history equalled the first
  source capture byte for byte, and lint passed (`source-final.*`, `lint-source-final.log`).
- **Completion** (`complete-m52.mjs`, hashed before its run). A provenance header, `SET local check_function_bodies = off;`, the
  four generated functions in generated order, each followed by the source's two ACL statements (revoke first), then the merge
  verbatim with its markers (after the functions, because its UPDATE passes the item guard only once the guard allows 999), and the
  schema reload last. 390 lines, LF. No CHECK calls a function.
- **Replay.** Two clean M01-M52 resets each matched the source-applied fingerprint (3,033 lines) and audit (1,210 rows) byte for
  byte and added exactly M52 to history (52 entries); the replayed bodies equal SQL60's. Lint passed; advisors gave 125 INFO and no
  WARN or ERROR, the same (name, level, cache key) set as M51's (`advisors-vs-m51.txt`).
- **Tests.** RED first: four unit files failed 5 of 134 for the old 10 (`red-unit.log`), then 134/134 (`green-unit.log`). On M51,
  10 database cases failed for the old limit or the missing SQL60 (`red-db.log`). "Ships M52…" failed on the as-generated draft
  (`ships-as-generated.log`; the other 9 potions cases passed on the source-applied database), and its DO-block assertion failed on
  the first completion (`red-merge-block.log`). On replay1, potions, bag-capacity, daily-reward, economy and access-matrix passed
  145/145 (`green-db.log`). `tests/db/economy.test.ts` `reapplyEconomy()` ends with `[60, 'potion-stack']` (re-committing SQL34-36
  and the SQL42 block restores 10 in three functions; `place_daily_units` sits outside SQL58's block) and checks the four bodies
  carry 999 after the replay. No table is added, so `tests/performance/capacity-model.ts` needs nothing. Full DB on replay2
  (`CLOUDIATOR_EDGE_ENV=.env.edge.fake.local`): 1,158 passed in 72 files, Edge StartedAt unchanged (`db-full.log`); Vitest
  4,639/4,639 in 330 files (`vitest-final.log`); typecheck passed (eight Edge entrypoint checks, six Deno tests, no download;
  `typecheck.log`).
- **Release** (each step needs Avi's go). Deploy the Edge functions that carry `POTION_STACK` 999 and push M52 back to back in a
  quiet window, the Edge first: with the new Edge on M51 only a potion top-up past 10 is refused, whereas an old Edge after M52
  throws `planInventoryGrant`'s RangeError for every grant of a gladiator holding a merged stack over 10. Then push M52 after M51
  (`db push --dry-run --skip-vault --agent no --output-format json` must list exactly M52, then `db push --skip-vault`; verify it in
  linked history). The merge takes EXCLUSIVE on `gladiators` and SHARE ROW EXCLUSIVE on `item_instances` and
  `pending_build_items` until the commit; replacing the functions locks no table. The Wiki's "Up to 10 of a kind share one bag slot"
  (`docs/game-info/wiki.draft.json`, `wiki-2.0-pending.md`) changes when this ships.

## A Game Info document may hold 40,000 bytes (M51, patch 2.0.2), verified locally only

`20261205090204_game_info_limit.sql` follows M50. It is generated from the whole of `supabase/sql/59-game-info-limit.sql` (SHA-256
`618311cab03f0c8632f83351beca14dfed377a97ef6f94ace52af34039da3326`) (Avi, 2026-12-05, "Raise limit in 2.0.2": the 2.0.2 Wiki copy keeps
every live rule and adds the Season pass topic, so it measures 24,702 bytes against M40's 24,000, and 2.0.3 adds more). The sealed
migration SHA-256 is `1c2aa2125fcc09f06a74fcb104f5ac4685bf3e6bc922cceaa658ce956fff7b8b`. Evidence: in
parent `logs/p202-m51-20261205/`.

- **What changes.** `private.valid_game_info_document` (restated from 34-items.sql A2, M40) now allows `octet_length(document::text) >
  40000` (from 24000), on both tabs, for the drafts and the published copies. Nothing else in the body changes (40 entries, 80-character
  titles, 4,000-character bodies, the entry keys, ids, patch numbers and guide links), nor its ACL (revoked from public, anon,
  authenticated and service_role; EXECUTE for service_role) or owner. No table, CHECK, trigger or row is touched; Postgres does not
  re-check existing rows when a function body changes, and the rows are far below either limit. `GAME_INFO_BODY_LIMIT` in
  `supabase/functions/_shared/backend/game-info.ts` is 49,152 bytes (a 40,000-byte document and its envelope; M40's was 32,768);
  game-command keeps 16,384.
- **Generation.** The labelled stack was reset to M50 (`db reset --local --no-seed --yes`); its fingerprint (3,033 lines), access
  audit (1,210 rows) and history (50 entries) matched the sealed M50 `replay2` files byte for byte, and the installed validator
  equalled SQL34's. SQL59 applied once through the psql fallback (label `Cloudiator` checked, `ON_ERROR_STOP=1`, exit 0). The
  fingerprint changed in exactly one line, the function's hash (ACL, invoker and `search_path=""` unchanged); the audit and history
  did not change; source lint passed. CLI 2.120.0 ran `db pull game_info_limit --local --schema public,private --diff-engine pg-delta
  --yes` (09:02:02 to 09:02:11 UTC, image list unchanged). The draft held only the function, its body byte-identical to the source's,
  and no ACL statement (the ACL is unchanged).
- **Completion.** A provenance header, the generated function, the source's two ACL statements right after it (revoke first), and
  the schema reload last. 64 lines, LF. No CHECK calls a function.
- **Replay.** Two clean M01-M51 resets each matched the source-applied fingerprint (3,033 lines) and audit (1,210 rows) byte for
  byte and added exactly M51 to history (51 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, the same
  (name, level, cache key) set as M50's.
- **Tests.** `tests/db/game-info.test.ts`: `accepts a document of exactly 40,000 bytes of jsonb text and refuses 40,001, on both tabs
  (M51)`, a draft of 24,702 bytes accepted on both tabs, the over-limit case now 25 bodies of 1,800 bytes, and the file-only "ships
  M51…" case. `tests/backend/game-info.test.ts`: the limit is 49,152, bodies of 40,200 and 49,152 bytes are read and 49,153 is
  refused. `tests/db/economy.test.ts` `reapplyEconomy()` ends with `[59, 'game-info-limit']`, because it re-commits SQL34 and so rolls
  the limit back to 24,000. Before the implementation the backend case and three database cases failed (`red-backend.log`,
  `red-db.log`). "Ships M51…" failed on the as-generated draft (`ships-as-generated.log`) and passed on the completed file
  (`ships-completed.log`). Full DB: 1,132 passed and 23 skipped in 72 files (Edge StartedAt unchanged); Vitest 4,631/4,631 in 329 files;
  typecheck passed (eight Edge entrypoint checks, six Deno tests).
- **Release** (each step needs Avi's go): push M51 after M50 (`db push --dry-run --skip-vault --agent no --output-format json` must list
  exactly M51, then `db push --skip-vault`; verify it in linked history), then deploy `game-info` (with the other 2.0.2 functions),
  and apply the 2.0.2 Wiki copy only after M51 is live. Replacing the function locks no table.

## Winter pass title and skin, and a bigger daily reward (M50, patch 2.0.2), verified locally only

`20261204143512_winter_pass_daily_reward.sql` follows M49. It is generated from the whole of
`supabase/sql/58-winter-pass-daily-reward.sql` (SHA-256 `0525f2eb14f98d0ed2ad5ee73ed237642a2f968d082be2769f2cd5d3012f7e55`), which
has two parts (Avi, 2026-12-03; [design](../superpowers/specs/2026-12-03-patch-2-0-2-design.md), [roadmap](../ROADMAP.md), 2.0.2).
Part 1 (Task 12): the Winter pass's cosmetic track gains Winter Supporter, a title, at 1 claimed day, and the Frostbell Legionary,
the $2.99 Christmas skin, at 14, so the track has five rewards (1, 7, 14, 21, 25 days) and the pass seven. Part 2 (Task 10, option
A): SQL36's claim paid a fixed 10, 10, 15, 15, 20, 20 gold and on Day 7 1 salvage and 2 renown; now Days 1 to 6 pay that base gold ×
(1 + level / 10), rounded half up, at the gladiator's level when claiming (11, 11, 17, 17, 22, 22 at level 1; 20, 20, 30, 30, 40, 40
at level 10; 40, 40, 60, 60, 80, 80 at level 30), and Day 7 is a supply chest of 2 stamina potions, 1 health potion, 3 salvage and
10 renown, no gold. The sealed migration SHA-256 is `6cde281a545db8522a8d3974fbd8df6b6260d0a32d4942e17fc3bf68e39ce4c1`. Evidence:
part 1 in parent `logs/p202-sql58-part1-20261204/`, the migration (generation, replays, tests, mutants and the
SHA-256 list) in parent `logs/p202-m50-20261204/`.

- **What changes, part 1.** `entitlement_products_check` (SQL57) admits `winter-supporter` as a season reward, with its product row;
  `season_pass_milestones_check` (SQL56) admits `('cosmetic', 1, 'winter-supporter')` and `('cosmetic', 14,
  'skin:frostbell-legionary')`, and the Winter pass gets both milestones (the inserts name no status, so on a published pass the
  milestone guard refuses them and the push fails); `entitlements_season_origin_check` (SQL56) and `entitlements_skin_source_check`
  (SQL41) admit the two as Season pass grants. `season_pass_command` (SQL40) accepts milestone ids with a colon, records a claim of
  an owned skin without a second grant, and gives Winter Supporter's title row (source `season-pass`) on its claim;
  `season_pass_state` (SQL40) shows a milestone claimed while its grant is active or the player owns the look. Restated in the SQL58
  replay block: `gladiator_titles_source_check` (SQL45, the source `season-pass`), `title_rules` (SQL54, Winter Supporter after
  Quality Evaluation Lead), `award_titles` (SQL50, skips the measure `season-pass`), `wear_title` (SQL32), `guard_season_pass`
  (SQL56, seven milestones), `clear_unowned_season_looks` and `revoke_entitlement` (SQL56) and the owner read `owner_state` (SQL56).
- **What changes, part 2.** New `private.place_daily_units(gladiator_id, catalog_id, units)` (volatile, invoker, `search_path=""`,
  EXECUTE for `service_role` only) puts a daily reward's units of `stamina-potion`, `health-potion` or `salvage` (anything else, or
  a negative or null count, is 22023) on the gladiator's open stacks of that item in item-id order (`v1`, below 10 for a potion and
  999 for salvage, unreserved, not in a pending build), then in new rows of up to a full stack while the bag holds fewer rows than
  `private.bag_capacity`, and answers the units it could not place. A new potion row has the shape a shop purchase leaves
  (`planInventoryGrant`'s row, origin `shop`); a new salvage row the shape SQL36's Day 7 salvage had (origin `expedition`).
  `claim_daily_reward` (SQL36, restated in the replay block) pays `((array[10,10,15,15,20,20,0])[streak]*(10+g.level)+5)/10` in
  integer arithmetic, exactly the domain's `dailyGold` (`Math.floor` of the same integer expression), never `round()` on numeric or
  double (AGENTS.md, worker and database parity); on Day 7 it pays 10 renown and places 2 stamina potions, then the health potion,
  then 3 salvage through the helper, sells what did not fit (stamina 8, health 6, `CATALOG_V1`'s `npcSellValue` as
  `inventory_command` sells them; salvage 10 under rules v1, else 4), and counts the largest possible Day 7 sale (2 × 8 + 6 + 3 ×
  the salvage value) in its overflow check before anything is written. It answers `{day, gold, renown, salvage, salvageSoldFor,
  staminaPotions, healthPotions, potionsSoldFor, nextDayAtMs}` (the units placed; zeros on Days 1 to 6) with one wallet update and
  one `daily-reward` ledger row of `gold + salvageSoldFor + potionsSoldFor`. `titles_on_ledger`'s WHEN still does not list
  `daily-reward`, so the daily gold counts toward no gold-earned title. Receipts from before M50 have no potion keys; the 2.0.2
  client reads them as 0, and a 2.0.1 client ignores them.
- **Generation.** The labelled stack was reset to M49 (`db reset --local --no-seed --yes`); its fingerprint (3,032 lines), access
  audit (1,209 rows) and history (49 entries) matched the sealed M49 `replay2` files byte for byte, and `bodies.mjs` showed the
  installed `claim_daily_reward` equal to SQL36's. SQL58 applied once through the psql fallback (label `Cloudiator` checked,
  `ON_ERROR_STOP=1`, exit 0). The fingerprint changed in exactly the intended lines (nine function hashes, one new function, the
  view hash and five CHECK definitions; ACLs, invoker and `search_path=""` unchanged), the audit gained only
  `private.place_daily_units(uuid, text, integer)` EXECUTE for `service_role`, history did not change, and source lint passed. CLI
  2.120.0 ran `db pull winter_pass_daily_reward --local --schema public,private --diff-engine pg-delta --yes` (14:35:11–14:35:19
  UTC, image list unchanged). The 725-line draft (SHA-256 `9f20a367…bcd0685c`) dropped `owner_state` and five CHECKs, created the
  ten functions (each body byte-identical to the source's), added the five deparsed CHECKs, recreated the view and held eleven
  role-by-role revokes and grants; it had no data statements.
- **Completion** (`complete-m50.mjs`): a provenance header; the source's sections 1–5 verbatim (the four CHECKs as the source writes
  them, the M25 lesson; the three inserts; `season_pass_state`, `season_pass_command` and `place_daily_units` with the source's
  ACLs) in place of the generated drops and adds, the generated copies of the three functions and their generated ACL statements;
  `gladiator_titles_source_check` as the replay block writes it; the seven restated functions as generated, in the generated order
  (`award_titles`, `clear_unowned_season_looks`, `guard_season_pass`, `revoke_entitlement`, `title_rules`, `claim_daily_reward`,
  `wear_title`), each followed by its source ACL; the view as the source's `create or replace view` (grants kept) in place of the
  generated drop and create; the schema reload last. No CHECK calls a function. 686 lines, LF.
- **Replay.** Two clean M01–M50 resets each matched the source-applied fingerprint (3,033 lines) and audit (1,210 rows) byte for
  byte and added exactly M50 to history (50 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, the same set as
  M49's. Readback: the ten functions' bodies equal SQL58's; `claim_daily_reward` and `place_daily_units` invoker, volatile,
  `search_path=""`, `{postgres=X/postgres,service_role=X/postgres}`.
- **Tests.** `tests/db/daily-reward.test.ts` pays the level-1 amounts and the Day 7 supplies across a week; adds
  `daily_gold_by_level_at_claim` (levels 10 and 30, and a level raised between two claims),
  `daily_gold_matches_the_domain_for_every_level` (each of the 90 claims, every level 1 to 30 and each base 10, 15 and 20, returns
  the result gold that the domain's `dailyGold` gives; it does not read the ledger row, whose amount `daily_gold_by_level_at_claim`
  covers at levels 1, 7, 10 and 30), `day_7_supplies_join_stacks_then_free_slots` (a listed and a pending-build stack are passed
  over), `day_7_full_bag_sells_what_does_not_fit` (34 gold under v2 and 52 under v1; one free slot takes the stamina potions; the
  overflow bound refused one coin above the limit and accepted at it), `daily_gold_counts_toward_no_title`, a `place_daily_units`
  case (22023 for a bad id or count, a 2,000-unit salvage placement, no EXECUTE for `anon` or `authenticated`) and the file-only
  "ships M50…". `tests/db/bag-capacity.test.ts` checks Day 7's supplies at capacity and after a refund leaves the bag over it;
  `tests/db/access-matrix.test.ts` pins the new EXECUTE. Part 1's cases are in `season-pass`, `titles`, `awards` and `paid-looks`
  (Task 12), and `tests/db/economy.test.ts` `reapplyEconomy()` ends with `[58, 'winter-pass-daily-reward']`. Before the
  implementation, on the stack as Task 12 left it, the daily-reward, bag-capacity and access-matrix files failed 17 cases, all for
  the old amounts, the missing helper or the missing file (`red-db.log`). "Ships M50…" failed on the as-generated draft
  (`ships-as-generated.log`) and on each of 14 mutants, the file then restored byte for byte (`mutation.log`), and passed on the
  completed file (`ships-completed.log`). Edge served the Design worktree with fake PayPal and settled before each suite (worker
  401, StartedAt stable during it). Focused DB (17 files of Tasks 12 and 10): 343/344, then the reader fix below and
  `daily-reward.test.ts` 16/16. Full DB: 1,153/1,153 in 72 files (853 s), with `CLOUDIATOR_EDGE_ENV=.env.edge.fake.local`. Vitest
  4,617/4,617 in 328 files; typecheck passed (TypeScript, eight Edge entrypoint checks, six Deno tests). `daily-reward.spec.ts`
  passed 22/22 on desktop and mobile; after the isolated build its production run skipped all 22 (each routes backend reads or opens
  the fixture preview).
- **Deviations from the workflow.** The first focused run (`db-focused.log`) failed one case: the overflow case read the wallet as
  `float8`, which this database prints with 15 significant digits (`extra_float_digits` 0), so 9,007,199,254,740,991 read back as
  9,007,199,254,740,990; the database had paid the right amount. The test now reads the wallet as text (`db-daily-rerun.log`, then
  `db-daily-rerun-2.log` after typing the reader for `typecheck-1-failed.log`). The new browser case first looked for the Day 7 tile
  without the ", today" its name carries on that day (`browser-1-failed.log`); the locator was corrected.
  `tests/db/bag-capacity.test.ts` (Day 7 at capacity and over it) and `scripts/balance/homes-sim.ts` (`dailyRewardOf` takes the
  level; Day 7's potions are not modelled, and its 2026-11-26 report was not regenerated) changed beyond the brief's file list.
  "Ships M50…" and its mutants ran through `scripts/test-db.mjs -t` directly (a file-only case), as M49's did. `run-db.mjs` is M49's
  with one header line changed; its hash is in `SHA256SUMS.txt` but was not written to `reader-hashes.txt` before its first use; the
  other scripts were hashed before use.
- **Release** (each step needs Avi's go): with M49 in linked history, `db push --dry-run --skip-vault --agent no --output-format
  json` must list exactly M50 (`dryRun` true, `upToDate` false, empty `seeds` and `roles`), then `db push --skip-vault`; verify it
  in linked history. Push while the Winter pass is a draft (part 1's milestone inserts fail on a published pass), in a quiet window:
  the CHECK replacements take ACCESS EXCLUSIVE on `entitlement_products`, `season_pass_milestones`, `entitlements` and
  `gladiator_titles` while they check the existing rows, and the view replacement on `owner_state`. Then deploy `game-command` (it
  bundles `SEASON_REWARDS` and `TITLES_V1`; part 2 needs no Edge change) and the 2.0.2 client. M50 goes before the client: the
  client draws the tiles from the domain at the gladiator's level, so until it follows the old card shows the old amounts while a
  claim pays, and its claimed line shows, the new ones, never the reverse. Read-back: `select count(*) from
  private.season_pass_milestones m join private.season_passes s on s.id=m.season_id where s.access_sku='season-pass-winter'` is 7
  and the pass is still `draft`; `private.place_daily_units(uuid, text, integer)` exists with EXECUTE for `service_role` only.
  Publish the pass only after the 2.0.2 client, which accepts exactly seven rewards, is live, as in [Publishing the Winter
  pass](payments.md#publishing-the-winter-pass).

## Christmas skins each December (M49, patch 2.0.2), verified locally only

`20261204080601_christmas_skins.sql` follows M48. It adds three event skins, the Saturnalia Reveler, the Frostbell Legionary and
the Yule Night Watch, at $2.99 each, one per account, sold only while a yearly `christmas-<year>` event is on sale (1 December to
1 January UTC), and ships the 2026 event as a paused, unstaged draft (Avi, 2026-12-03, design A;
[design](../superpowers/specs/2026-12-03-patch-2-0-2-design.md), [roadmap](../ROADMAP.md), 2.0.2). SQL49 sold one event skin
through one event: the product, price and look CHECKs and `is_event_skin_sku` named only the Copper Lantern, an event lasted at
most 30 days, `cosmetic_event_offers` was keyed by SKU alone, so a SKU belonged to one event forever, and `reserve_payment_order`
found a SKU's event by that key. The source is `supabase/sql/57-christmas-skins.sql` (SHA-256
`3264fdd1ce6ad047299410f3ed8ec97f0c85d7a37412631e1f9978ab3e363b66`). The sealed migration SHA-256 is
`248296232016d5603b47f6e3b2186e148b5f8ab3bbce0df5f415de8e54f741ed`. Evidence: parent `logs/p202-m49-20261204/`.

- **What changes.** Five CHECKs, each dropped and added by name with the source's predicate: `entitlement_products_check` (from
  SQL56) lists the four SKUs under `event-skin`; `paid_catalog_copper_lantern_price_check` (SQL49) becomes
  `paid_catalog_event_skin_price_check` (299 for all four event skins); `gladiators_look_skin_check` and
  `gladiators_look_skin_refund_check` (SQL49) admit the three ids; SQL49's inline window CHECK, named `cosmetic_events_check1` by
  M44, becomes `cosmetic_events_window_check` with the same predicate and an upper bound of 2,678,400 s (31 days, 1 December to 1
  January). `cosmetic_event_offers_pkey` becomes `(event_id, sku)`, so each year's event offers the same SKUs;
  `cosmetic_event_offers_event_idx` (the key's prefix) is dropped and `cosmetic_event_offers_sku_idx` indexes the catalog foreign
  key. `private.is_event_skin_sku` (SQL49) names the four SKUs. New `private.event_offer_for(sku, at_time)` (stable, invoker,
  `search_path=""`, EXECUTE for `service_role` only) picks the event a reservation binds: published events first, then those
  started by `at_time`, the latest start first, then the rest by id; null when no event offers the SKU. Rows: three `event-skin`
  products, three catalog rows (299 USD, no renown price, one per account, sort 24–26), the `christmas-2026` draft (title
  Christmas, the Messages preview, no title rule, checkout paused) and its three offers. Restatements, each from its latest source
  with only the Christmas skins added: `reserve_payment_order` (SQL49) binds `event_offer_for(c.sku, sale_at)` instead of the one
  offer a SKU had; `set_looks` (SQL56) admits the three ids. Settlement (`apply_payment_outcome`), the provider guard, the
  reconciler and `crossovers_read` already key every order by the event it bound at reservation, so they are unchanged. The shared
  skins domain (`SKINS`, `EVENT_SKIN_SKUS`, `isEventSkinSku`; Task 7) already names the three skins.
- **Generation.** The labelled stack was reset to M48 (`db reset --local --no-seed --yes`); its fingerprint (3,031 lines), access
  audit (1,208 rows) and history (48 entries) matched the sealed M48 `replay2` files byte for byte. A rolled-back provenance check
  (`provenance.mjs`) showed the latest sources' five CHECK predicates reproduce the installed definitions, and `bodies.mjs` that
  the installed `is_event_skin_sku` and `reserve_payment_order` equal SQL49's and `set_looks` SQL56's. SQL57 applied once through
  the psql fallback; the fingerprint changed in exactly the intended 23 lines (a new function, three function hashes, three CHECK
  definitions, two CHECKs replaced under new names, the key and its index, one index dropped and one added; ACLs, invoker and
  `search_path=""` unchanged), the audit gained only `private.event_offer_for(text, timestamp with time zone)` EXECUTE for
  `service_role`, history did not change, and source lint passed. CLI 2.120.0 ran `db pull christmas_skins --local --schema
  public,private --diff-engine pg-delta --yes` (08:06:00–08:06:08 UTC, image list unchanged). The 246-line draft (SHA-256
  `04a8ced7…87c3a88b`) dropped the event index, the key and five CHECKs, created the four functions (each body byte-identical to
  the source's), added the key and the five deparsed CHECKs, created the SKU index and gave `event_offer_for` four role-by-role
  revokes and grants; it had no data statements.
- **Completion** (`complete-m49.mjs`): a provenance header; the source's sections 1–5 verbatim (the CHECKs as the source writes
  them, the M25 lesson; the key and indexes; `is_event_skin_sku` and `event_offer_for` with the source's ACLs; the four inserts)
  in place of the generated drops and adds, the generated copies of the two functions and the four generated ACL statements; the
  two restated functions as generated, in the generated order (`reserve_payment_order`, `set_looks`), each followed by its source
  revoke and grant; the schema reload last. No CHECK calls a function. 267 lines, LF.
- **Replay.** Two clean M01–M49 resets each matched the source-applied fingerprint (3,032 lines) and audit (1,209 rows) byte for
  byte and added exactly M49 to history (49 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, as M48, the only
  difference being the `unused_index` notice that moved from the dropped `cosmetic_event_offers_event_idx` to the new
  `cosmetic_event_offers_sku_idx`. Readback: the four functions' bodies equal SQL57's and M49's, invoker, `search_path=""`, each
  `{postgres=X/postgres,service_role=X/postgres}`; the four event-skin products and catalog rows; `christmas-2026` a paused draft
  with three offers beside Lantern Vigil's one; `event_offer_for` answers `christmas-2026` for the three SKUs and `lantern-vigil`
  for the Copper Lantern; no public or private function, CHECK or view naming the Copper Lantern without the three skins.
- **Tests.** `tests/db/crossovers.test.ts` adds `describe('SQL57 Christmas skins (M49)')`: `christmas_skins_ship_dormant` (the
  products and catalog rows, the paused draft with the exact preview, the shop catalog without them, no event read, each
  reservation `invalid`), `event_window_allows_31_days` (31 days stages, a second longer and a Lantern Vigil window under a day
  are refused with 23514, Lantern Vigil keeps 14 days), `christmas_sale_follows_its_event` (each SKU reserves and binds
  `christmas-2026`; paused, then expired with the event; the read lists the three offers),
  `event_offer_for_picks_this_years_event`, `next_december_reuses_the_skus` (a `christmas-2027` draft takes the same offers, a
  31-day window and publishes; reservations bind it; a 2026 buyer gets `owned`), `old_year_order_settles_against_its_own_event` (a
  2026 order authorized in time pays after 2027 opens; one whose capture was refused after the 2026 end, and one authorized after
  it, go to review), `wears_christmas_skins_only_when_owned` (owner read, world actor and public profile),
  `refund_clears_a_worn_christmas_skin`, `no_installed_skin_list_misses_christmas` (the six definitions pinned by name),
  `event_skin_lists_agree` (`private.is_event_skin_sku` equals the shared `isEventSkinSku` for every `SKINS` SKU) and the
  file-only "ships M49…". `published()` and `eventReserve()` take an event id and a SKU, defaulting to Lantern Vigil's.
  `tests/db/access-matrix.test.ts` pins the new EXECUTE. On M48 the twelve new cases failed, all for the missing skins, event,
  function or file (`db-red-on-m48.log`, rerun as `db-red-on-m48-rerun.log`). "Ships M49…" failed on the as-generated draft and on
  each of 21 mutants, the file then restored byte for byte (`mutation.log`). `tests/db/economy.test.ts` `reapplyEconomy()` ends
  with `[57, 'christmas-skins']`: without it the chain left `reserve_payment_order` and `set_looks` with SQL49's and SQL56's
  bodies (control run). Edge served the Design worktree with fake PayPal and settled before each suite (worker 401, StartedAt
  stable during it). Focused DB (13 files): 273/273. Full DB: 1,136/1,136 in 72 files (795 s), with
  `CLOUDIATOR_EDGE_ENV=.env.edge.fake.local`. Vitest 4,589/4,589 in 327 files; typecheck passed (TypeScript, eight Edge entrypoint
  checks, six Deno tests).
- **Deviations from the workflow.** The brief says M45 named the window CHECK; M44 (`content_2_0`) did. The first source run
  (`db-green-on-source.log`) failed its file cleanup: the new `fighter()` helper creates a gladiator through the normal creation
  command, which commits, and its account was in the set the file deletes at the end; the helper now leaves those accounts, as
  `tests/db/coupons.test.ts` does, and the rerun (`db-green-on-source-2.log`) failed only "ships M49…", before the file existed.
  The RED runs did not reach that helper. "Ships M49…" and its mutants ran through `scripts/test-db.mjs -t` directly (a file-only
  case; the other 18 skipped), as M48's mutation run did. Every script was hashed before its first use and after each fix
  (`reader-hashes.txt`); one entry at 07:57:59 has no hash line (the first `bodies.mjs` derivation wrote nothing).
- **Release** (each step needs Avi's go): with M48 in linked history, `db push --dry-run --skip-vault --agent no --output-format
  json` must list exactly M49 (`dryRun` true, `upToDate` false, empty `seeds` and `roles`), then `db push --skip-vault`; verify it
  in linked history. Push in a quiet window: the CHECK and key replacements take ACCESS EXCLUSIVE on `entitlement_products`,
  `paid_catalog`, `gladiators`, `cosmetic_events` and `cosmetic_event_offers` while they check the existing rows or rebuild the
  key. Then deploy `game-command`, `payment-checkout`, `payment-webhook` and `payment-reconcile`, which bundle the shared skins
  domain. Pushing M49 is safe for the 2.0.1 client while `christmas-2026` is a draft: the event read answers no event, and the
  Supporter shop read (`supporter_shop_v2`) does not list the three skins. Read-back: three `event-skin` rows besides the Copper
  Lantern in `private.entitlement_products`, `select status, checkout_paused from private.cosmetic_events where
  id='christmas-2026'` is `draft`, `true`, with three offers. Publish only after the 2.0.2 client is live (the 2.0.1 event parser
  rejects the new SKUs), as in [Christmas skins each December](payments.md#christmas-skins-each-december).

## Christmas deer and an early pass sale end (M48, patch 2.0.2), verified locally only

`20261203150959_christmas_deer.sql` follows M47. It adds the Christmas deer, a pet with no combat bonus, as the Winter pass's last
reward on the cosmetic track at 25 claimed days, and lets the pass sale end before the pass does (Avi, 2026-12-03;
[design](../superpowers/specs/2026-12-03-patch-2-0-2-design.md), [roadmap](../ROADMAP.md), 2.0.2). SQL40 fixed the pass at four
rewards: the catalog kinds, the milestone set, the grant origin, the `look_pet` check, the ownership functions, the owner read and
the publish guard each listed or counted them, and its date rule tied the sale end to two days before the end. The source is
`supabase/sql/56-christmas-deer.sql` (SHA-256 `37f170ac9a2c5c2fd52f6759dde485207b823a7e20daa1db3192d44fafc00c4c`). The sealed
migration SHA-256 is `91ad8e458c3bf9bcf070b5f0f96df44133ae74398e9ddea50166ed5ee7dd03b2`. Evidence: parent `logs/p202-m48-20261203/`.

- **What changes.** Five CHECKs, each dropped and added by name with the source's predicate: `entitlement_products_check` (from
  SQL49), `season_pass_milestones_check`, `entitlements_season_origin_check` and `gladiators_look_pet_check` (from SQL40) admit
  `christmas-deer`; `season_passes_check` (SQL40) replaces `sales_end_at = ends_at - 48h` with `sales_end_at > starts_at and
  sales_end_at <= ends_at - 48h` (the 672 h length and the 168 h claim grace unchanged). Two rows: the `christmas-deer`
  season-reward product and the Winter pass milestone `('cosmetic', 'christmas-deer', 25)`; the insert names no status, so on a
  published pass the milestone guard refuses it and the push fails. Each restatement from its latest source with only the deer
  added: `clear_unowned_season_looks` and `revoke_entitlement` (SQL40), `set_looks` (SQL49), `project_character` (SQL51) and the
  owner read `public.owner_state` (SQL51, its owned-looks list); `guard_season_pass` (SQL40) publishes a complete pass of five
  milestones, not four. In the database, checkout, the sale phase and the Season pass read already use `sales_end_at`; the client
  does not. Its parser (`src/lib/api/season-pass.ts`, as in the 2.0.1 client) accepts exactly four rewards and a sale that ends
  exactly 2 days before the pass, so a published pass with the deer or an early sale end is unavailable to it until 2.0.2's
  client changes that parser. The client also reads each boundary only as a UTC midnight, which the database does not check for
  `sales_end_at`, so a sale end must be published as one. The shared contracts (`SEASON_REWARDS`, `PET_LOOKS`, `PaidLooks`) admit
  the deer; `game-command` checks `claim-season-reward` and `set-looks` with them.
- **Generation.** The labelled stack was reset to M47 (`db reset --local --no-seed --yes`); its fingerprint (3,031 lines), access
  audit (1,208 rows) and history (47 entries) matched the sealed M47 `replay2` files byte for byte. A rolled-back provenance check
  (`provenance.mjs`) showed the latest sources' CHECKs and view reproduce the installed definitions, and `bodies.mjs` that the five
  functions' installed bodies equal SQL40, SQL49 and SQL51's. SQL56 applied once through the psql fallback; the fingerprint changed
  in exactly 11 lines (five function hashes, the view hash, five CHECK definitions; ACLs, invoker and `search_path=""` unchanged),
  the audit and history not at all, and source lint passed. CLI 2.120.0 ran `db pull christmas_deer --local --schema
  public,private --diff-engine pg-delta --yes` (15:09:57–15:10:06 UTC, image list unchanged). The 477-line draft (SHA-256
  `af318884…6160d289`) dropped and recreated `owner_state` with seven role-by-role revokes and grants, split each CHECK into a
  drop and a deparsed add, and held the five functions, each body byte-identical to the source's; it had no data statements.
- **Completion** (`complete-m48.mjs`): a provenance header; the source's sections 1–4 verbatim in place of the CHECK drops and
  deparsed adds (the M25 lesson), with the two inserts; the five functions as generated, in the generated order, each followed by
  its source revoke and grant; the view as the source's `create or replace view` (grants kept) in place of the generated drop,
  create and seven ACL statements; the schema reload last. 439 lines, LF.
- **Replay.** Two clean M01–M48 resets each matched the source-applied fingerprint and audit byte for byte and added exactly M48 to
  history (48 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, byte-identical to M47's. Readback: the five
  functions invoker, volatile, `search_path=""`, bodies equal to SQL56 and M48; `guard_season_pass` and `revoke_entitlement`
  `{postgres=X/postgres}`, the other three `{postgres=X/postgres,service_role=X/postgres}`; the deer product; the Winter pass a
  draft with five milestones; `owner_state` `security_invoker=true` with unchanged grants; no public or private function, CHECK or
  view naming the Ember hound without the deer.
- **Tests.** `tests/db/season-pass.test.ts` adds `cosmetic_track_has_three_rewards`, `deer_claims_at_25_days_once` (24 days refused,
  the 25th grants one entitlement, a second claim replays), `pass_sale_end_bounds` (a sale end of 2027-01-01 for a 2026-12-10 start
  publishes; before or at the start, or later than 48 hours before the end, 23514; checkout refused from the sale end while day
  claims go on) and `refund_revokes_deer_and_clears_worn_pet` (a pass refund, then an operator revocation of the deer alone); its
  preview case now expects five rewards. `tests/db/paid-looks.test.ts` adds `wears_deer_only_when_owned` (refused before the
  claim, then worn, read by the owner and shown in the world and profile reads) and `no_installed_list_names_hound_without_deer`
  (every public or private function, CHECK and view that lists the Ember hound also lists the deer; the nine are pinned by name).
  On M47 seven failed, all for the missing deer or the old date rule. `tests/backend/commands.test.ts` pins the contracts (the deer
  as a reward claim and a pet, never a banner); it failed before the contract change. "Ships M48…" pins the migration's shape: it
  failed on the as-generated draft and on each of 19 mutants, the file then restored byte for byte. `tests/db/economy.test.ts`
  `reapplyEconomy()` ends with `[56, 'christmas-deer']`: without it the chain left `set_looks`, `project_character`,
  `revoke_entitlement` and `owner_state` without the deer (control run). `src/lib/api/looks.ts` only types its owned list as the
  contract's, so the client compiles until 2.0.2's client task shows the deer. Edge served the Design worktree with fake PayPal and
  settled before each suite (worker 401, StartedAt stable during it). Focused DB (13 files): 262/262. Full DB: 1,125/1,125 in 72
  files (821 s), with `CLOUDIATOR_EDGE_ENV=.env.edge.fake.local` so the fake-PayPal Edge cases run (a first full run without it
  skipped those 23 and passed the other 1,102). Vitest 4,567/4,567 in 326 files; typecheck passed (TypeScript, eight Edge
  entrypoint checks, six Deno tests).
- **Deviations from the workflow.** The first RED run on M47 (`db-red-on-m47.log`, run directly, not through the settling wrapper)
  overlapped an Edge container recreate (StartedAt 14:34:06 before, 15:04:34 after); AGENTS.md says to discard such a run and rerun
  it. It was rerun in the fix round: a fresh reset up to M47 (`db reset --local --no-seed --yes --version 20261202165635`; its
  fingerprint, audit and 47-entry history byte-equal to the M47 baseline), then the same two files through the settling wrapper
  with Edge stable (StartedAt 16:02:04 before and after): the same seven cases failed for the same reasons and 19 passed, among
  them the file-only "ships M48…" case, which passes once the migration file exists (`db-red-on-m47-rerun.log`; both logs kept).
  A clean reset then restored M48, byte-equal to `replay2`. Reader provenance: `readback.mjs` was edited after its first use (the
  replay1 readback) so that it records, instead of throwing on, a differing body for the economy control run; the earlier readers
  and scripts (`capture.mjs`, `bodies.mjs`, `provenance.mjs`, the compose, generate and complete scripts) were not hashed before
  they first ran. Their hashes were recorded before the economy-chain and `replay2` readbacks and still verify
  (`reader-hashes.txt`); the fix round's scripts were hashed before use (`reader-hashes-fix1.txt`).
- **Release** (each step needs Avi's go): with M47 in linked history, `db push --dry-run --skip-vault --agent no --output-format
  json` must list exactly M48 (`dryRun` true, `upToDate` false, empty `seeds` and `roles`), then `db push --skip-vault`; verify it
  in linked history. Push while the Winter pass is still a draft, in a quiet window: the five CHECK replacements take ACCESS
  EXCLUSIVE on `entitlement_products`, `season_passes`, `season_pass_milestones`, `entitlements` and `gladiators` while they check
  the existing rows, and the view replacement on `owner_state`. Pushing M48 alone is safe for the 2.0.1 client while the pass is
  a draft: the Season pass read answers `phase: 'empty'` with no season, which that client accepts. Deploy `game-command` (shared
  contracts). Read-back: `select count(*) from private.season_pass_milestones m join private.season_passes s on s.id=m.season_id
  where s.access_sku='season-pass-winter'` is 5 and the pass is still `draft`. The gate is publishing the pass, not pushing M48:
  publish only after the 2.0.2 client, which accepts five rewards and an early sale end, is live, with a UTC-midnight sale end, as
  in [Publishing the Winter pass](payments.md#publishing-the-winter-pass).

## Level-30 switch with work in progress (M47, patch 2.0.1), verified locally only

`20261202165635_pve30_in_flight.sql` follows M46 and lets release step 8b's level-30 switch run while PvE work is in progress. On
2026-12-02 production (2.0, rules v3 active, v4 retained) had 3–15 Training, expedition or dungeon activities in progress in each of
the last 18 slots, and `private.activate_pve30()` refused while any was not completed, so the switch could never run. The refusal kept
pre-v4 work from settling after the switch: the worker settles each job under its own frozen version, so a v3 trip can end at level 31
or at level 30 with XP and a v3 Training adds points uncapped, which the unchanged v4 guard `private.guard_pve30_progression` refuses
(23514). Avi chose to fix the switch: work already running finishes under its own rules, then is capped at level 30 and 140 points.
The source is `supabase/sql/55-pve30-in-flight.sql` (SHA-256 `6123b904ce42ac09c4b5b3f6e2513db765d907f7fc2ca56a80c2e0915bfb348e`),
which restates four functions with the minimal change and each one's ACL as its last ACL statement states it. The sealed migration
SHA-256 is `65ca01d981e25680a8ba1b99db77f55788cd68e9f5ed31666461e015750d5e12`. Replacing the functions locks no table; no Edge or
TypeScript change. Evidence: parent `logs/p201-m47-20261202/`.

- **What changes.** `activate_pve30` (from SQL42) refuses only while a boundary is open (55000, the same message); every other check
  stays (v3 with v4 retained, read committed, the current slot published). `settle_rewards` (from SQL42): a Training frozen under a
  version other than v4 and settled while v4 is active credits at most `greatest(0, 140 - earned)`, reported as `attributePoints`.
  `expedition_rewards` (from SQL42) and `dungeon_rewards` (from SQL51): a plan whose `rulesVersion` is not v4 (unversioned counts as
  not v4) settled while v4 is active writes `least(level, 30)` and XP 0 at level 30. Every existing check is kept; v4 work, and all
  work while v4 is inactive, settles exactly as before. A bot's Training completes without a grant, so it only blocked the switch.
- **Generation.** The labelled stack was reset to M46 (`db reset --local --no-seed --yes`); its fingerprint (3,031 lines), access
  audit (1,208 rows) and history (46 entries) matched the sealed M46 `replay2` files byte for byte. SQL55 applied once through the
  psql fallback; the fingerprint changed in exactly the four functions' body hashes (ACLs, invoker and `search_path=""` unchanged),
  the audit and history not at all, and source lint passed. CLI 2.120.0 ran `db pull pve30_in_flight --local --schema public,private
  --diff-engine pg-delta --yes` (16:56:33–16:56:42 UTC, image list unchanged). The 280-line draft (SHA-256 `b89d2481…697307f7a`) held
  `SET LOCAL check_function_bodies = off` and the four functions, each body byte-identical to the source's.
- **Completion** (`complete-m47.mjs`, hashed before use): a provenance header, each function's source revoke and grant right after
  it (CREATE OR REPLACE keeps grants, so none was generated), and the schema reload last; the generated order is kept. 316 lines, LF.
- **Replay.** Two clean M01–M47 resets each matched the source-applied fingerprint and audit byte for byte and added exactly M47 to
  history (47 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, the same findings as M46. Readback: the four
  functions invoker, volatile, `search_path=""`, bodies equal to SQL55; `activate_pve30` `{postgres=X/postgres}`, the other three
  `{postgres=X/postgres,service_role=X/postgres}`; the guard and its trigger unchanged.
- **Tests.** `tests/db/pve30.test.ts` "level-30 activation with work in progress" (22 cases). On M46 ten failed: the switch with a v3
  Training and a v3 expedition in progress, and the end-to-end case, with 55000; two v3 Training cases and six pre-v4 trip cases
  (expedition and dungeon: past level 30, level 30 with XP, an unversioned plan) with 23514. The open-boundary refusal, the v4 Training
  allowance, a v3 Training before the switch, low-level and pre-switch trips, v4 trips and the v4 capped-progression refusal passed
  on both. The end-to-end case runs a real v3 morning (one Training at level 35, two Woodland trips at level 31 and at level 29 with
  2,899 XP), switches at minute 1 of that published slot (a clock stand-in restored in the same transaction, byte-checked), opens the
  next boundary under v4 and drains the slot with the real worker: every job completed, the boundary complete, all three at level 30
  with 0 XP and at most 140 points. "Ships M47…" pins the migration's shape; it failed on the as-generated draft and on each of 12
  mutants, the file then restored byte for byte. `tests/db/economy.test.ts` `reapplyEconomy()` ends with `[55, 'pve30-in-flight']`:
  without it the chain left SQL42/SQL51's `settle_rewards`, `expedition_rewards` and `dungeon_rewards` installed (control run).
  Design Edge was restarted hidden with fake PayPal and settled before each suite (worker 401, StartedAt stable during it). Focused
  DB (pve30, expeditions, dungeons, hard-mode, economy, titles, retention, access-matrix): 288/288 in 8 files. Full DB: 1,118/1,118
  in 72 files (907 s). Vitest 4,562/4,562 in 326 files; typecheck passed (TypeScript, the Edge entrypoint check, six Deno tests).
- **Release** (each step needs Avi's go): after M46's push, or together with it, `db push --dry-run --skip-vault --agent no
  --output-format json` must list exactly M46 and M47 (`dryRun` true, `upToDate` false, empty `seeds` and `roles`), then
  `db push --skip-vault`; verify both in linked history. M47 needs no Edge deploy (M46's `game-command` deploy stands). Read-back:
  `select position('public.activities' in prosrc) = 0 from pg_proc where oid = 'private.activate_pve30()'::regprocedure` is true.
  Then step 8b's `select private.activate_pve30();` needs only no open boundary and the current slot published, not a slot without
  PvE work. After it, watch the next boundary settle the switched slot: no settlement job in `operator`, no 23514, the boundary
  complete.

## Quality Evaluation Lead (M46, patch 2.0.1), verified locally only

`20261202135417_quality_title.sql` follows M45 and is Patch 2.0.1's one database change: a third hand-given title,
`quality-evaluation-lead` (shown as "QEL" with the rule line "Quality Evaluation Lead"; first drafted as "Quality Evaluation Lead" with "Finds the bugs before they find you", which the source's header comment keeps; Avi renamed it the same day so the camp label shows in full. Names live only in TITLES_V1, so M46 is unchanged; measure `award`,
threshold 1, untiered, after `high-ground`; Avi, 2026-12-02, [roadmap](../ROADMAP.md)). Its source is
`supabase/sql/54-quality-title.sql` (SHA-256 `bfff64c0626949194d404ae4db1c0ff778e29a8ddfefbd69fbf297bb50afb108`), which
restates `private.title_rules()` from `50-raids.sql` with the one new row (40 rules) and its 45-pioneer ACL (EXECUTE for
`service_role` only). The sealed migration SHA-256 is `5d070f2d8d5f6ebc7e749437f52ca0912f40aeaa74a1685de6fa3581cf2cd8ad`.
`private.give_title` is unchanged: it already accepts any rule whose measure is `award`, and `private.award_titles` skips that
measure. Replacing the function locks no table. Evidence: parent `logs/p201-m46-20261202/`.

- **Generation.** The labelled stack was reset to M45 (`db reset --local --no-seed --yes`); its fingerprint (3,031 lines) and
  access audit (1,208 rows) matched the sealed M45 `replay2` files byte for byte. SQL54 applied once through the psql fallback;
  the fingerprint changed in exactly one line (`title_rules`' body hash), the audit and history not at all, and source lint
  passed. CLI 2.120.0 ran `db pull quality_title --local --schema public,private --diff-engine pg-delta --yes`
  (13:54:15–13:54:24 UTC, image list unchanged). The 52-line draft (SHA-256 `7396add6…4df4735`) held `SET LOCAL
  check_function_bodies = off` and the one function, its body byte-identical to the source's.
- **Completion** (`complete-m46.mjs`, hashed before use): a provenance header, the source's revoke and grant on `title_rules`
  after the function (CREATE OR REPLACE keeps grants, so none was generated), and the schema reload last. 72 lines, LF only.
- **Replay.** Two clean M01–M46 resets each matched the source-applied fingerprint and audit byte for byte and added exactly M46
  to history (46 entries). Lint passed; advisors gave 125 INFO and no WARN or ERROR, as for M45. Readback: `title_rules`
  immutable, invoker, `search_path=""`, `{postgres=X/postgres,service_role=X/postgres}`, 40 rules; `give_title` still
  `{postgres=X/postgres}`.
- **Tests.** `tests/db/awards.test.ts` gives Quality Evaluation Lead once (worn, notice, actor, count), changes nothing on a
  second call, refuses a non-holder's wear, and pins M46's shape ("ships M46…"; it failed on the as-generated draft and on each
  of 12 mutants, the file then restored byte for byte). `tests/db/titles.test.ts` pins 40 rules. On M45 the two behavioural
  cases failed (39 rules; `give_title` refused the id with 23514). `tests/db/economy.test.ts` `reapplyEconomy()` ends with
  `[54, 'quality-title']`, because re-committing SQL22–24 restores older rule lists (the M34 lesson).
- **Release** (each step needs Avi's go): `db push --dry-run --skip-vault --agent no --output-format json` lists exactly this
  file, then `db push --skip-vault`; then deploy `game-command`, whose `wear-title` check reads the shared catalog (as for
  M29), and the client; then `select private.give_title(<id>, 'quality-evaluation-lead')`, answering `{"ok": true, "given":
  true, "worn": "quality-evaluation-lead"}`. Read-back: `select jsonb_array_length(private.title_rules())` is 40.

## Security fixes (M45), verified locally only

`20261129131256_security_2.sql` follows M44 and adds the database changes for the Patch 2.0 security review and the coupon wrong-code limit. The sealed artifact was committed as `5c1ecee`. It adds four routines and one trigger, replaces five routines in place, and alters columns and CHECKs on two existing tables. The SHA-256 of `supabase/sql/53-security-2.sql` is `20192b8f34e58b9525da65dd237c765a0f431e0d3a988d7517475d554aade64a`. The sealed migration SHA-256 is `6a0b82e5b5e03aa334069c39ee0f1a9f9d16ff574951619a75a5d25a323a6efe`. [Seal](../../../logs/p20-m45-20261129/seal.json), [Completion guide](../../../logs/p20-m45-20261129/completion-guide.md)

- **Payment provenance and reconciliation.** The database owner can audit live payment provenance. The new `payment_settings` trigger guards switching to live or opening live checkout when test-backed PayPal grants or unresolved test orders exist. Closing checkout stays available. The apply-time guard checks an already-live installation. Failed paid or review sweeps use a separate ten-minute retry timestamp and preserve the time of the last successful check. [Payments runbook](payments.md#checkout-and-prices)
- **Private reads and raid seeds.** Private owner reads share the per-account command rate window. The read limiter writes to the existing attempt history. Newly created raids use random seeds, and existing runs and jobs retain their stored seeds.
- **Coupons.** The wrong-code budget is 20 misses per account per four-hour game day. Valid redemptions and receipt replays bypass the miss budget. The guarded `utc_day` to `game_day` rename preserves the legacy counter row. A miss in a different game-day bucket replaces that bucket. The altered coupon and provider-order tables retain their RLS, policies and service access. [Readback](../../../logs/p20-m45-20261129/replay2-readback.txt)
- **Locks (hosted push).** The whole-file and statement-by-statement probes agreed across 27 statements and six distinct relation-lock records. The whole-file rehearsal took 184 ms on clean local M44. Both runs rolled back to the sealed M44 fingerprint and 44-entry history with all nine new-object category counts at zero. The strongest modes and the first zero-based statements that took them were as follows. [Lock probe](../../../logs/p20-m45-20261129/lock-probe.json), [Lock attribution](../../../logs/p20-m45-20261129/lock-attribution.json)
  - `AccessExclusiveLock` at #5 on `public.payment_settings` during the guarded trigger drop, at #8 on `private.payment_provider_orders` while adding `sweep_retry_at_ms`, and at #16 on `private.coupon_failures` during the guarded rename.
  - `AccessShareLock` at #7 on `public.payment_settings_pkey` during the provenance check.
  - The probe recorded zero advisory locks. The focused controls reproduced the column-add, CHECK-replacement, rename and trigger lock modes. Replacing `payment_orders_due(integer)` took no application relation locks. ACCESS EXCLUSIVE can block reads and writes until commit. The local rehearsal measured lock modes and order on a clean database. Hosted wait and hold times depend on existing data and concurrent transactions. [Lock controls](../../../logs/p20-m45-20261129/lock-attribution.txt)

**Order (2.0 release)**

With Avi’s go, apply M45 after M44 to the intended hosted project and deploy the matching Edge code from `5c1ecee` before opening the affected game and payment paths. Run `db push --dry-run --skip-vault --agent no --output-format json` and require `dryRun: true`, `upToDate: false`, exactly the sealed M45 filename, and empty `seeds` and `roles`. Then run `db push --skip-vault --agent no --output-format json` and verify M45 in linked history. For a live payment target, follow the owner-only provenance audit before opening traffic. [M44 release order](#20-content-m44-verified-locally-only), [Payments runbook](payments.md#checkout-and-prices)

**Generation and replay.** On 2026-11-29 Design passed preflight at `1b0e54c` and reset the labelled local stack to M44 (`20261129105119`) with `--no-seed`. The baseline matched the sealed M44 `replay2` files byte for byte across 3,022 fingerprint lines, 1,206 audit rows, 158 row facts and 44 history entries. SQL53 applied in one transaction and left the history byte-identical to M44. Source lint passed before generation. [Baseline](../../../logs/p20-m45-20261129/baseline.log), [Source](../../../logs/p20-m45-20261129/source.log), [Source lint](../../../logs/p20-m45-20261129/lint-source.log)

CLI 2.120.0 ran `db pull security_2 --local --schema public,private --diff-engine pg-delta --yes` from 13:12:54.9915960 to 13:13:03.2440852 UTC with cached images and no image events. The raw 416-line draft has SHA-256 `4cd56fdf807057970e49a6ddc2ba501cb62ab30d3eab7710fd20fc741ab05ade`. It dropped `private.coupon_failures.utc_day` and added `game_day` as a separate column. It also deparsed the three named CHECKs, rendering the coupon `BETWEEN` as an `AND` expression. It reformatted routine declarations, emitted eight role-by-role revokes and six grants, and omitted both `DO` blocks, the guarded trigger drop and `NOTIFY`. All nine function bodies already matched SQL53 byte for byte. [Generation window](../../../logs/p20-m45-20261129/generation-window.txt), [Raw draft](../../../logs/p20-m45-20261129/as-generated-20261129131256_security_2.sql), [Function and rename comparison](../../../logs/p20-m45-20261129/restated-vs-committed.json)

Completion kept the generated `SET LOCAL` preamble and the 26 SQL53 statements in source order. It restored the two `DO` blocks, including the guarded in-place rename, the six source revokes and three grants, the trigger drop and create, the retry column, all three CHECKs with their source predicates, and the final PostgREST reload. The sealed draft is 372 lines. [Completion review](../../../logs/p20-m45-20261129/codex-complete-last.txt), [Seal check](../../../logs/p20-m45-20261129/check.log), [Seal log](../../../logs/p20-m45-20261129/seal.log)

Both M01–M45 migration-only replays matched the source-applied fingerprint (3,031 lines), access audit (1,208 rows), row facts (161 lines) and readback (97 lines) byte for byte. Each added exactly M45 to history. The access audit added only the service EXECUTE grants for `consume_read_rate(uuid)` and `mark_payment_check_failed(uuid)`, with zero removals. Readback verified four inspected relations, zero new tables, nine SQL53 routines and three existing cron routines, all security invoker with empty search paths. The provenance counter is STABLE and the other eight SQL53 routines are VOLATILE. It confirmed the row-level payment-settings trigger without a `WHEN` predicate, all three validated CHECKs, `game_day bigint NOT NULL` at ordinal 2 and the nullable retry column at ordinal 13. The inherited row facts, closed fake payment settings and three active cron registrations matched M44. The clean reset had zero coupon failure and payment provider order rows. SQL53 creates no seed rows. [Replay comparison](../../../logs/p20-m45-20261129/replay.compare.json), [Second replay comparison](../../../logs/p20-m45-20261129/replay2.compare.json), [Readback](../../../logs/p20-m45-20261129/replay2-readback.txt), [Access delta](../../../logs/p20-m45-20261129/replay2.audit.delta.json)

Both replays passed public/private lint. Advisors reported the same 125 INFO findings as M44 on both runs, with zero additions, removals, WARN or ERROR. Edge StartedAt remained `2026-11-29T12:43:31.894496266Z` through preflight, generation, both replays and the lock probe. [Replay inspection](../../../logs/p20-m45-20261129/inspect-replay.log), [Second replay inspection](../../../logs/p20-m45-20261129/inspect-replay2.log), [Advisors](../../../logs/p20-m45-20261129/advisors-compare-replay2.log)

**Populated rename control.** Claude reset to M44 and inserted a synthetic `coupon_failures` row with `utc_day = 20421` and `failures = 7`. The control restored normal trigger enforcement before applying the sealed M45 file inside the same transaction. It read `utc_day` at ordinal 2 before application and `game_day` at ordinal 2 afterward, with the row still reading `20421|7`. It rolled back and then reset cleanly through M45. Commit `3cc4606` records the approved generated-rename check. [Control script](../../../logs/p20-m45-20261129/rename-control.ps1), [M44 control reset](../../../logs/p20-m45-20261129/control-reset-m44.log), [Control readback](../../../logs/p20-m45-20261129/control-apply.log), [M45 control reset](../../../logs/p20-m45-20261129/control-reset-m45.log)

**Tests.** Design Edge restarted in a hidden process with fake PayPal. The fixture health check passed, and the initial StartedAt was `2026-11-29T13:19:39.169857212Z`. The feature DB suite passed 174/174 in 13 files in 72.07 s. The affected suite passed 261/261 in 13 files in 314.71 s. The full suite passed 1,094/1,094 in 72 files in 837.59 s. Edge recreated while settling before each suite, returned the worker’s own `401 unauthenticated`, and stayed stable during the suites at `2026-11-29T13:19:46.391046024Z`, `2026-11-29T13:21:34.889789471Z` and `2026-11-29T13:27:26.892516157Z` respectively. The post-suite migration-only reset preserved StartedAt and matched all four `replay2` files byte for byte. [Fixture health](../../../logs/p20-m45-20261129/fake-reach.log), [Feature DB](../../../logs/p20-m45-20261129/db-feature.log), [Affected DB](../../../logs/p20-m45-20261129/db-affected.log), [Full DB](../../../logs/p20-m45-20261129/db-full.log), [Post-gate](../../../logs/p20-m45-20261129/post-gate.log)

Vitest passed 4,544/4,544 in 323 files in 29.55 s. Typecheck passed TypeScript, eight Edge entrypoint checks and all six Deno tests. The serial desktop and mobile development run across eight specs passed 197 tests with one skip in 5.6 minutes. The isolated production build generated 18 static pages, and the static scan verified seven fixed routes and 214 assets. The static run skipped all 198 fixture-only cases. Claude ran steps 1–4 with `part1.ps1`, steps 5–8 with `part2.ps1`, and steps 9–11 with `part3.ps1`. [Vitest](../../../logs/p20-m45-20261129/vitest.log), [Typecheck](../../../logs/p20-m45-20261129/typecheck.log), [Development browser](../../../logs/p20-m45-20261129/browser-dev.log), [Production build](../../../logs/p20-m45-20261129/browser-build.log), [Static scan](../../../logs/p20-m45-20261129/browser-static-scan.log), [Static browser](../../../logs/p20-m45-20261129/browser-static.log), [Part 1](../../../logs/p20-m45-20261129/part1.ps1), [Part 2](../../../logs/p20-m45-20261129/part2.ps1), [Part 3](../../../logs/p20-m45-20261129/part3.ps1)

## 2.0 content (M44), verified locally only

`20261129105119_content_2_0.sql` follows M43 and combines the remaining 13 Patch 2.0 SQL sources in one migration. The sealed artifact was committed as `ca04bd4`. It adds 35 RLS-enabled tables and 111 functions, restates 60 installed functions, and replaces `public.owner_state` in place. The SHA-256 of the source bytes concatenated in apply order is `a2504d467e226a49859a1fda20b44e6fe59c49643477f871fa2b503d11898ba3`. The sealed migration SHA-256 is `488c156b6cf57f3fec2a96fedae8b8c2509908391af63a1d230d54e9abc8e954`. [Seal](../../../logs/p20-m44-20261129/seal.json), [Completion guide](../../../logs/p20-m44-20261129/completion-guide.md)

- **Season Pass, skins and crossovers.** The Winter pass seeds a draft with free and cosmetic tracks and four milestones. The catalog gains the pass, three standalone skins and the Copper Lantern event skin. Lantern Vigil ships as a draft. The existing direct Supporter catalog and own-order policies stay scoped to the three original products. The season and crossover paths use their own guarded reads and checkout rules.
- **PvE progression, roles, raids and Hard mode.** Rules v4 is seeded inactive. The migration adds level-30 PvE, The Deep, targeting, role presets and progress, raid booking and settlement, and Hard unlocks. It backfills the earliest qualifying Skychain proof and receipted Normal boss wins where the evidence still exists. The weapon retune accepts the original and revised item damage rolls so existing grants retain their stats.
- **Homes, Pioneer and rotations.** The migration seeds Home settings, three tiers, the trophy catalog and nine signup-source codes. The Pioneer grant and launch marker are written during the separate fenced v3 cutover. Schedule rotations and day overrides ship with rollout unset. The three existing cron registrations retain their schedules and commands. [Row facts](../../../logs/p20-m44-20261129/source.facts.txt), [Readback](../../../logs/p20-m44-20261129/replay2-readback.txt)
- **Locks (hosted push).** Whole-file and statement-by-statement probes agreed across 506 statements and 382 distinct lock records on a clean local M43 database. The whole-file rehearsal took 343 ms. Both probes rolled back to the sealed M43 fingerprint and 43-entry history with all nine new-object category counts at zero. The strongest mode per existing relation or index is listed with the first zero-based statement that took that mode. [Lock probe](../../../logs/p20-m44-20261129/lock-probe.json), [Lock attribution](../../../logs/p20-m44-20261129/lock-attribution.json)
  - `AccessExclusiveLock` (22) — #5 `public.paid_catalog` · #29 `public.entitlements` · #33 `private.coupons` · #34 `public.gladiators` · #89 `public.payment_orders` · #113 `public.activities` · #116 `private.dungeon_parties` · #118 `private.dungeon_runs` · #120 `private.friend_spars` · #122 `public.item_firsts` · #203 `private.coordinator` · #205 `private.boundaries`.
  - `AccessExclusiveLock` (continued) — #208 `public.world_revision_state` (add `dungeon_targeting_from_slot`) · #236 `private.social_send_limits` · #271 `public.gladiator_titles` · #314 `public.schedules` · #318 `private.activity_snapshots` · #362 `public.game_messages` · #394 `private.payment_provider_orders` · #444 `private.dungeon_party_members` · #462 `public.wallet_ledger` · #502 `public.owner_state` (replace the invoker view).
  - `ShareRowExclusiveLock` (3) — #11 `auth.users`, `public.operation_receipts` · #227 `private.friend_links`.
  - `RowExclusiveLock` (4) — #75 `public.paid_catalog_pkey` · #96 `private.rules_versions`, `private.rules_versions_one_active_idx`, `private.rules_versions_pkey`.
  - `AccessShareLock` (36) — #11 `auth.users_pkey`, `public.operation_receipts_receipt_id_key` · #29 `public.entitlements_one_active`, `public.entitlements_order_id_key`, `public.entitlements_pkey`, `public.entitlements_redemption_id_key` · #124 `public.gladiators_pkey` · #128 `public.activities_pkey` · #224 `public.gladiator_titles_pkey` · #227 `private.friend_links_pkey` · #407 `private.dungeon_parties_pkey` · #451 `public.activities_gladiator_id_slot_index_key`, `public.activities_receipt_id_key`, `public.activities_replay_available_idx`, `public.activities_slot_status_idx`.
  - `AccessShareLock` (continued) — #492 `private.bots`, `private.bots_gladiator_id_key`, `private.bots_pkey`, `private.settled_slots`, `private.settled_slots_activity_id_key`, `private.settled_slots_pkey`, `private.settled_slots_receipt_id_key` · #502 `public.attribute_resets`, `public.builds`, `public.character_rests`, `public.daily_rewards`, `public.item_instances`, `public.message_reads`, `public.notification_marks`, `public.npc_sales`, `public.owned_cosmetics`, `public.potion_set_asides`, `public.reservations`, `public.stamina_potion_days`, `public.title_counters`, `public.wallets`.
  - The event-offer guard took the sole exclusive advisory lock at #401, during the seed insert. The focused controls reproduced the foreign-key, column, CHECK, view, index and trigger lock modes. Replacing `cleanup_tick()` took no application relation locks. ACCESS EXCLUSIVE locks can block reads and writes until commit. The rehearsal measures the clean local database. Hosted duration also depends on existing data and concurrent transactions. [Lock controls](../../../logs/p20-m44-20261129/lock-attribution.txt)

**Order (2.0 release)**

Have the compatible Edge functions in place first, including `game-command`, `game-worker`, `season-pass`, `crossovers` and the payment functions. With Avi’s go, apply M44 after M43 to the intended hosted project. Run `db push --dry-run --skip-vault --agent no --output-format json` and require `dryRun: true`, `upToDate: false`, exactly the sealed M44 filename, and empty `seeds` and `roles`. Then run `db push --skip-vault --agent no --output-format json` and verify M44 in linked history before enabling the corresponding client features. Keep operator cutovers and checkout activation on their existing release steps. [M43 release order](#friends-and-parties-m43-verified-locally-only), [Payments release order](#payments-m42-verified-locally-only)

**Generation and replay.** On 2026-11-29 Design passed preflight at `4781c85` and reset the labelled local stack to M43 (`20261125191248`) with `--no-seed`. The baseline matched the final sealed M43 `replay2` files byte for byte across 2,260 fingerprint lines, 987 audit rows, 72 row facts and 43 history entries. All 13 sources applied in the order below, source lint exited 0, and migration history stayed byte-identical to M43. [Baseline](../../../logs/p20-m44-20261129/baseline.log), [Source](../../../logs/p20-m44-20261129/source.log), [Per-file application](../../../logs/p20-m44-20261129/apply-source.log)

| Source under `supabase/sql/` | SHA-256 in apply order |
| --- | --- |
| `40-season-pass.sql` | `f6446653d5c1efbb30f0a29ea903c30778b7e4dece824bda58f756739d97ef56` |
| `41-skins.sql` | `8eb201321ff77e9e5ded48cb7c7115f8bdeaadb1f3c00bff04497b1201404016` |
| `42-pve30.sql` | `1be563b4d92236d1661c5dec85a019300029d5e9826270b5d57f46a95c2c8f8f` |
| `43-strategy.sql` | `60a78d036dbbfda1ffeb90c43fe2f9ddbec78ea59996fb41fae89a2315d95644` |
| `44-homes.sql` | `7f94c91ae9179e14b782e57fe2286ca7ab319751155a35ef3a16a3c89e416e7c` |
| `45-pioneer.sql` | `7d04e4d00c7c06e7f8b9373971c65fabbd761f37f5b93ac4eac5e750d106ecca` |
| `46-roles.sql` | `853ea1f2655de8b898e6e0c3aad5c4d3575d37c3acf464b7031ebfd2ec5543d6` |
| `48-rotations.sql` | `3b52b91fb33dfadaf9d7646f2034caa6eb1cb395c7ddd2d2a8e1debd7bae27b0` |
| `49-crossovers.sql` | `a6dfef84775aaf5ac83e609b157b93cee503dc15c4145038caa692977024351b` |
| `50-raids.sql` | `b37be1008348ea6c4f2a85bf90b284ab6f5190770b1a8cfebdd722036b756665` |
| `51-hard-mode.sql` | `ae25aa255f5a90803f919f153f91acbb423c0dce4ef8fb283103828ce5bac64f` |
| `52-clock-volatility.sql` | `24dbcec2c26b85228fd42ca16babe166c9520d0f55734763b82e92eea07e70a2` |
| `pve30-weapon-retune.sql` | `954154c4906e6fd8c96d419171e09f47981733ea14217c30d7a17e344775d2e7` |

CLI 2.120.0 ran `db pull content_2_0 --local --schema public,private --diff-engine pg-delta --yes` from 10:51:17.9772449 to 10:51:26.1338232 UTC with cached images and no image events. The raw 11,687-line draft has SHA-256 `de30c4e6f5e73fd3618c09f70455948ffe1802b05781bd6a7c546863b9e7a48e`. It emitted 490 role-by-role ACL statements, placed 53 foreign keys and seven function-dependent CHECKs late in the draft, moved the generated `season_pass_reward_claims.access_key` from ordinal 9 to 11, and dropped and recreated `owner_state`. Its 170 function bodies already matched their final sources. It omitted the unchanged `private.accept_tournament_result(uuid,jsonb)` restatement, all 19 inserts, eight PostgREST notifications and six source `DO` blocks. [Generation window](../../../logs/p20-m44-20261129/generation-window.txt), [Raw draft](../../../logs/p20-m44-20261129/as-generated-20261129105119_content_2_0.sql), [Function comparison](../../../logs/p20-m44-20261129/restated-vs-committed.json)

Completion kept the generated `SET LOCAL` preamble and used source dependency order. It restored the generated column position, 45 grants and 40 revokes, RLS and policies, all 15 trigger definitions and their predicates, and the final invoker view in place with its ACL. It named 89 table CHECKs and 14 formerly inline column CHECKs, and installed five superseded CHECKs directly in their final forms. It kept all 171 last function definitions byte for byte. The 33 restored statements include the seed and history backfill inserts, three access blocks, two CHECK transitions, the Hard-mode prerequisite and the eight schema reload notifications. The sealed draft is 9,473 lines. [Completion review](../../../logs/p20-m44-20261129/codex-complete-last.txt), [Seal check](../../../logs/p20-m44-20261129/check.log), [Seal log](../../../logs/p20-m44-20261129/seal.log)

Both M01–M44 migration-only replays matched the source-applied fingerprint (3,022 lines), access audit (1,206 rows), row facts (158 lines) and readback (1,593 lines) byte for byte. Each added exactly M44 to history. The audit adds 221 rows and removes the two superseded catalog and payment-order policy rows. Readback confirms 57 relations, RLS on all 35 new tables, 174 security-invoker functions with empty search paths including the three existing cron or dispatch routines, the named Hard-mode CHECKs with NULL guards, trigger predicates, and three unchanged active cron jobs. The facts include 48 seeded rows, two zero-row history backfills on the clean baseline, and an empty Pioneer launch marker. [Replay comparison](../../../logs/p20-m44-20261129/replay.compare.json), [Second replay comparison](../../../logs/p20-m44-20261129/replay2.compare.json), [Access delta](../../../logs/p20-m44-20261129/replay2.audit.delta.json), [Readback](../../../logs/p20-m44-20261129/replay2-readback.txt)

Public/private lint passed on the source-applied schema and both replays. Advisors reported 125 INFO findings on each replay and zero WARN or ERROR, compared with 90 INFO on M43. The 36 additions comprise 28 unused indexes on the fresh database, five foreign keys without covering indexes and three RLS-enabled private catalog or activation tables with no policy. The old `entitlements_sku_fkey` finding was removed. Edge StartedAt stayed at `2026-11-29T10:07:41.609510511Z` through preflight, baseline, source application, generation, both replays and the lock probe. [Source lint](../../../logs/p20-m44-20261129/lint-source.log), [Replay inspection](../../../logs/p20-m44-20261129/inspect-replay.log), [Second replay inspection](../../../logs/p20-m44-20261129/inspect-replay2.log), [Advisors](../../../logs/p20-m44-20261129/advisors-compare-replay2.log)

**Tests.** Design Edge was restarted in a hidden process with fake PayPal. The fixture health check passed and the initial Edge StartedAt was `2026-11-29T11:02:56.827894857Z`. The focused DB suite passed 376/376 in 21 files in 358.99 s. The full suite passed 1,076/1,076 in 71 files in 836.33 s. Edge was recreated while settling before each suite, returned the worker’s own `401 unauthenticated`, and kept StartedAt stable during each suite at `2026-11-29T11:03:03.397449563Z` and `2026-11-29T11:09:39.093847799Z` respectively. The final migration-only reset preserved StartedAt and matched all four `replay2` files byte for byte. [Fixture health](../../../logs/p20-m44-20261129/fake-reach.log), [Focused DB](../../../logs/p20-m44-20261129/focused-db.log), [Full DB](../../../logs/p20-m44-20261129/full-db.log), [Post-gate](../../../logs/p20-m44-20261129/post-gate.log)

The first Vitest run passed 4,513 tests and failed three migration-reading tests. The rule-retention checker failed to accept the inactive v4 seed with `ON CONFLICT (version) DO NOTHING`, and the deployed checker counted the `cleanup_tick()` restatement as another routine. Both checkers were updated in `ca04bd4`. The rerun passed 4,516/4,516 in 321 files in 32.23 s. Typecheck passed TypeScript, eight Edge entrypoint checks and all six Deno tests. [First unit run](../../../logs/p20-m44-20261129/attempt1-units/vitest.log), [Vitest rerun](../../../logs/p20-m44-20261129/vitest.log), [Typecheck](../../../logs/p20-m44-20261129/typecheck.log)

The serial desktop and mobile development run across 16 specs passed 375 tests with one skip in 11.3 minutes. The isolated production export and static scan passed. The scan verified seven fixed routes and 214 assets. The static run passed four tests and skipped 372 fixture-only tests in 9.0 s. Claude ran steps 1–4 with `part1.ps1`, steps 5–8 with `part2.ps1`, and steps 9–11 with `part3.ps1` and `part3b.ps1`, resuming at the unit rerun. [Browser dev](../../../logs/p20-m44-20261129/browser-dev.log), [Production build](../../../logs/p20-m44-20261129/browser-build.log), [Static scan](../../../logs/p20-m44-20261129/browser-static-scan.log), [Static browser](../../../logs/p20-m44-20261129/browser-static.log), [Part 1](../../../logs/p20-m44-20261129/part1.ps1), [Part 2](../../../logs/p20-m44-20261129/part2.ps1), [Part 3](../../../logs/p20-m44-20261129/part3.ps1), [Part 3b](../../../logs/p20-m44-20261129/part3b.ps1)

## Friends and parties (M43), verified locally only

`20261125191248_friends_parties.sql` follows M42 and adds the database side of Patch 2.0 Friends, free spar and dated dungeon parties. It adds six RLS-enabled private tables, six policies, 20 functions and one trigger, and replaces seven installed functions in place. The 30 source definitions yield 27 final functions, all security invoker with an empty search path. Claude tested `supabase/sql/37-friends.sql` then `supabase/sql/38-parties.sql` at `0a34582`. Their SHA-256 hashes are `c1d7bf47d36250116de96e4a9940f5920f0272098a822320aa32ed79aa85c9d5` and `3307f13442d9e371d62202dd75f685c89ac88da362fdd2ab3a62d79242db3031`. The SHA-256 of their concatenated bytes in that order is `581c289f73c45c531b1084eea895525aee320597f0f8362a0d9a326bf4788b00`. The sealed migration SHA-256 is `0a34138f5fe09a308b09475ea398f59d42d09ebf6309a6a1284fd0791ddde206`. [Friends plan](../superpowers/plans/2026-11-25-friends.md), [Parties plan](../superpowers/plans/2026-11-25-parties.md), [Seal](../../../logs/p20-m43-20261125/seal.json)

- **Friends and blocks.** `friend_links` stores one canonical relationship per account pair. The recipient must explicitly accept a request. `friend_blocks` and `social_send_limits` enforce private blocks, send limits and cooldowns. Blocking closes the relationship and pending invitations and hides accepted spar replays while the block remains. Social mutations use the existing daily receipt budget and committed receipts preserve retry behavior.
- **Free spar.** Acceptance freezes both builds, participant names and appearances, the rules version and seed in `friend_spars`. The existing worker claims accepted spars with leases, and the guard prevents later changes to the frozen inputs and completed result. Replays stay private to the participants and expire after seven days. Spars consume no stamina or schedule slot and earn no rewards or rating changes. The existing coordinate cron route reaches the restated `dispatch_workers` for spar dispatch and cleanup.
- **Dungeon parties.** `dungeon_parties` and `dungeon_party_members` store dated consent for one afternoon. A leader can invite up to two accepted friends. The slot guard serializes membership changes with the phase-5 snapshot. Eligible members are pinned together through the existing stamina and grouping stages. A duo gets a hired fighter and a lone eligible member stays in automatic grouping. Repeating schedules retain their existing revisions.
- **Locks (hosted push).** Whole-file and statement-by-statement probes agreed across 90 statements on a clean local M42 database. Both rolled back to the sealed M42 fingerprint and 42-entry history, with the M43 objects absent. Statement numbers below are zero-based. [Lock probe](../../../logs/p20-m43-20261125/lock-probe.json), [Lock attribution](../../../logs/p20-m43-20261125/lock-attribution.json)
  - The `friend_links` foreign keys first take SHARE ROW EXCLUSIVE and ACCESS SHARE on `auth.users` and `public.gladiators` at #4. Their primary-key indexes take ACCESS SHARE.
  - The `friend_spars` rules-version foreign key first takes the same table and index modes on `private.rules_versions` at #13.
  - The foreign-key controls reproduced those modes. The scheduler function replacement control took no application relation locks. The probe recorded no ACCESS EXCLUSIVE lock on an existing relation and no advisory locks. The foreign-key locks can delay writes until commit. The 329 ms whole-file rehearsal measures the clean local database.

**Order (2.0 release)**

With Avi’s approval, apply M43 after M42 using the migration-only dry run and push sequence in the Payments record. Have the compatible `game-command` and `game-worker` in place before enabling Friends and parties in the client. [Payments release order](#payments-m42-verified-locally-only), [Parties rollout](../superpowers/plans/2026-11-25-parties.md#3-wire-the-command-and-player-surfaces)

**Generation and replay.** On 2026-11-25 the labelled local stack was reset through `20261125101457` with `--no-seed`. The baseline matched the sealed M42 replay byte for byte across 2,073 fingerprint lines, 926 access rows, 66 row facts and 42 history entries. The first source lint flagged `public.dungeon_parties_read` as `STABLE` even though it reads a volatile clock. Commit `0a34582` marked it `VOLATILE`. A post-fix Parties and access check passed 53/53 in two files. The next preflight caught a stale source hash pin. After repinning, SQL37 and SQL38 applied in order, the 42-entry history stayed byte-identical and source lint exited 0. [Baseline](../../../logs/p20-m43-20261125/baseline.log), [Source](../../../logs/p20-m43-20261125/source.log)

CLI 2.120.0 ran `db pull friends_parties --local --schema public,private --diff-engine pg-delta --yes` from 19:12:47.6076936 to 19:12:56.2889725 UTC with cached images and no image events. The raw draft SHA-256 is `e49bf9a72815352e201f448d60a1a46bed4c39f8882e3da26c2a7511d9062e03`. The generator reordered the tables and indexes, moved the two generated `friend_spars` owner columns to trailing `ADD COLUMN` statements, deferred 18 foreign keys and the dungeon-level CHECK, and rendered CHECK expressions from the catalog. It flattened the RLS, policies and grants into individual statements, omitted explicit table revokes and the trigger drop, and emitted function ACLs role by role. Completion retained the generated `SET LOCAL` and both sources in order with the outer transaction markers removed. It restored inline column order, the exact CHECK and ACL statements, both policy blocks, the trigger pair, the three intermediate SQL37 definitions and both PostgREST reload notifications. All 27 final function bodies matched the raw draft byte for byte. The seal check normalized `timestamptz` to the catalog spelling `timestamp with time zone` for the two affected function grant signatures. Neither source adds seed data, refreshes projections or changes cron registrations. [Raw draft](../../../logs/p20-m43-20261125/as-generated-20261125191248_friends_parties.sql), [Function comparison](../../../logs/p20-m43-20261125/restated-vs-committed.json)

Both M01–M43 migration-only replays matched the source-applied fingerprint (2,260 lines), access audit (987 rows) and row facts (72 lines) byte for byte. Each added exactly M43 to history. The two readbacks matched across 210 lines. They confirmed all six tables have RLS and their `backend_only` policies, 41 indexes including constraint-backed indexes, the dependent dungeon CHECK, the widened send-limit CHECK, 27 invoker functions with empty search paths (25 service-executable and two owner-only), and the single `guard_friend_spar` trigger with no `WHEN` clause. The six new tables were empty, and all three existing cron registrations matched. Compared with M42, the audit adds 61 rows and removes zero. Lint passed on both replays. Advisors recorded 90 INFO findings and zero WARN or ERROR. All 28 additions were unused indexes on the fresh database. Edge StartedAt held at `2026-11-25T19:10:44.536237002Z` through baseline, generation, both replays and the lock probe. [Replay comparison](../../../logs/p20-m43-20261125/replay.compare.json), [Second replay comparison](../../../logs/p20-m43-20261125/replay2.compare.json), [Readback](../../../logs/p20-m43-20261125/replay-readback.txt), [Advisors](../../../logs/p20-m43-20261125/advisors-compare-replay2.log)

**Tests.** With Edge re-served for fake PayPal, the focused DB run passed 203/203 in eight files in 313.98 s. The full run passed 924/924 in 59 files in 783.12 s. Edge recreated while settling before each run. The worker returned its own `401 unauthenticated` and StartedAt stayed stable during each suite at `2026-11-25T19:19:35.069357902Z` and `2026-11-25T19:25:26.506557492Z` respectively. The final migration-only reset preserved Edge StartedAt and restored the second replay's fingerprint, audit, row facts and 43-entry history byte for byte. Vitest passed 3,997/3,997 in 261 files. Typecheck passed TypeScript, six Edge entrypoint checks and six Deno tests. [Focused DB](../../../logs/p20-m43-20261125/focused-db.log), [Full DB](../../../logs/p20-m43-20261125/full-db.log), [Post-gate](../../../logs/p20-m43-20261125/post-gate.log), [Vitest](../../../logs/p20-m43-20261125/vitest.log), [Typecheck](../../../logs/p20-m43-20261125/typecheck.log)

The default parallel development run used 16 workers and failed three `dungeon.spec.ts` cases twice because the map was still opening at the 5 s expectation, while CPU-heavy Codex jobs ran on the host. Both runs finished with 47 passes and three failures. The two affected tests passed in isolation both with and without the Sound `noAudio` line. The serial `--workers=1` run passed 50/50 across the Friends, Parties and Dungeon specs on desktop and mobile. The production build and static scan passed. The scan verified six routes and 117 assets. The static run passed two tests and skipped 48 fixture-only tests. Evidence is in parent `logs/p20-m43-20261125/`, with the earlier attempts in `p20-m43-attempt1/` and `p20-m43-attempt2/`. [Browser dev note](../../../logs/p20-m43-20261125/browser-dev-note.md), [Serial run](../../../logs/p20-m43-20261125/browser-dev-serial.log), [Static run](../../../logs/p20-m43-20261125/browser-static.log)

## Payments (M42), verified locally only

`20261125101457_payments.sql` follows M41 and adds the database side of the Patch 2.0 Supporter shop (payments plan, Task 14). It adds eleven RLS-enabled tables, eleven policies, 23 functions, five triggers and two nullable look columns on `public.gladiators`. It restates ten functions and the `public.owner_state` invoker view in place. All 33 function definitions are security invoker with an empty search path. The tested source is `supabase/sql/36-payments.sql` at `64f89c2` (SHA-256 `6562f7bc3e84d4c0701132f1e9891a63d2c0adb66c84b759b62d39c58bd1f89e`). The sealed migration SHA-256 is `96fa66b1ae1e2d2f9dd369fc42e4148e61b1372fcdaa4d581c5e3e90341fbeb1`. [Payments plan](../superpowers/plans/2026-11-17-2.0-payments.md)

- **Catalog, orders and entitlements.** The USD catalog seeds the Supporter Banner at 299 cents, the camp dog at 399 cents and +10 bag slots at 199 cents or 300 renown. Each cosmetic is limited to one per account and bag slots to three purchases across PayPal, renown and coupons. The singleton settings row starts with `checkout_enabled = false` and `environment = 'fake'`. Orders freeze their price and environment. Players can read the catalog and checkout switch, their own entitlements and the approved columns of their own orders. Provider order IDs, events and reversals stay behind backend access controls.
- **Settlement and guards.** `apply_payment_outcome` serializes per account, checks the order and provider facts, and grants at most once. Full refunds and reversals revoke the grant and remove the affected equipped look. Partial refunds and disputes go to review while any existing grant stays active. Guards enforce valid order creation, transitions and cleanup, immutable provider facts and revocation-only entitlement updates.
- **Bag capacity and Looks.** Each active bag-slot entitlement increases the base 60-slot bag by ten, to a maximum of 90. Refunds preserve items already in the bag. The owner view exposes capacity and Looks. Deferred constraint triggers republish ownership changes for Arena banners on `owned_cosmetics` and paid cosmetics on `entitlements`. The one-time `refresh_projections()` call refreshes existing characters. Renown purchases, coupon redemption and look changes count toward the daily receipt budget.
- **Coupons and reconciliation.** Coupon codes are stored as digests, with per-account failure limits and owner-only issuance and revocation. The `cloudiator-payments-reconcile` cron job dispatches every ten minutes. Reconciliation scopes due rows to the configured environment, rotates acknowledged checks and sweeps for missed refunds. The verified webhook budget and bounded cleanup limit operational rows while preserving accounting records and reversal tombstones. [Payments runbook](payments.md)
- **Locks (hosted push).** The whole-file and statement-by-statement probes agreed on a fresh local M41 database and both transactions rolled back. The existing relations below keep their locks until commit. Statement numbers are from `lock-attribution.json`.
  - `public.gladiators` takes ACCESS EXCLUSIVE at #72 when the first look column is added. The second column uses the same lock.
  - `public.owner_state` takes ACCESS EXCLUSIVE at #122 when the view is replaced in place.
  - `public.owned_cosmetics` takes ACCESS EXCLUSIVE at #135 when dropping the trigger if present. The new constraint trigger at #136 takes SHARE ROW EXCLUSIVE.
  - The payment-order foreign key takes SHARE ROW EXCLUSIVE on `auth.users` at #17. The `cron.schedule` call takes ROW EXCLUSIVE on `cron.job`, its two indexes and its job ID sequence at #201.
  - Reads and writes on ACCESS EXCLUSIVE relations wait. The empty local rehearsal measured lock modes and order. Hosted duration also depends on the projection refresh at #202 over existing characters. Push 20–60 minutes after cutoff in a quiet window with no open boundary or long transaction.

**Order (2.0 release)**

1. With Avi's approval, push M40 (`20261121130651_items.sql`), then M41 (`20261122175740_balance.sql`), then M42 (`20261125101457_payments.sql`), one at a time. For each migration, run `db push --dry-run --skip-vault --agent no --output-format json` against the intended hosted project. Require `dryRun: true`, `upToDate: false`, exactly that migration filename and empty `seeds` and `roles`. Use `db push --skip-vault --agent no --output-format json` for that migration and verify it in linked history before advancing.
2. Deploy `game-command` and `game-worker` from the 2.0 code with v3 support and the payment-aware commands and capacity. Then deploy `payment-checkout`, `payment-webhook` and `payment-reconcile`. Avi sets the required Edge secrets and the reconciliation Vault pair. With checkout closed, explicitly set the hosted database payment environment to match the approved Edge `PAYPAL_ENV`. Before an environment switch, pause checkout, settle in-flight orders and review outstanding cases in the old environment. [Payments runbook](payments.md#checkout-and-prices)
3. Release the 2.0 client.
4. With Avi's go and no open boundary, run `select private.switch_to_rules_v3();` as database owner in the quiet window and record the result. [Rules switch runbook](runbook.md#the-rules-switch-20)
5. Complete the PayPal sandbox test. After the rules switch and the seller checks, open live checkout only with Avi's explicit go for real money and a matching live environment. [Payments plan, Task 16](../superpowers/plans/2026-11-17-2.0-payments.md#task-16-release-and-the-live-go)

**Generation and replay.** On 2026-11-25 the labelled local stack was reset to M01–M41 with `--no-seed`. The baseline fingerprint, access audit, row facts and migration history matched the sealed M41 replay byte for byte. The first source lint failed because the integer `FOR` loop in `private.create_coupon` shadowed the declared `bit_offset`, leaving that declaration unused. Commit `64f89c2` removed the declaration before generation. The coupon regression passed 15/15 and source lint exited 0.

CLI 2.120.0 ran `db pull payments --local --schema public,private --diff-engine pg-delta --yes` from 10:14:56 to 10:15:04 UTC with cached images and no image events. The raw draft SHA-256 is `ef342d9d42a5eab8f57a91dd34d88236bcf33ca790de847a416fcb5a347ebf94`. Completion kept the generated `SET LOCAL` and SQL36's statement order. It restored the exact ACL statements, CHECK expressions and trigger and policy pairs, and replaced the raw drop and create of `owner_state` with an in-place replacement that keeps its ACL. It also restored the catalog and settings seeds, cron schedule, projection refresh and PostgREST schema reload. All 33 function bodies match the tested source byte for byte.

Both M01–M42 migration-only replays matched the source-applied fingerprint (2,073 lines), access audit (926 rows) and row facts (66 lines) byte for byte. They added exactly M42 to migration history. The two readbacks matched each other across 241 lines, including both projection trigger predicates, all nine Task 2 named CHECKs plus the Task 8 outcome-kind CHECK, the guards, the seeds and the cron job. Compared with M41, the access audit adds 75 rows and removes zero. Lint passed on both replays. Advisors recorded 62 INFO findings and zero WARN or ERROR. The nine new findings cover seven unused indexes on the fresh database and two SKU foreign keys without a covering index (`payment_orders` and `entitlements`). Edge StartedAt held at `2026-11-25T10:13:28.944308988Z` through generation, both replays and the lock probe.

**Tests.** The focused DB run passed 178/178 tests in eight files. The full M42 replay run passed 889/889 in 57 files in 672.51 s. The wrapper received the worker's own `401 unauthenticated` after settling, and Edge StartedAt stayed unchanged during each run. A final migration-only reset restored the replay fingerprint, audit, facts and migration history byte for byte. Typecheck exited 0, including six Deno tests. Vitest passed 3,917/3,917 in 254 files. The `supporter-shop`, `paid-looks`, `payments-ui-review`, `camp`, `inventory`, `market`, `buy-back` and `daily-reward` Playwright specs ran on desktop and mobile with 376 passed, 2 skipped and 0 failed. Evidence is in parent `logs/p20-payments-sql-20261124/t14/`, with the first lint attempt in `t14-attempt1/`.

## Balance, rules v3 (M41), verified locally only

`20261122175740_balance.sql` adds the database side of Patch 2.0's balance rules (plan `docs/superpowers/plans/2026-11-17-2.0-balance.md`, Tasks 10–17). The tested source is `supabase/sql/35-balance.sql` (SHA-256 `8e6223c96dc92bfb31cc7301cbbed2d1b3c89015d8d0dbddef4e4dce7b3131b4`). The sealed migration SHA-256 is `686aa8aa91a0001617c02941c635ef85be3efc32eba4d8517edfb2609ae6ef69`. It follows M40 and adds six tables, seven functions, four triggers, five policies and four columns on existing tables. It restates 31 functions and four invoker views and widens nine league CHECKs. Every new or restated function is security invoker with an empty search path. The hosted migration, deployments, rules switch and Wiki publication each need Avi's go.

- **Rules and switch.** M41 seeds `v3` inactive. `private.rules_at_least_v2` gives it the same economy, dungeon, bot and free-tournament capabilities as v2. The database owner activates it through `private.switch_to_rules_v3()` in a quiet window with no open boundary. The switch locks the coordinator and the gladiator creation fence, publishes the new rules revision, grants the free resets, and records the result in the owner-only `private.rules_switches` table in one transaction. Earlier snapshots and jobs retain their versions.
- **Versioned fights.** v3 Arena inputs carry aim, and dungeon verification uses the boss frozen at entry. An Arena evening pairs three rounds, gives each entrant one bout per round, and reveals all three at minute 60. The `round` column, composite arena assignment side key and per-round bot index permit these assignments. Settlement combines per-bout renown and the rated bouts' Elo changes against the frozen pre-evening rating. The public history lists each bout without exposing its rewards.
- **Leagues and demotions.** Platinum and Diamond join the four existing leagues. v3 seasons use the regular human Arena bout counters for demotion eligibility. Season close records demotions and promotion caps in `private.league_demotions` and `private.league_state`. `public.season_demotions` exposes season marks, and `public.league_demotion_notices` exposes each notice to its owner. The backfill records the first rated season in each existing non-Bronze human gladiator's current league where a rating is available.
- **Free reset.** `public.attribute_resets` records one optional reset for each existing non-bot gladiator at the switch. The owner view reports eligibility and use time. A `freeReset` build spends it at the boundary when the build takes effect. Cancelling or revising the pending build before then keeps the grant.
- **Locks (hosted push).** On a fresh local M40 database, the sealed file ran inside a transaction that rolled back. The whole-file probe and statement-by-statement attribution agreed (`lock-probe.json`, `lock-attribution.json`). The 14 existing relations with ACCESS EXCLUSIVE in that evidence hold their locks until commit:
  - Adding `round` on `private.arena_assignments` (#58), dropping the old primary key on `private.arena_assignment_sides` (#60), and adding `bouts` on `public.result_details` (#73).
  - Widening the league CHECKs on `public.gladiators`, `private.arena_ratings`, `public.arena_standings`, `private.tournaments`, `public.tournament_views`, `public.season_standings` and `private.season_awards` (#105, #106 and #108–#112). The other two CHECK swaps reuse the existing ACCESS EXCLUSIVE locks on the assignments and result-details tables.
  - Replacing the views `public.gladiator_history_reads`, `public.gladiator_history_counts`, `public.arena_standing_reads` and `public.owner_state` (#93, #96, #145 and #170).
  - The `private.rules_switches` foreign key takes SHARE ROW EXCLUSIVE on `private.rules_versions`. Gladiator foreign keys also take SHARE ROW EXCLUSIVE on `public.gladiators`, which already has the stronger lock from its CHECK swap.
  - Reads and writes that touch an ACCESS EXCLUSIVE relation wait. Live duration depends on CHECK validation, rebuilding the arena side key and bot index, and backfilling missing result details and recorded promotion seasons. The empty local rehearsal establishes lock modes and order. Push in a quiet window 20 to 60 minutes after cutoff, with no open boundary or long transaction.
- **Order (2.0 release)**: M40 then M41 (`db push --skip-vault` after the structured dry run: `dryRun` true, `upToDate` false, exactly that file, empty `seeds` and `roles`); the worker and `game-command` from code with the v3 executors and `freeReset`; the 2.0 client (it words v3); then, in a quiet window with no open boundary and Avi's go, `select private.switch_to_rules_v3();` as the database owner, recording its result; then the Wiki publish. Between the client and the switch nothing changes for players; an open 1.9.1 tab after the switch words the rules as v1 until reloaded.

**Generation and replay.** On 2026-11-22 the labelled local stack was reset to M40 with `--no-seed`. The baseline fingerprint, access audit and row facts matched the sealed M40 replay byte for byte. Source lint passed. CLI 2.120.0 ran `db pull balance --local --schema public,private --diff-engine pg-delta --yes` (17:57:39–17:57:48 UTC). The raw draft SHA-256 was `7f5c32a1aedd6affb5a2c0c0aeab4e72bcf2cf739d116ed05100ef17d7819e1d`.

Completion kept the generated `SET LOCAL` and SQL35's statement order. It wrote the side key and two league tables' grants and policies as plain DDL, preserved the three pair-form demotion CHECKs, retained ACLs on the four views replaced in place, and restored the omitted revocations, function grants, inactive v3 insert, two backfills and schema reload. All 38 function definitions and four view definitions match SQL35 byte for byte. Clean M01–M41 replay matched the source stage byte for byte across 1,856 fingerprint lines, 851 audit lines and 50 row-fact lines. Compared with M40, the audit adds 28 rows and removes none. Lint passed. Advisors reported 53 INFO and zero WARN or ERROR. The only added notice is `rls_enabled_no_policy` for the owner-only `private.rules_switches`. After the lock probe on 2026-11-24, a second migration-only replay matched the archived fingerprint, audit, row facts and migration history byte for byte.

**Tests.** RED/GREEN evidence for Tasks 10–16 is in `t10`–`t16` under parent `logs/p20-balance-20261117/`. It covers the rules switch and retained versions, fight inputs, three-round Arena, settlement and public history, league changes and demotion, the free reset, and the demotion reads. The M41 replay DB suite passed 815/815 tests in 52 files in 651.83 s through `run-db.mjs`. Edge StartedAt was unchanged at `2026-11-24T10:02:49.797493064Z` after a 30.65-second quiet period and the worker's own 401. After the suite the access audit and migration history still matched byte for byte. The fingerprint lost only `seed-rules|v3|f` because `resetWorld` removes the inactive v3 seed during tests. Row facts show that removal, one Game Info editor and 36 append-only Game Info audit rows. A final local migration-only reset restored `v1:true,v2:false,v3:false` with Edge StartedAt unchanged. Typecheck passed TypeScript, all three Edge entry checks and 4/4 Deno tests. The full native offline Vitest run passed 3,618/3,618 in 237 files after the rule-retention assertion was updated for the v3 seed. Evidence is in parent `logs/p20-balance-20261117/t17/`.

The 13 requested Playwright specs ran on desktop and mobile after the DB suite. The line reporter recorded 798 passed, 8 skipped and 0 failed in 11.6 minutes (`codex-browser.log`).

## Items, potions, the forge and the action cap (M40), verified locally only

`20261121130651_items.sql` is Patch 2.0's items server (plan `docs/superpowers/plans/2026-11-17-2.0-items.md`, Avi's decisions of 2026-11-17 and 2026-11-21): a daily cap on receipted commands, larger Game Info documents, potions, salvage, the Forge and the Showoff card's public data. The tested source is `supabase/sql/34-items.sql` (SHA-256 `153cba9ccb414cea0bbe854343e29bf7afba2aef1458f6bc1e463ba6e1b59f39`). The sealed migration SHA-256 is `e47c55d81426c6304420c00091175b9df41315c9aa106a7a844b5a76de83e436`. M40 holds source 34 only and comes after M39. It adds three tables, eleven functions, a receipt trigger and two `public_profiles` columns, and restates fifteen functions, two views and two triggers. The fights' new numbers (the potion's heal, the forge's damage) are rules v3 data, so v1 and v2 fights, replays and settlements do not change: under v1 and v2 no potion is frozen, set aside, drunk or taken. **Local only:** the push, the `game-command`, `game-info` and `game-worker` deploys and the 2.0 client each need Avi's go, in the order below (**Order (2.0 release)**).

- **A1, the action cap.** An account may write at most 1,000 receipts of player commands a game day (`floor(private.planning_now_ms() / 14,400,000)`, the free changes' day). `private.cap_receipted_commands()`, a BEFORE INSERT trigger on `public.operation_receipts`, charges a receipt whose request kind is in `private.receipted_command_kinds()` (the 20 kinds of `RECEIPTED_KINDS`) to `private.command_days` through `private.charge_command_day(actor_id)`. Over the budget it raises SQLSTATE `CLCAP`, which rolls the whole command back; the 2.0 `game-command` answers it `action-limit` (409). Replays, receipt-less commands and system receipts are never charged. `private.command_days` (one row per account, deleted with it; `used between 1 and 1000`) has row security with a `backend_only` policy and SELECT, INSERT and UPDATE for service_role only.
- **A2, Game Info size.** `private.valid_game_info_document` (M33's) is restated with one number: a document may hold 24,000 bytes of `document::text` (from 14,000), on both tabs. Every other rule stays. The 2.0 `game-info` reads bodies of up to 32,768 bytes.
- **B1, potions in the bag.** The Healer's stamina potion (20 gold) and health potion (15 gold) stack 10 to a slot. `private.guard_inventory_item`, `private.apply_inventory_plan` and `private.inventory_command` are restated so potions stack and sell like salvage (8 and 6 gold, no buy back), and a purchase counts the rows it opens, not its units. The two title triggers `titles_on_item` and `titles_on_item_move` are recreated with one change: their WHEN skips both potions, as it skips salvage.
- **B2, the stamina drink.** `public.drink_stamina_potion(actor_id, operation_id, input)` is the command `drink-stamina-potion`: +30 stamina up to the maximum, at most 2 a game day, decided wholly in SQL. `public.stamina_potion_days` (one row per gladiator; `drunk between 1 and 2`) has row security with `owner_read`; authenticated SELECT, service_role SELECT, INSERT and UPDATE. `public.owner_state` (M39's) is restated in place with two keys, `staminaPotions` and `healthPotionsSetAside`, and one join.
- **B3, the health potion in fights.** The build carries a share (`healthPotionBelow`: 0, 25, 40 or 60). Under v3, each activity freezes it with the potions held at its cutoff (`private.frozen_health_potion`), the Arena, dungeon and tournament inputs carry it, both log validators accept the `potion` event, and settlement takes what was drunk (`private.activity_potions_drunk`, `private.consume_health_potions`). Restated: `planning_command`, `boundary_snapshot`, `prepare_activity_jobs`, `tournament_graph`, `safe_battle_log`, `safe_party_log`, `accept_dungeon_result` and `settle_activity_core`. Task 9b (Avi, 2026-11-21, "Set aside at cutoff"): the units a fight may drink are set aside in `public.potion_set_asides` from the cutoff until the activity settles (one row per activity, `units between 1 and 30`, deleted with its activity; owner-read like `stamina_potion_days`; service_role SELECT, INSERT, UPDATE and DELETE). `private.health_potion_most` and `private.health_potion_spare` count them. Selling, discarding or listing set-aside units answers `conflict`.
- **B4, salvage.** `public.salvage_item(actor_id, operation_id, input)` is the command `salvage-item`: an unworn, unlisted piece of gear becomes 1, 2 or 3 salvage by item level (+1 uncommon, +2 rare), plus the salvage its forge upgrades cost (+1 2, +2 6, +3 12).
- **B5, the forge.** `public.forge_upgrade(actor_id, operation_id, input)` is the command `forge-upgrade`: a weapon goes up one step, to +3 at most, for 2, 4 and 6 salvage. `private.guard_inventory_item` lets an upgrade only appear at 1 or rise by 1. `private.guard_reserved_item` lets a worn or pending weapon change its upgrade alone. `private.market_command` (M38's) carries the upgrade into the public offer.
- **B6, the Showoff data.** `public.public_profiles` gains `titles` (jsonb, not null, default `'[]'`) and `achievements` (jsonb, null until projected). `private.project_character` (M30's) writes the earned title ids and four counts from `title_counters`, and a worn weapon's upgrade on the card. `public.public_profile_reads` (M28's) is restated in place with the two keys. The section ends with `select public.refresh_projections()`: each gladiator is projected once, and an unchanged row is not written.
- **Every function** (11 new, 15 restated) is security invoker with an empty search path, EXECUTE for postgres and service_role only; no client role may execute any. No function is security definer.
- **Locks (hosted push).** Rehearsed on the local stack: the sealed M40 file ran on a fresh M39 database inside a transaction that rolled back (`lock-probe.json`, `lock-attribution.txt`). Every lock is held until M40 commits:
  - ACCESS EXCLUSIVE on `public.operation_receipts`, `public.item_instances` and `public.public_profiles`, and on the views `public.owner_state` and `public.public_profile_reads`. On `operation_receipts` it comes from `drop trigger if exists cap_receipted_commands` (the trigger does not exist on M39, but the statement still takes the lock; the CREATE TRIGGER alone takes SHARE ROW EXCLUSIVE). On `item_instances` it comes from dropping the two title triggers; on `public_profiles`, from adding the two columns. While M40 runs, every command, owner read and profile read waits, reads included.
  - SHARE ROW EXCLUSIVE on `auth.users` (the foreign key of `command_days`: sign-ups and Auth's own writes wait), `public.gladiators` and `public.activities` (the foreign keys of the two potion tables).
  - `titles` has a constant default and `achievements` none, so `public_profiles` is not rewritten. The function replacements lock no table.
  - The backfill runs inside that hold. On the empty local database it wrote nothing. On the hosted one it runs `private.project_character` once per gladiator and writes each existing profile row once (its `achievements` go from null to the four counts). Each write fires the deferred `projection_changed` trigger at commit.
  - A transaction that has already written `item_instances` or `public_profiles` and then writes a receipt can deadlock with M40, which takes `operation_receipts` first: one side is aborted. If it is M40, it rolls back whole and is pushed again.
  - So the transaction is short but blocks the game while it runs. Push in a quiet window (20 to 60 minutes after a cutoff, no open boundary, no long transaction).
- **Residuals.** Potions sold after the cutoff: closed by Task 9b (set-aside units cannot be sold, discarded or listed, and a listing cannot hide them). What remains: the freeze sets aside up to 30 units for an opted-in Arena choice on a tournament evening until the slot starts (players cannot act in between); the snapshot's frozen count may exceed the units kept after that trim, never what the fights drink; settlement takes `least(drunk, held)` from the free stacks. Historical peak strength still counts base stats only, without forge upgrades (the balance plan owns versioning `historicalGearScore`). A title counter alone does not republish a profile; its achievements refresh at the next settlement or title write.
- **Order (2.0 release).** After M38 and M39, as their records say (each its own structured dry run, push and linked-history check):
  1. One `db push --skip-vault` of M40 alone, after the structured dry run from AGENTS.md (`--agent no --output-format json`: `dryRun` true, `upToDate` false, exactly `20261121130651_items.sql`, empty `seeds` and `roles`), in a quiet window. Then its linked-history check. Until the 2.0 `game-command` is deployed, a command over the cap is answered 503 `unavailable` by the older function, not `action-limit`.
  2. The balance plan's migration (M41) and the v3 activation, as its record will say.
  3. `functions deploy game-command` (until M40, its three item commands answer 503: the functions are missing), `functions deploy game-info` (32,768-byte bodies) and `functions deploy game-worker` (potions in v3 fights), all from code that includes M40.
  4. The 2.0 client.

  Publish the Wiki draft only after M40 and the `game-info` deploy: a document over 14,000 bytes needs both. With the release, on Avi's go, remove the Future Updates entries `potions`, `forge` and `showoff-card` from `docs/game-info/future-updates.draft.json` and the published document. Until then they stay. After the push, the hosted access-audit comparison (runbook, "Release access audit") expects M40's rows: against M39 it adds 26 and removes none (823 rows locally).

**Generation and replay.** On 2026-11-21 the labelled local stack was reset to M39 with `--no-seed`. Its 1,709-line fingerprint, 797-row access audit and fifteen row facts matched the sealed M39 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull items --local --schema public,private --diff-engine pg-delta --yes` (13:06:50–13:06:58 UTC) with cached images and no image event. The raw draft (157,254 bytes, SHA-256 `dd1545f5848aebd7cbbeec05f331c952f0dd880473a41ef1edf37398d2f0f259`):
- dropped the two title triggers and both views, then created the three tables with their CHECKs as deparsed ANDs (`used`, `units`, `drunk`), and added the two columns;
- re-emitted exactly the source's 26 functions, each body the source's character for character, and no unchanged function;
- added the four foreign keys after the functions, then recreated both views with their whole ACLs restated, then the index, the three triggers (the receipt trigger after its function) and the three policies;
- restated the new tables' and new functions' grants role by role, and left out the tables' other revokes, the restated functions' ACLs (unchanged), the backfill and the schema reload.

Completion kept the generated `SET LOCAL` and wrote the source's statements in its order. Each table comes with its row security, revokes, grants and policy. Each function is followed by its ACL, and the receipt trigger comes after its function and ACL. The views are replaced in place after the tables they read. The `public_profiles` columns come before the projector and the profile view, the backfill after the projector, and the schema reload last. Checked against their latest committed definitions (`restated-vs-committed.json`), each restated function differs only by its section's lines. For example, `valid_game_info_document` (M33) changes one line, `market_command` (M38) one line for five, and `inventory_command` (M34) six lines for 34. `owner_state` (M39) replaces its last join line with six: the two keys (three lines), a comment and the two joins. `public_profile_reads` (M28) replaces one line with two.

A clean `db reset --local --no-seed --yes` applied M01–M40 alone. It matched the source-applied database byte for byte across 1,755 fingerprint lines, 823 access-audit rows and 29 row facts: M39's fifteen, the three new tables empty, the eleven new functions and the receipt trigger present, and no public profile. Compared with M39, the fingerprint changes only the definition hashes of the 15 restated functions, the two views and the two title triggers (same signatures, invoker mode, volatility, search path, ACLs and view options). It adds 46 lines: the 11 functions, the three tables with nine columns, twelve constraints, four indexes and three policies, the two `public_profiles` columns, and the receipt trigger with its enabled state. No CHECK calls a function. The access audit adds 26 rows: service_role EXECUTE on the 11 functions, the three policies, and the tables' grants. It removes none. A read-back (`replay-readback.txt`) confirmed the 26 functions' ACLs and settings, the tables' and views' ACLs, row security and options, the policies, constraints, index, triggers and the two columns, with no security definer function in `public` or `private`. Lint passed. Advisors reported 52 INFO findings, with no WARN or ERROR: M39's 51 and a fresh-database `unused_index` notice for `potion_set_asides_gladiator_idx`. After the lock probe, a second clean replay was byte-equal again. Edge StartedAt stayed `2026-11-21T09:31:54.004350435Z` through generation, replay, the probe and the second replay.

**Tests.** Before generation, the owning DB files of Tasks 1–10, 6b and 9b (39 files) passed 715/715 on the source-applied M39 database, with Edge StartedAt unchanged. `tests/db/economy.test.ts`'s replay chain ends with SQL34, and the capacity model classes the three new tables as `player`. On the M40 replay, the full `npm run test:db` passed 767/767 tests in 47 files in 631 seconds, with Edge StartedAt unchanged after a 31.5-second quiet period and the worker's own 401. Afterwards the fingerprint and access audit still matched the replay. The row facts differ only by what the suite leaves: one Game Info editor row and 36 append-only audit rows. `npm run typecheck` (`tsc --noEmit` and the Deno checks of the three Edge entry points, 4/4) passed. The first unit run failed one case: `tests/deployed.test.ts` pinned `private.safe_party_log` to exactly one definition in the migrations, and M40 restates it with the same argument. The case now requires at least two definitions, each taking `value`. Then all 3,514 unit tests in 225 files passed, and so did typecheck again. On both projects (desktop and mobile), the potions, forge, showoff, planning, replay, inventory, market, game-info and game-info-editor specs passed 502 cases with 2 skipped and none failed. After the isolated production build, the potions, forge and showoff specs in production mode skipped all 42 cases (they need the development transport or the fixture preview) and failed none. Each section's own cases, RED before the source and GREEN after, are in its task's evidence (`t01`, `t04`–`t06`, `t06b`, `t09`, `t09b`, `t10`). Evidence for M40 is in parent `logs/p20-items-20261117/t15/`.

**Before a hosted push.** Present the fresh-database `unused_index` notice for `potion_set_asides_gladiator_idx` with the gate, as for M30 and M34–M38. Then use the structured `--skip-vault` dry run from AGENTS.md and push only with Avi's go, after M39, in a quiet window, in the order above (**Order (2.0 release)**).

## Daily reward (M39), verified locally only

`20261116185640_daily_reward.sql` is Patch 2.0's daily login reward (Avi, 2026-11-16): one claim per account and real UTC day, a new day at 00:00 UTC by database time. Days 1 to 6 pay 10, 10, 15, 15, 20 and 20 gold; day 7 pays 1 salvage and 2 renown, and then the streak starts again at day 1; a missed day restarts it at day 1. Prices, fees, limits, the salvage value, the other rewards and the catalog are unchanged. The tested source is `supabase/sql/33-daily-reward.sql` (SHA-256 `ca5510ac56913c042e6c8feb4c6560b2378a455a32e66d667cecdb16dedf0d27`). The sealed migration SHA-256 is `2c4ff5b23c6e690471f87e249a1edd79e008d493a8700f70473fe2ce43d1b77e`. M39 holds source 33 only and comes after M38. **Local only:** the push, the `game-command` and `game-info` deploys and the 2.0 client each need Avi's go, in the order below (**Order (2.0 release)**).

- **The streak.** `public.daily_rewards` keeps one row per gladiator that has claimed: the UTC day of its last claim, that claim's streak day (1 to 7) and its receipt, with foreign keys to `public.gladiators` and `public.operation_receipts` (the receipt unique). It has row security with one policy, `owner_read`: a signed-in player reads its own gladiator's row. authenticated holds SELECT, service_role SELECT, INSERT and UPDATE, and anon nothing; no client role writes. The CHECK `streak_day between 1 and 7` is the source's text (M25 lesson), and no CHECK calls a function (M24 lesson).
- **The claim.** `public.claim_daily_reward(actor_id, operation_id, input)` is the command `claim-daily-reward`, exactly `{kind, operationId}`: the server decides the day, the streak and the reward. It is shaped like `public.buy_back`: the account advisory lock, the receipt replay (another body under the same operation is `conflict`), the exact shape, the caller's own gladiator (`not-found` without one) and `processing` while the world is behind, then the wallet, the items and the streak row, all for update. Today is `floor(private.planning_now_ms() / 86,400,000)`; a second claim the same UTC day is `daily-limit`. Every refusal writes nothing. A success writes the receipt, the wallet credit, one `public.wallet_ledger` row with reason `daily-reward` (which `titles_on_ledger` does not count) and the streak row. Day 7's salvage joins the first open salvage stack, else takes a free slot as expedition loot, else (60 items) is sold for the active rules' salvage value (10 gold under v1, 4 under v2). The function is invoker and volatile with an empty search path; only service_role may execute it.
- **Owner read.** `public.owner_state` is restated from its latest definition (M34's, from SQL28; M35–M38 do not restate it) with exactly one added key, `dailyReward`, and the left join it reads: the day a claim now pays (or today's claim's day), `missed`, `nextDayAtMs` (the next 00:00 UTC) and today's claim's value (null before it), by the read's database time (`statement_timestamp()`). It is replaced in place, so its ACL and `security_invoker` stay. An older client ignores the key.
- **Locks (hosted push).** Rehearsed on the local stack in transactions that rolled back (`lock-probe.json`). Creating `daily_rewards` with its two foreign keys takes SHARE ROW EXCLUSIVE on `public.gladiators` and `public.operation_receipts` until M39 commits. Reads go on, but every insert, update or delete on either table (every command's receipt, settlements, planning, new gladiators) waits for the commit. Replacing `public.owner_state` takes ACCESS EXCLUSIVE on the view, so owner reads wait for the commit, and ACCESS SHARE on the tables it reads. The function replacement locks no table. There is no backfill and no seed, so the transaction is short. Push in the same quiet window as M38. After the push, verify the applied migration against the linked migration history (AGENTS.md), before the deploys.
- **Order (2.0 release).** First M38, as its record says (its own structured dry run, push and linked-history check). Then one `db push --skip-vault` of M39 alone, after the structured dry run from AGENTS.md (`--agent no --output-format json`: `dryRun` true, `upToDate` false, exactly `20261116185640_daily_reward.sql`, empty `seeds` and `roles`), and its linked-history check. Then `functions deploy game-command` and `functions deploy game-info`, both from code that includes M38 and M39 (M38's rule for `game-info` stands). Then release the 2.0 client. Until M39 is pushed, the 2.0 `game-command` answers `claim-daily-reward` 503 `unavailable`: the function is missing (Task 4's RED run on M38). A `game-command` from before the 2.0 line (the release branch's) does not know the kind and answers 400 `invalid`. No player meets either: an older client ignores `dailyReward` and never claims, and a 2.0 client on a database without M39 gets no `dailyReward` and hides the button. With the release, on Avi's go: publish the Wiki draft, and remove the Future Updates entries `daily-reward` and `earlier-tournaments` from `docs/game-info/future-updates.draft.json` and the published document. Until then both entries stay.

**Generation and replay.** On 2026-11-16 the labelled local stack was reset to M38 with `--no-seed`. Its 1,694-line fingerprint, 791-row access audit and thirteen row facts matched the sealed M38 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull daily_reward --local --schema public,private --diff-engine pg-delta --yes` (18:56:38–18:56:46 UTC) with cached images and no image event. The raw draft (SHA-256 `2530e605fba67e41fd8164892d6f7396c51dfb42549a9190dc517e1fba8a1fa9`) dropped `owner_state` and created the table with its CHECKs (`streak_day` as its deparsed `((streak_day >= 1) AND (streak_day <= 7))`) and row security. Then came the function (the source's body character for character, and no other function), the two foreign keys, the view, created again with its whole ACL restated, and the policy. It restated the new table's and function's grants role by role and left out the schema reload. No backfill or seed is needed: the table is new and empty. Completion kept the generated `SET LOCAL` and wrote the source's statements in its order: the table with its row security, revokes, grants and policy, then the function and its ACL, then the view, replaced in place, and the schema reload. Checked against M34's committed view, the source's view differs only by the four `dailyReward` lines and the join. A clean `db reset --local --no-seed --yes` applied M01–M39 alone. It matched the source-applied database byte for byte across 1,709 fingerprint lines, 797 access-audit rows and fifteen row facts (M38's thirteen, `public.daily_rewards` empty, `public.claim_daily_reward` present). Compared with M38, the fingerprint changes only `owner_state`'s definition hash (same ACL, row security and `security_invoker`). It adds 15 lines: the function (invoker, volatile, empty search path, EXECUTE for postgres and service_role) and the table with its four columns, six constraints, two indexes and policy. The access audit adds six rows (service_role EXECUTE on the function, the policy, authenticated SELECT and service_role INSERT, SELECT and UPDATE on the table) and removes none. A read-back confirmed the function's ACL and settings, the table's ACL and row security, the policy, the constraints and the view's new key and join. Lint passed. Advisors reported M38's 51 INFO findings, none new, with no WARN or ERROR. Edge StartedAt stayed `2026-11-14T20:47:27.463552116Z` through generation and replay.

**Tests.** On M38, before the source, all ten cases of `tests/db/daily-reward.test.ts` failed (no table, no function, no `dailyReward`, and the real Edge path answered 503 `unavailable`). On the source they passed, and the owning files (daily reward, economy, notifications, buy back, market, the access matrix, visitor access, capacity) passed 158/158 in 8 files. The ten cases cover seven days and the restart, 00:00 UTC exactly, a missed day, replay and conflict, `processing` and `not-found` writing nothing, two concurrent claims (one `daily-limit`), Day 7's salvage on a stack, in a free slot or sold, the owner read by database time, the real Edge path (200 with a receipt, then 409 `daily-limit`) and owner-only rows. `tests/db/economy.test.ts`'s replay chain ends with SQL33, which restates `owner_state` after SQL28's, and the capacity model classes `public.daily_rewards` as `player`. On the M39 replay, the full `npm run test:db` passed 716/716 tests in 43 files in 575 seconds, with Edge StartedAt unchanged after a 30.6-second quiet period and the worker's own 401. Afterwards the fingerprint and access audit still matched the replay. The row facts differ only by what the suite leaves: one Game Info editor row and 30 append-only audit rows. `npm run typecheck` (`tsc --noEmit` and the Deno checks of the three Edge entry points, 4/4) and all 3,217 unit tests in 194 files passed. On both projects (desktop and mobile), the daily-reward, tournament, messages, shell, away-summary and game-info specs passed 414 cases with 8 skipped and none failed; `tests/browser/daily-reward.spec.ts` passed 20/20. That spec routes its own `game-command` answers, so the live claim end to end is the database case through the real Edge path above. After the isolated production build, `tests/browser/daily-reward.spec.ts` in production mode skipped all 20 cases (live transport or fixture preview) and failed none. No browser case changed in this task. Evidence is in parent `logs/p20-daily-reward-20261116/t06/`; the source's runs are in `t04`.

**Before a hosted push.** M39 adds no advisor notice. Use the structured `--skip-vault` dry run from AGENTS.md and push only with Avi's go, after M38, in the order above (**Order (2.0 release)**).

## Security fixes (M38), verified locally only

`20261116174400_security_fixes.sql` fixes the findings of the 2026-11-15 static security review (`docs/security/2026-11-15-static-review.md`) that reproduced at runtime on the local stack: S-01, S-02, S-03, S-04, S-06 and S-07. S-05 did not reproduce on the command path, so it has no SQL. Beyond the free-change budget (S-01) and the buying level (S-04), no price, fee, limit, reward or rule changes. The tested source is `supabase/sql/32-security-fixes.sql` (SHA-256 `f1bb536ae796e8c6f80572453eec33769f3c3fb7e07a2cb14e2a9785a1fd02e2`). The sealed migration SHA-256 is `716a63648b78c87b5f7565fa6b81e36e25463f0fffc682d3c875fdb9b7a18465`. M38 holds source 32 only: the daily reward's source (33) does not exist yet, and the 2.0 line's daily reward command has no database function until it does. **Local only:** the push, the `game-command` and `game-info` deploys and the 2.0 client each need Avi's go, in the order below (**Order (2.0 release)**).

- **S-01, free changes.** `public.wear_title` (M28), `public.change_appearance` (M25) and `public.set_tournament_opt_in` (M11) are restated with five lines each. The value the gladiator already has answers `{ok: true, value}` with no receipt and no charge, decided after every existing refusal. Any other change is charged to one budget per account, shared by the three: 200 a game day (`floor(private.planning_now_ms() / 14,400,000)`). Over it the command answers `daily-limit` and writes nothing. `private.free_changes` keeps each account's game day and count: one row per account, deleted with it, `used between 1 and 200` (restated from the source, M25 lesson), row security with a `backend_only` policy, and SELECT, INSERT and UPDATE for service_role only. `private.charge_free_change(actor_id)` counts under the caller's account lock. It is invoker with an empty search path, only service_role may execute it, and it comes before the three commands that call it.
- **S-02, bounded history reads.** `public.gladiator_history_page(gladiator_id, history_kind, after_ms, after_entry)` returns one gladiator's rows of one kind, 20 at most, after a cursor. `public.gladiator_history_tally(gladiator_id)` returns its counts in one row. Both are plpgsql, stable, invoker, with an empty search path; bad input is refused with 22023 (HTTP 400). anon, authenticated and service_role may execute them, PUBLIC may not; they are the only functions a client role may execute. M37's two history views lose SELECT for anon and authenticated; service_role keeps it, and their definitions are unchanged.
- **S-03, Game Info rate budgets.** `private.mcp_attempts` (row security with a `backend_only` policy; SELECT, INSERT and DELETE for service_role; an index on `attempted_at`) and `public.consume_mcp_rate()` give the MCP credential its own 60 requests a rolling minute, under its own advisory lock; only service_role may execute it. The `game-info` function from this line charges it, and charges an editor's request to the account's command budget (`public.consume_command_rate(actor_id, false)`, M30, unchanged).
- **S-04, Marketplace buying from level 3.** `private.market_command` (M23) is restated with one check: a buyer below level 3 answers `level-required`, after the processing check and before any receipt, so the same operation buys once the gladiator reaches level 3. Selling, listing, the shops and the 100 starting gold are unchanged.
- **S-05, revoked sessions.** No SQL. A globally signed-out access token was refused on `game-command` (401) without any change. The owner-only Data API read with the old token until the token expires is the accepted residual (`tests/db/session-revocation.test.ts`).
- **S-06, Game Info audit.** `private.game_info_audit` keeps one append-only row per accepted save, publish and feedback answer: the actor (null for the MCP credential), the action, tab, version or feedback id, the time and a SHA-256 digest, never the content. Its named checks are `game_info_audit_caller_check`, `game_info_audit_answer_tab_check`, `game_info_audit_answer_item_check` and `game_info_audit_answer_version_check`. It has row security with one policy, `backend_insert`, and service_role may only insert (it cannot read a row); `guard_frozen` refuses an update or delete, the owner's too. `public.edit_game_info` (M32) and `public.review_feedback` (M37) are restated with only the audit insert after their last write.
- **S-07, feedback text out of receipts.** `public.send_feedback` (M34) is restated with two changes. The receipt's request keeps the kind, operation id, category, `textLength` and `detailsLength`, never the text or the details. A replay compares `request_digest` (the whole command's SHA-256, as before). Receipts written before M38 keep their text (they are immutable) and replay and conflict as before; that residual goes to the privacy review.
- **Locks (hosted push).** Rehearsed on the local stack in transactions that rolled back (`lock-probe.json`). Creating `private.free_changes` with its foreign key takes SHARE ROW EXCLUSIVE on `auth.users` until M38 commits: sign-ups and Auth's own writes to `auth.users` (a sign-in records its time) wait for the commit. Every other lock falls on the three new, empty tables. The eleven function replacements and the two view revokes lock no table or view: the sealed file, run again on the replay, locked only the three new tables. A call already running finishes with the old body; calls after the commit use the new one. There is no backfill and no seed, so the transaction is short and holds no long lock. Push in a quiet window anyway, for the client gap below. After the push, verify the applied migration against the linked migration history (AGENTS.md), before the deploys.
- **Order (2.0 release).** One `db push --skip-vault` of M38 alone, after the structured dry run from AGENTS.md (`--agent no --output-format json`: `dryRun` true, `upToDate` false, exactly `20261116174400_security_fixes.sql`, empty `seeds` and `roles`), in a quiet window. Then `functions deploy game-command` and `functions deploy game-info`, both from code that includes M38. Never deploy `game-info` before M38: it calls `public.consume_mcp_rate`, which an M37 database lacks, so every MCP request would answer `unavailable`. Then release the 2.0 client. Keep the time between the push and the client short, because the 1.9.1 client misreads three answers. Its history reads of the two views get 42501, which it shows as `unauthenticated`, so an open tab cannot load history cards. A free change that changes nothing now answers without a receipt id, which 1.9.1 shows as "could not be confirmed". And `level-required` is not a 1.9.1 code, so a level 1 or 2 buyer sees the purchase as unconfirmed. The reverse order is worse: a 2.0 client before M38 gets PGRST202 for both history functions (shown as `unavailable`), so never release the 2.0 client before M38. After the push, the hosted access-audit comparison (runbook, "Release access audit") expects M38's rows: against M37 it removes the views' four client SELECT rows and adds 18 (791 rows locally). The 2.0 line's `game-command` also carries the daily reward command, whose function (SQL33) is not in M38: until its own migration is pushed, that command answers `unavailable`. The daily reward plan sets its own order.

**Generation and replay.** On 2026-11-16 the labelled local stack was reset to M37 with `--no-seed`. Its 1,648-line fingerprint, 777-row access audit and eleven row facts matched the sealed M37 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull security_fixes --local --schema public,private --diff-engine pg-delta --yes` (17:43:59–17:44:07 UTC) with cached images and no image event. The raw draft (SHA-256 `16f58f3a2f76ae680e1eb6a8b85d19e9ca20a460e27ad132e4d787c315ed3b51`) re-emitted exactly the source's eleven functions, each body the source's character for character, and no unchanged function. It revoked all, not only SELECT, from anon and authenticated on the two views and created the three tables with their CHECKs, `used` as its deparsed `((used >= 1) AND (used <= 200))`. Then came the functions, and only after them the foreign key to `auth.users`, the index, the trigger and the three policies. It restated the new functions' and tables' grants role by role, and left out the tables' revokes and the schema reload. No backfill or seed is needed: the three tables are new and empty. Completion kept the generated `SET LOCAL` and wrote the source's statements in its order. Each table comes with its grants and policy before the functions that write it, `charge_free_change` before the three commands that call it, each new function before its ACL, and the views' revokes after the two functions that replace them. `guard_frozen` follows its table, and the schema reload comes last. Checked against M37's committed definitions, each restated function differs only by its section's lines: five for each S-01 command, three for `market_command`, four for `edit_game_info`, three for `review_feedback`, and for `send_feedback` two lines replaced by eight. A clean `db reset --local --no-seed --yes` applied M01–M38 alone. It matched the source-applied database byte for byte across 1,694 fingerprint lines, 791 access-audit rows and thirteen row facts (M37's eleven, the three new tables empty, both history functions present). Compared with M37, the fingerprint changes only the seven restated functions' definition hashes (same signature, invoker, volatility, search path and ACL) and the two views' ACLs (service_role SELECT only). It adds 46 lines: the four new functions and the three tables with their columns, constraints, indexes, identity sequences, policies and trigger. The access audit removes the views' four client SELECT rows and adds 18. Lint passed. Advisors reported 51 INFO findings, with no WARN or ERROR: M37's 50 and a fresh-database `unused_index` notice for `mcp_attempts_time_idx`. Edge StartedAt stayed `2026-11-14T20:47:27.463552116Z` through generation and replay.

**Tests.** Each finding's runtime check ran first on M37 (`VERDICTS.txt`): S-01, S-02, S-03, S-04, S-06 and S-07 reproduced, and S-05 did not on the command path. Each fix task turned its cases green against the source. On the M38 replay, the owning files (free changes, change appearance, history, visitor access, Game Info rate and store, feedback, market, economy, the access matrix, capacity and session revocation) passed 184/184 in 12 files. `tests/db/economy.test.ts`'s replay chain re-commits SQL31, which grants the history views, before SQL32, which revokes them, and the capacity model classes the three new tables. The full `npm run test:db` passed 705/705 tests in 42 files in 585 seconds, with Edge StartedAt unchanged after a 30.7-second quiet period and the worker's own 401. Afterwards the fingerprint and access audit still matched the replay. The row facts differ only by what the suite leaves: two Game Info editor rows and 60 audit rows, which are append-only. `npm run typecheck` (`tsc --noEmit` and the Deno checks of the three Edge entry points, 4/4) and all 3,217 unit tests in 194 files passed. On both projects (desktop and mobile), the history, away-summary, market, messages, titles, tournament, feedback, game-info and game-info-editor specs passed 598 cases with 8 skipped and none failed. No browser case changed in this task, so there was no production-mode run. Evidence is in parent `logs/p20-security-20261116/t15/`; the runtime checks and fixes per finding are in `t01`–`t14`.

**Before a hosted push.** Present the fresh-database `unused_index` notice for `mcp_attempts_time_idx` with the gate, as for M30 and M34-M37. Then use the structured `--skip-vault` dry run from AGENTS.md and push only with Avi's go, in the order above (**Order (2.0 release)**).

## Seller band, gladiator history and the suggestion time (M37), verified locally only

`20261113084225_history_sellers.sql` serves Patch 1.9's Marketplace seller band and every gladiator's history (Arena, tournaments, expeditions), and closes the approval race the Task 23b review found. Fees, limits, commands, rewards and every game number are unchanged. The tested source is `supabase/sql/31-history-sellers.sql` (SHA-256 `325b0a3e8cc2695c48cdd23efc8a4aaeea190c74e55c14d83d43e89b2a84266b`). The sealed migration SHA-256 is `f9cc089de57efa853e489762bc476270d979eacfd8d1c7f11d1c8cd57236dfb3`. **Local only:** it joins the one 1.9 push after M36 (see **Order (1.9 release)** in the M34 record).

- **Seller band.** `public.market_offer_reads` is an invoker view over `public.market_offers` that adds `seller_class_id`, `seller_league` and `seller_level`, joined at read time from the seller's public actor projection (`public.world_actors`, re-projected in the same transaction as any change to the gladiator or its build). No copy is stored; a seller the projection does not know reads null. The offers' row security (hidden from their expiry on) applies through the view. The 1.9 client reads the view (`readMarket`); the commands still write `market_offers`, and an older client keeps reading `market_offers` unchanged.
- **Result details.** `public.result_details` keeps, per settled Arena bout or expedition, what its public result lacks: the bout's league (from its private assignment, which the seven-day pass deletes), the time it was fought (the bout stage's reveal) and the expedition's destination. The trigger `result_details_on_activity` (AFTER INSERT OR UPDATE OF status on `public.activities`; `private.result_details_on_activity()`, invoker, empty search path, executable by no API role) writes one row when an activity is completed with a summary; a bot's activity has none, so it gets none. Rows are immutable (`guard_frozen`), go with their activity at the 90-day pass (on delete cascade), and are readable by visitors and players once due (the `recent_results` rule). The backend holds INSERT and SELECT; the trigger runs inside the settlement, after its locks, and only inserts its row. The migration backfills every completed Arena bout and expedition: a bout settled more than seven days before M37 has no assignment left, so its league is null, and when its stage is gone its fought time is the slot's minute 60 (`arena.revealAfterMs`, rules v1 and v2).
- **History.** `public.gladiator_history_reads` (invoker view) lists one gladiator's settled history by kind. An Arena bout or expedition is one row; a tournament row is one fought bout (never a bye) of a settled run, from the public `tournament_placements`, `tournament_views` (its granted columns) and `tournament_bout_results`. Each row joins its public result, and the view states the due rules itself, so nothing of an unsettled activity shows, to the backend either. No row carries a reward, renown, rating change, gold, item, loot, receipt, schedule or plan. The opponent comes from the public bout stage (Arena) or bout result (tournament), and only while the replay is kept at the database's time. `public.gladiator_history_counts` counts the same rows per kind with the victories. Visitors, players and the backend SELECT both; no function is callable by a client. Any kept replay was already watchable by its activity through the public stages and result (`timeline(id)`), without the owner's summary; the tests now pin that for another gladiator's Arena bout and expedition.
- **Suggestion time.** `public.review_feedback` (M36's, restated with its signature and ACL): an approval (`fromSuggestion: true`) must also carry `suggestedAtMs` (either key alone, or a time that is not a whole number, is `invalid`), and is `conflict`, with nothing sent, unless the item still holds a suggestion saved at exactly that time. The `game-info` function and the 1.9 client from this commit send it; a `game-info` build before M37 sends approvals without it (refused `invalid` on an M37 database), and this build's approvals are refused by M36's function. Deploy `game-info`, with its own go, only from code that includes M37 and only after M37 is pushed.
- **Locks (hosted push).** Creating `result_details` with its foreign keys takes SHARE ROW EXCLUSIVE on `public.activities` and then `public.gladiators`, and creating `result_details_on_activity` takes it on `public.activities` again; both are held until M37 commits. The backfill runs inside that hold: one INSERT … SELECT over every completed Arena bout and expedition (at most 90 days of them, bounded by retention), with a primary-key lookup in `activity_stages` and `arena_assignment_sides` per row. Meanwhile reads (including `FOR UPDATE`) go on, but every insert, update or delete on `activities` or `gladiators` (settlements, planning and most commands, new gladiators) waits for the commit. A transaction that has already written `gladiators` and then writes `activities` can deadlock with M37: one side is aborted; if it is M37, it rolls back whole and is pushed again. The views and `review_feedback` take no lock beyond their reads. Push in the same quiet window as M34; before it, count the rows the backfill will write (`select count(*) from public.activities where status='completed' and summary is not null and settled_at_ms is not null and resolved_kind in ('arena','expedition')`, read-only, with Avi's go) and record it; after it, the same count minus `count(*)` of `public.result_details` must be 0. If the count is unexpectedly large (more than about 200,000), rehearse the push on a test copy first.

**Generation and replay.** On 2026-11-13 the labelled local stack was reset to M36 with `--no-seed`. Its 1,590-line fingerprint, 762-row access audit and nine row facts matched the sealed M36 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull history_sellers --local --schema public,private --diff-engine pg-delta --yes` (08:42:24–08:42:32 UTC) with cached images and no image event. The raw draft (SHA-256 `74fba4c697309653ad3c7422390ca13b187052550f37139211e02d796de2e691`) created the table with its CHECKs, both functions (each the source's body character for character), the foreign keys after them, the three views, the index, the triggers and the policy, and restated every grant role by role. It had no backfill of `result_details`. Completion kept the generated `SET LOCAL` and wrote the source's statements in its order: the seller view, the table with its grants and policy, the trigger function and trigger, the backfill, the two history views, `review_feedback` and the schema reload. A clean `db reset --local --no-seed --yes` applied M01–M37 alone. It matched the source-applied database byte for byte across 1,648 fingerprint lines, 777 access-audit rows and eleven row facts. Compared with M36, the fingerprint changes only `review_feedback`'s body line (same ACL) and adds 58 lines for the four relations, the function and the two triggers; the access audit adds 15 rows (SELECT on the four relations for anon and authenticated, SELECT on the three views and INSERT and SELECT on the table for service_role, and the details' read policy) and removes none. Lint passed. Advisors reported 50 INFO findings, with no WARN or ERROR: M36's set, with a fresh-database `unused_index` notice for `result_details_history_idx` in place of the one for `activities_slot_status_idx`, which the backfill's read used. Edge StartedAt stayed `2026-11-13T06:44:59.22100692Z` through generation and replay.

**Tests.** On M36 the new cases failed: 21 of 163 database cases in eight files (no view, table, trigger or suggestion time), 8 unit cases (the read adapters, the `game-info` parser, the feedback item reader) and the two browser cases on both projects; a separate run with only the open-box fix reverted failed the new browser case on both projects. On M37, `tests/db/history.test.ts` covers what a visitor, another player, an opponent, the owner and the backend read (the same rows, no reward), paging with ties and tournament cursors, nothing unsettled, no opponent once the replay expires, the trigger, immutability, the cascade and the backfill (a rolled-back re-application of SQL31), and anyone watching a kept replay without the rewards. The real settlement paths record and list their rows (`arena.test.ts`, `tournaments.test.ts`, and `expeditions.test.ts` through the Edge worker). `market.test.ts` covers the seller fields as of the read; `feedback.test.ts` the suggestion time; the access matrix and the visitor test the four new open relations, the backend's grants and the uncallable trigger function. `tests/db/economy.test.ts`'s replay chain now ends with SQL31, and the capacity model classes `public.result_details` as `summary`. The full `npm run test:db` passed 679/679 tests in 39 files in 530 seconds, with Edge StartedAt unchanged after a 30.4-second quiet period and the worker's own 401; afterwards the fingerprint and access audit still matched the replay (the row facts differ only by the one Game Info editor row `tests/db/economy.test.ts` leaves, as after M36). `npm run typecheck` (`tsc --noEmit` and the Deno checks of the three Edge entry points, 4/4), all 2,782 unit tests and `tests/browser/feedback.spec.ts` with `tests/browser/market.spec.ts` (66/66 on desktop and mobile) passed. Evidence is in parent `logs/p19-m37-history-sellers-20261113/`.

## Claude's feedback suggestions (M36), verified locally only

`20261113064712_feedback_mcp.sql` lets Claude suggest answers to player feedback through the Game Info MCP while only Avi sends them (Avi, 2026-11-12: "You can directly reply but only I approve"). `public.feedback` gains `suggested_answer` and `suggested_at_ms`: one suggestion per item, 1 to 2,000 characters, both or neither, never on an answered item. It also gains `answered_via`, `owner` or `claude-approved`, set exactly when the item is answered; items answered before M36 are backfilled `owner` before the CHECK that requires it. `public.review_feedback` now takes the caller kind, as `edit_game_info` does: `(actor_id, mcp, input)`. M34's `(actor_id, input)` is dropped, so there is one entry point. A Game Info editor lists, marks read and answers. The MCP credential lists, marks read and saves a suggestion (`suggest`); it never answers and still never publishes. An editor's answer may carry `fromSuggestion: true` ("Approve and send", or "Edit" and then send). The text sent is always the editor's, the item must still hold a suggestion (else `conflict`, nothing sent), and the answer is recorded `claude-approved`; without it, `owner`. The answer clears the suggestion. The team reply is M34's service_role insert, so M35's guard still admits only a current reply to one account. The backend gains UPDATE on the three columns; no client role reads them, and the player's six columns are unchanged. The tested source is `supabase/sql/30-feedback-mcp.sql` (SHA-256 `5caf78167af56d67e2c4b9cccac80fd075268606443b91357eb52331b496b85d`). The sealed migration SHA-256 is `4352179be28b812845bd12a6826e4f8e99e5dacece457b7e1d99b5b5abaa0cf1`. **Local only:** it joins the one 1.9 push of M33-M37, never before M35 (the release order is in the M34 record). The `game-info` function calls the new signature: deploy it, with its own go, only from code that includes M36 and only after M36 is pushed (from M37 on: only from code that includes M37; see the M37 record), or every feedback action answers `unavailable`.

**Generation and replay.** On 2026-11-13 the labelled local stack was reset to M35 with `--no-seed`. Its 1,582-line fingerprint and 759-row access audit matched the sealed M35 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull feedback_mcp --local --schema public,private --diff-engine pg-delta --yes` (06:47:09–06:47:18 UTC) with cached images and no image event. The raw draft (SHA-256 `e906bd3fb0ca477098a8c9d9291b66bcac938b3fb82779f00af3d1a2bcacafd8`) dropped M34's function, added the three columns without their CHECKs, created the function (the source's body character for character) and only then added the five CHECKs. It had no backfill of `answered_via`, which `feedback_answered_by_check` requires, and it restated the grants role by role. Completion kept the generated `SET LOCAL` and wrote the source's statements in its order: the columns with their CHECKs, the backfill, the two cross-column CHECKs, the column grants, the drop, the function, its ACL and the schema reload. A clean `db reset --local --no-seed --yes` applied M01–M36 alone. It matched the source-applied database byte for byte across 1,590 fingerprint lines, 762 access-audit rows and nine row facts. Compared with M35, the fingerprint replaces M34's function line with M36's (same ACL, `{postgres=X/postgres,service_role=X/postgres}`) and adds three column lines (`{service_role=w/postgres}`) and five CHECKs. The access audit replaces the function's EXECUTE row and adds the three column UPDATE rows. Lint passed. Advisors reported the same 50 INFO findings as M35, with no WARN or ERROR. Edge StartedAt stayed `2026-11-13T06:44:59.22100692Z` through generation and replay (the runtime was restarted after the host's reboot that morning).

**First generation.** On 2026-11-12 the same route produced `20261112202649_feedback_mcp.sql` from the same raw draft (byte-identical) and a byte-equal replay. Its header said M36 ships "together with or after the 1.9 client", the order the final review found backwards. Only that comment changed in the source, and M36 was regenerated; the superseded files stay in parent `logs/p19-m36-feedback-mcp-20261112/` and were never committed. That day's full database run was cut off by the host shutdown and is not evidence.

**Tests.** On M35 the new cases failed: 16 of 35 database cases in `tests/db/feedback.test.ts` and `tests/db/access-matrix.test.ts` (no suggestion columns, no three-argument function), 3 backend cases, the MCP script case (no feedback tools) and the new browser case on both projects. On M36, `tests/db/feedback.test.ts` covers the MCP list, mark read and suggestion (through the deployed handler and through `scripts/game-info-mcp.mjs`), approval as shown or edited (`claude-approved`) and the editor's own answer (`owner`), each reaching only that player, the table CHECKs, the backfill (a rolled-back re-application of SQL30), and M35's guard still refusing a backend broadcast. The access matrix pins the three columns, the one function and its ACL. `tests/db/economy.test.ts`'s replay chain (`reapplyEconomy`) now ends with SQL30, because re-committing SQL28 restores M34's function and revokes the new column grants. `tests/rule-retention.test.ts` lists the backfill as reviewed (no in-progress state). The full `npm run test:db` passed 670/670 tests in 38 files in 628 seconds, with Edge StartedAt unchanged after a 31.0-second quiet period and the worker's own 401; afterwards the fingerprint and access audit still matched the replay. `npx tsc --noEmit` with the Deno checks of the three Edge entry points, all 2,769 unit tests (the backend and MCP script cases among them) and `tests/browser/feedback.spec.ts` (22/22 on desktop and mobile) passed. Evidence is in parent `logs/p19-m36-feedback-mcp-20261113/` (RED: `logs/p19-m36-feedback-mcp-20261112/`).

## Team reply guard (M35), verified locally only

`20261112193704_team_reply_guard.sql` closes the gap M34 left in `public.game_messages`. M34's column INSERT grant, meant for `public.review_feedback`'s team replies, would also have let the backend's key insert an admin note or a patch note for every player, at any posting time. That breaks M25's operator-only posting and the contract that a message is never back-dated. M35 adds `private.guard_team_reply`, a BEFORE INSERT trigger: a row inserted as `service_role` must be a `team-reply` with a recipient, and its `published_at_ms` must lie between 5,000 ms before and 1,000 ms after `private.planning_now_ms()`. Anything else raises 42501 ("backend may insert only a current team reply"). `review_feedback` samples the same clock just before its insert, so its reply is milliseconds old; the window only absorbs a slow statement and a clock step. The operator (postgres) posts and hides broadcasts as before, and no client role holds INSERT. The function is SECURITY INVOKER with an empty search path, and no API role may execute it. The tested source is `supabase/sql/29-team-reply-guard.sql` (SHA-256 `655cb5230207f3efedb759cd91d4efaab91fd406949ac7340e71fbdff56b9e14`). The sealed migration SHA-256 is `87a710cd005c4c632b836cc57d9c67c0f6ef5bcf4bc90274d8e6fb2df88ceead`. **Local only:** it goes in the one 1.9 push of M33-M37; see **Order (1.9 release)** in the M34 record below.

**Generation and replay.** On 2026-11-12 the labelled local stack was reset to M34 with `--no-seed`; its 1,579-line fingerprint and 759-row access audit matched the sealed M34 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and lint passed. CLI 2.120.0 ran `db pull team_reply_guard --local --schema public,private --diff-engine pg-delta --yes` (19:37:02–19:37:10 UTC) with cached images and no image event. The raw draft (SHA-256 `fad1aee2f1253d9d4de3a778938b8a3e3d950fe56f19fcbd27c6cd836e6a10d2`) held the function, with the source's body character for character, then the trigger, then ACL statements (a PUBLIC revoke and the owner's own EXECUTE). Completion kept the generated `SET LOCAL` and wrote the source's four statements in its order: function, revoke, drop, trigger. A clean `db reset --local --no-seed --yes` applied M01–M35 alone. It matched the source-applied database byte for byte across 1,582 fingerprint lines, 759 access-audit rows and eight row facts. Compared with M34 there are three new fingerprint lines (the function, with ACL `{postgres=X/postgres}`, the trigger and its enabled state); nothing else changed, and the access audit is identical. Lint passed. Advisors reported the same 50 INFO findings as M34, with no WARN or ERROR. Edge StartedAt stayed `2026-11-11T07:57:59.319227326Z`.

**Tests.** On M34 the new cases failed: the backend's admin broadcast was accepted, and the guard was absent. On M35, `tests/db/messages.test.ts` refuses, as service_role, an admin note, a patch note, an admin note to one account, a team reply without a recipient, back-dated ones (10 minutes, 6 seconds, time 0) and one dated 2 seconds ahead. It refuses an admin insert through the Data API with the backend key too. A current team reply passes, and the operator still posts, hides and inserts. `tests/db/feedback.test.ts` still answers through `review_feedback`. The access matrix pins the guard and its trigger. It now also probes `game_messages` across accounts, with a team reply seeded per owner (`RECIPIENT_ROWS` in `tests/fixtures/access.ts`). The capacity model classes `game_messages` as `player`. Evidence is in parent `logs/p19-m35-team-reply-guard-20261112/`. The full `npm run test:db` on M35 passed 664/664 tests in 38 files with Edge StartedAt unchanged (`logs/p19-m35-team-reply-guard-20261112/green-full-db.log`).

## Feedback and Buy back (M34), verified locally only

`20261112181209_feedback_buyback.sql` is Patch 1.9's Feedback and Buy back server. The tested source is `supabase/sql/28-feedback-buyback.sql` (SHA-256 `510217497e85f3d24573c20f1d301b5088a25285b9d1fbddff6027097d7bc417`). The sealed migration SHA-256 is `3a294b261c468219b71efa3e8ed6768275b7eb0c851eb79574c120015beb419b`. **Local only:** it ships in the order below (**Order (1.9 release)**), on Avi's go. Prices, sell values, the bag limit, rules and catalog are unchanged.

- **Team replies.** `public.game_messages` gains `recipient_id` (null = everyone, as before) and the kind `team-reply`, which always names its one recipient (`game_messages_recipient_check`). Row security shows a reply to its recipient only, and `public.read_message` answers another account's reply `not-found`. M34 grants the backend INSERT on a reply's six columns and EXECUTE on `private.valid_message_body`, the body CHECK. That grant alone would also let the backend insert a broadcast with any posting time. M35 (above) closes the gap: service_role may insert team replies only, each for one account and dated by the database clock. Broadcasts stay the operator's.
- **Feedback.** `public.feedback`: a player reads six columns of its own rows. `private.valid_feedback_details` (its CHECK, created before the table) checks the game details. `public.send_feedback` is the command `send-feedback`: receipts, at most 5 per account and game day (`daily-limit`, no receipt). `public.review_feedback` serves the Game Info editors through the `game-info` Edge function: list, mark read, answer. An answer writes one team reply and marks the item answered in one transaction.
- **Buy back.** `public.npc_sales` holds one owner-read snapshot per gear sale. `private.inventory_command` is restated: a gear sale stores its snapshot and removes the gladiator's sales of earlier game days. `public.buy_back` is the command `buy-back`, with sell-item's lock order, receipt and processing check, ledger reason `npc-buy-back`, and historical strength from the backend's preparation. `private.titles_on_ledger` is restated: a sale of a bought-back item earns no gold-earned progress.
- **Owner read.** `public.owner_state` is restated with exactly two changes: the inbox unread count's recipient filter and `buyBack`.
- **Accepted limit (controller ruling, for Avi):** a found or market-bought item's first NPC sale counts toward the gold titles once even if it is bought back (net zero gold); repeat sales of a bought-back item never count; titles are cosmetic and the effect is bounded to once per item.
- **Order (1.9 release).** One `db push --skip-vault` of M33, M34, M35, M36 and M37 together, in a quiet window (20-60 min after a cutoff, no open boundary, no long transaction); first record the M37 backfill count (M37 record, Locks). Never M34 without M35. Then `functions deploy game-command` (from the gate candidate); `game-worker` needs no redeploy. Then the 1.9 client (it reads M37's `market_offer_reads` and history views, so never before M37). `game-info` only with its own go, from code that includes M37 (its approvals carry the suggestion time M37 requires). No editor answers feedback before the 1.9 client is live. M34 can deadlock with a concurrent owner read (its first statement locks `game_messages`, its last replaces the `owner_state` view): one side is aborted; a client read retries, or M34 rolls back whole and is pushed again. Its new foreign keys briefly take SHARE ROW EXCLUSIVE on `auth.users`, `gladiators`, `operation_receipts` and `game_messages`, so sign-ins and commands wait for its commit. Never deploy `game-info` from a commit before `06f4cd5`.

**Generation.** On 2026-11-12 the labelled local Cloudiator stack was reset to M33 with `--no-seed`. Its 1,513-line fingerprint and 728-row access audit matched the sealed M33 replay byte for byte. The LF source was applied once through labelled `psql` stdin, and `db lint --local --schema public,private --fail-on warning` passed. CLI 2.120.0 then ran `db pull feedback_buyback --local --schema public,private --diff-engine pg-delta --yes` (18:12:08–18:12:17 UTC) with cached images and no image event. The 45,490-byte raw draft (SHA-256 `ebff23f05dff8620338d4364bcaf066757bf2b4bd240bfdb106e1d58bf58a22c`) dropped and recreated `owner_state` and restated every grant role by role. It created both tables without their foreign keys and the details CHECK, then added those after the functions. It re-emitted exactly the source's seven functions, each body character for character, and no unchanged function. Completion kept the provenance header and the generated `SET LOCAL`, then wrote the source's statements in the source's order. The in-place `create or replace view` keeps `owner_state`'s ACL; revokes come before grants; the details function comes before the table whose CHECK calls it. No backfill or initialization is needed: existing messages keep `recipient_id` null.

**Replay.** A clean `db reset --local --no-seed --yes` applied M01–M34 alone. It matched the source-applied database byte for byte across 1,579 fingerprint lines, 759 access-audit rows and eight row facts. Compared with M33, 12 fingerprint lines changed: four restated functions, `valid_message_body`'s ACL, `owner_state`'s definition (ACL unchanged), five `game_messages` column lines (the backend's INSERT), its policy and its kind CHECK. 78 lines are new. The access audit removed only the messages policy's two rows (its body changed) and added 33. Lint passed. Advisors reported 50 INFO findings, with no WARN or ERROR: M33's 46 and four fresh-database `unused_index` notices for `game_messages_recipient_idx`, `feedback_owner_time_idx`, `feedback_gladiator_idx` and `npc_sales_gladiator_idx`. Edge StartedAt stayed `2026-11-11T07:57:59.319227326Z` through generation and replay.

**Tests.** On M33, with only the new tests, 25 database cases failed for the missing schema and features (feedback, buy back, messages, shops, the access matrix and the owner read's keys), as did 9 backend cases. On M34, the focused run passed 154/154 in 11 files. The first full run exposed two suite-level gaps, which are now fixed: `tests/db/economy.test.ts`'s replay chain (`reapplyEconomy`, SQL21 to SQL25) restored the older `inventory_command`, `titles_on_ledger` and `owner_state` for the files after it, and `tests/performance/capacity-model.ts` did not classify the two new tables. The chain now ends with SQL28, and both tables are `player` class. After a second clean replay, byte-equal to the first, the full `npm run test:db` passed 662/662 tests in 38 files in 635 seconds. Edge StartedAt stayed unchanged after a 30.8-second quiet period and the worker's own 401. Afterwards the fingerprint and access audit still matched the replay. `npx tsc --noEmit`, all 2,744 unit tests and the Deno checks of the three Edge entry points passed. Evidence is in parent `logs/p19-m34-feedback-buyback-20261112/`.

**Before a hosted push.** Avi accepts the five fresh-database `unused_index` notices of the 1.9 push for the gate, as for M30: `game_messages_recipient_idx`, `feedback_owner_time_idx`, `feedback_gladiator_idx`, `npc_sales_gladiator_idx` (M34) and `result_details_history_idx` (M37). Then use the structured `--skip-vault` dry run from AGENTS.md and push only with Avi's go, in the order above (**Order (1.9 release)**). No table an older client reads loses a column, and it ignores `buyBack`. But it leaves a team reply out of its message list while the owner read counts the reply as unread, so no editor should answer feedback before the Task 23 client is live.

## Wiki guide links (M33), verified locally only

`20261112155112_game_info_guides.sql` lets each Wiki entry carry one optional YouTube guide and removes the Wiki's two document-level video slots. An entry may have `video` (M32's bare YouTube link pattern) and `videoLength` (`m:ss` under an hour, only with a video). An absent key means no guide; `null` is refused for both. Neither key is allowed on the Future tab, and `videos` is refused on both tabs. Every other M32 rule is unchanged, and so are the tables, `public.edit_game_info` and every grant. The tested source is `supabase/sql/27-game-info-guides.sql` (SHA-256 `3dddc4347cc56bd90c38de7e2e1c86070aa2d3529a24f5230fb57701911b7991`). It replaces the validator first, because M32's validator requires `videos` on the Wiki. Two updates then drop the always-null slots from the published and draft Wiki rows without changing their versions. The sealed migration SHA-256 is `4fd0b412d9f81c5840c9dd02553d7202037e83265522ad523edd9d9655524951`. **Local only:** the production push needs Avi's go.

**Generation.** On 2026-11-12 the labelled local Cloudiator stack was reset to M32 with `--no-seed`. Its 1,513-line fingerprint and 728-row access audit matched the sealed M32 replay byte for byte. The LF source was applied once through labelled `psql` stdin (`CREATE FUNCTION`, `UPDATE 1`, `UPDATE 1`), and `db lint --local --schema public,private --fail-on warning` passed. CLI 2.120.0 then ran `db pull game_info_guides --local --schema public,private --diff-engine pg-delta --yes` with cached images and no image event. The 2,232-byte raw draft (SHA-256 `04e23780eb61da1ff13b5de99e89614c67021b16e2e6d477fd29ff6480bec8f5`) held only `SET LOCAL` and the replaced validator, with the source's body character for character and no ACL statement. Completion kept the `SET LOCAL`, restated the source's function statement and added the source's two updates after it, which the generator does not emit. Replacing the function keeps its owner and ACL, so no grant is restated.

**Replay.** A clean `db reset --local --no-seed --yes` applied M01–M33 alone. It matched the source-applied database byte for byte across 1,513 fingerprint lines, 728 access audit rows and the five Game Info row digests. Compared with M32, the only changed fingerprint line is the validator's definition hash; its invoker mode, volatility, search path and ACL are M32's. The access audit is identical. Both Wiki rows keep version 0 and their seven entries, without `videos`, and both Future rows are byte-unchanged. Lint passed. Advisors reported the same 46 INFO findings as M32, with no WARN or ERROR. M33 adds no table. `tests/rule-retention.test.ts` lists the two updates as reviewed backfills, since neither table holds in-progress state. Edge StartedAt stayed `2026-11-11T07:57:59.319227326Z` through generation and replay.

**Tests.** `tests/db/game-info.test.ts` failed 7 of its 8 cases on M32 and passes all 8 on M33. One case runs the sealed M33 file, inside a transaction that rolls back, on M32-shaped Wiki rows at versions 3 and 4 with M32's validator restored as a stand-in. Only the slots go, the versions and entries stay, and the installed validator is byte-equal afterwards. The full `npm run test:db` passed 642/642 tests in 36 files with Edge StartedAt unchanged after a 30.6-second quiet period and the worker's own 401; afterwards the fingerprint and access audit still matched the replay. `npx tsc --noEmit` and all 2,692 unit tests passed. Evidence is in parent `logs/p19-m33-guides-20261112/`.

**Before a hosted push.** Check that the hosted Wiki rows still hold `videos: [null, null]`, because the updates drop the key whatever it holds. Then use the structured `--skip-vault` dry run from AGENTS.md, and push only with Avi's go. The 1.9 client that shows the guides (Task 16) and the publication of `docs/game-info/wiki.draft.json` each need their own go. M33 goes to production in the one 1.9 push of M33-M37, before the 1.9 client; see **Order (1.9 release)** in the M34 record. The 1.8.1 client has no Game Info, and an older 1.9 client would drop the guides and send `videos`, which M33 refuses.

## Game Info draft storage, verified locally

`20261111075248_game_info.sql` adds the two published Game Info documents, private drafts, the private editor allowlist and the backend-only edit RPC. The tested source is `supabase/sql/26-game-info.sql`. It seeds only public guide and roadmap copy, with two empty video slots and an empty editor allowlist. The local migration used pg-delta and was completed with the tested source. Clean replay matched the source across 1,513 fingerprint lines, 728 access audit lines and five seed digests. Both lint and advisors passed with no new findings. The sealed migration SHA-256 is `b1e47d33c331c8c27685220a739f0a95cb29c2e412792739b78976cea99341ff`.

45 focused database tests passed with stable Edge. They include public read isolation, owner authorization, MCP draft edits on both tabs through the actual MCP process and handler, conflicting revisions, atomic publication and the affected restore checks. Evidence is in parent `logs/game-info-store-20261111/` and `logs/game-info-build-20261111/`. This is the next migration on `codex/game-info`; reconcile its sequence with the future dungeon parties plan before release.

**Production apply (M32).** Avi approved M32 alone on 2026-11-11 after the 12/12 gate on `2727cff`. In the window after the 14:40 UTC boundary, the structured dry run listed exactly M32 with empty seed and role lists; one push finished 15:00:34 UTC. Linked history then showed 32 migrations ending at M32. The Game Info seed digests matched the replay, the hosted fingerprint (1,510 lines) differed from the 1,513-line replay only by the accepted platform and live lines, and the 692-row access audit had zero findings. See parent `logs/p19-m32-release-20261111/`.

## Patch 1.8 rollout correction (M31): Cinder

Avi chose **Cinder** for the level 7 skirmisher on 2026-11-08 after the production registration preflight found the
planned Ash label occupied. `20261108141935_patch_1_8_bot_label.sql` changes only the `name` of member `ash` in
`private.bot_catalog()`. The migration has SHA-256 `1543c0b9bc045429f4b5641aeeab52a288c87ca8fb19965bc13335784fcb4df2`.
The private function retains its owner, ACL, invoker mode, volatility and empty search path. All 30 previous
migrations and `24-dungeons.sql` match the bytes at `7804b1e`. The deployed client and Edge functions already
read names from stored game data.

**Generation.** Reset the labelled local stack to M30 with `--no-seed` and matched the sealed M30 fingerprint and
access audit. Applied `supabase/sql/25-bot-label.sql` through the local container's `psql` and passed schema lint.
CLI 2.120.0 ran `db pull patch_1_8_bot_label --local --schema public,private --diff-engine pg-delta --yes` using
cached images. The raw draft SHA-256 is `e68d339af2d4da3f7878e510575a2956618f0f431f7129c1055d78619fcde8cf`.
Kept the generated `SET LOCAL` and completed the single function from the checked source, preserving its body and
explicit invoker setting. An independent review matched all three bodies and verified the historical bytes.

**Local replay.** Clean `db reset --local --no-seed --yes` produced byte-equal source and replay captures across
1,483 fingerprint lines and 712 access audit rows. Compared with M30, the catalog function was the only changed
fingerprint line and the access audit was identical. The replay has 37 title rules, 630 routine cells and zero
registered bots. Lint passed and the 46 pre-existing informational advisor results matched M30. The regression
failed with a duplicate name on M30 and passed on M31, preserving the player named Ash and exposing Cinder in
camp and the public profile. Both runs kept Edge StartedAt unchanged. All 14 focused catalog and registrar unit
tests passed. The local operator rehearsal registered five benched bots and 22 items, repeated with the same
state, and rolled back to zero. Evidence is in parent `logs/p18-m31-20261108/`.

**Release gate.** Candidate `5905f934900e45807cf59e7ffd412e7147d47fbf` passed all 12 steps on 2026-11-08 at
15:30:49 UTC. It passed 2,578 unit tests and 634 database tests. Edge StartedAt stayed
`2026-11-08T14:28:37.168305594Z` throughout the database run. Both 32-shard browser stages covered all 1,398
case identities. The post-gate fingerprint and access audit matched the clean replay. The gate JSON SHA-256 is
`1e02975c371d1bd227f942c27a2953aa4ebe910cc58d69f175a8829b1f5a95af`.

**Production apply.** Avi separately approved M31. In the quiet window, the structured dry run with
`--skip-vault` listed exactly M31 with empty seed and role lists. One approved push started at 15:36:56 UTC.
Readback at 15:37:52 UTC confirmed all 31 migrations, the expected hosted catalog fingerprint
`fa4c9da12034c56a72038290d9b8913386ef6c7e4670820debe84ed3b3ee86fb` and the unchanged 676-row access audit
with zero findings. Production retained 37 title rules and 630 routine cells, with zero bots and zero reserved
Auth identities. The published slot was 373781 and scheduler alerts were zero. Recheck the aggregate label and Auth
baseline before separately approved registration. See parent `logs/p18-m31-20261108/`.

## Patch 1.8 (M30): party dungeons and Ludus Nimbus

**Independently reviewed and applied to production on 2026-11-08.** The generated file is
`supabase/migrations/20261107212314_patch_1_8.sql` (SHA-256
`48f936823b62ab7cf465cd88dc152b11b3b5f93efdb3aebd0a607f1812a10c3f`). It carries the reviewed
`supabase/sql/24-dungeons.sql` source (`ddb210ec31a5527d5d4057e2792a6c575b51b6cb850d857554c2086fe4896734`)
for v2 dungeon groups, simulations, reveals, settlement and retention, four dungeon titles, and the private
Ludus Nimbus roster, duty and Arena history. M01–M29 are byte-unchanged.

**Generation and completion.** On 2026-11-07, reset the labelled local Cloudiator database explicitly to M29 with
`--no-seed`; its 1,357-line fingerprint and 671-row access audit matched the previous M29 proof. Applied the reviewed
LF SQL24 once through labelled `psql` stdin. CLI 2.120.0 ran
`npx.cmd --offline --no-install supabase db pull patch_1_8 --local --schema public,private --diff-engine pg-delta --yes`
at 21:23:13–21:23:20 UTC. The cached image inventory was unchanged and no image event occurred. The pull recorded
M30 in local migration history. The separate replays below replaced that database. The 211,666-byte raw draft has
SHA-256 `c34cd5c10fd9086bc8760c4841360fc0a41db01ccf2f3d3642f80b5780ee653b`.

- Kept the generated `SET LOCAL` and all 38 routines (11 new, 27 changed), each with its reviewed source body
  and settings, in the source's dependency order. No unchanged historical body was re-emitted.
- Restated the source's tables, constraints and indexes, including the bot catalog before its CHECKs; the
  triggers after their tables and functions; the RLS and policies; and the scoped revokes and grants in order.
  Used `CREATE OR REPLACE ... security_invoker=true` for `owner_state`, preserving its existing ACL in place.
- Restored the source's initializer for the 630 routine cells and kept the PostgREST reload last. Supabase owns
  the transaction. The completion map accounts for all 161 raw statements, including the excluded view ACL churn.

**Replay evidence.** Two `db reset --local --no-seed --yes` runs applied migrations alone. Each replay matched the
source-applied database byte for byte across 1,483 fingerprint lines, 712 access audit rows and the 121-line read-only
inspection. The audit adds 41 rows (7 column, 6 function, 9 policy, 19 relation), removes none and reports zero
findings. The inspection confirms invoker routines with empty search paths, validated constraints, enabled
triggers including the dungeon ledger predicate, the invoker view, 37 title rules, 630 routine cells and no bot
registrations. `tests/db/dungeons.test.ts` failed for the missing M30, failed on the raw draft's missing provenance,
and passed on the first completed candidate. Each run kept the same Edge start time after a 30-second quiet period and the
worker's own 401. Exact inputs, byte comparisons and logs for both candidates are in parent `logs/p18-task6e-20261107-7375fae/`.

**Gate findings.** The first candidate produced 12 lint warnings and eight new advisor INFO findings. Corrected seven
implicit casts and the volatility of `safe_party_log` after checking that it has no catalog dependents. Indexed the
two bot foreign keys and added service-role-only SELECT policies for the bot registry and routine, without broadening
their column grants. The regenerated candidate's `db lint --local --schema public,private --fail-on warning` is clean.
Fresh M30 has 46 INFO findings against M29's 40 and zero WARN or ERROR. Avi approved these exact six fresh-database
`unused_index` notices for the local M30 gate on 2026-11-08:

- `private.bot_slot_duty.bot_slot_duty_gladiator_idx`
- `private.bot_arena_history.bot_arena_history_bot_idx`
- `private.dungeon_runs.dungeon_runs_grouping_job_idx`
- `private.dungeon_runs.dungeon_runs_slot_idx`
- `private.dungeon_results.dungeon_results_simulation_job_idx`
- `public.dungeon_fights.dungeon_fights_reveal_idx`

After the full suite, advisors reported eight INFO findings. Three were M30 additions on the approved list:
`bot_slot_duty_gladiator_idx`, `bot_arena_history_bot_idx` and `dungeon_fights_reveal_idx`. There were no new
findings outside that list and no warnings or errors.

**Full database and capacity gate.** On 2026-11-08, `CAPACITY_GATE=1 npm run test:db` passed 633/633 tests in
35 files on a clean M30 replay, including the final artifact, access matrix and both M28 historical title variants.
The Edge worker returned its own 401 after a 30.849-second quiet period and kept `2026-11-08T06:51:10.763350546Z`
as its exact start time throughout the 505.35-second suite. The catalog, access audit and inspection remained byte
equal after the run, including all seven historical title triggers and the dungeon ledger predicate. A final clean
reset replayed M01–M30 alone and again matched all three captures. The full native offline unit suite passed
2,480/2,480 tests, and TypeScript passed.

The 25 dungeon and 25 Rest fixture produced nine parties and 21 fights. The two boundaries published in 752 ms
and 61,505 ms. All 20 worker responses were HTTP 200, and all 50 prior activities settled in the cutoff tick, with
the last settlement at 1,460 ms. All four legacy capacity cases passed. The integrated 90-day p95 projection was
451,651,222 bytes mixed and 394,449,954 bytes default against the 524,288,000-byte limit. The mixed projection
is above the existing 400 MiB monitoring threshold. The estimate includes the retained two plan copies, shared
rows, member stages and summaries, permanent settlement records, title counts, and five bots. The 630 routine
cells are already in the singleton allowance.

The first guarded run passed 632/633 tests and failed the two physical storage assertions in the dungeon case.
Its single-afternoon sample projected 613,463,142 bytes mixed and 555,878,041 bytes default at p95 by repeating
the first heap and index allocations. The final measurement sampled 8, 32, 64 and 128 copies of the realized
afternoon with live indexes and TOAST. It used the larger per-component growth rate across the two late intervals.
The two late total rates differed by at most 5.88% across the sampled relations. The model retained the approved
workload, retention, budget and p95 allowance. Detailed physical points, arithmetic, and both raw test runs are
preserved under parent `logs/p18-task6e-20261107-7375fae/round2/`.

## Patch 1.7.1 (M29): hand-given titles

M29 is `supabase/migrations/20261106200416_patch_1_7_1.sql`, Patch 1.7.1's one database change (Avi: one database change per
patch). Its source is `supabase/sql/23-awards.sql` (SHA-256 `80a74367…c5b15e`), where the design notes are; the plan is
`docs/superpowers/plans/2026-11-06-hand-given-titles-1-7-1.md` (Task 1), and the 1.7 spec
`docs/superpowers/specs/2026-10-30-titles-1-7-design.md` governs everything the plan does not name. The worker is unchanged. The
shared catalog (`supabase/functions/_shared/domain/titles.ts`) gained the two rows, and `game-command` validates a `wear-title`
id against it, so the release deploys `game-command` too (the worker does not import the catalog).

**What it changes.**
- **`private.title_rules()`** restated from M28 (`22-titles.sql`) with TITLES_V1's two hand-given rows after Bannerman:
  `game-master` and `high-ground`, measure `award`, threshold 1, untiered (33 rules). No counter, trigger, settlement or
  back-fill produces `award` (`private.title_measures` holds no such key), and `private.award_titles` compares a missing measure
  as null, so nothing awards them; the release back-fill already ran (its record replays). Its ACL restated (EXECUTE for
  `service_role`).
- **`public.gladiator_titles.source`**: `gladiator_titles_source_check` dropped and added with `'award'`, in one
  `ALTER TABLE`.
- **`private.give_title(gladiator_id uuid, title_id text)`**, the owner's only (invoker, `search_path=''`, every privilege
  revoked from `public`, `anon`, `authenticated` and `service_role`): accepts only a catalog id whose measure is `award`
  (else 23514; an unknown gladiator 23503; nothing written); takes the account lock, then the gladiator row; at the database
  time sampled after both inserts the title row once (source `award`, no activity or detail) and puts the title on. A second
  call for the same pair changes nothing (not even an unchanged update). Result `{ok, given, worn}` (`worn`: the title worn
  after the call). The deferred `project_changed_character` triggers republish the gladiator at commit (the actor's `title`,
  the profile's `titles_earned`); `owner_state` counts the title as a notice (no activity, source not `joined`).

**Generation.** CLI 2.120.0,
`npx --offline --no-install supabase db pull patch_1_7_1 --local --schema public,private --diff-engine pg-delta --yes`
(2026-11-06 20:04:14–20:04:23 UTC). Its input was a clean M01–M28 reset (`db reset --local --no-seed --yes`; fingerprint
1,356 lines and access audit 671 rows, each byte-equal to M28's final replay) with `23-awards.sql` applied once through the
psql fallback, after the container label check.
- The shadow database was built from the local Postgres image already present. `docker events --filter type=image` recorded
  no event during the pull, and the image list was the same before and after: nothing was downloaded.
- With `--yes` the CLI also recorded `20261106200416` in the local migration history. The next clean reset replaced that
  database.
- The as-generated draft (88 lines, SHA-256 `d8bdeacc…99471b`) is kept with the evidence. Its two function bodies were already
  byte-identical to the source's; it re-emitted no unchanged function.

**Completion.** The as-generated draft failed the file test (`tests/db/awards.test.ts`, "ships M29…": no provenance header).
pg-delta wrote the CHECK change as a `DROP CONSTRAINT` first and a deparsed `ADD CONSTRAINT … CHECK ((source = ANY (ARRAY[…])))`
last, with the two functions between them in name order (`give_title` before `title_rules`), and three ACL statements on
`give_title` (a revoke from PUBLIC and from the owner, and a grant back to the owner); none for `title_rules` (CREATE OR
REPLACE keeps its grants); no reload. It began with `SET local check_function_bodies = off;` and wrote no
`-- pg-delta: transaction=false` marker: the whole file is one transaction.

It was completed from the source by a saved script (`complete-m29.mjs`) that accounts for every generated statement: kept, or
named as replaced (the drop, the add and 3 ACL statements). M01–M28 are unchanged. The completions, with their lines in
`23-awards.sql`:
1. A provenance header.
2. The two functions as generated, in the source's order (:34–70, :88–110): `title_rules` before `give_title`, which reads it.
3. `title_rules`' ACL, the source's revoke and grant (:73–74), after it.
4. The source's one `ALTER TABLE` (:77–78, its CHECK text: the M25 lesson), in place of the generated drop and add.
5. `give_title`'s revoke from the four roles (:114), in place of the generated three.
6. `notify pgrst, 'reload schema';` (:116), last.

Everything else is as generated: `SET local check_function_bodies = off` and the two function statements. No CHECK calls a
function.

**Tests.**
- `tests/db/awards.test.ts` (new), the database rules of hand-given titles: given once (worn at once, source `award` at the
  database time, the world actor, the profile's count and the owner's notice); a second call changes nothing and says so; each
  title, also to a gladiator with none or with No title; refused for a title earned by play, an unknown id or gladiator, writing
  nothing; the lock order (it waits for a held account lock without holding the gladiator row, waits for a held row while
  holding the account lock, and stamps the time after the wait); owner-only (no API role, the Data API does not serve
  `private`); the widened CHECK; never awarded by any measure, by a real settlement, or by the back-fill, and a back-fill replay
  keeps a given title.
  - RED first: every case failed against M01–M28 (no `give_title`, 31 rules, the old CHECK), except two of the three "never
    earned by play" cases, which hold vacuously there (no `award` rule exists at M28); the back-fill case calls `give_title` and
    so failed. Those three were checked by mutation: with `title_rules` giving `game-master` the
    measure `trainings`, all three failed; the function was then restored from its captured `pg_get_functiondef` text, byte for
    byte, and the fingerprint matched the source-applied one.
- `tests/db/awards.test.ts`, "ships M29 completed from 23-awards.sql…" (the shape of M28's test): exactly one
  `_patch_1_7_1.sql`, the 29th migration after M28, LF only; the header names the engine, command, source and M01-M28; no
  non-transactional marker, no top-level BEGIN or COMMIT, no data statement, and no `drop` outside the source's CHECK
  statement; the two source functions in the source's order with the source's bodies, and no other; the source's CHECK
  statement once and no other table change or CHECK; the source's three ACL statements and no other, each after its function,
  `title_rules`' grant after its revoke, no grant on `give_title`; the reload last.
  - RED first: it failed on the absent file, then on the as-generated draft (no provenance header).
  - Checked by mutation: it failed on each of 18 mutants, with the file then restored byte for byte (SHA-256
    `bec1b530…14f576`). The 18: no header; the functions in name order; the generated CHECK; the CHECK without `award`; the CHECK
    after `give_title`; a generated grant to the owner; a `service_role` grant on `give_title`; its revoke without
    `service_role`; `title_rules`' grant missing; its grant before its revoke; its ACL before the function; a changed rule; a
    re-emitted unchanged function; a top-level BEGIN and COMMIT; no reload; a statement after the reload; a data statement; CRLF
    line endings.
- `tests/db/titles.test.ts`: the catalog test pins 33 rules (the two `award` rows after Bannerman); M28's file test keeps M28 as
  the 28th migration (no longer the last). `tests/db/restore-hosted.test.ts` pins 29 migrations. `tests/db/access-matrix.test.ts`
  keeps `give_title` owner-only (no audit row; an accidental grant would show); the `service_role` snapshot is unchanged.
  `tests/rule-retention.test.ts` holds over M29 unchanged (its one `drop` is a constraint's, and it writes no data).

**Replay evidence** (2026-11-06):
- **Evidence**: parent `logs/p171-m29-task1-20261106/`: the as-generated draft, the completion, mutation, probe and inspection
  scripts (hashed in `reader-hashes.txt` before use), each fingerprint and audit, and the runners' reports.
- **Source applied once** to the clean M01–M28 reset: fingerprint 1,357 lines. That is M28's 1,356 with 1 added (`give_title`)
  and 2 changed (`title_rules`' body hash, `gladiator_titles_source_check` with `'award'`).
- **Access audit** on the source-applied database: 671 rows, byte-equal to M28's: `give_title` has no API-role row, and
  `title_rules`' `service_role` EXECUTE is unchanged.
- **Clean resets** (`db reset --local --no-seed --yes`) replayed M01–M29 with nothing applied afterwards: one before the full run, and a final one after it. The lock probe ran before them on
  its own M01–M28 reset. Each
  replay's fingerprint and access audit were byte-equal to the source-applied ones (`cmp`), and 29 migrations were recorded.
- **Inspection of the replay** (read-only): `give_title` invoker, `search_path=""`, `{postgres=X/postgres}`, volatile, no carriage
  return in its body; `title_rules` immutable, `{postgres=X/postgres,service_role=X/postgres}`; no function in `public` or
  `private` executable by `anon` or `authenticated`, none security definer; the CHECK validated; 57/57 triggers enabled; both
  cron jobs active; the back-fill record unchanged (`{ok, gladiators 0, …, replayed false}`).
- **Lint and advisors** on the first replay: lint is empty. The advisors (`--type all --level info --fail-on warn`) gave 40 INFO
  notices and no warnings or errors, the same 40 as M28's.
- **`npm run test:db`**: 556/556 in 33 files on the first M01–M29 replay (20:11–20:18 UTC), no skips: M28's 544 and 12 new (the
  ten cases and the file test of `tests/db/awards.test.ts`, and the access-matrix case). Before it the Edge source's access times
  were refreshed and the runtime settled (the Edge function is served from this worktree). The Edge container's start time was
  the same before and after the run (20:10:35.79 UTC), and the fingerprint and audit were still byte-equal after it. The unit
  suite (2,364) and `npm run typecheck` passed on the same tree.
- **Locks** (probed 2026-11-06: M29 in one rolled-back transaction on a clean M01–M28 reset
  (`db reset --local --version 20261106064426 --no-seed --yes`), then its own backend's granted relation locks from `pg_locks`).
  Evidence: `probe-output.txt` and `probe-summary.txt`. The rollback left the M28 fingerprint and audit unchanged (`cmp`).
  - ACCESS EXCLUSIVE on `public.gladiator_titles` (the CHECK), held to the commit: M29's only lock on a game table. While it
    waits for or holds it, the owner read and every title write wait behind it (settlements, purchases, sales, `wear_title`).
  - Nothing else: replacing `title_rules`, creating `give_title` and the ACL statements lock no table. M29 holds nothing anyone
    else waits for, so it cannot join a deadlock; a long transaction on `gladiator_titles` only delays it.

**Release (plan Task 3).** Every production write needs Avi's go. Every npx command here is `npx --offline --no-install`.
Nothing hosted was run for this record.
- **Order:** M29, then `game-command` (the shared catalog changed: a holder can put a given title back on only through the new
  command's id check), then the client, then the 1.7.1 record without a note, then the two grants.
- **Before the push**: production's migration list ends at M28, `20261106064426_patch_1_7.sql`; `db push --dry-run
  --skip-vault` lists exactly `20261106200416_patch_1_7_1.sql` (use `--skip-vault` on the push too); push 20–60 minutes after a
  slot cutoff, outside Wednesday and Saturday 17:20–20:00 UTC, with no open boundary; right before it, M28's `pg_stat_activity`
  query (no transaction older than a few seconds, or a `lock_timeout` on the push's session).
- **Read-back after the push** (no player data): `select pg_get_constraintdef(oid) from pg_constraint where
  conname='gladiator_titles_source_check'` names `'award'`; `select jsonb_array_length(private.title_rules())` is 33; `select
  proacl from pg_proc where oid='private.give_title(uuid,text)'::regprocedure` is `{postgres=X/postgres}`; the hosted
  fingerprint and access audit against this replay (1,357 lines and 671 rows), with M28's expected differences.
- **The grants** (plan Task 3; ids read by exact gladiator name, as Avi approved): `select private.give_title(<id>,
  'game-master')` and `select private.give_title(<id>, 'high-ground')`, each answering `{"ok": true, "given": true, "worn": …}`;
  a repeat answers `given: false` and changes nothing.
- **On M29 alone**, 1.7's functions and client keep working: nothing awards an `award` title; the old client ignores a held
  id it does not know (1.7 Review Focus 1) and the old `game-command` refuses it as a `wear-title` id.
- **Rollback:** there is no down migration. A given title is permanent (guard_frozen); a wrong grant is corrected by an owner
  statement after Avi's go (the guard dropped and restored inside that one transaction).

## Patch 1.7 (M28): wearable titles

M28 is `supabase/migrations/20261106064426_patch_1_7.sql`, Patch 1.7's one database change (Avi: one database change per
patch). Its source is `supabase/sql/22-titles.sql` (SHA-256 `ffbb3ab6…c7b2a7`), where the design notes are; the spec is
`docs/superpowers/specs/2026-10-30-titles-1-7-design.md` ("Server: M28 from `supabase/sql/22-titles.sql`") and the plan
`docs/superpowers/plans/2026-10-30-titles-1-7.md` (Tasks 2–7). The worker is unchanged; the release deploys `game-command`
only (Task 6's `wear-title` command).

**What it changes.**
- **Three owner-only tables:** `public.gladiator_titles` (one row per earned title, never changed or deleted),
  `public.title_counters` (the stored measures, by name) and `public.item_firsts` (the ownership history: each catalog id a
  gladiator has ever owned). Row security with an `owner_read` policy (`authenticated` reads its own gladiator's rows through
  `auth.uid()`); `service_role` SELECT and INSERT, and UPDATE on `title_counters` only; no DELETE for anyone. `guard_frozen`
  refuses update and delete on `gladiator_titles` and `item_firsts`; the deferred constraint trigger
  `project_changed_character` on `gladiator_titles` republishes the gladiator at commit.
- **`public.gladiators.worn_title`** (null, or an earned title) with the deferred foreign key `gladiators_worn_title_fkey`
  (`(id, worn_title)` → `gladiator_titles(gladiator_id, title_id)`, checked at commit), and
  **`public.public_profiles.titles_earned`** (`integer not null default 0`).
- **`private.title_backfills`**, the back-fill's one record: RLS on, every privilege revoked from `public`, `anon`,
  `authenticated` and `service_role` (the owner's only, like `private.economy_switches`).
- **15 new functions:** the rules, measures and awarding (`title_rules`, `founder_cutoff_ms`, `title_measures`,
  `add_title_count`, `set_title_count`, `award_titles`, `refresh_item_counters`; EXECUTE for `service_role`); six trigger
  functions (`titles_on_gladiator`, `titles_on_activity`, `titles_on_ledger`, `titles_on_item`, `titles_on_season_award`,
  `titles_on_banner`; executable by nobody); **`public.wear_title`** (the backend's `wear-title` command; EXECUTE for
  `service_role`); and **`private.backfill_titles`** (the owner's only).
- **Seven counting triggers** (ruling D1: six functions, `titles_on_item` serving two): `titles_on_gladiator` (Founder at
  creation), `titles_on_activity` (a result), `titles_on_ledger` (gold from play), `titles_on_item` and `titles_on_item_move`
  (the ownership history), `titles_on_season_award` and `titles_on_banner`. Each counts in its writer's own transaction. No
  settlement, executor or worker function is restated.
- **Restated:** `private.project_character` from M26 (`20-profile-card.sql`), with only the actor's `title` and the profile's
  `titles_earned`; **`public.public_profile_reads`** from M27 (`21-economy.sql`) with `titlesEarned`; **`public.owner_state`**
  from M25 (`18-messages.sql`) with `wornTitle`, `titles`, `titleProgress` and the title notices in `inbox.newNotifications`.
- **Data:** `select public.refresh_projections()` (every actor carries its `title`, every profile its count), then the
  release back-fill `select private.backfill_titles()`, once, last before the reload.

**Provenance of the 16 function statements** (programmatic comparison, saved with the evidence): 15 new.
`project_character` starts from M26's body (`20261030055918_patch_1_4.sql`) and changes only in the actor's
`'title',g.worn_title`, the `public_profiles` upsert's `titles_earned` (insert, update and is-distinct check) and two
comments. The two views differ from their latest sources (21-economy.sql's `public_profile_reads`, 18-messages.sql's
`owner_state`) only in the keys named above. No later source restates any of the three.

**Generation.** CLI 2.120.0,
`npx --offline --no-install supabase db pull patch_1_7 --local --schema public,private --diff-engine pg-delta --yes`
(Avi's choice of 2026-11-04; the Migra image is not on this machine and was not pulled). Its input was a clean M01–M27 reset
(`db reset --local --no-seed --yes`; fingerprint 1,273 lines and access audit 650 rows, each byte-equal to M27's final replay)
with `22-titles.sql` applied once through the psql fallback, after the container label check.
- The shadow database was built from the local Postgres image already present. `docker events --filter type=image` recorded
  no event during the pull, and the image list was the same before and after: nothing was downloaded.
- With `--yes` the CLI also recorded `20261106064426` in the local migration history. The next clean reset replaced that
  database.
- The as-generated draft (887 lines) is kept with the evidence. Its 16 function bodies were already byte-identical to the
  source's.

**Completion.** The as-generated draft failed the file test (`tests/db/titles.test.ts`, "ships M28…"). Unlike M27's, this
pg-delta draft emitted privilege statements for the new public tables, but as each role's grants rewritten (a revoke and a
grant per role, and a `REVOKE … FROM anon`). It also:
- dropped and re-created both views (`DROP VIEW`, then `CREATE VIEW … WITH (security_invoker=true)` as deparsed text), with
  15 owner and API-role revokes and grants;
- wrote the four tables with deparsed CHECKs (`title_counters`' `between 0 and 9007199254740991` as an AND of two
  comparisons, the M25 case) and their foreign keys to `public.gladiators` as three separate `ADD CONSTRAINT` statements;
- wrote the three tables' policies as deparsed `CREATE POLICY` text, and 53 function ACL statements (for each new function a
  revoke from PUBLIC and from the owner, a grant back to the owner, and the backend's grants);
- added `worn_title` after the four tables, and ordered the functions by name;
- emitted no data and no reload, began with `SET local check_function_bodies = off;` and wrote no
  `-- pg-delta: transaction=false` marker: the whole file is one transaction.

It was completed from the source by a saved script (`complete-m28.mjs`) that accounts for every generated statement: kept, or
named as replaced (2 view drops, 4 tables, 3 foreign keys, 3 RLS enables, 3 policies, 2 views and 89 ACL statements). M01–M27
are unchanged. The completions, with their lines in `22-titles.sql`:
1. A provenance header.
2. The `worn_title` column first (as generated, moved; source :77). M28's first lock on `public.gladiators` is then its
   ACCESS EXCLUSIVE, taken before the three tables' foreign keys take SHARE ROW EXCLUSIVE on it, so no lock is upgraded.
3. The four tables, the source's `create table if not exists` statements with its CHECK text and inline foreign keys
   (:52–74, :84–88), in place of the generated `CREATE TABLE` statements and their three `ADD CONSTRAINT … FOREIGN KEY`.
4. Row security and privileges: `private.title_backfills`' revoke after its row security (:90; none was generated); the
   source's block for the three public tables (:94–103: RLS, `revoke all` from the four roles, then the owner's SELECT and the
   backend's SELECT and INSERT, then the `owner_read` policy) and `title_counters`' UPDATE grant (:104), in place of the
   generated RLS enables, policies and 21 table revokes and grants.
5. The 16 functions as generated, in the source's order (:118–772): nothing before what it calls.
6. Every function ACL, the source's 11 statements (:240–246, :411–414, :465–466, :551–552, :775), after the functions, in
   place of the generated 53.
7. The two views last: the source's `create or replace` statements with `security_invoker` (:557–564 with
   `public_profile_reads`' revoke and grant, and :579–624), in place of the generated `DROP VIEW` / `CREATE VIEW` pairs and their
   15 grants. CREATE OR REPLACE keeps `owner_state`'s grants, as the source says.
8. `select public.refresh_projections();` (:627), after the views and the new projector.
9. The back-fill call `select private.backfill_titles();` (:778), after every trigger and its own revoke.
10. `notify pgrst, 'reload schema';` (:780), last.

Everything else is as generated: `SET local check_function_bodies = off`, `title_backfills`' row security, the
`titles_earned` column, the deferred `gladiators_worn_title_fkey` (after `public.gladiator_titles`), the 16 function
statements (each body byte-identical to the source's) and the ten triggers (the seven counting triggers, `guard_frozen` on the
two frozen tables and the deferred `project_changed_character`), each after its function and its table. No CHECK calls a
function. M28 re-emits no unchanged function.

**Tests.**
- `tests/db/titles.test.ts`, "ships M28 completed from 22-titles.sql…" (the shape of M27's test, ruling S2):
  - exactly one `_patch_1_7.sql`, the 28th migration after M27, LF only; the header names the engine and command; no
    non-transactional marker, no top-level BEGIN or COMMIT, no `drop`, and no data statement besides the two selects;
  - the 16 source functions in the source's order, each once with the source's body (`project_character` with the worn
    title), and no other;
  - the four tables with the source's text and no other CHECK; the `worn_title` column before the tables and the deferred
    foreign key after `gladiator_titles`;
  - the source's block after its tables (its revoke before its grants) and no generated policy; `title_backfills`' revoke
    after its row security; the source's 15 ACL statements and no other, each grant after its revoke, each function's after
    the function, every function covered, and no grant on a trigger function or the back-fill;
  - ruling PC1: exactly the source's ten triggers by table and name, each on the source's function, after it and after its
    table, `project_changed_character` deferred;
  - the two views the source's, with `security_invoker`, after every function, trigger, column, foreign key and function ACL;
    the refresh after the views; the back-fill after every trigger; then only the reload.
  - RED first: it failed on the absent file, then on the as-generated draft (no provenance header).
  - Checked by mutation: it failed on each of 21 mutants, with the file then restored byte for byte (SHA-256
    `3187ddd6…845859c`). The 21: no back-fill record revoke; `owner_state` without `security_invoker`; the back-fill before a
    counting trigger; a trigger before its function; the foreign key before its table; the `worn_title` column after the
    tables; the generated CHECK text; a trigger missing; a trigger on another table; no `wear_title` grant; a grant on a trigger
    function; a grant before its revoke; M26's `project_character`; a re-emitted unchanged function; the functions in name
    order; a view before a trigger; a generated `DROP VIEW`; the refresh before the views; no back-fill call; no reload; a
    generated policy beside the block.
- The pins: `tests/db/economy.test.ts` (M27 is the 27th migration) and `tests/db/restore-hosted.test.ts` (28 migrations).
  `tests/rule-retention.test.ts` holds over M28 unchanged: its two data statements are selects, and no top-level statement
  rewrites in-progress state.
- The deployed checks' anonymous probes are 26, with `rpc wear_title` (null arguments; Task 4's ruling A carry) in
  `tests/browser/deployed-checks.ts` and in `tests/deployed.test.ts`'s pinned rpc list. RED first: the probe's signature check
  failed until M28 defined `public.wear_title`.

**Replay evidence** (2026-11-06):
- **Evidence**: parent `logs/p17-m28-task7-20261106/`: the as-generated draft, the completion, provenance, inspection, probe and
  mutation scripts (hashed in `reader-hashes.txt`), each fingerprint and audit, and the runners' reports.
- **Source applied once** to the clean M01–M27 reset: fingerprint 1,356 lines. That is M27's 1,273 with 83 added and 3
  changed:
  - added: 15 functions; the four tables (4 relations, 15 columns, 19 constraints with the deferred trigger's, 4 key indexes);
    the two columns; the deferred foreign key; 3 policies; 10 triggers, each with its enabled line;
  - changed: `project_character`'s body hash and the two views' hashes (their ACLs and options unchanged).
- **Access audit** on the source-applied database: 671 rows, 0 finding rows. That is M27's 650 plus `service_role` EXECUTE on
  the seven helpers and `wear_title`, the three `owner_read` policies, and the three tables' privileges (`authenticated`
  SELECT; `service_role` SELECT and INSERT, and UPDATE on `title_counters`). The trigger functions, the back-fill and its table
  have no API-role row.
- **Clean resets** (`db reset --local --no-seed --yes`) replayed M01–M28 with nothing applied afterwards: two before the full
  run, and a final one after the lock probe. Each replay's fingerprint and access audit were byte-equal to the source-applied
  ones (`cmp`), and 28 migrations were recorded.
- **Inspection of the replay** (read-only):
  - `title_backfills` one row, `{ok, gladiators 0, titles 0, founders 0, worn 0, replayed false}` (a `--no-seed` replay has no
    gladiator), `{postgres=arwdDxtm/postgres}`, RLS on; `rules_versions` v1 true, v2 false (unchanged);
  - the 16 functions invoker, `search_path=""`, with no carriage return in any body:
    - the six trigger functions and `backfill_titles`: `{postgres=X/postgres}`;
    - the nine others: `{postgres=X/postgres,service_role=X/postgres}`;
  - no function in `public` or `private` executable by `anon` or `authenticated`, none security definer;
  - `gladiator_titles` and `item_firsts` `{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=ar/postgres}`,
    `title_counters` the same with `service_role=arw`, each RLS on with its `owner_read` policy;
  - `public_profile_reads` and `owner_state` keep `{security_invoker=true}` and their M27 and M25 grants;
  - `project_changed_character` and `gladiators_worn_title_fkey` deferrable, initially deferred; 57/57 triggers enabled; both
    cron jobs active; every constraint validated.
- **Lint and advisors** on the second replay: lint is empty. The advisors (`--type all --level info --fail-on warn`) gave 40
  INFO notices and no warnings or errors: M27's 38, and two new ones, both intended:
  - `rls_enabled_no_policy` for `private.title_backfills`: no API role has any privilege on it, and RLS with no policy denies
    every row to anyone but its owner (as `economy_switches`);
  - `unindexed_foreign_keys` for `gladiators_worn_title_fkey`: `gladiators`' primary key on `id` serves the lookup, and the
    referenced title rows are never updated or deleted (`guard_frozen`), so no referencing scan runs.
- **`npm run test:db`**: 544/544 in 32 files on the second M01–M28 replay (06:50–06:58 UTC), no skips: Task 6's 543 and the
  file test. Before it the Edge source's access times were refreshed and the runtime settled (the Edge function is served
  from this worktree). The Edge container's start time was the same before and after the run, and the fingerprint and audit
  were still byte-equal after it. The unit suite (2,311) and `npm run typecheck` passed on the same tree.
- **The back-fill on existing rows.** The replays run `--no-seed`, so M28's back-fill finds no gladiator. M28's call is the
  source's statement, character for character, and the function body is the source's (the file test). `tests/db/titles.test.ts`,
  "the history back-fill" (8 cases), runs it on real history: every measure, the five ownership sources, the founders, a second
  run, a write waiting on M28's trigger statements, and the equivalence with the live triggers (ruling R2).
- **Locks** (probed 2026-11-06: M28 in one rolled-back transaction on a clean M01–M27 reset
  (`db reset --local --version 20261104081033 --no-seed --yes`), then its own backend's granted relation locks from `pg_locks`;
  all are held to the commit). Evidence: `probe-output.txt` (79 rows) and `probe-summary.txt`. The rollback left the M27
  fingerprint and audit unchanged (`cmp`).
  - ACCESS EXCLUSIVE on `gladiators` (the `worn_title` column, M28's first statement) and `public_profiles` (`titles_earned`),
    on the views `owner_state` and `public_profile_reads`, and on M28's own new tables, their keys and toast tables.
  - SHARE ROW EXCLUSIVE on `activities`, `wallet_ledger`, `item_instances`, `owned_cosmetics` and `season_awards` (the seven
    triggers; a purchase, a sale, a settlement or a season close waits) and on `gladiators` (the foreign keys).
  - EXCLUSIVE on `gladiators` and `title_backfills`: the back-fill's own `lock table` statements, no-ops inside M28.
  - ACCESS SHARE on the tables the two views read (`builds`, `schedules`, `wallets`, `reservations`, `character_rests`,
    `notification_marks`, `message_reads`, `game_messages`, `arena_standings`, `world_actor_reads` and others) and on
    `economy_switches` (the back-fill's switch time).
  - With players (production), by reading the code: `refresh_projections` takes ROW EXCLUSIVE on `world_actors`,
    `public_profiles`, `recent_results` and `arena_standings` (changed rows only); the back-fill reads `operation_receipts`,
    `tournament_placements` and `private.market_listings` and writes the title tables, its record and the gladiators it
    auto-wears.

**Release (Task 13).** The spec's "Release" governs; every production write needs Avi's go. Every npx command here is
`npx --offline --no-install`. Nothing hosted was run for this record.
- **Deadline:** M28 must reach production **before 23 Jan 2027 09:20 UTC** (launch 2026-10-25 09:20 + 90 days). From then the
  launch week's activities, placements, ledger rows and market listings leave the 90-day window, and the back-fill would miss
  them; only Trainings fall back to earned points.
- **Order:** M28, then `game-command` (the `wear-title` command), then the client, then the patch note and the patch row.
- **Before the push** (reads, with the linked CLI; check the installed CLI version and help first):
  1. Production's migration list ends at M27, `20261104081033_patch_1_6.sql`.
  2. `db push --dry-run --skip-vault` lists exactly one migration, `20261106064426_patch_1_7.sql`. Use `--skip-vault` on the
     push too: this release changes migrations only.
  3. The window: outside Wednesday and Saturday 17:20–20:00 UTC, 20–60 minutes after a slot cutoff (…, 09:20, 10:40, 12:00 …
     UTC), with no open boundary; `select ends_at_ms from public.seasons where season_index = 0` is 1795339200000.
  4. Right before the push, long transactions, as the owner (it prints no query text):

     ```sql
     select pid,usename,application_name,state,wait_event_type,now()-xact_start as xact_age
       from pg_stat_activity where xact_start is not null and pid<>pg_backend_pid() order by xact_start;
     ```

     Push only when no transaction is older than a few seconds, or with a `lock_timeout` on the push's session.
- **Deadlock risk.** M28 takes its DDL locks (above) before `refresh_projections` and the back-fill run; the back-fill's own
  table locks then change nothing. A command that holds a gladiator row only delays M28's first ALTER (`worn_title` on
  `gladiators` comes first), and cannot form a cycle. The real cycles are two: (a) an `owner_state` or `public_profile_reads`
  read that starts after the ALTER, holds the view and waits on `gladiators` or `public_profiles` while M28 waits for the
  view; (b) a transaction that already wrote to `activities`, `wallet_ledger`, `item_instances`, `owned_cosmetics`,
  `season_awards` or `public_profiles` and then touches `gladiators` (for example the deferred projector at its commit;
  cleanup's 500 ms `lock_timeout` saves it). Postgres aborts one side. `pg_stat_activity` cannot see short view polls, so for
  (a) the mitigation is the retry rule below, plus pushing in a quiet window 20-60 minutes after a slot cutoff, with no open
  boundary.
  - Retry rule: if the push fails as a deadlock's victim (SQLSTATE `40P01`), M28 rolled back whole (one transaction, the back-fill
    included). Read the migration list again: it must still end at M27. Then push once more. If that fails too, stop and
    diagnose.
- **Read-back after the push** (aggregates only): `select result from private.title_backfills` (`gladiators` equal to the
  gladiator count, `founders` equal to `select count(*) from public.gladiators where created_at_ms < 1795339200000`, `worn`
  equal to the gladiators wearing a title); `select count(*) from public.public_profiles where titles_earned <> (select
  count(*) from public.gladiator_titles t where t.gladiator_id = public_profiles.gladiator_id)` is 0; the hosted fingerprint
  and access audit against this replay (1,356 lines and 671 rows). Expected differences besides the usual platform and
  live-state lines: after the 1.6 switch the hosted fingerprint has `seed-rules|v1|f` and `seed-rules|v2|t`, where a local
  replay has `seed-rules|v1|t` and `seed-rules|v2|f` (M27's record, "After the switch").
- **On M28 alone**, the 1.6 functions and client keep working: the old client ignores the actor's `title`, the profile's
  `titlesEarned` and the owner read's new keys; the old `game-command` has no `wear-title` and never calls `wear_title`; the
  worker is unchanged, and the triggers count every write it settles.
- **Rollback:** there is no down migration. Before the client nothing shows. Title rows are permanent; a wrong grant is
  corrected by an owner statement after Avi's go (the guard dropped and restored inside that one transaction).

## Patch 1.6 (M27): the economy rebalance

M27 is `supabase/migrations/20261104081033_patch_1_6.sql`, Patch 1.6's one database change (Avi: one database change per patch).
Its source is `supabase/sql/21-economy.sql` (SHA-256 `67b8653e…d57d125`), where the design notes are; the spec is
`docs/superpowers/specs/2026-10-30-economy-1-6-design.md` ("M27", with Task 6's salvage race addendum) and the plan
`docs/superpowers/plans/2026-10-30-economy-1-6.md` (Tasks 4–7). Deploying it does not activate v2 or cut any wallet: only the
owner's `private.switch_to_economy_v2()`, run later with Avi's go, does ([runbook, "The economy switch (1.6)"](runbook.md#the-economy-switch-16)).

**What it changes.**
- **`private.rules_versions`** gains the row `v2`, inactive (`on conflict do nothing`).
- **`public.world_revision_state.rules_version`** (`not null default 'v1'`, CHECK `^v[0-9]+$`), the public copy of the active
  version: the deferred constraint trigger `mirror_rules_version` on `private.rules_versions` (`after insert or update of active`,
  `when (new.active)`) runs `private.mirror_rules_version()` at commit; a backfill sets it to the active version (v1).
  **`public.world_revision`** is M26's view with `rules_version` appended.
- **`public.seasons.rules_version`** (same column and CHECK; existing rows are v1). `private.guard_season()` makes it immutable;
  `private.boundary_close_season` and `private.boundary_recompute_leagues` insert a new season with its boundary's version;
  `private.season_prizes(version, league)` (immutable SQL, `null` for an unknown version) is the prize table, and
  `private.close_season` pays from it and raises `unknown season prizes` on null.
- **The Arena banner:** `public.public_profiles.banner boolean not null default false`, the trigger `publish_banner` on
  `public.owned_cosmetics` (`private.publish_banner()`), a backfill of existing ownership, and **`public.public_profile_reads`**
  with `banner` added (M26's build, `joinedAtMs` and `arenaRecord` kept).
- **Daily Training (v2):** `private.boundary_recompute`, `private.valid_preparation`, `private.boundary_snapshot` and
  `private.boundary_check_stamina`, restated.
- **Free v2 tournaments:** `private.economy_tournament_slot(target)`, and `private.boundary_pair` and `private.accept_pairing`
  restated. No tournament column or read grant changes; the public whitelist and private-column denials are M01–M26's.
- **The switch:** `private.economy_switches` (the one audit row; RLS on, every privilege revoked from `public`, `anon`,
  `authenticated` and `service_role`) and `private.switch_to_economy_v2()` (owner-only); **`public.create_gladiator`**, M24's body
  with only the shared population fence `pg_advisory_xact_lock_shared(1600001,1)` before its account lock.
- **Salvage (Task 6):** **`private.inventory_command`**, M05's (SQL04's) body with the salvage price fence: after the account guard
  and the receipt replay it reads the active version afresh, answers `unavailable` to a preparation stamped with another version
  (unstamped means v1) and `invalid` to a price other than that version's (10 or 4). `public.sell_item` is M05's, unchanged.
- Function ACLs: the five new functions as the source says (`mirror_rules_version`, `publish_banner` and
  `switch_to_economy_v2` owner-only; `season_prizes` and `economy_tournament_slot` for `service_role`); the restated ones keep
  theirs (CREATE OR REPLACE), and the source restates eleven of them. No Edge change and no new command in M27.

**Provenance of the 17 function statements** (programmatic comparison, saved with the evidence): 5 new; the 12 restated ones each
start from the latest earlier body and change only as above:
- `guard_season` and `close_season` from M15 (`_seasons.sql`): the version in the immutable tuple; the prize lookup and its refusal;
- `boundary_close_season` and `boundary_recompute_leagues` from M16 (`_operations.sql`): the season insert takes the boundary's
  version;
- `boundary_recompute`, `boundary_snapshot`, `boundary_check_stamina` and `inventory_command` from M05 (`_inventory_shops.sql`);
- `valid_preparation` from M09 (`_arena.sql`); `boundary_pair` and `accept_pairing` from M11 (`_tournaments.sql`);
- `create_gladiator` from M24 (`_appearance.sql`): one added line, the shared fence.

SQL09's `pairing_input`, SQL15's `boundary_start` and SQL10's `settle_rewards` are not restated: M27 leaves their latest bodies
as they are.

**Generation.** CLI 2.120.0,
`npx --offline --no-install supabase db pull patch_1_6 --local --schema public,private --diff-engine pg-delta --yes`: the CLI's
bundled pg-delta engine, Avi's choice on 2026-11-04 (the Migra image `migra:3.0.1663481299` is not on this machine and was not
pulled). Its input was a clean M01–M26 reset (fingerprint 1,240 lines, access audit 648 rows: M26's counts) with
`21-economy.sql` applied once through the psql fallback, after the container label check.
- The engine built its shadow database from the local Postgres image already present (`public.ecr.aws/supabase/postgres:17.11.0.004`).
  `docker events --filter type=image` recorded no event during the pull, and the image list was the same before and after: nothing
  was downloaded.
- With `--yes` the CLI also recorded `20261104081033` in the local migration history ("Repaired migration history"). The next
  clean reset replaced that database.
- The as-generated draft (1,014 lines) is kept with the evidence.

**Completion.** The as-generated draft failed the file test (`tests/db/economy.test.ts`, "ships M27…"). pg-delta's draft differs
from migra's in kind:
- It emits no data and no reload: no `v2` row, no backfill, no `notify`.
- It emitted no privilege statement for the new table, and function ACLs for the five new functions only, each as a revoke from
  PUBLIC and from the owner and a grant back to the owner (`postgres`).
- It dropped and re-created both views (`DROP VIEW`, then `CREATE VIEW … WITH (security_invoker=true)` as deparsed text), with 16
  owner and API-role revokes and grants in place of the lost ones.
- It orders the functions by name, so `guard_season` and `season_prizes` came after `close_season`, and emits a column's CHECK as a
  separate `ADD CONSTRAINT` with the deparsed expression.
- It begins with `SET local check_function_bodies = off;` and writes no `-- pg-delta: transaction=false` marker: the whole file
  is one transaction.

It was completed from the source by a saved script that accounts for every generated statement (kept, or named as replaced), and
M01–M26 are unchanged. The completions:
1. A provenance header.
2. The `v2` row, inactive, first.
3. `private.economy_switches`' revoke, after its RLS (owner-only).
4. The two `rules_version` columns, the source's statements and CHECK text, in place of the generated `ADD COLUMN` and
   `ADD CONSTRAINT` pairs (the M25 lesson). The generated expression stores the same CHECK here (no `between`), but the source's
   text removes the question.
5. `guard_season` and `season_prizes` moved, unchanged, before `close_season`.
6. Every function ACL, the source's 13 statements, after the functions, in place of the generated 17.
7. The two backfills, the source's, after their columns, functions and triggers.
8. The two views last: the source's `create or replace` statements with `security_invoker` and their revokes and grants, in place
   of the generated `DROP VIEW` / `CREATE VIEW` and their 16 grants.
9. `notify pgrst, 'reload schema'` last.

Everything else is as generated: `SET local check_function_bodies = off`, the audit table with its keys and CHECKs, its RLS, the
banner column, the foreign key, the 17 function statements (each body byte-identical to the source's) and the two triggers (the
mirror a deferred constraint trigger; both after their functions). No CHECK calls a function. M27 re-emits no unchanged function.

**Tests.**
- `tests/db/economy.test.ts`, "ships M27 completed from 21-economy.sql…": exactly one `_patch_1_6.sql`, the 27th migration after
  M26; the header names the engine and command; no non-transactional marker and no top-level BEGIN or COMMIT; the 17 source
  functions, each once with the source's body, and no other (so no re-emitted unchanged function and no `sell_item`); the
  salvage fence after the account guard and the receipt replay; the population fence in `create_gladiator` and the switch; no
  `drop`; `season_prizes` and `guard_season` before `close_season`; the inactive `v2` row and nothing that updates
  `rules_versions`, calls the switch or writes `economy-cut`; both columns with the source's statement and only those two CHECKs;
  the mirror trigger deferred and both triggers after their functions; both backfills after them; every source ACL, each revoke
  before its grant, the table's revoke after its RLS and no grant on the switch or its table; the two views, the source's, with
  `security_invoker`, after every function, trigger and backfill; the reload last.
  - RED first: it failed on the absent file, then on the as-generated draft.
  - Checked by mutation: it failed on each of ten mutants, with the file then restored byte for byte (SHA-256 `7d4384c8…6d6b69`).
    The ten: no table revoke, a view without `security_invoker`, `season_prizes` after `close_season`, no `v2` row, no
    `create_gladiator` grant, no banner backfill, the generated CHECK text, no reload, a statement that activates v2, and a
    restated `sell_item`.
- The pins: `tests/db/patches.test.ts` (M26 is the 26th migration), `tests/db/restore-hosted.test.ts` (27 migrations) and
  `tests/rule-retention.test.ts` (M27's two backfills reviewed: neither touches in-progress state; the seeded versions are
  v1 and v2, each with the worker's four executors).
- The deployed checks' anonymous probes stay 22. M27 adds no function an API role could call with arguments. The switch takes
  no argument, so it is never probed. The audit table is in the unexposed `private` schema.
- Task 6's minors, added before generation (commit `8f4b9f4`): a v2-stamped preparation while v1 is active answers `unavailable`;
  a sale holding the account guard first is paid 30 at v1 and the waiting switch cuts 130 to 33; each rejected sale writes its
  terminal `invalid` receipt. RED by a targeted source mutation (9 intended failures), then 66/66.

**Replay evidence** (2026-11-04):
- **Evidence**: parent `logs/p16-m27-task7-20261104/`: the as-generated draft, the completion, provenance, inspection and
  mutation scripts (hashed before use in `reader-hashes.txt`), each fingerprint and audit, and the runners' reports.
- **Source applied once** to the clean M01–M26 reset: fingerprint 1,273 lines. That is M26's 1,240 with 33 added and 14 changed:
  - added: 5 functions, the audit table (its relation, 7 columns, 7 constraints and key index), the banner and two
    `rules_version` columns, `world_revision`'s new column, the two triggers (each with its enabled line, and the mirror's
    constraint), the two CHECKs and the `seed-rules|v2|f` line;
  - changed: the 12 restated functions' body hashes and the two views' hashes (their ACLs and options unchanged).
- **Access audit** on the source-applied database: 650 rows, 0 finding rows. That is M26's 648 plus `service_role` EXECUTE on
  `economy_tournament_slot` and `season_prizes`. The switch, its table and the two trigger functions have no API-role row.
- **Two clean resets** (`db reset --local --no-seed --yes`) replayed M01–M27 with nothing applied afterwards. Each replay's
  fingerprint and access audit were byte-equal to the source-applied ones (`cmp`), and 27 migrations were recorded. A third
  reset, before lint, the advisors and the full run, matched again.
- **Inspection of the replay** (read-only):
  - `rules_versions` v1 true, v2 false; the mirror v1; the anonymous `world_revision.rules_version` v1;
  - `economy_switches` 0 rows, `{postgres=arwdDxtm/postgres}`, RLS on;
  - no `economy-cut` receipt or ledger row;
  - the 17 functions and `sell_item` invoker, `search_path=""`, with no carriage return in any body:
    - `mirror_rules_version`, `publish_banner` and `switch_to_economy_v2`: `{postgres=X/postgres}`;
    - the 14 others and `sell_item`: `{postgres=X/postgres,service_role=X/postgres}`;
  - no function in `public` or `private` executable by `anon` or `authenticated`, none security definer;
  - `world_revision` and `public_profile_reads` keep `{security_invoker=true}` and SELECT for the three API roles;
  - `mirror_rules_version` a deferrable, initially deferred constraint trigger; 47/47 triggers enabled; both cron jobs active;
  - every constraint validated.
- **Lint and advisors** on a fresh replay: lint is empty. The advisors (`--type all --level info --fail-on warn`) gave 38 INFO
  notices and no warnings or errors: M26's 36 `unused_index` and `message_reads_message_id_fkey`, and one new
  `rls_enabled_no_policy` for `private.economy_switches`. That one is intended: no API role has any privilege on the table, and
  RLS with no policy denies every row to anyone but its owner.
- **`npm run test:db`**: 497/497 in 31 files on the M01–M27 replay (08:22–08:29 UTC), no skips: the baseline's 494, the two Task 6
  minors and the file test. Before it the Edge source's access times were refreshed and the runtime settled (the Edge function is
  served from this worktree). The Edge container's start time was the same before and after the run, and the fingerprint and
  audit were still byte-equal after it.
- **Baseline** at `2137bd6` (M01–M26 plus the source, before Task 7): 494/494 in 31 files, the Edge start time unchanged across it.
  Codex's run at that commit had not finished.
- **Last**: a final clean reset left the local database on M01–M27 (fingerprint byte-equal again).
- **The backfills on existing rows.** The replays run `--no-seed`, so a replay has no banner owner to backfill, and the mirror
  already holds its default v1. M27's two backfill statements are the source's, character for character (the file test), and
  "backfills existing banner ownership and reapplies without activating v2 or changing balances" runs the source's on real rows:
  a banner bought before the trigger is published, another profile is not, a second run changes nothing, and no balance or
  rules version moves.

**Release (Task 10).** The spec's "Release" and the runbook's "The economy switch (1.6)" govern; Avi's go is needed for the filled
warning and its time, and separately for the switch. Every npx command here is `npx --offline --no-install` (spec, "Release": no
package download).
- **Before the push** (each a read, with the linked CLI, as in the runbook's "Schema fingerprint and hosted checks"; check the
  installed CLI version and help first):
  1. Production's migration list (`npx --offline --no-install supabase migration list --linked`) ends at M26,
     `20261030055918_patch_1_4.sql`.
  2. `npx --offline --no-install supabase db push --dry-run --skip-vault` lists exactly one migration,
     `20261104081033_patch_1_6.sql`. Use `--skip-vault` on the push too: this release changes migrations only.
  3. The window: outside Wednesday and Saturday 17:20–20:00 UTC (tournaments), 20–60 minutes after a slot cutoff (cutoffs fall
     every 80 minutes: …, 09:20, 10:40, 12:00 … UTC), with no open boundary (the hosted checks' `boundaries open` = 0). The
     switch itself runs between boundaries.
  4. Right before the push, long transactions, in the SQL editor as the owner (it prints no query text):

     ```sql
     select pid,usename,application_name,state,wait_event_type,now()-xact_start as xact_age
       from pg_stat_activity where xact_start is not null and pid<>pg_backend_pid() order by xact_start;
     ```

     Push only when no transaction is older than a few seconds. M27's ACCESS EXCLUSIVE locks wait behind any transaction that
     holds one of its tables, and every later read or write of those tables queues behind M27.
- **The warning a day ahead.** First the warning message, with the filled text and time Avi approved (spec, release step 1: it
  says plainly that everyone's gold is cut to a quarter and that salvage then sells for 4). The release day is at least 24 hours
  after it.
- **Order** on the release day (spec, release step 2), after the hosted checks:
  1. M27 (`npx --offline --no-install supabase db push --skip-vault`). Read back
     `select version, active from private.rules_versions order by version` (v1 true, v2 false),
     `select rules_version from public.world_revision` (v1), `scripts/economy-switch-check.sql` (`active_version` v1, `v2_row`
     true, `switched` false, `copy_matches` true), and compare the hosted fingerprint and access audit with this replay's (1,273
     lines and 650 rows).
     - If the push fails as a deadlock's victim (SQLSTATE `40P01`, "Deadlock risk" below), M27 rolled back whole. Read the
       migration list again: it must still end at M26. Then push once more. If that fails too, stop and diagnose.
  2. Both functions, `game-worker` and `game-command`, and their probes. Then the **post-functions health check** (spec, release
     step 2.3): after the next completed boundary, its jobs completed with no `unsupported-rules`, and `npm run health -- --remote`
     healthy. It proves the deployed functions before the client and the switch; the later checks do not replace it.
  3. The client, only after step 1's `rules_version` read-back. The 1.6 client needs M27: it selects
     `world_revision.rules_version` and `seasons.rules_version` (`src/lib/api/reads.ts`), with no fallback for a missing column,
     so on a database without M27 its reads fail closed into "unavailable". Then the deployed checks.
  4. The switch, only after Avi's separate explicit go naming the irreversible quarter-gold activation, at least 24 hours after
     the warning, between boundaries: the pre-check again, then `select private.switch_to_economy_v2();` and its read-back,
     `scripts/economy-switch-readback.sql` (runbook).
- **On M27 alone**, the 1.5.1 functions and client keep working, all at v1:
  - the old `game-command` prepares salvage unstamped at 10, which the fence accepts while v1 is active (the migration-first
    path the tests pin);
  - the old worker runs v1 jobs, and every boundary stays v1 until the switch;
  - the old client reads its named revision columns and ignores the profile's new `banner` key.
- **v1-time client changes.** The 1.6 client ships these while v1 is still active, before the switch (accepted in the Task 8 and
  Task 9 reviews):
  - `src/features/schedule/rest-stamina.ts:131` and `:133`: no Rest number, the generic words instead, when the clock is behind
    the server's processed slot, and when the gladiator rests at home (the idle rest);
  - `src/features/market/market-text.ts:119`: a stack's NPC value reads "(N gold each)", with "gold" added;
  - `src/features/tournaments/tournament-text.ts:99`: a seventh Registration rule, the prizes (under v1 the same gold in every
    league, and the renown);
  - `src/features/character/ProfileCard.tsx:105`: the "🚩 Arena banner" line on a banner owner's profile card;
  - `src/features/shops/ShopPanel.tsx:63-64`: the armorer's banner offer and its owned line say "Shown on your profile card";
  - `src/features/character/profile-card.ts:58`: the Damage row shows just the number, "Damage 14" (Avi, 2026-11-04).
- **Rollback.**
  - There is no down migration. Never revert M27 once the 1.6 functions are live: `game-command`'s sale reads
    `world_revision.rules_version`. To roll back before the switch, roll back the client and, if needed, the functions. Both
    work on M27.
  - Never roll the functions back after the switch. The 1.5.1 worker has no v2 executors, so every v2 job would fail
    (`unsupported-rules`); and the 1.5.1 `game-command` prepares salvage unstamped (v1), which the fence answers `unavailable`
    while v2 is active.
  - The switch has no rollback: there is no wallet undo after it commits, and replaying it changes nothing. The emergency brake is
    pausing the scheduler (spec, "Rollback").
- **Locks** (probed 2026-11-04: M27 in one rolled-back transaction on a clean M01–M26 reset, then its own backend's granted
  relation locks from `pg_locks`; all are held to the commit). Evidence: parent `logs/p16-final-fixwave-20261104/`,
  `probe-output.txt` (48 rows) and `probe-summary.txt`. The rollback left the M26 fingerprint and audit unchanged (`cmp`).
  - ACCESS EXCLUSIVE on `world_revision_state`, `seasons` and `public_profiles` (the three columns, M27:54–62), and on the views
    `world_revision` and `public_profile_reads` (M27:982 and :994). The constant defaults need no rewrite. The two CHECKs scan
    their tables (1 row, and one per season). The rest are M27's own new relations: `economy_switches`, its key, and the new
    toast tables of `economy_switches`, `world_revision_state` and `seasons`.
  - SHARE ROW EXCLUSIVE on `private.rules_versions` (the mirror trigger and the audit table's foreign key) and
    `public.owned_cosmetics` (`publish_banner`; a banner purchase waits).
  - ROW EXCLUSIVE on `rules_versions` (the `v2` row) and on `world_revision_state` and `public_profiles` (the backfills). The
    banner backfill updates only the profiles of banner owners.
  - ACCESS SHARE on `arena_standings`, `patches`, `visible_events` and `world_actor_reads` (the two views read them), and on
    `owned_cosmetics`.
  - No other table: wallets, gladiators, reservations, receipts, the ledger, jobs, activities, boundaries and tournaments are
    not locked. The probe confirms the documented levels this record listed before it.
- **Deadlock risk.** M27 takes ACCESS EXCLUSIVE on `public_profiles` (M27:54) and `world_revision_state` (:61) long before it
  replaces the two views (:982, :994). A revision read (`world_revision`) or a profile read (`public_profile_reads`) in that
  window locks the view and then waits for the table, and M27 then waits for the view: a deadlock. Postgres aborts one side. If
  that side is M27, it rolls back whole and can be run again (Order, step 1). Every revision-bumping command, one that advances
  `world_revision_state` such as a boundary's publication, also waits until M27 commits, and an open boundary writes `seasons`
  too (phase 2). This is why the push waits for a window 20–60 minutes after a cutoff, with no open boundary and no long
  transaction.
- **After the switch**, the hosted fingerprint's `seed-rules` lines read `seed-rules|v1|f` and `seed-rules|v2|t`, where this
  replay's read `v1|t` and `v2|f`. M28's hosted comparison must expect those two lines. The fingerprint's other seed lines count
  rows or compare the published slot, which the switch leaves alone.

## Patch 1.4 (M26): patch numbers and the profile card

M26 is `supabase/migrations/20261030055918_patch_1_4.sql`, Patch A's one database change (Avi: one database change per patch). It
comes from two sources, where the design notes are:
- `supabase/sql/19-patches.sql`: the patch list (Patch A spec, "Patch numbers and the changelog"; plan Task 11b);
- `supabase/sql/20-profile-card.sql`: the richer profile card (spec "A richer profile card"; plan Task 11c).

**What it changes.**
- From `19-patches.sql`:
  - **`public.patches`**: `number` (the primary key, `^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})(\.[1-9][0-9]{0,2})?$`); `sort_key`
    (generated and stored, major × 1,000,000 + minor × 1,000 + third, unique); `title` (1–80 characters, not blank);
    `released_at_ms` (≥ 0); and `message_id` (the patch note, null or unique). There is no foreign key: the database tests' reset
    truncates `game_messages` on its own, and a message is hidden, never deleted.
  - **`public.patch_features`**: `patch` (referencing `patches(number)`), `position` (1–20) and `text` (1–240 characters, not
    blank), keyed by `(patch, position)`.
  - Both tables: RLS on; everything revoked from `public`, `anon`, `authenticated` and `service_role`, then SELECT for the three API
    roles; the policy `player_read` for `anon` and `authenticated` `using (true)`. They join the access matrix's `OPEN` list.
  - **`private.record_patch(number, title, features, message_id)`**: the operator's only (no client role and not `service_role`;
    [runbook, "Recording a patch"](runbook.md#recording-a-patch)). It refuses with 23514 an empty list of features or one longer
    than 20, a message that is not a visible patch note, and a number whose `sort_key` is not above every other patch's. The
    `sort_key` check runs after the insert, so a repeated number is the key's 23505 first. The release time is
    `clock_timestamp()`.
  - **`public.world_revision`**: 15-release.sql's view with one more last column, `latest_patch` (the number with the highest
    `sort_key`, null with no row).
  - **The seed**: 1.0 to 1.3.1, CHANGELOG.md's released sections word for word, at the spec's release times. Each note is found by
    its kind and exact title. Production links notes 1–4; a local database has no notes and stores null.
- From `20-profile-card.sql`:
  - **`public.public_profiles`** gains `build jsonb` and `joined_at_ms bigint` (nullable, no default, no CHECK: no table rewrite).
  - **`private.project_character`**: 17-appearance.sql's (M24's) body with only the card's variable and its `public_profiles`
    upsert changed. The upsert writes the CURRENT build's stance, points and each worn item's public fields, never a queued build or
    an item's id, owner, origin, binding or reservation. It also writes the creation time.
  - **`public.public_profile_reads`**: the profile object adds `build`, `joinedAtMs` and `arenaRecord` (summed over every season
    and league from `public.arena_standings`). Its grants are restated.
  - **The backfill**: `select public.refresh_projections();` (every profile carries its build at once).
- No new grant beyond the two tables' SELECT, no Edge change and no new command.

**Generation.** CLI 2.120.0, `db pull patch_1_4 --local --schema public,private --yes` (engine `migra`). Its input was a clean
M01–M25 reset (fingerprint 1,210 lines, M25's count) with `19-patches.sql` and then `20-profile-card.sql` applied once each through
the psql fallback, after the container label check.

**Completion.** The as-generated draft failed both file tests:
- `tests/db/patches.test.ts`: "ships M26 completed from 19-patches.sql…";
- `tests/db/profile-card.test.ts`: "ships the profile card in M26…".

It was completed from the sources, and M01–M25 are unchanged. The completions:
1. A provenance header.
2. The generated `sort_key` column and the three `between` CHECKs (`patches_title_check`, `patch_features_position_check`,
   `patch_features_text_check`) take the sources' text (the M25 lesson).
3. Each new table's revoke, after its RLS and before the generated grants. A new table here gets `service_role=Dxtm` by default.
4. The two view statements are the sources'. The generated ones named no options, so `world_revision` and `public_profile_reads`
   would have lost `security_invoker`. `public_profile_reads`' revoke and grant are restated after it.
5. `record_patch`'s revoke (operator-only), and `project_character`'s revoke and grant (restated; CREATE OR REPLACE keeps them).
6. The seed (migra emits no data).
7. The backfill.
8. `notify pgrst` last.

Everything else is as generated:
- the two tables with RLS enabled, their keys, the other CHECKs and the foreign key;
- the table grants (equal to the source's) and the two policies;
- the two `add column` statements;
- the two function statements, byte-identical to the source-applied `pg_get_functiondef` (the fingerprint's hashes agree).

No CHECK calls a function. M26 re-emits no unchanged function.

**Tests** (RED first; reports `.superpowers/sdd/2026-10-29-patch-a/task-11b-report.md` and `task-11c-report.md`):
- Task 11b's `tests/db/patches.test.ts`:
  - the seed equals CHANGELOG.md;
  - recording as the operator, stamped now, shows on the anonymous revision read;
  - the refusals;
  - operator-only: invoker, `search_path=""`, ACL `{postgres=X/postgres}`, 42501 as each API role;
  - everyone reads and nobody writes;
  - the source's order;
  - the M26 file test.
- Task 11c's `tests/db/profile-card.test.ts`:
  - the current build's public fields, equal for a visitor and a player;
  - a queued build private until it takes effect;
  - the record summed;
  - the source's order;
  - the M26 file test.
- The rest: `tests/db/access-matrix.test.ts` (`OPEN` and the pinned `service_role` set), `projections` (the view's columns),
  `visitor-access` (the profile's build), `messages` (M25 is the 25th migration) and `restore-hosted` (26 migrations).
- The deployed checks' anonymous probes are 22, with three new in M26: the inserts into `patches` and `patch_features`, and
  `private.record_patch` through the unexposed `private` schema.

**Replay evidence** (2026-10-30):
- **Source applied once** to the clean M01–M25 reset: fingerprint 1,240 lines. That is M25's 1,210 lines with 30 added and 3
  changed ones:
  - added: the patch list's 28 lines, and the two `public_profiles` columns;
  - changed: `project_character`'s body hash, and the `world_revision` and `public_profile_reads` lines (their view hashes;
    `public_profile_reads` also shows its restated ACL order).
- **Two clean resets** (`db reset --local --no-seed --yes`) replayed M01–M26. Each replay's fingerprint was byte-equal to the
  source-applied one (`cmp`), and 26 migrations were recorded.
- **Inspection of the replay**:
  - `record_patch` `{postgres=X/postgres}` and `project_character` `{postgres=X/postgres,service_role=X/postgres}`, both invoker,
    `search_path=""`, volatile, with no carriage return in either body.
  - `patches` and `patch_features` `{postgres=arwdDxtm/postgres,anon=r/postgres,authenticated=r/postgres,service_role=r/postgres}`,
    RLS on, `player_read` (anon, authenticated) `true`.
  - `world_revision` and `public_profile_reads` keep `{security_invoker=true}` and SELECT for anon, authenticated and
    service_role.
  - Every new constraint is validated. The seed has 6 patches and 29 features; `latest_patch` is `1.3.1`; every `message_id` is
    null.
- **The note links, in a rolled-back probe**: with the four patch notes posted by their titles before the seed ran, the seed linked
  1.1→1, 1.2→2, 1.3→3 and 1.3.1→4; 1.0 and 1.2.1 stayed null.
- **Access audit** (`scripts/access-audit.sql`): 648 rows and 0 finding rows; the same rows (sorted) as on the source-applied
  database.
- **Lint and advisors**: lint is empty. On a fresh replay, the advisors (`--type all --level info --fail-on warn`) gave 37 INFO notices
  and no warnings or errors: 36 `unused_index` (no statistics yet) and M25's `message_reads_message_id_fkey`. That is the same as M25's
  record.

  A first run gave 36 notices (35 `unused_index`). That run came after my inspection reads of `world_revision`. Those reads scan
  `visible_events` and so used `activity_stages_reveal_idx`, which then dropped off the list. No index was added or removed.
- **`npm run test:db`**: 403/403 in 30 files on the M01–M26 replay (06:05–06:12 UTC). Before it, the Edge source's access times were
  refreshed and the runtime settled (the Edge function is served from this worktree). The Edge container's start time was the same
  before and after the run.
- **The backfill on existing rows.** The replays run `--no-seed`, so on a replay the backfill has no profile to fill. Two tests in
  `tests/db/profile-card.test.ts` cover it:
  - a rolled-back test nulls both new columns on a character and runs `refresh_projections()`: both are filled, and a second call
    writes no row;
  - the file test checks that the backfill comes after `project_character`'s restatement.

**Release** (spec "Release"):
- **Before the push** (each a read, run with the linked CLI as in the runbook's "Schema fingerprint and hosted checks"):
  1. Production's migration list (`supabase migration list --linked`) ends at M25, `20261028165017_messages.sql`.
  2. `npx --no-install supabase db push --dry-run --skip-vault` lists exactly one migration, `20261030055918_patch_1_4.sql`.
     Use `--skip-vault` on the actual push too: this release changes migrations only. Avi approved that project override on
     2026-10-31 after CLI 2.120.0 help documented its default Vault-update phase; no hosted run had tested the flag at approval.
  3. The window: outside Wednesday and Saturday 17:20–20:00 UTC (tournaments), and with no open boundary (the runbook's hosted
     checks: `scheduler` / `boundaries open` = 0).
  4. Production's visible patch-note titles:
     `select id, kind, title, hidden from public.game_messages where kind='patch-notes' order by id`.
     The seed links notes by exact title, so ids 1–4 must carry these titles exactly:
     - "Evening Arena, waiting monsters, clearer menus";
     - "New: choose your gladiator's look";
     - "Messages, gold, fixed builds and bigger beds";
     - "Attribute points: easier on a phone".

     Note 4 (posted 2026-10-29 for 1.3.1) is not in release-evidence.md. Its title is the coordinator's record, so this read confirms
     it.
- **Order.** M26 first (`db push --skip-vault`): the 1.4 client's revision read names `latest_patch`, so a 1.4 client could not read the camp on a database
  without M26. Then the client. Once the client is live, each after Avi's go: the patch note, then `record_patch('1.4', …)`.
  Recording 1.4 only after its client is live means a reload always brings 1.4.
- **An older client.** A 1.3.1 client on M26 reads its named revision columns, and its profile read ignores the new keys.
- **Rollback.**
  - There is no down migration. Never revert M26 while a 1.4 client is live: that client's revision read names `latest_patch`, and
    without M26 it could not read the camp.
  - To roll back, roll back the client only. A 1.3.1 client works on M26.
- **Read-back after `db push`** (read-only). The seed links notes by exact title, and a mismatch silently stores null:
  - `select number, message_id from public.patches order by sort_key` must give 1.1→1, 1.2→2, 1.3→3 and 1.3.1→4, with 1.0 and 1.2.1
    null. A null in place of a link is fixed with a plain owner `update`, after Avi's go.
  - `select count(*) from public.public_profiles where build is null or joined_at_ms is null` must be 0: the backfill filled every
    profile.
- **Locks.**
  - Adding the two columns takes an ACCESS EXCLUSIVE lock on `public_profiles`, held until the commit, through the backfill. There is
    no rewrite, but profile writes and reads wait for the whole transaction.
  - Replacing `world_revision` and `public_profile_reads` takes ACCESS EXCLUSIVE locks on the two views, also until the commit, so
    revision and profile reads wait for that moment.
  - The backfill re-projects every character inside the transaction (9 gladiators on production at the time of writing). No
    existing table is rewritten.
- **Deadlock risk.** M26 locks `public_profiles` before `public_profile_reads`. A profile read locks the view and then the table, and
  `project_character` (a boundary's projection) locks `world_actors` and then `public_profiles`. Postgres aborts one side of a
  deadlock. If that side is M26, it rolls back whole and can be run again. This is why the release waits for a window with no open
  boundary.
- **After `db push`.** Compare the hosted fingerprint and access audit with this replay's (1,240 and 648 lines), as in the runbook's
  "Schema fingerprint and hosted checks" and "Release access audit".

## Game messages, notifications, the look change and fixed builds (M25)

M25 is `supabase/migrations/20261028165017_messages.sql`, the SQL part of the next patch
([game messages design](../superpowers/specs/2026-10-27-game-messages-design.md), with its "Added 2026-10-28" sections; plan
`docs/superpowers/plans/2026-10-28-game-messages.md`, Tasks 1–4). The design notes are in its source, `supabase/sql/18-messages.sql`.
- **Generation.** CLI 2.120.0, `db pull messages --local --schema public,private --yes` (engine `migra`). The input was the
  tested source, applied once (the whole file, through the psql fallback after the container label check) to a clean
  M01–M24 reset.
- **Completion.** The draft was completed from that source; M01–M24 are unchanged.
- **Folded in before generation** (Task 1's review, controller ruling; commit `08d1936`), so M25 carries them: the attribute
  floor refuses a value that is not a number (`jsonb_typeof(...) is distinct from 'number' or ... < a.value`; in jsonb order a
  boolean, an array or an object sorts above every number, and `true`, `false`, `[9]`, `{}` and `{"n":9}` were accepted), and
  the fee rule is `fee is distinct from 0` (a null or absent fee is `invalid`, stored, where `fee<>0` let it reach the
  reservation insert and fail with 23502). Both are reachable only by `service_role` calling `queue_build` directly.
  `tests/db/build-locks.test.ts` pins both (RED first: the five values accepted, the two fees failing with 23502).

**What M25 changes.**
- **`private.planning_command`**, 16-launch-feedback.sql's (M23's) body with, in `queue-build`: a class change is `invalid`
  (`classId` must equal the CURRENT build's); every attribute of the current build must be in the command as a number no lower
  than its current value (the floor is the current build, not the pending one, so a pending build may be revised down to the
  current values and cancelled); the fee rule `fee is distinct from 0` (it was `fee not in (0,100,200)`). Builds already
  pending at deploy keep their fee and class and apply as queued (`private.apply_pending_build` is unchanged).
- **`public.change_appearance(actor_id, operation_id, input)`**: the free, unlimited look change of the caller's own
  gladiator, shaped like `set_tournament_opt_in` (account lock, receipt replay, exact keys, `private.valid_appearance`, own
  gladiator `for update`, the update only when the look differs, the receipt). Backend only.
- **`private.valid_message_body(jsonb)`** (immutable `sql`), then **`public.game_messages`** (identity `id`, `kind`
  patch-notes|admin, `title` 1–80, `preview` 1–140, `body` checked by the function, `action` null|change-look,
  `published_at_ms`, `hidden`; RLS on; SELECT for anon, authenticated and service_role; policy `player_read using (not
  hidden)` for anon and authenticated; the identity sequence the owner's alone; the deferred `projection_changed` constraint
  trigger, so a post or a hide raises the world revision).
- **`public.message_reads`** (owner-only read marks, cascading with the account and the message; SELECT for authenticated
  through `owner_read`, SELECT and INSERT for service_role) and **`public.read_message(actor_id, message_id)`** (no receipt;
  backend only).
- **`private.post_message`** and **`private.hide_message`**: operator-only (no client role and not service_role may execute
  them, nor `valid_message_body`); see [runbook, "Posting a game message"](runbook.md#posting-a-game-message).
- **`public.notification_marks`** (one "seen up to" time per account, owner-only; SELECT for authenticated, SELECT, INSERT and
  UPDATE for service_role) and **`public.see_notifications(actor_id, up_to_ms)`** (no receipt; backend only).
- **`public.owner_state`**, 17-appearance.sql's view plus `inbox`: `unread`, `readIds`, `sinceMs`, `newNotifications`,
  `notificationsSeenMs` (source sections 3 and 4; the last view statement stands). `security_invoker=true` is kept.

**The draft needed six completions** (checked against the source):
1. **Order.** The draft added `game_messages_body_check` before creating `private.valid_message_body`. Observed: the
   as-generated draft, run in a rolled-back transaction on an M01–M24 replay, stopped with `function
   private.valid_message_body(jsonb) does not exist`. The function statement moved, unchanged, before the tables.
2. **The title and preview CHECK expressions**, the source's text. Observed on the first replay (completions 1 and 3–6
   only): the fingerprint matched the source-applied one except `game_messages_title_check` and `game_messages_preview_check`.
   The generated text re-parses as one flat AND, the source's `between` keeps its own AND inside the outer one: the same test,
   a different stored expression. With the source's expressions the second replay matched byte for byte.
3. The view statement: the source's last one (section 4's), after `notification_marks`. The draft's named no options and
   would have dropped `security_invoker`.
4. The three tables' and the identity sequence's revokes, before the generated grants. Checked in a rolled-back probe: a new
   table here gets `service_role=Dxtm` (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) by default, and a new sequence
   `service_role=w` (UPDATE).
5. The seven function ACLs (the source's). A new function here gets only the owner's EXECUTE by default (same probe), so
   without them the backend could not call `change_appearance`, `read_message` or `see_notifications`; `planning_command` is
   restated as CREATE OR REPLACE keeps its grants.
6. A provenance header and `notify pgrst`.

The rest is as generated: the three tables with RLS enabled, their keys, the other CHECKs and the foreign keys, the table
grants (equal to the source's), the three policies and the constraint trigger. The seven function statements are
byte-identical to the source-applied `pg_get_functiondef` (11,616, 2,001, 923, 774, 540, 337 and 782 bytes for
`planning_command`, `change_appearance`, `valid_message_body`, `read_message`, `post_message`, `hide_message`,
`see_notifications`, compared programmatically). M25 re-emits no unchanged function: a diff of its `planning_command`
statement against M23's shows only M23's one fee line replaced by the class, floor and fee lines; the other six are new.
`tests/rule-retention.test.ts` needs no allowance (no top-level update, delete or rewrite).

**Source iteration.** As for M17–M24: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/18-messages.sql`).
The whole file is reapplicable (`create table if not exists`, `drop ... if exists` before each policy and the trigger, CREATE
OR REPLACE; Tasks 1–3b applied it twice). Apply it only from an LF working copy (Task 23.8 observation under M22).

**Tests** (each RED first in its task; reports in `.superpowers/sdd/2026-10-28-game-messages/`):
- `tests/db/build-locks.test.ts` (Task 1 and the fold-in: class and points fixed, every allowed change free, the current
  build the floor, non-number points and a null or absent fee refused), `tests/db/change-appearance.test.ts` (Task 2),
  `tests/db/messages.test.ts` (Task 3) and `tests/db/notifications.test.ts` (Task 3b); the earlier build, market, shops,
  arena, idle, activities and retention cases changed by Task 1.
- `tests/db/messages.test.ts` "ships M25 completed from 18-messages.sql…" (this task): exactly one `_messages.sql`, the last
  migration; `valid_message_body` before `game_messages_body_check`; every function body equal to the source's, each created
  once, with the fold-in lines; all nine function ACL statements of the source; each table's revoke after its RLS and before
  its first grant, and the sequence revoke; one view statement, the source's last, after `notification_marks`; the policies,
  the deferred trigger, and the reload last. Checked by mutation: the as-generated draft, M25 without the table revokes,
  without `security_invoker`, without `read_message`'s grant, and with the old fee rule each failed it; the file was then
  restored byte for byte (sha-256).
- `tests/db/appearance.test.ts`: M24 is `20261026160844_appearance.sql`, the only `_appearance.sql`, the 24th migration
  (it was "the last"). `tests/db/restore-hosted.test.ts`: 25 migrations. `tests/db/access-matrix.test.ts` pins the new
  grants (Tasks 2–3b).

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M24: fingerprint 1,164 lines (`scripts/schema-fingerprint.sql`), the
  count M24 recorded, and identical after a second reset to M24 (`--version 20261026160844`).
- The source applied once to that reset (1,210 lines) differs from it only in 46 added lines (the six new functions, the three
  tables and the sequence, their 13 columns, 3 policies, the trigger, 15 constraints, 3 indexes, the trigger's enabled line) and
  two changed ones (`planning_command`'s body hash, `owner_state`'s view hash, its ACL and options unchanged).
- A clean reset replayed M01–M25, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,210 lines), and again after the full test run.
- Inspection of the replay:
  - `planning_command`, `change_appearance`, `read_message`, `see_notifications` `{postgres=X/postgres,service_role=X/postgres}`;
    `valid_message_body`, `post_message`, `hide_message` `{postgres=X/postgres}`; all invoker, `search_path=""`
    (`valid_message_body` immutable, the others volatile); no function in `public` or `private` executable by anon or
    authenticated, none security definer;
  - `game_messages` `{postgres=arwdDxtm/postgres,anon=r/postgres,authenticated=r/postgres,service_role=r/postgres}`,
    `message_reads` `{…,authenticated=r/postgres,service_role=ar/postgres}`, `notification_marks`
    `{…,authenticated=r/postgres,service_role=arw/postgres}`, `game_messages_id_seq` `{postgres=rwU/postgres}`; RLS on all
    three; `player_read` (anon, authenticated) `(NOT hidden)`, both `owner_read` (authenticated)
    `(owner_id = ( SELECT auth.uid() AS uid))`;
  - `projection_changed` on `game_messages`: a constraint trigger, deferrable, initially deferred, enabled; 45/45
    `public`/`private` triggers enabled; both cron jobs active;
  - every constraint validated, `game_messages_body_check` depending on `private.valid_message_body(jsonb)`; the foreign keys
    cascade; `owner_state` keeps `{security_invoker=true}` and its grants; no carriage return in any new body or the view;
  - 25 migrations recorded.
- Access audit (`scripts/access-audit.sql`): 638 rows, 0 finding rows, the same rows (sorted) as Task 3b's audit of the
  source-applied database, and unchanged after the full run. `tests/db/access-matrix.test.ts` 12/12 on the replay.
- Lint is empty. Advisors on the fresh replay: 37 INFO notices, no warnings or errors: the 36 `unused_index` notices (no
  statistics yet) and one new `unindexed_foreign_keys`, `message_reads_message_id_fkey` (its column is the second of the
  primary key; only a message delete would scan for it, and a message is hidden, never deleted).
- `npm run test:db`: 390/390 in 28 files on the M01–M25 replay (17:03–17:09 UTC), after one access-time refresh and a settled
  runtime, the Edge container's start time unchanged across the run.

**Release (plan Task 8).**
- Order: M25 first, then the `game-command` Edge function, then the client; the messages last, only once the client that
  shows them is live ([runbook, "Posting a game message"](runbook.md#posting-a-game-message)).
- With M25 alone, the previous Edge function's commands keep working: a build change it prepares free (stance, equipment,
  added points) is accepted, and a class change or a decrease (which it prepared with fee 100 or 200) is `invalid`. Its parser
  refuses the three new commands. The previous client ignores the owner read's new `inbox` key. The new Edge function calls
  `change_appearance`, `read_message` and `see_notifications`, which only an M25 database has, hence the order.
- Section 1 changes the `v1` build rules in place ([runbook, "Retained-rule deployments"](runbook.md#retained-rule-deployments)):
  they are checked when a build is queued, never at a boundary, and pending builds apply as queued. Plan Task 8 counts, before
  `db push`, the pending builds that change class or lower an attribute (expected 0).
- Locks (checked in a rolled-back probe of the same statements): adding the foreign keys to `auth.users` takes a SHARE ROW
  EXCLUSIVE lock on it, and replacing `owner_state` an ACCESS EXCLUSIVE lock on the view, both held to the commit, so writes to
  `auth.users` (sign-ins, sign-ups) and owner reads wait for that moment. No existing table is rewritten and no row is
  backfilled.
- After `db push`, the hosted fingerprint and access audit are compared with this replay's (1,210 and 638 lines), as in the
  runbook's "Schema fingerprint and hosted checks" and "Release access audit".

## Gladiator appearance at creation (M24)

M24 is `supabase/migrations/20261026160844_appearance.sql`, the SQL part of the
[gladiator appearance design](../superpowers/specs/2026-10-26-gladiator-appearance-design.md) (Avi approved the mockup,
2026-10-26; plan Task 3). The design notes are in its source, `supabase/sql/17-appearance.sql`.
- **Generation.** CLI 2.120.0, `db pull appearance --local --schema public,private --yes` (engine `migra`). The input was the
  tested source, applied once (the whole file, through the psql fallback after the container label check) to a clean
  M01–M23 reset.
- **Completion.** The draft was completed from that source; M01–M23 are unchanged.

**What M24 changes.**
- **`private.valid_appearance(jsonb)`**, SQL's restatement of `validAppearance`
  (`supabase/functions/_shared/domain/appearance.ts`): exactly `{body, hair, skin, hairColor, cloth}`, body `male|female`,
  hair `short|long|ponytail|bald`, whole indices skin 0–4, hairColor 0–5, cloth 0–11. Immutable `language sql`, invoker,
  `search_path=""`. It answers false, never null, for anything else (SQL null included), because a CHECK passes on null; a
  CASE keeps every cast behind its type test. Besides its owner, only `service_role` may EXECUTE it (below).
- **`public.gladiators.appearance jsonb`**, nullable with no default, `CHECK (appearance is null or
  private.valid_appearance(appearance))` (`gladiators_appearance_check`, validated). Null is the legacy look. No backfill:
  every existing gladiator stays null, so nobody's look changes.
- **`public.create_gladiator`**, 04-inventory-shops.sql's body plus an optional sixth command key, `appearance`. Present, it
  must be a valid look, checked with the command shape, so a bad look is `invalid` with no gladiator and no receipt, like
  every other shape error; absent (an open tab from before the release), the gladiator is stored with null. The receipt
  keeps the whole command, look included, and its replay still compares the whole command (a changed or dropped look under
  the same operation is `conflict`).
- **`private.project_character`**, 15-release.sql's projector plus the actor's `appearance` (null for the legacy look), so
  `world_actors`, `world_actor_reads` and `public_profile_reads` carry it. `PublicActor.appearance: Appearance | null`.
- **`public.owner_state`**, 15-release.sql's view plus `appearance`. `OwnerState.appearance: Appearance | null`.
- **The projection refresh** (`select public.refresh_projections();`), so every existing actor carries `appearance: null`.

**Who may write a gladiator.** PostgreSQL checks EXECUTE on a CHECK's function when a write prepares the constraint, on every
insert or update of the table, even when the row's look is null and the update changes another column. Observed for an
update in a rolled-back probe (a scratch table with the same CHECK and a role holding UPDATE but not EXECUTE): `permission
denied for function valid_appearance`, then the same update succeeded once EXECUTE was granted. Only `service_role` (the RPCs) and
`postgres` (the owner; both cron jobs run as postgres) hold INSERT or UPDATE on `public.gladiators`, and no function in
`public` or `private` is security definer, so `service_role` is the one grant needed. A future role that writes gladiators
needs EXECUTE on `private.valid_appearance` too.

**The draft needed five completions** (checked against the source):
1. **Order.** The draft added the CHECK before creating the function it calls. Observed: the as-generated draft, run in a
   rolled-back transaction on an M23-shaped schema (the source's function, constraint and column dropped, M23's view
   restored), stopped at the constraint with `function private.valid_appearance(jsonb) does not exist`
   (`check_function_bodies = off` does not cover a CHECK). The function statement moved, unchanged, before the column.
2. The view statement: the source's, as in M22. The draft's `create or replace view` named no options and would have dropped
   `security_invoker`.
3. The three function ACLs (the source's): `valid_appearance` is new and would otherwise keep PUBLIC's default EXECUTE;
   `create_gladiator` and `project_character` are restated as CREATE OR REPLACE keeps their grants.
4. The projection refresh, after the column and the projector.
5. A provenance header and `notify pgrst`.

The rest is as generated. The three function statements are byte-identical to the source-applied `pg_get_functiondef`
(1,188, 8,031 and 6,100 bytes, compared programmatically). M24 re-emits no unchanged function: the source bodies of
`create_gladiator` (04) and `project_character` (15) were first checked equal to the M23 replay's, and a diff of the two
definitions against M23's shows only the appearance lines. `tests/db/appearance.test.ts` ("ships M24 with the projection
refresh…") checks that the refresh follows the column and the projector, the function precedes the constraint, M24 is the
last migration and nothing backfills `appearance`. `tests/rule-retention.test.ts` needs no allowance: the refresh is a
`select`, and the column and constraint are additive.

**Source iteration.** As for M17–M23: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/17-appearance.sql`).
The whole file is reapplicable (`add column if not exists` skips the column and its CHECK with a notice; applied twice,
tested). Apply it only from an LF working copy (Task 23.8 observation under M22).

**Tests** (RED first, on a clean M01–M23 replay with the new tests: 12 cases failed, on the missing function, column or key,
the M24 artifact case on the missing file, and the access matrix on the missing grant):
- `tests/db/appearance.test.ts` (new):
  - "restates validAppearance in SQL": the same answer as `validAppearance` for all 2,880 valid looks and 26 refused ones
    (Task 1's: out of range, fractional, string and boolean indices, unknown body or hair, a missing, extra or renamed key,
    non-objects, JSON null), false for SQL null; immutable `sql`, invoker, `search_path=""`, EXECUTE for postgres and
    service_role only.
  - "adds a nullable appearance column with no default", with the validated CHECK.
  - "stores a chosen look and shows it in the owner read, the public actor and the visitor profile": two concurrent sends of
    the same command make one gladiator and one receipt (whose request holds the look); a replay returns the stored
    result; the same operation with another look or none is `conflict`.
  - "stores no appearance for a creation without one": null in the column and every read.
  - "refuses every invalid look past the parser as invalid, leaving no gladiator and no receipt", a sixth key other than
    `appearance` and a seventh key too; the same operation then still creates with a valid look, and once its receipt
    exists an invalid look under it is `conflict`, as today.
  - "creates with a look through the real local Edge runtime, which refuses an invalid one" (400 `invalid`).
  - "refuses an invalid direct write with the CHECK and re-projects a valid one": every refused look by UPDATE, one by
    INSERT (23514, `gladiators_appearance_check`); a valid direct write is republished by the gladiators trigger.
  - "gives an existing gladiator's actor appearance: null when the projections are refreshed, as M24 does".
  - "ships M24 with the projection refresh…" (above).
- `tests/db/identity.test.ts`: the owner state of a creation without a look has `appearance: null`; an invalid look and a
  look with `ownerId` join the invalid SQL inputs.
- `tests/db/projections.test.ts`: the actor and the profile actor have `appearance: null`.
- `tests/db/access-matrix.test.ts` (`private.valid_appearance` for `service_role` only), `tests/db/restore-hosted.test.ts`
  (24 migrations).

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M23: fingerprint 1,161 lines (`scripts/schema-fingerprint.sql`), the
  line count M23 recorded, and identical on a second reset.
- The source applied once to that reset (1,164 lines) differs from it only in the `create_gladiator` and
  `project_character` body hashes, the new `valid_appearance` line, the `owner_state` view hash, and the new column and
  constraint lines; ACLs, security, volatility and `search_path` unchanged.
- A clean reset replayed M01–M24, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,164 lines), and again on a second reset.
- M24 alone (psql `--single-transaction`) over an M23 replay holding one gladiator projected by M23 (no `appearance` key):
  afterwards its actor has `appearance: null`, its column is null and the revision moved from 2 to 3.
- Inspection of the replay:
  - `valid_appearance`, `create_gladiator`, `project_character` and `refresh_projections`
    `{postgres=X/postgres,service_role=X/postgres}`, invoker, `search_path=""` (`valid_appearance` immutable, the others
    volatile);
  - no function executable by anon or authenticated; 44/44 `public`/`private` triggers enabled; both cron jobs active;
  - `owner_state` keeps `security_invoker=true` and its grants; the column is `jsonb`, nullable, no default; the constraint
    is validated;
  - 24 migrations recorded.
- Lint is empty. Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics yet), none on `gladiators`, no
  warnings or errors.
- `npm run test:db`: 343/343 in 24 files on the M01–M24 replay (16:12–16:19 UTC), the Edge container's start time unchanged
  across the run; the fingerprint after the run matched the replay's byte for byte.

**Release (plan Task 7).**
- Deploy M24 before the Edge function (the usual order). With M24 alone, the previous Edge function's creations (five keys)
  are stored with null, and its parser refuses an `appearance` key. The new parser accepts one, which only an M24 database
  stores (an earlier `create_gladiator` answers a six-key creation `invalid`).
- M24 takes an ACCESS EXCLUSIVE lock on `public.gladiators` at `add column` and holds it to the commit, and the refresh
  reprojects every gladiator inside that transaction; at production's size that is a moment of waiting for concurrent
  commands and boundaries.
- An actor projected before M24 has no `appearance` key; once M24 commits every actor has it. A client that can meet an
  older read (a cached world, a pre-M24 database) should treat a missing look as null, the legacy look (Task 4's concern).

## Launch feedback: evening Arena, the day save and the 1-gold market fee (M23)

M23 is `supabase/migrations/20261025201936_launch_feedback.sql`, the SQL part of the
[launch feedback design](../superpowers/specs/2026-10-25-launch-feedback-design.md) (Avi's notes and approval, 2026-10-25;
plan Task 2). The design notes are in its source, `supabase/sql/16-launch-feedback.sql`.
- **Generation.** CLI 2.120.0, `db pull launch_feedback --local --schema public,private --yes` (engine `migra`). The input was
  the tested source, applied once (the whole file, through the psql fallback after the container label check) to a clean
  M01–M22 reset.
- **Completion.** The draft was completed from that source; M01–M22 are unchanged.

**What M23 changes.**
- **`private.planning_command`**, 02-build-schedule.sql's body plus:
  - **Arena only in the evening** (`RULES_V1.schedule.arenaPhases`, restated). `edit-schedule` with Arena in the morning or
    the afternoon is `invalid`, stored like its other refusals. It is checked at command time, like the expedition level; the
    boundary does not re-check the phase, so schedules written directly (tests, fixtures) still run.
  - **`edit-day-schedule`** `{kind, operationId, expectedVersion, day: {morning, afternoon, evening}}`: the whole day in one
    save, every changed part or none. It keeps the planning order: account lock, receipt replay, command shape (`invalid`,
    not stored), character lock, database time after the locks, processing gate (not stored), schedule version
    (`conflict`, stored), then each part's choice exactly as `edit-schedule` checks one (`invalid`, stored).
    - It bumps the schedule version once, `jsonb_set`s and writes one revision only for each part whose choice changes, each
      at its own `schedule_effective_slot`.
    - A day with no change is `invalid` (values are compared, not key order).
    - The value is `DayScheduleValue` (`contracts/commands.ts`): `{version, receivedAtMs, parts: {morning|afternoon|evening:
      {effectiveSlotIndex, effectiveAtMs} | null}}`, `null` for an unchanged part.
- **`public.edit_day_schedule(actor_id uuid, operation_id uuid, input jsonb)`**: the wrapper, security invoker with an empty
  search path; only `service_role` may EXECUTE it, as `edit_schedule`. The backend routes the day command to it
  (`supabase/functions/_shared/backend/database.ts`).
- **`private.market_command`**, 12-market.sql's body plus:
  - the fee is 5 % floored but at least 1 gold, `greatest(1, price*5/100)`, so no sale moves money for free;
  - a listing's price is whole from 2 to 1,000,000,000 (a price shape error: `invalid`, no receipt), so a seller always
    receives at least 1.
  The tables' price CHECKs stay `between 1 and 1000000000`: a price never changes, and no open listing below 2 existed. One
  listed earlier would still sell, its seller receiving 0. Total currency changes only by the fee.
- **The deploy-time backfill** (a `do` block between the marker comments `-- launch-feedback backfill: start` and `… end`):
  for every character with a morning or afternoon Arena, under its account lock and then its gladiator and schedule rows,
  with the database time sampled after them:
  - when the revision its next boundary (processed slot + 1) picks for that part is Arena, a Rest revision at processed
    slot + 1, all in one new version;
  - for each later Arena revision of that part that no later version at its own effective slot overrides, a Rest revision at
    that same slot, each in a further version (a part may hold both; the revision key allows one row per part and version).
  The boundary picks the latest effective slot, then the latest version, so it sees Rest. The latest plan shows Rest for
  those parts at the last new version. Activities already snapshotted keep their choice. None existed on production or the
  bench on 2026-10-25, so it is expected to change nothing there. Applying it again changes nothing.
- `scripts/hosted-checks.sql` judges a sale by the fee its purchase receipt stored (M14's floored 5 % before M23, at least 1
  since), so earlier sales stay right. That fee must also be one the fee rule allows, `price*5/100` or
  `greatest(1, price*5/100)`, so a wrong rule cannot read right; a missing fee reads `missing` and is not right (final review
  fix; `tests/db/hosted-checks.test.ts`, RED on "fee right true" for a planted fee of 3 at price 101).

**The draft needed three completions** (checked against the source):
1. The three function ACLs. `edit_day_schedule` is new; `planning_command` and `market_command` are restated as the source
   does (CREATE OR REPLACE keeps their grants).
2. The backfill: the source's marked span, byte for byte, after the function statements. A schema diff cannot carry it.
3. A provenance header and `notify pgrst`.

The rest is as generated. The three function statements are byte-identical to the source-applied `pg_get_functiondef`
(259, 11,899 and 10,971 bytes, compared programmatically). M23 re-emits no unchanged function. The generated wrapper comes
before `planning_command`, which is safe: the draft sets `check_function_bodies = off`, and `planning_command` exists since
M02. `tests/db/launch-feedback-backfill.test.ts` ("ships the identical backfill span in M23") checks that M23's marked span
is the source's, once, after `planning_command` (ruling R3). `tests/rule-retention.test.ts` needs no allowance: the backfill
is a `do` block, not a top-level `update`.

**Source iteration.** As for M17–M22: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/16-launch-feedback.sql`).
The whole file is reapplicable (CREATE OR REPLACE, and the backfill finds nothing more the second time; tested). Apply it
only from an LF working copy (Task 23.8 observation under M22).

**Tests** (RED first, on the M22 database with the new tests; every case failed on the missing function, routing, rule or
source file):
- `tests/db/build-schedule.test.ts`:
  - "edit-day-schedule saves three parts in one version": one version bump, one revision per changed part at its own next
    occurrence, and a later save of the evening alone with the other parts `null`; also through the real Edge runtime.
  - "edit-day-schedule refuses a stale version and writes nothing": two saves racing on version 1 (one wins, one
    `conflict`) and a stale save afterwards leave the schedule, its version and its revisions as they were.
  - "edit-day-schedule replays its receipt": a lost reply sent twice at once returns the stored result, with one receipt and
    one version bump; a changed day under the same operation is `conflict`; the receipt replays while the character is
    behind, and a new save answers `processing` without a receipt.
  - "edit-day-schedule refuses afternoon Arena" and "edit-schedule refuses morning Arena", called past the Edge parser:
    `invalid`, nothing written; evening Arena is saved.
  - "a day with no change is invalid", in either key order.
  - Every part and the command shape are checked like `edit-schedule`'s (expedition level, malformed or missing parts, extra
    keys; shape errors before the character lock leave no receipt).
  - The contending edit (Task 1) and the clock-after-wait case now use evening Arena; the RPC list and the client denial
    cases include `edit_day_schedule`.
- `tests/db/market.test.ts`: "a price-2 sale pays fee 1 and credits 1", "a price-19 sale pays fee 1" (with 20, 39, 40 and 101
  paying 1, 1, 2 and 5), "a listing at price 1 is refused" (no receipt, listing or reservation), replacing the fee-0 cases;
  price 1 joins the shape errors, and the five-listing case lists from 2.
- `tests/db/launch-feedback-backfill.test.ts`: a current morning Arena, a future afternoon Arena, a part holding both, and
  controls (a superseded past Arena, a future Arena overridden at its own slot, evening Arena now and later, no Arena). The
  test runs the source's marked span as postgres, checks the boundary's pick for each affected slot is Rest and the controls
  keep theirs, the versions and plans, and that a second run changes nothing. A day save afterwards takes the next version.
- `tests/db/hosted-checks.test.ts`: a price-19 sale today (fee 1) and a planted earlier price-19 sale (fee 0) both read "fee
  right true" (RED on the previous script: "fee 0" for the new sale).
- `tests/db/access-matrix.test.ts` (`edit_day_schedule` for `service_role` only), `tests/db/restore-hosted.test.ts` (23
  migrations), `tests/backend/commands.test.ts` (the day command's RPC).

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M22: fingerprint 1,160 lines (`scripts/schema-fingerprint.sql`).
- The source applied once (1,161 lines) differs from it only in the new `edit_day_schedule` line and the two replaced body
  hashes, with their ACLs, security, volatility and `search_path` unchanged.
- A clean reset replayed M01–M23, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,161 lines), and again after the full test run.
- Inspection of the replay:
  - `edit_day_schedule`, `planning_command` and `market_command` `{postgres=X/postgres,service_role=X/postgres}`; invoker,
    volatile, `search_path=""`; `edit_schedule` unchanged;
  - no function executable by anon or authenticated; 44/44 `public`/`private` triggers enabled; both cron jobs active;
  - `owner_state` keeps `security_invoker=true`; both price CHECKs still `>= 1 and <= 1000000000`;
  - 23 migrations recorded.
- Lint is empty. Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics yet), no warnings or errors.
- `npm run test:db`: 331/331 in 23 files on the M01–M23 replay (20:22–20:29 UTC), the Edge container's start time unchanged across the run.

**Release (launch feedback, plan Task 8).** The rules change in place in v1; the conditions are in
[runbook, "Retained-rule deployments"](runbook.md#retained-rule-deployments).
- Deploy M23 before the Edge function (the usual order). With M23 alone, the previous Edge function's commands keep working
  and SQL refuses Arena outside the evening and prices below 2; the previous Edge function answers the day command as
  `invalid` (its parser does not know it). The new Edge function routes the day command to `edit_day_schedule`, which must
  exist first.
- The previous Edge function still accepts morning or afternoon Arena, so a save that reaches the old `planning_command`
  body while the `db push` transaction is open could slip past the backfill. Run the runbook's check,
  `scripts/launch-feedback-check.sql`, before `db push` and again after the functions deploy. Its Arena counts are what a
  boundary can still pick by the backfill's own rules, and the latest plan's morning and afternoon Arena, so they read 0
  once the backfill has run; a non-zero count after the deploy is remedied by rerunning the marked span (runbook). Its
  all-time count of Arena revisions is information only. `tests/db/launch-feedback-backfill.test.ts` runs the check
  read-only, and over seeded Arena before and after the span (final review fix; RED on the previous all-time definition,
  which counted 5 instead of 3, including a superseded and an overridden Arena).

## Task 23.8: idle characters rest at home (M22)

M22 is `supabase/migrations/20261020075858_idle_rest.sql`, section C of the
[database budget design](../superpowers/specs/2026-10-19-database-budget-design.md) (Avi's decision A + C + D, 2026-10-19;
spec §4.3 changed the same day). The design notes are the fifth part of `supabase/sql/15-release.sql`.
- **Generation.** CLI 2.120.0, `db pull idle_rest --local --schema public,private --yes` (engine `migra`). The input was the
  tested fifth part, applied once (the whole file, through the psql fallback after the container label check) to a clean
  M01–M21 reset.
- **Completion.** The draft was completed from that source; M01–M21 are unchanged.

**What M22 changes.**
- **`private.owner_signals(owner_id, last_signal_ms)`**: the owner's last activity signal, backend only (`service_role`
  SELECT, INSERT, UPDATE; RLS with `backend_only`).
  - `public.consume_command_rate` writes it for the verified actor of every command the Edge function receives
    (`presence` included), before the rate decision. It uses `private.planning_now_ms()` sampled after the account's rate
    lock, and writes at most once an hour (only when the stored signal is at least 3,600,000 ms older).
- **`public.character_rests(gladiator_id, since_slot, through_slot, signalled_at_ms)`**: one row per character that has
  rested. Its owner may read it (`owner_read`, as `builds`); only the backend writes it (`service_role` SELECT, INSERT,
  UPDATE).
  - A character rests in its processed slot P while `since_slot <= P <= through_slot`.
  - `signalled_at_ms` is its owner's first signal since the rest began.
- **`private.idle_rules()`**: `RULES_V1.idle` restated (`{"afterMs": 1209600000}`, 14 days), IMMUTABLE, backend EXECUTE.
- **Phase 3 (`private.boundary_apply_changes`)**, at the freeze: a character rests at boundary T when
  `T × 4,800,000 − greatest(last signal, created_at_ms) >= afterMs`.
  - It measures from the scheduled start, so a late boundary classifies each slot as it would have on time.
  - A candidate is read again under its owner's rate lock (`hashtextextended(owner, 1)`).
  - A resting character joins no cohort.
- **Phase 8 (`private.boundary_start`)**: a resting character's `processed_slot_index` advances with the cohort's, its
  account lock taken in the members' gladiator-ordered pass.
- **`private.project_character`**: the public actor gains `resting`. A resting actor shows location `camp`, status `idle`
  and no activity, times or stage.
- **`public.owner_state`**: `currentActivity` is null while resting, and `restingUntilSlot` (`through_slot + 1`) appears
  once the owner has signalled.
- **`private.health_report`**: adds `cohort.restingCharacters`.
- **Deploy day.** Every owner of a character gets the deploy time as its signal (`on conflict do nothing`), and every actor
  is republished with its `resting` flag (`public.refresh_projections()`).

**The draft needed five completions** (checked against the source):
1. The `owner_state` statement. The generated `create or replace view` named no options and would have dropped
   `security_invoker`, so the source's statement replaced it, as in M18.
2. The two tables' `revoke all … from public, anon, authenticated, service_role` before their grants. Without it, a new
   table keeps the owner's default privileges for `service_role`.
3. The six function ACLs: `idle_rules` is new, the rest are restated as the source does; `health_report` stays the owner's.
4. The deploy-time signal backfill and the projection refresh, after the table and the projector exist.
   `tests/rule-retention.test.ts` needs no allowance: the backfill is an `insert … on conflict do nothing`, not a
   top-level `update`.
5. A provenance header and `notify pgrst`.

The rest is as generated. The six function statements are byte-identical to the source-applied `pg_get_functiondef`
(2,173, 178, 3,571, 2,621, 11,357 and 6,022 bytes, compared programmatically). M22 re-emits no unchanged function.
`tests/db/idle.test.ts` ("ships the deploy-time backfill in M22 after its table exists") checks that the backfill in M22 is
the source's statement, once, after `private.owner_signals` is created.

**Source iteration.** As for M17–M21: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/15-release.sql`).
The whole file is reapplicable (`create table if not exists`, `drop policy if exists`, `on conflict do nothing`).
- **Observed (Task 23.8):** a `git checkout` of `15-release.sql` rewrote its working copy with CRLF line endings
  (`core.autocrlf=true`). Applying that copy stored CRLF in every function body of the file, so six unchanged functions
  of M17–M21 fingerprinted differently. Converting the working copy back to LF (invisible to git) and reapplying on a
  clean reset removed the difference. Apply this source only from an LF working copy.

**Tests** (RED first, on the M21 source with the new tests; every case failed on the missing `private.owner_signals`):
- `tests/db/idle.test.ts`:
  - 14 days minus 1 ms plays, exactly 14 days rests, and creation counts like a signal.
  - Classification by scheduled start: the same cohort on time, 20 days late and decades late. A signal after the start but
    before the late boundary counts.
  - A resting character advances with the cohort and has no member, job, activity, snapshot, settled slot or rating row.
    The next boundary runs without a straggler wait, the cleanup checkpoint moves, and its commands answer like the active
    character's.
  - Pairing and brackets: resting entrants are left out and keep their opt-in. A bracket below the minimum takes the
    insufficient-entrants path.
  - Waking: a presence, or a refused command, returns the character at the next boundary, with no back-fill.
  - Queued changes: a schedule change and a build change made while resting apply at the first boundary back. The resting
    slot grants and debits nothing.
  - Deploy day: without the backfill an owner with no signal rests; with it the owner plays, and a recorded signal is
    kept. M22 ships the backfill.
  - Owner and public views: `restingUntilSlot` is null until a signal, then `processedSlotIndex + 1`, and `+ 2` when the
    signal arrives after the next boundary froze its cohort. The public `resting` flag is shown to a visitor. Another
    account sees no rest row, and a visitor cannot read the table.
  - Presence answers `{ok: true}` in process and through the served Edge function, with no receipt, both attempts charged.
  - The signal is written at most once an hour (boundary exact at 3,600,000 ms), a rate-limited attempt counts, and time
    is sampled after a wait on the rate lock.
  - Concurrency: a signal committed while the boundary waits on the owner's rate lock counts for that boundary.
- `tests/db/seasons.test.ts`: a character resting through season 1 has no season 1 rating, archive or standings row.
- `tests/db/health.test.ts`: `restingCharacters` over a rest's slots.
- `tests/db/access-matrix.test.ts`: three service_role snapshot lines, and an owner-read seed row in `character_rests`.
- `tests/backend/commands.test.ts`: presence parsing and its answer after the rate check.
- `tests/db/recovery.test.ts`: the two phase-4 season cases at slot 3000, about 2,000 slots after the world's last
  activity, give the world's owners a signal at that slot, so they play instead of resting.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M21 matched Task 23.7's recorded M21 replay fingerprint byte for byte
  (1,138 lines).
- The source-applied fingerprint (1,160 lines; the fingerprint adds a `seed-owner-signals` line) differs from it only in:
  - the five replaced function body hashes, with ACLs, security, volatility and `search_path` unchanged;
  - the new function;
  - the two tables, their columns, constraints, indexes and policies;
  - the `owner_state` view hash, with its ACL and `security_invoker=true` unchanged.
- A clean reset replayed M01–M22, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte, and again after the full test run.
- Inspection of the replay:
  - the five backend functions `{postgres=X/postgres,service_role=X/postgres}` and `health_report` `{postgres=X/postgres}`;
    all invoker, `search_path=""`;
  - `character_rests` `{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=arw/postgres}` with row security;
  - `owner_signals` `{postgres=arwdDxtm/postgres,service_role=arw/postgres}` with row security;
  - `owner_state` keeps `security_invoker=true`; 44/44 `public`/`private` triggers enabled; both cron jobs active;
  - no function executable by anon or authenticated; anon reads neither table;
  - 22 migrations recorded.
- Lint is empty. Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics yet), none on M22's tables, and
  no warnings or errors.
- `npm run test:db`: 299/299 on the M01–M22 replay, the Edge container's start time unchanged across the run.

**Release (Task 24).** Deploy M22 with the Edge function and the client that sends `presence` (Task 23.9).
- The backfill gives every existing owner the deploy time, so the first resting boundary is 14 days after the deploy at the
  earliest.
- Deploy M22 before the Edge function. With M22 alone, every command of the previous Edge function already records the
  signal; only the new Edge function answers `presence` (the previous one refuses it as `invalid`, which the client must
  tolerate during the deploy).

## Task 23.7: settled jobs' payloads and the 500 MB budget (M21)

M21 is `supabase/migrations/20261019180659_job_payloads.sql`, sections A.1 and D of the
[database budget design](../superpowers/specs/2026-10-19-database-budget-design.md) (Avi's decision A + C + D, 2026-10-19;
C is Task 23.8).
- **Generation.** CLI 2.120.0, `db pull job_payloads --local --schema public,private --yes` (engine `migra`). The input was
  the tested fourth part of `supabase/sql/15-release.sql`, applied once to a clean M01–M20 reset.
- **Completion.** The draft was completed from that source; M01–M20 are unchanged.

**Source iteration.** As for M17–M20: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/15-release.sql`). The
whole file is reapplicable: the new column is added with `add column if not exists`.

**Why.** Task 23.3 measured background job rows at about 62 MiB of the database at 90 days, almost all of it their `input` and
`result`, kept for the seven-day detail window although nothing reads them once their slot has settled.

**What M21 changes.**
- **`private.retention_state.jobs_compacted_through_slot`** (bigint, not null, default -1, at least -1): the last slot whose
  completed jobs cleanup has compacted. It is backend-only like the rest of the table (`service_role` SELECT through the table
  grant). The default seeds the singleton, so there is no backfill.
- **`private.cleanup_history(now_ms)`.** M16's body plus one step after the seven-day pass, reported as
  `detail.compacted.jobs`:
  - its range starts above that watermark and ends at the checkpoint P − 19: the seven-day pass's own settled-slot rule without
    its seven-day age;
  - it takes at most three slots that have jobs per call, and stops below the first slot that still has an unfinished activity
    or job (the `blockedSlot` rule);
  - it moves the watermark first, then sets every completed job's `input` to `{"compacted": true}` and `result` to
    `{"ok": true, "compacted": true}`;
  - each row and every other column stays, and the seven-day pass deletes the rows as before. A pairing job that a
    tournament view keeps for 90 days stays compacted until the 90-day pass removes it.
  The seven-day pass's watermark, `more` and `blockedSlot` keep their meaning. The trim locks only completed job rows of slots
  at or below P − 19, under the call's 500 ms lock timeout.
- **`private.guard_job()`.** M09's status machine (07-arena.sql), plus exactly one update of a completed job, as
  `guard_receipt` allows exactly one compaction of a settlement receipt:
  - the two stubs, once, with every other column unchanged;
  - only at or below the watermark, which cleanup moves across settled slots just before it compacts them.
  Any other update of a completed job raises `immutable job`, including the same shape on a job above the watermark, on an
  unfinished job, or a second time. The trigger is unchanged, so `scripts/restore-invariants.sql` still finds `guard_job`.
  - **The next schema change to `private.jobs`** (Task 23.7 review M1; kept deferred by the Task 23 final review): the
    compaction branch compares the other columns of `private.jobs` by name, the 19 of M21 (`(new.id, …, new.completed_at_ms)
    is not distinct from (old.id, …, old.completed_at_ms)`). A column added later would not be in that list, so a compaction
    could change it unchecked. The migration that changes `private.jobs` must therefore also switch that comparison, in a
    new migration (M21 stays as committed), to `to_jsonb(new)-'input'-'result' = to_jsonb(old)-'input'-'result'`, which
    covers every column but the two payloads.
- **`private.health_report(now_ms)`.**
  - `resources.budgetBytes` is 524,288,000 (500 MB of 2^20 bytes). `private.health_alerts` is unchanged, so it warns from
    419,430,400 bytes (400 MB, 80 %) and alerts from 100 %, both on the physical `pg_database_size`.
  - The new `cohort: {activeCharacters}` counts the activities of the current slot (one per character and slot), through
    `activities_slot_status_idx`. It is the watch for the boundary-latency risk (`docs/operations/release-evidence.md`,
    risk 5). Task 23.8 adds the resting characters.

**Who reads a job's payloads.** This is the trim's safety argument; no job kind is excluded, and the tests below pin each case.
- `input`: the claim (`claim_jobs`' snapshot) and the job's own completion checks, before the job completes.
- `result`, other than a settlement's: later phases of the same boundary, before that slot starts, and never again:
  - preparation results: the stamina maximum, the league recompute and the pairing input;
  - a pairing's result: `accept_pairing`, `valid_bracket`, and `publish_tournaments`' insufficient-entrants branch.
- A settlement's `result`: a same-token retry, through `settle_activity_core`'s `j.result||{newGrants: 0, replayed: true}`.
  After compaction it answers `{"ok": true, "compacted": true, "newGrants": 0, "replayed": true}`. The worker reads only `ok`
  and `replayed` (`supabase/functions/_shared/backend/jobs.ts`).
- The pairing history reads only a pairing job's kind and slot (07-arena.sql exception 7).
- Everything players read has its own copy: `activity_stages`, `arena_results`, `tournament_results`, `tournament_views`,
  `tournament_bout_results` and `recent_results`.

**The draft needed two completions** (checked against the source):
1. The three function ACLs: `guard_job` keeps the backend's EXECUTE, as every guard does; `cleanup_history` and
   `health_report` stay the owner's. CREATE OR REPLACE keeps the existing grants; the migration restates them as the source
   does.
2. A provenance header and `notify pgrst`.

The rest is as generated:
- The column, and its check constraint as `add constraint … not valid`, then `validate`.
- The three function statements. They are byte-identical to the source-applied `pg_get_functiondef` (20,304, 2,136 and
  11,115 bytes, compared programmatically).
M21 re-emits no unchanged function.

**Tests** (RED first, on the M20 source):
- `tests/db/retention.test.ts`:
  - "empties the input and result of completed jobs in settled slots and keeps the rows": all 95 jobs of the history, every
    kind, with every other column, every referencing row and every kept row unchanged. A second call compacts nothing, and the
    seven-day pass later deletes exactly what it did before.
  - "leaves the jobs of an unsettled or blocked slot untouched": the checkpoint 18 slots past the last slot; an unfinished
    job; the slot compacted once that job completes.
  - "reads Arena results, tournament views and recent results identically after compaction": every open projection as
    `anon`, every owner state as its owner, and the private results and stages.
  - The tournament case's `compacted` now includes `jobs: 1` (the view's pairing job), and the second-call case counts it.
  - RED: `jobs` missing from `detail.compacted`.
- `tests/db/activities.test.ts`:
  - "answers a same-token settlement retry on a compacted job with ok and no new grants": twice, with no settled slot,
    ledger, receipt or point added, and another token still refused.
  - "still refuses every other update of a completed job, a compaction-shaped update outside cleanup included": the exact
    shape above the watermark; 16 near-shapes within it; a second compaction; an unfinished job.
  - RED: no compaction, and no watermark column.
- `tests/db/health.test.ts`:
  - "warns at 400 MB and alerts at 500 MB of physical database size": the report's own budget, checked at 419,430,399,
    419,430,400, 524,287,999 and 524,288,000 bytes.
  - "counts the characters with an activity in the current slot".
  - RED: budget 262,144,000, and no `cohort`.
- `tests/performance/capacity-model.test.ts` and `tests/scripts/resource-report.test.ts`: the jobs class (20 full slots, then
  compacted), the 500 MB budget, and the one-year line reported as a risk.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M20 matched Task 23.3 fix round 1's recorded M20 replay fingerprint byte
  for byte (1,135 lines).
- The source-applied fingerprint differs from it only in:
  - the three function body hashes, with ACLs, security, volatility and `search_path` unchanged;
  - the new column and its check constraint;
  - the extension line for the new watermark's seed (`seed-retention-jobs|1|-1`).
- A clean reset replayed M01–M21, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,138 lines).
- Inspection of the replay:
  - `guard_job` `{postgres=X/postgres,service_role=X/postgres}`; `cleanup_history` and `health_report` `{postgres=X/postgres}`;
    all three invoker, volatile, `search_path=""`;
  - the `guard_job` trigger unchanged and enabled; 44/44 `public`/`private` triggers enabled; both cron jobs active;
  - no function executable by anon or authenticated;
  - `retention_state` `{postgres=arwdDxtm/postgres,service_role=r/postgres}` with row security, its seed row at -1, -1 and -1;
  - 21 migrations recorded.
- Lint is empty on the source and on the replay. Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics
  yet), no warnings or errors.
- `npm run test:db` with `CAPACITY_GATE=1`:
  - 284/284 on the source, the Edge container's start time unchanged;
  - 284/284 on the M01–M21 replay, in `npm run verify` (18:13–18:29 UTC, exit 0), the start time unchanged across the database
    run.
  The replay's fingerprint was identical again after those runs.

**Release (Task 24).** Deploy M21 with the release. It changes no client contract and no Edge code. On a database that already
holds history, the first hourly cleanups walk the trim watermark from slot 0, three slots that have jobs per call.

## Task 23.3 fix round 1: a shared reveal leased once (M20)

M20 is `supabase/migrations/20261019132814_shared_reveal.sql`, the correction of M19's settlement claim found by the Task 23.3
review (Important 2).
- **Generation.** CLI 2.120.0, `db pull shared_reveal --local --schema public,private --yes` (engine `migra`). The input was
  the tested `supabase/sql/15-release.sql` (its third part's `claim_jobs`), applied once to a clean M01–M19 reset.
- **Completion.** The draft was completed from that source; M01–M19 are unchanged.
- **Decision.** The controller's ruling on the review (2026-10-19): fix it in a new migration, because committed migrations are
  immutable; leave the dispatch accounting unchanged.

**The problem.** Every tournament entrant's settlement waits on the final's bout and on its reveal (10-tournament-results.sql,
exception 5). When several settlements were released by the same due reveal R, M19's claim appended R once per settlement, so
`picked` became `[R, S1, R, S2, …]`:
- R counted against the cap once per settlement: a cap of 3 took R and S1 only.
- The lease statement's `update … from chosen` matched R once per copy and used one of those join rows, chosen by the plan.
  Under a hash join R came back after S1, `[S1, R, S2]`. The worker would then settle S1 first; `settle_activity` refuses it
  (`processing`), and S1 sits leased for 120 s with one of its three attempts spent.
- Safety held throughout: `settle_activity` re-checks the dependencies.

**What M20 changes.** Only the settlement branch of `public.claim_jobs`. A group adds only the prerequisites not already in
`picked` (`… and p.id<>all(picked)`). A reveal taken for an earlier settlement is already locked by this transaction, was
checked then, and precedes the later settlement in the list. So:
- each job is in the list once, and is leased once per claim with one attempt row;
- every reveal comes before the first settlement that waits on it, whatever the join plan;
- the cap counts only the ids a group adds, so a shared reveal counts once.

Unchanged: every other kind's claim; the SKIP LOCKED locking and the re-check after the lock; never splitting a group across
the cap; `dispatch_workers()`; `released_by_due_reveals`; the ACLs.

**The draft needed two completions** (checked against the source):
1. The function ACL: `revoke all … from public, anon, authenticated` and `grant execute … to service_role`. CREATE OR REPLACE
   keeps the existing grants; the migration restates them as the source does.
2. A provenance header and `notify pgrst`.

The function statement is as generated. Its body is byte-identical to the source's (4,278 bytes, compared programmatically),
and differs from M19's only in that condition and two comment lines. M20 re-emits no unchanged function.

**Catch-up (dispatch accounting unchanged, ruling).**
- Normally a tournament's final reveal falls due within the slot (round R of R reveals at R/(R+1) of it) and completes long
  before the settlements fall due at the cutoff.
- If it is still unfinished when its N settlements fall due, `dispatch_workers()` counts 1 + N simple jobs and dispatches for
  them.
- Only the claim that leases the reveal can take the settlements that wait on it, up to its cap (the reveal and 19
  settlements). While the reveal is leased to it, no other claim sees the rest as released, so the other invocations of that
  tick find none and claim other kinds or exit.
- The remaining settlements wait for the next tick, when the completed reveal makes them dependency-ready.

**Tests.** `tests/db/activities.test.ts`, "leases a reveal that several settlements share once, before them, and counts it once
against the cap (M20)". It runs on pinned database time in a rolled-back transaction, in the tournament-final shape: a completed
bout, its reveal due at the cutoff, and two settlements waiting on both.
- Dispatch counts 3 jobs (`releasedSettlements: 2`) and dispatches one invocation.
- Cap 3: `[R, S1, S2]`, one lease and one attempt row per job.
- Cap 20 with a hash join forced (`enable_nestloop=off`, `enable_mergejoin=off`, `plan_cache_mode=force_custom_plan`):
  `[R, S1, S2]`.
- Cap 2: `[R, S1]`. S2 stays pending with no attempt, and a second claimer then takes neither S2 nor R while R is leased to the
  first.
- **RED on M19's source:** cap 3 took `[R, S1]` (S2 pending, no attempt); the forced hash join returned `[S1, R, S2]`. The cap-2
  and second-claimer checks passed on M19 too.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M19 matched Task 23.3's recorded M19 replay fingerprint byte for byte (1,135
  lines).
- The source-applied fingerprint differs from it only in the `claim_jobs` body hash. Its ACL, security, volatility and
  `search_path` are unchanged.
- A clean reset replayed M01–M20, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,135 lines), and again after the full test run.
- Inspection of the replay:
  - `claim_jobs` `{postgres=X/postgres,service_role=X/postgres}`, invoker, volatile, `search_path=""`, its body carrying the
    fix;
  - `dispatch_workers` and `released_by_due_reveals` unchanged;
  - 44/44 `public`/`private` triggers enabled; both cron jobs active; no function executable by anon or authenticated;
  - 20 migrations recorded.
- Lint is empty on the source and on the replay. Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics
  yet), no warnings or errors.
- `npm run test:db`: 275/275 on the source and 275/275 on the M01–M20 replay, the Edge container's start time unchanged
  across both runs.

**Release (Task 24).** Deploy M20 with M19 (it replaces the same function). It changes no client contract and no Edge code.

## Task 23.3: settlements released by due reveals (M19)

M19 is `supabase/migrations/20261019124532_dispatch_released.sql`, the latency fix found by Task 23.3's capacity run.
- **Generation.** CLI 2.120.0, `db pull dispatch_released --local --schema public,private --yes` (engine `migra`). The input
  was the tested third part of `supabase/sql/15-release.sql`, applied once to a clean M01–M18 reset.
- **Completion.** The draft was completed from that source; M01–M18 are unchanged.
- **Decision.** The controller's ruling on the Task 23.3 report (2026-10-19).

**Source iteration.** As for M17 and M18: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/15-release.sql`). The
whole file is reapplicable.

**The problem.** Every boundary after a slot of expeditions published at about 121.6 s, over spec §10.4's 120 s. Task 23.2's
Arena-only cadence tests (about 61 s) could not see it.
- An expedition's settlement depends on every reveal job of its plan, and its last stage, "Arrive at camp", falls due exactly
  at the next cutoff.
- `dispatch_workers()` counted only dependency-ready jobs, so at an all-expedition cutoff it dispatched three invocations for
  the 50 reveals.
- `runWorker` claims settlements before reveals, so the settlements those reveals released waited for the minute-1 tick, phase
  1 with them, and preparation for minute 2.

**What M19 changes.**
- **`private.released_by_due_reveals(job, now_ms)`** (new, STABLE, invoker, `search_path=""`). A settlement is released when it
  has an unfinished prerequisite, and every unfinished prerequisite is a reveal that is due, claimable (pending, or leased with
  an expired lease and attempts left) and dependency-ready itself. EXECUTE is held by the owner and `service_role`, because
  `claim_jobs` runs as `service_role`. The access matrix's pinned `service_role` snapshot gains this one line.
- **`private.dispatch_workers()`.** It counts a released settlement as claimable simple work beside its reveals, and reports
  `releasedSettlements`.
  - Unchanged: the five invocations per scheduled minute and the per-scheduled-minute accounting (Task 23.2, Decision 5); the
    batch limits; owner-only.
  - At an all-expedition cutoff it now dispatches five (100 simple jobs) where it dispatched three.
- **`public.claim_jobs`.**
  - Every kind but settlement is claimed as before.
  - A settlement claim walks the due settlements in due order and takes a released one only together with every reveal it
    waits on. Each row is locked with SKIP LOCKED and re-checked after the lock, so a reveal another claim holds leaves its
    settlement for later. A group is taken only while it fits the batch cap.
  - Leases come back reveals first. (When several settlements share one reveal, M19 listed it once per settlement; M20
    corrects that, see above.)
  - The worker (`supabase/functions/_shared/backend/jobs.ts`, unchanged) runs each lease by its own kind, so the reveal
    completes before the settlement settles in the same invocation. `settle_activity` still refuses a settlement whose
    dependencies are unfinished.
  - The lease statement is shared by every kind. It is the 07-arena.sql statement, fed from the ordered list.
- **Result.** The cutoff tick settles the whole slot, and the boundary publishes in the next tick (61.5 s measured), as an
  Arena-only boundary does.

**Known trade-off.** A released settlement is leased in the same claim as its reveal.
- If the reveal fails, the worker's settle of the settlement is refused (`processing`, `settle_activity` checks the dependency).
- The settlement has then spent one of its three attempts, and its lease holds it for 120 s before it can be claimed again.
- Three such failures leave it to `operator` through the exhausted-lease sweep.
- Before M19 a settlement was claimed only once its reveals had completed, so a failed reveal cost it nothing. The coupling is
  accepted for the latency it removes (Task 23.3 review, Minor 8).

**The draft needed three completions** (checked one by one against the source):
1. The order: the draft created `claim_jobs` first. The helper now comes before the two functions that call it, as in the source.
2. The function ACLs: the source's revoke from public, anon and authenticated (and `service_role` for dispatch), and the
   `service_role` grant for the claim and the helper.
3. A provenance header and `notify pgrst`.

The three function statements are as generated, line for line. M19 re-emits no unchanged function.

**Tests.**
- `tests/db/activities.test.ts` "claims a settlement with the due reveals it waits on, never splits them, and dispatches for it
  in the same tick (M19)", on pinned database time in a rolled-back transaction:
  - dispatch counts 101 (50 reveals, a ready settlement, 50 released) and stays at five;
  - a claim with a cap of 4 takes the ready settlement and one pair, never half a pair;
  - a later claim takes ten pairs, reveal first;
  - a settlement whose reveal is not due, or is held by another worker, never comes;
  - RED before M19: 3 dispatched for 51.
- `tests/db/capacity.test.ts` "publishes within 120 s after a slot of expeditions, by the tick after the cutoff as an
  Arena-only boundary does", with the real scheduled tick and Edge worker (50 characters each):
  - Training, Woodland and Rest slots, then an Arena-only world;
  - RED before M19: slot 302 published at 121,554 ms; the cutoff tick dispatched 3 for 50 jobs and settled none of slot 301's
    50 expeditions;
  - after M19: 61,535 ms; the cutoff tick dispatched 5 for 100 jobs and settled all 50; Arena-only 61.6 s, as before.
- The capacity measurement's boundary check (every window of both scenarios under 120 s) is now always on; its budget checks
  stay behind `CAPACITY_GATE=1`.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M18 matched Task 23.2's recorded M18 replay fingerprint byte for byte (1,134
  lines).
- The source-applied fingerprint differs from it only in the `claim_jobs` and `dispatch_workers` bodies and the new helper's
  line.
- A clean reset replayed M01–M19, with no source applied afterwards. Its fingerprint matched the source-applied one byte for
  byte (1,135 lines).
- Inspection of the replay:
  - `claim_jobs` and `released_by_due_reveals`: `{postgres=X/postgres,service_role=X/postgres}`; `dispatch_workers`:
    `{postgres=X/postgres}`;
  - all three invoker with `search_path=""`, the helper STABLE;
  - 44/44 `public`/`private` triggers enabled; both cron jobs active; no function executable by anon or authenticated.
- Lint is empty on the source and on the replay.
- Advisors on the fresh replay: 36 INFO `unused_index` notices (no statistics yet), no warnings or errors.
- `migration list --local` shows M01–M19.

**Release (Task 24).** Deploy M19 with or after M18. It changes no client contract and no Edge code. Task 24 still measures the
hosted `dispatch_log` spacing and worker CPU (C4).

## Task 23.2: timing correctness (M18)

M18 is `supabase/migrations/20261019102324_timing.sql`. It was generated with CLI 2.120.0 by
`db pull timing --local --schema public,private --yes` (engine `migra`) from the tested second part of
`supabase/sql/15-release.sql`, applied once to a clean M01–M17 reset, and completed from that source. M01–M17 are unchanged.
The plan is `docs/superpowers/plans/2026-10-19-task-23-release-readiness.md`, Task 23.2, Decisions 3–6.

**Source iteration.** As for M17: the psql fallback after the container label check (Git Bash:
`docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < supabase/sql/15-release.sql`). The
whole file is reapplicable: its Task 23.1 statements are idempotent revokes.

**What M18 changes.**
- **Dispatch budget per scheduled minute (Decision 5, C3).** `private.dispatch_workers()` counts the invocations dispatched in
  the scheduled minute the tick runs in, `[minute start, minute start + 60 s)` of database time sampled after the dispatch lock,
  instead of those of the last rolling 60 s. pg_cron starts each tick a few hundred ms late and dispatch is sampled after
  coordination, so the tick after a slower cutoff tick (for example +300 ms, then +60 250 ms) found the rolling window still
  holding the cutoff tick's invocations; at 50 characters publication then waited for a third tick (121 s). The ceiling stays
  five per scheduled minute (about 216 000 in a 30-day month, 5 × 1 440 × 30). Two consecutive minutes can now send up to ten
  invocations within 60 s across their edge. The function stays owner-only (`{postgres=X}`).
- **Published slot in the public revision state (Decision 6, C5).** `public.world_revision_state.published_slot_index` (bigint,
  null before the first coordination) is a copy of `private.coordinator.published_slot`. It is written by
  `private.mirror_published_slot()` through the deferred constraint trigger `mirror_published_slot` (after update of
  `published_slot`, when it changed), so it changes exactly when the coordinator's transaction commits, never on a rollback,
  and it takes the global revision row last, as every projection write does. A publication already holds that row from phase 8;
  the other changes of `published_slot` (first coordination, skipped empty boundaries, an operator) take it only at commit.
  `public.world_revision` appends the column (`create or replace`, so its grants and `security_invoker` stay), and visitors and
  players read it as `RevisionState.publishedSlotIndex` (optional and additive; `src/lib/api/reads.ts`). A slot with
  `publishedSlotIndex < slotIndex` is still being prepared; Task 23.4 replaces the client's five-minute grace with it. The
  trigger function is owner-only: a trigger fires without an EXECUTE grant, including when the worker coordinates as
  `service_role` (tested). The access matrix's `service_role` snapshot is unchanged; no new public object, so `OPEN` is
  unchanged too.
- **Not in M18:** the worker's bounded retry of a busy coordination (Decision 4, `supabase/functions/_shared/backend/jobs.ts`)
  and the test timeouts (Decision 3). See "Worker and tests" below.

**The draft needed four completions** (checked one by one against the source):
1. Its `create or replace view "public"."world_revision"` named no options. CREATE OR REPLACE VIEW replaces a view's options with
   the ones it names, so it would have dropped `security_invoker`. It is replaced by the source's statement, verbatim.
2. It omitted both function ACLs; the source's two `revoke all … from public, anon, authenticated, service_role` are added.
3. It omitted the backfill of `published_slot_index` from the coordinator; the source's statement follows the trigger.
4. A provenance header and `notify pgrst`.

The column, both functions and the constraint trigger are as generated, and the trigger follows its function. It re-emits no
unchanged function: the two function bodies are byte-identical to the source's (compared programmatically).

**Worker and tests (not migration content).**
- **Bounded retry of a busy coordination (Decision 4, C2).** In `runWorker`, a coordination after the invocation's own work
  that answers `busy` is retried at most three times, at least 250 ms apart; a coordination still busy then is left to the next
  tick and counted in the report's `deferred`. Two refinements, each from an observed failure of the literal rule: the opening
  coordination (before any work) is asked once, and each wait adds up to 250 ms of random jitter (`COORDINATION_RETRY`). The
  invocations of one tick start and often finish together, and retries in step admit one of them per round, so the fifth of
  five exhausted its retries (twice) although each coordination held the coordinator for milliseconds.
- **Stable-slot waits (Decision 3, C16).** `tests/stable-slot-waits.test.ts` scans `tests/db/*.test.ts` statically for every
  `stableRealSlot(margin)` call and every inline `if (remaining < margin) … setTimeout(resolve, remaining + 1_000)` wait,
  through helpers, and fails with file and line unless the test's (or hook's) timeout covers the longest sleep plus the default
  test (or hook) timeout for its own work. It found the two named causes (`arena.test.ts` 121 s in 60 s, `tournaments.test.ts`
  61 s in the 20 s default) and two hooks (`market.test.ts` 181 s in 200 s, `shops.test.ts` 121 s in 150 s); their timeouts are
  now written as the sum.
- The production-cadence tests (`arena.test.ts`, `tournaments.test.ts`) tick at realistic offsets, +300 ms every minute
  ("cleared") and alternately +300/+250 ms ("held", 59 950 ms after the cutoff tick), and require publication within 120 s in
  both. The access matrix's write probe now updates an updatable column where the relation has one, because
  `world_revision`'s new plain column made the view auto-updatable and the probe's first (computed) column answered 0A000
  before any privilege check.

**Replay evidence.**
- The clean `db reset --local --no-seed --yes` to M01–M17 matched Task 23.1's recorded M17 replay fingerprint byte for byte
  (1127 lines).
- The source-applied fingerprint differs from it only in the `dispatch_workers` body, the new function (owner-only), the
  `world_revision` definition (same ACL and `security_invoker=true`), the two new columns, the trigger, its constraint row and
  its enabled state, plus the extension line below.
- A clean `db reset --local --no-seed --yes` replayed M01–M18, with no source applied afterwards. Its fingerprint (the M17
  coverage plus one line, the coordinator's published slot equals its public copy; 1134 lines) matched the source-applied
  fingerprint byte for byte, and again after the full test runs.
- Inspection of the replay: both functions `{postgres=X/postgres}`, invoker, `search_path=""`; `world_revision`
  `{security_invoker=true}` with anon, authenticated and service_role SELECT only; the trigger enabled, deferrable and initially
  deferred; all 44 `public`/`private` triggers enabled; both cron jobs active; no function executable by anon or authenticated.
- The backfill cannot act on an empty replay (no published slot), so it was checked on the replay inside a `DO` block that
  always raises: with the trigger disabled and the coordinator at slot 12345, the verbatim statement set the copy from null to
  12345, and a second run changed no row. Afterwards both were null and the trigger enabled.
- `npm run test:db` passed **269/269** in 16 files on the replay, with the Edge container's start time unchanged across the run.
- Lint is empty. Advisors report one INFO unused-index notice (`jobs_gladiator_idx`) after the tests and no warnings or errors.
  `migration list --local` shows M01–M18.

**Release (Task 24).** Deploy M18 and the `game-worker` together, and before a client that reads `published_slot_index`:
`readRevision` selects the column, which an M17 database refuses, so the revision read would fail. Task 24 still measures the
hosted `dispatch_log` spacing and worker CPU (C4).

## Task 23.1: release access matrix and hardening (M17)

M17 is `supabase/migrations/20261019075634_release.sql`. It was created with CLI 2.120.0 by `migration new release`, because
`db pull release --local --schema public,private --yes` (engine `migra`) on the source-applied database reported "No schema
changes found" and wrote no draft. It was then completed from the tested `supabase/sql/15-release.sql`. M01–M16 are unchanged.

**Source iteration.** The source was applied with the psql fallback documented under M16 below, after the container label
check (Git Bash: `docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <
supabase/sql/15-release.sql`). Source application is iteration evidence only; the replay below is the migration-artifact proof.

**The access matrix** (`tests/db/access-matrix.test.ts`). Every expectation comes from the catalog through the exported operator
audit `scripts/access-audit.sql`, one read-only SELECT (see the runbook's "Release access audit"). The only hand-written lists
are the OPEN visitor projections (`tests/fixtures/access.ts`, shared with `tests/db/visitor-access.test.ts`) and a pinned
`service_role` snapshot. It checks, for PUBLIC, anon and authenticated:
- every relation, column and sequence privilege of every kind in `public` and `private`, MAINTAIN, REFERENCES and TRIGGER
  included: anon holds exactly SELECT on the OPEN objects (column by column on `tournament_views`); authenticated holds only
  SELECT, only in `public`, and every table it can read has a SELECT policy for it; PUBLIC holds nothing;
- that every permissive read policy for authenticated or PUBLIC on a table outside OPEN references `auth.uid()` (Task 23.1
  review I1), and that a second account with a gladiator of its own reads, through the Data API and from every relation
  authenticated can read outside OPEN, its own account, gladiator and activity ids and never the owner's;
- USAGE on schema `public` only (the private schema is not exposed), no role membership, no CREATE on the database;
- row security on every table and `security_invoker` on every view in both schemas, and no materialized view;
- for every function in both schemas (extension members excluded): not SECURITY DEFINER, `search_path=""`, and no EXECUTE;
- the default privileges of the role that owns our objects (postgres) in `public`, `private` and globally, as PostgreSQL
  combines them; and, in practice, that a new table, sequence and function postgres creates in either schema (inside a
  transaction that rolls back) gives no client role anything;
- `service_role`'s whole effective set against the pinned snapshot; drift fails and lists the lines added and removed;
- through the Data API as the owner, another account and a visitor: every write to every public relation is refused (42501,
  or 55000 where a view cannot take the command at all), every public RPC is refused (42501), every private table and function
  is unreachable (PGRST106, exposure), and no base table changes;
- that private seeds, plans and snapshots (activity snapshots and seeds, expedition plans, job inputs and seeds, Arena
  assignment seeds, build preparations) never appear in anything their owner can read.

The visitor, row-security, function, default-privilege and owner-policy cases also prove, in a transaction that always rolls
back, that the audit reports the violation they guard against. The audit's policy rows carry each policy's permissive flag and
an md5 of its USING and WITH CHECK expressions, so the hosted comparison also sees a changed policy body.
`anonWritable` in `tests/db/visitor-access.test.ts` now also counts REFERENCES, TRIGGER and MAINTAIN.

**What the matrix found on the M01–M16 replay, and M17 revokes** (the two named items and controller rulings A–C):
1. anon's MAINTAIN on the eight M01 owner tables (`builds`, `gladiators`, `item_instances`, `operation_receipts`,
   `reservations`, `schedules`, `wallet_ledger`, `wallets`). M01's generated revokes covered REFERENCES, TRIGGER and TRUNCATE.
2. M01's default `GRANT UPDATE ON SEQUENCES` to anon and authenticated in `public`.
- A. authenticated's MAINTAIN on the same eight tables.
- B. authenticated's MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on the `owner_state` view (recorded under M13 below).
- C. postgres's default table privileges in `public`: anon and authenticated TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on
  every new table.

M17 runs `revoke all` on the eight tables and `owner_state` from anon; revokes INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES,
TRIGGER and MAINTAIN on the same nine relations from authenticated, which keeps SELECT; and runs `alter default privileges for
role postgres in schema public revoke all on tables` (and on sequences and on functions) from anon and authenticated. The
statements name every non-SELECT kind and are idempotent, so they also clear fuller platform defaults on a hosted project. On
the replay the function defaults held no client grant, so that revoke changes nothing there. After M17 a client role holds only
SELECT (anon on the OPEN objects; authenticated on those and on its owner-filtered tables) and USAGE on schema `public`.

**Accepted exceptions** (controller rulings):
- **D, backend.** `service_role` keeps MAINTAIN on the eight tables; MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on
  `owner_state`; and the defaults UPDATE on new `public` sequences and TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on new
  `public` tables. All are pinned in the matrix's snapshot.
- **E, platform.** Outside the matrix; the audit lists them in its `platform-default` and `database` sections for Task 24:
  - supabase_admin's default privileges in `public`, `graphql`, `graphql_public` and `supabase_functions`: anon,
    authenticated and service_role receive every privilege on its new tables, sequences and functions. postgres is not a
    member of supabase_admin and cannot change them; none of our objects is created by supabase_admin.
  - postgres's platform-provided defaults in schema `storage` (the same grants). Unlike supabase_admin's, postgres could revoke
    these; the controller ruled them an accepted, harmless exception, because we create nothing in `storage`.
  - PUBLIC's USAGE on schema `public`, and CONNECT and TEMPORARY on the database (so anon, authenticated and service_role
    hold them too). No client role may CREATE on the database.

**Completion.** The generator wrote nothing: its diff did not see MAINTAIN, the owner view's privileges or default privileges.
Every M17 statement is the source's, verbatim apart from the transaction, which the CLI supplies (statement equality checked).
A provenance header and `notify pgrst` were added. There is no function, trigger, policy, table, backfill or initialization
change. The CLI's other diff engine, `pg-delta`, was not tried: the established engine is migra, and this task allows no
downloads.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` to M01–M16 matched Task 22.3's recorded M16 replay fingerprint byte for byte
  (1127 lines, the M16 coverage).
- The source-applied fingerprint differs from it only in the nine relation ACLs and the two `public` default rows (tables,
  sequences) above.
- A clean `db reset --local --no-seed --yes` replayed M01–M17, with no source applied afterwards. Its fingerprint matched the
  source-applied fingerprint byte for byte (1127 lines), and again after the full test run. The audit's output was identical on
  the source-applied database and on the replay.
- Inspection of the replay: the eight tables are `authenticated=r`, `service_role=arwdm`; `owner_state` is `authenticated=r`,
  `service_role=rDxtm`; postgres's `public` defaults are `{postgres=arwdDxtm, service_role=Dxtm}` (tables),
  `{postgres=rwU, service_role=w}` (sequences) and `{postgres=X}` (functions); all 43 `public`/`private` triggers are enabled;
  both cron jobs are active.
- `npm run test:db` passed **265/265** in 16 files on the replay, with the Edge container's start time unchanged across the run.
- Lint is empty. Advisors report four INFO unused-index notices (`boundary_members_gladiator_idx`, `jobs_gladiator_idx`,
  `market_listings_buyer_idx`, `market_listings_receipt_idx`) and no warnings or errors. `migration list --local` shows
  M01–M17.

**Release (Task 24).** M17 needs PostgreSQL 17 (`maintain` is a PostgreSQL 17 privilege; the audit uses it too) and no client
or worker change. After deploying it, run the release access audit against the hosted project and compare it with a local
replay, as the runbook's "Release access audit" describes. Any difference outside the platform sections blocks the release
until explained; a difference inside them is recorded as the hosted platform's state.

## Tasks 22.1–22.3: retention, durable ticks, whole seasons and operator health (M16)

M16 is `supabase/migrations/20261018191110_operations.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull operations --local --schema public,private --yes` from the tested `supabase/sql/14-operations.sql`, applied once
to a clean M01–M15 reset. It covers Tasks 22.1, 22.2 and 22.3 together; 22.1 and 22.2 had no migration of their own.
M01–M15 are unchanged.

**Source iteration.** During Tasks 22.1–22.3 the source was applied to the local stack with the psql fallback documented in
"SQL source iteration and deployment artifact" below, after confirming that the container belongs to the local Cloudiator
stack:

```powershell
(docker inspect -f '{{json .Config.Labels}}' supabase_db_Cloudiator | ConvertFrom-Json).'com.supabase.cli.project'   # must print Cloudiator
Get-Content supabase/sql/14-operations.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

From Git Bash the label check can be `docker inspect -f '{{index .Config.Labels "com.supabase.cli.project"}}' supabase_db_Cloudiator`
and the input `docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <
supabase/sql/14-operations.sql`; check the exit status. Do not use the `index … "…"` template in Windows PowerShell 5.1: it
strips the embedded quotes and docker fails with `function "com" not defined` (observed 2026-10-19, Task 22.4). Source
application is iteration evidence only; the replay below is the migration-artifact proof.

**A first draft was discarded.** The first draft, `20261018190708_operations.sql`, replayed cleanly, but `db lint` on it
reported plpgsql_check warnings in three new function bodies: an untyped `'{}'` array initializer in `expire_listings`,
`health_alerts` marked IMMUTABLE although `jsonb_build_object` is STABLE, and `health_report` marked STABLE although
`pg_database_size` and `pg_total_relation_size` are VOLATILE. It was never committed. It was removed with local
`migration repair --status reverted 20261018190708` and exact-file removal. The source was fixed, the database reset to
M01–M15, the source applied once more and M16 generated again. The new draft differs from the first only in those three lines.

It adds ([plan](../superpowers/plans/2026-10-18-task-22-retention-operations.md), Decisions 2–8 and the retention design):
- **State.** Three backend-only tables. RLS is on, and `service_role` may only SELECT them (`backend_only` policy):
  - `private.retention_state`, a singleton holding the two watermarks (`detail_through_slot`, `summary_through_slot`, seed
    `-1`), `last_run_at_ms` and `last_result`;
  - `private.wallet_checkpoints`, the folded part of each wallet. Invariant: `wallets.money = coalesce(cp.money,0) +
    Σ wallet_ledger.money_delta`, and the same for renown. Its guard refuses a delete and any update that does not increase
    `ledger_rows`;
  - `private.operations_events` (`cleanup`, `market-sweep` and `dispatch` events), holding a SQLSTATE and never raw text, kept
    30 days.
- **Indexes.** `wallet_ledger(created_at)` for the fold, a partial `activities(slot_index)` index on still-available replays
  for the flip, and `operations_events(at_ms)` for the window prune and the health report.
- **Guards.**
  - `private.guard_receipt` (BEFORE UPDATE OR DELETE on `public.operation_receipts`) refuses every delete. It allows one update
    only: a settlement receipt's `result`, once, to `{"compactedAtMs":n}`.
  - `private.guard_tournament_bout_result` replaces `guard_frozen` on `public.tournament_bout_results`. It allows only the
    compaction of `result.battleLog` to `result.fight` (`durationMs`, `victoryReason`, `tieBreakReason`). Deletes stay allowed.
- **Projection cost.** (a) `project_changed_character` is dropped from `public.activity_stages`; `projection_changed` stays.
  (b) `private.project_character` is M15's body with an anti-join before the `recent_results` upsert: the same rows, but an
  unchanged row is no longer written or locked.
- **Cleanup.** `private.cleanup_history(now_ms bigint) returns jsonb` is one bounded transaction with `lock_timeout` 500 ms,
  never ahead of `private.planning_now_ms()`. `private.cleanup_tick()` is inert while the scheduler is disabled; otherwise it
  writes one `cleanup` event per call (ok, or the failure's SQLSTATE). `cron.schedule('cloudiator-cleanup','23 * * * *',
  'select private.cleanup_tick()')` registers it hourly; pg_cron 1.6.4 upserts a job by name.
- **Durable ticks.**
  - `private.expire_listings` closes each seller's due listings in its own subtransaction. It sweeps at most 50 sellers per
    call, the longest due first; the rest wait for the next minute. That keeps one tick's subtransactions below PostgreSQL's
    64 cached sub-XIDs.
  - A sweep with failed sellers writes one `market-sweep` event: the first SQLSTATE, plus `{"failedSellers": n, "sqlstates":
    [...]}` with every distinct SQLSTATE.
  - `private.cron_tick` runs `dispatch_workers()` in its own block and records a `dispatch` event on failure. It also records a
    `market-sweep` event (SQLSTATE, no detail) when its whole sweep fails, so pg_cron's "succeeded" is not the only trace.
  - A failure to record either event is contained, so it never rolls back the tick's coordination.
- **Whole seasons.** `private.season_bounds(index)` (STABLE: it reads `private.season_epoch`) gives boundary phase 2
  (`private.boundary_close_season`), phase 4 (`private.boundary_recompute_leagues`) and the season row backfill their bounds.
  Phase 4 also inserts the row of the season it rates, which removes M15's known limit (M15 itself is unchanged).
- **Health (Task 22.3).** `private.health_report(now_ms bigint) returns jsonb` and `private.health_alerts(report jsonb)`;
  see "Operator health report" below.
- **Grants.**
  - Nobody may EXECUTE `cleanup_history`, `cleanup_tick`, `expire_listings`, `cron_tick`, `health_report` or `health_alerts`,
    including `service_role`. Only the owner may: pg_cron and the operator.
  - The three guards, the projector, `season_bounds` and the two boundary phases keep `service_role` EXECUTE, because the worker
    coordinates boundaries as `service_role`.

**The draft needed seven completions before commit** (the generator's omissions recorded from M03 to M15, checked one by one
against the tested source):
- It created the `guard_receipt` and `guard_tournament_bout_result` triggers at the top, before either function existed; both
  now follow `private.guard_tournament_bout_result()`. (`guard_wallet_checkpoint` was already after its function.)
- It omitted the `retention_state` seed row; `insert into private.retention_state(singleton) values(true) on conflict do
  nothing` now follows the table's constraints.
- It only added table grants. Source-equivalent `revoke all … from public, anon, authenticated, service_role` statements now
  precede them on all three tables.
- It omitted every function ACL. The source's revoke/grant pairs for the thirteen new or replaced functions are appended.
- It omitted the season row backfill. The source's statement is appended after `private.season_bounds` exists (the
  `tests/db/recovery.test.ts` case "ships the season row backfill in M16 after season_bounds exists" checks the text and its
  position).
- It omitted the `cloudiator-cleanup` pg_cron registration, which is appended.
- A provenance header and `notify pgrst` were added.

The draft did contain both dropped triggers (`project_changed_character` on `activity_stages`, `guard_frozen` on
`tournament_bout_results`), the RLS, the three `backend_only` policies, the indexes and `set check_function_bodies = off`.
It re-emits no unchanged function: its thirteen functions are exactly the source's. Their bodies are byte-identical to the
source text (compared function by function), including the five replaced ones: `project_character`, `expire_listings`,
`cron_tick`, `boundary_close_season` and `boundary_recompute_leagues`.

**Retention order and pg_net.** The cleanup's FK-safe step order, table by table, is in the header of
`supabase/sql/14-operations.sql` ("Step order of one call"). The 90-day pass deletes activities last, so a forgotten
referencing row fails the whole call closed. `net._http_response` is left to pg_net. On the local stack (pg_net 0.20.4),
`pg_net.ttl` is `6 hours`, so cleanup adds no delete for it. The hosted value is a Task 24 check.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M16, with no source applied afterwards. Before generation, the
  M01–M15 reset matched M15's recorded fingerprint byte for byte (1029 lines).
- The schema fingerprint (1127 lines) matched the source-applied fingerprint byte for byte. It extends M15's coverage with
  every `public`/`private` trigger's enabled state and the `retention_state` seed row. It was identical again after the test
  run.
- Inspection of the replay:
  - ACLs: the six owner-only functions grant only `postgres`; the seven backend functions also grant `service_role`.
  - Triggers: all are enabled (`O`). `activity_stages` keeps only `projection_changed`.
  - The three tables have RLS and `service_role=r` only.
  - Both cron jobs are active (`cloudiator-coordinate` every minute, `cloudiator-cleanup` at minute 23).
  - The retention seed row is present.
- The backfill cannot run on an empty replay (no ratings), so it was checked separately on the replayed database, verbatim
  from M16, inside a `DO` block that always raises. With ratings in seasons 0, 1, 3 and 7 at epoch 0, it created exactly those
  four rows with `seasonAt`'s bounds. Run again, it added nothing. Afterwards the database had no epoch, season, character or
  rating row.
- `npm run test:db` passed **252/252** in 14 files on the replay, with the Edge container's start time unchanged across the
  run.
- Lint is empty. Advisors report four INFO unused-index notices (`jobs_gladiator_idx`, `tournament_entries_gladiator_idx`,
  `market_listings_buyer_idx`, `market_listings_receipt_idx`), none on M16's tables, and no warnings or errors.
  `migration list --local` shows M01–M16.

### Operator health report

`npm run health` (`node scripts/health.mjs`) prints `private.health_report(private.planning_now_ms())` as JSON.
- **Exit codes.** `0` healthy, `1` alerts, `2` failure. On a failure it prints `{"ok":false,"code":…}`, plus a SQLSTATE when
  the database gave one. It never prints the connection string, a key or raw error text.
- **Connection.**
  - By default it discovers this checkout's local stack in memory, as `scripts/test-db.mjs` does, and refuses a non-loopback
    database.
  - An operator connection is passed only through `CLOUDIATOR_DB_URL`, the database owner's connection string. A non-loopback
    host also needs `--remote`, and then SSL is required unless the URL sets `sslmode`.
  - Since Task 22.4 the URL is parsed once (`scripts/operator-db.mjs`) and the driver receives only the parsed fields; an
    authority with `,` or more than one `@` is refused. `require` encrypts without verifying the server; the runbook's
    "Connections and TLS" adds `sslmode=verify-full` with the hosted CA. Every failure code and what to do about each alert
    are in `docs/operations/runbook.md` ("Health check").
  - The report runs in one read-only transaction (`statement_timeout` 30 s, `lock_timeout` 5 s).

The report holds:
- the checkpoint: `checkedAtMs`, `currentSlot`, `publishedSlot`, `slotsBehind`;
- `coordinator` (`lastError` as a SQLSTATE, `lastFailedSlot`, `leaseHeld`) and `scheduler.enabled`;
- `boundaries`: up to 20 incomplete boundaries with their phase, wait reason and time since they opened;
- `jobs`: counts by kind and status; up to 20 overdue jobs and up to 20 operator jobs, with their totals and job ids (for
  `private.resume_operator_job`);
- `attempts24h`: count, failures by code, and per-kind p50/p95/max durations of completed attempts;
- `dispatch`: `lastAtMs`, `lastHour`;
- `cleanup`: the watermarks, the last run's durations and `more` flags, `moreSinceMs`, and the current failure streak;
- `events`: per source, the latest failure in 24 hours and the last hour's failures with their distinct SQLSTATEs;
- `resources`: database size against the budget (250 MB in M16; 500 MB since M21, Task 23.7) and the ten largest tables;
- `cohort` (M21): `activeCharacters`, the characters with an activity in the current slot, and (M22) `restingCharacters`,
  the characters resting at home in it;
- `cpu: "not available"`;
- `alerts`.

Alerts:
- `boundary-behind`: the next slot is more than 10 minutes late, or nothing is published while the scheduler is on;
- `boundary-waiting`: a boundary has been open for more than 10 minutes;
- `operator-jobs`;
- `overdue-jobs`: pending more than 10 minutes past due, or leased with a lease expired more than 10 minutes ago;
- `cleanup-stale`: the scheduler is on and no successful cleanup for 26 hours, or never;
- `cleanup-failures`: the last three or more cleanup ticks failed;
- `cleanup-backlog`: `more` for 24 hours;
- `tick-failures`: sweep or dispatch failures in the last hour, aggregated;
- `database-size`: a warning from 80 % of the budget, an alert from 100 %.

Free-text columns appear only as SQLSTATEs or failure codes, otherwise as `unrecognized`. Monthly egress (3 GB) and function
invocations (300,000) are read from the hosting dashboard; the Edge runtime exposes no per-request CPU.

**Release (Task 24).**
- Deploy M16 together with Task 22.5's client change. After seven days, the cleanup turns a public bout result's `battleLog`
  into `fight`, and `src/lib/api/reads.ts` must read `fight` before then.
- Set the season epoch first (M09's note). Enable `private.scheduler` only after the epoch is set.
- Then verify that `select jobname, schedule, active from cron.job` lists `cloudiator-coordinate` (`* * * * *`) and
  `cloudiator-cleanup` (`23 * * * *`), both active.
- Check the hosted `current_setting('pg_net.ttl', true)`. If it is absent, add the guarded `net._http_response` delete from the
  retention design.
- Set `CLOUDIATOR_DB_URL` as in the runbook's "Entering a connection string" (`docs/operations/runbook.md`; never on a command
  line), then run `npm run health -- --remote` and remove the variable. `cleanup-stale` stays on until the first hourly
  cleanup, unless the operator runs `select private.cleanup_tick()` once after enabling the scheduler.

## Tasks 21.1 and 21.2: seasons (M15)

M15 is `supabase/migrations/20261018123715_seasons.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull seasons --local --schema public,private --yes` from the tested `supabase/sql/13-seasons.sql`, applied once to a clean
M01–M14 reset. It covers Tasks 21.1 and 21.2 together; 21.1 had no migration of its own. M01–M14 are unchanged.

It adds 28-day seasons of 504 slots ([plan](../superpowers/plans/2026-10-18-task-21-seasons.md), Decisions 3–6):
- `public.seasons`, one row per season: its index, start, end (start + 2,419,200,000 ms) and close time. The `guard_season`
  trigger refuses a delete, keeps the bounds fixed and lets `closed_at_ms` change once, from null to a value.
- `public.season_standings`, the frozen archive: every rating row of a closed season with its rank, counters, the
  promoted, inactive and reward-eligible flags, and its award place. It has no foreign key (archives outlive characters), and
  `guard_frozen` refuses updates and deletes.
- `private.season_awards`, one award per character and season: the money and renown actually credited, the title, the badge
  and the receipt. `guard_frozen` protects it, and the deferred `project_changed_character` trigger republishes the
  character's `public_profiles.prestige`.
- Grants. `anon` and `authenticated` may SELECT `seasons` and `season_standings` (`player_read … using (true)`), nothing else.
  `service_role` has select, insert and update on `seasons`, and select and insert on `season_standings` and
  `season_awards`. `season_awards` is backend-only.
- New functions: `private.season_rules()`, `private.guard_season()` and `private.close_season(bigint,bigint)`. Replaced:
  `private.guard_arena_rating()` (a closed season's rating rows are frozen), `private.project_character(uuid)` (prestige)
  and `private.boundary_close_season(bigint)` (phase 2, now `plpgsql volatile`). `public.arena_standing_reads` gains a last
  column, `reward_eligible`, and stays `security_invoker`. Only `service_role` may EXECUTE the six functions, because the
  worker coordinates boundaries as `service_role`.

**Phase 2.** `boundary_close_season(T)` runs under `advance_boundary`'s coordinator and boundary row locks. It returns null
and does nothing when no epoch covers slot T; phase 4 then waits with `epoch`. Otherwise it samples
`private.planning_now_ms()` once and closes every open season with an index below `season_index(T)`, in ascending order. It
then inserts T's own season row with the epoch bounds (`on conflict do nothing`), before phase 4 creates that season's rating
rows. It always returns null and never holds the phase. It closes by season row, not at "the first boundary of a season", so
when `coordinate_work` skips a season's first boundary because nobody is due, the next boundary it runs still closes the
season. Phase 1 has already proven slot T − 1 settled. Settlement is globally ordered, so every Arena and tournament credit
of the closing season, including a tournament's minute-80 settlement, committed before the close. An error rolls back the
whole boundary subtransaction, and the next coordination retries it.

The draft needed six completions before commit:
- It created the `guard_season` trigger on `public.seasons` before `private.guard_season()`. The trigger now follows its
  function.
- Its `create or replace view public.arena_standing_reads` had no options. PostgreSQL replaces a view's options on
  `CREATE OR REPLACE VIEW`, so the view would have lost `security_invoker`. `with (security_invoker=true)` is restored.
- It only added table grants. Source-equivalent `revoke all … from public, anon, authenticated, service_role` statements now
  precede them on all three tables. Without them the new public tables would keep the platform's default client privileges.
- It had no view privileges, so the source's revoke/grant pair for `arena_standing_reads` is added.
- It omitted every function ACL. The source's revoke/grant pair is appended for the six new or replaced functions.
- It omitted the backfill (below). The backfill, a provenance header and `notify pgrst` were added.

The draft re-emits no unchanged function: the six functions above are the only ones. Its other triggers reference the
existing `private.guard_frozen()` and `private.project_changed_character()`.

**Backfill.** M15 inserts a season row for every distinct season already in `private.arena_ratings`, with bounds
`(epoch + 504 × index) × 4,800,000` ms (as `seasonAt` in `supabase/functions/_shared/domain/season.ts`) and `on conflict do
nothing`. On a database without ratings, such as a fresh replay or production before Task 24 sets the epoch, it inserts
nothing. The replay could not exercise it, so it was run separately on the replayed database, verbatim from M15, inside a
`DO` block that always raises at its end. With ratings in seasons 0, 1, 3 and 7, it created exactly those four rows with the
epoch-0 bounds. Run again, it added nothing. With the epoch at 10, the bounds followed the epoch.

**Release (Task 24).** M15 needs no worker change: the close runs inside boundary phase 2. On a database whose ratings span
earlier seasons, the next boundary after M15 closes, archives and awards every backfilled earlier season. Production
deploys M15 before Task 24 sets the epoch, so nothing is backfilled there, and the first launch boundary creates season 0's
row. `public_profiles.prestige`, always `[]` before, now holds award objects (`seasonIndex`, `league`, `place`, `badge`,
`title`). Task 21.3 changes the `PublicProfile.prestige` type from `string[]`; no client reads it before then.

**Known limit (carried to M16).** Phase 2 creates a season's row only when the epoch is set at that boundary, so "every season
with ratings has a row" holds only when the epoch is set before any boundary with members reaches phase 2. If the epoch is set
while a boundary with members waits at phase 4 (`'epoch'`), phase 4 can rate a season before its row exists. M16, the next
schema change (Task 22), adds a defensive `insert into public.seasons … on conflict do nothing` to phase 4
(`private.boundary_recompute_leagues`) and a `private.season_bounds(index)` helper that phase 2, the backfill and phase 4
share. M15 is never edited; Task 24's launch step sets the epoch before any boundary with members exists.

**Retention (Task 22).** Keep `season_standings`, `seasons` and `season_awards` indefinitely (spec §11). A season award
references its character and its receipt, so removing a character or a receipt must account for the award first.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M15, with no source applied afterwards.
- The schema fingerprint (1029 lines, M14's coverage) matched the tested source byte for byte. It was identical again after
  each test run, so the tests' `season_index` stand-in and injected failure trigger were removed. The fingerprint does not
  record whether a trigger is enabled; a separate check found all 42 `public` and `private` triggers enabled.
- `npm run test:db` passed **216/216** in eleven files on the replay, with the Edge container's start time unchanged across
  the run.
- Lint is empty. Advisors report five INFO unused-index notices, none on the new tables, and no warnings or errors.
  `migration list --local` shows M01–M15.

## Task 18.1: marketplace listings (M14)

M14 is `supabase/migrations/20261017144347_market.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull market --local --schema public,private --yes` from the tested `supabase/sql/12-market.sql`. M01–M13 are unchanged.
A first draft, `20261017142821_market.sql`, was discarded before commit with local `migration repair --status reverted` and
exact-file removal. A review before commit narrowed the purchase's item lock to the listed item while the seller still owns it.
The source was changed, reapplied after a reset to M13 and retested, and M14 was generated again. The new draft differs from
the first only in that statement.

It adds fixed-price listings ([plan](../superpowers/plans/2026-10-17-task-18-marketplace.md), Decisions 2–9):
- `private.market_listings`, the authoritative rows (`open`, `sold`, `cancelled` or `expired`). Backend-only, with a guard
  trigger: only an open row changes, and only its terminal fields. `item_id` has no foreign key, because a sold item may
  later be sold to an NPC or discarded.
- `public.market_offers`, the sanitized projection of open listings: seller id and name, the item's catalog fields, stats and
  quantity, the price and the times. `anon` and `authenticated` may SELECT it; only the backend writes it. Its one select
  policy hides an offer from its expiry time on, before any sweep. It has no `projection_changed` trigger, so offers never
  bump `world_revision`.
- `public.create_listing`, `cancel_listing` and `buy_listing` `(actor_id uuid, operation_id uuid, input jsonb)`. They are
  security invoker with an empty search path, and only `service_role` may EXECUTE them. Each is backed by
  `private.market_command`.
- `private.expire_listings(now_ms bigint)`, the sweep, granted to nobody. `private.cron_tick()` now calls it in its own
  `begin … exception` block after coordination; its result gains an `expiry` field.

**Lock order.** Create and cancel take the actor's account lock, then the gladiator row, the wallet, the items in id order
and the listing row. Buy first reads the listing's seller without a lock. It then takes both account locks in gladiator
order, then both gladiator rows, both wallets, the buyer's items and the listed item (while the seller still owns it), and
the listing row. `private.planning_now_ms()` is sampled after all of these locks. Each command expires its seller's own due
listings first. The sweep try-locks each seller's account lock, skips a busy seller, and uses `FOR UPDATE SKIP LOCKED`.

**Deadlocks (corrected by Task 18.2).** The purchase's account-lock order matches `boundary_start`'s order; a residual
deadlock aborts atomically and the same operation can be retried. A boundary does not always take its account locks in
global `gladiator_id` order, so PostgreSQL may still abort one side with SQLSTATE 40P01. The aborted transaction writes no
receipt and moves no money or item. The backend's `market` adapter answers 40P01 (and 40001) with
`{ ok: false, code: 'processing', retryAfterMs: 1000 }`, and the client sends the same `operationId` again.
- `tests/db/market.test.ts` produces a real deadlock through the adapter, then checks the retry. It holds the higher
  account's lock and lets the purchase take the lower one. It then asks for the lower lock, so the purchase is the aborted
  side.
- The older comment "a purchase cannot deadlock a boundary" in `private.market_command` (`12-market.sql` line 166, M14
  line 271) overstates this. It is left as it is: M14 is immutable, and the source must stay identical to it.

**Transfer.** A sale is two UPDATEs: clear the reservation, then change `gladiator_id` and `item.ownerId` together. This is
required by `guard_reserved_item` and the item CHECK.

**Receipts and ledger.** A purchase writes the buyer's receipt and a seller receipt (`request {kind:'market-sale',
listingId}`). It writes two ledger rows: `market-purchase` (−price) and `market-sale` (+price − fee). The fee is
`price*5/100` in integer division. Prices are whole numbers from 1 to 1,000,000,000 (`RULES_V1.marketplace.maximumPrice`).
Since M23 (launch feedback) the fee is at least 1 gold and prices start at 2; see that section.

**Rule literals.** The SQL repeats the market rules as literals: the fee `5/100` (`RULES_V1.fees.marketRate`), the expiry
`604800000` (`marketplace.expiryMs`), the price cap `1000000000` (`maximumPrice`) and the five-listing limit
(`maximumListings`). The panel and the Edge parser read the rules, so changing any of them needs a new migration.

The draft needed four completions before commit:
- It created `public.market_offers` and its foreign key to `private.market_listings(id)` before that table existed. The private
  table's block (create, RLS, indexes, constraints) now comes first.
- It only added table grants. Source-equivalent `revoke all … from public, anon, authenticated, service_role` statements now
  precede them on both tables. Without them the new public table would keep the platform's default client privileges.
- It omitted every function ACL. The source's revoke/grant pair is appended, covering the eight new functions and the
  replaced `cron_tick`. Only `service_role` may EXECUTE the commands and helpers; nobody may EXECUTE the sweep or the tick.
- A provenance header and `notify pgrst` were added.

The draft re-emits no unchanged function: the eight new functions and `cron_tick` are the only ones. The public SQL wrappers
come before `private.market_command`, which is safe under the draft's `check_function_bodies = off`. The guard trigger follows
its function. No backfill or initialization is needed: both tables are new and nothing wrote a listing before M14. The
existing `cloudiator-coordinate` cron job already runs `cron_tick`, so no registration changes.

**Release (Task 24).** M14 does not depend on the worker. Ship it before (or with) the Task 18.2 command routing. Before
18.2, the handler answered the three market commands with `unavailable`; 18.2 routes them to these functions and serves the
public `market` read. The sweep runs only once Task 24 enables
`private.scheduler`. Until then, each seller's own commands and any purchase expire due listings, and the offers policy
hides them from readers.

**Retention (Task 22).** Delete an offer before its listing (foreign key). A listing references its seller and buyer
gladiators and its terminal receipt, so prune it before those. Its item may already be gone.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M14, with no source applied afterwards.
- The schema fingerprint (956 lines, the M13 coverage plus the singleton counts) matched the tested source exactly. It was
  identical again after the tests.
- `npm run test:db` passed **190/190** in ten files on the replay, with the Edge container's start time unchanged across
  the run.
- Lint is empty. Advisors, run after that test run, report eight INFO unused-index notices, four of them on the new tables
  (`market_listings_buyer_idx`, `market_listings_receipt_idx`, `market_offers_listed_idx` for Task 18.2's page order, and
  `market_offers_seller_idx`). There are no warnings or errors. `migration list --local` shows M01–M14.
- Two mutations of the source each failed their owning test: sampling the clock before the row locks (the purchase then
  sold an expired listing), and taking the buyer's account lock first (it held an account lock while waiting for the
  lower one). The restored source passed both tests again.

## Task 13.1: visitor read access

M13 is `supabase/migrations/20261016141628_visitor_access.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull visitor_access --local --schema public,private --yes` from the tested `supabase/sql/11-visitor-access.sql`.
M01–M12 are unchanged.

It lets the `anon` role (visitors who have not signed in) SELECT the sanitized public projections, read-only, and nothing
else ([full-screen camp spec](../superpowers/specs/2026-10-14-full-screen-camp-design.md#visitor-access-backend)):
- the base tables `world_revision_state`, `world_actors`, `public_profiles`, `recent_results`, `activity_stages`,
  `arena_standings`, `tournament_bout_results` and `tournament_placements`;
- the views `visible_events`, `world_revision`, `world_actor_reads`, `public_profile_reads` and `arena_standing_reads`;
- `tournament_views`, column by column: `id`, `slot_index`, `league`, `starts_at_ms`, `ends_at_ms`, `status`, `entrants`,
  `bracket`, `bouts` and `reveal_at_ms`, for `anon` and `authenticated`. The table-level SELECT from `authenticated` is
  revoked, so `pairing_job_id` and `published_at_ms` are readable by no client (Task 19 review M1). A client
  `select('*')` on it is refused, so name the columns, as `readTournament` already does.

The five views are `security_invoker=true`, so every base table beneath them needs the anon grant and a select policy too:
a grant without a policy silently returns no rows. Each existing select policy (`player_read`, and `due_read` on
`activity_stages`) has its role list altered to `anon, authenticated` with its USING expression unchanged. The due-time
rule `reveal_at_ms <= clock_timestamp()` therefore applies to visitors by guessed id too, and no second permissive policy
exists. M13 also revokes anon's leftover TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on `public.owner_state`: the platform's
default table privileges granted them when M01 created the view, and M01's generated revokes covered only its tables.
anon never had SELECT on it. Private tables, owner tables and views, functions and commands stay denied to anon.

The draft needed five completions before commit:
- It only added table grants. Source-equivalent `revoke all ... from anon` statements now precede them.
- It had no view privileges, so the five views' anon revoke/grant pair is added.
- It revoked `authenticated`'s table SELECT on `tournament_views` but omitted the column grants and the matching anon
  revoke. Both are added.
- It omitted the owner view's anon revoke.
- It dropped and re-created all nine select policies. That is replaced by the source's in-place
  `alter policy … to anon, authenticated`, which leaves each USING expression untouched. A provenance header and
  `notify pgrst` were added.

It changes no function, trigger or data, and needs no backfill or initialization.

**Release (Task 24).** M13 does not depend on the worker. Ship it before (or with) the signed-out reads of Task 13.2
onward. The current read adapters already name `tournament_views` columns, so signed-in reads are unaffected.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M13, with no source applied afterwards.
- The schema fingerprint (900 lines) matched the tested source exactly, and was identical again after the tests. It
  covers function definitions, search paths, security, volatility and ACLs; relation ACLs, RLS, options and view
  definitions; columns with their column ACLs; policies, triggers, constraints and indexes; schema and default ACLs; the
  cron job and the seed rows.
- `npm run test:db` passed **176/176** in nine files on the replay, with the Edge container's start time unchanged across
  the run.
- Lint is empty. Advisors report four INFO unused-index notices and no warnings or errors (no
  `multiple_permissive_policies`). `migration list --local` shows M01–M13.

**Observed, not changed here.** anon keeps MAINTAIN on the eight M01 owner tables (`builds`, `gladiators`,
`item_instances`, `operation_receipts`, `reservations`, `schedules`, `wallet_ledger`, `wallets`). `authenticated` and
`service_role` keep TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on `owner_state`. The replayed default privileges for new
`public` tables still give anon, `authenticated` and `service_role` TRUNCATE, REFERENCES, TRIGGER and MAINTAIN, so every new
public table needs its explicit `revoke all`, as every source already has. None of these is reachable through the Data
API, and none is a read or a row write. M17 (Task 23.1, top of this guide) revokes the anon and `authenticated` leftovers and
the client default privileges; `service_role`'s are kept and pinned as an accepted backend exception.

## Task 19 phase 2b: tournament results, reveals, settlement and the public view

M12 is `supabase/migrations/20261014174629_tournament_results.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull tournament_results --local --schema public,private --yes` from the tested `supabase/sql/10-tournament-results.sql`.
M01–M11 are unchanged. It also carries the Task 16 phase-8 lock-order fix (`private.boundary_start` takes every member's
account lock, in gladiator order, before any debit or job insert).

The draft needed three completions before commit:
- It only added table grants. Source-equivalent revokes on `public.tournament_views`, `public.tournament_bout_results`,
  `public.tournament_placements` and `private.tournament_results` now precede them (without them the new public tables would
  inherit the platform's default client privileges).
- It omitted every function ACL: the source's revoke/grant pair is appended, so the new and changed functions keep backend
  `EXECUTE` only.
- A provenance header and `notify pgrst` were added. No backfill or initialization is needed: the four tables are new, and no
  tournament exists before this migration ships.

It re-emits no unchanged function. The changed existing functions are `boundary_start`, `boundary_published`,
`prepare_activity_jobs`, `accept_job_result`, `settle_rewards` and `settle_activity_core`; the new ones are
`publish_tournaments`, `valid_tournament_outcomes`, `accept_tournament_result`, `tournament_settlement_failure` and
`tournament_rewards`. Its triggers reference the existing `private.guard_frozen()` and `private.projection_changed()`.

**Release (Task 24).** Ship M11, M12 and the worker in one release step, then check that no `prepare`, `pair`, `simulation`,
`reveal` or `settlement` job is in operator state. An older worker returns a final bout without `outcomes`, which M12 refuses
(the job then fails into operator state); M11 alone cannot complete a tournament bout at all.

**Retention (Task 22).** Prune `public.tournament_bout_results` and `public.tournament_placements` before their
`public.tournament_views` row, that row before its pairing job, `private.tournament_results` before its tournament and its
final bout job, and placements before their activities (foreign keys). Bout logs in stages and public results follow the
seven-day replay rule.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M12, with no source applied afterwards.
- The schema fingerprint (863 lines, the same coverage as M11's) matched the tested source exactly, and was identical again
  after the tests, so every test-only stand-in was removed.
- `npm run test:db` passed **170/170** in eight files on the replay, with the Edge container's start time unchanged across the
  run.
- Lint is empty. Advisors, run after that test run, report four INFO unused-index notices, none on the new tables, and no
  warnings or errors. `migration list --local` shows M01–M12.

M11 is `supabase/migrations/20261014160257_tournaments.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull tournaments --local --schema public,private --yes` from the tested `supabase/sql/09-tournaments.sql`.
M01–M10 are unchanged.

The draft needed three completions before commit:
- It only added table grants. Source-equivalent revokes on `private.tournaments`, `private.tournament_entries` and
  `private.tournament_bouts` now precede them.
- It omitted every function ACL: the source's revoke/grant pair is appended, so the new and changed functions keep backend
  `EXECUTE` only.
- A provenance header and `notify pgrst` were added. No backfill or initialization is needed: the tables are new, and a
  pairing input frozen before M11 keeps its regular path in `accept_pairing`.

It re-emits no unchanged function. The changed existing functions are `pairing_input`, `boundary_pair`, `accept_pairing`,
`activity_executor_ready` and `prepare_activity_jobs`; the new ones are `public.set_tournament_opt_in`,
`public.tournament_bout_input`, `private.valid_bracket`, `private.tournament_graph` and `private.guard_tournament_bout`.
Its triggers follow their functions.

A first draft, `20261014160119_tournaments.sql`, was discarded before commit with local `migration repair --status reverted`
and exact-file removal. It re-emitted `private.planning_now_ms()`: an interrupted RED run had left a test-only clock
stand-in installed, and the manual restore had used M02's text through Git Bash `sed`, which dropped the carriage returns
that the replayed definition (last written by M05) keeps. The function was restored byte for byte from M05 with Node, and
the regenerated draft re-emits nothing unchanged. The fix used here was to restore the stand-in from the
`pg_get_functiondef` text captured before it was installed, not from a migration through `sed`. **Avi approved this as a
standing rule on 2026-10-14:** restore every test-only function stand-in from the `pg_get_functiondef` text captured before
it was installed, never by replaying a migration or source statement through a shell tool that may rewrite line endings,
and verify byte equality with the captured text afterwards. Observed once (Git Bash `sed` dropped carriage returns, so
`db pull` re-emitted an unchanged function); the byte-exact restore was tested in Task 19 phases 2a and 2b.

**Release (Task 24).** Ship M11 with the Task 19 worker and with phase 2b, never alone. In phase 2a a tournament bout job
can be claimed but not completed (`complete_job` has no tournament acceptance yet), so the real worker fails it into operator
state and the boundary after a tournament slot waits. A pairing job frozen before M11 on a tournament slot fails closed in the
new worker (`invalid-input`); check that no `pair` or `simulation` job is in operator state after the release.

**Retention (Task 22).** Prune bout rows and entries before their tournament, tournaments before their pairing job, entries
before their activities, and bout jobs (anchored to the rank-1 entry's activity) before that activity (foreign keys).

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M11, with no source applied afterwards.
- The schema fingerprint (752 entries, 772 lines, the same coverage as M10's) matched the tested source exactly, and was
  identical again after the tests.
- `npm run test:db` passed **151/151** in eight files on the replay, with the Edge container's start time unchanged across
  the run. One earlier replay run also passed 151/151, but the Edge container was recreated as it ended, so it does not count.
- Lint is empty. Advisors report 25 INFO unused-index notices on the freshly reset database (two on the new foreign-key
  indexes `tournament_entries_gladiator_idx` and `tournaments_rules_idx`), and no warnings or errors.

## Task 16 phase 2b: Arena bouts, settlement, stages and standings

M10 is `supabase/migrations/20261014131209_arena_bouts.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull arena_bouts --local --schema public,private --yes` from the tested `supabase/sql/08-arena-bouts.sql`.
M01–M09 are unchanged.

The draft needed five completions before commit:
- The `arena_standing_reads` view lacked `security_invoker=true` and every grant; both are restored from the source.
- It only added table grants. Source-equivalent revokes on `public.arena_standings` and `private.arena_results` now precede them.
- It omitted every function ACL: the source's revoke/grant pair is appended, so the three new private functions get the
  backend `EXECUTE` that `complete_job` and settlement need.
- It omitted the standings backfill: `select public.refresh_projections();` publishes every existing rating record.
- A provenance header and `notify pgrst` were added.

It re-emits no unchanged function. The changed existing functions are `activity_executor_ready`, `prepare_activity_jobs`,
`accept_job_result`, `settle_rewards`, `settle_activity_core`, `pairing_input` and `project_character`; the new ones are
`accept_arena_result`, `arena_settlement_failure` and `arena_rewards`. The new tables are `private.arena_results` (one
frozen log and both outcomes per battle) and `public.arena_standings` (the public standings projection), with the invoker
view `public.arena_standing_reads`.

**Release (Task 24).** Ship M09, M10 and the worker in one release step, then check that no `prepare`, `pair` or `simulation`
job is in operator state. M09 rejects an older worker's preparations (phase 2a), the new worker fails a pairing input without
`historyFromSlot` (written only by M10) closed, and an older worker cannot simulate an Arena bout (its simulation executor is
the expedition planner).

**Retention (Task 22).** Prune `private.arena_results` before its assignment and its simulation job, stages before their
activities, and assignment sides before their activities (foreign keys). `public.arena_standings` follows its gladiator.

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M10, with no source applied afterwards.
- The schema fingerprint (667 entries, 687 lines: function definitions, search paths, security, volatility and ACLs; table
  and view ACLs, RLS, options and definitions; policies, triggers, constraints, columns, indexes, the cron job and the seed
  rows) matched the tested source exactly, and was identical again after the tests.
- `npm run test:db` passed **137/137** in seven files on the replay, with the Edge container's start time unchanged across
  the run. Two earlier replay runs also passed 137/137 but had an Edge recreation during the run, so they do not count.
- Lint is empty. Advisors report four INFO unused-index notices, none on the new tables, and no warnings or errors.
- Observed with those recreations: the background `functions serve` logged `File change detected … (WRITE)` and restarted
  the runtime for Edge source files whose content `git status` showed unchanged, while host tools (vitest, `tsc`, `deno
  check`) were reading them. This is an observation, not a confirmed cause or a tested fix. Details are in the
  [Task 16 report](../implementation/task-16-report.md).

## Task 16 phase 2a: Arena placement, ratings and pairing

M09 is `supabase/migrations/20261014113448_arena.sql`, generated with CLI 2.120.0 (engine `migra`) by
`db pull arena --local --schema public,private --yes` from the tested `supabase/sql/07-arena.sql`.
M01–M08 are unchanged.

The draft needed three completions before commit:
- It created the `guard_league` trigger before `private.guard_league()`; the trigger now follows its function.
- It only added table grants. Source-equivalent revokes on the four new private tables now precede the grants.
- It omitted every function ACL, so the new private functions would have lacked the backend `EXECUTE` that
  `complete_job` and the boundary phases need. The source's revoke/grant pair is appended.

It re-emits no unchanged function. The changed existing functions are `claim_jobs`, `complete_job`, `guard_job`,
`valid_preparation`, `boundary_recompute_leagues` and `boundary_pair`; the new ones are `season_index`, `league_rank`,
`guard_league`, `guard_arena_rating`, `pairing_input` and `accept_pairing`. No backfill or initialization is needed:
the season epoch is deliberately left unset, and phase 4 creates each character's league-season rating row at its
first boundary.

**Season epoch.** `private.season_epoch` holds one immutable row: the slot of the first launch boundary. Without it,
any boundary with members waits at phase 4 with `wait:'epoch'`. **Task 24 must set it at launch**, no later than the
first boundary with members the coordinator will process (check `select min(processed_slot_index) from
public.gladiators;` first): boundaries run in order and the row is immutable, so a late epoch stalls every later
boundary. The DB test fixture
(`resetIdentity`) sets it to slot 0. A developer using the local stack outside the tests sets it once:

```powershell
'insert into private.season_epoch(epoch_slot) values(0);' | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

**Replay evidence.**
- A clean `db reset --local --no-seed --yes` replayed M01–M09, with no source applied afterwards.
- A fingerprint of 625 schema entries matched the tested source exactly. It covers function definitions,
  search paths, security, volatility and ACLs; table and view ACLs, RLS and options; policies, triggers, constraints,
  columns and indexes; the cron job and the seed rows.
- The replayed database passed `npm run test:db`: **124/124** in seven files. That includes the 15 Arena cases and
  their real pg_net dispatch to the Edge worker.
- The fingerprint was identical again after the tests, so the test-only triggers and stand-ins were all removed.
- Lint is empty. Advisors report six INFO unused-index notices, none on the new tables, and no warnings or errors.
- The first replay run had one infrastructure fault: the background `functions serve` recreated the Edge container
  one second into the run, and one Edge HTTP case could not connect. A rerun with the container stable throughout
  passed 124/124. Details are in the [phase 2a report](../implementation/task-16-phase-2a-report.md).

## Task 10 delayed-preparation correction

M08 is `supabase/migrations/20261014100253_projection_preparation_status.sql`,
generated with CLI 2.120.0 `db pull projection_preparation_status --local --schema public,private --yes`
from the corrected `supabase/sql/06-projections.sql`. Committed M01–M07 remain
unchanged. The draft was completed with the existing-character checkpoint
backfill and explicit invoker-view/function ACL preservation.

The projection retains the authoritative published-slot checkpoint. When the
previous activity is completed but the current database slot is unpublished,
world/profile reads return a generic camp `processing` actor with no activity
identity, destination choice, timestamps or stage. The old completed result
remains available separately through the authorized timeline/recent reads.
The new slot's published activity replaces that waiting state atomically.

Clean migration-only replay matched all 303 captured schema/ACL/column records
against tested source. See [Task 10's correction report](../implementation/task-10-report.md#review-correction-round-1--delayed-next-slot-preparation)
for exact regression, replay and advisor results.

## Task 10 safe projection migration

M07 is `supabase/migrations/20261014045856_projections.sql`, generated with
CLI 2.120.0 `db pull projections --local --schema public,private --yes` from
the tested `supabase/sql/06-projections.sql`. M01–M06 remain immutable.
The uncommitted draft needed private functions before their triggers,
explicit table/view/function ACLs, `security_invoker` view options, the
singleton revision row, and an existing-character projection backfill.
The only redefined pre-existing function is `private.boundary_published(bigint)`.

Clean `db reset --local --no-seed --yes` replay passed without reapplying
SQL source. All 302 schema entries matched the source snapshot, including
function bodies/search paths/ACLs, table/view ACLs and invoker settings,
RLS policies, triggers and constraints. The replayed database passed the
107 owning/affected DB/Auth/Edge tests; the expanded final projection suite
passed five cases. Lint and warning/error advisors were clear. Full evidence
and query contracts are in [Task 10's report](../implementation/task-10-report.md).

For the approved local Docker startup diagnosis and recovery procedure,
see [local runtime operations](local-runtime.md). Startup repair is separate
from migration and test evidence; never print credential-bearing status output.

## Required generated-artifact review

The persistent Supabase skill override in [AGENTS.md](../../AGENTS.md) was
extended with Avi's approval on 2026-10-12. CLI 2.120.0's observed omissions
and the tested corrections below support this workflow:

1. Iterate the intended SQL source on the verified local stack and generate
   the draft through the CLI after checking its installed version and help.
2. Compare the draft with the tested source: ACLs, RLS, invoker-view options,
   function/trigger dependencies, data backfills, extensions, seed rows and
   scheduler initialization. A schema diff cannot stand in for required DML.
3. Complete omissions before committing that draft. Keep already committed
   migrations immutable; later corrections belong in a new migration.
4. Clean-reset/replay the migrations without applying SQL source afterward.
   Compare the replayed database with the source for function bodies/search_path, role ACLs, policies, triggers and invoker-view settings; confirm any re-emitted unchanged function bodies match their previous migration. Run owning and affected access-denial tests against that artifact, then
   lint and advisors. Document actual evidence and remaining limitations.

When writing the SQL source (Avi, 2026-11-29): add a column without an inline
check, then `drop constraint if exists <name>, add constraint <name> check (...)`,
so a later source can replace the check by name; a check on a column that may be
null starts with `<column> is null or`. An inline check that reads two columns
is auto-named `<table>_checkN` (SQL48's became `activities_check1`), and a later
drop by its expected name silently misses it. See AGENTS.md for the evidence.

Task 6's corrected draft passed 26 database/Auth/Edge tests after clean replay.
Task 7 separately verified M01–M04 with 61 tests. These are observed results,
not verification of an untested future migration or a hosted deployment.

## Task 9 expeditions

M06 is **`supabase/migrations/20261013125213_expeditions.sql`**, generated by
CLI **2.120.0** from `supabase/sql/05-expeditions.sql`. The continuation retained
the prior worker's generated draft and completed it from the tested source;
M01–M05 are unchanged. The draft now includes current post-lock lease checks,
dependency-aware dispatch, safe reward/replay projection, and explicit function
and table ACLs. It changes eight existing functions and adds ten; it re-emits
no unchanged functions. Its private triggers reference the existing immutable
`guard_frozen` function; no new initialization/backfill/view change is needed.

The verified `supabase_db_Cloudiator` container's project label was `Cloudiator`.
`db reset --local --no-seed --yes` replayed M01–M06 successfully. No SQL source
was applied after reset. **258 schema entries matched exactly** between tested
source and replay: function bodies/definitions/search paths/security/ACLs,
table/view ACLs/RLS/options, policies, triggers and constraints. The replay
passed **103/103 database/Auth/Edge tests**, including real worker HTTP,
expiry after proven row-lock waits, atomic settlement and client denial.
Four subsequently strengthened privacy/current-token tests also passed.
Post-replay lint was empty; advisors returned six INFO unused-index notices
and no warnings/errors. Full provenance and commands are recorded in
[task-09-report.md](../implementation/task-09-report.md).

Only due `activity_stages` rows are signed-in readable; plans and dependencies
remain private. Completed reward and overflow details stay owner-scoped.
Settlement combines the current inventory grant, XP, money, ledger, receipt
and permanent settled-slot checkpoint in one fenced transaction. The inherited
`complete_job` and `renew_job` clock checks now sample database time after
locking the current job; stale tokens/status/expiry are rejected. Earlier
migrations remain immutable; use a new migration for future corrections.

## Task 8 inventory and shops

M05 is **`supabase/migrations/20261013065108_inventory_shops.sql`**, generated on
2026-10-13 by CLI **2.120.0**, engine `migra`, from the tested reapplicable
`supabase/sql/04-inventory-shops.sql`. The plan's original M04 alias was already
occupied by the reviewed Task 7 correction; M01–M04 remain unchanged.

```powershell
# Verify this container's com.supabase.cli.project label is Cloudiator first.
Get-Content supabase/sql/04-inventory-shops.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
npx supabase db lint --local --schema public,private --fail-on warning
npx supabase db advisors --local --type all --level info --fail-on warn
npx supabase db pull inventory_shops --local --schema public,private --yes
npx supabase migration list --local
# Complete and inspect the generated draft before this migration-only replay.
npx supabase db reset --local --no-seed --yes *> .task8-clean-replay.log
npm run test:db
```

The draft omitted new-function revocations/grants, complete new-table privilege
revocations, the owner view's explicit invoker option and starter-history
backfill. Its three triggers also preceded their private function definitions.
Before committing, the draft was completed from the tested source and those
triggers moved after their functions. All **39** re-emitted unchanged function
bodies match the latest earlier migration exactly. Only `create_gladiator` and
`boundary_recompute` change existing functions; eight functions are new.

The clean replay succeeded without applying the SQL source afterwards. An exact
comparison of **228** schema entries matched tested source state to replayed
state: function bodies/definitions/search paths/security/ACLs, table and view
ACLs/RLS/options, view definition, policies, triggers and constraints. First full
DB run: **82 passed, one affected test expected the older reservation error**.
The new equipment immutability trigger rejects the same illegal quantity change
first. Updating that specific expectation and adding explicit private-function
and cosmetic mutation denial assertions produced **36/36** shops/planning tests;
the 36 activity and 11 identity tests had passed against the same replay. No
production or migration change was needed after replay. Lint returned no issues;
advisors returned four INFO unused-index notices only. Full details and the
distinction between inherited and newly observed evidence are in
[task-08-report.md](../implementation/task-08-report.md).

Shop RPCs remain backend-only, security invoker, with an empty search path and
no anonymous/authenticated execution. `private.apply_inventory_plan` applies a
trusted canonical grant under account/character/wallet/item locks; it does not
credit money or provide its own replay guard. Task 9 must combine it with XP,
overflow money, ledger and permanent settlement receipt atomically. The legacy
`peak_strength` field stores only monotonic historical legal equipment score.
The 50-renown banner uses separate owner-only, account-bound cosmetic storage,
consumes no inventory slot and has no combat/history effect.

## Task 7 review fixes: exhausted-lease sweep, terminal jobs, isolated boundaries

M04 is **`supabase/migrations/20261012143533_task7_review_fixes.sql`**, generated with CLI 2.120.0 (engine `migra`) from the updated reapplicable source `supabase/sql/03-activities-jobs.sql`. M01–M03 are unchanged and remain immutable:

```powershell
Get-Content supabase/sql/03-activities-jobs.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
npx supabase db lint --local --schema public,private --fail-on warning
npx supabase db advisors --local --type all --level info --fail-on warn
npx supabase db pull --help
npx supabase db pull task7_review_fixes --local --schema public,private --yes
npx supabase migration list --local
npx supabase db reset --local --no-seed --yes *> .task7-fix-reset.log
npm run test:db
```

The draft captured the two new columns (`private.coordinator.last_failed_slot`, `private.boundaries.last_error`), the widened `boundaries_wait_reason_check` (now also `'error'`), the new `private.sweep_exhausted_leases(bigint)` and every changed function body. It omitted the function ACL of the new private function, which would otherwise keep PostgreSQL's default `EXECUTE` for `PUBLIC`; the source's revoke/grant pair was appended verbatim. The draft also re-emits every unchanged private function as `CREATE OR REPLACE`; sampled bodies are byte-identical to M03, so they were left in place. The clean replay (M01–M04) then passed all 61 database tests; lint was clean; advisors reported only the same four INFO unused-index notices as M03.

**Source changes behind M04:**
- `private.sweep_exhausted_leases(now_ms)` moves every lease that expired at its attempt limit to `operator` state (with `last_failure='lease-expired'` and the attempt row closed as `expired`), using `FOR UPDATE SKIP LOCKED`. It runs at the start of `claim_jobs`, `advance_boundary` and `coordinate_work` (before the coordinator's busy check, so it is independent of the coordinator lease). A worker killed on its final attempt therefore surfaces as `wait:'operator'` at phase 1 or 4 without any further claim.
- `private.guard_job` is now a status machine: `pending→leased`, `leased→completed|pending|operator`, `operator→pending`, any status may renew itself. A `completed` row rejects every update, and `result` changes only on the `leased→completed` transition.
- `public.coordinate_work` runs each `advance_boundary` call in its own subtransaction. A failing boundary rolls back only itself; earlier boundaries of the same pass stay committed. The failure is reported as `{ok:false, code:'boundary-failed', slotIndex, sqlstate}` (SQLSTATE only, never raw text), persisted on the boundary row as `wait_reason='error'` with `last_error`, and on the coordinator as `last_error`/`last_failed_slot`. Both clear on the next failure-free pass or phase advance.
- `private.settle_rewards(uuid)` now returns the settlement outcome `{rewards, result, success, replayExpiry, ratingDelta?}`; `settle_activity` validates it (fail closed) and adds `activityId`, `resolvedKind`, `receiptId` and `settledAtMs` to form the stored `ActivitySummary`.
- `private.prepare_activity_jobs` copies the frozen `activity_snapshots.seed` onto every job of that activity; the snapshot seed is the authoritative activity seed. `prepare` jobs have no activity and keep a job-local seed that v1 preparation never reads.

## Task 7 activity boundaries, fenced jobs and worker

M03 is **`supabase/migrations/20261012135526_activities_jobs.sql`**, generated with CLI 2.120.0 from the reapplicable source `supabase/sql/03-activities-jobs.sql`:

```powershell
Get-Content supabase/sql/03-activities-jobs.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
npx supabase db lint --local --schema public,private --fail-on warning
npx supabase db advisors --local --type all --level info --fail-on warn
npx supabase db pull activities_jobs --local --schema public,private --yes
npx supabase migration list --local
npx supabase db reset --local --no-seed --yes *> .task7-reset.log
npm run test:db
```

The `migra` draft needed reviewed completion before commit, as in M02. It omitted the `pg_net` (schema `extensions`) and `pg_cron` extensions, the seed rows (`private.rules_versions` v1 active, the `private.coordinator` and `private.scheduler` singletons), the `cron.schedule('cloudiator-coordinate', '* * * * *', 'select private.cron_tick()')` registration, every function ACL, the complete public/private table revocations, and the view's `security_invoker` option. All are appended verbatim from the source. Public PL/pgSQL functions precede the private tables in the draft. That order is safe because their bodies are validated at first call. The SQL-language functions and triggers follow their tables. The clean replay (M01, M02, M03) then passed all 55 database tests. Lint was clean. Advisors reported only four INFO unused-index notices on FK/ownership indexes in a fresh database.

**Lock order** (shared with Tasks 4/6): coordinator row, then the account advisory lock `hashtextextended(owner,0)`, then the gladiator row, builds/schedules/wallet/items, activities and jobs. `private.planning_now_ms()` is the single database clock. Tests replace it only inside rollback-only operator transactions.

**Boundary state.** `private.coordinator.published_slot` is the global checkpoint: the last slot whose eight phases completed for every member. `private.boundaries` persists the next phase (1–8, 9 = complete), the wait reason, the cutoff `slot*4800000` and the rules version recorded when the boundary opened. `private.boundary_members` freezes the cohort (`processed_slot_index = slot-1`) at phase 3, after previous settlement and season close. `private.boundary_work(slot, phase, key, status)` is an explicit barrier for later tasks: any pending row holds its phase.

**Phases.** `advance_boundary` runs them in the spec order:
1. All previous-slot activities are settled, and no job is in operator state.
2. `private.boundary_close_season` (Task 21 hook).
3. Freeze the cohort and call `private.apply_pending_build(gid, slot)` under the common locks.
4. Create one fenced `prepare` job per member, holding the frozen BuildView, equipped items, level and earned points. Then adopt the recomputed stamina capacity, keeping absolute stamina and clamping it down, and call `private.boundary_recompute_leagues` (Task 16 hook).
5. Snapshot the latest `schedule_revisions` row effective by the slot, with the frozen build and the starting resources.
6. Replace an unaffordable choice with Rest.
7. `private.boundary_pair` (Tasks 16/19 hook).
8. Check `private.activity_executor_ready` for every member before any debit. Then debit stamina once, call `private.prepare_activity_jobs`, publish the activity and advance `processed_slot_index`, then run `private.boundary_published` (Task 10 hook).

Later tasks replace these exact hook signatures, along with `private.settle_rewards(uuid)` and `private.accept_job_result(uuid,jsonb)`. An activity kind without an executor (Arena at phase 7, Expedition at phase 8) is an `integration` wait: no debit, no job, no checkpoint advance and no attempts consumed.

**Jobs.** `private.jobs` has the kinds `prepare`, `simulation`, `reveal` and `settlement`, a unique `dedupe_key`, and an immutable input/seed/rules version, enforced by the `guard_job` trigger (since M04 also a status machine with terminal `completed` rows). Unfinished jobs cannot be deleted. `claim_jobs` uses `FOR UPDATE SKIP LOCKED` and caps a claim at 20 simple jobs or 5 simulation jobs. Each claim issues a fresh token and a 120-second lease. `renew_job` extends a lease without rotating its token. `complete_job`, `fail_job` and `settle_activity` require the current token. A completed job replays only to its own token. Attempts are counted per claim. A third failure, or a third expired lease, retains the job in `operator` state with the sanitized `last_failure`; since M04 the expired case is swept by every claim, boundary step and coordination pass, not only by a later claim. `private.resume_operator_job(id)` (direct SQL only) resumes the same seed and input. `private.job_attempts` logs worker, timing, outcome and failure code, never tokens. `private.settled_slots(gladiator, slot)` is the permanent grant guard. It deliberately has no activity FK, so summary retention can never remove it.

**Coordinator and dispatch.** `coordinate_work()` takes the coordinator row with `SKIP LOCKED` and respects an unexpired external lease. It advances at most six boundaries per call, skips provably empty boundaries, and starts at the earliest existing checkpoint on its first run. `private.cron_tick()` is registered every minute and stays inert until `private.scheduler.enabled` is true. When enabled, it coordinates and then calls `private.dispatch_workers()`. Dispatch sends at most five `net.http_post` calls per rolling minute (per scheduled minute since M18, Task 23.2), and only for claimable work. It authenticates with the Vault secrets `game_worker_url` and `game_worker_secret`; without both, nothing is sent. Locally, the cron registration and execution, the dispatch budget and a real pg_net delivery to the local `game-worker` were tested. **Task 24 must** store the hosted Vault secrets, set `GAME_WORKER_SECRET` as a function secret, deploy `game-worker` with JWT verification disabled (the handler checks the secret), enable `private.scheduler`, and verify hosted scheduling and dispatch. None of that is claimed here.

**Edge worker.** `supabase/functions/game-worker/index.ts` requires `GAME_WORKER_SECRET`, at least 32 characters, and compares bearer digests in constant time. Locally the secret is an ignored line in `.env.edge.local`, generated randomly and never printed. `scripts/test-db.mjs` passes it to the tests in memory only. After adding it, restart `npx supabase functions serve --env-file .env.edge.local` from this checkout.

## Task 6 planning migration and worker boundary

M02 is **`supabase/migrations/20261012121232_build_schedule.sql`**, generated with CLI 2.120.0:

```powershell
Get-Content supabase/sql/02-build-schedule.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
npx supabase db lint --local --schema public,private --fail-on warning
npx supabase db advisors --local --type all --level info --fail-on warn
npx supabase db pull build_schedule --local --schema public,private --yes
npx supabase migration list --local
npx supabase db reset --local --no-seed --yes *> .task6-reset.log
npm run test:db -- tests/db/build-schedule.test.ts tests/db/identity.test.ts
```

The CLI-generated uncommitted `migra` diff required review completion: move cross-schema triggers after their private functions, retain explicit function and table revocations/grants, preserve the view's security-invoker option, and add the source's existing-character schedule-history backfill. Schema diffing does not capture that data backfill. The first replay's security regression found inherited mutation privileges on `pending_build_items` and `schedule_revisions`; explicit source-equivalent revoke/regrant statements corrected the draft. A second clean replay passed both suites (26 tests), real Edge HTTP, lint, and advisors (only two INFO unused indexes). M01 was unchanged. Once committed, M02 is immutable.

All three public backend-only RPCs are `(actor_id uuid, operation_id uuid, input jsonb) returns jsonb`: `edit_schedule`, `queue_build`, and `cancel_build`. `input` is the server-only `{command, prepared}` envelope; HTTP accepts only canonical `GameCommand`. Cancellation includes the canonical expected version despite the plan's abbreviated two-argument signature. `OwnerState.buildVersion` is the queue/replace/cancel revision; `currentBuild.version` stays unchanged until activation. `PendingBuildView.reservedItemIds` records the reserved item IDs.

Mutation lock order is account advisory lock `hashtextextended(actor_id::text,0)`, then its gladiator row, builds/schedules/wallet and item rows in ID order. Read the database clock after acquiring the account/character lock. Task 7 must share this order and the common slot cutoff. A new mutation returns transient, unrecorded `processing` while `processed_slot_index` is behind database time; a matching committed receipt replays before that check and before new preparation validation. Defined business failures are retained; changed payload reuse returns conflict.

`schedule_revisions` retains phase, version, choice, received milliseconds and effective slot. For historical snapshots, select the latest revision for that character and phase with `effective_slot_index <= slot`, ordered by effective slot then version descending. The baseline contains all three initial choices; future edits never rewrite it. `schedules.schedule` is the owner's latest repeating plan, not historical activity authority.

`private.pending_build_preparations` stores the canonical validated snapshot (including rules version), derived stamina maximum, operation ID and received time. It has no client schema/table access and is excluded from owner DTOs and public base tables. `private.apply_pending_build(gid uuid,boundary_slot bigint) returns boolean` is a backend-only atomic application primitive: it takes the common locks, refuses earlier slots, returns false when nothing is pending, consumes the held fee once, writes one ledger row, switches item reservations/current build, preserves absolute stamina with a downward clamp, computes unspent points from current earned points, and clears pending state. Task 7 alone owns chronological settlement, the global cutoff/barrier and checkpoint advancement; call this primitive after prior-slot settlement and before new-slot snapshots. It does not advance a checkpoint, award rewards or implement a scheduler.

Task 8 sale/list/discard commands must take the same locks and require no active or pending item reservation. `pending_build_items` tracks every selected item even when it is also currently equipped; the item guard rejects deletion, transfer, quantity/stat changes while reserved. Replacement/cancel releases only pending reservations, retaining current equipment. Wallet money includes held funds; spendable money is money minus held reservations. Fees leave the wallet only at activation.

The controller authorized the deliberate local reset/replay exception to service preservation. The existing Edge runtime remained up (no manual serve restart), real Edge tests passed afterward, and preview port 3000 returned HTTP 200. Capture reset/startup output to ignored logs and never publish raw credentials.

Task 4 uses Supabase CLI **2.120.0**, supabase-js **2.117.3**, npm Deno **2.9.6**, and PostgreSQL test driver **postgres 3.4.7**, all pinned. Node **22.19.0** and Docker **29.8.2** were verified; the local database image is PostgreSQL **17.11.0.004**. The test driver provides independent pooled SQL transactions and trusted local fixture setup; production mutations use Supabase RPC, not this driver.

Only the local `Cloudiator` stack is used here. Do not link, reset, or otherwise reuse unrelated hosted projects. Never print `supabase status` credentials, gateway configuration, or local environment files. The test runner reads status into memory and refuses non-loopback URLs. CLI status/telemetry and Docker may require the approved Windows sandbox escalation.

## Fresh checkout

**Line endings on Windows (Task 23 final review).** `.gitattributes` (`* text=auto eol=lf`, `7d36068`) checks every text
file out with LF, also where `core.autocrlf=true`. A Windows clone made before that commit keeps its CRLF working files
after a merge or pull, with `git status` clean: git rewrites only the files a merge changes (the final review found 116
`i/lf w/crlf` files and 8 mixed in such a clone). With a clean tree (commit or stash first; ignored files such as
`.env.edge.local` are left alone), rewrite every tracked file once from the index, or clone afresh:

```powershell
git status --short   # must print nothing
git rm -r --cached . -q
git reset --hard
git ls-files --eol   # every text file must show w/lf (binary files w/-text)
```

Apply any SQL source, and run Task 24's `db push`, only from such an LF working copy: a CRLF copy stores CRLF in every
function body, so the hosted bodies would not match the recorded fingerprints (the Task 23.8 observation under M22).

```powershell
npm ci
npx supabase --help
npx supabase start --help
npx supabase start --exclude studio,realtime,storage-api,imgproxy,mailpit,logflare,vector,supavisor *> .supabase-start.log
npx supabase db reset --help
npx supabase db reset --local --no-seed --yes
```

The ignored startup log contains local credential output. Inspect only sanitized errors, never paste the complete log. In a second terminal, start the local Edge function:

```powershell
'GAME_ALLOWED_ORIGINS=http://127.0.0.1:3000' | Set-Content .env.edge.local
# Task 7: append a random worker secret without displaying it.
node -e "require('fs').appendFileSync('.env.edge.local','GAME_WORKER_SECRET='+require('crypto').randomBytes(32).toString('base64url')+'\n')"
npx supabase functions serve --help
npx supabase functions serve --env-file .env.edge.local
```

Then run:

```powershell
npm run test:db -- tests/db/identity.test.ts
npm test
npm run typecheck
```

The database suite resets **game tables in the local stack**, creates real Auth test users through the admin API, installs Google identities using trusted operator SQL, and signs only local test JWTs. This exercises real Auth `getUser`, PostgREST/RLS, SQL transactions, and the running Edge HTTP endpoint. It does not test Google's hosted OAuth exchange. `directEdge` uses the local database container's curl client to reach the Edge container through Docker networking, with bearer credentials passed on stdin. Local test users are disposable and removed by the next database reset. No test identity or clock-control endpoint exists in production code.

`npm run typecheck` must pass TypeScript, pinned Deno `check --frozen` on the actual Edge entrypoint, and an actual Deno runtime smoke test. The app compiler excludes only the Deno entrypoint and Deno test; their imported shared modules remain covered by both compilers. `supabase/functions/deno.lock` pins Deno's dependency graph separately from npm's lockfile.

## SQL source iteration and deployment artifact

Before `db pull`, run the pinned CLI against the source-applied local schema
with `db lint --local --schema public,private --fail-on warning`. Repeat on
the clean migration-only replay. Avi approved the pre-generation check on
2026-11-08 after the first M30 replay surfaced 12 lint warnings. The corrected
M30 replay passed lint.

Source: `supabase/sql/01-identity.sql` uses guarded DDL and replaceable functions/view/policies for controlled local reapplication. The deployable **M01 is `supabase/migrations/20261012050952_identity.sql`**. It was generated by the CLI from tested database state, inspected, reset/reapplied, and tested. Committed migrations are immutable; create a new migration for future changes.

Discover flags before use:

```powershell
npx supabase db query --help
npx supabase db advisors --help
npx supabase db pull --help
npx supabase migration list --help
```

The tested CLI 2.120.0 invocation `npx supabase db query --local --file supabase/sql/01-identity.sql` fails with `cannot insert multiple commands into a prepared statement`. This is a version-scoped observed limitation. Single-statement `db query --local` works. For this multi-statement source, the verified local psql fallback is:

```powershell
Get-Content supabase/sql/01-identity.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1
npx supabase db advisors --local --type all --level info
npx supabase db lint --local --schema public,private --fail-on warning
npx supabase db pull identity --local --schema public,private --yes
npx supabase migration list --local
```

Inspect the exact generated path, grants, function privileges, security-invoker view, RLS, constraints, and private schema before staging. Never invent timestamps. Do not use the source file as a second migration on deployment. `db pull` can label the local database as “remote” in its progress/history messages; `--local` selects the local stack. Replaying with `db reset --local --no-seed --yes`, rerunning the integration suite, and rerunning advisors is a separate required check from source iteration. The initial uncommitted drafts `20261012050407` and `20261012050628` were discarded using local `migration repair --status reverted` and exact-file removal before the final M01; they were never committed or deployed.

When assembling dollar-quoted SQL in JavaScript, use a replacement callback
or slice and assert the preserved delimiters before applying the source.
Task 6C observed replacement-string substitution collapse `$$` to `$`.
The local psql transaction rolled back. The callback-based composition
preserved the delimiters and applied successfully. See parent
`logs/p18-task6c-20261107-44493f5/`.

## Fixtures that temporarily replace schema

Before a fixture commits historical trigger DDL, capture the installed
`pg_get_triggerdef(oid, false)` definitions. Restore the
captured definitions transactionally in `finally` after the test sessions
finish and compare the canonical definitions byte for byte.

In 1.8 Task 6A, the historical M28 backfill fixture overwrote the live
`titles_on_ledger` dungeon predicate. The corrected fixture restored all
seven installed definitions. The before/after comparison passed after the
287-case affected DB run. See parent `logs/p18-task6a-20261107-6128c0e/`.

## Protected owner query and command boundary

Task 5 can call the authenticated publishable-key client:

```typescript
const { data, error } = await client.from('owner_state').select('state').maybeSingle();
// error: surface the read failure; never interpret it as "no character".
// data === null: verified account has no gladiator; show creation.
// data.state: the canonical OwnerState DTO, ready for the management UI.
```

`public.owner_state` has `owner_id` and `state` columns. Select only `state`; ownership is enforced by the security-invoker view's underlying owner-only RLS policies. A no-character account returns zero rows; other owners see zero rows; anonymous callers lack SELECT permission. The same owner restrictions cover every base game table holding a character's private state. Since M13, only the sanitized public projections are readable without a session, read-only (see "Task 13.1: visitor read access" at the top of this guide). All client mutations and both command RPCs are denied to `anon`/`authenticated`. `private` is not exposed and grants no client USAGE. The service-role client is backend-only and calls SECURITY INVOKER RPCs. Creation results are `{ok:true, receiptId, value:{gladiatorId}}`; query `owner_state` afterward.

`create_gladiator(actor_id uuid, operation_id uuid, input jsonb)` consumes trusted backend preparation containing `{command, starterItems, staminaMaximum}`. HTTP accepts only canonical `GameCommand`; players cannot submit the prepared envelope, owner IDs, authoritative inventory, rolls, or stamina. `prepareCreation` uses the reviewed domain allocation/build/catalog/stats functions. SQL revalidates exact shapes, name/allocation/integer/catalog constraints, serializes each account, enforces global case-insensitive names, and writes initial state/items/ledger/receipt atomically. Account-scoped operation replay compares the original JSON command; a changed payload returns conflict. Successful and business-conflict receipts are durable. Invalid requests do not create receipts. Separate database-backed rolling limits count 60 authenticated attempts/minute and five creation attempts/minute; retries count too. The handler charges the general limit once and then the creation limit by parsed kind, including invalid creation payloads.

`loadOwnedInventory(actor)` queries the verified actor's gladiator and items on the server; later build commands must use it. Other valid command kinds return `unavailable` until their owning tasks implement transactions. No frontend read adapter is added here. Task 5 owns live owner loading; Task 10 owns public reads. Task 7 must replace the initial orientation projection with real activities and preserve the stored slot boundary. Task 8 owns progression/peak-strength processing. Pending builds and fee reservations have storage now; activation/refunds belong to Tasks 6–7. Future plans/seeds must remain in `private`, not owner-readable tables or receipts.

## CORS and hosting follow-up

The handler requires exact origins from backend `GAME_ALLOWED_ORIGINS`, emits an exact matching allow-origin header, rejects other Origin values before Auth/database work, and uses bearer JWTs rather than cookies. Missing Origin supports non-browser authenticated clients. Local configuration has no hosted credentials; Google OAuth credentials, provider enablement, callback, exact production redirects and origins remain Task 24.

Observed local exception: CLI 2.120.0's Kong 2.8.1 `functions-v1` route installs its default CORS plugin and rewrites the handler's allow-origin header to `*`. Official [CLI configuration](https://supabase.com/docs/guides/local-development/cli/config) and CLI help did not expose a supported gateway CORS override; official [Edge CORS guidance](https://supabase.com/docs/guides/functions/cors) places header handling in the function. No generated gateway configuration was changed. Controller-approved tests preserve exact headers and denial behavior through direct Edge HTTP, characterize the gateway wildcard, and prove gateway bad-origin POST returns 403 with no state change. **Task 24 must verify hosted exact-origin headers and origin denial before launch**; a hosted mismatch requires a documented supported boundary or explicit options, not silently accepting wildcard CORS. This local exception is not a production release approval.

Advisors can report informational unused FK/ownership indexes immediately after a reset. Keep the indexes: they support required ownership queries and FK maintenance, and a new database's statistics are not workload evidence. No warning/error or SQL lint finding is accepted for this checkpoint. Detailed run evidence lives in `docs/implementation/task-04-report.md`.
