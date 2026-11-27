# Schedule rotations balance gate

The offline gate passed on 2026-11-26. The three-day rotation and the equivalent sequence of ordinary Schedule edits produced the same **3,402 paired world-slot traces**, covering 65,016 owner-slot outcomes. The repeated-day legacy path also matched its expanded day edits. The matched outcomes support keeping the existing stamina, rewards, Training ceiling and event rules. [Approved design](../superpowers/specs/2026-11-26-rotations-design.md) · [Registered inputs and raw trace hashes](2026-11-26-rotations-sim.json)

## Inputs and comparison

- Baseline `44ab6ffa`. Node 22.19.0. Seed registration and SHA-256 hashes of the runner, the regression, the actual retained TypeScript rules, combat and contract code, and the SQL42/43/46 references were written before sampling. The runner checked those same hashes afterward. Setup SHA-256 is `48cb321ba2cf60f8a347faa757dbfb2c3ec744d543a2dbc5583dd67c57f6a532`.
- Each scenario covers 20 owners for 21 real days, using 18 80-minute slots per real day. The UTC starting morning is Monday, 2026-11-23. Owners use v4 level 5, 15, 17, 22 and 30 builds. Four owners per cohort enter each band. Light and heavy/overloaded builds, the three classes, mixed ordinary stances, fixed rank-one PvE roles and the default Battle plan target are represented. Two development seeds were 41001 and 41002. The same settings ran once with holdout seed 41991.
- **Repeating day.** Each owner has one daily plan with targeted manual edits. **Typical rotation.** Owners stagger their three-day mix of Training, Rest, expeditions, standard dungeons and Arena. In both scenarios four owners become idle after 14 real days. **Coordinated rotation.** Owners share their starting day and stay active. The routine favors Arena every evening, v4 dungeons and Party challenge, with an expedition and Rest on its third day. It uses the same level bands and builds.
- Each rotation has an independently expanded manual comparison. Precompute one ordinary day plan per game day from a queue of three draft days, then fold any dated personal change into that day’s ordinary edit. Contrast that to the rotation’s anchored day lookup and exact-slot change at execution. Both schedules receive the same exact dated party and Deep inputs. Compare effective choices, source-independent frozen combat inputs and logs, grouping, landed activity, fallback, stamina, Training, reward grants, potion use, rating, loot, role XP and attempt consumption. A trace hashes the complete ordered slot data and the worker inputs and logs used during that slot.
- The harness imports retained v4 Schedule validation, price and Training helpers, dungeon grouping and planning, v4 PvE expedition and Deep planners, the three-round Arena pairing and worker simulator, and the tournament partition and bracket functions. Time, owner activity, replayed settlement, eligibility and inventory budget are modeled in the driver. Existing NPC and hired fillers are included. Bots, build swaps, seasonal demotions, changing entry levels, account security and production worker timing are outside this simulation. Owners begin with 20 health potions and no replenishment or stamina-potion purchases. The same frozen role remains equipped even as modeled role XP accrues.

## Paired results

| Pair | World-slots compared | Owner slots compared | Differences |
| --- | ---: | ---: | ---: |
| Repeating day and expanded legacy edits | 1,134 | 21,168 | 0 |
| Typical rotation and equivalent ordinary edits | 1,134 | 21,168 | 0 |
| Coordinated rotation and equivalent ordinary edits | 1,134 | 22,680 | 0 |
| **Total** | **3,402** | **65,016** | **0** |

Across the paired runs, 130,032 modeled repeated settlement attempts were rejected by their existing-slot checkpoint. There were zero over-limit Training sequences, duplicate Deep attempts, duplicate occupied slots or settlements, or executions after a modeled eligibility refusal. The sample includes 27 rejected third Training requests and nine stale level refusals across the three primary scenarios, and 114 tournament entrants who would have rested for insufficient regular Arena stamina. All planned non-vacuous coverage counters passed, including potion usage, invited duo entries, Challenge runs, Deep starts and both human and NPC Arena bouts. The holdout had the same zero-difference result as the two development seeds.

