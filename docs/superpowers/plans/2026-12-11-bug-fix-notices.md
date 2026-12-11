# Bug and Fix Notices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Game Info editor posts a "Known bug" or "Fixed" line for a number of hours from Game Info › Notices, and every player and visitor sees the newest live one in the camp's notice column within 30 seconds, with an X that hides it on that device.

**Architecture:** A `public.game_notices` table (SQL66, migration M58) holds notices; the 30-second `public.world_revision` view gains a last column `notices` with at most 3 live ones; `public.owner_notices` (backend only) lists, posts and ends them for editors. The `game-info` Edge function routes `{ tab: 'notices' }` to it, as it does `codes`. The client parses `notices` in the revision read and shows one in the notice column; the owner tab mirrors the Codes tab.

**Tech Stack:** Postgres (Supabase, CLI 2.120.0), Deno Edge function, Next.js 16 / React 19 client, Vitest (unit, backend, db), Playwright (desktop + mobile).

**Spec:** `docs/superpowers/specs/2026-12-11-bug-fix-notices-design.md`

## Global Constraints

- Kinds `bug` and `fixed`; player lead words **Known bug:** and **Fixed:**; × accessible name "Dismiss notice".
- Text 1 to 140 characters after trimming, no line break; hours 1 to 48 (whole), default 6.
- At most 3 live notices; at most 20 posted per UTC day across editors; the server checks every limit.
- `world_revision.notices`: jsonb array, newest first (`created_at_ms desc, id desc`), at most 3, items `{id, kind, text, endsAtMs}` of rows with `ended_at_ms is null and ends_at_ms > now`.
- Refusal copy (owner tab): text → "Write 1 to 140 characters on one line."; hours → "Choose 1 to 48 hours."; live cap → "3 notices are live. End one first."; daily cap → "You posted 20 notices today. Try again tomorrow."; end of a notice no longer live → "This notice has already ended."
- Dismissed ids in localStorage key `cloudiator.notices.dismissed`, the 20 newest.
- Every function `security invoker`, `search_path = ''`; `owner_notices` execute to `service_role` only; the MCP credential is forbidden.
- Project rules (AGENTS.md): class the table in `tests/performance/capacity-model.ts`; append SQL66 to `reapplyEconomy()`'s chain (it restates 21-economy.sql's `world_revision`); access audit and `tests/db/access-matrix.test.ts`; generated-migration completion checks; never edit a committed migration; `npm run test:db` only while nothing else builds or browses in this worktree.
- Text renders as React text only.

## Review Focus

1. A notice that ends between two 30-second reads: the client hides it once its `endsAtMs` passes on the server clock (Task 4 unit: `noticeToShow` with `nowMs >= endsAtMs` → null).
2. Text holding markup (`<b>x</b>`) or quotes: shown literally, never as HTML (Task 4 browser).
3. A malformed `notices` column (null, an object, wrong kinds, too long, 5 items): the parse drops bad entries, keeps at most 3, never throws, and the rest of the revision read still works (Task 4 unit).
4. A visitor who is not signed in sees and can dismiss the notice (Task 4 browser).
5. More than 3 live rows written directly (an operator insert): `world_revision` still returns only the 3 newest (Task 1 db).

---

### Task 1: SQL66 notices storage, revision column and owner function

**Files:**
- Create: `supabase/sql/66-bug-notices.sql`
- Create: `tests/db/bug-notices.test.ts`
- Modify: `tests/db/economy.test.ts` (`reapplyEconomy` restatement chain ends with `[66, 'bug-notices']`)
- Modify: `tests/performance/capacity-model.ts` (`'public.game_notices': { retention: 'permanent' }`)
- Modify: `tests/db/access-matrix.test.ts` (the table's grants and policy, the function's grant, as its existing entries do)

**Interfaces:**
- Produces: table `public.game_notices(id uuid pk default gen_random_uuid(), kind text, body text, created_at_ms bigint, ends_at_ms bigint, ended_at_ms bigint null, created_by uuid null references auth.users on delete set null)`, index on `(ends_at_ms)`; RLS policy `game_notices_live_read` for anon, authenticated; column select on every column but `created_by` to anon, authenticated; select, insert, update to service_role.
- Produces: `public.world_revision` with last column `notices jsonb`.
- Produces: `public.owner_notices(actor_id uuid, mcp boolean, input jsonb) returns jsonb`:
  - `{tab:'notices',action:'list'}` → `{ok:true, live:[N], ended:[N] (10 most recently ended or expired), postedToday:int}`, N = `{id, kind, text, createdAtMs, endsAtMs, endedAtMs}`.
  - `{tab:'notices',action:'post',kind,text,hours}` → `{ok:true, notice:N}`; refusals `{ok:false,code:'invalid',reason:'kind'|'text'|'hours'}`, `{ok:false,code:'conflict',reason:'live-cap'}`, `{ok:false,code:'rate-limited',reason:'daily-cap'}`.
  - `{tab:'notices',action:'end',id}` → `{ok:true, notice:N}`; `not-found`; `conflict` when not live.
  - `forbidden` for non-editors and MCP; `invalid` for unknown keys or actions (exact keys, as `owner_codes`).

