# Hard mode balance

The [round 3 confirmation](#round-3-fresh-reference-readback) passed all 27 prepared references and the calendar gate.

## Preregistration

Normal keeps its existing bands and 31 reference controls. Hard uses the prepared-player bands approved on 2026-11-27. Report per-cell 95% Wilson intervals, every failed gate, and Hard minus matched Normal clear rate. Challenge retains its separate party format.

| Run | Normal reference band | Prepared Hard target |
| --- | ---: | ---: |
| The Deep, Common | 25–45% | 50–95% |
| The Deep, mixed | 50–75% | 70–98% |
| Standard dungeon, 1 / 2 / 3 humans | 8–18% / 18–35% / 25–45% at the upper sites | 20–85% / 45–95% / 55–97% |
| Party challenge, 2 / 3 humans | 10–25% | 25–75% / 35–85% |

Use the class coverage fixtures for four Deep depths and the upper dungeons. For Wolf Den, Raider Stronghold and Troll Hall, use the same class splits, role presets, teammate conventions and Common shop gear at entry level 3, 7 and 12 respectively, with available tiers 1, 5 and 10. No new potions are added to dungeon fixtures. Hard changes the final boss only. Compare identical seeds with Normal and log boss arrival, cap, timeouts and upper boss medians. Use the Normal coverage and roles runners as independent controls.

The held screen uses 96 matched seeds per cell under `hard-mode:2026-11-27:held`. Candidate `cadence` implements the approved change with the Normal boss stats. Candidate `health` adds 6% Health, `heavier` adds 15%, `tempo` adds 6% Health and shortens the base interval by 5%, and `endurance` adds 28% Health. Select by site and Deep depth, minimizing counts outside the band, counts without lower clears than Normal, and total distance from the band, in that order. Use candidate order above to break a tie. At the upper sites, independently select by site, mode and number of humans. Check the selected recipe with 512 fresh matched seeds per cell under `hard-mode:2026-11-27:fresh:1`. Held and fresh stream seeds append the site, format and a zero-based trial index. All candidates in a cell share the seed.

Reward candidates shift 5 or 10 percentage points of conditional boss gear from Common to Rare using the same draw. Maximum exposure is one eligible Hard Deep clear and one eligible Hard dungeon boss clear per scheduled UTC week. The upper boss median gate is 25–65 seconds on wins. The maximum hit gate is 30% of defender Health, with zero timeout fights.

The first held screen left 246 clear-band misses and one timeout. Before opening the fresh stream, extend the same held screen to separate damage and action frequency. Add +10% damage, +20% damage, 12% faster with +12% damage, +10% Health with 12% faster actions, +40% Health, and +40% Health with 15% faster actions. Reuse the same 96 held seeds. Disqualify timeouts or hits above 30% before ranking by clear-band misses. On a tie, then rank by upper median misses, lower clears than Normal, total distance, and candidate registration order. No fresh sample informs these choices.

To reproduce the selected candidates with the combined held screen, run `node --experimental-transform-types scripts/balance/hard-mode.ts held <held.json>`, then `node --experimental-transform-types scripts/balance/hard-mode.ts fresh <fresh.json> <held.json>`. Three workers are used by default. The 22 installed boss-pressure entries match the fresh confirmation inputs.

## Fresh confirmation

**BALANCE GATE BLOCKED.** The extended held screen selected pressure with 214 clear-band misses out of 480, zero timeouts and a 27.24% largest boss hit. The selected recipe missed 244 clear bands on 512 fresh matched seeds per cell. In 47 cells Hard cleared at least as often as Normal on those seeds. Fifty-four winning upper-dungeon boss medians exceeded 65 seconds (range across winners 37.60–85.68 s). The Siltgate Challenge duo with a Duelist Tank recorded one duration-limit fight. The largest boss hit was 27.24% of target Health, within the 30% cap. Each cell keeps its matched Normal result, exact win counts, Wilson interval, gap and duration in the readback. [Held screen](../../.superpowers/hard-mode-evidence/held-extension.json) · [Fresh readback](../../.superpowers/hard-mode-evidence/fresh.json)

| Hard cohort | Fresh clear range | Below floor | Above ceiling |
| --- | ---: | ---: | ---: |
| Deep 15 Common / mixed | 52.34–100% / 76.76–100% | 0 / 0 | 7 / 7 |
| Deep 20 Common / mixed | 50.00–100% / 67.19–100% | 0 / 1 | 9 / 10 |
| Deep 25 Common / mixed | 48.24–100% / 74.80–100% | 1 / 0 | 11 / 11 |
| Deep 30 Common / mixed | 33.98–100% / 47.85–100% | 2 / 3 | 9 / 8 |
| Siltgate Standard 1 / 2 / 3 | 28.91–90.43% / 49.61–100% / 18.36–98.83% | 0 / 0 / 4 | 3 / 10 / 1 |
| Siltgate Challenge 2 / 3 | 0.39–74.80% / 8.20–98.83% | 7 / 3 | 0 / 7 |
| Ashvault Standard 1 / 2 / 3 | 20.31–67.38% / 25.98–96.09% / 34.38–98.83% | 0 / 3 / 4 | 0 / 1 / 2 |
| Ashvault Challenge 2 / 3 | 5.27–85.35% / 6.05–83.20% | 5 / 5 | 2 / 0 |
| Skychain Standard 1 / 2 / 3 | 5.08–85.55% / 36.13–99.61% / 49.02–99.41% | 7 / 2 / 2 | 1 / 2 / 2 |
| Skychain Challenge 2 / 3 | 1.56–76.95% / 28.71–95.90% | 9 / 3 | 1 / 2 |
| Wolf Den Standard | 1.37–100% | 10 | 12 |
| Raider Stronghold Standard | 0.00–100% | 13 | 12 |
| Troll Hall Standard | 0.00–98.44% | 26 | 4 |

Final-boss arrival alone did not rule out any target floor. Clear rates still varied widely within the same encounter and roster size. The Siltgate Challenge trio spans 8.20–98.83% and Deep 30 Common spans 33.98–100% with the same enemy tuning. Raising Health to lower the easy end also lengthens the winning fights and can lower clears below the floor on weaker kits. The table keeps the closest held-selected candidate for investigation. Its fresh results do not support release.

The unchanged Normal lanes retain 31/31 reference bands, all 60 two-potion expedition entries and exact Arena and default Battle Plan parity (2,816 comparisons). The paired solo and historical upper dungeon roles checks passed. The new Troll Hall duo Salvage sample was 0.41 percentage points below its payout tolerance and reproduced exactly on `a44aa9f`. [Slatewater and Normal gates](2026-11-27-slatewater-starter.md)

## Weekly reward projection

The matched model covered 1,005 schedules, with 8,040 comparisons across 7- and 28-day horizons, alternating and intensive Hard, and 5- and 10-point Common-to-Rare lifts. It used fresh combat samples, potion spend, full-bag liquidation and shared Normal/Hard slot and stamina budgets. The maximum cash and cash-per-stamina increase was **0.10% at 5 points** and **0.20% at 10 points**, within +10%. At 10 points, the maximum expected rarity premium was 2.23 Gold-equivalent and 0.213 Rare drops per week, or 8.91 Gold-equivalent and 0.850 Rare drops per 28 days. The model applied at most one eligible dungeon claim per scheduled week and one Deep attempt per week. The 5-point projection scales the measured 10-point marginal in expectation.

Hard XP per slot stayed at or below matched Normal in this model, with an intensive change from −67.82% to 0%. The ordinary XP-per-slot and weekly rules are unchanged. The model holds other-afternoon payouts constant. Above-level behavior is covered by eligibility logic and DB fixtures. Live raid displacement, above-level calendars, usable gear, duplicates and annual throughput need the merged economy run. [Calendar model](../../scripts/balance/hard-mode-economy.mjs) · [Calendar readback](../../.superpowers/hard-mode-evidence/economy.json)

## Options for Avi

1. Gate Hard on agreed prepared reference kits and party compositions, while retaining the full class-and-role spread and duration checks as diagnostics. This changes the balance promise players can infer from the Hard targets.
2. Keep every class and role in band and revise Hard boss mechanics to give weaker kits counterplay against the added pressure. This gives players more agency in Hard and needs a new calibration before release.

## Prepared reference kits

Preregistered on 2026-11-28 at `7c2401f4`, before sampling. Avi approved prepared reference kits as the Hard release gate in decision 4 and accepted the Troll Hall duo Salvage result as sample variation. This calibration covers the four Deep depths and the three upper dungeons. The existing Hard recipes at the three legacy sites remain the diagnostic comparator, including Troll Hall. [Decision 4](../superpowers/specs/2026-11-27-hard-mode-design.md#avis-decisions)

Give each class `10 + 4 × entry level` allocated points, as in the existing coverage runner. These shares implement the approved qualitative tips. Put leftover points where the existing coverage allocator assigns them. Give the player the highest Common Gold-shop tier they can equip at the entrance level. This is tier 10 at all four depths and all three upper sites. The shop also sells tiers 1 and 5. Tier 15 and up come from drops. Use the existing weapon preferences and compare attack damage per interval within them. At the selected tier, choose the most protective armor and shield combination that fits the load limit, capped at the normal armor mitigation limit, with lower load as the tie-break. Keep gear unupgraded. Freeze two shop Health potions at the default 40% threshold for each human in these activities, where the retained rules already allow their use. Hires receive no potions.

| Class | Shares per ten points in Strength / Agility / Vitality / Endurance / Precision order | Worn weapon and stance | Prepared party preset |
| --- | --- | --- | --- |
| Guardian | 2 / 0 / 5 / 2 / 1 | Sword or Axe and Round shield, Defensive | Tank, Sword and Round shield, Defensive, Stand Firm |
| Berserker | 5 / 1 / 2 / 1 / 1 | Sword or Axe and Round shield, Offensive | Buffer, Sword and Round shield, Balanced, Ward |
| Duelist | 2 / 3 / 2 / 1 / 2 | Spear or Bow, Balanced | Ranger, Bow, Balanced, Split Shot |

Use No role for each of the three solo references at each Deep depth. In each upper dungeon, use the same short list at entry level 17 (Siltgate), 22 (Ashvault), and 27 (Skychain). Order party seats as listed and fill vacancies with the existing hired roles based on worn stances. Freeze the level-3 presets and default Battle Plan targeting. The duo follows the tip to bring protection and damage using the Guardian and Berserker. The trio adds the Duelist Ranger.

| Format | One human | Two humans | Three humans |
| --- | --- | --- | --- |
| Standard | Guardian Tank | Guardian Tank, Berserker Buffer | Guardian Tank, Berserker Buffer, Duelist Ranger |
| Party challenge | Existing fallback to Standard | Guardian Tank, Berserker Buffer | Guardian Tank, Berserker Buffer, Duelist Ranger |

Gate the 27 references at the approved rates. Deep Common is **50–95%**. Standard at 1, 2 and 3 humans is **20–85%, 45–95%, and 55–97%**. Challenge at 2 and 3 humans is **25–75% and 35–85%**. The approved Deep mixed band of **70–98%** stays in the readback for the mixed-drop diagnostics. A mixed-rarity kit cannot be made from Common Gold-shop items, so it has no release reference under this gear rule. Hard must clear at most as often as its matched Normal cell, keep upper winning boss medians at **25–65 s**, keep the largest boss hit at **30% of defender Health** or below, and have zero duration-limit fights. Apply these checks to the references. Report the same statistics for the original 480-cell class-and-role diagnostic matrix, including the original mixed gear and potion rules, without gating that matrix.

Use the existing eleven pressure candidates and unchanged scripted boss actions. Use three workers. The held seed stream is `hard-mode:2026-11-27:held`, with offsets 0–255 per reference cell. As before, seeds append depth key or dungeon site and format, then the offset. Try every existing candidate in each lane. A depth shares its boss settings across the three classes. An upper site, format and human count share one setting. Rank by unsafe reference cells, total failed reference checks, then band distance. Among passing candidates maximize the smallest proportional margin to a clear-rate or duration boundary, then use held candidate order for ties. A reference whose matched Normal rate is already below its Hard minimum is infeasible on that held sample under the at-most-Normal gate. Additional pressure candidates, if needed for feasible lanes only, require a preregistered held extension. Select using held outcomes only.

Open exactly one new independent stream, `hard-mode:2026-11-28:fresh:2`, with offsets 0–511 per cell for the selected candidate and matched Normal. Measure the 27 references and 480 diagnostics. If any reference fails or the 7- and 28-day reward model exceeds **+10%** net cash or cash per stamina, keep the current candidate in game data. The economy gate uses the reference cells, the existing first eligible claim model, alternating and intensive calendars and 5- and 10-point rarity lifts. Project each Deep reference alone, each dungeon reference in three weekly slots at its site, and each mode and size across all three upper sites with a Guardian Deep 25 reference. Hold other slots constant. Use full-bag liquidation and count actual potion spend. Decide no tuning from these fresh results.

### Held extension registration

The initial 256-seed held run found six Deep references under the Normal ceiling required to reach the Hard floor. That includes all three Depth 30 shop kits and the Duelist at depths 15, 20 and 25. Do not extend those lanes. Twelve upper lanes had viable Normal clear rates and zero original Hard candidates satisfying all their gates. Before fresh confirmation, screen the following candidates in those lanes only on the same held seeds. Siltgate needs more pressure without the duration cost of added Health. Ashvault Challenge needs a similar shift. Skychain already applies meaningful pressure, but its winning fights run long. Test trading Health for harder hits as well as testing faster actions at the same Health. The scripted boss actions, rooms, cap and rewards stay fixed. Use the same ranking and one fresh confirmation.

| Candidate | Health multiplier | Interval multiplier | Damage multiplier |
| --- | ---: | ---: | ---: |
| Swift | 1.00 | 0.75 | 1.00 |
| Swift Strike | 1.00 | 0.75 | 1.20 |
| Swift Heavy Strike | 1.00 | 0.75 | 1.50 |
| Wound | 1.00 | 1.00 | 1.50 |
| Severe | 1.00 | 0.80 | 1.85 |
| Severe Tempo | 1.00 | 0.70 | 2.10 |
| Short Strike | 0.90 | 1.00 | 1.22 |
| Short Tempo | 0.87 | 0.95 | 1.30 |
| Short Wound | 0.85 | 1.00 | 1.45 |
| Short Severe | 0.80 | 0.92 | 1.65 |

### Held selection

The original screen cleared 8 of 27 references. The extension raised that to 15 of 27 with no timeout and a 30.00% maximum hit. Seven Deep references missed the clear band. Siltgate Challenge trio was above its clear ceiling. Four Skychain lanes cleared within their bands but took too long. The selected settings went forward as a single bundle. [Original held readback](../../.superpowers/hard-mode-evidence/2026-11-28-held.json) · [Extended held readback](../../.superpowers/hard-mode-evidence/2026-11-28-held-extended.json)

Run the existing `hard-mode.ts` with `prepared-held HELD_JSON`, `prepared-extend EXTENDED_JSON HELD_JSON` and `prepared-fresh FRESH_JSON EXTENDED_JSON` using `node --experimental-transform-types`. The default is three workers. The prepared commands require new output paths. The fresh file contains per-cell Normal and Hard counts, Wilson intervals, medians, boss-hit maxima and payout sums. Its legacy diagnostic lanes use their existing settings.

### Fresh reference readback

**BALANCE GATE BLOCKED.** The single fresh stream confirmed **14 of 27** references. Nine missed their clear bands and four Skychain cohorts exceeded the 65 s upper boss median. The Depth 30 Berserker missed the floor and cleared one more run on Hard than on matched Normal (129 vs 128). The largest reference boss hit was **30.00%** and there were **zero** timeouts. No boss-pressure changes were installed. [Fresh paired sample and per-cell evidence](../../.superpowers/hard-mode-evidence/2026-11-28-fresh-2.json)

All Deep references below use the 50–95% Common band. Each Normal and Hard cell used 512 attempts. The Hard intervals are Wilson 95%.

| Depth | Class | Selected pressure | Normal | Hard | Hard interval | Gate |
| --- | --- | --- | ---: | ---: | ---: | --- |
| 15 | Guardian | Quicker Longer | 100.00% | 100.00% | 99.26–100.00% | Above ceiling |
| 15 | Berserker | Quicker Longer | 99.80% | 92.19% | 89.54–94.21% | Pass |
| 15 | Duelist | Quicker Longer | 37.70% | 1.17% | 0.54–2.53% | Below floor |
| 20 | Guardian | Quicker Longer | 100.00% | 87.30% | 84.14–89.91% | Pass |
| 20 | Berserker | Quicker Longer | 99.22% | 73.63% | 69.65–77.26% | Pass |
| 20 | Duelist | Quicker Longer | 4.10% | 0.00% | 0.00–0.74% | Below floor |
| 25 | Guardian | Endurance | 99.22% | 89.84% | 86.92–92.17% | Pass |
| 25 | Berserker | Endurance | 91.60% | 67.58% | 63.41–71.49% | Pass |
| 25 | Duelist | Endurance | 0.00% | 0.00% | 0.00–0.74% | Below floor |
| 30 | Guardian | Cadence | 27.15% | 25.20% | 21.63–29.13% | Below floor |
| 30 | Berserker | Cadence | 25.00% | 25.20% | 21.63–29.13% | Below floor and above Normal |
| 30 | Duelist | Cadence | 0.00% | 0.00% | 0.00–0.74% | Below floor |

| Upper site | Format and humans | Selected pressure | Normal | Hard | Hard interval | Winning boss median | Gate |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Siltgate | Standard 1 | Short Severe | 100.00% | 50.00% | 45.69–54.31% | 59.02 s | Pass |
| Siltgate | Standard 2 | Swift Heavy Strike | 100.00% | 81.25% | 77.64–84.39% | 59.02 s | Pass |
| Siltgate | Standard 3 | Severe | 100.00% | 92.58% | 89.98–94.55% | 51.00 s | Pass |
| Siltgate | Challenge 2 | Severe | 100.00% | 29.30% | 25.52–33.38% | 59.30 s | Pass |
| Siltgate | Challenge 3 | Severe | 100.00% | 89.26% | 86.28–91.65% | 52.22 s | 4.26 pp above ceiling |
| Ashvault | Standard 1 | Quicker Strike | 98.05% | 45.12% | 40.86–49.45% | 55.46 s | Pass |
| Ashvault | Standard 2 | Quicker Health | 100.00% | 94.34% | 91.98–96.03% | 57.12 s | Pass |
| Ashvault | Standard 3 | Quicker Health | 100.00% | 97.85% | 96.19–98.80% | 62.45 s | 0.85 pp above ceiling |
| Ashvault | Challenge 2 | Short Severe | 99.80% | 48.63% | 44.33–52.96% | 42.84 s | Pass |
| Ashvault | Challenge 3 | Short Severe | 100.00% | 51.17% | 46.85–55.48% | 46.11 s | Pass |
| Skychain | Standard 1 | Cadence | 69.92% | 34.77% | 30.77–38.99% | 71.88 s | 6.88 s above ceiling |
| Skychain | Standard 2 | Cadence | 89.84% | 66.02% | 61.81–69.99% | 69.50 s | 4.50 s above ceiling |
| Skychain | Standard 3 | Cadence | 89.06% | 69.14% | 65.01–72.99% | 72.35 s | 7.35 s above ceiling |
| Skychain | Challenge 2 | Short Strike | 81.25% | 32.42% | 28.51–36.59% | 59.85 s | Pass |
| Skychain | Challenge 3 | Cadence | 80.27% | 53.32% | 48.99–57.60% | 70.97 s | 5.97 s above ceiling |

### Fresh diagnostics and calendar

The full class-and-role spread had **303 of 480** clear-band misses and **13** upper median misses. Hard cleared at least as often as Normal in 58 cells, with 57 ties and one cell strictly above Normal. There were no timeouts. The maximum boss hit was 30.00%.

| Diagnostic cohort | Cells | Hard clear range | Clear-band misses | Winning boss median range | Upper median misses |
| --- | ---: | ---: | ---: | ---: | ---: |
| Deep Common drops | 60 | 24.02–100.00% | 43 | 13.98–40.94 s | — |
| Deep mixed drops | 60 | 46.29–100.00% | 46 | 13.98–39.98 s | — |
| Upper Standard | 135 | 0.00–100.00% | 82 | 30.08–76.16 s | 10 |
| Upper Challenge | 90 | 0.00–99.41% | 59 | 31.07–66.64 s | 3 |
| Legacy Standard | 135 | 0.00–100.00% | 73 | 36.77–75.68 s | — |

The weekly model passed **256 of 256** comparisons across 32 schedules. The largest net cash and cash-per-stamina increases were **+1.78%** with a 5-point rarity lift and **+2.41%** with a 10-point lift, below +10%. The largest projected weekly rarity premium at the 10-point lift was 1.50 Gold-equivalent and 0.188 Rare drops. This model keeps other activity slots constant. It does not exercise the merged raid scheduler or live claim settlement. [Reference calendar evidence](../../.superpowers/hard-mode-evidence/2026-11-28-economy.json)

### Closest candidate and what would resolve the block

The held-selected bundle in the tables is the closest tested option. Six fresh Deep references have a Normal clear rate below 50% with the required shop kit. No Hard-only pressure change can meet both the Hard floor and the at-most-Normal gate for those cells. Approving existing level-appropriate Common drops for the Deep references would address the gear restriction and allow a new calibration. On these seeds, the Depth 30 Common-drop Duelist diagnostic cleared **96.88% Normal and 96.29% Hard** on Cadence, compared with **0.00% on both** in the shop reference. The drop kit would still need tuning to meet the 95% ceiling. The shared Depth 15 pressure also needs to lower Guardian clears without undoing the Duelist's improvements.

For upper parties, the closest direction is to add a little more pressure to the **Siltgate Challenge** and **Ashvault Standard** trios, which missed their clear ceilings. For the four slow Skychain lanes, test shorter boss fights with a smaller damage increase than Short Strike. On held seeds, Short Strike put those durations at **59.98–63.78 s**, with clear rates **0.47–14.77 pp below** their floors. Relaxing its damage modifier would need fresh validation after the reference-kit decision.

Player-facing Hard text describes eligibility, preparation, and possible rewards. It makes no promise that every build can clear, so it needed no replacement. TypeScript, 18 focused Hard, build-tip and SQL-source tests, and two economy tests passed. The fresh result stopped the calibration before any game-data installation or browser rerun. Claude's local SQL51/52, DB, and merged integration checks remain in the [Hard handoff](../superpowers/specs/2026-11-27-hard-mode-design.md#sql-handoff).

## Prepared reference kits, round 2

Preregistered on 2026-11-29 from `1c59e9e`, before any combat sample for this round. Deep uses existing, unupgraded Common drops at or below its entry level. Keep the round-1 allocations, stances, No role, shield use, and two Health potions at the default 40% threshold. Keep the registered weapon preferences: Sword or Axe for Guardian and Berserker and Spear or Bow for Duelist. This round carries the Sword family through every depth and uses the Bow family for Duelist. At depth 15, Reedstring Bow is the allowed alternate to the old Spear. The strongest eligible Common Spear is still tier 10, the same one used in round 1. Every kit below fits its load limit.

| Depth | Classes | Weapon | Shield | Head / body / feet |
| --- | --- | --- | --- | --- |
| 15 | Guardian and Berserker | Sword (10) | Ford Buckler (15) | Iron helmet (10), Heavy armor (10), Heavy boots (10) |
| 15 | Duelist | Reedstring Bow (15) | — | Iron helmet (10), Heavy armor (10), Heavy boots (10) |
| 20 | Guardian and Berserker | Siltgate Blade (17) | Ashwood Shield (20) | Cistern Helm (17), Cinderweave Coat (20), Cinderstep Boots (20) |
| 20 | Duelist | Embercord Bow (20) | — | Cistern Helm (17), Cinderweave Coat (20), Cinderstep Boots (20) |
| 25 | Guardian and Berserker | Bellows Blade (22) | Stormglass Shield (25) | Ridge Hood (25), Ashvault Plate (22), Ridgewalk Boots (25) |
| 25 | Duelist | Ridgewire Bow (25) | — | Ridge Hood (25), Ashvault Plate (22), Ridgewalk Boots (25) |
| 30 | Guardian and Berserker | Sunbreak Blade (30) | Summit Shield (30) | Ridge Hood (25), Summit Plate (30), Crest Boots (30) |
| 30 | Duelist | Horizon Bow (30) | — | Sunbreak Helm (30), Summit Plate (30), Crest Boots (30) |

Troll Hall drops the tier-10 pieces. Siltgate and Ashvault drop tiers 17 and 22. Normal clears of The Deep at 15, 20, 25 and 30 can drop the pieces at those depths before the player chooses Hard. All upper references keep the round-1 shop gear, levels, line-ups, roles, hires and two potions per human.

Apply the round-1 gates to the same 27 reference cells. Deep Common must clear **50–95%**, upper Standard at 1 / 2 / 3 humans **20–85% / 45–95% / 55–97%**, and Challenge at 2 / 3 humans **25–75% / 35–85%**. Compare Hard to the same seeds in Normal and require Hard at or below Normal, a **25–65 s** upper winning boss median, a **30%** maximum boss hit, zero timeouts, and at most **+10%** net cash and cash per stamina in the existing reference calendar model. The full 480-cell class-and-role spread, its median checks, and the **70–98%** Deep mixed-drop band remain diagnostics.

Use three workers. Use offsets 0–255 under the existing `hard-mode:2026-11-27:held` namespace for selection. Reuse identical round-1 upper held rows. Carry forward the held selections for the nine upper lanes outside the requested adjustments. Screen prior held options plus the following registered grids in the six named lanes. Deep screens the 21 existing candidates plus its registered grid, using the same setting for all three classes at a depth. Pressure multipliers apply to the final boss only. Fixed action scripts, hit cap, rooms and rewards remain in the simulation. Use the round-1 ranking and margins on held outcomes only.

| Lane | Health multipliers | Action interval multipliers | Damage multipliers |
| --- | --- | --- | --- |
| Deep at all four depths | 0.50, 0.65, 0.80, 0.95, 1.10 | 0.80, 1.00 | 1.50, 2.00, 2.50, 3.00 |
| Siltgate Challenge trio | 1.00 | 0.76, 0.78, 0.80 | 1.90, 1.96, 2.02 |
| Ashvault Standard trio | 1.10 | 0.86, 0.88 | 1.06, 1.10, 1.14 |
| Skychain Standard 1 / 2 / 3 and Challenge 3 | 0.86, 0.88, 0.90 | 1.00 | 1.08, 1.12, 1.16, 1.19 |

Each grid is the full product of the listed values. Deep's short-Health, stronger-hit candidates test pressure against high-mitigation kits while retaining the per-hit cap. Skychain's new damage multipliers all fall below Short Strike's 1.22. Preserve the current legacy recipes in the diagnostic matrix. Confirm only the held-selected bundle on offsets 0–511 in `hard-mode:2026-11-29:fresh:3` for all references and diagnostics. Use the existing 32 reference schedules, both 7- and 28-day horizons, and 5- and 10-point rarity lifts. Install the selected pressure only if every reference and the economy gate pass. Open one fresh stream.

### Round 2 held selection

The registered screen passed **23 of 27** references. All 15 upper cells passed, and the Common drops brought all eight Deep Berserker and Duelist references into band. The four Deep Guardians were still at 99.61%, 95.70%, 100.00% and 100.00% (depths 15 / 20 / 25 / 30). The selected bundle had zero timeouts and a 30.00% maximum boss hit. [Held selection and per-candidate readback](../../.superpowers/hard-mode-evidence/2026-11-29-held.json)

The commands are `hard-mode.ts prepared-round2-held HELD_JSON ROUND1_EXTENDED_HELD_JSON 3` and `hard-mode.ts prepared-round2-fresh FRESH_JSON HELD_JSON 3` with `node --experimental-transform-types`. The round-1 input is the 256-seed extended held readback, and the fresh command accepts the round-2 held screen.

### Round 2 fresh reference readback

**BALANCE GATE BLOCKED.** The single fresh stream passed **23 of 27** references, including all 15 upper-dungeon cohorts. Four Deep references exceeded the 95% ceiling. Depth 15 Guardian was 4.41 pp over, Depth 25 Guardian 4.61 pp, Depth 30 Guardian 5.00 pp, and Depth 30 Berserker 1.29 pp. Every reference cleared at or below matched Normal. The largest hit was 30.00% of defender Health and there were zero timeouts. The held-selected values stay in the readback. No game-data installation or second fresh stream followed this result. [Fresh paired results, exact win counts and Wilson intervals](../../.superpowers/hard-mode-evidence/2026-11-29-fresh-3.json)

The Deep table shows **Normal → Hard** with 512 attempts each. The boss Health / interval / damage multiplier tuple applies to all three classes at its depth.

| Depth | Selected tuple | Guardian | Berserker | Duelist |
| --- | --- | ---: | ---: | ---: |
| 15 | 0.50 / 1.00 / 3.00 | 100.00% → **99.41%** | 100.00% → 92.58% | 97.85% → 68.55% |
| 20 | 0.65 / 0.80 / 2.50 | 100.00% → 93.55% | 100.00% → 61.72% | 100.00% → 51.76% |
| 25 | 0.50 / 0.80 / 3.00 | 100.00% → **99.61%** | 100.00% → 84.96% | 99.80% → 53.52% |
| 30 | 0.50 / 0.80 / 2.50 | 100.00% → **100.00%** | 100.00% → **96.29%** | 99.61% → 75.20% |

| Upper site | Format and humans | Selected pressure | Normal | Hard | Winning boss median |
| --- | --- | --- | ---: | ---: | ---: |
| Siltgate | Standard 1 | Short Severe | 100.00% | 45.31% | 60.93 s |
| Siltgate | Standard 2 | Swift Heavy Strike | 100.00% | 82.81% | 58.41 s |
| Siltgate | Standard 3 | Severe | 100.00% | 90.63% | 51.00 s |
| Siltgate | Challenge 2 | Severe | 100.00% | 30.66% | 59.02 s |
| Siltgate | Challenge 3 | 1.00 / 0.78 / 2.02 | 100.00% | 62.50% | 52.22 s |
| Ashvault | Standard 1 | Quicker Strike | 97.66% | 47.27% | 55.34 s |
| Ashvault | Standard 2 | Quicker Health | 100.00% | 91.99% | 57.42 s |
| Ashvault | Standard 3 | 1.10 / 0.86 / 1.14 | 100.00% | 55.08% | 62.64 s |
| Ashvault | Challenge 2 | Short Severe | 100.00% | 51.56% | 42.68 s |
| Ashvault | Challenge 3 | Short Severe | 100.00% | 49.02% | 46.65 s |
| Skychain | Standard 1 | 0.86 / 1.00 / 1.12 | 63.09% | 47.27% | 58.07 s |
| Skychain | Standard 2 | 0.86 / 1.00 / 1.12 | 90.23% | 76.95% | 58.11 s |
| Skychain | Standard 3 | 0.86 / 1.00 / 1.12 | 89.45% | 76.56% | 60.93 s |
| Skychain | Challenge 2 | Short Strike | 80.86% | 36.91% | 59.98 s |
| Skychain | Challenge 3 | 0.86 / 1.00 / 1.19 | 79.69% | 53.71% | 60.93 s |

Ashvault Standard trio passed at 282 of 512 wins (55.08%). One fewer win would miss the floor. Its Wilson interval was 50.75–59.33%.

### Round 2 diagnostics and economy

The full spread recorded **283 of 480** clear-band misses and **zero upper duration misses**. Thirteen cells tied Normal and every other cell cleared less often. There were zero timeouts and the maximum boss hit was 30.00%.

| Diagnostic cohort | Cells | Hard clear range | Clear-band misses | Winning boss median range |
| --- | ---: | ---: | ---: | ---: |
| Deep Common drops | 60 | 17.19–100.00% | 31 | 4.74–19.04 s |
| Deep mixed drops | 60 | 25.78–100.00% | 36 | 5.69–19.04 s |
| Upper Standard | 135 | 0.00–100.00% | 86 | 30.16–63.78 s |
| Upper Challenge | 90 | 0.00–99.41% | 59 | 30.45–63.31 s |
| Legacy Standard | 135 | 0.00–99.80% | 71 | 39.49–77.59 s |

All **256** reference comparisons passed across 32 calendars. The largest net cash and cash-per-stamina changes were **−2.78%** for the 5-point lift and **−2.64%** for the 10-point lift. At 10 points, the largest weekly rarity premium was 1.62 Gold-equivalent and 0.202 expected Rare drops. The existing model covers fixed matched calendars. Live claim settlement and raid displacement still require the merged DB and economy runs. [Calendar readback](../../.superpowers/hard-mode-evidence/2026-11-29-economy.json)

### Round 2 closest option

Retain the upper selections as the candidate for a later joint confirmation and focus the next design decision on Deep. The Common drops removed the former Normal-clear ceiling for all three classes. The held grid still produced a trade-off. Among tested candidates where Berserker and Duelist met their gates, the lowest Guardian rates were 99.61%, 95.70%, 100.00% and 100.00% at depths 15 / 20 / 25 / 30. More raw pressure can bring Guardian into band by pushing a faster kit below 50%. For example, at Depth 25 the held 0.65 / 0.80 / 3.00 tuple moved Guardian to 94.14% and Duelist to 23.05%.

Test a Hard-only escalation after the final Deep boss has been fighting awhile, within the current hit cap. On the selected fresh settings, successful Guardian final fights took about 15–19 seconds at the median, while Berserker and Duelist took about 6–9 seconds. This gives a specific timing difference to work with while preserving the reference kits. Depth 30 Berserker also needs a small adjustment around 95%. These are follow-up options only.

The player copy makes no clear guarantee across builds. The changes are limited to this report and the two balance scripts. TypeScript, 18 focused unit and SQL-source tests, and two economy tests passed. The blocked gate stopped the work before browser reruns. Claude can check SQL51/52 after SQL48–50 on the merged branch and run the [DB and browser handoff](../superpowers/specs/2026-11-27-hard-mode-design.md#sql-handoff) while the Hard release awaits a passing calibration.

## Prepared reference kits, round 3

Preregistered on 2026-11-29 from `520166b`, before sampling. Carry forward the exact round-2 kits, allocations, potions, line-ups and gates. All 15 selected upper-dungeon reference results, the 225 upper diagnostic cells and the 135 legacy diagnostic cells are carried forward from `hard-mode:2026-11-29:fresh:3`. Evaluate new pressure only for the 12 Deep references and the 120 original Deep diagnostic cells. [Decision 5](../superpowers/specs/2026-11-27-hard-mode-design.md#avis-decisions)

Each candidate applies to the final boss of Hard Deep only. Keep the rooms, recovery, loot, potion rules and the existing after-half-Health boosted hit. Start the clock on the final fight's first millisecond. On each boss action at or after the threshold, determine the current step as one plus the completed step intervals since the threshold, up to the listed maximum. Multiply hit damage by `1 + step × damage increment` and divide the next action interval by `1 + step × action-rate increment`. Apply the existing 30% maximum hit cap and the 250 ms minimum action interval. Before the threshold, the boss uses the registered base pressure.

Use the Cartesian product of the eligible base tuple, each threshold (**8, 9, 10, 11, 12 and 13 seconds**) and each profile below. A tuple lists base Health, interval and damage multipliers. The other base tuples provide early-fight headroom within the held anchors screened in round 2. Depth 30 also has a smaller intervening damage step to bracket its Berserker ceiling miss.

| Depth | Round-2 base | Additional bases |
| --- | --- | --- |
| 15 | 0.50 / 1.00 / 3.00 | 0.50 / 0.80 / 2.50 |
| 20 | 0.65 / 0.80 / 2.50 | 0.50 / 0.80 / 3.00 |
| 25 | 0.50 / 0.80 / 3.00 | 0.65 / 1.00 / 3.00 |
| 30 | 0.50 / 0.80 / 2.50 | 0.50 / 0.80 / 2.60 and 0.50 / 0.80 / 3.00 |

| Escalation profile | Step interval (s) | Damage increment | Action-rate increment | Maximum steps |
| --- | ---: | ---: | ---: | ---: |
| Late strike | 1.0 | 1.25 | 0 | 1 |
| Late quick | 1.0 | 0 | 2.00 | 1 |
| Late burst | 1.0 | 0.75 | 2.00 | 1 |
| Late onslaught | 1.0 | 1.50 | 3.00 | 1 |
| Ramp | 1.0 | 0.50 | 0.75 | 4 |
| Steep ramp | 0.8 | 0.75 | 1.25 | 4 |
| Late surge | 1.0 | 2.00 | 4.00 | 1 |

Use three workers and offsets 0–255 under `hard-mode:2026-11-27:held`. Take one setting per depth, ranked across its three classes by the existing safety checks, failed checks, band distance and margin to the closest gate. Open `hard-mode:2026-11-29:fresh:4` only after selection, with offsets 0–511 for matched Normal and Hard. Confirm the 50–95% Deep Common bands, Hard at or below matched Normal, a 30% maximum hit and zero timeouts. Retain the passed 25–65 s upper boss medians and existing upper clear-band gates from round 2. All 480 class-and-role cells remain diagnostic, including the 70–98% mixed-drop Deep band. Require the existing 32 combined reference calendar schedules to stay within +10% net cash and cash per stamina at 7 and 28 days. Install only a bundle that passes all 27 references and the calendar gate. Use one fresh stream.

### Round 3 held selection

All **12 Deep references** fit the bands. The 12 matched Normal records reproduced round 2 exactly on the same held seeds. Every depth selected Late strike, a single damage increase. The base Health multiplier is 0.50 and the base interval multiplier is 0.80 at all four depths. [Held screen](../../.superpowers/hard-mode-evidence/2026-11-29-round3-held.json)

| Depth | Base damage multiplier | First strike at or after | Rage damage multiplier | Rage action interval change |
| --- | ---: | ---: | ---: | --- |
| 15 | 2.50 | 9 s | 2.25 | None |
| 20 | 3.00 | 11 s | 2.25 | None |
| 25 | 3.00 | 10 s | 2.25 | None |
| 30 | 2.60 | 8 s | 2.25 | None |

Reproduce with `hard-mode.ts prepared-round3-held HELD_JSON _ 3` and `hard-mode.ts prepared-round3-fresh FRESH_JSON HELD_JSON 3 ROUND2_FRESH_JSON` under `node --experimental-transform-types`. The fresh artifact records the source, seed and digest of the retained round-2 results.

### Round 3 fresh reference readback

**BALANCE GATE PASSED.** All **27 references** passed. The 12 new Deep results used 512 matched attempts each. All 15 upper references retained the exact verified round-2 results, including winning boss medians of 42.68–62.64 seconds. Hard cleared less often than matched Normal in every reference, the maximum hit was 30.00%, and there were zero timeouts. The approved bundle is installed for Hard Deep and the three upper dungeons. [Fresh readback](../../.superpowers/hard-mode-evidence/2026-11-29-fresh-4.json) · [Retained upper results](#round-2-fresh-reference-readback)

| Depth | Class | Normal clear | Hard wins | Hard clear | Hard Wilson 95% | Winning boss median |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 15 | Guardian | 100.00% | 349 / 512 | 68.16% | 64.01–72.05% | 14.28 s |
| 15 | Berserker | 100.00% | 444 / 512 | 86.72% | 83.50–89.39% | 7.14 s |
| 15 | Duelist | 98.05% | 318 / 512 | 62.11% | 57.83–66.21% | 7.78 s |
| 20 | Guardian | 100.00% | 321 / 512 | 62.70% | 58.43–66.78% | 13.33 s |
| 20 | Berserker | 100.00% | 376 / 512 | 73.44% | 69.45–77.08% | 6.14 s |
| 20 | Duelist | 99.80% | 308 / 512 | 60.16% | 55.86–64.31% | 6.58 s |
| 25 | Guardian | 100.00% | 358 / 512 | 69.92% | 65.81–73.73% | 14.28 s |
| 25 | Berserker | 100.00% | 422 / 512 | 82.42% | 78.89–85.47% | 6.03 s |
| 25 | Duelist | 99.61% | 274 / 512 | 53.52% | 49.19–57.79% | 7.07 s |
| 30 | Guardian | 100.00% | 409 / 512 | 79.88% | 76.19–83.13% | 15.23 s |
| 30 | Berserker | 100.00% | 449 / 512 | 87.70% | 84.57–90.26% | 6.78 s |
| 30 | Duelist | 100.00% | 332 / 512 | 64.84% | 60.61–68.85% | 6.77 s |

The gate uses point estimates. Depth 25 Duelist has the smallest reference margin above the Deep floor, at 3.52 pp, and its interval crosses 50%. On each depth the Berserker and Duelist median win finished before the rage threshold. Guardian's median win took longer than the threshold.

### Round 3 diagnostics and economy

The full spread recorded **259 of 480** clear-band misses. Of the 120 newly sampled Deep cells, Common had 19 misses (17.77–89.65% clear rates) and mixed had 24 (33.98–95.90%). The 360 retained dungeon cells contributed 216 misses. No cell cleared above matched Normal and one tied. There were zero timeouts, zero upper winning-median misses, and a 30.00% maximum hit.

The **256 of 256** calendar comparisons passed. Across the 7- and 28-day reference schedules, the largest projected change in net cash per calendar and per stamina was **−4.32%** at the 5-point rarity lift and **−4.28%** at the 10-point lift, within +10%. The model uses fixed matched calendars. [Calendar readback](../../.superpowers/hard-mode-evidence/2026-11-29-round3-economy.json)

### Round 3 installation checks

The live pressure entries matched all 22 settings in the verified bundle, including the three retained legacy settings. The rage tests pin elapsed-time steps, the defender hit cap and isolation to the Hard Deep final boss. The dungeon loot test uses the registered Siltgate trio so it exercises the upgrade against the installed pressure.

The restricted unit suite passed 4,403 cases with 102 verified named exclusions and the Deno fixture file excluded by path. All 35 SQL-source and clock checks and both economy tests passed. TypeScript passed. The standard Deno lookup missed the cached Supabase npm package, and offline manual mode with installed modules passed eight entrypoint checks and six Edge tests. [Verification evidence](../../.superpowers/hard-mode-round3/)

The seven focused dev browser specs had 242 passes, one expected skip and one desktop dungeon timeout. The trace showed a dev refresh during the route transition. The timed-out case passed by itself and the full dungeon spec passed 18/18 at one worker, covering all 243 applicable cases across the runs. [Initial run](../../.superpowers/hard-mode-round3/browser-results.json) · [Isolated case](../../.superpowers/hard-mode-round3/browser-dungeon-isolated.json) · [Serial dungeon](../../.superpowers/hard-mode-round3/browser-dungeon-serial.json)
