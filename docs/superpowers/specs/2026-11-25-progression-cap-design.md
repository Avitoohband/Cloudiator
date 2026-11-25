# Level and attribute caps (Cloudiator 2.0)

Selected by Avi from Future Updates, 2026-11-25. Design for mockup review. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-progression-cap/mockup.html)

## Why and goals

Give players a clear end to level and base-point progression, so endgame combat can be balanced around a known range while builds still differ by class, equipment and point spread. The Future Updates entry sets level 20, 100 total base points across five attributes, separately applied gear and class bonuses, and one optional free reset per existing character. The roadmap calls for an in-game message and companion video. In idea 22, Avi asked for a “respec option for attributes in messages with explanation about which attrubutes good for which class. it will come with video.” Idea 24 asks for a suggested spread and idea 98 records the 2.0 reset decision, “Yes, optional, once.” [Roadmap](../../ROADMAP.md) · [Ideas 22, 24 and 98](2026-10-29-next-patch-ideas.md) · [Future Updates draft](../../game-info/future-updates.draft.json) · [Wiki draft](../../game-info/wiki.draft.json)

- Show the two caps separately. A gladiator may reach level 20 before earning or spending all 100 points.
- Preserve the meaning of earned, available and assigned points. Introduce the reset from Messages and keep it available in My gladiator until its build takes effect.
- Keep class choice, existing rewards and replay records. Rebalance combat or release levels 25 and 30 only with a separate decision. Paid resets, a new gear tier, XP conversion and a new currency are out of scope.

## Cap math and XP

**Recommended · Count the points players assign.** The five numbers in today's Attributes and stats are allocations. Let spent be the sum of Strength, Agility, Vitality, Endurance and Precision allocations, including the ten points put in at creation. Enforce `0 ≤ spent ≤ earned ≤ 100`, with `unspent = earned − spent`. Gear, class multipliers and the existing fixed +5 per stat are part of combat derivation outside that budget. For example, 30 + 20 + 20 + 15 + 15 spends 100. Guardian's Vitality before gear resolves from (5 + 20) × 1.05, with current rounding. Keep v3's order of operations: add a gear bonus before multiplying by the class bonus. Counting the fixed +5s in the proposed 100 would leave only 75 assignable points and put the current level-20 Training allowance of 90 already over cap. [Existing build validation](../../../supabase/functions/_shared/domain/build.ts) · [Existing stat derivation](../../../supabase/functions/_shared/domain/stats.ts)

**Recommended · Keep the v3 Training curve through level 19.** A gladiator can earn up to `10 + 4 × level` at levels 1–19, and up to 100 at level 20. Level 19 allows 86. Level 20 opens room for up to 14 more through Training. Under v3, level 20 would allow 90. Award one point per successful qualifying Training, retain two Trainings per game day, and leave previously earned lawful points above a character’s ordinary level allowance spendable. At full budget, Training gives zero points and still follows the existing stamina and daily-activity rules. Schedule explains both. Leveling grants zero points. A smoother option would spread the extra room over levels 11–20 and require retesting progression and level-12 builds. [Existing Training policy](../../../supabase/functions/_shared/domain/economy.ts) · [Schedule Training hints](../../../src/features/schedule/training-cap.ts)

**Recommended · Keep the XP curve and finish its bar at 20.** Each advancement takes `100 × current level` XP. Reaching 20 from a new level 1 takes 19,000 XP. A grant can cross multiple levels up to 20. The final crossing sets XP into the level to zero. Keep the original activity XP award in its result and ledger history and award ordinary loot, gold and other rewards. Future XP beyond the cap neither banks progress nor converts to another reward. Use existing **Max level** and a full bar in Level and stamina. Complete the corner chip’s thin XP line, which is decorative. Remove the remainder, next-level ghost segment and hint at the cap. Before it, bound every projection to level 20. [Existing XP UI](../../../src/features/character/xp-progress.ts) · [Existing XP application](../../../supabase/functions/_shared/domain/inventory.ts)

