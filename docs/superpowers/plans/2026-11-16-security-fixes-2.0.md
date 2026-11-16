# Pre-2.0 Security Fixes Implementation Plan (S-01 to S-07)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Check each finding of the 2026-11-15 static security review at runtime on the local stack and fix every one that reproduces, before 2.0 work starts: free changes that write no receipt when nothing changes and are capped per game day (S-01), bounded public history reads (S-02), rate budgets on Game Info (S-03), Marketplace buying from level 3 (S-04), revoked sessions refused on the command path (S-05), a Game Info audit trail (S-06) and feedback text kept out of receipts (S-07).

**Architecture:** One task pair per finding: a RED regression on the local stack that asserts the secure behaviour (its failure is the runtime verdict on the static finding; it is committed as `it.fails`), then the fix that turns it into a plain `it`. All SQL goes into one reapplicable source, `supabase/sql/32-security-fixes.sql`, one section per finding, applied to the local stack through labelled psql while iterating; Task 15 generates M38 from it by the M33–M37 route. Edge changes: `game-info` rate budgets and, only if S-05 reproduces, the shared verifier. Client changes: the history reads, the free-change and Marketplace texts, the Buy button, the Game Info 429 line. Everything stays local.

**Tech Stack:** Supabase Postgres 17 (local stack, CLI 2.120.0, pg-delta), PostgREST, local Auth (GoTrue), Deno Edge functions, Next.js 16 static client, React, Vitest 5.0.3 (`it.fails`), Playwright (private config `node_modules/.cache/pw-design.config.mjs`, port 3500), Node 22.19, Windows PowerShell 5.1 and Git Bash.

**Spec:** `docs/security/2026-11-15-static-review.md` (findings S-01 to S-07 with file:line evidence and proposed regressions) and `docs/ROADMAP.md` "Before 2.0: security pass, penetration test and scaling". Avi's decisions of 2026-11-16 (first block below) bind wherever they narrow the review's recommendations. Project rules: `AGENTS.md`; route and evidence pattern: `docs/operations/migrations.md` (the M37 record), `docs/operations/verification-gates.md`.

## Global Constraints

Decisions (Avi, 2026-11-16):
- S-01: a free change that changes nothing answers success without writing a receipt; wear-title, change-appearance and set-tournament-opt-in share one per-account budget of 200 changes per game day (game day = `floor(private.planning_now_ms() / 14400000)`); over it the existing code `daily-limit` (HTTP 409), shown as `Too many changes today. Try again tomorrow.`; replays of an existing receipt still answer from the receipt.
- S-02: the history views lose SELECT for `anon` and `authenticated`; clients read through two RPC functions that require a gladiator id and cap a page at 20 rows (`HISTORY_PAGE`, `src/lib/api/reads.ts:1205`); service_role keeps SELECT on the views.
- S-03: `game-info` charges the same atomic per-account budget as `game-command` (`public.consume_command_rate(actor, false)`, 60 a rolling minute, shared) after Auth and before the store RPC; the MCP credential has its own budget of 60 a rolling minute; over budget: HTTP 429 `{ ok: false, code: 'rate-limited', retryAfterMs }`.
- S-04: `buy-listing` requires the buyer's gladiator `level >= 3`, enforced in SQL, refusal code `level-required` (new, HTTP 409, no receipt); the Buy button is disabled below level 3 with the reason `Buying unlocks at level 3`; selling, listing, the shops and the 100 starting gold are unchanged.
- S-05: first a real-session test (real Auth session, global sign-out, the old access token reused on `game-command`, `game-info` and an owner-only Data API read). Only if commands still work: both Edge functions check the token's `session_id` against `auth.sessions` through a backend-only path before any write. Owner-only reads keep the JWT lifetime as an accepted, documented residual.
- S-06: an append-only private audit table of Game Info save, publish and feedback-answer events (actor, MCP flag, tab, version or feedback id, time, SHA-256 content digest; never content), written in the same transaction; no client access.
- S-07: the send-feedback receipt stores lengths instead of the text and details (the digest stays in `request_digest`); replay still detects a reused operation id with another payload; existing receipts stay unchanged (immutable); the residual goes to the privacy review.
- Parallel change, no task here: Codex replaces the CSP's `'unsafe-inline'` with script hashes on `codex/2.0-csp-hashes`. Do not edit `scripts/build-headers.mjs`, `scripts/verify-static.mjs` or `tests/static.test.ts` in this plan.

