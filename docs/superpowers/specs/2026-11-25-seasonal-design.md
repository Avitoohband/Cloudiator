# Christmas in camp (Cloudiator 2.0)

Avi approved the mockup and the Christmas camp theme for Patch 2.0 on 2026-11-25. [Clickable mockup](../../../.superpowers/design/2026-11-25-seasonal/mockup.html)

## Why

Camp is the first place players and visitors see. A decorated tree, snow along the grass, warm lights and wreaths give it a Christmas look that players discover as they move around. Avi’s **“Make events”** request is [idea 41](2026-10-29-next-patch-ideas.md). The [roadmap](../../ROADMAP.md) names Halloween and Christmas, and Avi picked the [seasonal entry](../../game-info/future-updates.draft.json) for this round. The [Wiki’s camp and Settings entries](../../game-info/wiki.draft.json) supply the existing player terms.

### Goals and scope

- Show Christmas decorations automatically during a December window measured in UTC. Give players and visitors a single Settings switch for any seasonal camp art.
- Keep camp objects, paths, names, cameras, interactions and the existing day/evening lighting readable on desktop and phone.
- Reuse the same date and preference handling for Halloween and future themes. Each theme supplies its own art and placement list.
- Outside this design are quests, drops, payouts, shop bundles, pass claims, paid decorations and changes to encounters or replay art.

## What players do

1. From **December 1 at 00:00 UTC** through **December 31**, camp opens with a Christmas tree at the edge of the practice yard, light runs on nearby fences, two wreaths and small snow banks and patches along the grass. Use an exclusive end of **January 1 at 00:00 UTC**. Repeat this window each year. The decorations are visible after the base camp opens, without interrupting its controls.
2. Open **Settings** and find **Seasonal decorations** after **Names and titles**, before **Help** where present. Switch it off to return to the ordinary camp at once. Leave Settings open to turn the art back on, or close it and carry on from the same camera position. The switch describes the preference. The line beneath it describes the calendar window, even when the switch is off.
3. The switch is on by default in a new browser and stays available all year. An off choice stays off on that browser during later seasons. A fresh browser and a visitor can both use it. Changing it outside the window only changes the saved choice.
4. An open camp follows the UTC boundary and updates when a hidden tab becomes visible. It returns to the usual scene if the seasonal art is unavailable. The scene updates silently and Settings remains available throughout.

### Exact player text

| Place | Text |
| --- | --- |
| Settings switch label and accessible name | `Seasonal decorations` |
| Persistent Settings help | `Show holiday decorations in camp.` |
| Settings during December | `Christmas decorations are available December 1–31 (UTC).` |
| Settings outside a theme window | `No seasonal theme right now.` |
| Example for a later Halloween release, if its dates are approved | `Halloween decorations are available October 25–31 (UTC).` |

Use the existing `Settings`, `Close` and `Saved in this browser. Changes apply at once.` copy. The switch exposes its on or off state through `aria-checked`. Read a change to the calendar line politely while Settings is open. The mockup’s dashed gold outlines identify new copy. Its date and device controls belong to the review.

### Desktop and 360 px phone

- Desktop uses the existing anchored Settings panel and menu rail. Keep keyboard focus on the switch after toggling. Close returns focus to the opening control. Decorations move and scale with their world anchors as the camera moves.
- At 360 px, open **Settings** from the camp menu and use the existing scrollable bottom sheet. Put the switch on a row with a 44 px minimum press target, with wrapped help and date text below. Keep the sheet within the safe area. At default zoom, place at least one decoration near the opening view. The tree can move out of view as the player pans.
- Use the same sparse placements on both devices and cull outside the camera. Lights stay steady and snow stays on the ground. This also gives reduced-motion users the same camp view. Keep the art clear of character nameplates, station silhouettes, the Arena entrance and interactive camp routes. Decorative layers receive no pointer input.

## Art assets and placement

