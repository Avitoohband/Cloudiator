# Meadow camp · 20 December 2026

Avi approved the [clickable Meadow mockup](references/2026-12-20-meadow-camp.html). Plan it for the next [2.0.4 batch](../../ROADMAP.md) after Part 3, so the current menu and schedule work can finish independently. See [idea 223](2026-10-29-next-patch-ideas.md). Keep `meadow-camp` in the [Future Updates draft](../../game-info/future-updates.draft.json) when retiring Part 3 entries. Add the release note and update the Wiki when the art ships.

## Approved look

Open the HTML offline. Compare **Current**, **Courtyard** and **Meadow** at the same zoom. Use **Training** and **Quarters** for details. Courtyard felt crowded and too modern. Meadow brings back the calm of the old camp.

- Put a timber palisade along the far edge and low wooden rails in front. Leave stretches of grass and dirt paths between the tents, market and training yard. Thin out flags, torches and groups of trees.
- Keep the approved Arena and building designs. Use timber cots, linen and teal or crimson woven blankets that cover sleeping gladiators’ legs. Give straw dummies timber stands and leather targets. Line up each practice strike with its target.
- Keep the game's roster, gear, skins, emotes, schedules and camera controls. The comparison toolbar, sample fighters and staged routines belong to the preview.

## Integration notes for Claude

Checked against `claude/2.0` at `daf75931` and the separate schedule art at `06146c0b`. Start from the merged Part 3 code. Work from `assets/source/generators/maps.mjs` and `props.mjs`, then regenerate with `assets/source/build-assets.mjs` and verify with `--check`. Coordinate draw order and actor positions with `src/game/camp-scene.ts`. The HTML embeds the artwork. Editable preview sources are also in the shared checkout at `.superpowers/design/camp-meadow/`.

- The preview stages seven sleepers on eight cots. Preserve **all 12** walkable two-tile beds, head anchors, both sleep frames and clear aisles. Keep all 26 rest, 16 training, 34 Arena, 11 merchant and four gate stations.
- Test the revised layout in `camp-beds.test.ts` and `camp-scenery.test.ts`. Check seasonal props, NPC posts and patrols, spectators, gate access and shop interactions.
- Review daylight and night at 1280 × 720 and 360 px wide. Check zoom, drag, pinch, keyboard, reduced motion and **Find my gladiator** from the new menus. Confirm the selected fighter stays visible and reachable.
