# Skins and dyes for Claude · 16 Dec 2026

[Manifest](../../../public/assets/manifest.json) · [Working draw order and palette swap](../../../assets/source/tools/skin-review.mjs) · [Approved preview](references/2026-12-15-skins-and-dyes.html)

## Lookup

Use `g = manifest.actors.gladiator`. Both bodies share 71 suffixes. Append `/<action>/<se|ne>/<index>` to each layer, copy the body pivot and mirror for SW/NW. Resolve images through `manifest.atlases`. All 42 new shop images use `icons` and the record’s `icon` key.

- Keep [gear lookup](2026-12-16-gear-art-handoff.md) via `g.gear.templates[id.split(':')[0]]` on `looks`, with `manifest.equipmentLayers` on `gladiators` as fallback. Equipment still determines hands, attack and timing.
- `g.weaponSkins.items[<theme>-<kind>]` gives `name, theme, kind, hands, layer, icon`. Cross `firebird|frostglass|wildthorn` with `sword|axe|spear|bow`. Use matching kinds only. Layer and icon are `skin-<theme>-<kind>`. Skins retain their palette. Preview weapon dye on the regular weapon.
- **Codex choice.** `weaponSkins.atlas`, `skinEquipment.atlas` and `dyes.boots.atlas` share `pets` (3584×3584). Original pet coordinates and both `looks` files are intact.

## Dyes

Use `d = g.dyes`. `d.palettes[lowercaseName]` gives `name, swatch, icon, colors`. Icons are `dye-<id>`. `d.packs[metals|royal|nature|night-and-day]` gives the ordered `dyes`, name and `dye-pack-<id>` icon.

1. Select the final layer. `d.layers[layer].target` chooses armor (head, body, boots, shield) or weapon independently. Original skips swapping. **Codex choice.** Draw `d.boots.templates['light-boots'|'heavy-boots']` (`dye-boots-light|heavy`) over generic shins only with dyed boots. Original keeps the null mappings.
2. Load `d.details` (`ui/dye-details.json`). On the unflipped 64×64 crop, read `d.layers[layer].colors['#rrggbb']` once per opaque pixel. Override with `details[fullFrameKey][role]` wherever its offsets include `64*y+x`. Missing roles and `keep` preserve the source. Otherwise write `palette.colors[role]` (plate `hmdk`, fabric `abcf`, trim `ytn`). Skip cloth tint on dyed accent and crest. Then mirror and scale.

## Costume eyes

Use `e = g.skinEquipment` only on costumes. Gate weapon and shield separately. Two hands always suppress the shield. Read `e.poses[suffix].weapon|bow|shield` for `back|front|hide`. Sleep hides both and restores hair.

- Use `e.replacements[baseLayer]` (`costume-<baseLayer>`) when present. Otherwise retain the selected layer and atlas. Immediately after a generic weapon draw `e.grips[baseLayer]` (`grip-hand|grip-bow`) with skin tint.
- Draw back shield, back weapon, body, costume, hair and `g.skinHeads` as applicable. Then front shield or bow, restore `e.sleeves[skinId]` (`sleeve-<skinId>`) over either, then front non-bow weapon and `held`.
- **Codex choice.** With weapon visible, use `e.armed['yule-night-watch'][male|female]` (`belt-yule-night-watch` or `belt-yule-night-watch-female`) and its `sleeve` (`sleeve-yule-night-watch-belt`). The lantern moves to the hip to free the hand.

## Pets and fitting room

`manifest.pets[].coats[lowercaseColor]` gives `name, swatch, layer, icon`. Use `coat-<petId>-<color>` as icon and animation prefix on `pets`, then `/<idle|walk|sit>/<se|ne>` and frame index. Original uses `pet-<petId>`. All 15 current coats ship. The 2.1 coats stay in the preview.

**Codex choice.** `manifest.fittingRoom` uses `closeups`. Its `hall` and `camp` are palette-adapted 168×128 `fitting-hall` and `fitting-camp`. Center-crop `expedition.byLevel[level]` from x=76 on the seven existing 320×128 scenes.

[Sheets](../../operations/art-review/skins/) · `node assets/source/tools/review-sheets.mjs --skins [dir]` writes `skins-{weapons,dyes,coats,costumes,poses,icons,room,christmas}-{1x,4x}.png`. All eight pairs match exactly. Build check passed for 73 files and offline Vitest passed 203/203.

**Claude owns** runtime loading and rendering, menus and eyes, ownership, payments, browser tests, release notes, commits and release.