Use the [deterministic pixel-art pipeline](../../../assets/source/README.md). Write an isolated seasonal prop generator under `assets/source/generators/`, a keyed placement table beside the camp map generator, and a small content-addressed atlas registered in the asset manifest. Use palette snow, leaf, wood, gold and crimson, opaque pixel edges and nearest-neighbour scaling. Publish review sheets at 1× and 4× for Avi before shipping. All art is authored as generator code.

| New asset or frame | Planned art and placement |
| --- | --- |
| `christmas-tree` | Decorated spruce with a gold topper and lamps, one tree with a small footprint on unused grass beside the practice yard. Actor depth uses the prop front-edge rule. |
| `christmas-snow-bank-ne`, `christmas-snow-bank-se` | Low isometric banks in either fence direction, two of each at the grass edge. Floor-layer anchors sit off the walked routes. |
| `christmas-snow-patch-small`, `christmas-snow-patch-wide` | Thin ground dusting at two grass/tile edges where it leaves the route edge readable. Floor layer. |
| `christmas-lights-ne`, `christmas-lights-se` | Short strings with red and warm gold bulbs. Use three fence runs across the two directions, attached to approved post anchors. Use the host fence’s world depth. |
| `christmas-wreath-ne`, `christmas-wreath-se` | Spruce rings with a red ribbon, one at each suitable angled entrance face. Use existing noninteractive post or rail faces and their depth. |

Start with twelve prop placements. Reuse the camp tint for evening and keep warm bulbs legible with painted highlights. Target an optional atlas of at most 64 KiB compressed and avoid extra glow passes, particles and per-frame sprite work. Audit anchors and occlusion in the generated map before approval. The review preview uses simple pixel-art overlays over two archived camp cameras, so their placement illustrates the approach and the production map still needs anchor review.

## Data, clock and server

- Ship a manifest keyed by theme ID with `startMonthDayUtc`, exclusive `endMonthDayUtc`, `enabled`, label/date copy, atlas key and prop references. Validate real dates, cross-year windows and unique non-overlapping enabled windows. Decide current theme from UTC, using the existing [display clock](../../../src/game/display-clock.ts) anchored to server time when available. The normal unsynced fallback uses device time. Recheck at activation, next boundary, clock reconciliation and tab resume. Use one active layer, with the ordinary camp as the fallback if configuration is invalid.
- Use browser key `cloudiator.seasonalDecorations.v1` with a validated boolean and default `true`. Share changes with the current scene at once and via the storage event across tabs. Fall back to in-memory state when storage is unavailable.
- Keep the atlas out of the required camp preload. After the camp is ready, request it only for an active enabled theme with the switch on. Before attaching it, check that the scene, selected theme and preference are still current. Remove the layer immediately on opt-out or expiry, restore the existing optional layer after WebGL context recovery if eligible, and allow an explicit off/on or a later scene mount to retry an optional load failure. Avoid retries on every tick. The existing camp remains available if optional art cannot load.
- The shipped manifest uses the existing trusted clock read where available and requires no migration.
- Halloween reuses the manifest, active-window check, opt-out, renderer and fallback. A later release adds one non-overlapping October entry and its own atlas/placement review. After Halloween ends camp goes back to normal until the December start. A browser that opted out in either season stays opted out for both.

### Verification before release

Check the second before and the exact second of both UTC boundaries, the year rollover, an open tab resuming from sleep, off/on while art is loading, returning to camp after a failure, and the saved preference on reload. Check a new browser, a visitor, two open tabs and denied storage. Confirm Halloween and Christmas cannot overlap. Use the asset builder’s `--check`, review the generated images and verify that paths, click targets, zoom and frame time remain usable with the layer on and off at 360 px and on desktop.

## Superseded options

- Superseded 2026-11-25: Avi chose December 1–31 UTC each year over a December 15 start.
- Superseded 2026-11-25: Avi chose decorations on by default with one browser-wide Settings switch over an opt-in default.
- Superseded 2026-11-25: Avi chose sparse static decorations over a fuller layout with falling snow.
- Superseded 2026-11-25: Avi chose to ship the calendar with the game over a server-managed calendar and the proposed `39-seasonal-themes.sql` migration.
