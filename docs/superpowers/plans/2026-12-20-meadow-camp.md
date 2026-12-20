# Meadow Camp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the camp's scenery as Avi's approved Meadow mockup (timber palisade and rails, grass and dirt paths, the mockup's Arena and buildings, field cots with woven blankets, straw dummies) without changing any gameplay capacity, interaction or camera control.

**Architecture:** Codex's preview art is canvas code. It is ported almost verbatim into the asset generators through a small Node stand-in for the few Canvas 2D calls it uses, then snapped to the game palette and packed into the existing camp atlases. `buildCamp` gets the Meadow layout and ground. The camp scene gains ground decals, blanket covers over sleepers and a water background. Every count and interaction the game has today is pinned by tests first and kept.

**Tech Stack:** Node ESM asset generators (`assets/source`), Phaser 3 camp scene (TypeScript), vitest 5, Playwright. Next.js is not touched (if a step seems to need it, read `node_modules/next/dist/docs/` first).

**Spec:** `docs/superpowers/specs/2026-12-20-meadow-camp-design.md`, with the approved mockup `docs/superpowers/specs/references/2026-12-20-meadow-camp.html` (3.6 MB, do not read whole). Port from the editable preview sources in the design checkout: `C:/Avi/Studies/Projects/Cloudiator/design/.superpowers/design/camp-meadow/` (`furnishings.js`, `environment.js`, `buildings.js`, `arena.js`, `meadow.js`, `paint.js`, `world.js`). This plan was written from that folder. Its `meadow.png`, `map.png`, `arena-current.png`, `rest-detail.png` and `training-detail.png` show the target.

**Base:** `claude/2.0` after the 2.0.4 part 3 tasks are complete, on its own branch `claude/2.0-meadow` in its own worktree (`C:/Avi/Studies/Projects/Cloudiator/design-meadow`, its own private Playwright config on its own port), so part 3 can be reviewed, gated and released from `claude/2.0` without Meadow. Meadow merges into `claude/2.0` only after Avi approves the Task 8 captures. Part 3 changed `src/features/shell/CampShell.tsx` and `tests/browser/gladiator-sections.spec.ts` (Find my gladiator) and `src/game/actors.ts` (`locationKind`, the raid fix). Read those files again first, along with `src/game/camp-scene.ts` (`centerOnActor`) and `tests/browser/camp.spec.ts`. Plan text that disagrees with merged part 3 code loses.

## Decisions (controller rulings, 20 Dec 2026)

Avi, 20 Dec night: "no question asked, do your recommendations, prioritize menus and the redesign of the meadow camp". The controller took the recommended answer to each question below. Avi sees the result in the Task 8 captures before anything merges toward a release, so a ruling he rejects costs the tasks that carry it, not a release.

1. **Arena and buildings.** The mockup's Meadow view uses the Arena and buildings from the Courtyard study (a stadium with stands and awnings, the forge, armorer and healer halls, the training hall, red pavilions, a timber house, towers and a fountain on an island). The game today has a stone ring, canvas tents and striped stalls. *Ruling: ship the mockup's art, as the design's "keep the approved Arena and building designs" and the preview README ("carry over") say.* If Avi says no, drop Task 3 and Task 5, keep today's arena and buildings, and move the camp's existing stalls and tents to the Task 6 anchors.
2. **Ground.** *Ruling: tile ground in the mockup's colours (the current tile engine, a small download), with paths traced from the mockup and painted details as decals.* The alternative is one baked image of the mockup's painted ground: the closest match, but it adds several MB to the download and needs a phone memory check.
3. **Healer hall.** *Ruling: scenery only. The potion shop stays on the healer, so today's shop interactions are unchanged.* The alternative is that tapping the hall also opens the potion shop.

## Global Constraints

- **Capacity is fixed.** Station counts by kind: training: weights 6, practice 4, spar 6 (16). Rest: sleep 12, sit 8, eat 6 (26). Arena: arena-ring 12, arena-staging 22 (34). Merchants: merchant-weapons 1, merchant-armor 1, browse 9 (11). Expedition gate: gate 1, guard 1, depart 2 (4). The same five zone ids, each with at least 50 walkable tiles.
- **Beds:** 12 two-by-one walkable floor cots, 6 `bedroll-teal` and 6 `bedroll-crimson`. Each sleep station sits on its bed's head tile and faces `se`. Both sleep frames lie wholly on the cot. Every bed has walkable, prop-free aisles.
- **Interactions:** the camp props' `interact` values stay exactly `expedition-gate`, `merchant-armor` and `merchant-weapons`. The home entrance keeps `interact: 'home'`. Merchant hit areas stay opaque-pixel-only, so a tap on the merchant in front reaches the merchant.
- **NPCs:** the same 14 rounds with the same ids, looks, names, periods, actions and facings. Only the posts this plan names move, and their later step times are recomputed to pass the slack test.
- **Camera and controls:** `src/game/camera.ts` and the zoom, drag, pinch and keyboard handlers are unchanged. The camera bounds stay the map's tile bounds.
- **Not ported (preview only):** the comparison toolbar, the 50 sample fighters and their staged poses, the leaning practice poses, the preview's atmosphere and night painting (`light.js`; the game keeps `src/game/lighting.ts` and its glows), ground shadows drawn by `world.js` `shadow()`, the far wooded shore beyond the map, and the cut-down seats (the mockup drew 3 of 8 campfire seats; every sit and eat station keeps its seat).
- **Art route:** the preview functions are copied with only the edits this plan names, each module starting with a provenance comment ("Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/<file>`"). Output must be deterministic. Every atlas stays hard-edged and palette-only (`tests/assets/manifest.test.ts`). Regenerate with `node assets/source/build-assets.mjs`, commit the generated files and pass `--check`. Add each new generator to its atlas's provenance inputs.
- **Atlas budget (phones):** `camp-props` stays one page of at most 2048 × 2048 px. No new atlas key without updating `campAtlasKeys` and its test.
- **No new dependencies or downloads. No `supabase/` change, no migration, no production step, no push.** Release docs (patch note, Wiki publish, moving `meadow-camp` out of Future Updates) happen at release. Task 9 only stages Wiki text.
- **Task check** (each task names its files):
  1. `npx vitest run <unit files>`; for art tasks also `node assets/source/build-assets.mjs --check`
  2. `npm run typecheck`
  3. development browser run: `npx playwright test --config node_modules/.cache/pw-design-tcp.config.mjs <specs>`
  4. once per task that adds or changes a fixture-only case, serialized after `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build` (never during a browser run): `PLAYWRIGHT_STATIC=true PLAYWRIGHT_STATIC_ROOT=.next/browser-test npx playwright test --config node_modules/.cache/pw-design-tcp.config.mjs <specs>`. Every `?mode=fixture` case must report skipped.
  - A case that opens `?mode=fixture` or uses the camp harness sits in a describe with `test.skip(process.env.PLAYWRIGHT_STATIC === 'true', …)`, one guard per sibling describe. A build and a browser run never share `.next/browser-test` at the same time. A case that fails in a parallel run under host load is rerun with `--workers=1` before it counts.
