# Cloudiator 2.0 — shipped v3 balance verification

Base commit: `b77eeaa09d757c8c46014056011217738d8f84df`. Client-only, offline. No shipped game code changed.

Status: **PASS**. 1671 sampled rows; 1668 combat outcome rows: 1668 matched, 0 mismatched.
2784 distinct checked rows: 2784 matched, 0 mismatched; 19506/19506 checks matched. Zero-duration-limit requirement: 0 timeouts.

| Classification | Sampled rows | Matched | Mismatched | All checked rows | Matched | Mismatched |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| shipped-rule | 1657 | 1657 | 0 | 2770 | 2770 | 0 |
| diagnostic (proposal construction) | 14 | 14 | 0 | 14 | 14 | 0 |

| Section | Rows | Matched | Mismatched |
| --- | ---: | ---: | ---: |
| arenaMatrix | 540 | 540 | 0 |
| attributes | 216 | 216 | 0 |
| rarity | 36 | 36 | 0 |
| renown | 12 | 12 | 0 |
| renownClasses | 36 | 36 | 0 |
| precision | 42 | 42 | 0 |
| evenings | 9 | 9 | 0 |
| expeditions | 48 | 48 | 0 |
| dungeons | 729 | 729 | 0 |
| demotion | 3 | 3 | 0 |
| evening-renown | 3 | 3 | 0 |
| swing | 1080 | 1080 | 0 |
| leagues | 18 | 18 | 0 |
| boss-shape | 3 | 3 | 0 |
| prizes | 6 | 6 | 0 |
| rewards | 3 | 3 | 0 |

## Targets and method

- **mainRows:** No potions; upgrade absent (zero). Proposal labels, seeds and alternating duel order; humans first in expeditions; frozen entry dungeon builds.
- **roundSelection:** Round 7 final non-dungeon proposal; Round 10 fights/helpers/boss shape; legacy ROUND8_REWARDS final fixed boss pay; Round 11 room gear.
- **historicalControls:** Today/v2 rows are recorded comparison controls, not v3 targets. Matrix aliases (twoHanded/axe/axeSword/spearBow) share sampled arenaMatrix rows. Earlier rejected dungeon recipes are superseded by all 729 Round 10 cells.
- **earlierSections:** Critical-only Round 1 uses unchanged PvE sword bases. Diagnostic proposal constructions are reproduced on the shipped engine, not compared to the unmodified policy.
- **diagnostics:** 12 chance-only controls (including three zero-extra anchors) plus the B30/B90 minimum-bouts alternatives: 14 diagnostic rows. B60 uses the shipped rules. All other sampled and derived rows are classified shipped-rule.
- **criticalChanceAdapter:** Real v3 Balanced snapshots carry an offline criticalChance field computed by criticalProbability(control Precision, RULES_V3). A per-fighter Precision read selects that field without changing numeric Precision; a copied critical-chance rule projects the selected probability with zero extra Precision contribution. simulateBattle, hit chance, critical damage, health, timing, draw order and damage rounding are unchanged. No game source or retained constant is modified.
- **demotionAlternatives:** seasonDemotions receives RULES_V3 with only leagueDemotion.minimumBouts copied to the proposal alternative (30 or 90). The shipped retained value remains 60.
- **classlessExpeditions:** 36 live-class rows use planExpedition. 12 classless diagnostics use neutral makeFighter + shipped simulateBattle, with the planner recovery/order. requireRetained and deriveStats reject a neutral class in planExpedition; no domain files changed.
- **rewardExpectation:** Actual planner XP/gold and paid human participation; exact expected gear count, not sampled loot. Equality tolerance 1e-12 for reward means only.
- **d3:** Real arenaOutcomes on every sampled evening log; rating frozen at 1000 for both sides, summed changes. Rating is informational.

The 729 Round 10 cells also compare every fresh-boss outcome string, per-human entered/won counters, frozen boss/armor, room wins, durations, turns and attack totals. Swing retention is rebuilt from v3 attack counts against the recorded v2 controls. League checks use Option A; rejected Option B labels are not release targets.

