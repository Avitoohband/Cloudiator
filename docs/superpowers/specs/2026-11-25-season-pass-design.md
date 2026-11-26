# Season pass · Cloudiator 2.0 design

Avi approved the mockup and the Season pass for Patch 2.0 on 2026-11-25. The paid track depends on the existing Supporter shop checkout and payment verification. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-season-pass/mockup.html).

## Why and goals

Future Updates describes a free season track and an optional cosmetic track. Ideas 76 and 98 provide the 2.0 payments and balance context, with idea 76 recording Avi’s “anything related to payments should be included next as well (dyts, skins, pets and so on.)”. The mockup uses the game’s terms **Daily reward**, **Supporter shop**, **Looks** and **Account-bound**. [Ideas log](2026-10-29-next-patch-ideas.md) · [Roadmap](../../ROADMAP.md) · [Future Updates](../../game-info/future-updates.draft.json) · [Wiki draft](../../game-info/wiki.draft.json).

- Give every signed-in player with a gladiator a free seasonal goal and visible progress. Use a familiar claim action, with a buffer for missed days.
- Offer one optional purchase for the season. Use verified payment and account-bound ownership, and show reward previews before checkout.
- **Non-goals:** subscriptions, automatic renewal, purchasable skips, tradable rewards, ranked credit, combat bonuses, changing the Daily reward’s streak or payout, and tying seasons to Arena standings or seasonal camp art.

## Approved offer

Run a 28-day season with a **Free track** for every player and an optional **Cosmetic track** for **$4.99 USD once per season**. A free **Claim today** adds one season day per account for the current UTC day, which starts at 00:00 UTC. The pass and the Daily reward use separate claims inside the same gift card. Missed days do not reset progress, and each player can miss up to seven days while still reaching the final milestone. Sales stop 48 hours before the season ends. Earned rewards can still be claimed for seven days after the end. A player who buys the cosmetic track later gets access to already-earned milestones. Claims and equipping are deliberate actions. Claimed cosmetics remain available after the season, subject to active ownership.

| Claimed days | Free track | Cosmetic track |
| --- | --- | --- |
| 7 | Oak banner | Ember banner |
| 21 | Pine banner | Ember hound |

Make three 16×16 banner icons and three compatible equipped banner designs, plus the hound icon and palette-locked idle, walk and sit frames using the existing follower footprint and directions. Add manifest look IDs and review sheets in the existing deterministic generator pipeline. Use the prototype swatches as references for production art review. [Art source](../../../assets/source/README.md).

## Player flow

1. **Open.** The existing gift opens its card with **Daily reward** selected on first open and a **Season pass** switch while a pass can be viewed. Remember the selected panel for the current play session. No automatic pop-up. The gift dot covers a ready Daily reward, available season day or claimable season cosmetic. Looking at a tab leaves the dot until the opportunity is resolved or closes. The tabs share the same corner entry when checkout is paused.
2. **Claim a day.** The pass shows its name, exact end in UTC, claimed days and the two milestones on **Free track**. **Claim today** adds one day. Progress survives missed dates, is shared by devices, and becomes read-only for day claims at season end. The Daily reward remains a separate 7-day streak and claim, with its existing payouts and reset.
3. **Claim cosmetics.** A reached milestone offers **Claim reward**. A successful claim records a cosmetic in **My gladiator → Worn equipment → Looks** and offers **In Looks** as a shortcut. Claiming does not wear it. If the player already earned enough days before paying, paid milestones become claimable when the verified pass is active. Unreached milestones stay visible with their required day. A worn banner or follower can be changed through the existing Looks selection.
4. **Buy.** The **Cosmetic track** shows reward names, the $4.99 USD one-time price, the sales cutoff 48 hours before the season ends, and the player’s progress before **Get cosmetic track**. The Supporter shop opens the seasonal product card and shows which remaining milestones can still be reached if every remaining day is claimed. **Continue to PayPal** opens the existing checkout. Cancel returns to the product. Cloudiator shows payment pending, confirmed, failed, or refunded based on owner order state. A pending order can be checked again. The card supplies a return to the pass. A player who completed payment sees their earned milestones again on return.
5. **End.** At the UTC boundary, stop adding days. During the 7-day grace window players can claim reached milestones from any track they validly own. After grace, the most recent ended pass remains read-only until the next pass opens. Claimed looks stay in **Looks**. A visitor can preview from the shop during sale and sees the sign-in prompt. Before the first pass or after its archived card is removed, opening the pass via a saved link shows the empty message.

## Exact new player text

`{utcDate}` is a day and month, with year if needed. The UI uses the game’s chosen 12/24-hour display format for normal clocks and labels the exact pass boundaries in UTC. The mockup uses an illustrative winter season and the approved price. Broken-outline labels in the mockup are review markings.

