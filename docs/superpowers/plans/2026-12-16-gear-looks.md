# Gear looks (levels 15–30) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every scene that draws a gladiator shows the level 15–30 piece it wears (42 templates), from Codex's art, with older and generic gear unchanged.

**Architecture:** One pure module (`src/game/gear-looks.ts`) resolves a worn template id (camp `skychain-helm`, replay `skychain-helm:27:rare`) to its art record from `manifest.actors.gladiator.gear`, and tells every renderer which atlas a layer lives in. `layersFor`/`sleepLayersFor` in `src/game/actors.ts` return gear layers (`gear-<template>`) in an explicit order instead of filtering `LAYER_ORDER`. Each renderer (5 Phaser scenes, 2 canvas drawers, the DOM portrait) loads the gear atlas and draws each layer from its own atlas; frame names and pivots are the body's (`<layer>/<action>/<se|ne>/<i>`, 64×64, same pivot).

**Tech Stack:** TypeScript, Phaser 3 scenes, React DOM sprites, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-gear-progression-design.md` and the art handoff `docs/superpowers/specs/2026-12-16-gear-art-handoff.md` (read both; the handoff names every key).

## Global Constraints

- Appearance only: no gameplay, stat, timing or server change. The public projection already sends v2 template ids in `equipmentSilhouettes` (SQL 56, `project_character`), so no SQL.
- All rarities of a template share one record: resolve with `templates[id.split(':')[0]]`.
- Keep `equipmentLayers` and the generic layers for levels 1/5/10, unknown ids and older records ("Preserve the generic silhouettes for older records").
- Gear layers live in atlas `manifest.actors.gladiator.gear.atlas` (`looks`); base layers stay on `manifest.actors.gladiator.atlas` (`gladiators`). Never edit generated files in `public/assets/`.
- A bow or spear (`hands === 2`, or a generic two-handed weapon) hides any shield. A full-body skin replaces all gear as today. Hair is hidden under any headgear.
- Asleep: drop head, body and feet gear (generic `SLEEP_HIDDEN_LAYERS` and tier `head`/`body`/`feet`), so hair and the eye cover come back; weapons and shields stay (their sleep cells are empty).
- Keep Claude's level 30 balance (idea 195) and the 2.1 entries untouched. Browser checks at 1280×720 and 360 px wide.
- Repo rules in `AGENTS.md` apply (browser cases that need fixture mode skip the production run; no build and browser run at once in one worktree).

## Review Focus

1. A replay whose silhouettes mix a tier piece with a level 1–10 piece (old bag, new helm): every slot draws once, nothing doubles (two weapons, two head pieces). — Task 1 test `mixes tier and generic pieces slot by slot`.
2. An actor with a template id the client's manifest does not know yet (a newer server): drawn with the generic fallback or nothing for that slot, never a crash or a missing frame warning loop. — Task 1 test `an unknown template id draws nothing for its slot`.
3. The DOM portrait before the gear atlas finishes loading: it shows the gladiator without the gear layer for a moment, never a broken background. — Task 3 test `the portrait waits for the gear atlas`.
4. A skin with Show gear on (profile and Showoff cards): the tier gear shows. — Task 3 test `Show gear draws the tier pieces under a skin`.
5. A sleeper wearing a full level 30 set in camp and at home: hair back, no helm or plate. — Task 1 test `asleep, tier head, body and boots come off`; Task 3 HomeRoomArt check.

---

### Task 1: Resolve tier gear and order the layers

**Files:**
- Create: `src/game/gear-looks.ts`
- Modify: `src/game/assets.ts` (manifest type of `actors.gladiator.gear`; `campAtlasKeys` at :264 adds the gear atlas)
- Modify: `src/game/actors.ts:117-220` (`layersFor`, `sleepLayersFor`, and `spriteLayers`, which filters `LAYER_ORDER` today and would drop gear layers)
- Test: `tests/domain/gear-looks.test.ts` (new); update `tests/domain/scene-layout.test.ts:233` (v2 ids now give gear layers)

**Interfaces:**
- Produces (in `src/game/gear-looks.ts`):
  - `export type GearSlot = 'weapon' | 'offHand' | 'head' | 'body' | 'feet'`
  - `export type GearRecord = { layer: string; level: number; kind: 'sword' | 'axe' | 'spear' | 'bow' | 'shield' | 'helm' | 'coat' | 'boots'; slot: GearSlot; hands: 0 | 1 | 2 }`
  - `export function gearRecord(silhouette: string): GearRecord | null` (static manifest table)
  - `export const isGearLayer = (layer: string): boolean` (prefix `gear-`)
  - `export function layerAtlas(layer: string, manifest: AssetManifest): string`
  - `export function actorAtlasKeys(manifest: AssetManifest): string[]` (`[gladiator.atlas, gear.atlas]`, unique, gear omitted when the manifest has none)
- `layersFor`/`sleepLayersFor` keep their signatures; their output may now contain `gear-*` ids.

- [ ] **Step 1: Write the failing tests** in `tests/domain/gear-looks.test.ts` (template ids from the handoff's manifest; `look = chosen('male','short')` as in scene-layout.test.ts):
  - `camp and replay ids resolve to the same piece`: `layersFor(['skychain-helm'], look)` equals `layersFor(['skychain-helm:27:rare'], look)` and contains `'gear-skychain-helm'`.
  - `a full level 30 set`: `layersFor(['sunbreak-blade:30:rare','summit-shield:30:rare','sunbreak-helm:30:rare','summit-plate:30:rare','crest-boots:30:rare'], look)` equals `['body','cloth','gear-crest-boots','gear-summit-plate','gear-sunbreak-helm','gear-summit-shield','gear-sunbreak-blade','held']`.
  - `mixes tier and generic pieces slot by slot`: Skychain Helm + Summit Plate + Reedwalk Boots equals `['body','cloth','gear-reedwalk-boots','gear-summit-plate','gear-skychain-helm','held']`; `['heavy-armor:10:common','crest-boots']` equals `['body','cloth','hair','armor-heavy','accent','gear-crest-boots','held']`; `['iron-helmet:5:common','sunbreak-helm']` never yields two head layers (the tier helm wins).
  - `shield order follows the shield`: `['sword:1:common','bastion-shield']` ends `'gear-bastion-shield','weapon-sword','held'`; `['chainward-blade','round-shield:5:rare']` ends `'gear-chainward-blade','offhand-shield','held'`.
  - `two hands hide any shield`: `['skychain-spear','bastion-shield']` and `['bow:5:common','summit-shield']` and `['horizon-bow','round-shield:1:common']` contain no shield layer.
  - `a tier weapon keeps its attack pose`: `equippedWeapon(['skychain-spear:27:rare'])` is `'spear'`, `equippedWeapon(['horizon-bow'])` is `'bow'`.
  - `a skin replaces the tier gear`: `layersFor(['summit-plate'], look, 'yule-night-watch')` has no `gear-` layer.
  - `asleep, tier head, body and boots come off`: `sleepLayersFor` of the full level 30 set contains `'hair'`, `'gear-summit-shield'`, `'gear-sunbreak-blade'` and no `gear-sunbreak-helm`, `gear-summit-plate`, `gear-crest-boots`.
  - `scenes make sprites for gear layers`: `spriteLayers(lookFor(look, 'g1', fullSet30))` contains every awake gear layer and `'hair'` (from the sleep look), each once, awake layers first.
  - `an unknown template id draws nothing for its slot`: `layersFor(['mystery-plate:40:rare'], look)` equals `layersFor([], look)`.
  - `every level 15–30 catalog template has a record`: for each `CATALOG_V2` item with tier ≥ 15, `gearRecord(item.id)?.layer` is `gear-${item.templateId}`.
  - `layer atlases`: `layerAtlas('gear-summit-plate', manifest)` is `'looks'`, `layerAtlas('body', manifest)` is `'gladiators'`; `actorAtlasKeys(manifest)` is `['gladiators','looks']`; `campAtlasKeys(manifest, campMap)` includes `'looks'`.

- [ ] **Step 2: Run them to see them fail**
  Run: `npx.cmd vitest run tests/domain/gear-looks.test.ts`
  Expected: FAIL (module `src/game/gear-looks.ts` not found).

- [ ] **Step 3: Implement** `gear-looks.ts`, the manifest type, and the new layer order in `layersFor`. Order for a gladiator without a skin, each entry present only when its condition holds:
  1. body, cloth (female variants for a female body); hair when no head piece (generic or tier)
  2. tier boots here when there is no generic body armor
  3. generic armor, then `accent` (accent only without a tier coat), then tier boots here when the armor is generic
  4. tier coat
  5. generic hood or helmet (+ `head-helmet-crest`), or the tier helm (a tier helm replaces a generic head piece)
  6. hands: a tier shield draws before the weapon; a generic shield after it; no shield with two hands
  7. `held`
  A slot with both a tier and a generic piece uses the tier piece. `sleepLayersFor` filters tier `head`/`body`/`feet` like `SLEEP_HIDDEN_LAYERS`.

- [ ] **Step 4: Update `tests/domain/scene-layout.test.ts:233`** to the gear layers and run both files plus the asset tests
  Run: `npx.cmd vitest run tests/domain/gear-looks.test.ts tests/domain/scene-layout.test.ts tests/assets`
  Expected: PASS.

- [ ] **Step 5: Run the whole unit suite** (`npm.cmd test`), then commit `feat(gear): resolve level 15-30 gear to its art and order the layers`.

### Task 2: Phaser scenes and replays draw gear from its atlas

**Files:**
- Modify: `src/game/battle-stage.ts:30-90` (`FighterLook.layers` entries gain `atlas: string`; `fighterLook` sets it with `layerAtlas`), and `:276` if it reads `look.atlas` for a layer
- Modify: `src/game/battle-scene.ts:100,128`, `src/game/camp-scene.ts:689,1415-1470` (actor sprites, the arena fight and its `alphaMask(frame, atlas)`), `src/game/expedition-scene.ts:174,207`, `src/game/trip-camp-scene.ts:126,159`, `src/game/dungeon-scene.ts:279,345`
- Modify: `src/game/GameViewport.tsx` `CampTestHook` (fixture-only): `actorLayers(gladiatorId: string): { id: string; texture: string }[] | null`
- Test: `tests/domain/battle-stage.test.ts`

**Interfaces:**
- Consumes: `layerAtlas`, `actorAtlasKeys` (Task 1).
- Produces: `FighterLook.layers: { id: string; tint: number | null; atlas: string }[]` (creatures: `atlas` = the creature atlas); `CampTestHook.actorLayers`.

- [ ] **Step 1: Write the failing test** in `tests/domain/battle-stage.test.ts`: `fighterLook` of a combatant with silhouettes `['summit-plate:30:rare','sunbreak-blade:30:rare']` gives `{ id: 'gear-summit-plate', atlas: 'looks', tint: null }` and `{ id: 'body', atlas: 'gladiators' }`; a creature's single layer has the creature's atlas.
- [ ] **Step 2: Run it to see it fail** (`npx.cmd vitest run tests/domain/battle-stage.test.ts`; Expected: FAIL, `atlas` undefined on layers).
- [ ] **Step 3: Implement**: every scene loads `actorAtlasKeys(manifest)` with its other keys and creates each layer's sprite on `layerAtlas(id, manifest)`; frame updates keep the sprite's own texture (`setFrame`, or `setTexture(layerAtlas(...), frame)` where a scene swaps textures); replays use `layer.atlas`. Add the camp hook readout (fixture builds only, like the hook's other members).
- [ ] **Step 4: Run** `npx.cmd vitest run tests/domain/battle-stage.test.ts tests/domain/scene-layout.test.ts`, then `npm.cmd test` and `npm.cmd run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gear): camp, trips, dungeons and replays draw gear from the looks atlas`.

### Task 3: Portraits, party replays and the home draw gear

**Files:**
- Modify: `src/features/character/look-atlas.ts` (load an atlas by manifest key: `loadAtlas(key = 'gladiators'): Promise<Atlas>`, `atlasImage(key: string): string`; keep `ATLAS_IMAGE` for existing callers)
- Modify: `src/features/character/look-picker.ts:105-120` (`PreviewLayer` gains `atlas: string`)
- Modify: `src/features/character/ActorPortrait.tsx`, `src/features/character/LookPreview.tsx`, `src/features/practice/PracticeDialog.tsx` (each layer from its own atlas and image; a gear layer is skipped until its atlas has loaded)
- Modify: `src/features/dungeon/PartyReplay.tsx:131-210` (image and frame per `layer.atlas`), `src/features/homes/HomeRoomArt.tsx:15,50-101` (per-layer atlas and image)
- Test: `tests/domain/look-picker.test.ts`, `tests/features/actor-portrait-gear.test.tsx` (new)

**Interfaces:**
- Consumes: `FighterLook.layers[].atlas` (Task 2), `layerAtlas` (Task 1).
- Produces: `PreviewLayer = { id: string; tint: number | null; atlas: string }`.

- [ ] **Step 1: Write the failing tests**:
  - look-picker: `actorLayers(look, 'g1', ['summit-plate'])` contains `{ id: 'gear-summit-plate', tint: null, atlas: 'looks' }`, and `'body'` has `atlas: 'gladiators'`.
  - `the portrait waits for the gear atlas`: rendering `ActorPortrait` for an actor wearing `summit-plate` with only the gladiator atlas resolved shows `[data-layer="body"]` and no `[data-layer="gear-summit-plate"]`; after the looks atlas resolves, that element exists and its `background-image` is the looks image URL.
  - `Show gear draws the tier pieces under a skin`: with a skin and `showGear`, `[data-layer="gear-summit-plate"]` is present; without `showGear` it is absent.
- [ ] **Step 2: Run them to see them fail** (`npx.cmd vitest run tests/domain/look-picker.test.ts tests/features/actor-portrait-gear.test.tsx`; Expected: FAIL).
- [ ] **Step 3: Implement** the per-layer atlas in the DOM and canvas drawers; HomeRoomArt's sleeper uses `sleepLayersFor` as today, so a level 30 sleeper shows hair and no gear.
- [ ] **Step 4: Run** the two files, `npm.cmd test`, `npm.cmd run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gear): portraits, party replays and the home draw gear`.

### Task 4: Browser check, review shots and records

**Files:**
- Create: `tests/browser/gear-looks.spec.ts`
- Modify: `docs/CHANGELOG.md` (2.0.3 "Built": one bullet; keep the section at ≤ 20 bullets, merging if needed), `docs/game-info/wiki-2.0.3-pending.md` (a Gear and builds line), `docs/superpowers/specs/2026-12-15-gear-progression-design.md` (tick the handoff checklist)

- [ ] **Step 1: Write the browser cases** (fixture mode, so `test.skip(PLAYWRIGHT_STATIC === 'true')`; desktop 1280×720 and mobile 360×740):
  - the own gladiator wearing the full level 30 set: `__cloudiatorCamp.actorLayers(id)` lists `gear-summit-plate` with texture `looks` and `body` with `gladiators`; switching the boots to Reedwalk (state edit + refresh, as other fixture specs do) changes only the feet layer.
  - the profile card and Showoff card portraits show `[data-layer="gear-sunbreak-helm"]`; with a bow equipped no shield layer.
  - a battle replay of that gladiator opens and plays without console errors.
  - save screenshots of camp, profile card, Showoff and the replay at both sizes to `test-results/gear-looks/` for Avi's review.
- [ ] **Step 2: Run** `node node_modules/@playwright/test/cli.js test tests/browser/gear-looks.spec.ts --workers=1` (only when no build or gate runs in this worktree). Expected: all pass on desktop and mobile.
- [ ] **Step 3: Records**: CHANGELOG bullet, Wiki pending line ("Level 15 to 30 gear now shows on your gladiator, each piece on its own."), spec checklist ticks; run `npx.cmd vitest run tests/domain/patch.test.ts tests/static.test.ts`.
- [ ] **Step 4: Commit** `test(gear): camp, cards and replay show the level 15-30 gear; records`.