## Named failures

None.

Full expected/actual outcome strings and first differing sample indices are in the JSON. For sample n, replace the last 0 in the row’s firstSeed with n.

## D3 — evening renown and rating

| Level | Evenings | Proposal renown | v3 renown | Proposal mean absolute rating move | v3 frozen rating move | Difference |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2000 | 8.868 | 8.868 | 9.144 | 9.144 | 0 |
| 5 | 2000 | 9.054 | 9.054 | 8.874 | 8.874 | 0 |
| 10 | 2000 | 8.896 | 8.896 | 8.784 | 8.784 | 0 |

Ratings are reported, without an acceptance band, under Global Constraints D3. Renown equality is required.

## Potion and forge information

Same L10 neutral Sword mirror, seeds and side order. One health potion carried for the bout, threshold 40%, heal 40% of maximum HP rounded by the shipped potion helper. Forge upgrades the catalog instance to +3 through the shipped forge/weapon builder. No acceptance band.

| Row | Wins / fights | Win rate | Weapon damage | Base damage | Potions used | Heal |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline | 939/2000 | 46.95% | 13 | 20.5 | 0 | 0 |
| one-health-potion | 1898/2000 | 94.90% | 13 | 20.5 | 1990 | 68 |
| forge-plus-3 | 1850/2000 | 92.50% | 22 | 29.5 | 0 | 0 |

## Boss shape and rewards

| Dungeon | Maximum pre-armor hit / entry HP | Limit |
| --- | ---: | ---: |
| wolf-den | 20.000000% | 30% |
| raider-stronghold | 20.555556% | 30% |
| troll-hall | 30.000000% | 30% |

| Dungeon | Human-runs | XP | Gold | Salvage | Expected gear | Room gear chance |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| wolf-den | 1134000 | 42.435982363315695 | 7.138351851851852 | 0.9853218694885362 | 0.2870643738977072 | 0.03 |
| raider-stronghold | 1134000 | 107.35765608465609 | 14.35721164021164 | 1.9285873015873016 | 0.3042874779541446 | 0.03 |
| troll-hall | 1134000 | 214.30444444444444 | 26.84042857142857 | 2.7905079365079364 | 0.3068412698412698 | 0.06 |

## Provenance and limits

The verifier writes source-manifest.json before dispatching the first sample and checks the hashes again before reporting. Evidence includes the saved verifier/test sources, row checkpoints, logs and all sampled outcomes. Baseline rows are the recorded proposal controls, not a new v2 run. No population forecast or new IID confidence claim is made.

The classless expedition orchestration is an explicit limitation: the shipped retained planner cannot consume neutral builds. These rows exercise the real fighter and battle engine under the shipped combat rules; live-class rows exercise the full planner. The separately labelled chance-only and demotion constructions reproduce the proposal diagnostics and do not change the rules the game ships.

Validation results are recorded in codex-evidence/balance-t18/checks.json and the accompanying logs. Evidence is local and must not be committed. The controller reruns sandbox-denied fixtures natively. No commit, install, network, Docker, database, Supabase CLI or production action was performed.

## SHA-256 before sampling