| State | Copy |
| --- | --- |
| Gift switch and pass | `Season pass` · `Winter pass` · `Free track` · `Cosmetic track` · `Ends {utcDate}, 00:00 UTC` · `Sales end {utcDate}, 00:00 UTC` · `{claimed} of 28 days claimed` · `Claim one day at a time. Missed days don’t reset your progress.` |
| Day claim | `Claim today` · `Day claimed. Come back after 00:00 UTC.` · `Claiming…` · `We couldn’t confirm your claim. Try again.` |
| Milestones | `Oak banner` · `Pine banner` · `Ember banner` · `Ember hound` · `Day {day}` · `Locked` · `Claim reward` · `Claimed` · `In Looks` · `Track needed` · `Unclaimed` · `Days you’ve already claimed count for both tracks.` |
| Shop and ownership | `Get cosmetic track` · `Winter pass cosmetic track` · `{price} USD · One-time purchase` · `Account-bound cosmetics.` · `You can still reach day {day}.` · `You can still claim rewards you’ve earned.` · `No cosmetic milestones within reach.` · `Back to Season pass` · `Cosmetic track unlocked.` · `Cosmetic track sales have closed.` |
| Payment or access | `Payment pending. Check again in a moment.` · `Check payment` · `Payment cancelled.` · `Payment didn’t go through.` · `Checkout is paused.` · `Cosmetic track access removed after a refund or reversal.` · `Sign in to claim rewards.` |
| End, empty and read | `Season ended. Claim earned rewards by {utcDate}, 00:00 UTC.` · `Season ended. Claims are closed.` · `No season pass right now.` · `Loading season pass…` · `Couldn’t load the season pass. Try again.` |

Reuse **Daily reward**, **Supporter shop**, **Continue to PayPal**, **Close**, **Cancel**, **Try again** and **Sign in with Google**. The accessible track group is `Season pass tracks`. Reward buttons use their visible action plus the reward name, for example `Claim reward, Oak banner`. A claimed row conveys its state with text and a check. A claim in progress retains focus and announces completion or an error once. The gift announces `Season pass ready to claim` when it is ready and Daily reward is already claimed.

## Desktop and 360 px phone

- **Desktop.** Open the gift card under the top-right cluster at about 380–420 px. Keep the pass title, time and daily claim at the top. Hold the milestones inside the card’s scroll area. Supporter shop opens from the track and returns to the same focus position and scroll. Close or Escape returns focus to the gift opener.
- **Phone.** Use a single sheet with a 12 px gutter, 44 px touch targets, a scrollable milestone area and room for bottom safe-area insets. Keep the two top tabs and two track controls in one row each at 360 px. Wrap dates, prices and reward names in place. Open the Supporter shop as the one active sheet. No additional corner icon or hover-only information.
- **Both.** Tab in logical order. On tab changes, support keyboard navigation and announce the selected tab. Restore the correct opener after shop, provider return or cancellation. Show the server-confirmed state on resume rather than inferring access from the returned URL. A load error leaves Daily reward and the Close action available.

## Data, server and anti-abuse

**Superseded 2026-11-25: Avi chose SQL40 for the season pass** (`supabase/sql/40-season-pass.sql`). Assign its migration identifier during implementation and sequence it after M42 payments and the actual intervening release migrations. The baseline SQL36 **M42** hardcodes the first three paid SKUs, limits grants to `paypal`, `renown` and `coupon`, and has Looks checks for the launch variants. Account locks, command receipts, provider reconciliation and owner-only entitlements already exist. [M42 payments source](../../../supabase/sql/36-payments.sql) · [Daily reward source](../../../supabase/sql/33-daily-reward.sql) · [Payments runbook](../../operations/payments.md).