Rules:
- Worktree `C:\Avi\Studies\Projects\Cloudiator\design`, branch `claude/2.0` (from `04afdb8`). Stage only the task's files by path (`git add <paths>`). Never bare `git stash`. Another agent may commit in this worktree: on an index lock, wait and retry. Never touch `...\Cloudiator\claude` or `...\codex`.
- Offline, installed tools only; no package downloads. Never print `supabase status`, keys, JWTs, session or refresh tokens, passwords or `.env*`. S-05's tokens live only in memory.
- Local only. M38's hosted push (structured `--skip-vault` dry run per AGENTS.md), the `game-command`/`game-info` deploys, the 2.0 client and publication of the Wiki draft each need Avi's go. Release order goes in the M38 record (Task 15).
- No other game number changes: prices, fees, listing limits, starting gold, rewards, rules and catalog stay as they are.
- SQL: one new source `supabase/sql/32-security-fixes.sql`, framed as `31-history-sellers.sql` (a header comment naming each section, `begin;` … `notify pgrst, 'reload schema'; commit;`), reapplicable on M37 (`create or replace`, `if not exists`, `drop … if exists`). Each restated function is copied from its latest source and changed only as its task says: same signature, `language`, `security invoker`, `set search_path=''`, revokes and grants. M01–M37 are never edited. M38 is generated once, in Task 15.
- Every function is invoker with an empty search path; no SECURITY DEFINER (the access audit reports it as a finding). `anon` and `authenticated` gain EXECUTE on exactly the two history functions (Task 4) and nothing else.
- Source iteration (`docs/operations/migrations.md`, "SQL source iteration"): check the container `supabase_db_Cloudiator` has label `com.supabase.cli.project=Cloudiator` and port 54322, then pipe the LF file to `docker exec -i supabase_db_Cloudiator psql -X -U postgres -d postgres -v ON_ERROR_STOP=1`; exit 0; log to the task's evidence folder.
- Evidence: parent `logs/p20-security-20261116/` (`C:\Avi\Studies\Projects\Cloudiator\logs\p20-security-20261116\`), one subfolder per task (`t01` … `t16`), `NOTES.txt` and `VERDICTS.txt` at its root. Hash every copied or written helper script before its first run (AGENTS.md "Audit reader provenance").
- DB tests run only through `<evidence>/run-db.mjs` (copied in Task 1 from `logs/p19-m37-history-sellers-20261113/run-db.mjs`): it refuses an Edge bind outside `design`, refreshes Edge access times, waits for a settled runtime and compares Edge StartedAt; exit 86 means discard and rerun. Nothing else builds, browses or edits in `design` during a DB run. After an Edge source edit, the wrapper's settle period absorbs the container restart.
- RED convention: the first task of each finding writes cases that assert the secure behaviour, runs them as plain `it`, and keeps the log; the failure must be the named assertion, not an error or timeout. Reproduced: commit them as `it.fails` with the comment `// <ID> RED (runtime check 2026-11-16): becomes it in Task <n>.` Not reproduced: keep them as plain `it` (a regression guard), record evidence and skip the fix task. Either way add one line to `VERDICTS.txt`: ID, reproduced yes/no, log path, observed values.
- New tables get a class in `tests/performance/capacity-model.ts` `TABLE_CLASSES`; per-account state tables are truncated by `resetIdentity` (`tests/fixtures/db.ts:75`); `reapplyEconomy()`'s chain (`tests/db/economy.test.ts:68`) ends with `'32-security-fixes.sql'` from Task 2 on (32 restates `wear_title` from SQL22, `send_feedback` from SQL28 and `review_feedback` from SQL31).
- Browser: only `--config node_modules/.cache/pw-design.config.mjs` (recreate it from `playwright.config.ts` on port 3500 if `npm ci` removed it); both projects (desktop, mobile); never build during a browser run; a new or changed fixture-only case skips the production run and the task runs its specs once in production mode after the isolated build (`docs/operations/verification-gates.md`, "Fixture-only browser cases").
- Before each commit: the task's focused DB files through the wrapper, `npm run typecheck` (tsc and the Deno checks of the Edge entry points), `npx vitest run`, the task's browser specs on both projects. Report every failure by name, including ones the task did not cause.
- Player docs: bullets go to an in-progress `## 2.0 — Payments and balance (in progress, not yet released)` section with `### Built` above `## 1.9.1` in `docs/CHANGELOG.md` (create it if absent; plain text, one line, at most 240 characters, the section at most 20 bullets); a row per bullet in `docs/FEATURES.md` (version 2.0, status Built); `docs/game-info/wiki.draft.json` stays within 14,000 bytes (`tests/db/game-info.test.ts` "accepts both local drafts"). The S-04 Future Updates entry stays until the release.

## Review Focus

1. A Marketplace buyer at the level boundary or behind the world: level 2 is `level-required` with no receipt, so the same operation buys once the gladiator reaches level 3; level 3 buys; a level-2 buyer whose world is behind gets `processing`, not `level-required`; the Buy button follows the owner's level after a refresh. → Task 8.
2. The free-change budget at its edges: the 200th change passes, the 201st is `daily-limit` and changes nothing; replaying an earlier receipt still answers while at 200; a no-op at 200 still answers `ok`; the next game day starts at 1. → Task 2.
3. A retried no-op operation id: it answers `ok` again (never `conflict`), and when another change came between, the retry applies its value (it holds no receipt); accepted and pinned. → Task 2.
4. History function inputs: a null gladiator id, an unknown kind, half a cursor or an over-long cursor id are refused (HTTP 400) and the client shows `unavailable`; a gladiator without history gets zeros and an empty page; a tournament bout cursor (colons in its id) pages correctly. → Task 4.
5. A rate-limited Game Info save: a 429 keeps the editor's text and says to wait, and a later Save with the same expected version succeeds; the MCP bridge returns `rate-limited` with its retry time. → Task 6.

---

### Task 1: S-01 runtime check (RED)

**Files:**
- Create: `tests/db/free-changes.test.ts`
- Evidence: `<evidence>/NOTES.txt`, `<evidence>/run-db.mjs`, `<evidence>/t01/`

**Interfaces:**
- Consumes: `account`, `creation`, `directEdge`, `admin`, `sql`, `resetIdentity` from `tests/fixtures/db.ts`; `createDatabase(admin)`.
- Produces: the two RED cases Task 2 turns green, named below.

- [ ] **Step 1: Preflight, once for the plan, into `NOTES.txt`:** `git status --short` shows only `?? .superpowers/`; the DB container's label and port as above; `SUPABASE_TELEMETRY_DISABLED=1 npx.cmd --offline --no-install supabase migration list --local` lists M01–M37 ending `20261113084225`; `docker inspect -f '{{range .Mounts}}{{println .Source}}{{end}}' supabase_edge_runtime_Cloudiator` shows `.../Cloudiator/design/supabase/functions`. Copy `run-db.mjs` from `logs/p19-m37-history-sellers-20261113/`, change only its header comment, record its SHA-256.
- [ ] **Step 2: Write the cases.** The gladiator comes from `database.createGladiator(…, { ...creation(), appearance: LOOK_A })` (`creation()` alone stores no look; take two valid looks `LOOK_A`, `LOOK_B` as `tests/db/change-appearance.test.ts` does); operator SQL then sets its `processed_slot_index` to the current slot (as `tests/db/arena.test.ts:78` places a character) so the opt-in is not `processing`.
  - `it('writes no receipt for a free change that changes nothing, through the real Edge path (S-01)')`: through `directEdge`, `wear-title` with `titleId: null` twice (fresh UUIDs, no title worn), `change-appearance` with the gladiator's current look, `set-tournament-opt-in` with its current value; each is `status 200` with `ok: true`; the account's `public.operation_receipts` count is unchanged.
  - `it('accepts at most 200 free changes in a game day, then daily-limit with nothing written (S-01)')`: 200 `admin.rpc('change_appearance', …)` calls alternating two valid looks with fresh UUIDs all answer `ok: true`; the 201st answers exactly `{ ok: false, code: 'daily-limit' }`, the stored look is the 200th's and the receipt count is the baseline plus 200.
- [ ] **Step 3: Run** `node <evidence>/run-db.mjs tests/db/free-changes.test.ts` into `t01/red-db.log`. Expected: both FAIL on their assertions (receipt count +4; the 201st `ok: true`). Record the verdict per the RED convention.
- [ ] **Step 4: Mark and commit.** `it.fails` per the convention; rerun (passes). Commit `test: S-01 runtime check, no-op free changes write receipts and are unlimited (RED)`.

### Task 2: S-01 fix, no receipt for no-ops and 200 free changes a game day

**Files:**
- Create: `supabase/sql/32-security-fixes.sql` (header and section S-01)
- Modify: `supabase/functions/_shared/contracts/commands.ts:24` (types, `daily-limit` doc), `supabase/functions/_shared/backend/database.ts:232-259`, `supabase/functions/_shared/backend/http.ts` (`statusFor` doc), `src/lib/api/gateway.ts:262-290`, `src/lib/api/command-attempt.ts`, `src/features/character/ChangeLookDialog.tsx:109-112`, `src/features/messages/TitleNotices.tsx:69-72`, `src/features/titles/TitlePicker.tsx:190-193`, `src/features/tournaments/TournamentPanel.tsx:607-612`, `tests/db/economy.test.ts:68`, `tests/performance/capacity-model.ts`, `tests/fixtures/db.ts` (`resetIdentity`), `tests/db/access-matrix.test.ts` (`SERVICE_ROLE`), `docs/CHANGELOG.md`, `docs/FEATURES.md`
- Test: `tests/db/free-changes.test.ts`, `tests/db/change-appearance.test.ts:84,103`, any case in `tests/db/titles.test.ts`, `tests/db/awards.test.ts`, `tests/db/tournaments.test.ts:190-222` or `tests/db/idle.test.ts` that asserts a receipt for an unchanged value, `tests/api/live-gateway.test.ts`, `tests/features/look-change.test.ts`, `tests/features/title-notices.test.ts`, `tests/browser/messages.spec.ts`, `tests/browser/titles.spec.ts`, `tests/browser/tournament.spec.ts`

**Interfaces:**
- Produces (SQL, section S-01): table `private.free_changes(owner_id uuid primary key references auth.users(id) on delete cascade, game_day bigint not null check (game_day >= 0), used integer not null check (used between 1 and 200))`, RLS on, a `backend_only` policy for service_role as `private.command_attempts` has, service_role SELECT, INSERT, UPDATE and no other grant. `private.charge_free_change(actor_id uuid) returns boolean` (plpgsql, volatile, EXECUTE for service_role only; its caller holds the account lock): no row or another game day → `(day, 1)`, true; same day under 200 → `used + 1`, true; at 200 → false, nothing written.
- Produces (SQL): `public.wear_title` (from `22-titles.sql:433`), `public.change_appearance` (`18-messages.sql:186`) and `public.set_tournament_opt_in` (`09-tournaments.sql:137`) restated with one change after every existing refusal (opt-in: after `processing`): the requested value equals the stored one (worn title, null included; appearance jsonb; opt-in boolean) → `{ok: true, value: <today's value object>}` with no `receiptId` key, no receipt and no charge; otherwise `private.charge_free_change(actor_id)` false → `{ok: false, code: 'daily-limit'}`, no receipt; otherwise today's update, receipt and result.
- Produces (TS): `export type FreeChangeResult<T> = CommandResult<T> | { ok: true; value: T }` in contracts; `setTournamentOptIn` returns `FreeChangeResult<OptInValue>`, `changeAppearance` `FreeChangeResult<ChangeAppearanceValue>`, `wearTitle` `FreeChangeResult<WearTitleValue>`; in the gateway, `const FREE_CHANGE_KINDS = ['wear-title', 'change-appearance', 'set-tournament-opt-in']`: a 2xx `{ ok: true, value: <non-null object> }` without `receiptId` for those kinds returns `{ ok: true, receiptId: '', value }` (as read marks do); `export const DAILY_CHANGES_TEXT = 'Too many changes today. Try again tomorrow.'` in `command-attempt.ts`.

- [ ] **Step 1: Failing DB cases** in `free-changes.test.ts`. Task 1's cases become plain `it`. Add:
  - `it('counts only real changes: the 200th passes, the 201st is daily-limit, a replay and a no-op still answer, and the next game day starts again (S-01)')` (Review Focus 2): seed `private.free_changes` at (current day, 198) by operator SQL; two look changes pass (`used` 199, 200); a third is `daily-limit` with the look and row unchanged; a title change and an opt-in change are `daily-limit` too (one shared budget); the replay of the 200th (same id and body) answers its stored result; a no-op answers `ok: true` without a receipt; with `game_day` set back one day the next change passes and `used` is 1.
  - `it('re-evaluates a retried no-op operation: no conflict, and it applies when another change came between (S-01, accepted)')` (Review Focus 3): operation X (`titleId: null`, nothing worn) answers `ok` with no receipt; operation Y wears an earned title; X again answers `ok`, the worn title is null and X now has a receipt; X once more replays that receipt.
  - `it('charges nothing for a refusal (S-01)')`: an unheld title (`invalid`), an invalid look (`invalid`), an account without a gladiator (`not-found`) and an opt-in while `processing` leave `used` unchanged and write no receipt.
  - `change-appearance.test.ts:103` now expects `{ ok: true, value: { appearance: LOOK, receivedAtMs: expect.any(Number) } }` with no `receiptId` and no receipt; `:84`'s title says "within the day's 200". Adjust only the named cases in the other DB files.
- [ ] **Step 2: Failing unit and browser cases.** `live-gateway.test.ts`: `{ ok: true, value: { titleId: null, receivedAtMs: 5 } }` with status 200 for `wear-title` returns `{ ok: true, receiptId: '', value: { titleId: null, receivedAtMs: 5 } }`, likewise for the other two kinds; the same body for `buy-shop` is `{ ok: false, code: 'unavailable' }`. Browser, both projects, live-routed as each spec already routes its command: the look dialog (`messages.spec.ts`), the title picker (`titles.spec.ts`) and the tournament registration (`tournament.spec.ts`) answered `409 { ok: false, code: 'daily-limit' }` each show exactly `Too many changes today. Try again tomorrow.`, keep the previous value, and the next attempt carries a new operation id.
- [ ] **Step 3: Run and watch them fail** (DB through the wrapper; units with `npx vitest run <files>`; browser specs).
- [ ] **Step 4: Implement.** Write 32's header and section S-01; apply 32 by the source-iteration route (`t02/apply.log`); the TS changes above; the four panels show `DAILY_CHANGES_TEXT` on `daily-limit` (`keepsAttempt('daily-limit')` stays false); `reapplyEconomy()` chain ends with `'32-security-fixes.sql'`; `'private.free_changes': { retention: 'player' }`; `resetIdentity` truncates `private.free_changes`; `SERVICE_ROLE` gains the table's three privileges and EXECUTE on `private.charge_free_change(uuid)`.
- [ ] **Step 5: Docs.** Create the 2.0 in-progress section if absent; bullet `Your look, worn title and tournament entry can change up to 200 times a game day in all. Choosing what you already have changes nothing and is not counted.`; FEATURES row "Free changes per game day".
- [ ] **Step 6: Run** `node <evidence>/run-db.mjs tests/db/free-changes.test.ts tests/db/change-appearance.test.ts tests/db/titles.test.ts tests/db/awards.test.ts tests/db/tournaments.test.ts tests/db/idle.test.ts tests/db/economy.test.ts tests/db/access-matrix.test.ts`, `npm run typecheck`, `npx vitest run`, the three browser specs on both projects. All pass. Commit `feat: free changes write no receipt when nothing changes and are capped at 200 a game day (S-01)`.

### Task 3: S-02 runtime check (RED)

**Files:**
- Modify: `tests/db/history.test.ts` (a new `describe('bounded history reads (S-02)')`)
- Evidence: `<evidence>/t03/`

**Interfaces:**
- Consumes: the file's own `player`, `arena`, `expedition` helpers; `anonymous`, `account`.
- Produces: the RED case Task 4 turns green.

- [ ] **Step 1: Write the case** `it('refuses visitors and players an unfiltered read of the history views (S-02)')`: two gladiators with settled Arena and expedition history (the file's helpers). `anonymous.from('gladiator_history_reads').select('*', { count: 'exact' })` and `anonymous.from('gladiator_history_counts').select('*')`, with no gladiator filter, each return `error.code === '42501'` and no data; the same two reads with a signed-in player's client too.
- [ ] **Step 2: Run** `node <evidence>/run-db.mjs tests/db/history.test.ts` into `t03/red-db.log`. Expected FAIL: rows of both gladiators and a population-wide exact count come back. Record the returned row count and exact count in `VERDICTS.txt`.
- [ ] **Step 3: Mark and commit** per the RED convention: `test: S-02 runtime check, history views answer unfiltered reads (RED)`.

### Task 4: S-02 fix, history through two bounded functions

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-02), `src/lib/api/reads.ts:1263-1296`, `tests/fixtures/access.ts:10-13`, `tests/db/access-matrix.test.ts:483-529, 689-741` and `SERVICE_ROLE`, `tests/browser/live-routes.ts:120-121, 507-508`
- Test: `tests/db/history.test.ts` (Task 3's case; the view reads at `:184`, `:189`, `:288`), `tests/db/visitor-access.test.ts`, `tests/reads.test.ts:205-232`, `tests/browser/history.spec.ts:351-483`, `tests/browser/away-summary.spec.ts:611`

**Interfaces:**
- Produces (SQL): `public.gladiator_history_page(gladiator_id uuid, history_kind text, after_ms bigint default null, after_entry text default null) returns table(...)` with the 15 client columns of `public.gladiator_history_reads` (every view column except `gladiator_id`), same names and types. plpgsql, stable, invoker, `search_path=''`; the body starts with `#variable_conflict use_column` (the table columns are plpgsql variables). It raises SQLSTATE `22023` when `gladiator_id` is null, `history_kind` is not `arena`, `tournament` or `expedition`, exactly one of `after_ms` and `after_entry` is null, or `after_entry` is longer than 80 characters. Rows: the view's query with the gladiator id and kind applied inside each union branch; cursor `fought_at_ms < after_ms or (fought_at_ms = after_ms and entry_id > after_entry)`; `order by fought_at_ms desc, entry_id`; `limit 20`.
- Produces (SQL): `public.gladiator_history_tally(gladiator_id uuid) returns table(arena bigint, arena_won bigint, tournament bigint, tournament_won bigint, expedition bigint, expedition_won bigint)`, same function settings, `22023` for a null id, exactly one row (zeros without history), from the counts view's query for that gladiator.
- The bodies restate the two view queries, because an invoker function cannot read a view its caller lost SELECT on, and SECURITY DEFINER is an audit finding; the equivalence case below pins them to the views.
- Grants: both functions revoke all from PUBLIC, then EXECUTE for `anon`, `authenticated`, `service_role`. `revoke select on public.gladiator_history_reads, public.gladiator_history_counts from anon, authenticated`; view definitions unchanged.
- Client: `readHistory(client, gladiatorId, kind, cursor?)` and `readHistoryCounts(client, gladiatorId)` keep their signatures and checks and call `client.rpc('gladiator_history_page', { gladiator_id, history_kind, after_ms?, after_entry? }, { get: true })` and `client.rpc('gladiator_history_tally', { gladiator_id }, { get: true })`.
- Tests: `export const CLIENT_FUNCTIONS = ['public.gladiator_history_page(uuid, text, bigint, text)', 'public.gladiator_history_tally(uuid)']` in `tests/fixtures/access.ts`, in the access audit's object format (`oidvectortypes`, comma and space); `OPEN` drops both views.

- [ ] **Step 1: Failing DB cases** in `history.test.ts`. Task 3's case becomes `it`. Add:
  - `it('serves a gladiator its pages and counts through the two functions, equal to the views for that gladiator (S-02)')`: for each kind and for both gladiators (one with more than 20 rows of a kind, among them tournament bouts with equal fought times), every page through `readHistory` as visitor and as player, joined, equals `admin.from('gladiator_history_reads')` filtered by that gladiator and kind and ordered the same; `readHistoryCounts` equals the service-role counts view row.
  - `it('refuses a missing id, an unknown kind and a half or over-long cursor, and answers zeros and an empty page without history (S-02)')` (Review Focus 4): direct `anonymous.rpc` calls with those inputs return `error.code === '22023'`; `readHistory` on them is `GatewayReadError('unavailable')`; a gladiator without history has `{ rows: [], nextCursor: null }` and `NO_HISTORY`.
  - The view reads at `:184`, `:189` and `:288` move to the functions (visitor) or to `admin` (service_role).
- [ ] **Step 2: Failing access cases.** `access-matrix.test.ts`: anon's whole set adds `function <fn> anon EXECUTE` for `CLIENT_FUNCTIONS`; rename `'grants authenticated users no write on any table and no execute on any function'` to `'... and execute only on the two history functions'` with its function rows equal to `CLIENT_FUNCTIONS`; the no-definer case's client-role function rows are exactly `CLIENT_FUNCTIONS` for `anon` and `authenticated` and none for PUBLIC, and both functions are invoker, `search_path=""`, volatility `s`; the M37 case: the two views keep `service_role SELECT` only; `SERVICE_ROLE` gains EXECUTE on both functions. `visitor-access.test.ts` follows `OPEN` and adds that a visitor's view read is `42501`.
- [ ] **Step 3: Failing client cases.** `tests/reads.test.ts`: the request path is `/rest/v1/rpc/gladiator_history_page` with method GET and query `gladiator_id` (lowercased), `history_kind`, and `after_ms`/`after_entry` only with a cursor; counts read `/rest/v1/rpc/gladiator_history_tally`. Browser: `live-routes.ts` serves both functions from the same `data.history` rows (filter by gladiator and kind, apply the cursor, 20 a page) instead of the two view routes; `history.spec.ts` and `away-summary.spec.ts` count and fail the function paths.
- [ ] **Step 4: Run and watch them fail.**
- [ ] **Step 5: Implement** section S-02, apply 32, change the two reads.
- [ ] **Step 6: Plan and timing evidence.** As postgres with `set role anon`, `explain (analyze, buffers)` both functions for the seeded gladiator with the most rows; save to `t04/explain.txt`.
- [ ] **Step 7: Run** `node <evidence>/run-db.mjs tests/db/history.test.ts tests/db/access-matrix.test.ts tests/db/visitor-access.test.ts tests/db/arena.test.ts tests/db/tournaments.test.ts`, `npm run typecheck`, `npx vitest run`, `history.spec.ts` and `away-summary.spec.ts` on both projects. Commit `feat: history reads through two bounded functions; the history views closed to clients (S-02)`.

### Task 5: S-03 runtime check (RED)

**Files:**
- Create: `tests/db/game-info-rate.test.ts`
- Modify: `tests/fixtures/db.ts:126` (`directEdge` gains a 4th parameter `fn: 'game-command' | 'game-info' = 'game-command'`, the path of its URL)
- Evidence: `<evidence>/t05/`

**Interfaces:**
- Produces: `directEdge(token, body, origin?, fn?)`, used by Tasks 6 and 9; the RED case Task 6 turns green.

- [ ] **Step 1: Write the case** `it('answers 429 to a signed-in non-editor after 60 Game Info requests in a minute, through the real Edge path (S-03)')`: a fresh `account()` (no editor row) sends `{ tab: 'wiki', action: 'read' }` 61 times through `directEdge(…, 'game-info')`; the first 60 are `403 { ok: false, code: 'forbidden' }`, the 61st is `429` with `code: 'rate-limited'` and a positive whole `retryAfterMs`. The run is void unless all 61 finish within 50 s (assert it).
- [ ] **Step 2: Run** into `t05/red-db.log`. Expected FAIL: the 61st is 403. Record the verdict.
- [ ] **Step 3: Mark and commit** `test: S-03 runtime check, game-info has no rate budget (RED)`.

### Task 6: S-03 fix, rate budgets on Game Info

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-03), `supabase/functions/_shared/backend/game-info.ts:21-28, 75, 91-137`, `supabase/functions/game-info/index.ts`, `src/features/game-info/game-info-client.ts:8, 89-103`, `src/features/game-info/feedback-review.ts:14-36`, `src/features/game-info/GameInfoEditor.tsx:9-11`, `src/features/game-info/FeedbackReview.tsx`, `scripts/game-info-mcp.mjs:32, 68`, `tests/fixtures/db.ts` (`resetIdentity`), `tests/performance/capacity-model.ts`, `tests/db/access-matrix.test.ts` (`SERVICE_ROLE`)
- Test: `tests/db/game-info-rate.test.ts`, `tests/backend/game-info.test.ts`, `tests/db/feedback.test.ts:78-93` (`ownerEndpoint` passes the new dependencies, real RPCs), `tests/db/game-info.test.ts` (any handler it builds), `tests/browser/game-info-editor.spec.ts`

**Interfaces:**
- Produces (SQL): `private.mcp_attempts(id bigint generated always as identity primary key, attempted_at timestamptz not null default clock_timestamp())` with an index on `attempted_at`, RLS on, `backend_only` policy, service_role SELECT, INSERT, DELETE. `public.consume_mcp_rate() returns integer` (plpgsql, volatile, EXECUTE for service_role only): `pg_advisory_xact_lock(hashtextextended('game-info-mcp', 1))`, then `consume_command_rate`'s algorithm (delete attempts a minute old, count, at 60 return the retry milliseconds, else insert and return null).
- Produces (Edge): `Dependencies` gains `consumeRate(actorId: string): Promise<number | null>` (`consume_command_rate(actorId, false)`: null admits, -1 a system identity, positive the retry ms) and `consumeMcpRate(): Promise<number | null>`. Order: origin, method, body, Authorization header, MCP verification, the MCP action guards (no database work), then MCP → `consumeMcpRate()`, editor → `verifyOwner` → `consumeRate(userId)`, then the store. Positive → `429 { ok: false, code: 'rate-limited', retryAfterMs }`; -1 → `403 forbidden`; a throwing budget call → `503 unavailable`; in all three the store is not called. `errorStatus` gains `'rate-limited': 429`. An editor's Game Info request counts as activity, as every command does (`consume_command_rate` records the owner signal).
- Produces (client): `Code` and `ReviewCode` gain `'rate-limited'` (status 429). Editor line `Too many requests. Wait a minute, then try again. Your text is still here.`; review line `Too many requests. Wait a minute, then try again.` MCP bridge: `refusalCodes` gains `'rate-limited'`; that refusal's tool result is `{ code: 'rate-limited', retryAfterMs }` when the answer carries a whole `retryAfterMs`.

- [ ] **Step 1: Failing backend cases** in `tests/backend/game-info.test.ts`: `it('charges the verified editor the shared command budget after Auth and before the store, and answers 429 with retryAfterMs (S-03)')`; `it('charges the MCP credential its own budget after the forbidden-action checks, never the account budget (S-03)')` (a forbidden MCP publish makes no budget call); `it('answers 403 for a system identity and 503 when the budget cannot be read, without calling the store (S-03)')`.
- [ ] **Step 2: Failing DB cases** in `game-info-rate.test.ts`. Task 5's case becomes `it`. Add `it('shares the 60-a-minute budget with game-command: after 60 Game Info requests a presence is rate-limited too (S-03)')` and `it('limits the MCP credential to 60 requests a rolling minute of its own, and admits again once they age out (S-03)')` (a handler built like `ownerEndpoint` with the real `consume_mcp_rate`; ageing by operator SQL `update private.mcp_attempts set attempted_at = attempted_at - interval '61 seconds'`).
- [ ] **Step 3: Failing browser case** in `game-info-editor.spec.ts`, both projects: `test('a rate-limited save keeps the text, says to wait, and saves after the wait (S-03)')` (Review Focus 5): the first Save is routed to `429 { ok: false, code: 'rate-limited', retryAfterMs: 30000 }`; the editor shows the line above with the edited text intact; the second Save (same `expectedVersion`) succeeds. The MCP script case: a 429 answer gives the tool result `{ code: 'rate-limited', retryAfterMs: 30000 }` with `isError: true`.
- [ ] **Step 4: Run and watch them fail.**
- [ ] **Step 5: Implement** section S-03, apply 32, the handler, `index.ts` (two `database.rpc` calls; an error throws), client, bridge. `'private.mcp_attempts': { retention: 'operational', windowSlots: 1 }`; `resetIdentity` truncates `private.mcp_attempts`; `SERVICE_ROLE` gains the table and the function.
- [ ] **Step 6: Run** `node <evidence>/run-db.mjs tests/db/game-info-rate.test.ts tests/db/game-info.test.ts tests/db/feedback.test.ts tests/db/identity.test.ts tests/db/access-matrix.test.ts`, `npm run typecheck`, `npx vitest run`, `game-info-editor.spec.ts` and `game-info.spec.ts` on both projects. Commit `feat: game-info charges the shared command budget and the MCP credential its own (S-03)`.

### Task 7: S-04 runtime check (RED)

**Files:**
- Modify: `tests/db/market.test.ts` (one case)
- Evidence: `<evidence>/t07/`

**Interfaces:**
- Consumes: the file's `fighter`, `list`, `purchase`, `receipts`, `itemRow` helpers.
- Produces: the RED case Task 8 turns green.

- [ ] **Step 1: Write the case** `it('refuses a fresh level 1 buyer, so starting gold cannot be passed to another account (S-04)')`: the main account lists a tradable item at 100; a fresh `fighter({ money: 100 })` (level 1) buys it; expect exactly `{ ok: false, code: 'level-required' }`, the buyer's wallet 100, the seller's unchanged, the item still the seller's and no receipt for that operation.
- [ ] **Step 2: Run** into `t07/red-db.log`. Expected FAIL: the purchase succeeds. In the same run (a second, unasserted step logged to `t07/farm.txt`) complete the review's cycle: the buyer relists at 2 and the main account buys it back; record both wallets (the main gains 93).
- [ ] **Step 3: Mark and commit** `test: S-04 runtime check, a fresh account can pass its starting gold on (RED)`.

### Task 8: S-04 fix, Marketplace buying from level 3

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-04), `supabase/functions/_shared/contracts/commands.ts:24`, `supabase/functions/_shared/backend/http.ts` (`statusFor` doc), `src/lib/api/gateway.ts:147-148`, `src/features/market/market-text.ts:189-205`, `src/features/market/MarketPanel.tsx:149-179, 212-246, 592`, every client `switch` over `ApiErrorCode` that `tsc` names, `docs/game-info/wiki.draft.json` (`economy`), `docs/CHANGELOG.md`, `docs/FEATURES.md`
- Test: `tests/db/market.test.ts:42` (`fighter` gains `level`, default 3), buyers in `tests/db/economy.test.ts`, `tests/db/hosted-checks.test.ts`, `tests/db/retention.test.ts`, `tests/db/titles.test.ts`, `tests/db/access-matrix.test.ts` (operator SQL sets level 3 before a purchase), `tests/backend/commands.test.ts`, `tests/browser/market.spec.ts`