| Source | SHA-256 |
| --- | --- |
| AGENTS.md | `ddb809c86e37aeb795b9f457d7772e88f2182559f61a98768247fef8529df27a` |
| docs/balance/2026-11-16-2.0-proposal.json | `99fca43627785a506912b9023de9dbfb6154feb94644b14631efa5d60859fcef` |
| docs/balance/2026-11-16-2.0-proposal.md | `8614fd4e50d773ecb7b3a7e671ea8626be4f6f4443610f09b2fbcedcf88f3cb8` |
| docs/balance/2026-11-17-round-8.json | `b8185c8979d3178209d243ac37b67c5e6674c345cf620d9836048414720e731c` |
| docs/balance/2026-11-17-round-8.md | `706e98e0d96f09feeb5d8c75544eea459c6ec2a43e39b2bd0a220e8eb8a1a4ba` |
| package-lock.json | `6352faaf1ab04f9a4f98b6c78ff654b8b796e25f9ec7fad59e54aafc25801b35` |
| package.json | `89ce0e17c88d53f20037f2c5d426f0b54062699fb9f7599adcc0f41589bd10e8` |
| scripts/balance/proposal-combat.ts | `5f0aca9503dc2b9a344e1c2474d7428d34301ad45e47a3e787f5864d935ba795` |
| scripts/balance/proposal.ts | `c3bd4b3a2d0d592f4a394911032cdec51fc68823622e80e8d877a201e597cc26` |
| scripts/balance/round-eight-dungeons.ts | `bfc7568baa81ee162597aea32c64ae6c0b9ff06166b95811268430f093bf6619` |
| scripts/balance/round-eleven-rewards.ts | `fe0ec9bf9ae212a67da34eda336a5a5dcb29cf17aeed68acc3d46c11aad45a90` |
| scripts/balance/round-five-dungeons.ts | `043e5b195a57cd54ee4155769cb0a5e6fb79ed42a2586ea66dcfb7dfde5a0d2e` |
| scripts/balance/round-five-metrics.ts | `450c432a17d8005f9032f4901a0fcb61aa9be62b7166138f8732635313535b43` |
| scripts/balance/round-five-weapons.ts | `68d4e09010c34ab78ca0946101df853663d51902c63b852979085737a3f451b0` |
| scripts/balance/round-four-attributes.ts | `e1589f0563857b1b2223f3afe53cc6047bd8a77e8ce9201625431087d2843938` |
| scripts/balance/round-four-duel-expectation.ts | `a78d7c43807f04a96977616fe4e8b76182594e1f600fb83084af440cc62ecc95` |
| scripts/balance/round-four-dungeons.ts | `5f8032c12fb2722ae1bda6ed46803a8e538187d5b1604cdbcaf35209217cb43f` |
| scripts/balance/round-four-metrics.ts | `82723f24b5247361a6628de42d3b875bae95a82bb769fa28156c4babfa362830` |
| scripts/balance/round-four-weapons.ts | `9184947062def8b7c20cf223f4a98b6204d051abcefad011444a932235e35a32` |
| scripts/balance/round-nine-dungeons.ts | `e65368b8a9164f19e7cd3c812fb02e7d116ee09d591a869d063df9cc2bfa2d18` |
| scripts/balance/round-seven-dungeons.ts | `af2750f518a2850aa8a3ee8a06d0b5cb9e038924e5ca1860fdf3a5b47797a759` |
| scripts/balance/round-six-dungeons.ts | `f46b0d5a843cf305e13ec198641ebbaf5af8d4e996923b6aec44c7d7a4dc9ef6` |
| scripts/balance/round-ten-dungeons.ts | `3bd4839043bbf061e2e62b4052549aa78204bce263d6afe6e03277d0bdacd35a` |
| scripts/balance/round-three.ts | `adaef5b174eff35920c05ffaf1c550df1ac3c65df8b1eb78726ebde68be4e0af` |
| scripts/balance/round-two.ts | `b18bb8ab4ded6a0c691d91ded723c3d07332df0cba1f2bcc2609a5b2ee23d185` |
| scripts/balance/round4-tune-bosses.ts | `1c3b25a8714614589d4636ad16103c521f7c0514df74f9c32bfac8a7b91a476f` |
| scripts/balance/round4-tune-weapons.ts | `3959c7a2510495bb520cb3788d3ea8f4561d266298d4d12f67240469f0f20df5` |
| scripts/balance/round5-tune-dungeons.ts | `5a8b6239160cb57353322c4c727e999ce47fcb1d1edcbcd4abd77ac9e66f8eb4` |
| scripts/balance/round5-tune-weapons.ts | `8b1c2fe695f6da9f0017ef9559365d20a284e0af55b4be61fbe029fd8a53ce74` |
| scripts/balance/round6-tune-dungeons.ts | `2a38fb592f63a2bd0109a7f0e766af9fabe70021729404fdb14fc093ab1f5d65` |
| scripts/balance/round7-tune-dungeons.ts | `df8eabe6e72197734b746c887e6a86e5f91123ced4e0fa8d23465a90957852a5` |
| scripts/balance/round8-boss-rewards.ts | `c286c9d8c175673f8f6599759e62b97eaa0d1de82f2642893b9c3ed76ec31380` |
| scripts/balance/round8-tune-helpers.ts | `9cabff9be1f824e73c1428caae0023824ff156495119809461349dfe6cc49e8f` |
| scripts/balance/run-proposal.ts | `ea1e8788cd77643866d8577107654c6b121de27e490046ddcbf8be2a07ce5b57` |
| scripts/balance/run-round10.ts | `7142bbae0cedb51954d7ea9d0cbc47f669b1de49af5fbdb2c6a219f790bf5179` |
| scripts/balance/run-round9.ts | `fa7e28e9911b6b42f09787c0ecc028b786ed6c3f67f30e87a9508232902a8d3a` |
| scripts/balance/run-sims.ts | `54b9dca218bfb778298f29b645a6f64bfa1a5dd505aaf547ddf952c381018a46` |
| scripts/balance/sims.ts | `51054be6df6257576faeec5c15231ebed8d94353e460727e61323d4f878aba62` |
| scripts/balance/verify-v3.ts | `25b503b13191a9b4a3cd99dd59faac10989e89df601652b78aad2aac36b86a7f` |
| scripts/balance/write-round10-report.ts | `85b45d027745823a3c8e93da757bf5e573d2e5a8bac5693efd23f5d65c70f5c9` |
| scripts/balance/write-round11-report.ts | `15f8a2871b405e4699b8748fc69a02e6c44b1cc971dfc0006675b80b89a24684` |
| scripts/balance/write-round8-report.ts | `e991a9bbf3a16b8f780be5c7481f4784465455899061813a68cbb83e1ba97b29` |
| scripts/balance/write-round9-report.ts | `880d96d3bbda2ffa6965f52c610f043c84831bd28bee295c028b6958e3278aea` |
| supabase/functions/_shared/contracts/commands.ts | `6c842b3eb7af2d84fd02a84895033ed7c332d127cb7838730ab4864c9a2e9d67` |
| supabase/functions/_shared/contracts/events.ts | `38c578f14cb78b65af31d25edb26c389d3ee68dd3f3330e8d073ea455326d14b` |
| supabase/functions/_shared/contracts/reads.ts | `6b8af4ba5aa7c35323fa6aca755ad7ceeaf13cd3c939fe5c38f060621b54ea62` |
| supabase/functions/_shared/domain/appearance.ts | `8b4409445c323a41d71902041b27d95b27411ea290c4bcfc26aec213fe643e00` |
| supabase/functions/_shared/domain/arena-weapons.ts | `22b7acb0096a48bc5a3f0a37d4ed59785769e35f248a01253df6b020d20afb3d` |
| supabase/functions/_shared/domain/arena.ts | `fcdb353ac9223641608bf655cdd5864144aceea6858c877083d8b7f3d43f6018` |
| supabase/functions/_shared/domain/bots.ts | `23c9c18bed1a23a40e12bcfd583bd8bb2fdabbd51cd9914c584b9af09ea1f3cd` |
| supabase/functions/_shared/domain/build.ts | `ac977acab5ca1a5a7bb514946db2b95a63a94ad4a3a72aafe788dc0899203598` |
| supabase/functions/_shared/domain/catalog-v1.ts | `732e722937dfc04e670f68555efdd4976df9a6fe8b85e39a2a8049bc61e4303c` |
| supabase/functions/_shared/domain/clock.ts | `6a749a9b83b5f82dca367245254276178d271f7b3bcdae837bd516c6d9868f2e` |
| supabase/functions/_shared/domain/combat-math.ts | `c996c8adbc001af124525bff1c81fd21b85601957467fe76b9f030032e925422` |
| supabase/functions/_shared/domain/combat.ts | `c1797c858eecc22ab3abfa5744c658f78762cb103ded6410284b7bb2c9e24ec0` |
| supabase/functions/_shared/domain/daily-reward.ts | `35d7e247282c5e0de39dbb52e625be0f5e67b83e98f9b6a6eb959d6f4c61bbed` |
| supabase/functions/_shared/domain/dungeon-grouping.ts | `2a7b978175ce7b60827bb26416968800e8b1cdc09ccc2d54c49041173064a0a2` |
| supabase/functions/_shared/domain/dungeon.ts | `37b4c907268e3e2a82d975e1de722bf8fcab4b9eb871ac43fd3c8865e6ee0d94` |
| supabase/functions/_shared/domain/economy.ts | `991688ee90e5275a605ec0d34e6dac73bc4f4247576c7c97c010e7ff73501d9c` |
| supabase/functions/_shared/domain/expedition.ts | `87fc0b1b158e41f53528be3ab254a7578b920ec063d76e9e3e5aff9155befe29` |
| supabase/functions/_shared/domain/feedback.ts | `7b548265d38aac0402452901b68b7faff83b9038a46764ae98d036b3b4b6621b` |
| supabase/functions/_shared/domain/forge.ts | `f404d87a953c10fe2279354115aed288f2bb98abaddbbb8d4b50f027277059ef` |
| supabase/functions/_shared/domain/inventory.ts | `43d3983d5ae2dcf6e67bc7ae76a7f22abb1c5a7c0dc6e3cc6642baba3edf6b28` |
| supabase/functions/_shared/domain/league-demotion.ts | `2f0921a00fef017d705881ef5eeda5079da9159e89ef2462bb729936d7204385` |
| supabase/functions/_shared/domain/leagues.ts | `7c54c4a984c388f1506160ebb2b2ad0adff07cdf591f67700cc4015bf460205e` |
| supabase/functions/_shared/domain/party-combat.ts | `3adcbe527de360f65feddc3f3a1653b5bdf7638f515a1247a022b7b36cd6e9ad` |
| supabase/functions/_shared/domain/potions.ts | `996acf11603a71b466582f707b3680e8c8b75d99af024d4d583a92a1c4d966a8` |
| supabase/functions/_shared/domain/random.ts | `7eae8f756e1860cce6d3a201c269a1bb45267f5f167c5c6a606effc53996fb7c` |
| supabase/functions/_shared/domain/rules-v1.ts | `c8cf202d6fdec615a4277625b661e605017b95076c77369f07e5d4c4f9b7b2a0` |
| supabase/functions/_shared/domain/rules-v2.ts | `d7454a5edb02b988fd4923f26c665129989c01c1eae33a357522afd749495b2f` |
| supabase/functions/_shared/domain/rules-v3.ts | `90406e041e5bc4f21b537e49a50fc84df22f466757bef63af93c12e9850f59f9` |
| supabase/functions/_shared/domain/rules.ts | `571bcc27ece13ecf9b2a2e0e4c0e85a49b316fe6a9d6a829d6ae6436bb17d1f4` |
| supabase/functions/_shared/domain/schedule-choice.ts | `4c020e6e4efad3a88fa111fda622fe9fbd05f5c6565472e40751ea1728600f73` |
| supabase/functions/_shared/domain/season.ts | `edb14e50e64213ae5237bd5f897a5bfa461192763d0f59a657d15c4da65d94cc` |
| supabase/functions/_shared/domain/stats.ts | `43487defaf94e314f5ad0e9dd9d4d42708615cd4a8ce9afaf12cccea87ec3ef9` |
| supabase/functions/_shared/domain/titles.ts | `56fd50796586a4b3b430c3ce72f0c6889de3916c3da1f63229e1b9d2d7a7f380` |
| supabase/functions/_shared/domain/tournament-slot.ts | `4dc83d4d3cc8d7a0bb878a554d79cc0e16e5859c1429e05ea31d86bcc0e59855` |
| supabase/functions/_shared/domain/tournament.ts | `58a266a9cdcf0e1c7ea3f06f2d29113f605a0ad459ea8df00356eecb195284b0` |
| supabase/functions/_shared/domain/types.ts | `189be9a96a554a0270376abd1aa4ae07d02d0e2e2131a03fc05bd35ab760b8d6` |
| tests/features/balance-verify-v3.test.ts | `7e1ce1897a27448e1f38f44d9dfa6127310b74786776497a750bfcd3a0b01392` |
| tsconfig.json | `b569110deeb3faa8ec8a36d8e8d097179e9be61e72290649fb17500ff9fb6bb5` |
| vitest.config.ts | `809594a4089e573f617f41560896e29161fec9a79ad68b5febee92ca8183110d` |

