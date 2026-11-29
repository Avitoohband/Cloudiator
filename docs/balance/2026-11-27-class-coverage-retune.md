# Cloudiator 2.0 class coverage retune

**BALANCE GATE BLOCKED.** Fresh confirmation 2 left two reference points and 246 prepared points outside their bands. Two more reference confidence intervals crossed a band edge. Better upper-tier bows improved Sunbreak Ranger, and the two-potion test helped most entry builds. Three Slatewater Duelist kits still missed the floor with two potions. Further tuning stopped after the second confirmation.

[Structured results for both fresh rounds, held-run hashes and named exclusions](2026-11-27-class-coverage-retune.json)

## Decision and targets

Source baseline `c0e2343e`, the completed class coverage report. This round screens attainable bow and spear progression and raises pressure where prepared builds were clearing almost every run. The original 31 reference controls keep their original bands. The prepared targets give experienced players a repeatable route with room to improve. Challenge makes a successful run less automatic even with coordinated roles. [Coverage report](2026-11-27-class-coverage.md) · [PvE-30 gate](2026-11-26-pve30-sim.md) · [Roles gate](2026-11-26-roles-sim.md)

| Content | Existing reference band | Proposed prepared target | Why |
| --- | --- | --- | --- |
| Entry expeditions and Sunbreak with progressed gear | 65–85% for entry reference builds | At least 65% for each tested class and role with the registered prep. | Players can keep their class and chosen role for repeated progression. High clears on defensive kits and earlier revisits reflect sustained builds and earned levels. |
| The Deep, Common gear | 25–45% | 50–95% | A trained, potion-ready kit can repeat the weekly activity while warding off a loss remains consequential. |
| The Deep, mixed gear | 50–75% | 70–98% | Stronger earned gear improves the odds and still exposes the final boss to meaningful testing. |
| Standard dungeon, 1 / 2 / 3 humans | 8–18% / 18–35% / 25–45% | 20–85% / 45–95% / 55–97% | Hires make an entry path available. An additional prepared human makes the repeated clear more reliable. |
| Party challenge, 2 / 3 humans | 10–25% | 25–75% / 35–85% | Roles and coordinated teams matter. Each party size faces a meaningful chance of losing. |

Apply the prepared bands to the point estimates, with Wilson 95% intervals reported. Apply the original reference bands to all 31 reference controls, with the corresponding gates and exact default Battle Plan and Arena comparisons. All three level-30 expedition revisits remain covered as progression checks. Retain the PvE roles controls, including the 3.5 pp Troll Hall replacement allowance and 3 pp elsewhere. The release readiness verdict also includes the existing duration and boss-hit checks.

## Protocol

Register full input and source hashes before sampling. The held screen uses overlapping per-activity seed suffixes across variants so that a change can be compared on the same draws. Fresh confirmation rounds use entirely separate namespaces. They each cover all 465 primary class and role cells and all 31 banded reference cells. At most two fresh confirmation rounds can be accepted for this task.

| Stage | Seed namespace | Samples per cell |
| --- | --- | ---: |
| Gear and Deep held screen | `class-retune:2026-11-27:held:<activity>:<suffix>` | 256, suffixes 0–255 |
| Upper dungeon held screen | `class-retune:2026-11-27:dungeon-held:<activity>:<suffix>` | 96, suffixes 0–95 |
| Fresh confirmation 1 | `class-retune:2026-11-27:fresh-1:<activity>:<suffix>` | 2,000, suffixes 0–1,999 |
| Fresh confirmation 2 | `class-retune:2026-11-27:fresh-2:<activity>:<suffix>` | 2,000, suffixes 0–1,999 |

The held ranking minimizes reference band misses first, then the number of prepared misses, then total prepared distance from band. Ties choose lower pressure or smaller gear changes. If held evidence cannot satisfy both, the fresh result evaluates the closest available candidate. Use held data to select any second candidate and record the reason before running fresh confirmation 2. Reference cohorts keep their original allocation, level, roles and potion policy. The primary cohorts keep the coverage report's roles, classes, levels and build preferences. The expedition entry floor is checked with the original same-level prior-gear policy and no potions. Potion-funded diagnostics show a separate path to clear where entry kits miss.

The Deep candidates change only the fourth enemy's weapon damage under the v4 `pve-v1` recipe. Keep the 30% final-hit cap, scripted below-half attacks, potion treatment, recovery, layout and the unstamped trip. Test the four depths independently. The held comparison includes original pressure as a control.