## Player flow

1. The release note appears in **Messages**. Existing human gladiators see the free offer until used, and people whose profile needed correction see their own affected values. Only the valid affected rows show. New gladiators who read the release note see the cap and guide without the offer. Keep the note in the inbox after it is read. No modal opens automatically.
2. In **My gladiator › Level and stamina**, the XP bar shows progress below level 20. At 20 the full bar is labeled **Max level**. Show the base-point budget in **Attributes and stats** and in **Plan a build**. Below the cap, show the normal earned/unspent counter alongside it. At 100 spent, the existing add controls disable. Class bonus labels and effective stats remain beside the relevant attribute, and the budget uses the same total in both places.
3. **Plan a build** from the note or **Plan a build with it** from Overview opens the normal form. **Use free reset (once)** allows decreases and previews the resulting stats. The existing class suggestion and Undo remain available. Review the allocation, class and equipment, then **Queue build**. Declining the reset or canceling the queued build preserves the grant. A valid retry returns its original result. The grant is spent when the new build takes effect at the boundary, then the offer disappears and the form shows its existing used state.
4. At 20 with points still to earn, the Level and stamina card points to Training. At 100 earned, Schedule’s Training choice explains that it yields zero points and still costs stamina. Its other choices and daily warning remain available.
5. Open the class guidance in the note. Publish the companion video with Avi’s approval and place its link after the short written guide. Show the text in full even before the video is ready, and show the video action once a public URL exists. The mockup renders an offline guide preview.

### Exact proposed player text

| Surface | New text |
| --- | --- |
| Messages subject | `Level and attribute caps` |
| Messages note | `The maximum is level 20 and 100 base attribute points. Class and gear bonuses are added separately.` |
| Messages, affected level | `Your level changed from {oldLevel} to 20.` |
| Messages, affected budget | `Your base point budget changed from {oldEarned} to 100.` |
| Messages, affected allocation | `We adjusted your build to fit the new cap.` |
| Messages, released pending build | `Your queued build was canceled. You can plan it again.` |
| Messages, if a worn item was above level 20 | `Gear above level 20 was moved to your inventory.` |
| Messages, eligible unused grant | `You have one free attribute reset. Use it when you’re ready.` |
| Messages, guide | `Class and attribute guide` · `Berserker: start with Strength for damage.` · `Guardian: try Vitality for health and Endurance for stamina.` · `Duelist: try Agility for speed and Precision to land more hits.` · `Watch the guide` |
| Attributes and stats and Plan a build | `Base points: {spent} / 100` · `Class and gear bonuses are added separately.` |
| Plan a build, eligible reset help | `One free reset: points can go down. Your class stays.` |
| Level 20 with budget still to earn | `Training still earns points, up to 100.` |
| Full budget in Level and stamina / Schedule | `Training gives no more attribute points.` |

**Level 20**, **Max level**, **Plan a build**, **Use free reset (once)**, **Cancel free reset**, **Queue build**, **Cancel pending build** and the queued/used status use existing vocabulary and controls. The release uses normal Messages and Build error and retry copy. The mockup’s device and scenario controls are review labels.

## Who is affected today

The actual count is pending. Claude should run **Progression cap impact**, below, against the intended **local** Cloudiator dataset before selecting rollout. This is a single read-only aggregate statement. It returns no player IDs, names or private build details. Record the dataset and observation time in the release notes for Avi. The four “above” columns can overlap. `progression_change` is their union plus residual XP at level 20. `queued_on_changed_row` indicates queues that the recommended cutover clears, including a legal queue on a changed profile. `eligible_reset` includes every human gladiator at cutover. Independently audit any catalog or queued gear above 20, including items marked in the message conditional.

