# Codes for any item (idea 190) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Game Info editor finds any item in the Codes tab by typing or by kind, and can make a code for the season rewards too.

**Architecture:** SQL65 (migration M57) lets a coupon hold any `private.entitlement_products` SKU, lets a coupon grant a season reward, gives the Winter Supporter title on redeem, and makes a pass claim of an already-owned reward grant nothing; `owner_codes` lists the season rewards. The client replaces the Item `<select>` with a combobox and kind chips built from data it already has.

**Tech Stack:** Postgres (Supabase CLI 2.120.0 workflow, AGENTS.md rules), Deno Edge (unchanged), Next.js client, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-codes-any-item-picker-design.md` (mockup https://claude.ai/artifact/PvzQg7VFW59T6P3PdLhduF, approved 2026-12-10).

## Global Constraints

- Season rewards a code can hold: `oak-banner`, `pine-banner`, `ember-banner`, `ember-hound`, `christmas-deer`, `winter-supporter` (`skin:frostbell-legionary` is already a shop item).
- Never edit a committed migration; M57 is generated from the whole of SQL65 and completed by hand per `docs/operations/migrations.md`.
- Every restated definition names its latest source; `tests/db/economy.test.ts` `reapplyEconomy()` must end with SQL65's restatements if it re-commits an older one.
- No new table. Limits, refusals and the 50-a-day cap stay as SQL62 states them.
- Kind chip labels and order: All, Pets, Banners, Skins, Titles, Passes, Bag slots. Source tags: Shop, Season reward, Christmas event, Not on sale.
- At most 8 suggestions. Internal tool: no Future Updates entry, no Wiki, no player changelog line.

## Review Focus

1. A reward given by code, then claimed from the pass: the claim must succeed and grant nothing new (no unique-index error).
2. A pass refund after a coded reward: the coded reward stays owned and worn.
3. Search with no match, or a chip with no item: the list says `No item matches “…”.` and the earlier pick stays (as the mockup); Make code never sends an empty SKU.
4. Keyboard: Arrow keys move, Enter picks, Escape closes without changing the pick, Tab leaves; a press outside closes.
5. An old cached client reading the Winter Supporter title given by code: the owner read must still parse (title source stays `season-pass`).

---

### Task 1: SQL65 source and its DB tests

**Files:**
- Create: `supabase/sql/65-codes-season-rewards.sql`
- Test: `tests/db/owner-codes.test.ts`, `tests/db/coupons.test.ts`, `tests/db/economy.test.ts` (chain), `tests/performance/capacity-model.ts` (no new table: unchanged)

**Interfaces:**
- Produces: coupon FK `coupons_sku_product_fk` → `private.entitlement_products(sku)`; `owner_codes` list items for the six rewards as `{ sku, onSale: false, pickable: true, passEndsAtMs: null }` after the `paid_catalog` items, in `SEASON_REWARDS` order.

- [ ] **Step 1: Write the failing DB tests**
  - owner-codes: "lists the season rewards after the shop's items, not on sale and pickable"; "makes a code for the Christmas deer".
  - coupons: "a deer code gives the deer as owned (entitlement source coupon)"; "a Winter Supporter code gives the title row once (source season-pass)"; "a pass claim of a reward the code gave is accepted and grants nothing more"; "a pass refund leaves the coded reward owned".
- [ ] **Step 2: Run on the M56 stack** — `npm run test:db -- owner-codes coupons` (serialized, nothing else browsing). Expected: the new cases FAIL (`invalid`/`sku`, FK, check violations).
- [ ] **Step 3: Write SQL65**: (1) drop `coupons_sku_fkey`, add `coupons_sku_product_fk`; (2) restate `entitlements_season_origin_check` (latest 61) with `source in ('season-pass','coupon')` for the six SKUs; (3) restate `public.redeem_coupon` (latest 53) adding, after the entitlement insert, the `winter-supporter` title row (`source 'season-pass'`, `on conflict do nothing`); (4) restate `public.season_pass_command` (latest 58) so any reward with an active entitlement is claimed without a second grant; (5) restate `public.owner_codes` (latest 62) list and create; ACLs as their sources state. Header in SQL62's form (decision, what, relies on, locks).
- [ ] **Step 4: Apply via the psql fallback and rerun** — Expected: PASS; then `economy`, `access-matrix`, `season-pass`, `welcome-gift` pass; extend `reapplyEconomy()` if economy fails on a restated definition.
- [ ] **Step 5: Commit** `feat(db): codes can hold season rewards (SQL65, idea 190)`.

### Task 2: Migration M57

**Files:** Create `supabase/migrations/<ts>_codes_season_rewards.sql`; Modify `docs/operations/migrations.md`, the ships test in `tests/db/owner-codes.test.ts`.

- [ ] **Step 1:** Add "ships M57" (the migration file exists, carries SQL65's sections). Run: FAIL (no file).
- [ ] **Step 2:** Reset to M56, fingerprint/audit/history/registry match the sealed M56 replay; lint SQL65 source-applied; `db pull codes_season_rewards --local --schema public,private --diff-engine pg-delta --yes`; complete from SQL65 verbatim (M56's `complete` script pattern, hashed first).
- [ ] **Step 3:** Two clean replays M01-M57 match the source-applied fingerprint, audit and registry byte for byte; lint; advisors equal M56's; DB suites above pass on replay2. Expected: "ships M57" PASS.
- [ ] **Step 4:** Record M57 in `docs/operations/migrations.md` (M56's form). Commit `feat(db): M57 codes season rewards`.

### Task 3: Item catalog helpers

**Files:** Modify `src/features/game-info/owner-codes.ts`; Test `tests/features/owner-codes.test.ts`.

**Interfaces:**
- Produces: `type CodeKind = 'pet' | 'banner' | 'skin' | 'title' | 'pass' | 'bag'`; `type CodeTag = 'Shop' | 'Season reward' | 'Christmas event' | 'Not on sale'`; `codeEntry(item: OwnerCodeItem): { sku, name, kind: CodeKind, tag: CodeTag, picture: string | null, pickable }`; `searchItems(items, kind: CodeKind | 'all', text): entry[]` (case and spaces ignored, name match, at most 8 when text is non-empty); `kindCounts(items): Record<CodeKind | 'all', number>`; `givesLine(entry, passEnds, now): string`.

- [ ] **Step 1:** Tests: names and kinds for every `PAYMENT_CATALOG` SKU and the six rewards; "deer" finds Christmas deer only; chip Pets with "" lists every pet; counts; the deer's line reads `Season reward: the code gives it as owned, no days to claim.`; a pass keeps today's pass line. Run: FAIL (not exported).
- [ ] **Step 2:** Implement from `SEASON_REWARDS`, `SKINS`, `skuName`; tag Christmas event for an event skin, Not on sale when `!onSale` and not a reward. Run: PASS. Commit.

### Task 4: The picker in CodesTab, and the redeem line

**Files:** Modify `src/features/game-info/CodesTab.tsx`, `src/features/game-info/game-info.module.css`, `src/features/supporter/supporter-text.ts` (`couponSuccess` for a reward SKU), `src/features/supporter/SupporterShop.tsx` (accept a reward SKU in the result); Test `tests/browser/owner-codes.spec.ts`, `tests/features/supporter-text.test.ts`.

- [ ] **Step 1:** Browser tests (desktop and mobile): type "deer", pick with ArrowDown+Enter, Make code sends `sku: 'christmas-deer'`; chip Pets narrows and shows counts; Escape keeps the pick; no match shows `No item matches “…”.` and keeps the pick; a press outside closes the list; no horizontal scroll at 360px. Unit: `couponSuccess('christmas-deer')` reads `Coupon redeemed: Christmas deer. Choose it in My gladiator ›`; Winter Supporter reads `Coupon redeemed: Winter Supporter title.` Run: FAIL.
- [ ] **Step 2:** Implement the combobox (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, listbox options with picture, name, kind, tag) and chips (`aria-pressed`) per the mockup. Run: PASS; then `owner-codes`, `supporter-shop`, `game-info` specs.
- [ ] **Step 3:** Commit; ROADMAP/ideas log mark idea 190 built.

### Task 5: Whole-branch check

- [ ] Full unit suite alone; affected browser specs serialized; DB suites per Task 1 on the M57 replay; one fresh final review; ledger.