- **Commit** each task with its files staged by name (generated `public/assets` files included). Prefix `feat(2.0.4 meadow):`, end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Release gate** after Task 9: `node scripts/verify.mjs --config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4 --results <fresh dir> --json <summary>`.

## Review Focus

1. **Someone hidden by the new tall art.** A station, NPC post, crowd post, spectator spot or animal point where the Arena stands, a hall roof, a pavilion or a tree covers the body. Expected: nobody stands there. *(Task 1 `nobody stands where art hides them`, tightened in Task 6.)*
2. **Taps on the new buildings.** Expected: the forge opens Weapons and the armorer opens Armor, only on their own pixels. The merchant in front of each hall stays tappable. The house opens Home. A click on a sleeper's blanketed legs still selects the sleeper. Healer hall: scenery only. *(Task 7 `taps on the Meadow buildings`.)*
3. **Depth at the Arena gate and stands.** Expected: a walker through the Arena gate or along the stands is never drawn under the carpet or steps, and nobody outside the wall is drawn over the back stands. *(Task 5 `sorts walkers at the Arena gate and the stands`.)*
4. **Phone 360 px and the map edges.** Expected: at minimum zoom the corners outside the island show water. Find my gladiator on an owner at the gate, the cots or the training hall keeps them in view and tappable. *(Task 8 `Find my gladiator keeps the owner visible and tappable in every zone`.)*
5. **A late-December release.** Expected: the Christmas wreaths and lights hang on the new far palisade, never on a low rail. No snow sits on a path, a bed, a station or a decal. *(Task 4 `Christmas hosts`, Task 6 `camp-scenery`.)*

## Mockup coordinates

The preview uses the game's projection. A preview screen point `(x, y)` is at tile `u = (x / 32 + y / 16) / 2`, `v = (y / 16 - x / 32) / 2`. Buildings are 3 × 3 props whose mockup point is the footprint centre. Towers are 2 × 2 props, also centred. Every other piece is 1 × 1, with the mockup point at the tile centre. A tile collision moves the piece at most one tile. Record the final value next to the placement in `maps.mjs`.

