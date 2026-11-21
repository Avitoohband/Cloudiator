# Round11 final read-only review

Worktree C:/Avi/Studies/Projects/Cloudiator/design-d, codex/2.0-balance, base/HEADb9dab6a806f783d7394298529b45cec9dbc3848d. User forbids commits: review UNCOMMITTED new files/diff, not empty BASE..HEAD. No edits, caches/test runs, Git writes, network/install/Docker/database, other worktrees or subagents. Do not write review files; send findings back.

Binding latest user: only change original balance report+JSON, scripts/balance and tests. NO ROADMAP/ideas/Future Updates changes; team lead records decisions elsewhere. All new evidence is under scripts/balance/round11-evidence, old .superpowers untouched. Keep Round10 approved fights, helpers, XP/gold/salvage and boss gear100% fixed. Add dungeon-only gear chance per human won room to reach expected gear per run±10% of today's(W.2896/R.2963/T.2962). Use existing room gear pool; if none, the dungeon's existing chest pool at its level. Chance>1 impossible; report inability if needed. Report Round11(final), JSON/tests, focused/full suite, no commits.

Files:
- scripts/balance/round-eleven-rewards.ts: extra gear expectation, nearest whole-percent grid selection using exactBigInt, cap/shortfall, real dungeonChestLoot pool reuse filtered to gear. No room salvage/other pay. Retains salvage-only/overlevel eligibility.
- scripts/balance/write-round11-report.ts: data reader/reporter; reuses committed Round10 raw2k evidence, preserves history, no combat resampling.
- tests/features/balance-round11.test.ts:6 tests, room paid-win weighting/partial clears, exact grid/tie, cap-impossibility,6000 deterministic pool parity draws/no renown or salvage, eligibility/bounds, report/all4bands.
- Modified docs/balance/2026-11-16-2.0-proposal.md/.json only (new top Round11, currentRound11, round11 data).

Declared before pricing in progress.md: nearest-to-today whole-percent chance inside band; ties smaller. Latest user did not require minimum new room spend, unlike the prior integer boss-reward fit. Selected room chances3/3/6%. Keeping the minimum older boss rewards, expected gear now .28706437/.30428748/.30684127, shares99.1086/102.6926/103.5968% of today. Every XP/gold/salvage expectation exactly equals Round10 after values. All4bands pass. Chance cap unused.

Pool semantics: v2 rooms contain no gear pool. Existing dungeon chest level-resolver produces tiers1/5/10 at entry3/7/12 (no tier3/7 catalog items exist). Follow the resolved pool if downstream items plan changes it, rather than hardcoding a new pool. Reuse actual dungeonChestLoot rarity/filter/sorting, discard its salvage grant. Tests compare2000 seeds/dungeon and ensure no renown gear; preserve eligibility when salvageOnly=true. Each human who entered a won room gets an independent roll, including death in that win, no later roll after an earlier casualty. Separate frozen room-loot stream preserves combat/boss RNG.

Inputs: main report round10.results has243 builds x2000 runs/phase/dungeon,567 seats=1134000 human-runs. ExpectedGear=(paidBossWins+paidRoomWins*roomChance)/N, not mean scenarios; proposed paidRoomWins/N=3 exactly. No new fights: changes only loot and all combat sources remain fixed. Historical round10 has all raw outcomes/Wilson bounds/counters. New round11 records derived means, pool metadata, code hashes and references that fixed data. No fake IID CI over correlated seats.

Evidence: progress.md includes rulings, red/green logs, initial/current prehashed reader manifests, source .txt snapshots (not .ts, so compiler won't ingest archives), verification.json (focused78/78, full3248/3248 across204 files, tsc0). Full suite npm offline +existing process-only exact-checkout Git safe.directory/US locale preload, no global edits. audit.mjs is saved/prehashed and being run: independently enumerates303 grid points, checks all4bands, fixed history/fight hashes and untouched plan docs. Read-only calculations allowed; no full-suite rerun needed.

Review focus: paid room participation not room entry or boss victory, XP/gold/salvage unchanged, pool level/eligibility/no unintended salvage, boss100% preserved, exact mean/grid/cap logic, source/history consistency, strict allowed scope and no plan-doc edits. Task3/domain implementation is outside this offline proposal; do not demand live writes.

Use requesting-code-review/code-reviewer.md output: strengths, Critical/Important/Minor findings with file:line graded by effect, Declined to judge list, readiness. Owner decisions and branch scope override older instructions to edit3plan docs.
