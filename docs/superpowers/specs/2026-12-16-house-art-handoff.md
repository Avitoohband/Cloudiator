# House art · 16 December 2026

The existing `homes` atlas (`homes/room.json`) now carries 96 Decorate layers and three 16×16 icons. Use the image path in `manifest.atlases.homes.image`. Leave the shared `camp-homes` prop `home-entrance` in camp. Show the personalized exterior on opening Home.

## Drawing a house

Read `S = manifest.homes.skins` from [the generated manifest](../../../public/assets/manifest.json). Claude adds the field to the runtime type. Store style IDs for the whole house and each override. A tier change only changes the lookup. Use tier 1 for Lodge, 2 for Trophy room and 3 for Great hall.

| Style ID | Collection | Shop frame |
| --- | --- | --- |
| `classic` | Classic Lodge | none |
| `firebird` | Firebird Villa | `icon/firebird` |
| `frostglass` | Frostglass Keep | `icon/frostglass` |
| `wildthorn` | Wildthorn Cottage | `icon/wildthorn` |

Each `S.styles[id]` has `name`, `icon` and `tiers`. For each part in `S[view].order`, look up `S.styles[choices[part] ?? choices.style].tiers[tier][view][part]`. Draw its `frame` at its **destination** `x,y` using the atlas rectangle at native size. All layers have top-left pivots. The same door choice draws both sides.

| View | Frame keys | Back to front |
| --- | --- | --- |
| 224×160 outside | `outside/<id>/<tier>/<part>` | `style`, `door`, `roof` |
| 352×192 inside | `inside/<id>/<tier>/<part>` | `style`, `door`, `rug`, `banner`, `furniture` |

Default to Classic for old records. Keep `room/0` for the plot and `room/1` through `room/3` for the original rooms. Classic’s early empty rug and banner layers are transparent. Keep `homes.tiers[tier].spots` and `stand` for the 2/4/6 stands. Draw each `homes.trophies[id]` 15 px above its stand.

## Guest view

Sort stands, guest and owner by their original Y coordinates. Add the offsets only when drawing. The guest uses `homes.visitor + S.visitorOffset` at (199,159), idle SE at 0.75×. When actual home sleep placement is confirmed, also draw the owner’s own sleep layers at `homes.sleep + S.sleepOffset` (146,72), mirrored horizontally around each `<layer>/sleep/se/0` or `/1` pivot, 1×. Include `held` for the eye cover. Away means omitting the owner. Never infer placement from inactivity. The approved pose fits the empty cot without extra art.

**Codex choices** — I trimmed transparent margins and drew miniature gables for the whole-style icons. Claude handles runtime, access and placement, shop and codes ($4.99 per whole style including all tiers and pieces), browser tests, release and commits.

## Review sheets

Run `node assets/source/tools/review-sheets.mjs --house [dir]`. The mixed example uses Frostglass walls and furniture, Firebird roof and banners, Wildthorn door and rug.

| Sheet | Native | Enlarged |
| --- | --- | --- |
| Exteriors and shop icons | [1×](../../operations/art-review/house/house-outside-1x.png) | [4×](../../operations/art-review/house/house-outside-4x.png) |
| Cutaways and trophies | [1×](../../operations/art-review/house/house-inside-1x.png) | [4×](../../operations/art-review/house/house-inside-4x.png) |
| Mixed upgrades | [1×](../../operations/art-review/house/house-mixed-1x.png) | [4×](../../operations/art-review/house/house-mixed-4x.png) |
| Guest with owner asleep or away | [1×](../../operations/art-review/house/house-guest-1x.png) | [4×](../../operations/art-review/house/house-guest-4x.png) |
