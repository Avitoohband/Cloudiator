# Hard mode balance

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