```sql
with existing as (
  select g.level, g.xp, g.earned_points,
         b.pending_build is not null as queued,
         coalesce((
           select sum(a.value::bigint)
           from jsonb_each_text(b.current_build->'allocations') as a
         ), 0) as current_spent,
         coalesce((
           select sum(a.value::bigint)
           from jsonb_each_text(b.pending_build->'build'->'allocations') as a
         ), 0) as queued_spent,
         r.granted_at_ms, r.used_at_ms
  from public.gladiators as g
  left join public.builds as b on b.gladiator_id = g.id
  left join public.attribute_resets as r on r.gladiator_id = g.id
  where not exists (
    select 1 from private.bots as bot where bot.gladiator_id = g.id
  )
), flagged as (
  select *,
         (level > 20 or (level = 20 and xp > 0) or earned_points > 100
          or current_spent > 100 or queued_spent > 100) as changed
  from existing
)
select count(*) as eligible_reset,
       count(*) filter (where level = 20) as at_level_cap,
       count(*) filter (where earned_points = 100) as at_earned_cap,
       count(*) filter (where level > 20) as above_level,
       count(*) filter (where earned_points > 100) as above_earned,
       count(*) filter (where current_spent > 100) as above_current_allocation,
       count(*) filter (where queued_spent > 100) as above_queued_allocation,
       count(*) filter (where level = 20 and xp > 0) as residual_xp_at_cap,
       count(*) filter (where changed) as progression_change,
       count(*) filter (where changed and queued) as queued_on_changed_row,
       count(*) filter (where granted_at_ms is not null and used_at_ms is null)
         as unused_v3_reset,
       count(*) filter (where used_at_ms is not null) as used_v3_reset
from flagged;
```

Players under both caps keep their level and build, and see the new rules and the one-time offer. Players at either limit see the corresponding completed state. Players over a limit are the direct migration cohort. Bot and hired-fighter configurations need a separate implementation inventory and cap validation, with no reset offer for bots. [Gladiator data](../../../supabase/sql/01-identity.sql) · [Reset grant and bot exclusion](../../../supabase/sql/35-balance.sql)

## Server, data and cutover

**Recommended · Version the progression policy alongside retained v3 combat.** Store a single activation record with policy version and cutoff boundary. Carry the policy in the new boundary's preparation and settlement inputs, and publish it through the existing owner/world read paths so the UI can use one source of truth. Centralize cap and accounting helpers on both server paths and verify SQL/TypeScript parity. Retain v1/v2/v3 combat recipes, snapshots, result payloads and replay validators. Keep input safety bounds such as `attributes.maximumPoints` where they also bound item stats and attack intervals. Put the 100 budget check on actual point fields. Award XP on the authoritative settlement path with the applicable policy. The worker's expedition proposal and its SQL verifier, dungeon settlement, Training preparation and settlement, new-character and bot creation, build queue and apply, Practice fight dummy, owner projections and XP/Training hints all need direct checks. Recompute active derived stats when an allocation changes. Keep existing operation receipts replayable, including a receipt for a queue later canceled by cutover.

**Recommended · Normalize before the first capped boundary.** Do the switch after old progression-mutating activities settle and before a new boundary snapshots players. Fence coordinator, creation and owner writes under their existing lock order. Recheck open boundaries, unfinished progression writers, configuration, equipment and invariants under the fence. Read back a dry-run summary before activation. For large cohorts size the cutover from the local audit before choosing batch/lock logistics. The authoritative policy activation, versioned grant creation and changed state must publish atomically. Completed and already frozen fights keep their historical inputs and results.