| Deep candidate | Depth 15 / 20 / 25 / 30 boss damage |
| --- | --- |
| Original | 28 / 35 / 42 / 49 |
| A | 29 / 36 / 43 / 53 |
| B | 31 / 37 / 45 / 57 |
| C | 34 / 39 / 47 / 61 |
| D | 37 / 41 / 49 / 65 |

Gear candidates keep the existing hands, intervals, weights, rarity multipliers and elemental families. Regular base damage uses actual v2 item rolls. The Forge adds its existing tier bonus and an extra increment per step for the seven v2 bows and spears.

| Gear candidate | Common bow damage at 15 / 20 / 25 / 30 | Common spear damage at 17 / 22 / 27 | Extra Forge damage per step |
| --- | --- | --- | ---: |
| A | 20 / 31 / 36 / 41 | 27 / 33 / 40 | 1 |
| B | 24 / 34 / 40 / 45 | 30 / 38 / 46 | 2 |

### Selection for fresh confirmation 1

Both gear candidates left eight expedition references within their point bands and missed the prepared floor on 26 cells. Gear B reduced the total distance below the floor from 1,130.23 to 956.02 pp across those cells. Gear A with Deep pressure D retained six of eight Deep reference points. Gear B with the same pressure retained zero. Choose **gear A and Deep D** on the registered priority for references. Deep D also had the fewest prepared misses of the tested Deep variants under gear A, at 83 of 120. Its depth-30 Common and mixed controls were still above band on the held data at 69.14% and 91.41%.

The dungeon screen selects the held pressure table by reference gap, then prepared gap. Its retained control, mild, heavier and faster-cadence variants replay 255 fixtures each with 96 paired seeds. The per-site, per-mode winners by boss damage, interval and room recovery are shown below. The Siltgate controls still exceeded their ceilings on held seeds. Register the round using these source snapshots and keep the same prepared bands in fresh confirmation.

| Site | Standard damage / interval / recovery | Challenge damage / interval / recovery |
| --- | --- | --- |
| Siltgate | 38 / 1,274 ms / 28% | 43 / 1,261 ms / 28% |
| Ashvault | 73 / 1,250 ms / 28% | 75 / 1,275 ms / 22.5% |
| Skychain | 74 / 1,188 ms / 25% | 78 / 1,250 ms / 22.5% |

Before fresh confirmation 1, add a paired preparation diagnostic for all 60 entry expedition combinations. It keeps the same gear and funds two potions per trip, triggered below 40% Health. Use the same activity seed as the no-potion row and report both. This checks the practical advice without changing the preregistered no-potion clear floor.

Register a held-only continuation at Deep damage **E 38 / 40 / 48 / 76**, **F 39 / 42 / 50 / 82** and **G 36 / 41 / 49 / 78** using gear A and the same 256 held seeds. These brackets test the remaining depth-30 reference miss and variation near the lower depths' held-selected pressure. They are available for a second candidate if the first fresh confirmation fails.

## Fresh confirmation 1

**Failed.** Seven of the 31 reference point estimates fell outside their bands. Two additional reference intervals touched an edge. All eight expedition references held. Deep 30 Common and mixed cleared 71.10% and 91.05%. Siltgate Standard single and trio cleared 19.80% and 73.10%, its Challenge duo and trio cleared 6.70% and 26.60%, and Skychain Challenge trio cleared 25.35%. The two other reference crossings were Deep 15 Common (44.95%) and Siltgate Standard duo (33.20%).

252 prepared cells missed their clear bands across 1,196,000 attempts. Twenty-six entry expedition cells and one progressed Sunbreak cell fell below 65%. Two potions with the same gear brought 57 of the 60 entry cells to the floor. Slatewater Duelist No role, Summoner and Ranger remained at 25.65%, 21.30% and 37.55%. In Sunbreak, Duelist Ranger cleared 18.20% at entry, 96.95% with entry gear and two potions, and 87.85% with progressed gear and no potions. There were zero duration-limit fights. [Registration](../../.superpowers/class-retune-evidence/fresh-1/registration.json) · [Per-cell results](../../.superpowers/class-retune-evidence/fresh-1/results.json)

### Selection for fresh confirmation 2

The held continuation selects **Deep damage 39 / 42 / 50 / 76**. Each depth uses the best candidate on the registered ranking. Its held Common and mixed reference point estimates are 39.84% / 52.34%, 36.33% / 51.56%, 35.55% / 60.55% and 43.36% / 69.92%. The narrow margins at 15, 20 and 30 still warrant fresh confirmation. Gear A and both expedition prep cohorts carry forward.

