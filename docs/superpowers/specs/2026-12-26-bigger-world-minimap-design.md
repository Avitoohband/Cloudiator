# A bigger world and a minimap (2.1)

Status: approved by Avi on 2026-12-26 (the layout, the clickable mockup and this written design). Idea 242 in the [ideas log](2026-10-29-next-patch-ideas.md), the [roadmap](../../ROADMAP.md) (2.1) and the
Future Updates entry `bigger-camp-map`. Mockup (v2, approved): parent `logs/map-mockup-20261226/mockup/`; its `app.js`
holds the world layout this design uses.

## Why

Avi, 2026-12-24: "options to go to the edges of the map, keep scroll left right, up or left, than it reaches more content
of the game, dungeon entrance, expeditions, and more. also add maps so user can see where he is."

Today the camera stops at the camp island's edge. Dungeons, expeditions, raids and The Deep live only in menus.

## What Avi decided

- "Places you can tap (Recommended)": the places are on the map, and tapping one shows what you can do there.
- "Other shores (Recommended)": the camp stays an island; past its shore, the sea leads to other shores.
- The mockup: "Looks good (Recommended)". Then: "The map shouldn't be open all the time at desktop view. It could be
  closed." The minimap starts closed on desktop and phone, opens from a Map button and closes with ×.
- This design: "Approve it (Recommended)".

## Goals

1. The player can keep scrolling past the camp's shore and find the places of the game: the dungeon coast, the
   expedition road, the dragon's volcano, the sea fortress and The Deep.
2. Tapping a place shows what it is and lets the player plan it in one step.
3. A minimap shows where the player is and lets them jump anywhere.
4. The camp feels as quick on a phone as it does today.

## Non-goals

- Walking or travelling to a place. The places open the existing activities; nothing about how they play changes.
- New activities or rules.
- The maps inside the activities (an expedition's or a dungeon's own map) stay as they are.

## Anti-goals

- A slower or heavier camp, above all on phones and on the GPU-less test runner.
- A minimap or card that covers the camp bar, the Find bar or the menus.
- A place that looks open to a player who cannot do it yet.
- Anything on the minimap before the world itself shows it.

## Constraints

- The camp is a Phaser scene (`src/game/camp-scene.ts`). Its camera uses `src/game/camera.ts`: `ViewState`,
  `ZOOM_LIMITS` 0.5 to 3, `clampView`, `panBy` (drag) and `zoomAround` (wheel and pinch), clamped to
  `cameraBounds(map.width, map.height)`. The sea is drawn by `src/game/water-layer.ts` (with the 2.0.6 boats and
  waves).
- The Activities menu's Go already opens the Schedule with an activity chosen: `goTo(row)` in
  `src/features/shell/CampShell.tsx`. A place's Plan it uses the same path, and a locked place shows the same lock text
  as the Activities row (`lockText`).