- For a level above 20, keep the old level and XP in a private cutover record and set active level 20 and XP 0. For level 20 with residual XP, keep that residual in the same record and set active XP 0. For earned points above 100, keep up to 100, using up unspent overflow first. If current allocation exceeds 100, scale each old attribute's allocation to its share of 100 and floor. Assign leftover integer points to the largest remainders, breaking ties in the order Strength, Agility, Vitality, Endurance, Precision. The class stays. The free reset lets the player pick a different spread later. Create one cutover record per changed gladiator and policy version with before/after values and message flags. Keep it out of public reads. Expose only owner-visible deltas and surfaced flags.
- Clear a queued build on any normalized row, including an oversize queued allocation, through normal cancellation semantics. Release item and fee reservations and remove prepared rows, increment the build version, and preserve receipts. Keep a legal unaffected queue with refreshed cap-aware validation at application. If an active equipment tier needs more than level 20, release its equipment reservation and keep the instance in inventory. Revalidate the remaining loadout and recalculate stamina maximum. Clamp current stamina to the new maximum without a refill. Reject activation if unknown or unexpected item cases fail the preflight.
- **One free reset, same flow.** Use SQL35’s `queue-build` and `cancel-build`, preparation, slot activation and owner status. If the cap and v3 switch ship together, grant once to their shared cohort. If the cap ships after v3, give a cap grant to every human existing at cutover. Carry an unused v3 offer into that same one available reset, and open one new offer to a player who used their v3 grant earlier. A policy-keyed grant or consumption record keeps past use immutable. Explicitly bind a queued free reset to the applicable grant under the account lock. An unchanged valid queued reset carries forward with its reservation of the one available offer. Canceling a queue leaves the grant intact. Spending, activation and receipt handling stay transactional. Later characters receive no release grant.
- Move the shared title counter for completed Trainings off any live `earned_points − 10` fallback affected by the clamp. Preserve its pre-cutover floor for legacy human history and verify awarded titles and historical records. Continue advancing it from actual Training completion. Check reports and title progress for altered counts and use an idempotent cutover marker. [Title history source](../../../supabase/sql/22-titles.sql)
- Reserve `supabase/sql/41-progression-cap.sql` provisionally and generate its own immutable migration **after M42** against the actual merged sequence. Seed the disabled policy and capture schema changes there. Generate and verify migration-only replay, parity, access audit and the capacity classification for any new durable table. Validate source lint before generation and after replay. Roll forward authoritative rules with a new version if necessary. An early deployment can leave the policy disabled. A change after activation needs a new approval and data repair plan, since new plays may depend on the capped build. [Migration guide](../../operations/migrations.md)

## Arena, leagues and dungeons

- v3 health, aim, weapon and critical formulas still receive effective attributes. League promotion continues to use `2 × level + floor(earned / 5) + floor(peak gear score / 10)` with v3 thresholds 25 / 60 / 80 / 100 / 120. At level 20 and 100 earned the first two terms contribute 60. Platinum, Diamond and Champion then require peak gear scores of at least 200, 400 and 600 respectively. Measure reachable scores using actual tier-12 drop gear. Simulate the roster at season end and preflight people whose current league now exceeds their computed index. **Recommended:** keep their existing league and standing at cutover. Ordinary v3 demotion and repromotion apply afterwards. Freeze season awards, ratings, Earned titles and past brackets with their original data.
- Arena evening still uses the current strength pairing and maximum 2× ratio with three varied bouts. Sample matchmaking with normalized characters and real gear differences. Their effective strength can fall even if a pre-cap league remains. If eligible human pair rates or endgame league access suffer materially, report the mismatch to Avi before proposing any threshold change.
- Wolf Den, Raider Stronghold and Troll Hall currently unlock at 3 / 7 / 12. These levels retain the same Training allowances; use that as a regression control on minimum-level party balance. Simulate capped humans in each dungeon and verify that helper selection, overlevel handling, boss HP armor input, the original room/chest reward roll and the approved weak light/mixed Troll cases still work. Upcoming level-15 and level-20 content remains possible. Planned level-25 and level-30 content requires a later cap or an explicit progression redesign before launch. [2.0 balance proposal](../../balance/2026-11-16-2.0-proposal.md) · [Shipped v3 verification](../../balance/2026-11-17-v3-verification.md)

## Balance simulation and acceptance

Run this after design approval using the seeded harness in [scripts/balance](../../../scripts/balance) and its shipped v3 verification. Record source SHA, resolved rules/catalog, settings, sampler version and seed list before the first run. Save raw cell outcomes, Wilson intervals, paired differences and exclusions. Start by reproducing the existing verified v3 control, then change only the cap policy. Reuse seeds, alternate sides and keep separate rows for mirrored and diagnostic builds.

