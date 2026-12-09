# Owner Codes tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Codes tab in Game Info, for Game Info editors only, that makes, lists and cancels redeem codes for shop items, so Avi never needs a script to give a player an item.

**Architecture:** One owner-checked database function (`public.owner_codes`, SQL62, migration M54) wraps the live `private.create_coupon` / `private.revoke_coupon`. The `game-info` Edge function gains `tab: 'codes'` actions beside its feedback actions, with the same editor check, rate budget and exact-key parsing. The client adds a `CodesTab` to `GameInfoPanel`, shown when the existing editor probe succeeds.

**Tech Stack:** Postgres/PL/pgSQL (Supabase CLI 2.120.0, local stack), Deno Edge function, Next.js/React client, Vitest (db, backend, features), Playwright (desktop and mobile).

**Spec:** `docs/superpowers/specs/2026-12-08-owner-codes-tab-design.md` (approved by Avi 2026-12-08, with the mockup https://claude.ai/artifact/SzoeyA8xehcPf7brTJrk8m). Read it first.

## Global Constraints

- Only `private.game_info_editors` accounts, with `mcp` false, may list, make or cancel. The MCP credential is `forbidden` for every codes action, before any store call or budget.
- A code exists in plain text only in the `create` answer and the tab's component state. Never in storage, the URL, a log, a list answer or a test snapshot. The database keeps only `code_digest`, as today.
- Uses 1 to 1,000 (default 1). Days valid 1 to 90 (default 7). Note 1 to 200 characters after trimming, required.
- At most 50 codes made in the tab per UTC day (`created_at_ms`, rows with `created_by` set, all editors).
- A Season pass SKU only while a published pass for it has `ends_at` in the future. The code's `expires_at_ms` must be at or before that `ends_at`.
- Refusals: `forbidden` 403; `invalid` 400 with `reason` in `uses | days | note | note-code | sku | no-pass | after-pass-end`; `rate-limited` 429 with `reason: 'daily-cap'` (the command budget's own 429 has no reason); `not-found` 404; `conflict` 409.
- Player words in the tab, as the spec and mockup give them: "Make a code", "Item", "Uses (1 to 1,000)", "Days valid (1 to 90)", "Note (only you see it)", "Make code", "Copy", "Copied", "Copy it now: it is shown only once.", "Your codes", "newest first", "Cancel", "Cancel this code? Players can no longer redeem it.", "Cancel code", "Keep", states "Active", "Used up", "Ended", "Cancelled", "made by script", "Not on sale now".
- The migration follows AGENTS.md (generated with `db pull`, completed from the tested source, two byte-equal clean replays, fingerprint equal to the source's, lint, advisors, access audit). Never edit a committed migration.
- Every browser case that uses the development transport skips the production run (`process.env.PLAYWRIGHT_STATIC === 'true'`).
- No build and browser run at the same time in this worktree; `npm run test:db` only while nothing else builds, browses or edits here.

## Review Focus

1. A non-editor or an editor whose row was removed mid-session calls `create` directly: must get 403 and no row, even with a valid shape. (Task 1, Task 3 tests.)
2. Two `create` calls racing at 49 codes made today: exactly one succeeds. (Task 1: the advisory lock, tested with two connections.)
3. The Winter pass picked with Days valid 60 on 8 December (`ends_at` 1 February): refused `after-pass-end`, and the tab names the pass end date. (Task 1, Task 4.)
4. The owner leaves the tab or closes Game Info right after Make code: the code is gone for good and never reached storage. (Task 4 browser test.)
5. An item the client has no name for (a SKU added to `paid_catalog` before the client knows it): listed under its id, still makeable. (Task 4 unit test.)

---

### Task 1: SQL62 `owner_codes` and its database tests

**Files:**
- Create: `supabase/sql/62-owner-codes.sql`
- Create: `tests/db/owner-codes.test.ts`
- Modify: `tests/db/access-matrix.test.ts` and `scripts/access-audit.sql` only where they list function ACLs (add `public.owner_codes(uuid,boolean,jsonb)`: execute for `service_role` only)

**Interfaces:**
- Consumes: `private.create_coupon(provided_code text, sku text, max_redemptions integer, expires_at_ms bigint, note text) returns table(coupon_id uuid, code text)` (SQL53), `private.revoke_coupon(uuid)` (SQL36), `private.game_info_editors`, `public.season_passes` (`access_sku`, `status`, `starts_at`, `ends_at`), `private.event_offer_for(text, timestamptz)` and `private.event_sale_refusal(text, timestamptz)` (SQL57, SQL49).
- Produces: `public.owner_codes(actor_id uuid, mcp boolean, input jsonb) returns jsonb`, `security definer`, `search_path=''`, owner `postgres`, execute revoked from `public,anon,authenticated` and granted to `service_role` only. Column `private.coupons.created_by uuid references auth.users(id) on delete set null`. Answers:
  - `{"tab":"codes","action":"list"}` → `{ok:true, items:[{sku, onSale, pickable, passEndsAtMs}], codes:[{id, sku, maxRedemptions, redemptions, expiresAtMs, revokedAtMs, createdAtMs, note, byScript}], madeToday}`. `items` = every `paid_catalog` row by `sort`. `codes` = the 50 newest by `created_at_ms`. `byScript` = `created_by is null`.
  - `{"tab":"codes","action":"create","sku","maxRedemptions","validDays","note"}` → `{ok:true, code, coupon:{…same keys as a codes entry}}`
  - `{"tab":"codes","action":"cancel","id"}` → `{ok:true, coupon:{…}}`
  - refusals `{ok:false, code, reason?}` as in Global Constraints.
- `onSale`: false for a pass SKU without a published pass whose `starts_at <= now < sales_end_at`; false for an event SKU (`event_offer_for` not null) whose `event_sale_refusal` is `invalid` or `expired`; otherwise true. `pickable`: false only for a pass SKU with no published pass whose `ends_at` is in the future. `passEndsAtMs`: that pass's `ends_at` in ms, else null.

- [ ] **Step 1: Write the failing tests** in `tests/db/owner-codes.test.ts` (helpers as in `tests/db/coupons.test.ts` and `tests/db/feedback.test.ts`; apply the source with the psql fallback of docs/operations/migrations.md):
  - `refuses anyone but a Game Info editor, and the MCP credential, for every action, storing nothing` (non-editor, null actor, `mcp` true with and without an actor → `{ok:false, code:'forbidden'}`; coupon count unchanged).
  - `makes a code an editor can redeem once: the answer holds the code, the row holds only its digest and created_by` (redeem through `public.redeem_coupon` as another account succeeds).
  - `refuses bad fields with their reasons` (uses 0 and 1001 → `uses`; days 0 and 91 → `days`; note '' and 201 chars → `note`; extra key, missing key, non-integer → `invalid` with no reason; unknown SKU and `season-pass-reward` style SKU not in `paid_catalog` → `sku`).
  - `refuses a note that contains a stored code` (`note-code`).
  - `offers a Season pass only while it runs and never past its end` (no published pass → list `pickable:false`, create `no-pass`; published pass ending in 10 days → `passEndsAtMs` set, days 10 accepted only if within `ends_at`, days 11 → `after-pass-end`).
  - `allows 50 codes a UTC day across editors; the 51st is rate-limited daily-cap; script-made codes do not count`.
  - `lets only one of two racing creates take the 50th slot` (two connections, both at 49).
  - `lists the 50 newest with uses, ends, note and byScript, and never a code or a digest` (assert no value in the answer matches `^CAMP-` or 64 hex characters).
  - `marks items on sale: a Christmas skin outside its event is onSale false, the Camp dog true`.
  - `cancels an active code once: then conflict; unknown id not-found; a used-up or ended code conflict`.
  - `grants execute on owner_codes to service_role only` (and the access matrix lists it).
- [ ] **Step 2: Run them to see them fail**
  Run: `npm run test:db -- tests/db/owner-codes.test.ts` (starts the fake PayPal server and the db config)
  Expected: FAIL, `function public.owner_codes(uuid, boolean, jsonb) does not exist`.
- [ ] **Step 3: Write `supabase/sql/62-owner-codes.sql`**: header comment (purpose, latest sources it relies on, "no restatement of SQL21-25", so `reapplyEconomy()` needs no change), the column, the function, the ACL. Take `pg_advisory_xact_lock(hashtextextended('owner-codes',0))` before counting today's codes. Map `create_coupon`'s exceptions: the two note messages → `note-code`; `foreign_key_violation` (23503) → `sku`. Set `created_by` on the new row in the same transaction. Apply it locally with the psql fallback.
- [ ] **Step 4: Run them to see them pass**, then `tests/db/coupons.test.ts`, `tests/db/access-matrix.test.ts`, `tests/db/season-pass.test.ts`.
  Expected: all PASS.
- [ ] **Step 5: Lint the source-applied schema**: `db lint --local --schema public,private --fail-on warning`. Expected: no warnings.
- [ ] **Step 6: Commit** `feat(db): owner codes for Game Info editors (SQL62)` with the source, the test and the access-list changes.

### Task 2: Migration M54 from SQL62

**Files:**
- Create: `supabase/migrations/<timestamp>_owner_codes.sql` (generated, then completed)
- Modify: `tests/db/owner-codes.test.ts` (the ships test)
- Modify: `docs/operations/migrations.md` (an M54 record at the top, as M53's)
- Evidence: parent `logs/p205-m54-<yyyymmdd>/`, copied and adapted from `logs/p204-m53-20261208/` (capture.mjs, bodies.mjs, apply-source.mjs, steps.mjs, complete-m54.mjs; hash each reader before running it)

**Interfaces:**
- Consumes: Task 1's tested source.
- Produces: the sealed M54 file. `all[52]` of the sorted migration list is `20261208113219_codes_any_item.sql`; M54 is `all[53]`.

- [ ] **Step 1: Baseline**: reset local to M53, capture fingerprint, audit and history; apply SQL62 with the psql fallback; capture again; lint (AGENTS.md "Generated migration completion").
- [ ] **Step 2: Generate**: `supabase db pull owner_codes --local --schema public,private --diff-engine pg-delta --yes` (CLI 2.120.0). Record the generation window.
- [ ] **Step 3: Complete the draft** against the source: the column before the function; the function body verbatim; `revoke ... from public,anon,authenticated` and `grant execute ... to service_role`; `notify pgrst, 'reload schema';` last. Restate any constraint the generator deparsed differently.
- [ ] **Step 4: Write the ships test** `ships M54 completed from 62-owner-codes.sql: the column, the function verbatim, its ACL, then the reload` (shape of the M53 ships test in `tests/db/season-pass.test.ts`). Run it: PASS.
- [ ] **Step 5: Two clean migration-only replays**: their fingerprints byte-equal to each other and to the source-applied fingerprint (`scripts/schema-fingerprint.sql`); function body, `search_path`, ACL and column read back from the replayed database; lint after replay; advisors with no new finding against M53's; access audit equal to the source's.
- [ ] **Step 6: Run** `tests/db/owner-codes.test.ts`, `tests/db/access-matrix.test.ts` on the replayed database. Expected: PASS.
- [ ] **Step 7: Commit** `feat(db): M54, owner codes for Game Info editors` with the migration, the ships test and the migrations.md record.

### Task 3: `game-info` Edge function codes actions

**Files:**
- Modify: `supabase/functions/_shared/backend/game-info.ts`
- Modify: `supabase/functions/game-info/index.ts`
- Create: `supabase/functions/_shared/contracts/owner-codes.ts` (request and answer types, shared with the client)
- Test: `tests/backend/game-info.test.ts` (a new `describe('Game Info codes actions')`)

**Interfaces:**
- Consumes: Task 1's `public.owner_codes` answers.
- Produces:
  - `export type CodesRequest = { tab: 'codes'; action: 'list' } | { tab: 'codes'; action: 'create'; sku: string; maxRedemptions: number; validDays: number; note: string } | { tab: 'codes'; action: 'cancel'; id: string }`
  - `export type OwnerCodeItem = { sku: string; onSale: boolean; pickable: boolean; passEndsAtMs: number | null }`
  - `export type OwnerCode = { id: string; sku: string; maxRedemptions: number; redemptions: number; expiresAtMs: number; revokedAtMs: number | null; createdAtMs: number; note: string; byScript: boolean }`
  - `export type CodesRefusalReason = 'uses' | 'days' | 'note' | 'note-code' | 'sku' | 'no-pass' | 'after-pass-end' | 'daily-cap'`
  - Handler dependency `codes(actorId: string, input: CodesRequest): Promise<unknown>`; `index.ts` implements it with `database.rpc('owner_codes', { actor_id: actorId, mcp: false, input })`.
  - HTTP: success 200 with the rebuilt answer; refusal with `errorStatus[code]` and body `{ ok: false, code, reason? }`, `reason` kept only when it is a `CodesRefusalReason`.

- [ ] **Step 1: Write the failing tests**: `parses each codes action with exactly its keys` (extra or missing keys, `maxRedemptions` 1001, `validDays` 0, a non-uuid `id`, a note of 201 characters → 400 and no store call); `forbids the MCP credential every codes action before the budget or the store`; `spends the account's command budget before the store, and a 429 budget stops it`; `rebuilds list, create and cancel answers from their expected keys only` (an extra key from the store, such as `digest`, is dropped); `passes a store refusal through with its status and reason` (`invalid`/`after-pass-end` → 400, `rate-limited`/`daily-cap` → 429, `not-found` → 404, `conflict` → 409, an unknown reason dropped).
- [ ] **Step 2: Run** `node node_modules/vitest/vitest.mjs run tests/backend/game-info.test.ts`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** `parseCodes(input)` and the codes branch in `createGameInfoHandler`, beside the feedback branch, and `codes` in `index.ts`. Do not log request bodies or answers.
- [ ] **Step 4: Run** the backend test file and `npm run typecheck`. Expected: PASS, typecheck clean.
- [ ] **Step 5: Commit** `feat(edge): codes actions in game-info for Game Info editors`.

### Task 4: The Codes tab

**Files:**
- Create: `src/features/game-info/owner-codes.ts` (client calls, parsing, state and refusal text)
- Create: `src/features/game-info/CodesTab.tsx`
- Modify: `src/features/game-info/GameInfoPanel.tsx` (a `CODES_TAB` after `FEEDBACK_TAB`, shown on the same condition; `{currentTab.id === 'codes' && <CodesTab />}`)
- Modify: `src/features/game-info/game-info.module.css`
- Test: `tests/features/owner-codes.test.ts`, `tests/browser/owner-codes.spec.ts`

**Interfaces:**
- Consumes: Task 3's contracts and endpoint; `skuName` and `isSku` from `@contracts/payments`.
- Produces:
  - `listCodes(): Promise<CodesResult<{ items: OwnerCodeItem[]; codes: OwnerCode[]; madeToday: number }>>`
  - `makeCode(input: { sku: string; maxRedemptions: number; validDays: number; note: string }): Promise<CodesResult<{ code: string; coupon: OwnerCode }>>`
  - `cancelCode(id: string): Promise<CodesResult<{ coupon: OwnerCode }>>`
  - `type CodesResult<T> = { ok: true; value: T } | { ok: false; code: 'forbidden' | 'invalid' | 'rate-limited' | 'not-found' | 'conflict' | 'unavailable'; reason?: CodesRefusalReason }`
  - `codeState(c: OwnerCode, nowMs: number): 'active' | 'used' | 'ended' | 'cancelled'` (cancelled first, then used when `redemptions >= maxRedemptions`, then ended when `expiresAtMs <= nowMs`)
  - `itemLabel(item: OwnerCodeItem): string` (`skuName` when `isSku`, else the raw SKU; " · Not on sale now" when `!onSale`)
  - `refusalText(result, passEndsAtMs?: number | null): string` with these words: uses "Uses must be a whole number from 1 to 1,000."; days "Days valid must be a whole number from 1 to 90."; note "Write a note of up to 200 characters, so you know what the code was for."; note-code "The note can't contain a code."; sku "This item can't be put in a code."; no-pass "No pass is running for this item."; after-pass-end "The pass ends {d Month}, so this code must end by then."; daily-cap "You made 50 codes today. Try again tomorrow."; not-found and conflict "This code is no longer active."; forbidden "Only a Game Info editor can make codes."; rate-limited without reason "Too many requests. Wait a moment and try again."; unavailable "Codes are unavailable right now. Try again."

- [ ] **Step 1: Write the failing unit tests** in `tests/features/owner-codes.test.ts`: `codeState` for all four states and their order; `itemLabel` for a known SKU, an unknown SKU (the raw id), and `onSale` false; `refusalText` for every reason, with "The pass ends 1 February, so this code must end by then." for `passEndsAtMs` 2027-02-01; the parsers drop unknown keys and refuse a malformed list.
- [ ] **Step 2: Run** `node node_modules/vitest/vitest.mjs run tests/features/owner-codes.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `owner-codes.ts`**, invoking `game-info` the way `feedback-review.ts` does. Run the unit tests: PASS.
- [ ] **Step 4: Write the failing browser tests** in `tests/browser/owner-codes.spec.ts` (desktop and mobile; route the `game-info` function as `tests/browser/game-info-editor.spec.ts` does; static guard): `shows Codes only to a Game Info editor`; `makes a Winter pass code shown once with Copy, then lists it Active` (the form shows the pass end line; the code reaches the clipboard; `localStorage`, `sessionStorage` and the URL never contain it); `clears the code when the owner leaves the tab or closes Game Info`; `refuses 60 days for the Winter pass with the pass end date in words`; `cancels a code with the inline Cancel code / Keep and shows Cancelled`; `shows a server refusal in words` (daily-cap); `fits 360 px with no horizontal scroll and passes the contrast check` (`noHorizontalScroll`, `contrastIssues`).
- [ ] **Step 5: Run them** with the private Playwright config (`npx.cmd playwright test tests/browser/owner-codes.spec.ts`). Expected: FAIL.
- [ ] **Step 6: Implement `CodesTab.tsx`** to the mockup: item select (non-pickable items disabled), Uses and Days valid side by side, Note, Make code, the once-shown code box with Copy, Your codes newest first with state chips, uses, end date, note, "made by script", and the inline cancel confirm. Keep the code only in component state; read the list when the tab opens and after each make or cancel. Results announced with `role="status"` and errors with `role="alert"`, as `FeedbackReview` does.
- [ ] **Step 7: Run** the browser spec (both projects), the unit tests, `tests/browser/feedback.spec.ts` and `tests/browser/game-info*.spec.ts` (the tab row changed), and `npm run typecheck`. Expected: all PASS.
- [ ] **Step 8: Commit** `feat(client): Codes tab in Game Info for Game Info editors`.

### Task 5: Docs and the full gate

**Files:**
- Modify: `docs/operations/payments.md` (making a code: Game Info › Codes; `scripts/issue-coupon.mjs` stays as the fallback)
- Modify: `docs/superpowers/specs/2026-12-08-owner-codes-tab-design.md` (the editor probe is the Wiki draft read, `GameInfoPanel.tsx` `editGameInfo({ tab: 'wiki', action: 'read' })`, not the Feedback list)
- Modify: `docs/ROADMAP.md` (the 2.0.3 row: built, awaiting release)

- [ ] **Step 1: Update the docs** above in plain words.
- [ ] **Step 2: Run the full gate**: `npm run verify` with the fake payment env, nothing else running in this worktree. Expected: PASSED 12/12.
- [ ] **Step 3: Commit** `docs: Codes tab built (M54), payments guide and roadmap`.

Release (each step on Avi's go, not part of this plan's execution): M54 first, with push-one and the hosted audit, then the Edge function, then the client, then Avi makes Indigo's Winter pass code in the tab. (Corrected 2026-12-09 by the final review: this line first said client and Edge before M54; `docs/operations/migrations.md` has the right order. A client before its Edge shows a Codes tab that refuses every action, and an Edge before M54 says Codes are unavailable.)
