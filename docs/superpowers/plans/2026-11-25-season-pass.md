# Season Pass Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development and superpowers:test-driven-development. The design is approved and the user has already chosen the implementation worktree.

**Goal** — Ship account-wide season-day claims and four cosmetic rewards for Cloudiator 2.0 using the gift card, Supporter shop, and Looks.

**Architecture** — Postgres owns published dates, claims, checkout eligibility, and effective ownership. The existing game-command and PayPal handlers authenticate mutations. React reads a bounded projection from Supabase and displays the approved copy. Deterministic asset generators produce the reward icons and equipped sprites.

**Tech stack** — PostgreSQL, Supabase Edge Functions, TypeScript, React, Next.js, Vitest, Playwright, and the project's Node asset builder.

**Spec** — [Season pass design](../specs/2026-11-25-season-pass-design.md). The approved copy lives in the mockup README. The requested implementation source is `supabase/sql/40-season-pass.sql`.

## Constraints

- Use `design-f` on `codex/2.0-season-pass` at `ef9dc41`. M42 and SQL36 are the payment baseline. Read local Next.js documentation before client changes.
- A season runs for 28 UTC days. Sales stop 48 hours early. Reward claims stay open seven days after the end. One day can be claimed per account per UTC date, independently of the Daily reward.
- Free rewards are Oak banner at 7 days and Pine banner at 21 days. Cosmetic rewards are Ember banner at 7 days and Ember hound at 21 days. The cosmetic track costs $4.99 USD once per season. The rewards grant cosmetics only.
- Acquire the account lock first and sample database time under the mutation locks. Preserve old PayPal, coupon, and renown behavior. Pin exact grants and use distinct PL/pgSQL record and alias names.
- Checkout starts off and production stays subject to Avi's separate approval. This work produces SQL source only. No migration edits, commits, installs, network, dotenv reads, node_modules changes, Docker, psql, Supabase CLI, run-db.mjs, or Playwright execution in `design-f`.

## Review focus

- Ambiguous success followed by a rollover or refund returns the existing receipt while the current read reflects current eligibility.
- Two devices claiming the same date or reward create one durable write and one grant. A recreated gladiator retains account progress.
- An account with active ownership or an unresolved prior order cannot be charged again. An order reserved before the cutoff can settle during grace, while a late verified capture goes to operator review without granting access.
- Full refunds and final reversals clear worn paid cosmetics within settlement. Free rewards and historical claims survive. A verified repurchase restores ownership of previously claimed paid rewards.
- A 360 px player can complete both independent claims, switch tracks, return from checkout, and select the earned cosmetic through keyboard controls or touch.

## 1. Claims, payments, and effective ownership

- [ ] Add `tests/db/season-pass.test.ts` first. Pin published metadata and exact grants, separate daily claims, UTC windows, ownership and receipt replay, duplicate/racing claims, inactive or stale IDs, post-lock time, rollback, and absence of gameplay ledger writes.
- [ ] Add `supabase/sql/40-season-pass.sql`. Keep published season, track and milestone metadata immutable and non-overlapping. Enforce composite claim keys and derive payment price and reward grant targets from server-owned catalogs. Extend `entitlements` with grant-only reward products and gate paid reward ownership on active season access. Reuse existing payment RPC signatures and explicit grants. A service-only `season_pass_command(actor_id uuid, operation_id uuid, input jsonb)` maps `claim-season-day` and `claim-season-reward` into the shared receipt budget. A service-only `season_pass_state(actor_id uuid)` returns bounded public metadata and owner-scoped flags and rewards.
- [ ] Add payment boundary tests for pause, pending and owned orders, completion during grace, capture cutoff, late verification, mismatches, refund and reversal fallback, and repurchase. Keep existing payment tests in the handoff. Update the access matrix and the capacity model for the new relations and review source replay fixtures for restated definitions.

## 2. Guarded Edge and payment transport

- [ ] Test exact request shapes and delegation before editing the shared command and payment handlers. Require the verified actor, gladiator, season and operation IDs. Require the bounded milestone ID only for reward claims. Reject extra fields and unknown payment products.
- [ ] Add both claim kinds through `supabase/functions/_shared/contracts/commands.ts` and the existing `game-command` backend. Keep both receipted. Pass the canonical input to the Season pass SQL RPC. Extend the shared purchase SKU parser for the bounded `season-pass-<slug>` family while reserving only known and eligible products in SQL.
- [ ] Add `GET /functions/v1/season-pass` for the read. Verify a supplied Google session before passing its owner ID to SQL. Omit the owner ID for visitor preview. Use bounded, separate per-isolate read budgets so background refresh leaves the account activity signal alone. Require an exact CORS origin and disable response caching.
- [ ] Add a rate-limited owner-only `check` checkout action for season orders. It can verify provider state and settle a result through the existing reconciliation path. Keep new order and capture gates server-side, and keep verified refunds available during a pause. Test that a foreign order or forged request never reaches PayPal.

## 3. Deterministic cosmetics

- [ ] Add asset assertions before generator changes. Pin the four IDs `oak-banner`, `pine-banner`, `ember-banner`, and `ember-hound`, 16×16 icons, equipped banner frames and the follower's idle, walk, and sit directions and anchor.
- [ ] Add original art under `assets/source/`, extend the manifest and live game renderer, and generate the review sheet. Run `node assets/source/build-assets.mjs` and `node assets/source/build-assets.mjs --check` with the existing local tools.

## 4. Gift, Supporter shop, and Looks

- [ ] Write `tests/browser/season-pass.spec.ts` before the UI. Cover the shared gift dot, independent claim, retry of the same intent, track navigation, reachability and UTC boundaries, shop return, provider status, equipped Looks and refund fallback. Give fixture-dependent groups the explicit static-mode skip.
- [ ] Extend the existing Daily reward gift and Supporter shop. Add a bounded season read client and account-scoped refresh on claim, resume, payment check, and date rollover. Remember the gift tab during the session. Keep the Daily reward available through a season error. Add one scrollable mobile sheet with approved labels, a live claim announcement, and focus restoration. Use the existing Looks workflow and retain explicit equip selection.
- [ ] Use the same owner order read and PayPal return mechanism for a season SKU. Only verified order/entitlement state may unlock the track. Keep product preview and sign-in available during sale with checkout paused.

## 5. Verification and handoff

- [ ] Run the restricted unit suite using the runner config loader, disabled cache, `envDir: false`, workspace-local `TEMP` and `TMP`, and process-local `safe.directory` with forward slashes. Enumerate exclusions by case name before starting. Run `npm run typecheck` after the unit suite with the offline cache and confirm asset generation is current.
- [ ] Hand off the SQL source, `tests/db/season-pass.test.ts`, applicable access/payment/capacity regressions, and `tests/browser/season-pass.spec.ts` to Claude for runtime checks. Include the disabled checkout state and any copy outside the approved list in the final handoff.
