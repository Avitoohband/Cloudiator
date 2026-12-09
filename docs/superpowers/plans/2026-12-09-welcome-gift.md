# Welcome Gift Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every gladiator created from 2026-12-09 00:00 UTC can claim, once, 3 Health potions, 3 Stamina potions and 100 gold from a Welcome gift card in the camp. The same release adds the ad links `meta-ad-01` and `google-games-01`.

**Architecture:** One new SQL source (SQL64, migration M56): a `public.welcome_gifts` table, a `public.welcome_gift_state` read view and a `public.claim_welcome_gift` command in the daily reward's pattern. Potions go in through the existing `private.place_daily_units`. The game-command Edge function serves `claim-welcome-gift`. The client reads the view once per page load and shows `WelcomeGiftCard` in the camp shell.

**Tech Stack:** Postgres/Supabase SQL (plpgsql), Deno Edge (`supabase/functions/_shared`), Next.js/React client, Vitest (db, backend, api), Playwright (browser).

**Spec:** `docs/superpowers/specs/2026-12-09-welcome-gift-design.md` (approved 2026-12-09 with the mockup https://claude.ai/artifact/HTQ5cyrhXqswwmu5K6J3rF and `logs/mockups-20261209/welcome-gift/index.html` in the parent folder).

## Global Constraints

- Start: `created_at_ms >= 1796774400000` (2026-12-09T00:00:00Z). Gift: `health-potion` × 3, `stamina-potion` × 3, money + 100. Ledger reason `'welcome-gift'`. One claim per gladiator, no end date.
- Refusal codes: only existing `ApiErrorCode`s: `unauthenticated`, `invalid`, `conflict`, `processing`, `not-found`, `disabled` (created before the start), `redeemed` (already claimed), `inventory-full`. Every refusal writes nothing.
- SQL: `security invoker`, `set search_path=''`, ACLs revoked from public, anon and authenticated, EXECUTE for `service_role` only. No SECURITY DEFINER. Never edit a committed migration or `public.create_gladiator`/`public.owner_state`.
- Copy (exact, from the mockup): eyebrow `Welcome gift`; title `Welcome to the camp, {name}!`; line `A starter pack for your first days. It goes straight to your bag.`; tiles `Health potion` `× 3`, `Stamina potion` `× 3`, `Gold` `100`; buttons `Claim gift`, `Later`, close `×` (aria-label `Close`); note `One gift per gladiator. If you close it, it waits here for your next visit.`; claimed `Added to your bag: 3 Health potions, 3 Stamina potions and 100 gold.` with `Open bag`, `Close`; full bag `Your bag is full. Make room for the potions, then claim again. The gift keeps waiting.` with `Open bag` (primary) and `Later`.
- A visit is one page load: Later or × hides the card until the next load. Full bag: Open bag opens the bag; when the bag closes and the gift is still `ready`, the card opens again.
- Players only (never visitors); not in the fixture preview unless a test sets it.
- Browser cases that use routed live reads skip the production run (`process.env.PLAYWRIGHT_STATIC === 'true'`), like `tests/browser/daily-reward.spec.ts`.
- No package downloads. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage files by name.

## Review Focus

1. A double click or two tabs claiming at once: exactly one claim, one receipt, 3 + 3 potions and +100 gold once (the account lock and the replay). Test in Task 1.
2. A bag with exactly one free slot and no open potion stacks (two new rows needed): `inventory-full`, nothing written. Test in Task 1.
3. Potions held for a fight or listed on the market (`reservation` not null, or in `pending_build_items`) are not topped up; the gift opens a new row instead. Test in Task 1.
4. The read failing or slow (network error, 500): no card, no error shown, the camp works. Test in Task 4.
5. A claim refused as `redeemed` (claimed in another tab): the card closes for good and says nothing alarming. Test in Task 5.

---

### Task 1: SQL64 welcome gift (table, view, claim)

**Files:**
- Create: `supabase/sql/64-welcome-gift.sql`
- Create: `tests/db/welcome-gift.test.ts`
- Modify: `tests/performance/capacity-model.ts` (`TABLE_CLASSES`: `'public.welcome_gifts': { retention: 'player' }`)
- Modify: `tests/db/access-matrix.test.ts` (the new function, table and view grants)
- Modify: `scripts/test-db.mjs` only if it lists SQL sources explicitly (check; the daily reward did not need it)

**Interfaces:**
- Consumes: `private.place_daily_units(gladiator_id uuid, catalog_id text, units integer) returns integer` (units it could not place; latest source `60-potion-stack.sql`), `private.bag_capacity(uuid)`, `private.planning_now_ms()`, `public.operation_receipts`, `public.wallets`, `public.wallet_ledger`.
- Produces:
  - `public.welcome_gifts(gladiator_id uuid primary key references public.gladiators(id), claimed_at_ms bigint not null, receipt_id uuid not null unique references public.operation_receipts(receipt_id))`: RLS on, `owner_read` policy as `public.daily_rewards`; SELECT for authenticated, SELECT and INSERT for service_role.
  - `public.welcome_gift_state` (security_invoker view): columns `gladiator_id uuid, status text` with status `'claimed' | 'ready' | 'none'`; one row for the caller's own gladiator (`owner_id = auth.uid()`), none without one. SELECT for authenticated only.
  - `public.claim_welcome_gift(actor_id uuid, operation_id uuid, input jsonb) returns jsonb`: command `{kind:'claim-welcome-gift', operationId}` (exactly those keys). Success `{ok:true, receiptId, value:{healthPotions:3, staminaPotions:3, gold:100}}`.

- [ ] **Step 1: Write the failing tests** in `tests/db/welcome-gift.test.ts`, reusing the helpers' shape from `tests/db/daily-reward.test.ts` (real creation through `handleCommand`, a rolled-back transaction, `setClock`, a `written()` snapshot). Each claim is `select public.claim_welcome_gift(actor, op, {command})` in the transaction:
  - `claims once: 3 health and 3 stamina potions, +100 gold, one receipt, one welcome-gift ledger row and one welcome_gifts row`: expect the value `{ healthPotions: 3, staminaPotions: 3, gold: 100 }`, money + 100, ledger `[{ money: 100, renown: 0, reason: 'welcome-gift' }]`.
  - `refuses a second claim as redeemed and writes nothing`.
  - `replays the same operation and refuses another body under it as conflict`.
  - `refuses a gladiator created before 2026-12-09 as disabled` (operator sets `created_at_ms = 1796774400000 - 1` and keeps `orientation_end_ms` valid) and `accepts one created exactly at 1796774400000`.
  - `tops up open potion stacks first` (a 10-unit health stack becomes 13; no new health row).
  - `opens a new row beside a reserved or pending potion stack` (Review Focus 3).
  - `refuses inventory-full when two new rows are needed and one slot is free, writing nothing` (Review Focus 2), and `claims with a full bag when both kinds have open stacks`.
  - `two concurrent claims for one account: one succeeds, the other answers redeemed` (Review Focus 1; two connections, `Promise.all`).
  - `answers processing while the world is behind, not-found without a gladiator, invalid for extra keys or another kind, unauthenticated without an actor`.
  - `welcome_gift_state: ready for a new gladiator, claimed after a claim, none before the start; another account reads no row; anon is refused`.
- [ ] **Step 2: Run them and see them fail.** Run: `npx.cmd vitest run tests/db/welcome-gift.test.ts` (with the local stack up, per `docs/operations/verification-gates.md`). Expected: FAIL, `function public.claim_welcome_gift(...) does not exist`.
- [ ] **Step 3: Write `supabase/sql/64-welcome-gift.sql`.** Header in the SQL63 style (Avi's words, what, relies on, locks). The claim's order: actor → shape of `input` → `pg_advisory_xact_lock(hashtextextended(actor_id::text,0))` → receipt replay → exact keys → own gladiator `for update` (not-found) → processing check as SQL33 → `disabled` if `created_at_ms < 1796774400000` → wallet, items and the gift row `for update` → `redeemed` if a row exists → bag check → receipt, potions, wallet, ledger, gift row. The bag check, before any write: per kind, `room` = Σ(999 − quantity) over the stacks `place_daily_units` would fill (v1, `reservation` null, not pending, under 999); `new_rows` = (kind's room < 3 ? 1 : 0) summed over both kinds; refuse `inventory-full` when `count(items) + new_rows > private.bag_capacity(g.id)`. After placing, if either `place_daily_units` call returns non-zero, `raise exception` (a consistency guard; the transaction rolls back). Apply it with the psql fallback (`docker exec -i … psql -v ON_ERROR_STOP=1`, local stack only) and check exit 0.
- [ ] **Step 4: Run the tests until they pass**, then the affected suites: `npx.cmd vitest run tests/db/welcome-gift.test.ts tests/db/access-matrix.test.ts tests/db/daily-reward.test.ts` plus the capacity model test that checks `TABLE_CLASSES`. Expected: PASS.
- [ ] **Step 5: Commit** `supabase/sql/64-welcome-gift.sql`, `tests/db/welcome-gift.test.ts`, `tests/db/access-matrix.test.ts`, `tests/performance/capacity-model.ts`: `feat(gift): welcome gift claim and state (SQL64)`.

### Task 2: The claim-welcome-gift command (Edge)

**Files:**
- Modify: `supabase/functions/_shared/contracts/commands.ts` (union member, value and command types)
- Modify: `supabase/functions/_shared/backend/commands.ts` (parse, `SERVED`, dispatch, `CommandDependencies` pick)
- Modify: `supabase/functions/_shared/backend/database.ts` (`claimWelcomeGift`)
- Modify: `supabase/sql/64-welcome-gift.sql` (restate `private.receipted_command_kinds()` from `50-raids.sql` with `'claim-welcome-gift'` added in sorted place, after `'claim-season-reward'`; same ACL as its source)
- Test: `tests/backend/commands.test.ts`, `tests/db/action-cap.test.ts` (existing equality), `tests/db/welcome-gift.test.ts` (one case through `handleCommand`)

**Interfaces:**
- Consumes: Task 1's `public.claim_welcome_gift`.
- Produces: `{ kind: 'claim-welcome-gift' }` in `GameCommand`; `export type WelcomeGiftValue = { healthPotions: number; staminaPotions: number; gold: number }`; `export type ClaimWelcomeGiftCommand = Extract<GameCommand, { kind: 'claim-welcome-gift' }>`; `CommandDatabase.claimWelcomeGift(actor: Actor, command: ClaimWelcomeGiftCommand): Promise<CommandResult<WelcomeGiftValue>>` (rpc `claim_welcome_gift`, throws `welcome-gift-unavailable` on an rpc error, as `claimDailyReward`).

- [ ] **Step 1: Failing tests.** In `tests/backend/commands.test.ts`, beside the daily reward's: `accepts claim-welcome-gift with the operation id and nothing else (welcome gift)` and `charges the command budget, then routes claim-welcome-gift to its own database call with the verified actor (welcome gift)`; add `'claim-welcome-gift'` to the sorted kinds list near line 1443. In `tests/db/welcome-gift.test.ts`: `claims through the game-command handler and answers redeemed the second time`.
- [ ] **Step 2: Run and see them fail.** `npx.cmd vitest run tests/backend/commands.test.ts` → FAIL (unknown kind).
- [ ] **Step 3: Implement** the contract types, `case 'claim-welcome-gift': valid = shape(); break;`, `SERVED['claim-welcome-gift'] = true`, the dispatch beside `claim-daily-reward`, `database.claimWelcomeGift`, and the SQL64 restatement; re-apply SQL64 (psql fallback).
- [ ] **Step 4: Run** `npx.cmd vitest run tests/backend/commands.test.ts tests/db/welcome-gift.test.ts tests/db/action-cap.test.ts` and `npm run typecheck`. Expected: PASS (action-cap: SQL list equals `RECEIPTED_KINDS`).
- [ ] **Step 5: Commit** the five files: `feat(gift): claim-welcome-gift command`.

### Task 3: Ad links meta-ad-01 and google-games-01

**Files:**
- Modify: `supabase/sql/64-welcome-gift.sql` (a section: `insert into private.signup_source_codes(code) values ('meta-ad-01'),('google-games-01') on conflict (code) do nothing;`)
- Create: `src/app/game/p/meta-ad-01/page.tsx`, `src/app/game/p/google-games-01/page.tsx` (as `yt-ad-01`'s: `<GameEntry source="…" />`)
- Modify: `src/features/promo/source.ts`, `tests/domain/promo-source.test.ts`, `tests/domain/promo-source-registry.test.ts` (read SQL64's seed too), `tests/browser/front-door.spec.ts` (two paths), `tests/db/pioneer.test.ts`, `docs/operations/promo-sources.md` (two rows: "Meta ad (Instagram and Audience Network), week-1 test (2.0.3)" and "Google games ad (Display in Android games), week-1 test (2.0.3)")

**Interfaces:** Produces the codes `'meta-ad-01'` and `'google-games-01'` in `PROMO_SOURCES` (or the list's existing name in `source.ts`) and in `private.signup_source_codes`.

- [ ] **Step 1: Failing tests.** `tests/db/pioneer.test.ts`: `counts a character made from each new ad link (SQL64: meta-ad-01, google-games-01)`, in the SQL63 case's shape. Registry and domain tests list both codes.
- [ ] **Step 2: Run** `npx.cmd vitest run tests/domain/promo-source.test.ts tests/domain/promo-source-registry.test.ts tests/db/pioneer.test.ts` → FAIL.
- [ ] **Step 3: Implement** the seed section, the two pages, the source list and the doc rows; re-apply SQL64.
- [ ] **Step 4: Run** the same command → PASS; then `npx.cmd playwright test tests/browser/front-door.spec.ts` (dev) → PASS.
- [ ] **Step 5: Commit**: `feat(promo): ad links meta-ad-01 and google-games-01 (SQL64)`.

### Task 4: Client read and gateway

**Files:**
- Modify: `supabase/functions/_shared/contracts/reads.ts` (`export type WelcomeGiftStatus = 'ready' | 'claimed' | 'none'`)
- Modify: `src/lib/api/reads.ts` (`readWelcomeGift`), `src/lib/api/gateway.ts` (optional `welcomeGift?(): Promise<WelcomeGiftStatus>` on the gateway; `'claim-welcome-gift'` in the live command allowlist near line 420), `src/lib/api/fixture-gateway.ts` (`welcomeGift` answers `'none'`; the command answers `unavailable`, as the daily reward)
- Modify: `tests/browser/live-routes.ts` (table `welcome_gift_state`, private, rows from `data.welcomeGift` as `[{ gladiator_id, status }]`, default `[]`; `LiveData.welcomeGift?: WelcomeGiftStatus`)
- Test: `tests/api/welcome-gift-read.test.ts` (new), `tests/api/live-gateway.test.ts`, `tests/api/fixture-gateway.test.ts`, `tests/api/live-routes.test.ts`

**Interfaces:**
- Consumes: Task 1's view, Task 2's command types.
- Produces: `readWelcomeGift(client: SupabaseClient): Promise<WelcomeGiftStatus>`: one `select('status')` on `welcome_gift_state`, `maybeSingle()`; no row → `'none'`; an unknown status, an error or a throw → `'none'` (Review Focus 4: never throws). `gateway.welcomeGift?.()` wraps it.

- [ ] **Step 1: Failing tests:** `reads ready, claimed and none from welcome_gift_state`, `answers none for no row, an unknown status, a 500 and a network error`, `sends claim-welcome-gift to the authenticated command endpoint and keeps its value and redeemed`, `the fixture preview answers none and refuses the claim as unavailable`, `live routes serve welcome_gift_state to its owner only`.
- [ ] **Step 2: Run** `npx.cmd vitest run tests/api/welcome-gift-read.test.ts tests/api/live-gateway.test.ts tests/api/fixture-gateway.test.ts tests/api/live-routes.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**: `feat(gift): welcome gift read and gateway`.

### Task 5: The Welcome gift card

**Files:**
- Create: `src/features/welcome-gift/WelcomeGiftCard.tsx`, `src/features/welcome-gift/welcome-gift.module.css`, `src/features/welcome-gift/useWelcomeGift.ts`
- Modify: `src/features/shell/CampShell.tsx` (mount and wiring)
- Test: `tests/browser/welcome-gift.spec.ts` (new; desktop and the 360 px mobile project)

**Interfaces:**
- Consumes: `gateway.welcomeGift?.()`, `gateway.command<WelcomeGiftValue>({ kind: 'claim-welcome-gift', operationId })`, `refreshOwner`, `show('inventory')` and the shell's `open` menu state, the owner's name, `POTION_ART` from `src/game/potion-art.ts` for the tiles.
- Produces: `useWelcomeGift({ gateway, viewer, fixture }): { status: WelcomeGiftStatus; hidden: boolean; hide(): void; claimed(): void }` (reads once per mount; `hide` lasts until reload) and `<WelcomeGiftCard name state onClaim onLater onOpenBag onClose />` with `state: 'ready' | 'busy' | 'claimed' | 'full'`, root `data-welcome-gift`.

Look and behaviour follow the mockup: the daily reward panel's style (`#1c1a22`, border `#2f2c3a`, gold `#e6b450`, Georgia title, 44 px buttons); a labelled dialog (`role="dialog"`, `aria-labelledby` the title), Escape = Later, focus to Claim on open and back to the camp on close. Shown only when `viewer === 'player'`, `status === 'ready'`, not hidden, and none of the promo welcome's blockers holds (a menu, card or scene open, scene not ready, a modal, patch or sign-in notice) nor the away summary. Claim: `busy` disables both buttons and shows `Claiming…`; ok → `claimed` and `refreshOwner()`; `inventory-full` → `full`; `redeemed` → close for good (Review Focus 5); `processing` → retry once after `retryAfterMs`; other refusals → a one-line `role="alert"` `The gift could not be claimed. Try again in a moment.` with Claim enabled. Open bag: closes the card and calls `show('inventory')`; in the full state, when `open` leaves `'inventory'` and the gift is still `ready`, the card opens again. On a 360 px viewport the card sits under the top bar at full width minus 16 px, no horizontal scroll.

- [ ] **Step 1: Failing browser tests** (routed live reads; `test.skip(production, …)` per Global Constraints), each on desktop and mobile:
  - `shows the welcome gift to a new player and claims it once`: card with the exact copy; Claim sends one `claim-welcome-gift`; the claimed text and Open bag appear; one owner read follows.
  - `Later and × hide the card until the next load`; reload shows it again.
  - `a full bag shows Open bag; the card returns when the bag closes`.
  - `nothing for claimed, none, a visitor, the fixture preview or a failed read` (Review Focus 4: the read returns 500).
  - `a redeemed answer closes the card for good`.
  - `fits 360 px with no horizontal scroll` (`noHorizontalScroll`).
- [ ] **Step 2: Run** `npx.cmd playwright test tests/browser/welcome-gift.spec.ts` with the private config → FAIL (no card).
- [ ] **Step 3: Implement** the hook, card, CSS and the shell wiring.
- [ ] **Step 4: Run** the spec, then `tests/browser/daily-reward.spec.ts tests/browser/shell.spec.ts tests/browser/front-door.spec.ts` (the card must not appear in them) → PASS. Then a screenshot of both viewports beside the mockup for Avi.
- [ ] **Step 5: Commit** the four files and the spec: `feat(gift): Welcome gift card in the camp`.

### Task 6: Migration M56 and the release docs

**Files:**
- Create: `supabase/migrations/<timestamp>_welcome_gift.sql`
- Modify: `docs/operations/migrations.md` (an M56 record above M55's, in its shape), `docs/CHANGELOG.md` (move the 2.0.3 Planned bullet to Built; add an ad links bullet), `docs/game-info/wiki-2.0.3-pending.md` (create if missing: a "Welcome gift" section in player words), `docs/ROADMAP.md` (status)
- Evidence: parent `logs/p205-m56-20261209/` (scripts hashed before use, outputs kept)

- [ ] **Step 1:** Reset the labelled local stack to M55 and save the M55 fingerprint, access audit and history; apply SQL64 once (psql fallback, exit 0); lint `db lint --local --schema public,private --fail-on warning` → pass.
- [ ] **Step 2:** Generate with CLI 2.120.0 `db pull welcome_gift --local --schema public,private --diff-engine pg-delta --yes` (`SUPABASE_TELEMETRY_DISABLED=1`, `npx.cmd --offline --no-install`), as M54's record. Complete the draft from SQL64 verbatim (ACLs, view options, the seed insert the diff omits, `check_function_bodies = off`, schema reload last); compare both function bodies with the source.
- [ ] **Step 3:** Two clean replays M01-M56: fingerprint and audit byte-equal to the source-applied ones; history + 1; lint pass; advisors no WARN/ERROR beyond M55's set.
- [ ] **Step 4:** Docs as listed; `npx.cmd vitest run tests/domain/patch.test.ts tests/db/game-info.test.ts` → PASS.
- [ ] **Step 5: Commit** the migration and docs: `feat(gift): migration M56 (welcome gift, ad links)`.

### Task 7: Gate

- [ ] **Step 1:** `npm run verify` (the full gate, serialized per `docs/operations/verification-gates.md`; nothing else builds or browses in this worktree meanwhile). Expected: every stage passes; the fixture-only cases skip in production as usual.
- [ ] **Step 2:** Ledger the result with the run's log path. Release steps (M56 push with `--skip-vault --agent no --output-format json`, the game-command deploy, the Pages client) are NOT part of this plan: each needs Avi's go.