| Piece (frame) | Mockup point (source) | Tile (u, v) | Game placement |
|---|---|---|---|
| Training hall (`hall-barracks`) | (−332, 291) `settleCamp` | (3.9, 14.3) | 3×3 at (3, 13); palisade skipped at (3, 13–15) |
| Forge (`hall-forge`, `interact: 'merchant-weapons'`) | (418, 376) | (18.3, 5.2) | 3×3 at (17, 4) |
| Armorer (`hall-armorer`, `interact: 'merchant-armor'`) | (624, 449) | (23.8, 4.3) | 3×3 at (22, 4) (the mockup's 2.8 crosses the fence) |
| Healer hall (`hall-healer`) | (824, 581) | (31.0, 5.3) | 3×3 at (30, 4) |
| Pavilions (`pavilion`) | (−716, 693), (−497, 742) | (10.5, 32.8), (15.4, 31.0) | 3×3 at (9, 31), (14, 29) |
| House (`home-entrance`, camp-homes atlas) | (−166, 1136) | (32.9, 38.1) | 3×3 at (31, 37) |
| Watch house (`hall-barracks`) | (839, 847) | (39.6, 13.4) | 3×3 at (38, 12) |
| Fountain (`fountain`) | (0, 332) | (10.4, 10.4) | 3×3 at (9, 9) |
| Corner towers (`tower-watch`) | `P(3.1,3.1)`, `P(3.1,42.7)`, `P(42.7,3.1)` | — | 2×2 at (2, 2), (2, 42), (42, 2); fence skipped beneath |
| Gate towers (`gate-pillar`, redrawn) | (727, 991), (521, 1093) | (42.3, 19.6), (42.3, 26.0) | keep (42, 20), (42, 24): gate road and departures unchanged |
| Gate arch (`gate-arch`, redrawn) | (625, 1045) | (42.4, 22.9) | keep 1×3 foreground at (42, 21) |
| Flags (`flag-teal`; `flag-crimson` ×2) | (−821, 717); (299, 383), (699, 919) | (9.6, 35.2); (16.6, 7.3), (39.6, 17.8) | (9, 34); (16, 7), (39, 17) |
| Torches (`torch/0`, animated) | the nine in `settleCamp`, at `(x, y − 16)` | (3.4, 23.1) (12.8, 23.4) (14.6, 27.8) (14.6, 37.8) (27.6, 37.9) (27.2, 13.1) (34.5, 19.7) (25.1, 9.1) (34.6, 34.3) | floor of each; (3, 23) → (4, 23); (25, 9) is a browse spot → (26, 8). These replace every torch except the gate pillars' lights |
| Weapon rack, weight rack | (−464, 334), (−132, 292) | (3.2, 17.7), (7.1, 11.2) | (4, 17), (7, 11) |
| Well, market barrel | `well` +4, +0.75; (704, 485) | (31.0, 31.75); (26.2, 4.2) | (31, 31); (26, 4) |

**Stations (Task 6).** Training zone bounds `{x: 4, y: 13, w: 11, h: 16}`:
- weights at (6,15), (8,15), (10,15), (6,17), (8,17), (10,17), facing se;
- practice at (4,26), (4,22), (7,21), (10,19), facing se, each with its dummy at (x+1, y−1); `practice-i` gets `dummy-crimson` for even i and `dummy-teal` for odd i;
- spar pairs `a`/`b` at (8,27)/(9,26), (11,25)/(12,24), (12,21)/(13,20).

Rest zone bounds `{x: 5, y: 29, w: 24, h: 13}`:
- cots in two rows of six, anchors x ∈ {5, 8, 11, 14, 17, 20}: teal at y = 36, crimson at y = 40. This keeps the mockup's rows (v 36.2 and 40.1), its one-tile gap end to end and its three-tile aisle (y 37–39). The mockup shows only 8 cots;
- campfire (25, 35) and its 8 sit stations, as today;
- tables at (24, 39) and (27, 39), with eat stations at (23,39), (25,39), (24,40), (26,39), (28,39) and (27,38).

Merchants and gate stations are unchanged. Known post moves:
- forester (9, 33) → (7, 33);
- South Wall Patrol (6, 41) → (5, 34), going round the cots to the north;
- the rabbit loop → (6,23), (6,24), (7,24), (7,23).

Christmas lights-se (18, 42) → (13, 3) and wreath-se (21, 42) → (26, 3): the near side is now a low rail.

---

### Task 1: Preservation pins on today's camp

Tests only. They pass on today's map and keep passing through every later task.

**Files:**
- Create: `tests/assets/camp-capacity.test.ts`
- Read: `tests/fixtures/camp-occluders.ts`, `src/game/crowd.ts` (`hiddenTiles`, `crowdTiles`), `src/game/tournament-camp.ts` (`spectatorSpots`), `src/game/npcs.ts`, `assets/source/generators/maps.mjs` (`CAMP_LIFE_LAYOUT`)

**Interfaces:**
- Produces: `KNOWN_HIDDEN_TODAY: readonly string[]` and `TODAY_SPECTATOR_SPOTS: number`, constants in the test file that Task 6 edits.

- [ ] **Step 1: Write the tests** (`describe('camp capacity (Meadow preservation pins)')`):
  - `keeps 26 rest, 16 training, 34 Arena, 11 merchant and 4 gate stations, by kind`: the exact per-kind counts in Global Constraints.
  - `keeps every station on a walkable tile inside its zone, one per tile, reachable from its zone's path node`: use `gridFromMap` and `findPath`. Zone nodes: `training`, `rest`, `merchants`, `gate`, and `arena-centre` for arena. A sleep station may sit on its own bed only.
  - `keeps the shop, gate and home interactions`: the sorted interact list equals `['expedition-gate', 'merchant-armor', 'merchant-weapons']` and `manifest.homes.entrance.prop.interact === 'home'`.
  - `keeps every NPC post walkable, reachable from plaza-0 and off every station`: posts from `NPC_ROUTINES` steps.
  - `nobody stands where art hides them`: take every station tile, NPC post, `CAMP_LIFE_LAYOUT` crowd post and animal route point, and the `spectatorSpots(camp, npcPostTiles())` tiles. Compute `hiddenTiles(those, campOccluders())`. Expect the result, minus `KNOWN_HIDDEN_TODAY`, to be empty.
  - `keeps the Arena's spectator ring`: `spectatorSpots(camp, [...npcPostTiles(), ...hidden])`, where `hidden` is `hiddenTiles(crowdTiles(camp), campOccluders())`. Its length is ≥ `Math.floor(TODAY_SPECTATOR_SPOTS * 0.9)`, and at least one spot is on each side (x − y < cx − cy and >) and one is in front (x + y > cx + cy).
  - `animates only torches and the campfire`: every camp prop with `animation` has a frame starting `torch/` or `campfire/`.
- [ ] **Step 2: Run it once to measure today's state.** Run `npx vitest run tests/assets/camp-capacity.test.ts`. Set `TODAY_SPECTATOR_SPOTS` to the measured count. Put any tiles hidden today into `KNOWN_HIDDEN_TODAY`, each with a one-line comment naming the occluder.
- [ ] **Step 3: Run until it passes.** Expected: PASS, 7 cases.
- [ ] **Step 4: Commit** `test(2.0.4 meadow): pin today's camp capacity, interactions and visibility`.

---

### Task 2: The port kit and the Meadow colours

**Files:**
- Create: `assets/source/tools/pixel-context.mjs`, `assets/source/generators/meadow-kit.mjs`, `tests/assets/pixel-context.test.ts`
- Modify: `assets/source/tools/palette.mjs` (`MEADOW_COLOURS`), `assets/source/build-assets.mjs` (add `tools/pixel-context.mjs` to `COMMON`)

**Interfaces:**
- Produces, in `tools/pixel-context.mjs`:
  - `createPixelContext(width, height)` returns `{ canvas: { width, height }, fillStyle, fillRect(x, y, w, h), save(), restore(), translate(x, y), scale(sx, sy), rgba: Uint8ClampedArray }`. These are the only Canvas 2D members the art files use; `scale` is only `(-1, 1)`, for the flag mirror. `fillStyle` accepts `#rrggbb` and `#rrggbbaa`. Fills blend source-over in 8 bits. Coordinates are rounded with `Math.round` after the transform.
  - `toPropCanvas(ctx, palette = PALETTE)` returns a `PixelCanvas`. For a pixel with alpha ≥ 128: opaque, nearest palette colour by squared RGB distance, ties to the earlier palette entry. Alpha 38–127: a 50 % checkerboard (`(x + y) % 2 === 0`) of the snapped colour. Alpha < 38: transparent.
- Produces, in `palette.mjs`: `MEADOW_COLOURS`, a sorted literal array of every distinct 6-digit hex fill literal in the five ported preview files (lower case). The executor collects them once with a scratch script that is not committed. Each is merged into `PALETTE` as `m-<hex>` (for example `m-945433`) unless the palette already holds that hex. Existing names are unchanged.
- Produces, in `meadow-kit.mjs`, the preview kit copied from `paint.js` lines 2–38, with `plane()` building a `createPixelContext` and `grad` and `halo` left out:
  - `rndSeed(seed)`;
  - `ink(g, seed = 840)`;
  - `sprite(width, height, x, y, draw)`, which returns `{ ctx, ax: x, ay: y, w: width, h: height }`;
  - `spriteFrame(name, sprite, { footprint, anchorAt: [sx, sy], sortY?, occludes?, walkable?, layer?, light? })`, which returns the same record as `props.mjs` `finish()` plus `name`. `anchorAt` is the sprite pixel that becomes the north vertex of the footprint's first tile. The result is cropped to content like `cropFrame`. `light` may carry `at: [u, v]`, a tile-local offset (default `[0.5, 0.5]`).

- [ ] **Step 1: Write the failing tests** in `tests/assets/pixel-context.test.ts`:
  - `fills whole pixels with rounding and the transform stack`: `translate(3, 2)`, `fillRect(0, 0, 2, 1)`, `restore`. Exactly pixels (3,2) and (4,2) are set.
  - `blends a translucent fill over an opaque one`: `#000000` then `#ffffff80` gives 128 ± 1 per channel with alpha 255.
  - `mirrors with scale(-1, 1)`: a fill at x = 1 lands at width − 2.
  - `snaps to the palette and dithers soft alpha`: an alpha-200 pixel becomes opaque. Two adjacent alpha-90 pixels give one opaque pixel and one clear pixel. Alpha 20 is clear.
  - `reproduces the preview's random sequence`: the first three values of `rndSeed(840)` equal the preview LCG's, computed in the test from `Math.imul(seed, 1664525) + 1013904223 >>> 0`.
  - `keeps the old palette names and adds the Meadow colours under m- names`: every pre-existing key keeps its hex, and `PALETTE['m-945433'] === '#945433'`.
- [ ] **Step 2: Run, expect FAIL.** `npx vitest run tests/assets/pixel-context.test.ts`, failing with "Cannot find module".
- [ ] **Step 3: Implement** the three modules and the palette merge.
- [ ] **Step 4: Run, expect PASS.** Then run `node assets/source/build-assets.mjs` (only `manifest.json`'s palette changes) and `--check`, and `npx vitest run tests/assets`.
- [ ] **Step 5: Commit** `feat(2.0.4 meadow): a Node stand-in for the preview's canvas calls, and the Meadow colours in the palette`.

---

### Task 3: Buildings, towers, gate, fountain and flags (art only, not yet placed)

**Files:**
- Create: `assets/source/generators/meadow-structures.mjs` (from `buildings.js` `drawBuilding`; `environment.js` `fortressTower`, `pool` and `flagStyle`; the `world.js` gate sprite), `tests/assets/meadow-art.test.ts`
- Modify: `assets/source/build-assets.mjs` (`campProps` includes `renderMeadowStructures()`; provenance inputs), `assets/source/generators/props.mjs` (`gate-pillar` and `gate-arch` removed from `renderCampProps`; the meadow versions replace them under the same names)

**Interfaces:**
- Consumes: `sprite`, `spriteFrame`, `ink` (Task 2).
- Produces: `renderMeadowStructures(): PropFrame[]` with the following frames.

| Frame | Source | Footprint | `anchorAt` | Flags |
|---|---|---|---|---|
| `hall-forge` | `drawBuilding('forge')` 226×230 | 3×3 | (113, 120) | occludes; `light: { radius: 2, color: 'fire2', at: [0.9, 2.1] }` (the hearth) |
| `hall-armorer` | `drawBuilding('armorer')` | 3×3 | (113, 120) | occludes |
| `hall-healer` | `drawBuilding('healer')` | 3×3 | (113, 120) | occludes |
| `hall-barracks` | `drawBuilding('barracks')` | 3×3 | (113, 120) | occludes; `light` at `[1.2, 1.3]` (the window) |
| `pavilion` | `drawBuilding('tent')` | 3×3 | (113, 120) | occludes |
| `tower-watch` | `fortressTower(false)` 152×228 | 2×2 | (76, 160) | occludes |
| `gate-pillar` | `fortressTower(true)` | 1×1 | (76, 176) | occludes; keeps `light: { radius: 4, color: 'fire2' }` |
| `gate-arch` | `world.js` gate sprite 256×248 (anchor 128, 216), 1:1 | 1×3 | (160, 184): the sprite anchor lands on tile (42, 22)'s centre, and its pillars (±70 px) within 6 px of today's pillar tiles (±64 px) | layer foreground, walkable, `sortY: 9999` (as today) |
| `fountain` | `pool()` 185×170 | 3×3 | (92, 65) | occludes |
| `flag-teal`, `flag-crimson` | `flagStyle(1, true)`, `flagStyle(0, true)` | 1×1 | (42, 115) | occludes |

- Also produces `meadowHomeEntrance()`, which returns `hall-barracks`'s record named `home-entrance`, with `interact` left to the placer. Task 6 uses it.

- [ ] **Step 1: Write the failing tests** in `tests/assets/meadow-art.test.ts` (`describe('Meadow structures')`):
  - `ships each structure with its footprint, anchor inside the frame and flags`: assert the table values through `manifest.atlases['camp-props'].frames[name].meta`.
  - `draws each hall within its footprint's screen columns plus 32 px`.
  - `keeps the camp props atlas on one page of at most 2048 × 2048 px`: read the PNG header.
- [ ] **Step 2: Run, expect FAIL** (missing frames).
- [ ] **Step 3: Implement.** Copy the five functions. The edits allowed: canvas construction through `sprite`, exports, and `Math.random`-free seeds (they already are). `watchtower` stays on the map until Task 6. Keep its frame until then, and delete it in Task 6.
- [ ] **Step 4: Run, expect PASS.** Run `build-assets`, `--check` and `npx vitest run tests/assets`. Render a review sheet with `node assets/source/tools/review-sheets.mjs --camp-scenery node_modules/.cache/meadow-review/` and look at it beside `.superpowers/design/camp-meadow/details.png`.
- [ ] **Step 5: Commit** `feat(2.0.4 meadow): the Meadow halls, pavilions, towers, gate, fountain and flags`.

---

### Task 4: Fence, cots and blankets, straw dummies, trees and ground decals

**Files:**
- Create: `assets/source/generators/meadow-furnishings.mjs` (from `furnishings.js`), `assets/source/generators/meadow-nature.mjs` (from `environment.js` `treeStyle` and `hedgeStyle`, and from `meadow.js` `meadowGround` pieces)
- Modify: `assets/source/generators/props.mjs` (remove the old `palisade`, `bedroll` and `dummy` painters from `renderCampProps`), `assets/source/generators/maps.mjs` (the practice loop places `dummy-crimson` or `dummy-teal`), `assets/source/generators/christmas.mjs` (offsets, only if the lights miss the new top beam), `assets/source/build-assets.mjs`, `tests/assets/meadow-art.test.ts`, `tests/assets/camp-beds.test.ts` (the pillow-geometry comment only)

**Interfaces:**
- Produces: `renderMeadowFurnishings(): PropFrame[]`:
  - `palisade-x` and `palisade-y` are `timberRun(sign, true, seed)`, and `rail-x` and `rail-y` are `timberRun(sign, false, seed)`. Each is cut to the half run `t ∈ [−32, 0]` and anchored so the run's line lies on the tile's middle line (the line today's palisade uses, where the Christmas pieces hang). They are 1×1 and occlude; rails are not walkable. Sign: −1 along y, +1 along x.
  - `bedroll-teal` and `bedroll-crimson` are `cotStyle(0)` and `cotStyle(1)`; `bedroll-teal-cover` and `bedroll-crimson-cover` are `cotStyle(id, true)`. All four are 2×1 with `anchorAt (37, 29)`. This puts the preview's sleeper offset (cot point − (5, 4)) on the head tile's centre. Layer floor, walkable, `sortY: 0`.
  - `dummy-crimson` and `dummy-teal` are `boundDummy(0)` and `boundDummy(1)`, 1×1, not occluding. `anchorAt (40 + DUMMY_SHIFT, 56)`. The mockup (`meadowPose`) stands the trainee 42 px left of the dummy (32 px at full reach) and 2 px higher. The dummy tile (x + 1, y − 1) is 64 px right on the same row, so `DUMMY_SHIFT` starts at 22. The strike test tunes it.
- Produces: `renderMeadowNature(): PropFrame[]`:
  - trees `meadow-tree/<type>/<size>` and `meadow-cypress/<type>/<size>`, for type 0–5 and size ∈ {0.8, 0.9, 1.0, 1.1}, only the pairs Task 6's placement list uses; each seed is `hashSeed(name)`;
  - bushes `meadow-bush/<palette>/<flower 0|1>`;
  - ground decals (layer floor, walkable, `sortY: 0`): `meadow-flowers/0`–`2` (the `meadowGround` wildflower patch at w 60, 90 and 120), `meadow-steps-se` and `meadow-steps-sw` (the five slate steps, dir ±1), `meadow-yard` (`dust(…, 208, 95, 1)`), `meadow-dust` (65 × 28) and `meadow-ring` (79 × 38 with its ring of dots). Trees and bushes are 1×1, anchored at the trunk on the tile centre (`anchorAt (ax, ay − 16)`), and occlude.

- [ ] **Step 1: Write the failing tests** in `meadow-art.test.ts` (`describe('Meadow furnishings')`):
  - `draws both sleep frames wholly on each new cot`: the existing `camp-beds` case keeps passing on the new art. Also run it against the cover frames' union with the cot.
  - `covers the sleeper's legs, not the head`: with the cover drawn over the sleeper, at least 60 % of the sleep frames' body pixels with u > 1.0 (bed-local, as in `camp-beds`) are under opaque cover pixels, and none with u < 0.6 is.
  - `lines each practice strike up with its target`: take the `practice` se animation frame whose `weapon-sword` layer reaches furthest right. Draw it at a practice station's tile centre. Its rightmost opaque weapon pixel lies within the dummy frame's leather target, the opaque pixels of the target's colours around the preview's (−4, −31), ± 3 px. Hold the dummy at (x + 1, y − 1). Tune `DUMMY_SHIFT` until this passes, and record the value.
  - `Christmas hosts`: every `christmas-lights-*` and `christmas-wreath-*` hosted prop has a host whose frame starts with `palisade-` (never `rail-`). The lights' top opaque row is within 4 px of the host's top beam row (the existing scenery test still passes).
  - `ships the decals walkable on the floor layer, with no animation`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** In this task the frames replace today's palisade, beds and dummies in place. The rails and Christmas re-hosting are placed in Task 6; until then `rail-*` are unplaced.
- [ ] **Step 4: Run, expect PASS.** Run `build-assets`, `--check`, `npx vitest run tests/assets tests/domain/camp-npcs.test.ts tests/domain/camp-crowd.test.ts`, then `node assets/source/tools/render-map.mjs camp node_modules/.cache/meadow-review/task4.png 1 --actors --camp-scenery`.
- [ ] **Step 5: Commit** `feat(2.0.4 meadow): timber fence, field cots with woven blankets, straw dummies, trees and ground decals`.

---

### Task 5: The Arena repaint

**Files:**
- Create: `assets/source/generators/meadow-arena.mjs` (from `arena.js`; its local `rect`, `fill` and `line` helpers draw through the Task 2 context)
- Modify: `assets/source/generators/props.mjs` (`arenaSegment`, `arenaGatePost`), `assets/source/generators/maps.mjs` (`ARENA_FLAMES` lights; `arena-forecourt` decal list), `assets/source/build-assets.mjs`, `assets/source/generators/fitting-room.mjs` (only if the taller stands are cropped), `assets/source/tools/render-map.mjs` (decals), `src/game/assets.ts` (`MapData.groundDecals`), `tests/assets/meadow-art.test.ts`

**Interfaces:**
- Produces:
  - `renderMeadowArena()` returns `{ back: PixelContext, front: PixelContext, anchor: [370, 340] }`. These are the two 740 × 550 faces, with the anchor on the screen point of vertex (23, 23).
  - `arenaSegment(index, centre, anchorTile, faces)`: the same geometry, `sortY` and `slices` as today, but the pixels come from `faces`. The rule: a segment whose middle faces the viewer (`cos + sin > 0`) takes front-face pixels; the others take back-face pixels. A pixel belongs to the segment whose ring band (`R ± 0.45`, not in the gate) covers its screen column. A column beyond the ring's x extent goes to the nearest side segment. Front-face pixels below the outer ground line (`R + 0.45`) of their column go to the forecourt instead.
  - `arenaGatePost(side, faces)`: front-face pixels in the gate's columns, split at screen x = 0. Pixels below the ground line again go to the forecourt.
  - The frame `arena-forecourt` is a ground decal (layer floor), anchored at vertex (23, 23). It holds `meadowGround`'s forecourt (`oval(0,736,352,176,'#886347')` and its three stone `band`s) plus the steps and carpet pixels routed above.
  - `ARENA_FLAMES` holds 8 lights `{ kind: 'torch', radius: 2, color: 'fire2' }`, at the tiles of the preview's flame points shifted down 24 px: (18.69, 16.75), (16.75, 18.69), (24.89, 15.05), (15.05, 24.89), (26.9, 17.47), (17.47, 26.9), (27.2, 24.67), (24.67, 27.2). The last two replace the gate posts' own `light`.

- [ ] **Step 1: Write the failing tests** (`describe('Meadow Arena')`):
  - `keeps 16 segments with today's anchors, sortY and slices`: compare against a snapshot of today's `map.json` arena-wall entries, taken in this step before the change.
  - `sorts walkers at the Arena gate and the stands`: for every walkable tile within 3 tiles of the ring and every gate-road tile (`gateRoadTiles`), `hiddenTiles` with only the arena segments, the gate posts and `arena-forecourt` (which must never be an occluder) gives the same set as with today's segments, plus tiles behind the back stands (feet y < the back ground line). No arena station and no tile within 2 of the gate centre may be hidden.
  - The existing `tests/assets/manifest.test.ts` case `sorts every walker pixel on both sides of the arena wall by the exact wall geometry` must still pass.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Place `ARENA_FLAMES` in `buildCamp`. Emit `groundDecals: [{ frame: 'arena-forecourt', x: 23, y: 23 }]` in `map.json`, type it as `MapData.groundDecals?: { frame: string; x: number; y: number }[]` in `src/game/assets.ts`, and draw decals under the props in `render-map.mjs`. The game draws them from Task 7; until then the forecourt shows only in `render-map`. Look at `review-sheets.mjs --skins`: if the fitting-room backdrop cuts the stands, raise its crop. Keep its size if the closeup tests pin it, and report that instead.
- [ ] **Step 4: Run, expect PASS.** Run `build-assets`, `--check` and `npx vitest run tests/assets tests/domain`. Render `render-map … --actors` and compare it with `arena-desktop.png`.
- [ ] **Step 5: Commit** `feat(2.0.4 meadow): the Arena stands and forecourt from the approved mockup`.

---

### Task 6: The Meadow map (layout, ground, posts, seasonal and tests)

This is the core layout change. Every test that pinned today's positions becomes an invariant test in this task.

**Files:**
- Modify: `assets/source/generators/maps.mjs` (`buildCamp`, `CAMP_LIFE_LAYOUT`, `CHRISTMAS_PLACEMENTS`, `MapBuilder.place` light `at`; export `MEADOW_PATHS` and `MEADOW_YARDS`), `assets/source/generators/tiles.mjs` (camp materials), `assets/source/build-assets.mjs` (home entrance at (31, 37), 3×3, from `meadowHomeEntrance()`), `assets/source/generators/props.mjs` (delete the frames the map no longer places: `stall-*`, `tent-*`, `watchtower`, `banner-*`, `tree-oak/*`, `tree-pine/0`, `bush/*`, `rock-*`, `flowers`, after grepping `src/`, `assets/source/` and `tests/` for each), `src/game/npcs.ts` (the posts named above)
- Tests: `tests/assets/camp-beds.test.ts`, `tests/assets/camp-scenery.test.ts`, `tests/assets/homes-art.test.ts`, `tests/assets/camp-capacity.test.ts`, `tests/domain/camp-npcs.test.ts`, `tests/domain/camp-crowd.test.ts`, `tests/browser/camp.spec.ts` (the watchtower case)

**Interfaces:**
- Consumes: every frame from Tasks 3–5.
- Produces:
  - `map.json` gets the Meadow props and stations from "Mockup coordinates" above. `map.groundDecals` is ordered: forecourt, yards, dust, rings, flowers, steps, then the island cliffs and the bridge.
  - `MEADOW_PATHS` holds the 11 `meadowGround` polylines as screen `[x, y, w]` triples, copied verbatim. A ground vertex is dirt when its screen point lies inside any sample oval of half-width `w · 0.98` and half-height `w · 0.98 · 0.46`. Sample with the preview's `pathPoints` stepping: smoothstep width, with the `cos` wobble.
  - `MEADOW_YARDS` holds the dust ellipses, which are also dirt: the training yard, the four practice dusts, the three spar rings (the mockup's two plus (12.5, 20.5) for the third pair) and the two rest dusts.
  - The `camp` tileset keeps frame names `camp/<mask>/<variant>`. Its grass ramp comes from `landscape`'s meadow gradient and tufts. Its dirt edge rings come from `meadowGround` (`#afb361`, `#c5ac62`, `#d8ac6e`, core `#e1b27a`).
  - The fence: `palisade-y` at x = 3 and `palisade-x` at y = 3 (far), `rail-y` at x = 42 and `rail-x` at y = 42 (near). The gate gap is unchanged. No fence goes under a hall or tower.
  - Trees, bushes and decals: convert the explicit lists in `openGrounds` (fence stands, the corner and signature trees, the bushes) and in `meadowGround` (21 flower patches, 8 step runs). The random groves and the random outer forest are dropped. A piece whose tile is occupied, is a station, NPC post or dirt tile, or is within one tile of a station moves to the next free tile, or is dropped if none is within 1.
  - Island edge: the background shows outside the diamond (Task 7). Decals `island-cliff-x` and `island-cliff-y` hang below the y = 45 and x = 45 edges; they are drawn from `landscape`'s basalt slab loop, one 1-tile piece per seed. The decal `gate-bridge` at (43, 21) is the bridge deck from `landscape`, cut at the map's edge plus 96 px.
  - Path graph: the same node ids and edges. A node that is not on dirt or not walkable moves to the nearest tile that is both. Only the `rest` and `training` nodes are expected to move.

- [ ] **Step 1: Rewrite the position pins as Meadow pins (failing).**
  - `camp-beds`: `APPROVED_ANCHORS` becomes x ∈ {5, 8, 11, 14, 17, 20} × y ∈ {36, 40}, teal at 36. The aisle case becomes: for each bed, at least one of its two front tiles (y + 1) and one of its back tiles (y − 1) is walkable and prop-free, and the rows' x extent is 5–21. The sand case keeps its rule on the new ground.
  - `homes-art`: the house is at `[31, 37, 3, 3]`, not walkable, with interact `home`, outside Resting quarters. It keeps the other reservations.
  - `camp-npcs`: `keeps every round of today exactly as it was` becomes `keeps every round's id, look, name, period, actions and facings; only the forester's and the South Wall Patrol's posts move`. The spectator and placement equality case is removed: Task 1's capacity cases replace it. The bed-area case's sample points become aisle (12.5, 38.5) and bed (11.5, 36.5).
  - `camp-scenery`: the Christmas placements above, with lights and wreaths only on `palisade-*`.
  - `camp.spec.ts` `draws the guard behind the watchtower and fades the tower while he is selected`: the watch house replaces the watchtower. If no round passes behind any hall, pick the round that does (the North Wall Patrol behind the market halls) and rename the case.
  - `camp-capacity`: `KNOWN_HIDDEN_TODAY` becomes `[]`.
- [ ] **Step 2: Run, expect FAIL.** `npx vitest run tests/assets tests/domain/camp-npcs.test.ts tests/domain/camp-crowd.test.ts`.
- [ ] **Step 3: Implement** `buildCamp` with the Meadow layout, ground, decals and lights. Then move the NPC posts and recompute their step times; the North Wall Patrol's y = 5 leg now detours round the three halls. Move the rabbit loop and any crowd post the hidden test rejects, at most two tiles, and record why in a comment.
- [ ] **Step 4: Run, expect PASS.** Run `build-assets`, `--check`, `npx vitest run` (the whole unit suite) and `npm run typecheck`.
- [ ] **Step 5: Browser.** Run `camp.spec.ts`, `camp-talk.spec.ts`, `camp-life.spec.ts`, `live-camp.spec.ts`, `trip-replay.spec.ts` and `tournament.spec.ts` (development run), then the production run once.
- [ ] **Step 6: Commit** `feat(2.0.4 meadow): the Meadow layout, paths and fences, with every station, post and interaction kept`.

---

### Task 7: Scene: ground decals, water, blanket covers and lights

**Files:**
- Modify: `src/game/camp-scene.ts` (`buildGround`, `paintGround`, `buildProps`, the sleep branch near `const sleeping = …`, `BG`), `src/game/map-layer.ts` (decals in its baked ground; water background when `map.id === 'camp'`), `src/game/trip-camp-scene.ts` (`BG`), `src/game/assets.ts` (`MapProp.cover?: string`), `assets/source/generators/maps.mjs` (beds carry `cover: 'bedroll-<colour>-cover'`), `tests/browser/camp.spec.ts`

**Interfaces:**
- Consumes: `map.groundDecals` and bed `cover` (Task 6).
- Produces:
  - `WATER_BG = 0x338e9e` (the preview water's middle stop), used for the camp and for the camp chapters of a trip replay.
  - The ground chunk bounds include every decal frame's extent. Decals are stamped after the tiles, in list order, and again on WebGL restore.
  - A non-interactive cover image per bed. It is visible while a view with `sleeping === true` stands on the bed's head tile, at that view's container depth + 0.5, and hidden otherwise, including under reduced motion.

- [ ] **Step 1: Write the failing browser cases** in `tests/browser/camp.spec.ts`, in the fixture-guarded describe:
  - `covers a sleeper's legs with its blanket and still answers a click on them`: find a sleeper; the cover over its bed is visible and its depth is above the sleeper's. A click at the sleeper's legs (`SLEEP_HIT`) selects it. An empty bed's cover is hidden.
  - `taps on the Meadow buildings`: a tap on the forge's opaque pixels opens Weapons and on the armorer's opens Armor. A tap on the healer hall opens nothing (decision 3). A tap on the smith in front of the forge talks. A tap on the house opens Home.
  - `paints water around the island`: at minimum zoom, a corner canvas pixel equals `WATER_BG`.
  - The existing `repaints the baked ground after the WebGL context is lost and restored` now also checks a decal pixel.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** The existing `darkens the evening and lights the torches` case must still pass with the new lights; the camp keeps at least 6.
- [ ] **Step 4: Run, expect PASS.** The task check: unit suite, typecheck, the Task 6 specs (development), then the production run.
- [ ] **Step 5: Commit** `feat(2.0.4 meadow): ground decals, water around the island, and blankets over sleeping legs`.

---

### Task 8: Camera, Find my gladiator and the review captures for Avi

**Files:**
- Create: `tests/browser/meadow-review.spec.ts` (fixture-guarded; captures only when `TASK_SHOTS` is set)
- Modify: `tests/browser/camp.spec.ts` or the part 3 Find spec (`tests/browser/gladiator-sections.spec.ts`), whichever holds Find my gladiator after part 3

**Interfaces:**
- Consumes: the harness `window.__cloudiatorCamp` (`centerOn`, `screenOf`, `freezeClock`, `state`), part 3's Find my gladiator button.

- [ ] **Step 1: Write the case** `Find my gladiator keeps the owner visible and tappable in every zone`. For the owner placed in training, rest (asleep on a cot), merchants, the Arena and the gate (use the fixture worlds the existing Find case uses; vary the slot with `freezeClock`), press Find my gladiator in My gladiator › Overview. Then:
  - `screenOf(owner)` lies inside the canvas, at desktop 1280 × 720 and at phone 360 × 780;
  - the selection fade leaves no unfaded occluder over the owner's hit box;
  - a click at that point selects the owner.

  Also run the existing zoom, wheel, pinch, keyboard, camera-bounds and reduced-motion cases unchanged.
- [ ] **Step 2: Run** (development). It is expected to pass; if it fails, fix the layout (Task 6 values), not the camera.
- [ ] **Step 3: Capture for Avi.** With `TASK_SHOTS=C:/Avi/Studies/Projects/Cloudiator/logs/meadow-camp`, `meadow-review.spec.ts` writes `game-<view>-<day|night>-<1280|360>.png`. Views: Arena (the default view), Training, Quarters, Market and Gate, centred with `centerOn` on the mockup's view centres from `meadow.js` `meadowViews` and `world.js` `zones`, at zoom 1. Day is afternoon and night is evening, set with `freezeClock` as in the evening case. Then, with a scratch Playwright script that is not committed, open the mockup HTML offline (`file://`; it makes no network request). Choose Meadow, press each view's button, use N for night, and write `mockup-<view>-<day|night>-<1280|360>.png` at the same sizes. 40 images in all.
- [ ] **Step 4: Production run** of the specs this task changed (fixture cases skipped).
- [ ] **Step 5: Commit** the specs only (not the captures) as `test(2.0.4 meadow): Find keeps the owner in view; review captures beside the mockup`.
- [ ] **Step 6: Avi's look check.** The controller sends Avi the image pairs (SendUserFile) and goes on with Task 9 and the gate overnight; Avi approves or asks for changes in the morning with the question form. Nothing merges toward a release before he approves.

---

### Task 9: Stage the Wiki text

**Files:**
- Create: `docs/game-info/wiki-2.0.4-meadow-pending.md`. The earlier 2.0.4 Wiki files are all marked "Applied … Do not apply this file again", so this batch gets its own file in the same style: a title, a "Pending: apply at the Meadow release, on Avi's go" line, a size check against today's `wiki.draft.json` (40,000-byte limit), then the copy. If part 3 left an unapplied pending file, add a section to it instead.

- [ ] **Step 1: Write the copy.** One or two short sentences for the "Start in camp" topic, in plain player words. Name the timber fence, the open paths, the new Arena stands and halls, and the beds with woven blankets. State that every spot, shop and control works as before. At release, the `meadow-camp` Future Updates entry is removed. Do not edit `wiki.draft.json`, the Future Updates draft or the CHANGELOG; they change at release.
- [ ] **Step 2: Check** the size line by measuring `wiki.draft.json` plus the new sentences. Then run the release gate (Global Constraints) and keep its summary.
- [ ] **Step 3: Commit** `docs(2.0.4 meadow): stage the Wiki line for the Meadow release`.
