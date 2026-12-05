# Final review fix report (2.0.2)

## F1 payments runbook
docs/operations/payments.md ("Christmas skins each December"): "before 1 December" now applies from 2027; new subsection "First year (2026)" with the four Release steps (stage with start a few minutes ahead to 2027-01-01T00:00:00Z, publish after client + live checkout on Avi's go, unpause, read back) and a note that opening late shortens the 2026 sale; yearly steps retitled "Each year from 2027".

## F2 out of reach line
- src/features/season-pass/season-pass-text.ts: `reachableMilestones` also returns `outOfReach` (same arithmetic, `requiredDays > claimed + remainingDays`, not earned); new `outOfReachLine(pass)` gives `Out of reach now: Ember hound (day 21), Christmas deer (day 25).` or null.
- src/features/season-pass/SeasonPassShop.tsx: Buy dialog shows the line after the existing reach line.
- Tests: tests/features/season-pass.test.ts `late_buyer_sees_out_of_reach_rewards` (RED: "outOfReachLine is not a function", log final-red.log; GREEN after); tests/features/supporter-shop-tabs.test.ts and tests/browser/supporter-featured.spec.ts extended.
- GREEN: `npx vitest run` season-pass, supporter-shop-tabs, static, game-info tests: 7 files, 114 passed. `npm run typecheck`: passed (Edge tests 6 passed).
- Browser: supporter-featured + season-pass specs, `--workers=1`, private config, both projects: 52 passed, 4 skipped.

## W1
wiki-2.0.2-pending.md Limited-time offers: now "A skin you buy stays yours after the sale ends." (in stage c).

## W2 Wiki stages
wiki-2.0.2-pending.md split into Stage (a) release, (b) Winter pass published, (c) Christmas event published. (a): day plans, Merchant Shop, Featured (generic wording), Daily reward, friends, supporter shop + skins topics, tighter wording. (b): Season pass topic, Winter pass rewards, Christmas deer, Featured adds Season pass, Limited-time offers (Winter pass). (c): Christmas skins, Featured and Limited-time offers restated in full, Christmas skins mention. Only the wording of Featured/Limited-time offers/Skins last sentence was split across stages; everything else verbatim. Future Updates: `christmas-deer` removal moved to stage (b) with `season-pass`.
Measurements (script final-wiki-stages-measure.mjs): draft 23 topics/21,524 B; (a) 24/23,144; (b) 25/24,322; (c) 25/24,815. All within 40 topics / 40,000 bytes.

F1 follow-up: the 2026 steps now publish before the start (publish_cosmetic_event refuses once the start has passed, 55000); re-stage with a later start if it passes.
Commit: docs(payments): the 2026 Christmas event is published before its start (2.0.2).