## Diagnostic (proposal construction) rows

These fourteen rows reproduce the full diagnostic families, including the three zero-extra chance anchors and the non-failing B90 alternative. They do not alter the rules the game ships.

| Row | Proposal value | Actual value |
| --- | ---: | ---: |
| precision/sim-precision-chance-L1-P0 (criticalChance 0.0305) | 1041/2000 wins | 1041/2000 wins |
| precision/sim-precision-chance-L1-P10 (criticalChance 0.0455) | 1059/2000 wins | 1059/2000 wins |
| precision/sim-precision-chance-L1-P20 (criticalChance 0.0605) | 1069/2000 wins | 1069/2000 wins |
| precision/sim-precision-chance-L1-P40 (criticalChance 0.09050000000000001) | 1115/2000 wins | 1115/2000 wins |
| precision/sim-precision-chance-L5-P0 (criticalChance 0.036500000000000005) | 983/2000 wins | 983/2000 wins |
| precision/sim-precision-chance-L5-P10 (criticalChance 0.051500000000000004) | 1037/2000 wins | 1037/2000 wins |
| precision/sim-precision-chance-L5-P20 (criticalChance 0.0665) | 1032/2000 wins | 1032/2000 wins |
| precision/sim-precision-chance-L5-P40 (criticalChance 0.0965) | 1152/2000 wins | 1152/2000 wins |
| precision/sim-precision-chance-L10-P0 (criticalChance 0.042499999999999996) | 1032/2000 wins | 1032/2000 wins |
| precision/sim-precision-chance-L10-P10 (criticalChance 0.057499999999999996) | 1021/2000 wins | 1021/2000 wins |
| precision/sim-precision-chance-L10-P20 (criticalChance 0.0725) | 1083/2000 wins | 1083/2000 wins |
| precision/sim-precision-chance-L10-P40 (criticalChance 0.10250000000000001) | 1153/2000 wins | 1153/2000 wins |
| demotion/B30 (minimum 30 bouts) | 8.281 demotions/season | 8.281 demotions/season |
| demotion/B90 (minimum 90 bouts) | 9.6805 demotions/season | 9.6805 demotions/season |

## Final validation

- Focused: **20/20** tests passed; full: **3638/3638** tests in **238** files passed.
- `npm run typecheck` passed, including **4/4** Edge tests. No sandbox-denied loopback or junction fixtures.
- TDD red run reproduced the nine ignored chance controls and B30 (10 failures). The green run also checks that Balanced numeric snapshots, accuracy and critical damage are unchanged, the opponent keeps its own chance, and the retained minimum remains 60.
- Independent declared-recipe input audit: **1,782/1,782** snapshots matched. All **324/324** proposed weapon alias references match the sampled matrix.
- The saved closure reader checks the finalized report pair, archived source hashes, every outcome string, diagnostic construction values, classification counts and unchanged base commit. Its output is **codex-evidence/balance-t18/fix-round-1/closure-audit.json**.
- Commands and log hashes: **codex-evidence/balance-t18/fix-round-1/checks.json**. The prior run is preserved under **codex-evidence/balance-t18/run-02**; this fresh run is under **codex-evidence/balance-t18/fix-round-1/run**.
- No shipped game code, retained rule constant, other worktree, production resource, browser or network was changed or accessed. No commit was made.
