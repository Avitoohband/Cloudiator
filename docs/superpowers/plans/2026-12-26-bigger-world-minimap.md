# A bigger world and a minimap (2.1): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Past the camp island's shore the camera keeps going to five new shores that hold every dungeon, expedition, raid and The Deep. Each place has a plate, and a tap opens its card with Plan it. A minimap, closed until opened, shows the world, the view and a gold "You" dot.

**Architecture:**
- One world layout, ported from the approved mockup into a generator module, emits a small bundled `camp/world.json` (places, road, a 50 px ground grid). `src/game/world-map.ts` reads it.
- Each shore is new pixel art from its own generator, in one atlas (`camp-shores`) with one draw list per 512 px chunk (`camp/shores-scene.json`). The camp loads both on demand and bakes the chunks near the view into RenderTextures, a few stamps per frame, as `buildGround` does. It never loads the raid or dungeon sheets.
- The scene gets the world bounds, the plates and the taps; the shell gets the place card (through `goTo(row)`) and the map dock. They talk through new bridge events: `select-place`, `camera-view`, `camera-look` and `map-open`.

**Tech Stack:** Node asset generator (`assets/source`), Phaser 4.2.1, React 19 / Next.js 16 (read `node_modules/next/dist/docs/` before touching Next APIs), Vitest 5, Playwright 1.64.

**Spec:** `docs/superpowers/specs/2026-12-26-bigger-world-minimap-design.md` (approved by Avi 26 Dec). **Mockup** (read-only): `C:/Avi/Studies/Projects/Cloudiator/logs/map-mockup-20261226/mockup/`. Its `app.js` lines 6-101 hold the layout, lines 330-430 the minimap and plates, and `style.css` the dock and card positions.

**Execution:** subagent-driven (Avi, 26 Dec: "Subagent-driven (Recommended)").

**Lands after** the easier-menus 2.1 build ("That 2.1 work lands first"). 2.1 ships in two parts (Avi, 26 Dec: "Two parts (Recommended)"): the menus come in part 1, this world in part 2. The dock and the card measure the bars, so they hold either way.

## Global Constraints

**The world**
- World space is "the camp's iso screen space at zoom 1": "x −3150 to 3350 and y −1050 to 2650 (6500 × 3700), with the island in the middle". "The camera's bounds grow to this rectangle."
- The shores:
  - the dungeon coast (north): six entrances;
  - the expedition road (east mainland): seven signposts in level order (1, 5, 10, 15, 20, 25, 30) "along a road that climbs to snow";
  - the volcano (west): The Cinder Aerie "with the dragon Veyr";
  - the sea fortress (south-west): Ironwake Redoubt "with its cutter";
  - The Deep (south-east): "a whirlpool at sea, with standing stones".
- "The sea between the shores keeps the 2.0.6 life (boats, a rowboat between the dock and the pier, a sailboat, waves)."
- The island, its dock and the existing camp props do not change by one pixel; `public/assets/camp/map.json` stays byte-equal.
- Client and art only: no rules version, no server change, no travel. The activities and their own maps are unchanged.

**Moving and places**
- "Drag, the mouse wheel and pinch, with the same zoom limits" (0.5 to 3). The camera "stops at the world's edge instead of the island's". Zoom in, Zoom out and Find work as today; "Reset zoom also brings the view back to the camp".
- "Every place has a plate with its name and level, always shown"; above the player's level, a lock. "On PC, pointing at a place highlights it."
- The card shows "the place's picture (the Schedule card's art), its kind (for example "Dungeon · party of 3"), its name, one short line, its facts (level, stamina, when it runs), and the buttons Plan it and Close, which stay in view".
- Plan it calls `goTo(row)`. A locked place shows `lockText(row)` (`🔒 Level ${row.level} needed`) in place of Plan it.
- A press that moves more than `CLICK_TRAVEL_PX` (6) is a drag, not a tap.

**The minimap**
- The Map button sits bottom right, above the camp bar: a "Map" chip on desktop, a round 48 px button on a phone.
- It starts closed; the button opens it and × closes it. The choice is kept in local storage under `cloudiator.map.v1`.
- Desktop: a 268 px panel above the camp bar on the right. Phone: across the width above the camp bar; "opening it closes an open place card".
- It draws "land, sea, snow, the road", a frame for the view, and "a pulsing gold dot labelled "You"". "Clicking or dragging on it moves the view there."
- The dot is at the camp, or "out on an expedition, a dungeon, a raid or The Deep, at that place on its shore".
- It "shows only what the camp itself shows at that moment". It "never covers the camp bar, the Find bar or the menu", and with the menu at the bottom it sits above the menu's names.

