# Lantern Vigil and Maximus balance · Cloudiator 2.0

The offline gate uses the retained v4 game at `271661b6`. It measures whether the three-day Lantern Vigil rule fits ordinary expedition schedules and whether one full clear of depth 30 is a workable permanent milestone for Maximus. All dates are simulation inputs. [Approved design](../superpowers/specs/2026-11-26-crossovers-design.md) · [Simulation](../../scripts/balance/crossovers.ts)

**Guided-route gate passed on 2026-11-27.** The approved event rule stays at one full expedition win on each of three different game days. Any expedition qualifies. The decision to measure accessibility through a guided route available at level 1 replaced the initial usual-route gate. All 96,000 fresh calendars qualified with Woodland Path guidance. Maximus and exact gameplay parity passed in the original run. [Structured results, including the original run](2026-11-26-crossovers-sim.json) · [Fresh registration](../../.superpowers/crossovers-guided-holdout-2/registration.json)

## Fresh guided-route gate

The run registered the original eight level-1, intermediate and capped cohorts, the original timing and stamina schedules, an immutable archive of v4 at `271661b6`, and fresh seeds from 56,000,000. It simulated 2,000 Woodland Path attempts per build and 4,000 calendars per build and cadence. All 16,000 trips cleared, with zero timeouts. Each of the 24 cohort and cadence combinations earned Vigil Keeper in 4,000 of 4,000 calendars. Each lower Wilson 95% bound was **99.90%**, above the original 60% light and 85% regular-starter floors. [Guided result](../../.superpowers/crossovers-guided-holdout-2/guided.json) · [Raw calendars](../../.superpowers/crossovers-guided-holdout-2/calendars.json) · [Raw Woodland trips](../../.superpowers/crossovers-guided-holdout-2/woodland-samples.json)

| Calendar | Planned trips across 14 days | Median time to title | Actual trips to title in each sampled calendar |
| --- | ---: | ---: | ---: |
| Light | 6 | 97 h 20 min | 3 |
| Regular | 14 | 49 h 20 min | 3 |
| Intensive | 168 | 9 h 20 min | 5 |

The intensive calendar can fit two wins on an early game day and still needs a win in the third game day. The guided simulation selects Woodland Path. Every expedition qualifies under the approved rule.

## Sunbreak Summit diagnostic

