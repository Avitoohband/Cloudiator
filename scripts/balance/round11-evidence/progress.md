# Round11 execution record

Base b9dab6a806f783d7394298529b45cec9dbc3848d, codex/2.0-balance, design-d. User scope ONLY original balance report+JSON, scripts/balance and tests. No ROADMAP/ideas/Future Updates edits; team lead owns those on another branch. New evidence lives under scripts/balance/round11-evidence; leave old .superpowers untouched. No network, installs, Docker/database, other worktrees or commits.

Task: keep Round10 approved fights and boss rewards (gear100%) fixed. Add dungeon-only gear chance per human participant's won room, from existing room gear pool or existing dungeon chest pool if none. Re-verify XP/gold/salvage/gear per-run90-110% of today. Cap room chance1, explicitly report inability to reach band if applicable.

Ruling: Reuse committed Round10's243x2000 baseline/proposal rows per dungeon — gear awards cannot affect combat and the report already retains paid participation counters — no new independent fight samples are claimed. Hash base record and new pricing/pool code before calculations, retain source and results.
Ruling: Choose nearest-to-today mean on whole-percent chance steps, tie to lower chance, among points inside90-110% — user wants the average restored and did not require a new minimum-spend rule — whole percents preserve the existing two-decimal probability convention. Keep original integer payouts unchanged.
Ruling: Existing v2 rooms have no gear pool — use the dungeon's existing chest resolver at its entry level, presently tiers1/5/10 for entry3/7/12 — do not invent nonexistent tier3/7 catalog items. Follow the resolved chest pool if a downstream catalog updates it.
Ruling: Room loot credits everyone who entered a won room, including a participant who died in that win; earlier casualties get no later-room roll — match existing paid-fight semantics — no boss victory/survival prerequisite for room loot.

Verification plan: TDD affine room-pay/seat-weighting, nearest-grid/cap/failure cases, real chest-pool parity and no salvage/renown grants; final report consistency. Focused suite, full npm test, local tsc, saved/prehashed audit, fresh final read-only review. Preserve historical Round10 records and all non-dungeon numbers.
Complete: room3/3/6%, boss100% fixed. Gear per run .28706437/.30428748/.30684127, ratios99.1086/102.6926/103.5968%. XP/gold/salvage exactlyRound10. No cap shortfalls. Old fight/paid-count evidence reused, no new combat samples.
TDD RED/GREEN recorded for pool/weighting/grid/cap/eligibility/report. Focused78/78(5files), full3248/3248(204files), tsc0. Saved+prehashed audit PASS:303 exact grid points,125 current/prior source hashes, all4bands, history/fights preserved, plan docs binary-identical toHEAD.
Final review: fresh-context round11_final_review(gpt-6-astra/high) found no Critical/Important/Minor issues. Ready as offline proposal; no fix pass. Review retained in final-review.md.
Final: Ruling: live settlement/persistence/RNG implementation deferred — user authorized offline balance changes only — this proposal is no deployment proof.
Final: Ruling: future catalog/room-pool behavior is a downstream resolver binding — current v2 fallback and eligibility tested — future pools must retain the documented dungeon-level resolution.
Final: Ruling: no live-population earnings forecast — fixed committed build/seat mix only — real usage can differ.
Final: Ruling: review relied on saved execution evidence and independent read-only calculations — full tests/audit already executed and hashed — reviewer did not duplicate expensive runs or claim witnessed pre-execution timing.
Final: Ruling: no chronology claim for preexisting untracked .superpowers contents — no initial inventory in this review — this task directed no writes there (read-only locale preload only); every explicit new write is under permitted report/scripts/tests paths.
Handoff complete, all files uncommitted. No plan-doc edits, network/install, Docker/database, other-worktree writes or commits. Evidence retained under allowed scripts/balance path.