**Speed and look**
- The shores are drawn once into 512 px chunks and cached; "only the chunks in view are drawn, and animations off screen pause"; under reduced motion "the whirlpool, the dragon and the boats stand still".
- "The camp's frame rate on a phone and the browser tests' time on the GPU-less runner must stay as they are today."
- The art is the Meadow style, drawn by Codex or Claude (Codex is back for art since 26 Dec; see Working rules): each shore's ground, cliffs and scenery "drawn new, with no recoloured reuse". "The dragon Veyr, the Ironwake cutter, the whirlpool may appear as they are." "Avi previews each shore's art before merge."
- Text follows the easier-menus tiers at the default size (Medium), rendered size = computed × every zoom: Heading (a card's name) 27-32 px; Name (card lines, buttons) 19-24 px; Body 18 px; Label (chips, facts) 15-16 px; Chrome at least 13 px.

**Working rules**
- `PW` = the private Playwright config the gate uses, `node_modules/.cache/pw-design-tcp.config.mjs`.
- **Task check** (part of every task's last run step):
  - `npx.cmd vitest run <the task's unit files>` and `npx.cmd tsc --noEmit`;
  - when art or data changed, `node assets/source/build-assets.mjs`, then `--check` (no missing, stale or orphan file);
  - the task's browser specs in dev mode: `npx.cmd playwright test --config PW <specs>`. Rerun with `--workers=1` before reading a failure that looks like load.
- **Production skip run:** a task that adds fixture-only or signed-in browser cases runs them once in production mode, serialized after the isolated build, per `docs/operations/verification-gates.md#fixture-only-browser-cases-in-the-production-run`. Every new case reports skipped. Build and browser never share `.next/browser-test`.
- Group skip lines:
  - fixture groups: `test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The camp harness runs on the fixture preview only.');`
  - signed-in groups: `... 'Signed-in menus use development-only routed data.');`
- Browser sizes: `test.beforeEach(({ page }, info) => page.setViewportSize(info.project.name === 'mobile' ? { width: 384, height: 646 } : { width: 1280, height: 720 }))`. Fixture URL: `/game/?mode=fixture&rules=v4` (Aster, level 1).
- `<logs>` = `C:/Avi/Studies/Projects/Cloudiator/logs/bigger-world-YYYYMMDD/`, outside the repo, for review pages and speed numbers.
- **Art by Codex:** the controller may hand a task's drawing (its shore generator files) to Codex as a brief: one Codex job at a time, no `src/` or `supabase/` edits, no commits. The implementer then wires, tests and commits as the task says. If Codex is out of credits, wait for it or let Claude draw, as Avi decides.
- `zz-*` files are never committed; `.superpowers/` and `codex-evidence/` stay untracked. Release steps are not in this plan.
- Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Rulings in this plan (*mine*, for Avi to see in the review)

- **R1.** Reset zoom goes to zoom 1, centred on the camp's opening view: `worldToScreen(arena.centre[0], arena.centre[1] + 4)`. A follow keeps going.
- **R2.** Plates are 15 px bold (the Label tier, not the mockup's 12 px) and keep one size at every zoom. Overlaps fade to 0.3 as camp names do. A locked plate reads `🔒 Lv 17`.
- **R3.** Card copy:
  - the short lines are the mockup's (each 12 words or fewer, so no ⓘ);
  - the kinds: "Dungeon · party of 3", "Expedition · solo", Ironwake "Raid · solo or party", The Deep "The Deep · solo";
  - The Cinder Aerie is "Dungeon · party of 2 to 3", with the dungeon mark: the Wiki calls it "a level 30 dungeon with its own map", where the mockup said Raid.
- **R4.** Only a player with a gladiator gets Plan it. Anyone else gets Close only, with locks as at level 1.
- **R5.** The dot:
  - the gladiator's feet while the camp draws it (including the walk to the gate);
  - else the anchor of the place it is away at, if that shore is drawn;
  - else none (at home, an unknown raid site, a visitor).
- **R6.** The minimap shows a shore's land once the camp has its art, and a place's mark once its plate shows. Opening the minimap starts the shores loading.
- **R7.** A plate shows once its shore is drawn. If the shore art fails, the sea shows, no plate shows, and the camp works.
- **R8.** The boats take the mockup's routes at the 2.0.6 smoothness (no 50 ms step over 1 px): the rowboat 120 s there and back, the sailboat 200 s a lap.
- **R9.** On a phone the card sits above the camp bar (the mockup's 8 px from the bottom would cover it), and the Map button hides while the card is open.
- **R10.** Veyr, the cutter, the whirlpool and the standing stones are copied pixel for pixel from the generator calls the build already makes.
- **R11.** The 16 places are buttons in the tab order: focus glides the view to the place and rings it; Enter opens the card.
- **R12.** Baked chunks kept: those in view plus 8 (1 MB each).

## Review Focus

1. **A phone zoomed out over the road:** overlapping plates fade, the pointed or focused one stays whole, none disappears. Tested in Task 10.
2. **A viewer without a gladiator:** plates and cards show, with no Plan it and no dot. Tested in Tasks 11 and 12.
3. **The gladiator leaving the camp:** the dot follows the walk to the gate, then sits at the dungeon. It shows nothing for an unknown raid site or at home. Tested in Task 12.
4. **384×646, stacked camp bar, menu rail at the bottom:** the Map button, the minimap and the card never meet the bars, the rail's names or the ☰. Tested in Tasks 11 and 12.
5. **A failed shores load, a lost WebGL context, a long pan:** the sea and the camp stay, chunks repaint, at most in-view + 8 are kept. Tested in Task 5.

---

**Before Task 1: speed baselines (not a task).** Run these on the untouched branch head, with nothing else running.
- **Phone:** three runs of `PLAYWRIGHT_PERF_PORT=3110 PERF_RESULTS=<logs>/speed/before-N.json npx.cmd playwright test --config tests/performance/playwright.perf.config.ts --project pixel-7-cpu-4x`. Keep the `camp` phase's median and p95.
- **GPU-less:** the production export of `tests/browser/camp.spec.ts` and `tests/browser/game-info.spec.ts`, one worker, with `.superpowers/ci-swiftshader-20261202/pw-emulate.config.mjs` and `run-pinned.ps1`, per that folder's README. Keep each case's time.

### Task 1: The world layout

**Files:**
- Create: `assets/source/generators/world-layout.mjs`, `src/game/world-map.ts`
- Modify: `assets/source/build-assets.mjs` (`emitJson('camp/world.json', worldData(), src('generators/world-layout.mjs'))`; manifest `campWorld: { data: 'camp/world.json' }`), `src/game/assets.ts` (statically import `WORLD_DATA` as `WATER_SCENE_DATA` is; `AssetManifest.campWorld`)
- Test: `tests/assets/world-layout.test.ts`, `tests/domain/world-map.test.ts`

**Interfaces:**
- Produces in `world-layout.mjs`:
  - `WORLD = { x: -3150, y: -1050, width: 6500, height: 3700 }`, `CHUNK = 512`.
  - Ported from the mockup with the same numbers and noise seeds: `northY`, `coastX`, `blob`, `zoneAt(tx, ty)` (returns `'dungeon-coast' | 'expedition-road' | 'volcano' | 'sea-fortress' | 'camp' | null`, tested at tile centres), `snowAt(sx, sy)` (the `SNOW` circles and x > 2860), `ROAD`, `along(t)`.
  - `FERRY = [[830, 1185], [1700, 1300]]`: the dock end, then the pier end, which is the one source for the pier.
  - `PLACE_ANCHORS`, `FOOTPRINT` and `worldData()`.
- Anchors and footprint boxes (relative to the anchor; a shore task may adjust its own within the tests):
  - Dungeons at y −470, west to east: wolf-den −1300, raider-stronghold −800, troll-hall −300, siltgate-cistern 250, ashvault-foundry 760, skychain-bastion 1270; box `{ x: -110, y: -170, width: 220, height: 190 }`.
  - Signposts at `along(0.1 + i × 0.122)`, offset ±34/±14 alternately, for woodland, outpost, mountain, slatewater-ford, cinderstep-pass, stormglass-ridge, sunbreak-summit; box `{ x: -60, y: -120, width: 120, height: 136 }`.
  - cinder-aerie (−2330, 400), box `{ x: -200, y: -300, width: 400, height: 340 }`.
  - ironwake-redoubt (−1430, 1700), box `{ x: -660, y: -270, width: 910, height: 370 }`.
  - deep (1060, 2040), box `{ x: -214, y: -56, width: 428, height: 184 }`.
- `world.json`: `{ world, chunk, places: [{ key, shore, kind, at: [x, y], box }], road, ferry, grid: { cell: 50, cols: 130, rows: string[74] } }`. A cell holds the letter of the tile under its centre: `s` sea, `c` camp, `n` dungeon coast, `e` mainland, `v` volcano, `f` fortress, `w` snow.
- Produces in `world-map.ts`:
  - `ShoreId = 'dungeon-coast' | 'expedition-road' | 'volcano' | 'sea-fortress' | 'deep'`;
  - `PlaceKey = Exclude<CardKey, 'training' | 'rest' | 'arena'>` (16 keys);
  - `PlaceKind = 'dungeon' | 'expedition' | 'raid' | 'deep'` (the aerie is `'dungeon'`, R3);
  - `WorldPlace = { key: PlaceKey; shore: ShoreId; kind: PlaceKind; at: Point; box: Rect }`;
  - `Ground = 'sea' | 'camp' | 'snow' | Exclude<ShoreId, 'deep'>`;
  - `WORLD`, `PLACES`, `ROAD`, `FERRY`;
  - `groundAt(x: number, y: number): Ground` (outside `WORLD` → `'sea'`);
  - `placeByKey(key): WorldPlace`;
  - `placeAt(point: Point, slop = 6): PlaceKey | null` (inside a box ± slop; on a tie, the nearest anchor);
  - `placeOfLocation(location: CampLocation, raid: RaidSite | null): PlaceKey | null`.

- [ ] **Step 1: Write the failing tests.**
  - `world-layout.test.ts`:
    - `'puts each shore where the spec says'`: `groundAt` is dungeon coast at (0, −800), mainland at (2800, 1200), volcano at (−2330, 430), fortress at (−1430, 1730); sea at (0, −200), (−1900, 1250), (1060, 2100), (1300, 1250); camp at (0, 736); snow at (−300, −590) and (3200, 400).
    - `'lays a 50 px grid over the whole world'`: 74 rows of 130 letters from `scnevfw`.
    - `'keeps open sea around the island'`: no land cell within 100 px of a camp cell.
  - `world-map.test.ts`:
    - `'keeps every place inside the world'`.
    - `'keeps the places apart'`: every pair of boxes at least 24 px apart.
    - `'stands every place on its own shore'`: the anchor's ground is its shore's, or `'snow'`; `deep` is sea.
    - `'matches every place to an activity the Schedule knows'`: the sorted keys equal `activityCards(RULES_V4)`'s without training, rest and arena, and `activityRows(RULES_V4, 30, '24', { offsetMinutes: 0 })` has each.
    - `'orders the coast west to east and the road by level'`: the dungeons by `at.x` in the order above; signpost levels along `ROAD` 1, 5, 10, 15, 20, 25, 30, each within 60 px of it.
    - `'finds the place under a point with 6 px of slack'`: an anchor → its key; 5 px outside the box → the key; 7 px → `null`; open sea → `null`.
    - `'names the place a gladiator is away at'`: `'expedition:woodland'` → `'woodland'`; `'dungeon:siltgate-cistern'` → `'siltgate-cistern'`; `'deep'` and `'deep:20'` → `'deep'`; `'raid'` with `'cinder-aerie'` → `'cinder-aerie'`; `'raid'` with `null` → `null`; `'camp'`, `'rest'`, `'arena'`, `'training'`, `'tournament'` and `'orientation'` → `null`.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/assets/world-layout.test.ts tests/domain/world-map.test.ts`. Expected: FAIL (modules not found).
- [ ] **Step 3: Port, emit and wire** as above.
- [ ] **Step 4: Run the tests and the Task check.** Expected: PASS; `camp/map.json` unchanged.
- [ ] **Step 5: Commit** the files with `public/assets/camp/world.json` and `public/assets/manifest.json`: `git commit -m "feat(2.1): the world layout past the camp's shore"`

### Task 2: The camera reaches the world's edge, and finds its way back

**Files:**
- Modify: `src/game/camera.ts`, `src/game/bridge.ts`, `src/game/camp-scene.ts`
- Test: `tests/domain/scene-layout.test.ts` (the `'camera limits'` describe), `tests/browser/camp.spec.ts`

**Interfaces:**
- Consumes: `WORLD`, `ShoreId`, `PlaceKey`.
- Produces in `camera.ts`:
  - `GLIDE_MS = 350`;
  - `glide(from: ViewState, to: Point, elapsedMs: number, bounds: Rect): ViewState`: ease-out `1 − (1 − k)³` with `k = min(1, elapsedMs / GLIDE_MS)`, clamped by `clampView`;
  - `sameView(a: CameraView | null, b: CameraView): boolean`: the view and `you` rounded to whole px, and equal arrays.
- Produces in `SceneEvents`:
  - `'camera-look': { x: number; y: number; animate: boolean }` (UI→scene; stops a follow; jumps under reduced motion);
  - `'map-open': { open: boolean }` (UI→scene);
  - `'camera-view': CameraView` (scene→UI), where `export type CameraView = { view: Rect; zoom: number; you: Point | null; shores: readonly ShoreId[]; places: readonly PlaceKey[] }`.
- Produces in the scene:
  - `bounds = WORLD` (the light overlay sizes itself from it);
  - Reset zoom does R1;
  - `camera-view` only while the map is open: once at open, then at most every 66 ms when `!sameView`;
  - `you` = the feet of `deps.focusId()`'s view while drawn. `shores` and `places` stay `[]` until Tasks 5 and 10.

- [ ] **Step 1: Write the failing tests.**
  - `scene-layout.test.ts`:
    - `'keeps the view inside the world after an extreme pan, far past the island'`: `panBy` by ±1e6 keeps `worldView` within −3150/3350 × −1050/2650, at zoom 0.5, 1 and 3, for 1280×720 and 384×646.
    - `'reaches the world's corners'`: at zoom 1 and 1280×720, `clampView` of (−3150, −1050) → centre (−2510, −690); of (3350, 2650) → (2710, 2290).
    - `'glides to a point in 350 ms, easing out'`: 0 ms → start; 175 ms → 87.5% of the way; 350 and 1000 ms → target.
    - `'tells a changed view from an unchanged one'`: 0.4 px → same; 1 px, a new `you` or a new shore → changed.
  - `camp.spec.ts`:
    - `'stops the camera at the world's edge, not the island's'`: `camera.bounds` equals the world rect; after 14 drags from the canvas's top left to its bottom right (85% of it), `worldView.x` is −3150 ± 1 and `worldView.y` is −1050 ± 1.
    - `'Reset zoom brings the view back to the camp'`: zoom in twice, `camera-look` (2700, 700) unanimated, then `camera-zoom` `reset` → zoom 1 and the centre at R1's point ± 1 (arena from `public/assets/camp/map.json`).
    - `'glides where camera-look points'`: (0, −600) animated; at 100 ms between start and target; at 500 ms the target ± 1.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/domain/scene-layout.test.ts`. Expected: FAIL (`glide`, `sameView` missing).
- [ ] **Step 3: Implement.**
  - Swap `bounds` for `WORLD`, and add the reset branch to the `'camera-zoom'` listener.
  - Add the `'camera-look'` and `'map-open'` listeners beside it, with the glide stepped in `tick`.
  - Emit `camera-view` from `syncCamera`/`tick`.
  - Leave the rest of `tick` and every other listener unchanged.
- [ ] **Step 4: Run the tests and the Task check** with `camp.spec.ts`. Expected: PASS, the existing camera, zoom and water cases included.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the camera reaches the world's edge; Reset zoom returns to the camp"`

### Task 3: The sea grows to the world

**Files:**
- Modify: `src/game/water-layer.ts`, `assets/source/generators/meadow-water.mjs`
- Test: `tests/domain/water-layer.test.ts`, `tests/assets/meadow-water-scene.test.ts`

**Interfaces:**
- Consumes: `WORLD`, `groundAt`.
- Produces:
  - the water area = `WORLD` ± `MARGIN`, rounded to `WAVE_PERIOD`;
  - the exported `WATER_STARS`: today's spacing and seed over `WORLD`, on sea cells only;
  - `waterPlan(scene, nowMs, reduced, view: Rect | null = null)`: with a view, only shines within view ± `VIEW_MARGIN`; the layer passes the camera's view;
  - in `meadow-water.mjs`, `lap(frame, seconds, cx, cy, rx, ry, points = 16)`: a closed ellipse in screen px, stored in tile coordinates like `drift`. The boats become `[lap('sailboat', 200, -2050, 1250, 520, 170), drift('rowboat', 42, 795, 230, 29, 6)]`; the rowboat moves in Task 6.

- [ ] **Step 1: Write the failing tests.**
  - `water-layer.test.ts`:
    - `'sparkles in a few places at a time, each for about a second'` now passes the view `{ x: -1408, y: 64, width: 2560, height: 1440 }` and keeps its bounds (above 5, below 150).
    - New `'sparkles over the open sea of the whole world, never over land'`: every star inside `WORLD` on `'sea'`; at least 20 in each quarter about (100, 800).
    - New `'lists only the sparkles in view'`: for `{ x: 2400, y: 1500, width: 800, height: 600 }`, every shine within it ± 220.
  - `meadow-water-scene.test.ts`:
    - `'keeps both closed drifts in view and their hulls apart at every phase'` becomes `'keeps both boats on open sea inside the world, hulls apart, at every phase'`: frames `['rowboat', 'sailboat']`; loops closed with more than 2 distinct points; at least 30 s. At 64 phases (`waterPlan`'s uniform segments), `hull()` is inside `WORLD`, touches only `s` cells and no place box. The two loops' hull boxes do not meet.
    - New `'laps the sailboat round the open sea west of the island in 200 s'`: every loop point on the ellipse ± 1 px.
    - The fish test also asserts each fish's cell is `s`.
  - The existing step, turning, reduced-motion and fish tests stay as they are.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/domain/water-layer.test.ts tests/assets/meadow-water-scene.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement,** then rebuild the assets.
- [ ] **Step 4: Run the tests and the Task check** with `camp.spec.ts`. Expected: PASS; `'the water around the camp moves'` still finds 2 boats.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the sea and its sailboat reach the whole world"`

### Task 4: The shores kit and the dungeon coast

**Files:**
- Create: `assets/source/generators/shores-kit.mjs`, `assets/source/generators/shore-dungeon-coast.mjs`
- Modify:
  - `assets/source/build-assets.mjs`:
    - `addAtlas('camp-shores', 'camp/shores.png', SHORES.flatMap(s => s.frames), 'environment', src('generators/shores-kit.mjs'), { maxWidth: 2048, padding: 2 }, inputs)`;
    - `emitJson('camp/shores-scene.json', shoresScene(SHORES), …)`;
    - manifest `campShores: { atlas: 'camp-shores', scene: 'camp/shores-scene.json' }`.
  - `src/game/assets.ts`: `ATLAS_DATA['camp/shores.json']`, `AssetManifest.campShores`, `ShoreScene`, `ShoreLife`.
  - `assets/source/tools/review-sheets.mjs`: `--shores [dir]` with an optional `--shore <id>`.
- Test: `tests/assets/camp-shores.test.ts`

**Interfaces:**
- Produces:
  - `ShoreArt = { id: ShoreId; frames: Frame[]; draws: { frame: string; x: number; y: number; layer: 'ground' | 'face' | 'foam' | 'scenery'; place?: PlaceKey }[]; life: ShoreLife[] }` (x and y = the frame's top-left in world px);
  - `ShoreLife = { kind: 'dragon' | 'swirl'; frames: string[]; x: number; y: number; scale: number }`;
  - `ShoreScene = { atlas: 'camp-shores'; chunk: 512; shores: ShoreId[]; frames: string[]; chunks: Record<string, number[]>; life: ShoreLife[] }`, chunk ids `'cx,cy'` counted from `WORLD.x`/`WORLD.y`. Each chunk holds `[frameIndex, x, y]` triples in paint order, and a draw is listed in every chunk its rect meets.
- Produces in `shores-kit.mjs`:
  - `landTiles(shore)`: the mockup's tile loops over tx −90..145 and ty −95..140, camp tiles excluded;
  - `cliffEdges(tiles)`: +x and +y edges facing sea, with 44 px faces;
  - `paintOrder(draws)`: ground, faces, foam, then scenery by feet y, then x;
  - `shoresScene(shores)`.
- Produces in `shore-dungeon-coast.mjs`: `dungeonCoast(): ShoreArt`, frames `coast/…`.
- Art: the coast's own ground (moss, stone, short grass), cliffs with foam, pines, boulders, the two snow-capped peaks, and six entrances that each look like their dungeon (wolf cave, raider palisade, troll doors, Siltgate's inlet stairs, Ashvault's forge gate, Skychain's chained gate).

- [ ] **Step 1: Write the failing tests.**
  - `'packs the shore art on one content-named page no larger than 2048 px'`: the image name matches `/^camp\/shores\.[0-9a-f]{10}\.png$/`; both sides are at most 2048 px.
  - `'draws each shore inside the world and on its own land'`: every draw rect is inside `WORLD`; every `ground` draw's tile centre has its shore's ground or `'snow'`.
  - `'keeps each place's own pieces inside its box'`: every `place` draw is inside `placeByKey(place).box`, and each of the six dungeons has one.
  - `'splits the draws into 512 px chunks without losing or doubling one'`: the chunks listing a draw are exactly those its rect meets, in `paintOrder`.
  - `'lists the dungeon coast among the drawn shores'`.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/assets/camp-shores.test.ts`. Expected: FAIL.
- [ ] **Step 3: Draw, wire and add the review sheet.** It writes into `<logs>/review/` with an `index.html`:
  - `dungeon-coast.png`: the shore at 1× from the chunks, over `WATER_BG`;
  - `dungeon-coast-places.png`: each entrance at 3× with its box and plate spot;
  - `dungeon-coast-pieces.png`: every new frame at 4×;
  - `dungeon-coast-beside.png`: beside the dungeon maps' floors, so the art is visibly new.
- [ ] **Step 4: Run the tests, the Task check,** and `node assets/source/tools/review-sheets.mjs --shores <logs>/review --shore dungeon-coast`. Expected: PASS and four images.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the shores kit and the dungeon coast art"`
- [ ] **Step 6: STOP for Avi.**
  - Report the review page to the coordinator, who asks Avi with the question form: "Approve the dungeon coast (Recommended)" / "Change it".
  - Tasks 6-9 and 13 wait for the answer; Tasks 5 and 10-12 do not depend on the look.
  - Changes go into this task's files, with the sheet re-run before the next shore.

### Task 5: The camp draws the shores

**Files:**
- Create: `src/game/shore-layer.ts`
- Modify: `src/game/camp-scene.ts`:
  - create the layer after the water layer and call `update` in `tick`;
  - `repaint` from the existing `RESTORE_WEBGL` handler; `want()` on `map-open` `{ open: true }`;
  - fill `CameraView.shores`; add `CampDebugState.shores: ShoreLayerDebug | null`.
- Test: `tests/domain/shore-layer.test.ts`, `tests/browser/world-map.spec.ts` (new; group `'the shores'`, fixture)

**Interfaces:**
- Consumes: `ShoreScene` and `manifest.campShores`; the camp's existing `onDemandAtlases` loader (its fetch reads `ATLAS_DATA`); `groundAt`.
- Produces:
  - `SHORE_DEPTH = -10_000_015` (above fish, foam and the path of light, below the boats) and `LIFE_DEPTH = -10_000_014`;
  - `STAMPS_PER_FRAME = 128`, `SPARE_CHUNKS = 8`, `LOAD_MARGIN = 256`;
  - `shoresNear(view: Rect, margin: number): boolean`: the view ± margin meets a cell that is neither `s` nor `c`;
  - `chunksNear(view: Rect, scene: Pick<ShoreScene, 'chunk' | 'chunks'>, margin: number): string[]`: listed chunks meeting it, nearest the centre first;
  - `toEvict(seen: readonly string[], inView: ReadonlySet<string>, spare: number): string[]`: least recently seen first;
  - `lifePlan(life, nowMs: number, reduced: boolean, view: Rect): { frame: string; x: number; y: number; visible: boolean }[]`:
    - the dragon shows `frames[1]` when `Math.floor(t / 0.55) % 4 === 0`, else `frames[0]`, with y + `Math.sin(t × 1.6) × 3`;
    - the swirl shows `frames[Math.floor(t × 8) % n]`;
    - reduced: frame 0, no bob; outside the view ± 64: not visible, last frame kept;
  - `ShoreLayerDebug = { state: 'idle' | 'loading' | 'in' | 'failed'; shores: ShoreId[]; baked: string[]; visible: string[]; life: { kind; frame; x; y; visible }[] }`;
  - `createShoreLayer(P, scene, deps: { atlas: string; atlases: Pick<OnDemandAtlases, 'ready' | 'state'>; load(): Promise<ShoreScene> }): { want(): void; update(view: Rect, nowMs: number, reduced: boolean): void; repaint(): void; shores(): readonly ShoreId[]; debug(): ShoreLayerDebug; destroy(): void }`.
- Behaviour:
  - `load` is a dynamic `import()` of `public/assets/camp/shores-scene.json` (its own content-hashed chunk). `update` calls `want()` when `shoresNear(view, LOAD_MARGIN)`.
  - Chunks bake into 512 px RenderTextures with at most `STAMPS_PER_FRAME` stamps per frame. A chunk shows once complete, and only while it meets the view.
  - A failed atlas or import → `'failed'` for the visit: nothing drawn, `shores()` is `[]`.

- [ ] **Step 1: Write the failing tests.**
  - Unit:
    - `'starts loading only when the view nears a shore'`: the opening view (1280×720, zoom 1) → `false`; centred on (0, −700) → `true`.
    - `'lists the chunks in view, nearest the centre first'`.
    - `'keeps the chunks in view and eight more, dropping the least recently seen'`.
    - `'steps the dragon and the whirlpool on the clock, and stands them still with reduced motion'` (t = 0, 0.3, 0.6 s).
    - `'stops stepping life off screen'`.
  - Browser:
    - `'loads nothing for the shores while the view stays on the island'`: `shores.state` is `'idle'`, and no request URL contains `camp/shores`.
    - `'draws the chunks in view, and only those'`: `camera-look` (0, −600) → `'in'` with chunks visible, each meeting `camera.worldView`. After a pan from the west edge to the east edge, `baked.length <= visible.length + 8`.
    - `'repaints the shore after the WebGL context is lost and restored'`: as camp.spec's ground case, looking north; under 2% of pixels differ.
    - `'leaves the sea and a working camp when the shore art fails to load'`: `page.route('**/assets/camp/shores.*.png', route => route.abort())`, look north → `'failed'`, `ready` true, and the camp keeps stepping frames.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/domain/shore-layer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, the Task check** with `world-map.spec.ts` and `camp.spec.ts`, **and the production skip run.** Expected: PASS; the new cases are skipped in production.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the camp bakes the shores near the view on demand"`

### Task 6: The expedition road (new art)

**Files:**
- Create: `assets/source/generators/shore-expedition-road.mjs` (`expeditionRoad(): ShoreArt`, frames `road/…`)
- Modify:
  - `assets/source/build-assets.mjs`: add it to `SHORES`;
  - `assets/source/generators/meadow-water.mjs`: `ferry(frame, seconds, from, to, points = 16)`, a there-and-back loop of evenly spaced points. The rowboat becomes `ferry('rowboat', 120, FERRY[0], FERRY[1], 16)`, and any fish within 2 tiles of its loop box moves.
- Test: `tests/assets/camp-shores.test.ts`, `tests/assets/meadow-water-scene.test.ts`

**Interfaces:**
- Consumes: Task 4's kit, `ROAD`, `FERRY`, `snowAt`.
- Art: the mainland's own ground and coast cliffs, a new timber pier ending at `FERRY[1]`, the road climbing to the snow, seven signposts with a symbol each, and trees thinning as it climbs.

- [ ] **Step 1: Write the failing tests.**
  - `'lays the road from the pier to the snow with a signpost for each expedition'`: road draws within 40 px of `ROAD`; each signpost inside its box; `snow` ground past x 2860.
  - `'rows between the dock and the pier in 120 s, there and back'`: 33 points, segment lengths equal ± 1 px, ends within 3 tiles of the dock's end (46.7, 23) and of the pier.
  - Task 3's on-sea and fish tests hold for the new route.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Draw it, route the rowboat, move the fish.**
- [ ] **Step 4: Run the tests and the Task check,** then `--shore expedition-road`. The beside sheet shows the woodland, outpost and mountain ground. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the expedition road, its pier and the rowboat's crossing"`
- [ ] **Step 6: STOP for Avi,** as in Task 4: "Approve the expedition road (Recommended)" / "Change it".

### Task 7: The volcano (new art) and Veyr

**Files:** Create `assets/source/generators/shore-volcano.mjs` (`volcano(): ShoreArt`); Modify `build-assets.mjs`; Test `tests/assets/camp-shores.test.ts`.

**Interfaces:**
- Copies: `veyr/idle` and `veyr/wing` from `renderRaidArt()` (`generators/raid-art.mjs`), as `volcano/veyr-idle` and `volcano/veyr-wing`.
- Life: `{ kind: 'dragon', frames: ['volcano/veyr-idle', 'volcano/veyr-wing'], x, y, scale: 2 }` on the roost.
- Art: new ash and basalt ground, glowing cracks, cliffs, and the summit roost, inside `VOLCANO`.

- [ ] **Step 1: Write the failing tests.**
  - `'copies Veyr pixel for pixel from the raid sheet'`: against `public/assets/raids/actors.*.png`.
  - `'perches the dragon inside The Cinder Aerie's box'`: at scale 2.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Draw it.**
- [ ] **Step 4: Run the tests, the Task check and the sheet** (`--shore volcano`). Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the volcano and Veyr's roost"`
- [ ] **Step 6: STOP for Avi:** "Approve the volcano (Recommended)" / "Change it".

### Task 8: The sea fortress (new art) and the cutter

**Files:** Create `assets/source/generators/shore-sea-fortress.mjs` (`seaFortress(): ShoreArt`); Modify `build-assets.mjs`; Test `tests/assets/camp-shores.test.ts`.

**Interfaces:**
- Copies: `cutter` from `renderRaidProps('ironwake-redoubt')` (`generators/raid-maps.mjs`), moored at the anchor + (−520, +60).
- Art: new grey stone ground, cliffs, and the redoubt's walls and towers seen from the sea, with nothing recoloured from the raid map.

- [ ] **Step 1: Write the failing tests.**
  - `'copies the Ironwake cutter pixel for pixel'`.
  - `'moors the cutter at sea inside Ironwake Redoubt's box'`: its footprint cells are `s`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Draw it.**
- [ ] **Step 4: Run the tests, the Task check and the sheet** (`--shore sea-fortress`, beside the raid map's tiles). Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the sea fortress and its cutter"`
- [ ] **Step 6: STOP for Avi:** "Approve the sea fortress (Recommended)" / "Change it".

### Task 9: The Deep (new art), the whirlpool and the stones

**Files:** Create `assets/source/generators/shore-deep.mjs` (`deep(): ShoreArt`); Modify `build-assets.mjs`; Test `tests/assets/camp-shores.test.ts`.

**Interfaces:**
- Copies:
  - `whirlpool` from `renderExpeditionProps('siltgate-cistern')` (`generators/props.mjs`), baked;
  - `tooth/0..3` and `singing-stone` from `renderExpeditionProps('deep')`, at the anchor ± 250/255 and + (200, −70).
- Life: `{ kind: 'swirl', frames: ['deep/swirl-0' … 'deep/swirl-7'], x, y, scale: 1 }`, new frames of turning foam arcs (after the mockup's).
- Art: new rocks round the stones.

- [ ] **Step 1: Write the failing tests.**
  - `'copies the whirlpool and the standing stones pixel for pixel'`.
  - `'turns the swirl through eight new frames over the whirlpool'`: the frames differ from each other and lie inside The Deep's box.
  - `'lists all five shores'`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Draw it.**
- [ ] **Step 4: Run the tests, the Task check and the sheet** (`--shore deep`). Expected: PASS; the atlas is still at most 2048 px a side.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): The Deep's whirlpool and standing stones"`
- [ ] **Step 6: STOP for Avi:** "Approve The Deep (Recommended)" / "Change it".

### Task 10: Places on the map

**Files:**
- Create: `src/game/place-layer.ts`, `src/features/world/place-text.ts`, `src/features/world/place-card.ts`
- Modify:
  - `src/game/camp-scene.ts`: the layer; hover in `POINTER_MOVE`; in `POINTER_UP`, a click nothing else took → `placeAt` (6 world px) → emit; handle methods; debug; `CameraView.places`;
  - `src/game/bridge.ts`;
  - `src/game/GameViewport.tsx`: the `places` prop, place buttons built like the pet buttons, and the hook's `placeScreen`;
  - `src/game/GameViewport.module.css`: `.placeControl` with the `.petControl` rules;
  - `src/features/shell/CampShell.tsx`: pass `places`.
- Test: `tests/domain/place-layer.test.ts`, `tests/features/place-card.test.ts`, `tests/browser/world-map.spec.ts` (group `'places'`)

**Interfaces:**
- Consumes: `PLACES`, `placeAt`; `shoreLayer.shores()`; `CameraView`; `activityRows`, `ActivityRow`, `tidyLabels`, `FADED_LABEL_ALPHA`.
- Produces in `place-layer.ts`:
  - `PlacePlate = { key: PlaceKey; name: string; level: number; locked: boolean; label: string }`;
  - `PlaceControl = { key: PlaceKey; label: string; x: number; y: number; width: number; height: number; onScreen: boolean }` (CSS px);
  - `PLATE_FONT_PX = 15`, `PLATE_HEIGHT = 26`, `PLATE_LIFT = 12`;
  - `KIND_COLOURS = { dungeon: 0xb98cf0, expedition: 0x8fd16a, raid: 0xff6b4a, deep: 0x6fd3ff }`. The plate border turns gold when its place is hovered or focused, and then the ring shows: `0xf2c66b`, 3 px, 192 × 80, 6 px below the anchor;
  - `plateParts(plate): { name: string; level: string }`, where `level` is `Lv N` or `🔒 Lv N`;
  - `layoutPlates(items: readonly { key: PlaceKey; anchorX: number; top: number; width: number }[], cam: { worldView: Rect; zoom: number }, canvas: { width: number; height: number }, pinned: PlaceKey | null): { key; x; y; visible; alpha }[]`:
    - screen px; `y = (top − worldView.y) × zoom − PLATE_LIFT − PLATE_HEIGHT`;
    - visible within the canvas ± 120 across and ± 30 up and down;
    - overlaps faded with `tidyLabels`; the pinned plate stays at 1.
  - Plates sit at `NAME_DEPTH`, at scale `1 / zoom` and resolution 2. They exist only for drawn shores once plates are set (R7).
- Produces in the scene and the viewport:
  - handle `setPlaces(plates: readonly PlacePlate[] | null)`, `focusPlace(key: PlaceKey | null)`, `tapPlace(key: PlaceKey)`;
  - deps `onPlaceControls?(controls: readonly PlaceControl[])`;
  - `'select-place': { key: PlaceKey; screen: Point; keyboard: boolean }`;
  - `CampDebugState.places: { key; text: string; locked; visible; alpha; hovered }[]`, where `text` = `${name} ${level}`;
  - `CampTestHook.placeScreen(key): Point | null`: the box centre, in `screenOf`'s frame.
- The place buttons (`data-testid="place-control"`, `data-place={key}`) stay in the tab order even off screen. Focus → `focusPlace(key)` (a glide, or a jump under reduced motion, plus the ring); blur → `focusPlace(null)`; click or Enter → `tapPlace(key)` with `keyboard: true`.
- Produces in `place-text.ts`:
  - `PLACE_KIND: Record<PlaceKey, string>` (R3).
  - `PLACE_LINE: Record<PlaceKey, string>`, verbatim:
    - wolf-den "Timber wolves in three rooms, then the pack leader."
    - raider-stronghold "Raiders hold the walls; their chief waits at the top."
    - troll-hall "Rock trolls in the halls under the mountain."
    - siltgate-cistern "Inlet stairs, the Flood chamber and the Sluice bridge."
    - ashvault-foundry "The Coal walk, the Pouring floor and the Furnace lip."
    - skychain-bastion "The Anchor yard, the Hanging walk and the Crest gate."
    - woodland "Wild beasts along the forest path."
    - outpost "Armed raiders camp in the old fort."
    - mountain "Dangerous creatures on the high road."
    - slatewater-ford "Reed crawlers, ford scavengers and the Slateback."
    - cinderstep-pass "Coal runners, kiln prowlers and the Ashback."
    - stormglass-ridge "Ridge prowlers, glasshorns and gale stalkers."
    - sunbreak-summit "Crest runners, sunhorns and the Summit sentinel."
    - cinder-aerie "The dragon keeps its roost on the volcano."
    - ironwake-redoubt "The sea fortress and its keeper."
    - deep "Delve to depth 15, 20, 25 or 30."
  - `placeLabel(row: ActivityRow): string`, for example `Siltgate Cistern, dungeon, level 17, locked`. The words: dungeon (the aerie too), expedition, raid, "solo delve".
- Produces in `place-card.ts`: `placePlates(rows: readonly ActivityRow[]): PlacePlate[]` (the 16 place rows in `PLACES` order).
- CampShell passes it with `activityRows(game.rules, owner?.progression.level ?? 1, clockMode)` under rules v4, else `null`.

- [ ] **Step 1: Write the failing tests.**
  - `place-layer.test.ts`:
    - `'writes the plate as the name and its level, with a lock above the gladiator's level'`: `Lv 3`; `🔒 Lv 17`.
    - `'lays each plate above its place at one size at every zoom'`: zoom 0.5, 1 and 3.
    - `'fades crowded plates and keeps the pointed one whole'` (Review Focus 1): the seven signposts at zoom 0.5 on a 384×646 canvas → overlapping ones at 0.3, none invisible for overlap; the pinned one at 1.
    - `'leaves plates off screen out'`.
  - `place-card.test.ts`:
    - `'lists a plate for each of the 16 places, locked by level'`: `placePlates(activityRows(RULES_V4, 12, '24', UTC))` gives 16 in order; Wolf Den unlocked; Siltgate locked, with the label above.
    - `'keeps every short line within 12 words'`: both records have exactly the 16 keys.
  - `world-map.spec.ts` `'places'`:
    - `'shows each dungeon's plate with its level and a lock above the gladiator's level'`: no plate before looking; after looking at (0, −600), `Wolf Den 🔒 Lv 3`, locked and visible.
    - `'highlights the place under the pointer on PC'`: skipped on mobile with `'No pointer hover on a phone.'`; the mouse at `placeScreen('wolf-den')` sets `hovered`; away clears it.
    - `'reaches a place from the keyboard and looks at it'`: focus the button named `Wolf Den, dungeon, level 3, locked` → within 500 ms the camera is on its anchor ± 1 (clamped) and it is `hovered`.
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/domain/place-layer.test.ts tests/features/place-card.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, the Task check** with `world-map.spec.ts` and `camp.spec.ts`, **and the production skip run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): place plates, hover, taps and keyboard on the shores"`

### Task 11: The place card

**Files:**
- Create: `src/features/world/PlaceCard.tsx`, `PlaceCard.module.css`, `usePlaceCard.ts`, `dock-floor.ts`, `useDockFloor.ts` (all in `src/features/world/`)
- Modify:
  - `src/features/world/place-card.ts`;
  - `src/features/shell/CampShell.tsx`: render the card outside `<main data-camp-view>` (as the profile card is, so presses on it are never camp clicks); the Escape order; the closes; `campQuiet`.
- Test: `tests/features/place-card.test.ts`, `tests/browser/world-map.spec.ts` (groups `'the place card'`, fixture, and `'planning from a place'`, signed-in)

**Interfaces:**
- Consumes: `select-place`, `PlacePlate`; `goTo(row)`, `lockText`, `cardByKey`, `pictureKey`, `deepTileDepth`, `ActivityPicture`; `closeCard` from `useCampClicks` (unchanged).
- Produces:
  - `PlaceAction = { plan: true } | { lock: string } | null`;
  - `PlaceCardModel = { key; name; kind; line; picture: string; locked: boolean; facts: readonly { label: 'Level' | 'Stamina' | 'When'; value: string }[]; action: PlaceAction }`;
  - `placeCard(row: ActivityRow, rules: Rules, level: number, canPlan: boolean): PlaceCardModel`:
    - `picture = pictureKey(cardByKey(rules, row.key), deepTileDepth(level, null))`;
    - facts: `String(row.level)`, `row.stamina`, `row.when`;
    - `action = row.locked ? { lock: lockText(row) } : canPlan ? { plan: true } : null`.
  - `usePlaceCard(input: { bridge: SceneBridge; rows: readonly ActivityRow[] | null; rules: Rules; level: number; canPlan: boolean; quiet: boolean; profileOpen: boolean; closeProfile(): void }): { model: PlaceCardModel | null; keyboard: boolean; close(): void }`:
    - `select-place` calls `closeProfile()`, then opens;
    - `profileOpen` turning true, or `quiet` turning false, closes it;
    - `canPlan = viewer === 'player' && owner !== null`.
  - `dockFloor(input: { viewHeight: number; obstacles: readonly { top: number }[]; base: number; gap?: number }): number` = `max(base, …(viewHeight − top + gap))`, with `gap` 8.
  - `useDockFloor(compact: boolean): number`: measures on resize and DOM change, with base 92 desktop and 74 phone (the mockup's):
    - the visible children of `[data-testid="away-stack"]`;
    - the menu rail while the shell has `data-menu-place="bottom"` and `data-rail="shown"`, raised by `NAMES_ROOM = 38` for its names;
    - `[data-menu-burger]` when compact.
  - `PlaceCard(props: { model; compact: boolean; floor: number; focus: boolean; onPlan(): void; onClose(): void })`:
    - `<section role="dialog" aria-label={`Place: ${name}`} tabIndex={-1} data-place-card={key}>`: `ActivityPicture size="big"`, kind, h2 name, line, a `<dl>` of facts;
    - a pinned footer with Plan it (`data-sound="confirm"`) or the lock text, and Close (`data-sound="close"`);
    - desktop: top 62, right 12, width 324, ending at least 8 px above the floor;
    - phone: left and right 8, bottom at the floor, at most 82% of the room above it;
    - tiers: name Heading, line Body, kind and fact labels Label, fact values and buttons Name;
    - a keyboard-opened card takes focus and gives it back to the place's button on close.
- CampShell:
  - `campQuiet` = `campClear`'s terms without `viewer === 'player'` and `card === null`; `campClear = viewer === 'player' && card === null && campQuiet`, so its truth table is unchanged;
  - the `<main>` pointer-up that calls `closeCard(false)` also closes the place card;
  - Escape closes the profile card, then the place card, then the menu;
  - Plan it calls `goTo(row)` and closes the card.

- [ ] **Step 1: Write the failing tests.**
  - `place-card.test.ts`:
    - `'builds Wolf Den's card from its Activities row'` (level 12): kind, line, picture `wolf-den`, facts `3` / `⚡ 40` / `Afternoons`, `{ plan: true }`.
    - `'shows the Activities lock text in place of Plan it'`: Siltgate at level 12 → `{ lock: '🔒 Level 17 needed' }`.
    - `'gives a viewer without a gladiator Close only'` (Review Focus 2): Woodland Path at level 1 with `canPlan` false → `null`; a locked place still shows the lock.
    - `'names The Cinder Aerie a dungeon, as the Wiki does'`.
    - `'keeps the dock above the highest bar it must clear'`: tops 560 and 520 in 646 with base 74 → 134; no obstacles → 74.
  - `world-map.spec.ts` `'the place card'`:
    - `'opens a place's card on a tap, with the lock and Close in view'`: click (desktop) or `touchscreen.tap` (mobile) at `placeScreen('wolf-den')` → heading `Wolf Den`, `Dungeon · party of 3`, the line, `3`, `⚡ 40`, `Afternoons`, `🔒 Level 3 needed`, no `Plan it`; Close `toBeInViewport()`; the card box inside the viewport.
    - `'a press that drags more than 6 px over a place opens no card'`: 10 px → no card and a moved camera; 4 px → the card.
    - `'closes on Close, Escape, a click on the camp and an opened menu'`.
    - `'shows the card's text at the easier-menus sizes'` (`test.use({ menuPrefs: null })`): name 27-32, line 18, labels 15-16, fact values and Close 19-24 px.
    - `'keeps the card clear of the camp bar and the Find bar'` (Review Focus 4): at 384×646, the card's bottom is at least 8 px above the away stack's top.
  - `'planning from a place'` (`player(context, page, { level: 12 })` from `booked-fixture.ts`):
    - `'Plan it opens the Schedule with that activity chosen'`: tap Wolf Den, `Plan it` → `menuDialog(page, 'Schedule')` with `pickerRoot` heading `Wolf Den`, `data-activity-picker` `big` and `Afternoon` pressed (as `activities.spec.ts` checks); the card closed; no `edit-day-schedule` sent.
    - `'a locked place shows its level in place of Plan it'`: Siltgate → `🔒 Level 17 needed`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, the Task check** with `world-map.spec.ts`, `profile-card.spec.ts`, `activities.spec.ts` and the `menu-*.spec.ts` files, **and the production skip run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): a place's card with Plan it, clear of the camp bar"`

### Task 12: The minimap

**Files:**
- Create: `src/features/world/minimap.ts`, `Minimap.tsx`, `MapDock.tsx`, `MapDock.module.css`
- Modify: `src/features/shell/CampShell.tsx` (render `MapDock` outside `<main>`)
- Test: `tests/features/minimap.test.ts`, `tests/browser/world-map.spec.ts` (group `'the minimap'`)

**Interfaces:**
- Consumes: `CameraView`, `camera-look`, `map-open`; `PLACES`, `ROAD`, `FERRY`, the grid; `useDockFloor`.
- Produces in `minimap.ts`:
  - `MAP_KEY = 'cloudiator.map.v1'`;
  - `readMapOpen(storage: Pick<Storage, 'getItem'> | null): boolean` (`'open'` → true; anything else, no store, or a throw → false);
  - `writeMapOpen(storage: Pick<Storage, 'setItem'> | null, open: boolean): void` (`'open'`/`'closed'`; errors swallowed);
  - `MAP_COLOURS`: sea `#2b7f8f`, coast `#8a9670`, mainland `#86a35a`, volcano `#5c4643`, fortress `#8d9096`, snow `#e8eef2`, camp `#93bd5b` with edge `#6c5048`, arena `#d8b57a`, road `#c8a46b` at 2 px, the ferry dashed white at 55%;
  - `MAP_MARKS = { dungeon: '#b98cf0', expedition: '#8fd16a', raid: '#ff6b4a', deep: '#6fd3ff' }`: a diamond, a triangle, a star, a ring;
  - `mapScale(width) = width / 6500`; `toMap(p, scale): Point`; `fromMap(p, scale): Point`, clamped into `WORLD`;
  - `whereName(centre: Point, places: readonly { name: string; at: Point }[]): string`: `'Camp'` when `|x| / 1472 + |y − 736| / 736 <= 1.05`, else `Near <name>` for the nearest shown place with `hypot(dx, dy × 1.5) < 700`, else `'Open sea'`;
  - `youPoint(input: { owner: boolean; scene: Point | null; away: CampLocation | null; raid: RaidSite | null; shores: readonly ShoreId[] }): Point | null` (R5);
  - `pulse(nowMs, reduced) = reduced ? 0.5 : 0.5 + 0.5 × Math.sin(nowMs / 300)`; the halo has alpha `0.25 + 0.25p` and radius `6 + 2p`; the core is 3.2 px `#ffd34d`.
- Produces `MapDock(props: { bridge; shown: boolean; compact: boolean; cardOpen: boolean; owner: boolean; away: CampLocation | null; raid: RaidSite | null; names: Partial<Record<PlaceKey, string>>; onOpen(): void })`:
  - reads `readMapOpen(localStorage)` once and writes on change; emits `map-open` `{ open: open && shown }`;
  - hidden when `!shown`, or on a phone while `cardOpen`, without changing the stored choice;
  - bottom = `useDockFloor(compact)`;
  - closed: the chip, "Map" at Label size at right 12 on desktop, 48 × 48 round at right 10 on a phone, `aria-label="Show the map"`;
  - open: `<section aria-label="Map">`, 268 px at right 12 on desktop, left and right 10 on a phone.
- Produces `Minimap`:
  - header: "Map", `whereName`, and × (`aria-label="Close the map"`);
  - canvas: `aria-label="The whole world. Click to look there."`, aspect 6500 : 3700, with `data-view="x,y,w,h"` and `data-you="x,y"` (world px, rounded) for tests;
  - legend: You (only with an owner), Dungeons, Expeditions, Raids, The Deep;
  - it subscribes to `camera-view` itself, with no CampShell state per event. The static picture is cached per size, shores and places; the frame and dot redraw at most at 15 Hz, and only on change under reduced motion;
  - a press emits `camera-look` animated and captures the pointer; a move while held emits it unanimated.
- CampShell:
  - `shown = campQuiet`, `cardOpen = placeCard.model !== null`, and `onOpen` closes the card when compact;
  - `away` = the roster's away entry for `ownerId`; `raid = raids.read?.booking?.content ?? null`; `names` from the rows.

- [ ] **Step 1: Write the failing tests.**
  - `minimap.test.ts`:
    - `'starts closed, and remembers the choice on this device'`: the cases above.
    - `'maps the world onto the panel and back'`: `toMap` gives (0, 0) at the world's top left and (268, 152.6) ± 0.1 at its bottom right; round trips hold; points off the panel clamp.
    - `'names where the view is'`: (0, 736) → `Camp`; Wolf Den + (100, 50) → `Near Wolf Den` when shown, `Open sea` when not; (−1900, 1250) → `Open sea`.
    - `'puts the dot where the camp shows the gladiator'` (Review Focus 3): no owner → `null`; a scene point → that point; `'dungeon:wolf-den'` with the coast drawn → its anchor, with no shores → `null`; `'raid'` + `null` → `null`; `'raid'` + `'ironwake-redoubt'` with the fortress drawn → its anchor; `'rest'` → `null`.
    - `'pulses the dot, and holds it still with reduced motion'`.
  - `world-map.spec.ts` `'the minimap'`:
    - `'starts with the minimap closed, opens and closes it, and keeps the choice after a reload'`: the chip shows (text `Map` on desktop, 48 × 48 on a phone) and the region is hidden; open → it survives a reload; `Close the map` → closed survives a reload.
    - `'moves the view where the minimap is clicked or dragged'`: a click at the panel point of (0, −600) → the centre there ± 8 within 500 ms; dragging to (2700, 700) → between the two mid-drag, ± 8 at the end.
    - `'draws the gladiator's dot and the view's frame'`: `data-you` is Aster's feet (`screenOf`) ± 4; `data-view` is `camera.worldView` ± 2; the coast's land appears only after `shores.state` is `'in'`.
    - `'keeps the Map button and the minimap clear of the camp bar, the Find bar, the menu and its names'` (Review Focus 4): with `test.use({ menuPrefs: { place: 'bottom', pinned: true } })`, on both sizes, chip and panel boxes miss the away stack, the rail, the 38 px above it and `[data-menu-burger]`, also with Find open.
    - `'on a phone, opening the minimap closes the place card'` (mobile only).
- [ ] **Step 2: Run them.** `npx.cmd vitest run tests/features/minimap.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, the Task check** with `world-map.spec.ts`, `camp.spec.ts` and `menu-options.spec.ts`, **and the production skip run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(2.1): the minimap, closed until opened, with the You dot"`

### Task 13: The whole world, checked for speed

Starts after Avi has approved all five shores.

**Files:**
- Modify: `tests/browser/world-map.spec.ts` (group `'the whole world'`), `tests/performance/fps.spec.ts`
- Tune only if a measure demands it: `STAMPS_PER_FRAME`, `LOAD_MARGIN`

**Interfaces:**
- Produces:
  - a spec helper `panTo(page, target: Point)`: drags of at most 40% of the canvas toward the target, until within 24 px or the camera stops;
  - the perf case `'measures a pan across the shores on a phone-sized screen'` (skips `desktop`), with phases:
    - `camp`: 8 s at the opening view;
    - `shores`: a `camera-look` glide through the five shores, 2 s each;
    - `minimap open`: 8 s at the opening view, with `cloudiator.map.v1` = `open`.

- [ ] **Step 1: Write the tests.**
  - `'drags past the shore to each of the five shores'`: `panTo` (0, −600), (2700, 800), (−2330, 430), (−1430, 1700) and (1060, 2040), with one leg on mobile a CDP touch drag as in camp.spec's pinch case. At each: the centre ± 24, the shore's chunks visible, one of its plates visible.
  - `'stands the whirlpool, the dragon and the boats still with reduced motion'`: under `page.emulateMedia({ reducedMotion: 'reduce' })`, the life frames and y and `water.boats` are equal 1.2 s apart at the volcano and The Deep; without it they differ.
- [ ] **Step 2: Run them.** Expected: PASS. A failure is a bug in the owning task's code: fix it there, test first.
- [ ] **Step 3: Measure.** Rerun the baselines, three runs each.
  - Phone: the `camp` phase, and the new case's `camp` and `minimap open` phases, within 5% (or 0.5 ms) of the baseline `camp` median and p95. Report `shores`; if its median is more than 25% above `camp`, stop and report before tuning.
  - GPU-less: `camp.spec.ts` and `game-info.spec.ts` totals each within 5% of baseline; the slowest desktop Game Info case at most 20 s; each `world-map.spec.ts` case at most 20 s.
  - Keep every number in `<logs>/speed/`.
- [ ] **Step 4: Run the Task check** with `world-map.spec.ts` and `camp.spec.ts`, **and the production skip run.** Expected: PASS, and the numbers within the limits.
- [ ] **Step 5: Commit** with the numbers added under a 2.1 heading in `docs/operations/release-evidence.md`: `git commit -m "test(2.1): the whole world in the browser, and its speed"`

### Task 14: Patch text and records

**Files:** Modify `docs/CHANGELOG.md`, `docs/FEATURES.md`, `docs/ROADMAP.md`; create or extend `docs/game-info/wiki-2.1-pending.md`.

- [ ] **Step 1: Write the text.**
  - CHANGELOG: under the 2.1 heading (`## 2.1 — …`, created if missing, as `(in progress, not yet released)`), in a `### Built in part 2` list as 2.0.4 did: at most three bullets (the five shores, tapping a place for its card, the minimap with Reset zoom back to the camp), each at most 240 characters, in player words. The whole 2.1 section holds at most 20 bullets (`tests/domain/patch.test.ts`), and Avi wants in-game patch notes brief.
  - FEATURES: rows in "### Camp" for the shores, the place cards and the minimap (patch 2.1, in progress, how to film).
  - ROADMAP: the 2.1 map item built, waiting for release.
  - The Wiki pending file: "The world" (shores, places, minimap).
  - Future Updates `bigger-camp-map` stays until the release kit moves it.
- [ ] **Step 2: Check it.** `npx.cmd vitest run tests/domain/patch.test.ts tests/patch-statement.test.ts tests/static.test.ts`. Expected: PASS (the changelog is well formed).
- [ ] **Step 3: Commit.** `git commit -m "docs(2.1): the bigger world and the minimap in the patch text"`

---

**After the last task** (not a task):
- The final whole-branch review runs.
- Then the full gate runs in the documented order: `node scripts/verify.mjs --config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4 --results <dir> --json <file>`.
- Then, before any merge, Avi gets one review page: the five approved shore sheets, a place card and the minimap at 1280×720 and 384×646, and the speed numbers.
- The release kit is separate: the client, the Wiki and the Future Updates move.
