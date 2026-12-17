# Gear art for Claude · 16 Dec 2026

**Ready.** The [approved sets](2026-12-15-gear-progression-design.md) have 42 independent layers × 71 frames, shared by both bodies. The 14 weapons, seven shields and seven boot pairs match the preview at `idle/se/0` pixel for pixel.

## Lookup and drawing

- Read `manifest.actors.gladiator.gear` in [manifest.json](../../../public/assets/manifest.json). For a camp or replay ID use `gear.templates[id.split(':')[0]]`. Each record has `layer`, `level`, `kind`, `slot` and `hands`. All rarities share one record. Keep `equipmentLayers` and direct generic layer IDs as fallback for older records and levels 1/5/10.
- **Codex choice.** These cells share the existing `looks` atlas with the banners to keep both pages below 4096 px. Use `gear.atlas` and `manifest.atlases.looks` (3520×3520, `ui/looks.json`). Keep the base layers on `gladiators`. Use the manifest image paths.
- Each layer is `gear-<template-id>`. Use `<layer>/<action>/<se|ne>/<index>` and the body frame’s pivot and flip. For example, `skychain-helm:27:rare` gives `gear-skychain-helm/walk/ne/3` on the fourth NE walk frame. SW/NW mirror SE/NE.
- Draw body and cloth, then untinted `feet`, `body`, `head`, `offHand`, `weapon`, then `held`. Choose each slot independently. Hide hair under headgear. Omit the generic accent with a tier coat and the separate crest with a tier helm. For generic armour plus tier boots, draw the boots over the generic shin guards.
- Hide either shield when `hands === 2` or the generic weapon is two-handed. Keep `spear → thrust`, `bow → shoot`, and normal attack for sword/axe. A full-body skin replaces the gear as today. In bed restore the usual sleep layers, hair and eye cover. All tier sleep cells are transparent.
- **Codex choices.** The mantle shares its coat’s layer through rig depth clipping. Hoods expose the player’s own face. I drew rear panels and shield backs, folded the crests for defeat and took the boots off in bed.

## Review and remaining work

[Review sheets](../../operations/art-review/gear/) include `gear-male`, `gear-female`, `gear-mixed` (Skychain Helm, Summit Plate, Reedwalk Boots vs Crest Boots) and `gear-27-vs-30`, each with `-1x.png` and `-4x.png`. Regenerate with `node assets/source/tools/review-sheets.mjs --gear [dir]`.

**Verified.** The deterministic build check passed for 72 files. Offline Vitest passed all 191 asset tests. All four enlargements match their 1× sheets exactly.

**Claude owns** typing and loading the gear page, layer selection and rendering in camp, portraits, Showoff and replays, browser checks, release notes and commits. No gameplay, timing or runtime changes here.
