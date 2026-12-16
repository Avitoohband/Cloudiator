# Level 15–30 gear on the gladiator · Patch 2.0.3

Avi chose the [clickable preview](references/2026-12-15-gear-progression.html) for the next patch on 15 December 2026. This moves [idea 194](2026-10-29-next-patch-ideas.md) from 2.1 to [2.0.3](../../ROADMAP.md). The art is approved. Animation and integration are pending.

## What players see

The item you wear determines its appearance. A level 30 gladiator who wears the level 27 Skychain Helm keeps its blue plume even in gold Summit Plate. Switching boots changes only the feet. Each row covers six existing pieces, including a choice of two weapons.

| Level | Set | Distinguishing details | One hand and shield | Two hands |
| --- | --- | --- | --- | --- |
| 15 | Slatewater Ford | Reed plumes and short river cloak | Slatewater Axe and Ford Buckler | Reedstring Bow |
| 17 | Siltgate Cistern | Verdigris ribs and fluted helm | Siltgate Blade and Sluice Shield | Canal Pike |
| 20 | Cinderstep Pass | Ember hood and split flame-cut coat | Cinderstep Axe and Ashwood Shield | Embercord Bow |
| 22 | Ashvault Foundry | Riveted black plate and glowing seams | Bellows Blade and Clinker Shield | Ashvault Spear |
| 25 | Stormglass Ridge | Glass fins and faceted shoulder guard | Stormglass Axe and Stormglass Shield | Ridgewire Bow |
| 27 | Skychain Bastion | Split blue plume, linked steel and Chainstep Boots | Chainward Blade and Bastion Shield | Skychain Spear |
| 30 | Sunbreak Summit | Ivory wings, sunrise crest and red mantle | Sunbreak Blade and Summit Shield | Horizon Bow |

## Handoff for Claude

Checked against `claude/2.0` at `93a169cd`. The preview opens offline and contains the individual transparent layers in each kit. **All tiers** shows the progression. **Try gear** mixes pieces. The controls and the level 10 comparison are design aids only. The local pose source is `.superpowers/design/2026-12-15-gear-progression/art.mjs` in the design worktree.

- [x] Start with a failing test for the same piece in camp and in a replay. Camp can supply a template such as `skychain-helm` while a replay can supply `skychain-helm:27:rare`. Map all 42 templates in [the catalog](../../../supabase/functions/_shared/domain/catalog-v2.ts) to their art across all rarities. Preserve the generic silhouettes for older records.
- [x] Adapt the approved layers to the [gladiator rig](../../../assets/source/generators/gladiator.mjs) and [actor renderer](../../../src/game/actors.ts). Verify movement, attack poses, both body types, visible boots and mixed outfits. A bow or spear hides the shield. Keep the existing sleep and cosmetic skin rules.
- [x] Check the camp, portraits, Showoff card and battle replays at native scale on desktop and a 360 px phone. Compare levels 27 and 30 with both weapon options. Check that switching a single piece leaves the rest intact.
- [x] When built, update the changelog and feature list (16 Dec: CHANGELOG 2.0.4, ROADMAP, idea 194; Wiki line staged in `docs/game-info/wiki-2.0.4-pending.md`). At release, move the `gear-looks` draft entry to the Wiki. Leave the separate 2.1 entry for additional armor and weapons in Future Updates. Built 2026-12-16 on `claude/2.0.3-gear-looks` (tests, browser checks at 1280x720 and 360 px incl. both bodies and levels 27/30 with spear and bow), merged into claude/2.0 for 2.0.4.

This changes appearance only. Keep Claude’s level 30 balance changes (idea 195) intact. Avi also approved [weapon skins, gear dyes and pet dyes](2026-12-15-skins-and-dyes-design.md) for 2.0.3 on 15 December. Keep the base gear identifiable when cosmetics are off. Additional items (idea 174) and Forge upgrades (idea 201) stay in 2.1.