The second dungeon candidate uses separate values at each existing human count. The held selector also screened ten fixed pressure choices for the two Siltgate trios. All 15 selected dungeon reference points fit on held data and 135 of 225 prepared points missed. Siltgate trio choices are +4 boss damage, original interval and 20% recovery in Standard, and +10 boss damage, 97% interval and 25% recovery in Challenge. [Count-specific selection and all retained cases](../../.superpowers/class-coverage-retune/dungeon-count-held/readback.json)

| Site | Standard 1 / 2 / 3 humans | Challenge 2 / 3 humans |
| --- | --- | --- |
| Siltgate | 38 / 1,274 ms / 28% · 35 / 1,300 ms / 20% · 39 / 1,300 ms / 20% | 35 / 1,300 ms / 17.5% · 45 / 1,261 ms / 25% |
| Ashvault | 71 / 1,275 ms / 24% · 73 / 1,250 ms / 28% · 71 / 1,211 ms / 25% | 75 / 1,275 ms / 22.5% for both |
| Skychain | 73 / 1,250 ms / 20% · 74 / 1,188 ms / 25% for duo and trio | 78 / 1,250 ms / 22.5% · 82 / 1,213 ms / 28% |

## Fresh confirmation 2

Each round used 598 cells and 1,196,000 attempts. This includes the 465 primary cells, 31 reference controls, 42 original diagnostic or archival recipes and 60 two-potion entry diagnostics. The second run kept the requested class, level and role grid.

| Prepared cohort | Below / above | Full rate range |
| --- | ---: | ---: |
| Entry expeditions, no potions | 26 / 0 | 0.05–100% |
| Sunbreak with progressed gear | 1 / 0 | Berserker Ranger missed at 62.20%, 2.80 pp below |
| Deep Common | 1 / 38 | 44.75–100% |
| Deep mixed | 1 / 39 | 60.60–100% |
| Standard with 1 / 2 / 3 humans | 1 / 7 · 1 / 30 · 0 / 33 | 13.00–92.20% · 44.65–100% · 75.20–100% |
| Party challenge with 2 / 3 humans | 0 / 36 · 0 / 32 | 38.35–100% · 45.70–100% |

The no-potion Ranger clears at Sunbreak are **41.10% Guardian, 6.05% Berserker and 17.20% Duelist** on entry, and **99.40%, 62.20% and 86.95%** with the progressed kit. The separate entry cohort with two potions reached **100.00%, 84.40% and 96.65%**. The archived balanced Duelist recipe with a newly rolled Common Horizon cleared **23.20%**. Its original gear cleared **1.45%** on the coverage report seeds. The change compares two separate runs. The two-potion diagnostic remained below 65% at Slatewater for Duelist No role (24.00%), Summoner (21.65%) and Ranger (37.80%). Tier-15+ gear changes cannot affect the prior-tier-10 Slatewater kits.

| Reference outside the band or with a crossing interval | Band | Clear | Wilson 95% | Status |
| --- | ---: | ---: | ---: | --- |
| Deep 30 Common | 25–45% | 49.25% | 47.06–51.44% | +4.25 pp |
| Siltgate Standard, one human | 8–18% | 18.80% | 17.15–20.57% | +0.80 pp |
| Ashvault Challenge, three humans | 10–25% | 23.35% | 21.55–25.25% | Interval crosses |
| Skychain Standard, two humans | 18–35% | 19.10% | 17.44–20.88% | Interval crosses |

The maximum last hit was 22.22% of target Health in The Deep and 24.48% in upper dungeons. There were zero duration-limit fights in either fresh round. All reference winning dungeon boss medians fit 25–65 seconds. Prepared winning medians reached 69.615 s. [Registration](../../.superpowers/class-retune-evidence/fresh-2/registration.json) · [Per-cell results](../../.superpowers/class-retune-evidence/fresh-2/results.json)

## Options for Avi

1. **Use affordable prep as the expedition viability target.** Keep the original no-potion references and measure what players are advised to bring. Two potions already reached 65% in 57 of 60 tests. Test an attainable shield, stronger starter bow or a targeted Slatewater encounter adjustment for the three remaining Duelist lanes.
2. **Give prepared builds their own difficulty choice.** Keep the original Deep and Standard entry paths. Make stronger final bosses an opt-in choice for experienced solo players and active-role parties, with clear difficulty and reward expectations. Tune those cohorts separately before the DB run.
3. **If each mode needs one recipe, test scoped pressure tied to existing encounter inputs.** Extend the held calibration only with explicit approval for the additional lever. Check how gear improvements affect both the player's power and the chosen boss pressure, especially when strong and weak rosters have similar armor.

