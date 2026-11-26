# Cloudiator 2.0 strategy balance gate

**BALANCE GATE BLOCKED**

This is the original 2,000-seed screening result. Claude’s 2026-11-26 ruling uses the larger registered follow-up for the implementation decision. Both 10,000-seed panels passed, and the original selector proceeds. [Confirmation](2026-11-26-strategy-confirmation.md)

V3 baseline `4f49d5b`. Each row uses 2,000 fixed seeds, paired against an independently loaded copy of the checked-in v3 dungeon planner. Both the unstamped recipe and explicit Lowest health compared byte for byte against that copy, including replay events and settled loot in the plan.

Source and seed manifests and raw samples are in `.superpowers/strategy-sim-evidence`. The JSON report records paired 95% intervals, exact win strings, room survival, bottom-decile remaining HP, upper-tail incoming damage before the first kill, and results for each measured cohort.

| Dungeon and cohort | Phase | Target priority | V3 boss clears | Candidate boss clears | Boss delta (pp) | XP | Gold | Salvage | Expected gear |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| troll-hall, offensive/offensive/offensive, light/light/light | Primary | hardest-hitter | 5.30% | 4.80% | -0.50 | -3.45% | -3.21% | -9.43% | -2.15% |
| troll-hall, offensive/offensive/offensive, light/light/light | Primary | fastest-attacker | 5.30% | 5.30% | 0.00 | 0.00% | 0.00% | 0.00% | 0.00% |
| troll-hall, offensive/offensive/offensive, light/light/light | Primary | mixed | 5.30% | 4.65% | -0.65 | -4.49% | -4.18% | -12.26% | -2.79% |
| troll-hall, offensive/offensive/offensive, light/light/light | Holdout | hardest-hitter | 5.85% | 5.50% | -0.35 | -2.33% | -2.17% | -5.98% | -1.47% |
| troll-hall, offensive/offensive/offensive, light/light/light | Holdout | fastest-attacker | 5.85% | 5.85% | 0.00 | 0.00% | 0.00% | 0.00% | 0.00% |
| troll-hall, offensive/offensive/offensive, light/light/light | Holdout | mixed | 5.85% | 5.40% | -0.45 | -2.99% | -2.79% | -7.69% | -1.89% |

Exact default and historical parity mismatches recorded across 4000 seed pairs: 0.

## Gate findings

- sim-r4-berserker-guardian-duelist-offensive-offensive-offensive-light-troll-hall-reference: hardest-hitter: salvage drift exceeds 5% relative
- sim-r4-berserker-guardian-duelist-offensive-offensive-offensive-light-troll-hall-reference-holdout: hardest-hitter: salvage drift exceeds 5% relative

## Remaining scope

- 800 remaining primary dungeon cells, tactical/preparation checks and the full original v3 arena/expedition verifier were stopped at the first failed hard gate.
- The battle-plan SQL, Edge wiring, editor, database and browser integration require a revised balance decision.