## Pacing and concentration

Rates below use the same 1,260 registered owner-days per column, including idle dates. Pair counts, starts and tournament brackets are summed across seeds. The coordinated cohort remains active by construction, so its column measures the combined effect of the preferred schedule, alignment and more active owners.

| Metric | Repeating day | Typical rotation | Coordinated rotation |
| --- | ---: | ---: | ---: |
| Stamina per owner-day | 350.09 | 338.40 | 356.01 |
| XP before the level ceiling per owner-day | 3,001.89 | 2,430.21 | 3,321.33 |
| XP at levels below 30 per owner-day | 2,519.02 | 2,027.66 | 2,429.81 |
| Gold per owner-day | 233.96 | 190.10 | 256.21 |
| Renown per owner-day | 29.91 | 41.31 | 50.57 |
| Salvage / gear per owner-day | 33.28 / 2.77 | 26.89 / 2.15 | 39.66 / 2.77 |
| XP below 30 per 100 stamina | 719.53 | 599.19 | 682.50 |
| Gold / renown per 100 stamina | 66.83 / 8.54 | 56.18 / 12.21 | 71.97 / 14.21 |
| Salvage / gear per 100 stamina | 9.51 / 0.79 | 7.95 / 0.63 | 11.14 / 0.78 |
| Rest / forced Rest share of active slots | 33.29% / 0.54% | 31.33% / 9.66% | 34.80% / 12.46% |
| Training activities / points | 2,538 / 30 | 3,044 / 120 | 2,160 / 90 |
| Expedition / dungeon starts | 2,316 / 4,713 | 2,231 / 3,619 | 1,737 / 4,356 |
| Afternoons planned away from the preferred site and mode | 5,169 | 5,398 | 2,640 |
| Deep starts | 33 | 35 | 45 |
| Dungeon runs / hirelings | 1,827 / 768 | 1,927 / 2,162 | 2,052 / 1,800 |
| Dungeon humans per hireling | 6.14 | 1.67 | 2.42 |
| Party challenge humans / dated pinned humans | 0 / 126 | 0 / 126 | 2,979 / 126 |
| Arena human / NPC bouts | 4,707 / 3,825 | 6,811 / 2,632 | 8,928 / 909 |
| Peak requested Arena pool per slot | 13 | 20 | 20 |
| Peak eligible dungeon pool per slot and site/mode | 4 | 5 | 5 |
| Tournament brackets / entrants | 30 / 108 | 63 / 189 | 72 / 234 |
| Health potions used / credited role XP | 1,200 / 4,800 | 1,200 / 4,800 | 1,200 / 4,800 |

The typical rotation raised renown and human Arena pairing while shifting activity away from standard dungeons and increasing forced Rest for the sampled routines. The coordinated routine filled more of each Arena evening and concentrated upper dungeon demand in Challenge. Each seed’s six tournament dates filled more leagues. Ordinary edits reached every sampled optimized outcome with the same number of starts and rewards. Arena by league and UTC phase, dungeon by site and mode, and each seed’s raw counts are in the JSON. These scenario differences measure exposure to existing rewards. Actual adoption, level trajectories, bot availability, singleton Challenge departures and worker backlog still need their owning checks.

## Reproduce

Run the focused regression with `node --experimental-transform-types --disable-warning=ExperimentalWarning --test scripts/balance/rotations.test.mjs`. The initial run failed on the missing runner, and the final run passed 1/1. For a fresh registration, move the existing JSON to a separate workspace-local path and run `node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/balance/rotations.mjs` from the worktree root. The runner refuses to replace an existing registration. Database concurrency, access controls, command volume, runtime idle behavior, preview writes and the 50-character gate remain subject to the migration replay and local runtime verification.