- Art is the Meadow pixel style. Codex is off for now, so Claude draws it (superseded 2026-12-26: Codex is back for art, so Codex may draw the shores and Claude integrates). The mockup's shores are stand-ins made from
  the existing maps' art; as its note says, "in 2.1 they get their own new art": each shore's ground, cliffs and scenery
  are drawn new, with no recoloured reuse (the 2026-11-26 rule). A place's own pieces that already exist in the game
  (the dragon Veyr, the Ironwake cutter, the whirlpool) may appear as they are (Claude's call). Avi previews each
  shore's art before merge.
- Text sizes and buttons follow the [easier menus design](2026-12-26-easier-menus-design.md): bigger text, and the
  card's buttons stay in view.

## Approaches

1. **Other shores (chosen).** The island stays in the middle; the sea around it leads to other shores, each holding one
   group of places. It keeps the island built in 2.0.4 to 2.0.6, and the sea gives the art natural edges.
2. One continent: the camp joined to land on every side. Far more art, and the island look is lost. Not chosen.
3. A separate world map screen. It does not give the "keep scrolling and find more" feel Avi asked for. Not chosen.

## Design

### The world

World space is the camp's iso screen space at zoom 1 (`iso(x, y) = ((x − y) × 32, (x + y) × 16)`). The mockup's world
rectangle is x −3150 to 3350 and y −1050 to 2650 (6500 × 3700), with the island in the middle. The camera's bounds grow
to this rectangle.

| Shore | Places | Where |
|---|---|---|
| The dungeon coast | Wolf Den, Raider Stronghold, Troll Hall, Siltgate Cistern, Ashvault Foundry, Skychain Bastion: an entrance each | the north shore |
| The expedition road | a signpost each for Woodland Path (level 1), Ruined Outpost (5), Mountain Pass (10), Slatewater Ford (15), Cinderstep Pass (20), Stormglass Ridge (25), Sunbreak Summit (30), along a road that climbs to snow | the mainland to the east |
| The volcano | The Cinder Aerie, with the dragon Veyr | the west |
| The sea fortress | Ironwake Redoubt, with its cutter | the south-west |
| The Deep | a whirlpool at sea, with standing stones | the south-east |

The sea between the shores keeps the 2.0.6 life (boats, a rowboat between the dock and the pier, a sailboat, waves).

### Moving around

- The camp's controls stay: drag, the mouse wheel and pinch, with the same zoom limits. The camera now stops at the
  world's edge instead of the island's.
- Zoom in, Zoom out and Reset zoom in the menu work as today, and Reset zoom also brings the view back to the camp
  (Claude's call). The camp bar's Find works as today.

### Places you can tap

- Every place has a plate with its name and level, always shown, as in the approved mockup ("Labels show the place
  names and levels"). A place above the player's level shows a lock on its plate (Claude's call). On PC, pointing at a
  place highlights it. Clicking or tapping opens its card: the place's picture
  (the Schedule card's art), its kind (for example "Dungeon · party of 3"), its name, one short line, its facts (level,
  stamina, when it runs), and the buttons Plan it and Close, which stay in view on the card.
- Plan it opens the Schedule with that activity chosen, through `goTo(row)`. A place above the player's level shows
  "Level N" (the Activities lock text) in place of Plan it.
- A tap that drags more than the camp's click travel (6 px) is a drag, not a tap.

### The minimap

- A Map button sits in the camp's bottom right corner, above the camp bar: a "Map" chip on desktop, a round 48 px button
  on a phone. The minimap starts closed. The button opens it; × closes it. The choice is remembered on that device
  (local storage, its own key, for example `cloudiator.map.v1`).
- Desktop: a 268 px wide panel above the camp bar on the right. Phone: a panel across the screen's width above the camp
  bar; opening it closes an open place card.
- It draws the whole world simply (land, sea, snow, the road), a frame for what the screen shows, and a pulsing gold dot
  labelled "You". Clicking or dragging on it moves the view there.
- The dot shows the player's gladiator, as the approved mockup's notes say: in the camp, at the camp; out on an
  expedition, a dungeon, a raid or The Deep, at that place on its shore (the place part is Claude's call).
- The minimap shows only what the camp itself shows at that moment.
- It never covers the camp bar, the Find bar or the menu; with the menu at the bottom it sits above the menu's names, as
  in the easier menus design.

### Drawing it fast

- The shores' ground is drawn once into chunks and cached (the mockup used 512 px chunks: 72 for the whole world). Only
  the chunks in view are drawn, and animations off screen pause.
- With reduced motion, the whirlpool, the dragon and the boats stand still.
- The camp's frame rate on a phone and the browser tests' time on the GPU-less runner must stay as they are today.

## Testing

- Unit: the world data (every place inside the world, none overlapping, every place matching an activity the Schedule
  knows) and the camera clamp with the new bounds.
- Browser, desktop and phone: drag to each shore; tap a place and see its card; Plan it opens the Schedule with that
  activity; a locked place shows its level; the minimap starts closed, opens, closes, and stays as left after a reload;
  clicking the minimap moves the view; reduced motion stops the animations.
- Speed: the camp's frame time measured on a phone-sized screen, before and after.

## Left to the builder

- Exact coordinates and the art's detail (the mockup's layout is the guide), chunk size, keyboard panning, and how the
  gladiator's place reaches the minimap.