- [ ] **Step 1: Write the failing db tests** in `tests/db/bug-notices.test.ts`, helpers as `tests/db/owner-codes.test.ts` (`editor()`, `admin.rpc`, cleanup of rows this file made):
  - `only an editor posts, lists and ends; MCP and others are forbidden`
  - `post trims, keeps 1-140 characters on one line and 1-48 whole hours` (`text: 'x'.repeat(141)` → reason text; `'a\nb'` → text; `hours: 0`, `49`, `1.5` → hours; `kind: 'info'` → kind)
  - `refuses a 4th live notice and a 21st post of the UTC day` (daily cap counts ended ones too)
  - `end ends a live notice once; a second end is a conflict; an unknown id is not-found`
  - `world_revision carries the 3 newest live notices as {id, kind, text, endsAtMs}, for anon too` (insert 4 live + 1 ended + 1 expired directly as admin; read the view as `anon` through a Data API client; expect 3, newest first, no `createdAt`/`created_by`)
  - `anon can read only live rows and never created_by` (select `created_by` as anon → permission error; ended row invisible)

- [ ] **Step 2: Run to verify they fail**

Run: `node node_modules/vitest/vitest.mjs run --config vitest.db.config.ts tests/db/bug-notices.test.ts` (check the db config name in `package.json` `test:db`)
Expected: FAIL — `owner_notices` and `game_notices` do not exist.