**Interfaces:**
- Produces (SQL): `private.market_command` restated from `16-launch-feedback.sql:160` with one change: for `buy-listing`, right after the `processing` check, `g.level < 3` returns `{ok: false, code: 'level-required'}` before any receipt is written. Same signature and ACL.
- Produces (TS): `ApiErrorCode` gains `'level-required'` (409 through `statusFor`'s default); the gateway's `API_ERROR_CODES` lists it. In `market-text.ts`: `export const BUYING_LEVEL = 3`, `export const BUYING_LOCKED = 'Buying unlocks at level 3'`, and `marketErrorText('level-required', …)` = `Buying unlocks at level 3.`. `MarketOffers` gains `level?: number | null` (the buyer's `progression.level`, null for a visitor); for another seller's open offer, `level !== null && level < BUYING_LEVEL` disables Buy with reason `BUYING_LOCKED`, which comes before the gold and bag reasons; `MarketPanel` passes `owner.progression.level` for a trader.

- [ ] **Step 1: Failing DB cases** in `market.test.ts`. Task 7's case becomes `it` (`fighter({ money: 100, level: 1 })`). Add (Review Focus 1):
  - `it('lets a level 3 buyer buy; a level 2 buyer is level-required with no receipt and buys with the same operation at level 3 (S-04)')`.
  - `it('answers processing before level-required while the buyer\'s world is behind (S-04)')`: a level-2 buyer with `processed_slot_index` two slots behind gets `processing`.
- [ ] **Step 2: Failing unit and browser cases.** `commands.test.ts`: `statusFor('level-required') === 409`. `market.spec.ts`, both projects: `test('below level 3 every Buy is disabled with "Buying unlocks at level 3" and sends nothing (S-04)')` (owner level 2; the reason is the button's description; the owner refreshed to level 3 enables Buy); `test('a level-required refusal says "Buying unlocks at level 3." (S-04)')` (routed refusal). Existing cases that buy use an owner at level 3.
- [ ] **Step 3: Run and watch them fail.**
- [ ] **Step 4: Implement** section S-04, apply 32, the TS changes; `tsc` names the switches to extend (each gets its panel's generic line or the market text).
- [ ] **Step 5: Docs.** Wiki `economy` body gains `Buying from other players on the Marketplace unlocks when your gladiator reaches level 3; selling, listing and the shops are open from the start.` (keep the document within 14,000 bytes). CHANGELOG bullet `Buying from other players on the Marketplace unlocks when your gladiator reaches level 3. Selling, listing and the shops are open from the start, and new gladiators still get 100 gold.` FEATURES row "Marketplace buying from level 3".
- [ ] **Step 6: Run** `node <evidence>/run-db.mjs tests/db/market.test.ts tests/db/economy.test.ts tests/db/hosted-checks.test.ts tests/db/retention.test.ts tests/db/titles.test.ts tests/db/game-info.test.ts tests/db/access-matrix.test.ts`, `npm run typecheck`, `npx vitest run`, `market.spec.ts` and `game-info.spec.ts` on both projects, and the production-mode check if a fixture-only market case changed. Commit `feat: Marketplace buying unlocks at level 3 (S-04)`.

### Task 9: S-05 runtime check (RED or not reproduced)

**Files:**
- Create: `tests/db/session-revocation.test.ts`
- Modify: `tests/fixtures/db.ts:21` (`account()` also returns `email`)
- Evidence: `<evidence>/t09/`

**Interfaces:**
- Produces in the test file: `realSession(): Promise<{ id: string; email: string; accessToken: string; refreshToken: string; sessionId: string }>`: `account('google')`; `admin.auth.admin.generateLink({ type: 'magiclink', email })`; on a fresh anon client (`persistSession: false`, never the shared `anonymous`) `verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })`; then `admin.auth.admin.updateUserById(id, { app_metadata: { provider: 'google', providers: ['google'] } })`; assert by SQL that the token's `session_id` claim names a row of `auth.sessions` for that user. If the local config refuses the magic link, use a random password set by `updateUserById` and `signInWithPassword` instead, never logged or stored; record which route worked.

- [ ] **Step 1: Write the cases:**
  - `it('a real session reaches game-command, game-info and the owner read before sign-out (S-05 baseline)')`: `create-character` through `directEdge` is 200; `game-info` read is 403 (not an editor, but authenticated); `owner_state` read with the token returns the row.
  - `it('after global sign-out the copied access token is refused by game-command and game-info, and writes nothing (S-05)')`: `admin.auth.admin.signOut(accessToken, 'global')`; `presence` and `change-appearance` (a new look) through `directEdge` are `401 { ok: false, code: 'unauthenticated' }`; the receipt count and look are unchanged; `game-info` read is 403.
  - `it('after global sign-out the refresh token cannot renew the session (S-05)')`: `refreshSession({ refresh_token })` on a fresh client returns an error and no session.
  - `it('after global sign-out an owner-only Data API read with the copied token is answered until the token expires (S-05, accepted residual)')`: characterization; assert what Step 2 observes.
- [ ] **Step 2: Run** into `t09/run-db.log`; record the local Auth image tag (`docker inspect -f '{{.Config.Image}}' supabase_auth_Cloudiator`), `jwt_expiry` 3600 from `supabase/config.toml`, and every observed status in `VERDICTS.txt`.
- [ ] **Step 3: Verdict.** The command case passes → not reproduced on the command path: keep all cases as `it`, skip Task 10. It fails because the token still works → reproduced: mark that case `it.fails` per the convention and do Task 10. The owner-read case is pinned to what was observed either way (expected: still answered, the documented residual).
- [ ] **Step 4: Commit** `test: S-05 runtime check with a real Auth session and global sign-out` (body: the verdict).

### Task 10: S-05 fix, active-session check (only if Task 9 reproduced it)

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-05), `supabase/functions/_shared/backend/auth.ts`, `supabase/functions/game-command/index.ts`, `supabase/functions/game-info/index.ts`, `tests/fixtures/db.ts:15-35`, `tests/db/access-matrix.test.ts`
- Test: `tests/db/session-revocation.test.ts`, `tests/backend/commands.test.ts`, `tests/db/identity.test.ts:96`

**Interfaces:**
- Produces (SQL): `public.session_active(actor_id uuid, session_id uuid) returns boolean` (sql, stable, invoker, EXECUTE for service_role only): a row of `auth.sessions` with that id and user whose `not_after` is null or in the future. First check `has_table_privilege('service_role', 'auth.sessions', 'SELECT')` locally; if false, grant `select (id, user_id, not_after) on auth.sessions to service_role` in 32. If that grant fails (the auth schema is platform-managed), stop and ask Avi; the alternative is a SECURITY DEFINER function, an audit finding that needs his approval.
- Produces (Edge): `makeVerifier(client, sessionActive: (userId: string, sessionId: string) => Promise<boolean>)`: after today's checks, read `session_id` from the token payload (base64url JSON of the second segment; `getUser` verified it), require a UUID, call `sessionActive`; false, missing or an error → `unauthenticated`. Both entry points pass an RPC-backed `sessionActive`.
- Tests: `tokenFor(id, expired?, sessionId?)` puts `session_id` in the payload; `account()` inserts an `auth.sessions` row (operator SQL) and mints its token with that id.

- [ ] **Step 1: Failing cases:** Task 9's case becomes `it`; `commands.test.ts`: a verifier with `sessionActive` false, a payload without `session_id` and a malformed one each reject; `identity.test.ts:96` adds a token without a session refused.
- [ ] **Step 2: Run, watch them fail. Step 3: Implement. Step 4: Run** `node <evidence>/run-db.mjs` (full suite, because every DB test's token changes), `npm run typecheck`, `npx vitest run`. Commit `fix: game-command and game-info refuse a token whose session has ended (S-05)`.

### Task 11: S-06 runtime check (RED)

**Files:**
- Modify: `tests/db/game-info.test.ts` (new describe), `tests/db/feedback.test.ts` (one case)
- Evidence: `<evidence>/t11/`

**Interfaces:**
- Consumes: `game-info.test.ts`'s snapshot restore (`beforeAll`/`afterEach`) and user helpers; `feedback.test.ts`'s `editor`, `player`, `send`, `review`.
- Produces: the two RED cases Task 12 turns green.

- [ ] **Step 1: Write the cases.** Each first asserts `to_regclass('private.game_info_audit')` is not null, then the rows:
  - `game-info.test.ts`: `it('records one audit row for each save and publish, by an editor or the MCP credential, with a digest and no content (S-06)')`: an editor saves the Wiki draft and publishes it, and the MCP credential saves the Future draft (`admin.rpc('edit_game_info', …)`); three rows `(actor, mcp, action, tab, version)` = `(editor, false, 'save', 'wiki', v+1)`, `(editor, false, 'publish', 'wiki', v+2)`, `(null, true, 'save', 'future', w+1)`, each `digest` the SHA-256 of the document's jsonb text.
  - `feedback.test.ts`: `it('records one audit row for each answer, the owner\'s or an approved suggestion, with the answer digest and no text (S-06)')`.
- [ ] **Step 2: Run** both files into `t11/red-db.log`. Expected FAIL: no such relation (null). Also record that two saves leave only the latest document in `private.game_info_drafts` (no earlier revision kept).
- [ ] **Step 3: Mark and commit** `test: S-06 runtime check, Game Info edits leave no audit trail (RED)`.

### Task 12: S-06 fix, the Game Info audit table

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-06), `tests/performance/capacity-model.ts`, `tests/db/access-matrix.test.ts`
- Test: `tests/db/game-info.test.ts`, `tests/db/feedback.test.ts`

**Interfaces:**
- Produces (SQL): `private.game_info_audit(id bigint generated always as identity primary key, at_ms bigint not null check (at_ms >= 0), actor_id uuid, mcp boolean not null, action text not null check (action in ('save','publish','answer')), tab text not null check (tab in ('wiki','future','feedback')), version integer, feedback_id bigint, digest bytea not null check (octet_length(digest) = 32))` with the checks `(actor_id is null) = mcp`, `(action = 'answer') = (tab = 'feedback')`, `(action = 'answer') = (feedback_id is not null)`, `(action = 'answer') = (version is null)`. No foreign keys (the audit outlives accounts and feedback). RLS on with one policy `backend_insert for insert to service_role with check (true)`; revoke all from PUBLIC, anon, authenticated, service_role; grant INSERT to service_role only; `guard_frozen` trigger `before update or delete`. `at_ms` = `floor(extract(epoch from clock_timestamp()) * 1000)`.
- `public.edit_game_info` restated from `26-game-info.sql:107` (as `create or replace`, same ACL): after a successful save, a `save` row with the new version and `sha256(convert_to(document::text, 'UTF8'))`; after a successful publish, a `publish` row with the new version and the published document's digest. `public.review_feedback` restated from `31-history-sellers.sql:188`: after a successful answer, an `answer` row with `(actor_id, mcp, action, tab, version, feedback_id, digest)` = `(actor_id, false, 'answer', 'feedback', null, f.id, sha256(convert_to(reply, 'UTF8')))`. Nothing else changes; refusals write no row.

- [ ] **Step 1: Failing cases.** Task 11's cases become `it`. Add `it('records nothing for a refused save, publish or answer: conflict, invalid or forbidden (S-06)')` and `it('keeps the audit append-only and out of every client\'s and the backend\'s reads (S-06)')`: service_role SELECT, UPDATE and DELETE are refused; postgres UPDATE and DELETE raise `immutable game_info_audit`; no column holds the document or the answer. Access matrix: the table's rows are exactly `relation private.game_info_audit service_role INSERT` and its insert policy; `SERVICE_ROLE` gains INSERT.
- [ ] **Step 2: Run, watch them fail. Step 3: Implement** section S-06, apply 32; `'private.game_info_audit': { retention: 'singleton' }` (editor actions by hand: tiny, kept).
- [ ] **Step 4: Run** `node <evidence>/run-db.mjs tests/db/game-info.test.ts tests/db/feedback.test.ts tests/db/economy.test.ts tests/db/access-matrix.test.ts`, `npm run typecheck`, `npx vitest run`. Commit `feat(db): append-only audit of Game Info saves, publishes and answers (S-06)`.

### Task 13: S-07 runtime check (RED)

**Files:**
- Modify: `tests/db/feedback.test.ts` (one case)
- Evidence: `<evidence>/t13/`

**Interfaces:**
- Produces: the RED case Task 14 turns green.

- [ ] **Step 1: Write the case** `it('keeps no feedback text or details in the permanent receipt (S-07)')`: send feedback whose text and `details.screen` hold a unique marker; as postgres, `request::text` and `result::text` of that operation's receipt do not contain the marker.
- [ ] **Step 2: Run** into `t13/red-db.log`. Expected FAIL. In the same run (logged, unasserted), delete the feedback row as operator and show the owner's client still reads the marker in its receipt.
- [ ] **Step 3: Mark and commit** `test: S-07 runtime check, feedback text stays in the receipt (RED)`.

### Task 14: S-07 fix, lengths instead of the text in feedback receipts

**Files:**
- Modify: `supabase/sql/32-security-fixes.sql` (section S-07)
- Test: `tests/db/feedback.test.ts`

**Interfaces:**
- Produces (SQL): `public.send_feedback` restated from `28-feedback-buyback.sql:131`, same signature and ACL, two changes. The receipt's `request` is `{kind: 'send-feedback', operationId, category, textLength: char_length(c->>'text'), detailsLength: octet_length((c->'details')::text) or null when details is null}`; `request_digest` stays `sha256(convert_to(c::text, 'UTF8'))`. Replay compares `prior.request_digest` with that digest of the incoming command (`conflict` when they differ) instead of `prior.request <> c`; this holds for receipts written before M38 too, whose digest was computed the same way. Result, limits and the feedback row are unchanged.

- [ ] **Step 1: Failing cases.** Task 13's case becomes `it`. Add `it('replays a redacted receipt and still refuses a reused operation id with another text or other details (S-07)')` (same id and body → the stored result and no second feedback row; another text → `conflict`; same text with other details → `conflict`) and `it('replays and guards a receipt written before M38, which keeps its text (S-07, residual)')` (operator SQL inserts a receipt with the full request and its digest, as M37's function wrote it; replay answers its result; another body → `conflict`; the row is unchanged).
- [ ] **Step 2: Run, watch them fail. Step 3: Implement** section S-07, apply 32.
- [ ] **Step 4: Run** `node <evidence>/run-db.mjs tests/db/feedback.test.ts tests/db/economy.test.ts tests/db/access-matrix.test.ts`, `npm run typecheck`, `npx vitest run`, `tests/browser/feedback.spec.ts` on both projects. Commit `feat(db): feedback receipts keep lengths and a digest, not the text (S-07)`.

### Task 15: M38, generated, completed and replayed (local only)

**Files:**
- Create: `supabase/migrations/<timestamp>_security_fixes.sql`
- Modify: `docs/operations/migrations.md` (a new top section), `supabase/sql/32-security-fixes.sql` (header comment only, if the release order needs stating)
- Evidence: `<evidence>/t15/` with `capture.mjs`, `generate.ps1`, `replay.ps1`, `seal-and-compare.mjs` copied from `logs/p19-m37-history-sellers-20261113/` (header lines, the source name, M37→M38, 37→38 files, and the M38 row facts changed; hashed before the first run)

**Interfaces:**
- Consumes: the complete `32-security-fixes.sql` from Tasks 2–14.
- Produces: M38 and its record; the release order Task 16 cites.

- [ ] **Step 1: Preflight.** No other work in `design`; the classes of `private.free_changes`, `private.mcp_attempts` and `private.game_info_audit` are in `TABLE_CLASSES`; `reapplyEconomy()` ends with SQL32; 32 has no seed or backfill. M38 row facts add the row counts of the three new tables and the existence of both history functions.
- [ ] **Step 2: Baseline.** `db reset --local --no-seed --yes` (M01–M37); fingerprint (1,648 lines), access audit (777 rows) and the eleven row facts byte-equal to the sealed M37 replay (`logs/p19-m37-history-sellers-20261113/replay.*`).
- [ ] **Step 3: Source.** Apply 32 once through labelled psql; `db lint --local --schema public,private --fail-on warning` passes; capture `source.*`.
- [ ] **Step 4: Generate.** `npx.cmd --offline --no-install supabase db pull security_fixes --local --schema public,private --diff-engine pg-delta --yes` with cached images and no image event; keep the raw draft and its SHA-256.
- [ ] **Step 5: Complete** the draft from the source in the source's order, keeping the generated `SET LOCAL`: every grant and revoke (the views' revokes, the history functions' client grants, the tables' grants), RLS and policies, each trigger after its function, every function body equal to the source's character for character (restated functions too), `notify pgrst`. Seal the SHA-256.
- [ ] **Step 6: Replay.** `db reset --local --no-seed --yes` applies M01–M38 alone; fingerprint, access audit and row facts byte-equal to the source stage; record the differences from M37 (expected: the seven restated function lines, two new functions with client ACLs, `consume_mcp_rate`, `charge_free_change`, three tables with their policies and triggers, the views' ACL lines). Lint passes; advisors show no WARN or ERROR (record any new fresh-database `unused_index` INFO); Edge StartedAt unchanged through generation and replay.
- [ ] **Step 7: Run** the full `node <evidence>/run-db.mjs` (all DB files), then the fingerprint and access audit again (still equal to the replay), `npm run typecheck`, `npx vitest run`, and on both projects `history.spec.ts`, `away-summary.spec.ts`, `market.spec.ts`, `messages.spec.ts`, `titles.spec.ts`, `tournament.spec.ts`, `feedback.spec.ts`, `game-info.spec.ts`, `game-info-editor.spec.ts`; the production-mode check for changed fixture-only cases.
- [ ] **Step 8: Record** "## Security fixes (M38), verified locally only" at the top of `docs/operations/migrations.md`, in the M37 record's shape: what each section changes, source and sealed SHA-256, generation, replay and test numbers, locks for a hosted push (function replacements, view revokes and three new empty tables: no backfill, no long lock), evidence path, and **Order (2.0 release)**: one `db push --skip-vault` of M38 after the structured dry run (`dryRun` true, `upToDate` false, exactly the M38 file, empty `seeds` and `roles`); then `game-command` and `game-info` deploys from code that includes M38 (never `game-info` before M38: it calls `consume_mcp_rate`); then the 2.0 client. Between the push and the client, an open 1.9.1 tab cannot load history cards, sees "could not be confirmed" for a free change that changes nothing, and reads `level-required` as unconfirmed; push in a quiet window. The hosted access-audit comparison (runbook) expects M38's rows.
- [ ] **Step 9: Commit** `feat(db): M38, the pre-2.0 security fixes S-01 to S-07 (local only)`.

### Task 16: Security fixes report and ROADMAP

**Files:**
- Create: `docs/security/2026-11-16-security-fixes.md`
- Modify: `docs/ROADMAP.md:79-90`

**Interfaces:**
- Consumes: `VERDICTS.txt`, each task's commit and test names, Task 15's record.

- [ ] **Step 1: Write the report:** date, branch, commits, local only. One table: ID, severity, runtime verdict (reproduced or not, with the observed values and evidence log), fix (commit), regression (file and test name). Then residuals, each with its reason: S-05 owner-only reads answered until the JWT expires (local 3,600 s; hosted lifetime and Auth version to check at deployment); S-07 receipts written before M38 keep their text, and an unsalted digest confirms a guessed text (privacy review); S-01 receipted business refusals of market and inventory commands stay bounded only by 60 a minute; S-02 each call is bounded, so enumeration costs one call per gladiator (upstream limits are a deployment check); S-03 no pre-auth budget or body-read deadline, and malformed bodies are not counted; S-06 suggestions and denied attempts are not audited. Deployment checks still open (served headers, hosted Auth settings, upstream throttling), the parallel CSP work on `codex/2.0-csp-hashes`, and that no critical or high finding is open.
- [ ] **Step 2: ROADMAP.** Under "Before 2.0", after the static-review bullet: `**Fixes built (2026-11-16, local only; M38 and the 2.0 client go out with 2.0 on Avi's go):**` one clause per finding and its verdict, and a link to the report.
- [ ] **Step 3: Check** every test name and commit cited exists (`git log`, `grep`), then commit `docs: pre-2.0 security fixes report (S-01 to S-07)`.