## Offline verification

- Test-first checks reproduced the original behavior before the gear, Deep and dungeon fixes. All related regressions are included in the restricted unit run.
- The restricted unit run passed **4,276** with zero failures, **102 exclusions verified by name**, and the Deno offline boundary fixture file excluded before load because it resolves a shared junction and exercises subprocess or loopback boundaries. The exclusion manifest also lists its cases. [Exclusion manifest](../../.superpowers/class-retune-evidence/unit-exclusions.json) · [Unit report](../../.superpowers/class-retune-evidence/unit-results.json)
- TypeScript passed in `npm run typecheck`. Deno's automatic resolver stopped on the cache-only miss for the already installed Supabase package. The documented `--node-modules-dir=manual --cached-only --frozen` retry checked all seven Edge entrypoints and passed all six Edge tests.
- `node assets/source/build-assets.mjs --check` verified **64** files. Both v4 parity runs passed **2,816 exact comparisons** each against `c0e2343e`. They include Arena, tournament, practice, friend spar and unprofiled explicit-default Battle Plan runs across legacy and upper sites. The Forge regressions cover upper-tier normalized weapons. [First parity](../../.superpowers/roles-arena-parity-class-retune-first-v4/result.json) · [Second parity](../../.superpowers/roles-arena-parity-class-retune-second-v4/result.json)
- The legacy v4 roles gate ran 10,000 seeds per Wolf Den, Raider Stronghold and Troll Hall cohort. Wolf and Raider replacement, payouts, boss-hit and default-plan checks passed. Troll Hall duo cleared 32.36% and trio 28.72%. The measured replacement is −3.64 pp (95% −4.79 to −2.49), judged −3.6 against the approved −3.5 pp floor. All **90,000** profiled plans matched the pre-retune source byte for byte on the same seeds. This rerun misses the replacement gate on both sources. [Legacy gate](../../.superpowers/class-coverage-retune/legacy-mirror/.superpowers/roles-matrix-class-retune-v4-legacy-1/report.json) · [Independent source replay](../../.superpowers/class-coverage-retune/legacy-readback/results.json)
- The upper roles gate reran 30 role and No role cohorts on fresh confirmation 2. It passed 60,000 default-plan comparisons, the hit and timeout checks, and the 3 pp replacement floor. The worst comparable replacement was −0.90 pp (95% −2.86 to +1.06) in Siltgate Challenge. Seven reference rows had point failures across the clear and payout gates. Siltgate Challenge trio Salvage was −69.89% and Siltgate Standard single Salvage was +64.91%, against the ±10% tolerance. [Upper roles gate](../../.superpowers/class-coverage-retune/upper-gates-fresh-2/report.json)

## Gates to rerun after the upstream merge

| Upstream gate | Impact from this candidate |
| --- | --- |
| Raids | Ironwake solo uses Ridgewire and compares against Deep 25. Rerun the solo and party clear, boss duration, hit-cap and timeout gates across raid modes and Aerie. Skychain clears and rewards change the weekly per-stamina and displaced-dungeon economy comparator. Reuse the raid's full v1–v4 Arena and default-plan parity/readback. |
| Rotations | Retuned Deep, upper dungeons and gear can change frozen logs, potion consumption, ordinary currency and drops, role XP and the non-vacuous Deep and Challenge counters. Rerun the 3,402 paired manual-versus-rotation traces and their eligibility and payout checks. |
| Lantern Vigil and Maximus | Rerun the usual-route Sunbreak Ranger diagnostic and its event calendar impact, depth-30 25–45% and 50–75% anchors, Maximus first-attempt and week-eight pacing, hit cap, timeouts and parity. Include the guided level-1 Woodland Path qualification gate in the merge run. |

The SQL source draft validates both the original and retuned exact gear rolls. Existing items retain their rolled base damage. Upper-tier bows and spears gain the increased Forge increment, including existing copies, while the Arena weapon projection and eligibility score use their established values. The DB regression covers the old, retuned and invalid roll at each rarity. Migration generation and database replay belong to the later DB phase. [Forward SQL draft](../../supabase/sql/pve30-weapon-retune.sql) · [DB regression](../../tests/db/pve30.test.ts)