| Proposed record | Fields and integrity |
| --- | --- |
| Season | Stable ID, title, immutable published version, status, ordered UTC `starts_at`, `sales_end_at`, `ends_at`, `claims_end_at`. Set the boundaries to UTC midnight, with `ends_at` 28 days after `starts_at`, `sales_end_at` 48 hours before `ends_at` and `claims_end_at` seven days after `ends_at`. Allow at most one pass in the day-claim window and avoid overlapping grace with a new pass in the first release. Default dormant until deliberately published. |
| Track and milestones | `(season_id, track_id)` with Free and Cosmetic track. Cosmetic track points to one M42 PayPal product SKU for that season, with max one active per account. Milestones have a stable key, required claimed-day count and a known cosmetic entitlement SKU. Published dates, requirements, SKUs and reward names are immutable. A narrower price/visibility switch is owned by the checkout catalog and sales policy. |
| Daily claims | Private rows keyed by `(owner_id, season_id, utc_day)` and receipt ID. Derive count from the maximum of 28 rows per owner and season. Store a server timestamp. No browser-supplied dates or counters. |
| Milestone claims | Private rows keyed by `(owner_id, season_id, track_id, milestone_id)`, with receipt, timestamp and initial qualifying purchase entitlement ID for audit when paid. No client-supplied grant target. Use composite FKs to bind the season, track and milestone. |
| Entitlements and Looks | Keep `public.entitlements` as the ownership ledger. Normalize its SKU FK to an entitlement-product catalog seeded with current M42 SKUs. Make `paid_catalog` the purchasable subset. The season access SKU is sold there and the reward SKUs are grant-only. Extend the bounded `source` and origin checks with `season-pass`, a unique claim reference and a one-slot bound. Reuse owner-scoped reads, Looks equip validation and the public equipped-look projection. A paid reward’s effective ownership also requires a current, active entitlement for that season’s access SKU. |

- Authenticate through the existing guarded Edge command and payment paths. Verify owner and gladiator from the session, allowlist actions and IDs, and take the existing account lock before any relevant character or entitlement row locks. Sample authoritative time after acquiring the guard locks. Check season window, availability, sufficient daily claims and active paid access again in the mutation. Serialize with purchase settlement, refunds and equip changes.
- Link each successful claim and grant in the same transaction. Reuse operation receipts and the existing durable-write budget. Return a saved receipt for the same operation and input before considering current time. A repeated natural-key claim with a fresh operation ID reads the canonical result without another grant or receipt. Retries after an ambiguous result reuse the operation ID. After any replay, refresh current progress and ownership so a stale receipt cannot unlock an expired or revoked reward. Denied requests consume no durable claim rows. Bound page sizes, rates, attempts and history reads. Direct owner writes are denied. The public can see only allowlisted published metadata and equipped look IDs.
- Publish allowlisted reward IDs and checkout SKU metadata. Add a supported product type to catalog, checkout contracts, UI and settlement. Preserve existing M42 orders, receipts, look selections, coupons and renown bag slots. A new order takes its server-owned price and currency snapshot. Derive pending, confirmed, cancelled and refunded from the existing PayPal capture, webhook and reconciliation paths. A provider return URL never grants track access. Freeze new pass orders at sales cutoff. An already-started order can settle while claims remain open. Prevent initiating capture after grace. If reconciliation reveals a new late capture after the claim deadline, route the paid order to operator review and verified refund handling. Keep published support copy and operator procedure ready before sale.
- A verified full refund or final reversal of the access order removes effective ownership for the dependent paid looks and reprojects any worn look to its documented fallback in the same transaction. Keep claim history and free rewards. A confirmed repurchase of the same season before the sales cutoff restores ownership of previously claimed cosmetics, with fresh selection in Looks. Partial refunds and open disputes use M42 review treatment and preserve active access pending resolution. Continue reconciliation when checkout is paused.
- Use a distinct private claim store from `daily_rewards`. The four approved rewards grant account-bound cosmetic entitlements only. Same-day claims are safe across tabs, devices, character recreation and calendar changes. The same day-claim eligibility checks hold for free and paid users.

## Verification before a release plan

Before release, prove old M42 purchases and coupons, account isolation and cross-device claims, invalid and stale IDs, before/at/after all UTC boundaries, late joins, progress after missed days, double clicks and racing IDs, rollback if the entitlement grant fails, and consistent ownership after verified capture/refund/reversal. Cover purchase during a pending prior order, checkout paused, sale cutoff with an existing order, late confirmation and repurchase. Confirm there are zero gameplay ledger changes for the approved rewards. Run the sandbox payment paths and local migration replay. Update the Wiki’s Daily reward, Supporter shop and Looks guidance at release.

## Superseded options

- Superseded 2026-11-25: Avi chose Patch 2.0 over the earlier plan to launch the pass after 2.0 payments had been running for a while.
- Superseded 2026-11-25: Avi chose a free track and a $4.99 USD one-time cosmetic track each season over a $2.99 first-season price or a free-only pilot. The provisional $4.99 became the approved price.
- Superseded 2026-11-25: Avi chose Oak and Pine banners on the free track and Ember banner and Ember hound on the cosmetic track over one banner per track and the suggested free-track potion. The earlier “maybe also potions” is resolved for this release.
- Superseded 2026-11-25: Avi chose separate pass and Daily reward claims in the same gift card over a Daily reward claim that also advances the pass.
- Superseded 2026-11-25: Avi chose a 28-day season with milestones at 7 and 21 claimed days, sales ending 48 hours early and earned claims staying open for seven more days over moving the final milestone to day 14.