The PvE-30 target for the level-30 route is **65–85%** for the reference families. The reported Ranger is the same legal 130-point, Balanced, level-3 Longshot build from the original run, with the tier-30 Common Horizon Bow, matching head, body and feet, and no off-hand or potions. The exact reference recipes are 130-point Guardian Defensive and Berserker Offensive with prior-tier Common gear, a one-handed Chainward Blade, shield and full armor, and zero potions. The production planner compared both with and without the current No role profile. The rows using the original PvE-30 sampler replay its fixture and engine on fresh seeds. [PvE-30 reference band and rates](2026-11-26-pve30-sim.md#fresh-unchanged-profile-controls) · [Fresh raw Sunbreak samples](../../.superpowers/crossovers-guided-holdout-2/sunbreak-samples.json)

| Production or reference planner | Build | Wins / trips | Rate (95% Wilson CI) | Position in 65–85% band |
| --- | --- | ---: | ---: | --- |
| v4 with Ranger | Capped Duelist, tier-30 Common bow | 52 / 4,000 | 1.30% (0.99–1.70%) | Below |
| v4 both profiles, each | Prior-tier Guardian | 3,049 / 4,000 | 76.23% (74.88–77.52%) | Inside |
| v4 both profiles, each | Prior-tier Berserker | 3,010 / 4,000 | 75.25% (73.89–76.56%) | Inside |
| Original PvE-30 sampler | Prior-tier Guardian | 3,058 / 4,000 | 76.45% (75.11–77.74%) | Inside |
| Original PvE-30 sampler | Prior-tier Berserker | 2,984 / 4,000 | 74.60% (73.23–75.92%) | Inside |

The two original published reference rates were 75.95% and 74.40%. For each production reference, the unprofiled and No role rows matched all 4,000 same-seed successes, stage counts, rewards and loot. The Ranger differs in class, stance, weapon, off-hand and role, so this comparison measures the whole fitted build. This diagnostic is report-only and uses the existing PvE-30 numbers.

```powershell
node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/balance/crossovers-guided.ts fresh-label
```

## Original usual-route gate

The capped Duelist with Ranger, a tier-30 Common bow kit and zero potions earned Vigil Keeper in 0 of 4,000 light calendars on its usual Sunbreak Summit route. This cohort's 95% interval of 0.00–0.10% fell below the original 60% lower-bound floor. All other calendar, boss, pacing and parity checks passed. The original result and thresholds remain intact for review. [Original registration](../../.superpowers/crossovers-balance-holdout-3/registration.json)

## Protocol

- Register SHA-256 hashes for gameplay sources and fixtures, the candidate thresholds, and the seed interval before sampling. Compare the tracked source to `271661b6`, and rehash the registered bytes upon completion. The retained Node TypeScript engine runs the same production preparation and expedition planners used by the worker. Each fixture passes the real build validator. Deep cohorts reuse the legal Common, mixed and role builds from the v4 roles merge, with three prior-tier controls. [Roles holdout](2026-11-26-roles-sim.md)
- Sample 2,000 actual expedition plans per distinct build and route and 4,000 fourteen-day calendars for every build, schedule and route policy. Calibrate against the two starting pieces and exactly ten allocated points at level 1. Intermediate builds use levels 12 and 20 and the cap builds use level 30. The regular path uses a level-appropriate route. The Woodland policy uses Woodland Path until the third credited day. The extra-trip policy adds an available slot eight hours into each UTC day while the title is pending and follows the Woodland policy. The intensive calendar already uses that slot. Sample each pair from the same slot-index draws to compare route changes. Totals include ordinary gross XP and gold and dropped gear and Salvage, using the held build and entry level to expose route effects. Deliberate builds, roles and evolving gear outside these cohorts add uncertainty. The three level-1 Woodland wins pay 90 XP before the award, below the level-2 threshold.
- A light schedule has six trips. A regular schedule has one trip per UTC day. An intensive schedule puts two trips in each four-hour game day and reserves one Rest. Empty or exhausted slots restore the derived stamina cap. The day count uses the real slot clock, and three wins on fewer than three days are insufficient. A finish at event start qualifies and a finish at event end is excluded. The calendar starts at the opening with a full stamina bar. The comparison assumes a human who chooses these schedules and holds to them, with steady access to the stipulated gear.
- Run 2,000 actual planner draws for each of 18 Deep cohorts. Use the final boss, stage attrition, potion consumption, health carry, exact rewards and a boss-hit cap from the production planner. The two-potion strategy reserves two ordinary health potions at 40% HP, the depth-30 pattern in the previous calibration. Estimate repeats by treating each week as an independent attempt with an unchanged build. This is a pacing estimate for a fully eligible player, excluding time to reach level 30 or missed bookings. [PvE-30 holdout](2026-11-26-pve30-sim.md#the-deep-and-solo-pacing)
- The predeclared calendar gate requires the lower Wilson 95% bound of each light cohort to reach 60% and each regular starter cohort to reach 85%. The v4 Common and mixed Deep controls reuse the established 25–45% and 50–75% clear bands at two potions. The mixed anchor must offer at most an 80% chance on the first attempt and at least a 95% estimate by week eight. Check the 30% boss-hit cap and require zero engine timeouts in every sampled trip. These are simulation gates for the approved objective, with exact gameplay equality assessed independently.

## Lantern Vigil

Median elapsed time is for calendars that earned the title. Six light slots are distinct game days. Level 1 covers balanced allocations for all three classes and the agility-focused starter Duelist, each with its actual starter sword and light armor. The capped route comparison holds the same gear, role and seed draws when switching to Woodland Path.

| Cohort and usual route | Full clears per 2,000 usual trips | Light title awards per 4,000 | Light median | Regular title awards per 4,000 | Intensive title awards per 4,000 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Level 1 starters, Woodland Path, each kit | 2,000 | 4,000 | 97 h 20 min | 4,000 | 4,000 |
| Level 12 Guardian, Mountain Pass | 2,000 | 4,000 | 97 h 20 min | 4,000 | 4,000 |
| Level 20 Berserker with Summoner, Cinderstep Pass | 1,297 | 3,555 | 169 h 20 min | 4,000 | 4,000 |
| Level 30 Guardian, Sunbreak Summit | 1,512 | 3,865 | 169 h 20 min | 4,000 | 4,000 |
| Level 30 Duelist with Ranger, Sunbreak Summit | 32 | 0 | — | 4 | 2,036 |

The original route-switch diagnostic used Woodland Path up to the third win, then returned to the usual route. It took the capped Ranger from 0 of 4,000 to **4,000 of 4,000** light calendars, at **97 h 20 min median** and **six total trips**. Both intermediate and both capped builds also reached 4,000 of 4,000 under that policy. The two additional available trips moved the cohort's median to **33 h 20 min** on the light calendar. The follow-up guided gate at the top of this report confirms the result on fresh seeds.

The observed shifts come from different trips, with the ordinary reward table applied each time. In the light calendar, temporary Woodland routing added 10.60 gold and 2.76 Salvage per capped Ranger over the low-clear usual route. The capped Guardian gave up 67.77 gold and 10.68 Salvage. The level-20 build gave up 36.91 gold and 4.83 Salvage. Return to a preferred route after the third qualifying day limits that change. At cap, ordinary XP awards do not advance progression.

One usual expedition per UTC day produced 4 of 4,000 awards on this build, and 168 usual trips produced 2,036 of 4,000. With the measured 1.60% single-run rate and independent tries held fixed, a six-trip calendar has about a 0.37% chance at a two-win threshold and a 9.22% chance at a one-win threshold. Those modelled sensitivities use the empirical single-trip rate.

## Maximus

The two ordinary potion anchors landed within the existing bands. Common No role cleared **713 of 2,000** runs (35.65%, 95% CI 33.58–37.77%). Mixed No role cleared **1,263 of 2,000** (63.15%, 95% CI 61.01–65.24%). At those rates, Common reaches 50% by the second weekly attempt and 90% by the sixth. Mixed reaches 50% in one attempt and 90% by the third. The mixed estimate by week eight was 99.97%. The toughest measured boss hit was 13.06% of full health. All cohorts had zero timeouts.

| Selected depth-30 build | Clear rate, zero potions | Clear rate, two potions |
| --- | ---: | ---: |
| Common Duelist, No role | 0.00% | 35.65% |
| Mixed Duelist, No role | 0.10% | 63.15% |
| Tank, Guardian | 86.90% | 100.00% |
| Summoner, Berserker | 74.35% | 100.00% |
| Buffer, Guardian | 95.25% | 100.00% |
| Ranger, Duelist | 0.05% | 47.70% |
| Prior-tier Berserker, No role | 34.15% | 100.00% |
| Prior-tier Guardian, No role | 63.00% | 100.00% |
| Prior-tier Duelist, No role | 0.00% | 17.15% |

The milestone has a level-30 progression gate and one attempt per UTC week. Its fight difficulty varies sharply across fitted builds and potion choices. Three funded role rows and two funded prior-tier controls cleared every draw. The cohorts combine class, stance and gear, so their differences cannot be attributed to the role alone. This is a permanent completion title, with no requirement to make every build's fight equally rare.

## Exact gameplay comparison and evidence

All **1,584** exact JSON lane comparisons matched across 264 paired cases. The pairs cover the disabled, live, owned, equipped, and closed contexts and switch between omitted targeting and explicit default Battle Plan. Lanes are frozen preparation, Arena pairings, Arena outcomes, a staffed dungeon, expedition logs and reward, XP, stamina and bag results, and the depth-30 plan. At this stage the cosmetic context is a held outer fixture. The release gate additionally proves actual entitlement, role XP, ledger and projection behavior through the implemented SQL and Edge flows.

The run sampled 24,000 ordinary expedition plans, 288,000 calendars and 36,000 depth-30 plans. The expedition and Deep seeds start at 49,000,000 and end at 49,001,999 for each separate lane. Calendar lanes end at 49,003,999 and parity lanes end at 49,000,023. Each lane has a distinct stable prefix except deliberate paired comparisons. The earlier harness invocations ended before a complete result. The finished run preserved the registered gate values. [Raw expedition samples](../../.superpowers/crossovers-balance-holdout-3/expedition-samples.json) · [Raw Deep samples](../../.superpowers/crossovers-balance-holdout-3/deep-samples.json) · [Parity bytes and hashes](../../.superpowers/crossovers-balance-holdout-3/parity.json)

```powershell
node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/balance/crossovers.ts fresh-label
```

The runner registers a fresh evidence directory, hashes the inputs before sampling, writes the raw samples and summary, and exits 1 if a registered gate fails. The structured report preserves the exact completed summary.