| Comparison | Run and review |
| --- | --- |
| Training and XP | Levels 1, 3, 7, 12, 15, 19 and 20; XP awards at one below, exactly at and above each crossing; repeat receipts and simultaneous final Training; count activities to reach 20 and to earn the final 14 points. Show full XP result awards beside unchanged gold, salvage and loot payouts. |
| Arena and tournament | Use 2,000 seeded fights per near-cap core cell as a starting budget. Use level 12 and 19 v3 controls, level 20 with 90 versus 100 points, partially trained level 20s and constructed above-cap builds before/after correction. Test the three classes, four weapons, sword or axe with shield, armor classes, rarity, tier-10 / tier-12 and renown gear, forge and potions in dedicated rows, suggested and extreme stat spreads, and the three stances. Track each side's win rate, mirrored asymmetry, weapon/stance win spread, fight lengths/timeouts and top-bout concentration. |
| League populations | Use the existing promotion/demotion helpers with seeded cohorts. Report gear score ceilings, distribution, accessible tiers, human match/fill-in rates, rating movement, promotion and demotion, protected new promotions and mixed-strength matchups. Separate current catalog from hypothetical future gear. |
| PvE | Reuse the prior solo/pair/full-party matrix at entrance levels and add capped builds, helpers, mixed gear and high-damage/low-health outliers. Compare win rates, duration, prearmor damage, timeout rate and average rewards per human, including unsuccessful runs. Sample expedition XP projections and level crossing at settlement. |

**Recommended review thresholds:** exact parity with unchanged entry-level v3 cells on matched seeds, zero unexpected timeouts, and mirrored evenly matched Arena cells consistent with 50% within the reported interval. Retain v3's approved dungeon controls and intended weapon ordering. For the level-20 candidate, flag an equal-tier class or kit with over a 10 percentage point median change in matched win rate from the 90-point control, or a weapon/stance break that crosses the v3 guardrails. Report cells with high uncertainty and rerun them with more seeds. An endgame boss may be intentionally easier for a stronger character. Report that as a capped-vs-entry comparison without applying the entry-level 20–30% target to it. Do not ship a flagged change without Avi approving the audited tradeoff or a retuned candidate.

## Desktop and 360 px phone

- Use the existing **My gladiator** section widths and navigation. Desktop keeps the side-by-side attributes and stats, with the cap line above the points and the original controls below. The message opens from the upper-right Messages control.
- At 360 px retain a single-column sheet with a scrolling body, a reachable queue/cancel action and the existing section footer. Stack the text and value when necessary. Reset steppers remain touch-sized and editable by keyboard. A disabled control has a nearby text status, and cap or reset readback uses the existing status announcement. Focus follows the existing link-to-build and queue/cancel return patterns.
- No new art is needed. The mockup uses existing real capture PNGs, embedded in the HTML. [Original art pipeline](../../../assets/source/README.md)

## Open questions for Avi

1. **Recommended:** count 100 player-assigned points, including creation and unspent in the earned budget. Keep the fixed +5 per stat outside the budget. Is that the intended meaning of “100 total base points”?
2. **Recommended:** make the extra Training room available at level 20. Would you prefer spreading the room through levels 11–20, with an extra balance pass at level 12?
3. **Recommended:** normalize above-cap profiles at launch, preserve past results and existing leagues, clear queues on changed rows, and show each affected player the changes. Review the local aggregate with the balance report before choosing the rollout. Approve that policy over keeping above-cap builds?
4. **Recommended:** use one combined grant if both updates ship together. If the cap ships later, carry one unused offer forward and give a fresh cap offer to those who already used the v3 one. Is that right for your rollout?
5. **Recommended:** publish the class guide with the patch clip and link it from Messages once ready. Confirm the video placement and whether the class tips need different emphasis.
