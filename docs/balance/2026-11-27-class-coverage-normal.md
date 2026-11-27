# Cloudiator 2.0 normal-content calibration

**BALANCE GATE BLOCKED.** Fresh confirmation 2 put all 60 two-potion entry builds and all 31 original clear-rate controls in range. The paired Slatewater No role controls still missed the retained role clear-drift and payout limits. The second fresh scan ended tuning.

[Structured results and verification](2026-11-27-class-coverage-normal.json)

## Approved targets

Avi approved two carried Health potions as normal preparation for the expedition floor on 2026-11-27. All 60 entry class and role combinations need at least 65% clears with two potions triggering below 40% Health. Keep the other entry kit assumptions from the original coverage run. Keep the stronger upper-tier bows and spears and the extra PvE Forge damage. The Deep and upper dungeons use the original normal bands. Future prepared targets belong to the opt-in harder-mode design. [Previous calibration and gear numbers](2026-11-27-class-coverage-retune.md)

| Reference cohort | Original clear-rate band |
| --- | --- |
| No-potion expedition reference families | 65–85% |
| The Deep Common / mixed | 25–45% / 50–75% |
| Standard dungeon, 1 / 2 / 3 humans | 8–18% / 18–35% / 25–45% |
| Party challenge, 2 / 3 humans | 10–25% |

The original 31 reference rows use their exact original lawful rolled gear, including the older rolls retained by the forward item validator. Report both the exact references and the corresponding newly rolled gear as a sensitivity check. The latter gained damage deliberately and measures how an upgrade changes the normal route. Keep the ±10% role reference payout envelope, maximum boss hit of 30%, duration limits, standard winning boss median of 25–65 seconds for the original upper references, and comparable replacement loss limits of 3.5 pp for Troll Hall and 3 pp elsewhere. Reference replacement and payout comparisons use paired seeds with the same gear on both versions. Preserve v4 Arena and explicit default Battle Plan parity for unaffected recipes.

## Registration before sampling

- **Slatewater held screen.** Use the live profiled v4 solo planner on the original Guardian and Berserker controls and the three missed Duelist builds with two potions. Test the stock recipe, then a deterministic grid that rounds per-fight HP and damage from the existing 194/224/243 HP and 31/34/37 damage. Global HP scales are 0.65/0.8/0.95/1.1/1.25/1.4, damage scales 0.7/0.85/1/1.15/1.3 and base intervals 950/1,200/1,500 ms. Fight-shape multipliers test even pressure, front-loaded damage, center-loaded damage, lighter final damage, and HP shifted from fight one or two to the finale. Armor, attributes, the existing 20% recovery and the player potion policy stay fixed. First screen uses 64 common seeds per candidate. Choose up to 24 candidate rows for 512 paired attempts each. Selection considers the original 65–85% reference bands and the 65% floor for every two-potion entrant, prioritizing both together and then the smallest changes to fight pressure. Report any original role payout drift distinctly from the approved change in Slatewater difficulty.
- **The Deep.** Restore the original profiled boss damage at all four depths and measure both original and refreshed gear on that recipe. This removes the previous prepared-boss pressure from normal mode. The old reference kit can be replayed with its exact stats. The modern loot sensitivity checks the effect of stronger gear on the normal route.
- **Fresh confirmation.** Round 1 and the reserved round 2 each use 2,000 attempts per cell on all 465 primary cells, all 31 original references, all 60 two-potion entry cells and all changed-gear reference sensitivities. Seed namespaces are `class-normal:2026-11-27:fresh-1:<activity>:<suffix>` and `class-normal:2026-11-27:fresh-2:<activity>:<suffix>`. The held namespace is `class-normal:2026-11-27:slate-held:<activity>:<suffix>`, 0–63 and then 0–511. The status uses inclusive point bands and also reports Wilson 95% intervals. A second candidate may use only the held sample for selection. Stop after two failed fresh confirmations under this approved goal.

The previous prepared-target results remain archived. This phase uses the changed scope Avi approved, with the original reference and role thresholds.

### Slatewater held extension