- [ ] **Step 3: Write `supabase/sql/66-bug-notices.sql`** (reapplicable, one transaction, header in SQL62's style naming M58, what it restates and its locks): the table, constraints (`kind in ('bug','fixed')`, `char_length(body) between 1 and 140`, `body !~ '[\r\n]'`, `ends_at_ms > created_at_ms`), index, RLS and grants; `world_revision` restated from 21-economy.sql with `notices` appended last:

```sql
(select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'text',n.body,'endsAtMs',n.ends_at_ms)
   order by n.created_at_ms desc,n.id desc),'[]'::jsonb)
 from (select g.id,g.kind,g.body,g.ends_at_ms,g.created_at_ms from public.game_notices g
   where g.ended_at_ms is null and g.ends_at_ms>floor(extract(epoch from statement_timestamp())*1000)::bigint
   order by g.created_at_ms desc,g.id desc limit 3) n) as notices
```

  then `owner_notices` in `owner_codes`' shape (advisory lock `hashtextextended('owner-notices',0)` before counting live and today's posts; clock read after the lock; `end` locks the row `for update` then reads the clock), `notify pgrst, 'reload schema'`. Apply it locally with the psql fallback (copy M57's `apply-source.mjs` into parent `logs/p205-m58-20261211/`, hash it first).

- [ ] **Step 4: Run the new tests, then the affected files**

Run: the Step 2 command, then `tests/db/access-matrix.test.ts tests/db/economy.test.ts tests/db/game-info.test.ts tests/db/owner-codes.test.ts` the same way, with the Edge runtime settled (`settle-edge.mjs`).
Expected: PASS.

- [ ] **Step 5: Commit** the source and the four test files.

### Task 1b: SQL67 level 30 armor (added 2026-12-11 from Avi's report, idea 195)

Avi: "the level 30 shield has the same stats as the level 27, should be better". Claude's call: Summit Shield 9.5, Summit Plate 15,
Crest Boots 5.5 (each slot's steps continued), and owned pieces get the new numbers. M58 carries SQL66 and SQL67.

**Files:**
- Modify: `supabase/functions/_shared/domain/catalog-v2.ts` (tier 30 row)
- Create: `supabase/sql/67-level-30-armor.sql` (replay block: `pve30_item_templates` and `pve30_item_matches` accepting the new and the
  original armor; outside it, the data step upgrading owned `public.item_instances` pieces with `guard_inventory_item` off for that one
  statement)
- Modify: `tests/db/pve30.test.ts` (both armor values accepted, a third refused; the data step upgrades an owned piece once),
  `tests/db/economy.test.ts` (chain ends with `[67, 'level-30-armor']` after SQL66)

- [ ] Step 1: change the catalog and add the db cases; run `tests/db/pve30.test.ts`. Expected: FAIL ("accepts every PvE drop" refuses
  the three new pieces; the new cases fail).
- [ ] Step 2: write SQL67, apply it; rerun. Expected: PASS. Then the unit suite (catalog pins) and the db files touched.
- [ ] Step 3: commit.

### Task 2: Migration M58

**Files:**
- Create: `supabase/migrations/<timestamp>_bug_notices.sql` (generated, then completed)
- Modify: `docs/operations/migrations.md` (an M58 section in M57's shape, "verified locally only")
- Modify: `tests/db/bug-notices.test.ts` (a "Ships M58" case reading the committed migration, as `owner-codes.test.ts` does for M57)

**Interfaces:** Consumes Task 1's source. Produces the sealed M58 file.

- [ ] **Step 1:** Copy M57's Node steps (`steps.mjs`, `capture.mjs`, `complete-m57.mjs` → `complete-m58.mjs`, `settle-edge.mjs`) into `logs/p205-m58-20261211/`, hash them (`copied-from.txt`). Reset the labelled local stack to M57; capture baseline fingerprint, audit, history and registry; they must equal M57's sealed `replay2` files.
- [ ] **Step 2:** Apply SQL66; lint `db lint --local --schema public,private --fail-on warning`; `db pull bug_notices --local --schema public,private --diff-engine pg-delta --yes`.
- [ ] **Step 3: Write the failing "Ships M58" test** (the migration holds the table, the policy, the grants, the view's `notices` column, `owner_notices` and its grants) and run it against the as-generated draft. Expected: FAIL on what the generator omits (grants, policy roles or order).
- [ ] **Step 4:** Complete the draft (`complete-m58.mjs`): provenance header, `SET local check_function_bodies = off;`, the source's sections verbatim in place of the generated statements, schema reload last; LF.
- [ ] **Step 5:** Two clean M01-M58 resets: fingerprint, audit and registry equal the source-applied state byte for byte; history adds exactly M58; lint passes; advisors equal M57's or only add expected INFO. Run the Ships test and Task 1's files on the replay. Expected: PASS.
- [ ] **Step 6:** Record M58 in `docs/operations/migrations.md` (what, generation, completion, replay, tests, release order: M58, then the Edge function, then the client; locks measured on an M57 reset). Commit the migration, the test and the doc.

### Task 3: The `game-info` Edge function's notices actions

**Files:**
- Create: `supabase/functions/_shared/contracts/owner-notices.ts`
- Modify: `supabase/functions/_shared/backend/game-info.ts`, `supabase/functions/game-info/index.ts` (store method `notices(actorId, input)` calling `rpc('owner_notices', { actor_id, mcp: false, input })`)
- Test: `tests/backend/game-info.test.ts`

**Interfaces:**
- Produces (contracts): `type NoticeKind = 'bug' | 'fixed'`; `type OwnerNotice = { id: string; kind: NoticeKind; text: string; createdAtMs: number; endsAtMs: number; endedAtMs: number | null }`; `type NoticesRequest = { tab: 'notices'; action: 'list' } | { tab: 'notices'; action: 'post'; kind: NoticeKind; text: string; hours: number } | { tab: 'notices'; action: 'end'; id: string }`; `parseNoticesRequest(raw: unknown): NoticesRequest | null`; `rebuildNoticesAnswer(raw: unknown): NoticesAnswer | null` (expected keys only); `NOTICE_LIMITS = { text: 140, hoursMin: 1, hoursMax: 48, hoursDefault: 6, live: 3, daily: 20 } as const`.

- [ ] **Step 1: Write failing backend tests** in `tests/backend/game-info.test.ts`, beside the codes cases: exact-key parsing (an extra key → 400 invalid, the store not called); MCP → 403 forbidden without the store; the rate budget spent before the store; each action's answer rebuilt (an extra key from the store is dropped); refusal codes mapped to the codes actions' HTTP statuses.
- [ ] **Step 2:** Run `node node_modules/vitest/vitest.mjs run tests/backend/game-info.test.ts`. Expected: FAIL (no notices route).
- [ ] **Step 3:** Implement the contract module and the route, reusing the codes route's status mapping.
- [ ] **Step 4:** Rerun; then `npm run typecheck` (Deno checks, offline). Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4: The player's notice line

**Files:**
- Modify: `src/lib/api/reads.ts` (select `notices`; `RevisionRead.notices: LiveNotice[]`), `src/lib/api/sync.ts`, `src/features/character/useGameState.ts` (expose `notices`), `src/lib/api/fixture-gateway.ts` (`notices: []`)
- Create: `src/features/shell/BugNotice.tsx`, `src/features/shell/notices.ts`
- Modify: `src/features/shell/CampShell.tsx` (notice column, after `PatchNotice`), `src/features/shell/shell.module.css`
- Modify: `tests/browser/live-routes.ts` (`notices` in the `world_revision` row, `data.notices ?? []`)
- Test: `tests/domain/notices.test.ts`, `tests/browser/bug-notices.spec.ts`
- Modify: `docs/game-info/wiki-2.0.3-pending.md` (the Wiki line for release), `docs/CHANGELOG.md` (2.0.3 Built bullet)

**Interfaces:**
- Produces: `type LiveNotice = { id: string; kind: 'bug' | 'fixed'; text: string; endsAtMs: number }`; `parseLiveNotices(raw: unknown): LiveNotice[]` (in `notices.ts`); `noticeToShow(notices: readonly LiveNotice[], dismissed: readonly string[], nowMs: number): LiveNotice | null`; `readDismissedNotices(): string[]`; `dismissNotice(id: string): string[]`; `BugNotice({ notice, onDismiss }: { notice: LiveNotice | null; onDismiss(id: string): void })`.

- [ ] **Step 1: Write failing unit tests** (`tests/domain/notices.test.ts`): parse keeps valid items in order, drops bad kinds, empty or >140 text, non-string ids, non-number `endsAtMs`, keeps at most 3, returns `[]` for null/object; `noticeToShow` returns the first not dismissed and not ended (`nowMs >= endsAtMs` → skipped); `dismissNotice` keeps the 20 newest ids and survives a broken stored value.
- [ ] **Step 2: Write the failing browser test** (`tests/browser/bug-notices.spec.ts`, desktop + mobile, live routes): a signed-in player sees "Known bug: A Deep trip is holding changes." in the notice column; × hides it and the next live ("Fixed: …") shows; a reload keeps the first dismissed; a visitor (no session) sees it too; text `<b>x</b>` shows literally; the notice is not shown while a menu dialog is open (as the patch notice); a screenshot per project.
- [ ] **Step 3:** Run both. Expected: FAIL (no module; no notice).
- [ ] **Step 4:** Implement: the revision read selects `notices` and parses it (a parse failure gives `[]`, never fails the read); the shell shows `noticeToShow(game.notices, dismissed, serverNow)` with the patch notice's `blocked` rule; `BugNotice` mirrors `PatchNotice` (live region always present; bold lead; amber edge for bug, green for fixed; × "Dismiss notice").
- [ ] **Step 5:** Rerun both, then the full unit suite and `tsc --noEmit`. Expected: PASS. Look at both screenshots.
- [ ] **Step 6:** Add the Wiki pending line ("A line at the top of the camp tells you about a bug we know of or one we just fixed; close it with ×.") and the CHANGELOG Built bullet; commit.

### Task 5: Game Info › Notices (owner tab)

**Files:**
- Create: `src/features/game-info/NoticesTab.tsx`, `src/features/game-info/owner-notices.ts`
- Modify: `src/features/game-info/GameInfoPanel.tsx` (tab `{ id: 'notices', label: 'Notices' }` after Codes, for editors, read only when opened), `src/features/game-info/game-info.module.css`, `src/features/game-info/game-info-client.ts` if Codes' calls live there
- Test: `tests/domain/owner-notices.test.ts`, `tests/browser/owner-notices.spec.ts` (desktop + mobile)

**Interfaces:**
- Consumes: Task 3's contract types and `NOTICE_LIMITS`.
- Produces: `noticeRefusalText(answer: { code: string; reason?: string }): string` (the Global Constraints copy); `noticeTimeLeft(endsAtMs: number, nowMs: number): string` ("ends in 5 h 40 min", "ends in 12 min").

- [ ] **Step 1: Write failing tests**: unit for `noticeRefusalText` and `noticeTimeLeft`; browser: the tab hidden for a non-editor; post a Known bug for 6 hours (request body exact), it appears under Live now with End now and "1 of 20 posted today"; End now moves it to Ended; a 141-character text is refused by the form; a server refusal (`live-cap`) shows its words; keyboard and 360 px layout.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement following `CodesTab.tsx` (results announced, inputs labelled, the list refreshed after each action and after a lost answer).
- [ ] **Step 4:** Rerun, the full unit suite, `tsc --noEmit`, and the Game Info browser specs (`tests/browser/game-info*.spec.ts`). Expected: PASS. Look at the screenshots.
- [ ] **Step 5:** Commit.
