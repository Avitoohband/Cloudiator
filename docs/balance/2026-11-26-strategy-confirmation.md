# Troll Hall strategy confirmation

**PASS**

The light-armored Offensive Berserker, Guardian and Duelist enter at the required level with standard gear and no potions or forge upgrades. Each panel compares 10,000 fresh seeds against the pre-strategy v3 planner.

| Panel | Seeds | v3 salvage per human | Hardest hitter salvage per human | Observed drift | Paired 95% CI | Default parity mismatches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| primary | 10,000 | 1.3772 | 1.3706 | -0.48% | -4.34% to 3.38% | 0 |
| holdout | 10,000 | 1.3662 | 1.3508 | -1.13% | -4.80% to 2.55% | 0 |

The 5% cap applies to the absolute observed drift in each panel. The paired interval estimates uncertainty in the ratio of means and preserves the seed pairing.

Seed ranges and source hashes were registered before either panel ran. Both manifests, independently loaded source snapshots and the hashed raw samples are in `.superpowers/strategy-confirmation-evidence`.