The initial grid found no jointly passing candidate. At 512 held attempts each, the best-distance case cleared 99.22% on Guardian and 93.16% on Berserker, above their 85% ceilings. The three previously failing two-potion Duelists cleared 66.99–71.88%. Before fresh confirmation, screen the same six fight shapes at armor increments of 8/16/24/32, with HP adjusted by the retained physical mitigation to hold the neutral durability constant before the additional HP scale. Test 85/100/115% HP, 65/80/95/110/125/140% attack damage and 850/1,200/1,600 ms intervals. Keep the same case selection, count, seed namespace and held ranking. This tests whether ordinary weapon elements can bring the light kits into band while preserving the two original references. Element coefficients, potion rules and recovery stay fixed.

The armor screen's closest result reached the prepared floor for every Slatewater case and kept Guardian in band at 68.95%. Berserker cleared 89.26%. Before using fresh seeds, extend the held search around the leading four original and ten armor candidates. Change one encounter at a time by ±4/8 HP, ±2/4 damage, ±100/200 ms or ±4 armor with the physical HP adjustment. Also exchange one encounter between each pair of leading candidates. Screen the same five held cases for 64 attempts, then replay all 17 Slatewater rows for 512 attempts on the first 24 candidates. Include the original and armor-screen finalists in the final selection readback.

The upper-dungeon paired payout check uses 2,000 fresh attempts and reserves suffixes 2,000–9,999 on the same prefix for intervals that cross a ceiling or floor. The final decision at that cap uses the point and reports the interval. The legacy roles gate starts with its 10,000 registered attempts per roster under the legacy namespace for each fresh round.

### Fresh confirmation 1 candidate

The local held scan found one jointly passing Slatewater point recipe at 512 attempts per cell. Select its Health/armor/damage tuples **93/28/43, 95/26/43 and 119/26.8/31** with the retained 1,200 ms interval. Guardian and Berserker references cleared 71.48% and 83.79%. Prepared Duelist No role, Summoner and Ranger cleared 65.04%, 80.08% and 76.37%, and the other 12 prepared builds cleared at least 77.15%. Neutral-weapon reference margin and paired roles payouts remain fresh checks. [First held screen](../../.superpowers/class-normal-evidence/slate-held/registration.json) · [Armor screen](../../.superpowers/class-normal-evidence/slate-armor-held/registration.json) · [Local screen and ranked cases](../../.superpowers/class-normal-evidence/slate-local-held/results.json)

Use the original normal Deep and upper-dungeon pressure. Use the held-selected v4-only Troll Hall trio reduction of 10 boss HP. The previous v4 reduction was 6 HP and the duo helper interval stays 876 ms. Held replacement changes at 6/7/8/9/10 HP were −3.64/−3.46/−3.27/−3.10/−2.99 pp on the same seeds. The 10 HP choice had a 29.37% trio clear point and 4.78% maximum payout drift. [Held Troll and calibration record](../../.superpowers/class-coverage-normal/troll-held/report.json)

### Reserved held alternatives

Before reading the first fresh results, screen numeric enemy evasion alternatives for a possible second candidate. Use the top three armor and top four local Slatewater recipes. Apply agility values 44/74/104/134 to all three fights or to just one fight at a time. Compensate HP by the retained formula for a 19-Precision attacker, then apply 90/100/110% HP and 90/100/110% damage factors to the changed fights. The 64- and 512-seed policies stay the same. Use the existing stat formula for both no-potion controls and the prepared builds. No class, role, potion-count or weapon condition changes enemy stats.

One last held alternative varies the fixed Slatewater recovery rate at 0/5/10/15/20% alongside 70/80/90/100% damage, with armor changes of −8/−4/0/+4 and physical HP compensation. Parents are the top three armor, two local and two evasion rows. This gives carried potions more of the recovery budget while easing incoming damage. Register the same 64 and 512 held seeds. Rank these options with the two no-potion reference drift limits included, using the matching unprofiled outcomes on the held seeds. The selected route would use one recipe for all builds.

The zero-recovery trial failed before the grid could complete. A zero-Health simultaneous win on an expedition requires positive between-fight recovery before the next snapshot. Exclude zero recovery and replay the accepted range on the exact same held seeds. Keep the failed registration separate.

