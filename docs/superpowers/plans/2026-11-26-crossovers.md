# Limited-time skins and titles implementation plan

> Use Superpowers test-driven development and subagent-driven development. Leave all work unstaged for Claude.

**Goal.** Ship operator-scheduled cosmetic events, including the dormant original Lantern Vigil, and award Maximus for a successful depth-30 clear.

**Architecture.** Reuse the SQL activity settlement, title holdings, Messages, cosmetics catalog, entitlements and verified PayPal checkout. Keep event authorization separate from lasting entitlements. Use existing surfaces and the approved copy. [Approved design](../specs/2026-11-26-crossovers-design.md) · [Mockup and copy](../../../.superpowers/design/2026-11-26-crossovers/README.md)

**2026-11-27 ruling and result.** Keep the approved rule for any expedition. The original Sunbreak Summit light cohort earned Vigil Keeper in 0 of 4,000 calendars against a 60% lower confidence bound. The preregistered guided route passed on all 96,000 fresh calendars. The separate report-only Sunbreak diagnostic put the capped Duelist/Ranger at 1.30% and the two PvE-30 reference builds at 76.23% and 75.25% against a 65–85% band. [Report](../../balance/2026-11-26-crossovers-sim.md) · [Data](../../balance/2026-11-26-crossovers-sim.json) · [Archived RED drafts](../../../codex-evidence/crossovers/draft-tests/README.md)

## Constraints

- Branch `codex/2.0-crossovers`, baseline `271661b6`. Use SQL49 and restate changed functions from their newest installed sources through SQL46. Make additive shared-file changes for the other batch-2 merges.
- Use no network, installations, migrations, database, Docker, `.env` reads or Playwright in this workspace. The authorized design-worktree operator applies SQL49 and runs its database and browser checks.
- Freeze a 14-day Lantern Vigil at $2.99 USD after approval of live dates. The staged offer is dormant. Free title proof uses three distinct four-hour game days, with eligible scheduled finishes in the half-open event window. Maximus uses a real successful frozen v4 depth-30 result.
- Use only approved player copy and established templates. Track any additional exact copy for Avi. Retain the previous game rules and asset/receipt compatibility.

## Tasks

1. [x] **Balance gate.** Author and run a seeded `scripts/balance/crossovers*` simulation over the baseline `271661b6`. Simulate 14-day expedition participation by level, schedule and route. Run v4 depth 30 with legal fitted gear, no role and all four roles, with zero and ordinary potions. Pin Arena and default battle-plan parity and compare frozen gameplay and rewards across event/ownership states. Save script/input hashes, seed protocol, samples and `docs/balance/2026-11-26-crossovers-sim.md` and `.json`. The 2026-11-27 authorized replacement gate passed before implementation started.
2. [x] **SQL event, announcements and earned titles.** Add private event, offer and proof stores, operator controls, one linked Admin announcement, and title grants on qualifying settled results. Pin new RPCs in the access matrix, classify tables, and restore payment definitions after the economy fixture replays historical SQL. Database execution remains in the operator handoff.
3. [x] **Commerce and art.** Bind event orders to the sale window and provider authorization. Preserve post-cutoff reconciliation and refund behavior. Ship the original Copper Lantern costume through the deterministic generator with both body fits. Focused fake-provider regressions and the asset-byte check passed.
4. [x] **Edge and client.** Ship `GET /functions/v1/crossovers` with verified owner scope over the service-only invoker RPC. Extend Messages, the Supporter shop, receipts, Looks, Results and title picker. Add guarded desktop and 360 px browser cases. Browser execution remains in the operator handoff.
5. [x] **Offline handoff.** Verify focused RED then GREEN, the restricted unit suite with exact named exclusions, then serialized offline typecheck. Leave the index untouched. [Offline results and changed files](../../../codex-evidence/crossovers/README.md)

## Review focus

- Freeze proof from the scheduled slot. A worker delay after close, an exact boundary, and an out-of-order earlier victory each have distinct expected results.
- A checkout authorized before close can settle later. A post-cutoff retry checks status without creating a capture. A late verified anomaly enters review.
- One account cannot obtain another account’s progress or order. A replay or failed settlement cannot grant again. Full refunds affect only the funded skin.
- An older or partial title read retains recognized titles. Orders and Looks remain reachable after the event offer is removed. Stored game and combat results keep their existing shape and values.

## Operator handoff

Apply SQL49 after SQL40–46 and the earlier integrated batch-2 sources. Run `tests/db/crossovers.test.ts`, `tests/db/access-matrix.test.ts`, `tests/db/economy.test.ts`, `tests/db/skins.test.ts` and `tests/browser/crossovers.spec.ts` in the authorized Design runtime. Verify the generated migration through the project's separate migration-only replay workflow. The new `crossovers` Edge entrypoint must be available before using a client that displays events.

The dormant `lantern-vigil` seed has no public dates or checkout. After separate publication approval, an operator can stage the dates and private approval reference with `private.stage_cosmetic_event`, publish with `private.publish_cosmetic_event`, and enable the event checkout switch with `private.set_cosmetic_event_checkout_paused`. The global payment switch still applies. Before start, cancel an unused announcement with `private.cancel_cosmetic_event` and carry its registered content to a new ID with `private.replace_cancelled_cosmetic_event`. `private.hide_cosmetic_event` hides promotion and stops new checkout without invalidating earned titles or purchases. Run the bounded owner-only `private.purge_event_title_days` maintenance periodically after the 90-day support window. Verify the date and UTC offset, sale phase, and announcement read before promotion.