## Fresh confirmation 1

**Failed.** The full matrix covered 570 cells and 1,140,000 attempts, with zero duration limits. All but one of the 31 reference points and 59 of 60 prepared entry builds were in range. Slatewater Berserker reached 85.65% against 85%. The Duelist No role prepared kit reached 62.35% against 65%. Slatewater Summoner and Ranger reached 77.65% and 71.20%.

On the matched original v4 controls, the two Slatewater reference clear changes were −13.30 pp Guardian and +15.35 pp Berserker, beyond ±5. Ordinary per-stamina payouts changed by up to −16.38% and +21.83% respectively. Depth 15 Common passed its clear band and missed two payout points by 0.85 and 0.80 pp. The upper-dungeon role matrix passed all 30 historical cases, with maximum payout drift +4.74% and no interval crossings. In the separate legacy check Troll Hall replacement passed at −2.49 pp, while duo Salvage landed at −10.05% against −10%. [Coverage results](../../.superpowers/class-normal-evidence/fresh-1/results.json) · [Solo roles and payouts](../../.superpowers/class-normal-evidence/solo-gates-fresh-1/results.json) · [Upper roles and payouts](../../.superpowers/class-coverage-normal/upper-fresh-1/report.json)

For fresh confirmation 2, register 10,000 attempts (suffixes 0–9,999) for all 16 banded solo roles references and 2,000 for the active solo roles diagnostics. The main coverage matrix remains 2,000 attempts per cell. The reserved full solo reference sample measures the narrow Deep payout differences with the historical cap and leaves the original bands and payout thresholds intact. Keep the 876 ms Troll Hall duo interval after the held alternative at 874 ms missed replacement and 875 ms did not improve Salvage.

### Fresh confirmation 2 candidate

Select the closest held candidate after reading the evasion and recovery screens. The 512-seed readback compares the original absolute bands, the 65% floor, the ±5 pp role reference drift and the ±10% payout limits. Slatewater fixed payouts use the number of wins. Gear rolls use the registered independent loot seed. The new Health/armor/damage tuples are **79/28/31, 50/26/51 and 94/26.8/39**. Keep 1,200 ms attack intervals and 20% recovery. Set only the second enemy's Agility to 134 so precision matters more in that encounter. All 15 prepared Slatewater points were at least 68.55%. The two held reference points were 76.95% and 75.59%, with clear drifts −4.49 pp Guardian and +9.38 pp Berserker against the original unprofiled recipe. Berserker also missed the payout points, with fixed payouts +14.16% and gear +10.64%. The 5%-recovery finalist missed more gates. Fresh confirmation measures the remaining conflict without changing any target. [Evasion candidates](../../.superpowers/class-normal-evidence/slate-evasion-held/results.json) · [Recovery candidates](../../.superpowers/class-normal-evidence/slate-recovery-retry/results.json)

## Fresh confirmation 2

The second 570-cell matrix ran 1,140,000 attempts without a duration limit. All 31 original reference points and their Wilson 95% intervals fit their clear bands. All 60 two-potion preparation points reached 65%.

| Slatewater Duelist at entry | Two-potion clear | Wilson 95% |
| --- | ---: | ---: |
| No role | 66.40% | 64.30–68.44% |
| Summoner | 77.45% | 75.57–79.23% |
| Ranger | 72.55% | 70.55–74.46% |

The full set of 2,000-seed reference points includes Deep 30 Common at 34.05% against 25–45% and Siltgate Standard solo at 11.15% against 8–18%. The restored Deep and upper-dungeon gate rows use the same immutable gear rolls as the original samples. New gear can be stronger. Deep 30 Common and mixed with newly rolled bows cleared 94.40% and 98.95%. The corresponding original-roll rates were 34.05% and 64.05%. The newly rolled results document the gear gain in Normal. The prepared difficulty targets are proposed only for a separate mode. [Registration](../../.superpowers/class-normal-evidence/fresh-2/registration.json) · [Every measured cell](../../.superpowers/class-normal-evidence/fresh-2/results.json) · [Hard-mode proposal](../superpowers/specs/2026-11-27-hard-mode-design.md)

The 10,000-seed paired solo roles check confirmed the remaining blocker. Both Slatewater references meet their absolute 65–85% band and exceed their allowable paired clear-rate change. Berserker also exceeds the per-stamina payout ceiling.

| Slatewater No role | Unprofiled v4 | Retuned v4 | Paired clear change, limit ±5 pp | Per-stamina payout change, limit ±10% |
| --- | ---: | ---: | ---: | --- |
| Guardian | 81.86% | 73.71% | −8.15 pp | XP / gold / Salvage −9.96%, gear −9.90% |
| Berserker | 70.20% | 77.60% | +7.40 pp | XP / gold / Salvage +10.54%, gear +10.41% |

All other solo roles point gates passed. The comparison reproduced 224,000 unprofiled and explicit default-plan outcomes with zero differences. The main matrix's largest boss hits were 15.42% of target Health in The Deep and 23.10% in upper dungeons. [Solo roles gate](../../.superpowers/class-normal-evidence/solo-gates-fresh-2/results.json)

The restored upper-dungeon roles check passed all 30 historical cohorts. The reserved Skychain Standard solo extension resolved the Salvage crossing at −5.67%. Largest final historical payout drift was +5.95%, replacement stayed within 3 pp, and winning boss medians were 45.120–54.064 s. There were zero timeouts and a 22.92% maximum boss hit. The separately reported refreshed-gear trios passed payout checks, with clear points above the historical bands in Siltgate Standard (63.45%), Siltgate Challenge (40.90%) and Skychain Challenge (26.65%). [Upper dungeon gates](../../.superpowers/class-coverage-normal/upper-fresh-2/report.json)

The legacy roles gate passed all nine cohorts at 10,000 trials each. Troll Hall's comparable replacement was −1.08 pp against the −3.5 pp floor. Duo Salvage was −9.15% and trio clears were 29.60%. Their intervals touch a limit and the original point-at-cap rule passes both. Wolf Den and Raider Stronghold retain the 3 pp limit. [Legacy roles gate](../../.superpowers/class-coverage-normal/legacy-fresh-2-mirror/.superpowers/roles-matrix-normal-v4-legacy-fresh-2/report.json)

## Options for Avi

1. **Keep the original Slatewater reference recipe and test affordable starter protection.** Confirm a shop-available two-handed kit for Duelist No role, Summoner and Ranger with two potions. Include that kit in the progression guidance if the fresh cohort passes. A gear path preserves the existing reference fights and payouts.
2. **Test a Slatewater-specific encounter attack that uses the existing element system.** An attack with an elemental share could reduce the advantage of heavy physical armor. This changes enemy element information for the route and needs a matching preview and fresh holdout. Keep the same potion, clear and per-stamina thresholds.

## Implementation verification

- Test-first regressions cover restored normal Deep and upper dungeon pressure, stronger weapons, legacy Troll Hall, and the two-potion Slatewater fixtures.
- The restricted unit suite passed **4,301**. It used the 102 named exclusions and the Deno boundary fixture module exclusion from the earlier run. [Unit report](../../.superpowers/class-normal-evidence/unit-results.json) · [Named exclusions and module cases](../../.superpowers/class-retune-evidence/unit-exclusions.json)
- TypeScript passed on the final source. The automatic Deno resolver stopped on the cache-only miss for the installed Supabase package. The documented manual-module offline retry checked all seven Edge entrypoints and passed all six Edge tests.
- Asset verification passed **64** files. Both v4 parity checks passed **2,816** exact comparisons each against the original checkout. [First parity](../../.superpowers/roles-arena-parity-class-normal-first-v4/result.json) · [Second parity](../../.superpowers/roles-arena-parity-class-normal-second-v4/result.json)
- Build tips passed 72 development browser tests across desktop and 360 px, including 14 new cases. The isolated static check passed two public cases and exercised 34 expected development skips. [Build-tip design and verification](../superpowers/specs/2026-11-27-build-tips-design.md)
