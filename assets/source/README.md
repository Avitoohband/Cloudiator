# Art source

Every atlas, map and manifest file in `public/assets/` is generated from the code in this
folder. This code is the art source: change a generator, rebuild, and review the result. Never
edit the generated PNG or JSON files by hand. `public/assets/gallery.html` is a hand-written
inspection page. The approved encoded audio is described under [Audio](#audio).

**Production method (approved by Avi on 2026-10-12):** original pixel art written as deterministic
code, in the colorful-fantasy, angled-isometric style of reference panels A
(`docs/superpowers/specs/references/`). No image-generation output, downloaded packs or other
third-party assets are used for the artwork. The plan's wording ("image-generation tool or free licensed packs")
was replaced by this route on purpose. Task 11 records this as an approved deviation.

## Commands

| Command | Effect |
| --- | --- |
| `node assets/source/build-assets.mjs` | Verify the encoded audio, rebuild the generated assets and `provenance.json`, and remove superseded atlas images. |
| `node assets/source/build-assets.mjs --check` | Verify generated files, pinned audio hashes and the absence of orphan files in `public/assets`. `tests/assets` runs this check. |
| `node assets/source/tools/review-sheets.mjs` | Rewrite the review images in `docs/operations/art-review/`. |
| `node assets/source/tools/review-sheets.mjs --appearance [dir]` | Write only the appearance sheets (male and female bodies with each hair style, idle and walk, 1× and 4×, three colour sets, armour alignment) to `dir`, by default `node_modules/.cache/appearance-sheets/` (not committed). |
| `node assets/source/tools/review-sheets.mjs --pets [dir]` | Write the camp dog's idle, walk and sit frames in all four directions beside a gladiator, and the Supporter Banner and dog icons, at 1× and 4× to `dir` (default `docs/operations/art-review/pets/`). |
| `node assets/source/tools/review-sheets.mjs --pets [dir] --pet <id>` | Write the same sheet for another companion, such as `christmas-deer`, as `pets-<id>-1x.png` and `pets-<id>-4x.png`, with its reward icon beside the dog's. |
| `node assets/source/tools/review-sheets.mjs --season-pass [dir]` | Write the Ember hound's idle, walk and sit frames in all four directions beside a gladiator, all four reward icons and the three equipped banners, at 1× and 4× to `dir` (default `docs/operations/art-review/season-pass/`). |
| `node assets/source/tools/review-sheets.mjs --camp-scenery [dir]` | Write animal poses, town silhouettes and every Christmas prop at 1× and 4× to `dir` (default `docs/operations/art-review/camp-scenery/`). |
| `node assets/source/tools/review-sheets.mjs --skins [dir]` | Write weapons, dyes, pet coats, costume equipment, poses, shop icons, fitting backgrounds and the Christmas hair checks at 1× and 4× to `dir` (default `docs/operations/art-review/skins/`). |
| `node assets/source/tools/review-sheets.mjs --gear [dir]` | Write the seven level 15–30 sets on each body, the mixed outfit and the 27 vs 30 comparison at 1× and 4× to `dir` (default `docs/operations/art-review/gear/`). |
| `node assets/source/tools/review-sheets.mjs --house [dir]` | Write the nine exteriors and cutaways, shop icons, mixed upgrades and guest visits at 1× and 4× to `dir` (default `docs/operations/art-review/house/`). |
| `node assets/source/tools/review-sheets.mjs --menus [dir]` | Write the eleven camp rail icons on idle and selected backgrounds at 1× and 4× to `dir` (default `docs/operations/art-review/menus/`). |
| `node assets/source/tools/review-sheets.mjs --schedart [dir]` | Write the raid cards, portraits, Keeper cues and all twelve new actors’ poses at 1× and 4× to `dir` (default `docs/operations/art-review/schedart/`). |
| `node assets/source/tools/review-sheets.mjs --cardsheet [dir]` | Write labelled Schedule pictures and encounter rows at 1× and 4× to `dir` (default `docs/operations/art-review/cardsheet/`). Gold borders mark bosses. |
| `node assets/source/tools/render-map.mjs <map> <out.png> [scale] [--actors]` | Render one map offline. |
| `node assets/source/tools/render-map.mjs camp <out.png> 1 --actors --camp-scenery` | Review the Christmas anchors, each animal's rest point and the four rear crowd posts with the sample camp actors. |
| `node assets/source/tools/render-map.mjs <raid-id> <dir> --raid-review` | Render the whole raid route and its boss encounter area at 1280×720 and 360×780. The encounter render uses sample party sprites and marks the boss origin. |
| Open `/assets/gallery.html` on any static server | Play every animation live, with layer toggles and tints. |

Output is byte-identical between runs. Randomness comes only from seeded `tools/random.mjs`.
PNG compression depends on the zlib build, so the builder keeps a committed PNG whenever its
decoded pixels are unchanged. Hashes therefore stay stable across Node versions and machines.

## Atlas image names

Every atlas image is named by its content: `actors/gladiators.<hash>.png`, where `<hash>` is the first 10 hex digits of the
sha256 of its bytes (`tools/content-names.mjs`). The manifest's `atlases.<key>.image` and the atlas table's `meta.image` carry
that name, and every loader (the camp, expedition and battle scenes, the creation preview, the gallery and the offline tools)
reads it from the manifest. Never write an atlas image's path in code or tests. The frame tables (`actors/gladiators.json`) keep
fixed names, because `src/game/assets.ts` bundles them into the JavaScript.

Why (final review F1, 2026-10-26): a tab keeps the frame tables of the release it loaded, but fetches an atlas image again
for every new scene, and `/assets/*` is not cached as immutable (`scripts/build-headers.mjs`). If changed art kept its name,
a tab left open across a release would draw every gladiator from the wrong atlas cells until reloaded. With content names,
changed art has a new address. When art changes, the build writes the new image and removes the superseded version. An old
tab then cannot find its image, and shows the scene's "art could not load" notice (as for any failed image load) instead of
scrambled gladiators.

**Nothing is retained for open tabs.** The atlas images of release `84f2d44`, which was serving players when images were
first named by content, stayed at their old unhashed paths (`actors/gladiators.png`) for one release, listed in `retained.mjs`
with their sha256. They were deleted, with `retained.mjs`, its provenance records and the two retained-image tests, in the next
release that changed art: the bigger camp beds (Task 7c, 2026-10-29). A tab left open on a release that old now shows the
scene's "art could not load" notice until it is reloaded, like a tab left open across any later art change. `--check` and
`tests/assets/manifest.test.ts` now refuse any atlas image that is not a manifest atlas's current content-named version. To
keep an old release's images for its open tabs again, restore a `retained.mjs` list and its `--check` handling from git history
(`git show 8ed0697:assets/source/retained.mjs`), and delete them in the next art release.

## Audio

The twenty-six MP3s under `public/assets/audio/` are approved media. `audio.mjs` pins their full SHA-256 hashes and credits. The build verifies the bytes and writes the relative paths and credits into both manifests. To replace a file, give the encoded MP3 a name with its new ten-digit hash prefix, update `audio.mjs` and `src/features/audio/sound-manifest.ts`, remove the superseded MP3, and rebuild. The untracked `.sfx-download/` and `.music-source/` folders hold the ZIP, extracted WAVs and working files.

The twenty-three effects are by artisticdude (2.0.6 mixed seven of them and 2.0.8 four of its ten menu sounds from his recordings: `mixedFrom` in `audio.mjs` names every pack file). The listing declares CC0 and the downloaded ZIP contains no separate license notice or ZIP comment. Avi’s three music files were made under his Suno Pro plan. The individual song links and source WAV hashes are in `audio.mjs`. [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) · [Suno Pro commercial-use rights](https://help.suno.com/en/articles/2416769-do-i-own-the-songs-i-create-with-suno)

FFmpeg 7.1.1 and `libmp3lame` encoded 48 kHz CBR MP3 with metadata stripped and a Xing/LAME gapless header. The effects use 64 kbps mono. Trim only edge silence, based on a −55 dBFS threshold with a few milliseconds of margin. Fade the first 2 ms and last 4 ms, average the stereo channels, then apply the listed gain.

| Effect | WAV relative to `RPG Sound Pack/` | Source in–out (s) | Gain (dB) |
| --- | --- | ---: | ---: |
| Hit | `inventory/metal-small2.wav` | 0–0.207 | −1.16 |
| Crit | `inventory/metal-small3.wav` | 0.014–0.293 | 0 |
| Potion | `inventory/bottle.wav` | 0.013–0.388 | 0 |
| UI click | `interface/interface1.wav` | 0.015–0.142 | −1.83 |
| Reward | `inventory/metal-ringing.wav` | 0.004–0.494 | −0.69 |
| Level-up | `battle/magic1.wav` | 0.024–0.661 | 0 |

The ten menu sounds of 2.0.8 (`ui-tab` to `ui-refused`) are the exception to the recipe above: 44.1 kHz mono, 128 kbps, made from the same pack and matched in loudness to the UI click. Each one's source and edits are its `edits` line in `audio.mjs`.

The loops use 96 kbps stereo. Measure the beats in the source and take the range below with one second of preroll and 0.75 s after the cut. Use FFmpeg `atempo` with the listed factor to match the requested BPM while preserving pitch. At 48 kHz, start at `round(48000 / atempo)` frames into that segment. Take exactly `bars × 4 × 60 / BPM` seconds. Over the final 100 ms, blend the outgoing audio into the 100 ms immediately before the loop start with cosine and sine gains, so the last mixed sample leads into the first loop sample. Apply the gain before encoding.

| Loop | Source in–out (s) | Bars at BPM | `atempo` | Gain (dB) | Decoded LUFS-I | dBTP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Camp | 7.900–49.660 | 16 at 90 | 0.978750000 | −4.17 | −19.45 | −8.24 |
| Arena | 2.120–42.120 | 20 at 120 | 1.000000000 | −3.47 | −19.44 | −6.54 |
| Dungeon | 27.390–63.860 | 12 at 80 | 1.013055556 | −4.16 | −19.44 | −8.33 |

Decoded stereo RMS in dBFS (100 ms before, 100 ms centered on, 100 ms after the wrap) was −23.70 / −25.32 / −20.51 for Camp, −22.89 / −25.20 / −20.19 for Arena, and −22.80 / −21.92 / −20.35 for Dungeon. Nobody has listened to the assets in-game yet. Audition the edits and confirm browser decoding and gapless playback before release.

## Layout

- `tools/`: palette-locked `PixelCanvas` and `Mask` (`canvas.mjs`), the PNG codec, atlas packing,
  the seeded random generator, and the review and map renderers.
- `generators/rig.mjs`: the pose rig and the depth slots used to clip layers.
- `generators/poses.mjs`: keyframes for all 17 gladiator animations plus the NPC `talk` and `tend` loops.
- `generators/outfits.mjs`: layer painters for body (male and female), cloth and the female chest wrap, hair
  (short, long, ponytail, bun), armor, head gear, weapons, shield, held props (barbell, bowl, jug, the night watch's torch) and the sleeper's eye cover,
  NPC clothing, the porter's shoulder crate and troll features.
- `generators/gladiator.mjs`, `npcs.mjs`, `creatures.mjs`: actor packages.
- `generators/plain-weapons.mjs`: the four plain weapons (patch 2.0.9, the level 1, 5 and 10 sword, axe, spear and bow), ported from the approved mockup: one source drawing each, placed and turned as the tier weapons are (`gear-hands.mjs`), with the grip left open over the hand. `gladiator.mjs` and `skin-equipment.mjs` draw them, and her fills follow (`her-gear.mjs`, where fills that are one picture on screen share one, so her sheet keeps its 43 rows). NPCs and creatures keep `outfits.mjs` `weapon()`.
- `generators/weapon-skins.mjs`, `skin-equipment.mjs`, `dyes.mjs` and `pet-coats.mjs` share the `pets` actor page. A second paint pass identifies material roles and produces sparse exceptions in `ui/dye-details.json`. The original gear pixels stay intact. `fitting-room.mjs` adds hall and camp to `closeups`. See the [skins handoff](../../docs/superpowers/specs/2026-12-16-skins-art-handoff.md) and [offline compositions](tools/skin-review.mjs).
- `generators/gear.mjs`, `gear-inks.mjs`, `gear-armor.mjs`, `gear-hands.mjs`: the 42 level 15–30 pieces. The same rig draws them into the `looks` page after the season banners. This keeps both pages below 4096 px. See [gear handoff](../../docs/superpowers/specs/2026-12-16-gear-art-handoff.md).
- `generators/skins.mjs`: the original Ashroad Ronin, Threadstep Ninja, Bellgrove Guardian and Copper Lantern costumes. Copper Lantern pairs charcoal cloth and teal wraps with an asymmetric copper plate and a shuttered amber hip lantern. The fixed palettes and details follow the same pose, depth slots and anchors in both body fits. Costume cells are packed after the existing gladiator cells. The Christmas skins (2.0.2) Saturnalia Reveler, Frostbell Legionary and Yule Night Watch use the approved concepts' own painter (`christmasCostume`: a cloak at the back, boot trims, long or short sleeves, a lantern); a long cloak's hem stops inside the frame where the hips are low. Their head pieces, the Saturnalia wreath (over the hair) and the Yule hood (in place of the hair), are one untinted `costume-head` layer each for both bodies, listed after the hair layers and in the manifest's `skinHeads`. The gladiator atlas is 48 columns wide (3,072 × 3,328) so it stays under 4,096 px both ways.
- `generators/pets.mjs`: the camp dog, Ember hound and Christmas deer (idle, walk and sit, SE/NE plus mirrored SW/NW, at the gladiator's walk speed). The deer, the Winter pass reward of patch 2.0.2, ports the concept Avi saw on 2026-12-03: the dog's outline and browns, antlers, a red scarf with a gold bell and a red nose. Its sit is a deer's rest, legs folded under it.
- `generators/owl.mjs`: the Owl (patch 2.0.7), ported pixel for pixel from the approved study, with its own poses, timing and coats. It flies where the other pets walk. `pets.mjs` packs it into its own `owl` atlas (1,024 × 576), because the `pets` atlas is near 4,096 px; the client loads it only when an owl is drawn.
- `generators/her-rig.mjs`, `her-armor.mjs`: her cut of every armor (patch 2.0.8), ported from the approved mockup: her rig (his hands and feet, her own torso and slimmer limbs) and her 32 layers (her body and clothes, the early sets' skirt, her hair under a helmet in three styles, the five early pieces and the 21 tier pieces). `build-assets.mjs` packs them last, in their own `her` atlas (48 columns, 3,072 × 3,072, untrimmed), so no earlier sheet changes, and writes `actors.gladiator.her`: her layers and tints, each shared piece's layer in her cut (`pieces`), her hair under a helmet per hair layer (`helmHair`), her `base` and `skirt`. Her tier pieces go through the dye pass's marker paint like his; her early pieces take his early pieces' colour tables.
- `generators/fox-tail.mjs`: the secret fox's tail, ten frames in `camp-props` read from the byte copies of the Camp Life reels' PNGs in `fox-tail/` (24 × 17, anchor pixel (0, 12)), and the inks those add to the manifest palette.
- `generators/season-looks.mjs`: Season pass reward icons, equipped Showoff banners and manifest look IDs. Oak uses leaf-green cloth and an oak emblem, Pine uses teal cloth and a conifer, and Ember uses red cloth and a flame. The Christmas deer's icon is its face, like the dog's, with antlers, a red nose and the scarf and bell.
- `generators/christmas.mjs`: static Christmas tree, ground snow, palisade lights and wreaths.
- `generators/tiles.mjs`: corner-based 64×32 isometric autotiles. There are 16 masks per environment.
- `generators/props.mjs`: camp and expedition props, and the 16 arena wall segments.
- `generators/meadow-props.mjs`: the Meadow camp's bench, log seat, table, campfire, torch, weight and weapon racks, barrel and well (patch 2.0.8). `props.mjs` keeps the older log seat, campfire, torch and racks for the schedule cards, and that campfire for the trip maps.
- `generators/meadow-crater.mjs`: the crater on the grass beside the house (patch 2.0.9), a 3 x 3 camp prop in four calm frames; the camp shows it from its moment (`src/game/crater-gate.ts`).
- `generators/homes.mjs`: 352×192 home cutaways, plinths, trophy sprites and the shared camp doorway. The room atlas is loaded by Home only. Generated spot and actor coordinates keep arrangements stable across upgrades.
- `generators/maps.mjs`: camp and expedition map assembly, covering zones, stations, walkability, path
  graphs, lights and routes. The camp's manifest carries a separate optional placement table for Christmas and the rear crowd posts (2.0.7: the camp's own animals and their routes left; every animal in camp is a player's pet).
- `generators/pve30-maps.mjs` and `pve30-props.mjs`: authored routes, encounter clearings and terrain
  boundaries for the eight high-level destinations, with their isometric landmarks. The Deep's four
  chambers use local ground tile families packed together in its existing environment atlas.
- `generators/raid-maps.mjs`: Ironwake Redoubt and The Cinder Aerie. Defines each original layout, its terrain and prop atlas, walkable route, encounter positions and landmark props.
- `generators/raid-art.mjs`: Veyr’s seven pose frames, Prince Tavin’s portrait and the shared signal-lantern sprite used in the Aerie and in Homes.
- `generators/raid-cards.mjs` supplies two horizons and card placements over the raid map tiles. `raid-foes.mjs` packs the portraits, `aerie-guards.mjs`, `ironwake-guards.mjs` and `ironwake-keeper.mjs` in the same raid atlas. See the [schedule art handoff](../../docs/superpowers/specs/2026-12-19-schedule-art-handoff.md) for lookups and cue anchors.
- `generators/schedule-cards.mjs` combines the shared catalog, named frames and raid placements into one Schedule atlas. Read `manifest.scheduleCards.cards[id]` for a 216×106 scene or `foes[id]` for a 64×64 portrait. Both resolve on `manifest.scheduleCards.atlas`. See [Card sheet](../../docs/superpowers/specs/2026-12-19-schedule-art-handoff.md#card-sheet) for the ordered lists.
- `generators/effects.mjs`: combat effects and 16×16 icons.
- `generators/menu-icons.mjs` draws the rail and phone chooser symbols. Look up `manifest.menus.icons[id]` in `manifest.menus.atlas` for a menu ID or `shop`. Each 18×18 frame includes its outline and has a 9,9 pivot in pixels. Use the frame rectangle for each icon. The original 16×16 cells keep their positions in the shared atlas.
- `generators/pve-icons.mjs`: role, ability and element icons appended to the effects icon atlas.
- `generators/pve30.mjs`: the level-30 PvE terrain colours, creature looks, close-up scenes and
  drop-only gear icons. The established rigs animate the new creatures and draw the compatible equipped layers.
- `generators/closeups.mjs`: the side-on close-up battle backdrops (Task 14): the arena (sand floor, curved
  podium wall with banners and braziers, crowd stands, a calm editor's box behind the fighters), the tournament
  arena (Task 28) and one per expedition (woodland clearing, ruined outpost, mountain snowfield). Each is 320×128
  art pixels, shown at 3×. The tournament arena is variant C, "League Stands", which Avi chose on 2026-11-13 from the
  art preview in `.superpowers/design/2026-11-13-tournament-scene/`: the arena's wall and floor line, stands split into
  Bronze, Silver, Gold and Champion sections (each crowd, awning panel and tall banner in its league's colour), a striped
  VIP box with the trophy, six gold braziers, and raked sand with a ring painted in the league colours and the league seal.
- `provenance.json`: generated. It gives the hash, generator and license for every shipped file.

## Rules the tests enforce

- **One palette, hard edges.** Every opaque pixel uses a color from `tools/palette.mjs` at alpha 255.
  Add a color to the palette before you use it.
- **Frame sizes.** Actor frames are 64×64 with a 1px transparent border, and the ground-contact
  anchor is at (32, 58). Ground tiles are 64×32 diamonds.
- **Per-frame anchors (sleep).** The gladiator's sleep frames carry their own anchor, (16, 50): the bed's head tile centre
  inside the frame (Task 11b, Avi approved on 2026-11-11). The sleeper lies straight along its bed, which runs along map x
  (2:1 down to the right on screen), with its head on the pillow and its feet on the foot tile; the 64 px frame has too few
  rows under (32, 58) for that, so the frame moves instead of the scene. A pose's action sets it with `anchor` (`poses.mjs`),
  `gladiator.mjs` gives it to each frame and `build-assets.mjs` keeps it in `anchorPx` and `pivot`; every other frame stands
  on (32, 58), which `manifest.actors.gladiator.anchor` still names. Always place an actor frame by its own `anchorPx` or
  `pivot` (Phaser does on `setFrame`; mirroring a sw-facing actor around its anchor keeps working), never by the
  manifest's anchor. The rig's `shear` (after the lying rotation) is what lays the body along the 2:1 diagonal.
- **Reusable body.** Every gladiator layer has a frame for every body frame
  (`<layer>/<action>/<dir>/<i>`). Draw the layers in manifest order. The rig clips each layer part
  by the body parts in front of it, so a fixed draw order always gives correct depth.
- **One silhouette for every body.** Equipment is cut from the male body masks, so every opaque pixel of
  `body-female` and `cloth-female` is opaque in `body` or `cloth` of the same frame
  (`tests/assets/appearance-art.test.ts`). The female body reads as female through its face, shading and
  the chest wrap, never through extra pixels.
- **Pivots.** Atlas frames carry a normalized `pivot`, which Phaser uses as the sprite origin, and
  the pixel anchor in `anchorPx`. Never write pixel values under `anchor`: Phaser would read them
  as a normalized pivot.
- **Directions.** South-east (`se`) and north-east (`ne`) are drawn. `sw` and `nw` mirror them
  (`manifest.directions`). Only `idle` and `walk` have `ne` frames. Other actions play facing
  `se` or `sw`.
- **Projection.** The north vertex of tile (x, y) is at screen ((x − y)·32, (x + y)·16). A prop's
  anchor is the north vertex of its anchor tile. One-tile props draw at `screenY(anchor) + sortY`.
  Wider props are drawn as 32px vertical slices, each at the screen y of the footprint's front edge
  under it, so actors in front of any face draw over it. Arena wall segments ship explicit
  `slices`: each one sorts at the lowest ground point of the wall band within its own columns.
  Every sort line is biased half a pixel early, so an actor exactly on it draws in front.
  `floor` props draw under all actors and `foreground` props over them. Use `drawSlices` in
  `src/game/depth.ts` (the offline renderers use the identical `tools/depth.mjs`). The rule is also
  in `manifest.depthRule`. It is tested against every wide prop and, pixel by pixel, against the
  arena ring.

- **Close-up backdrops.** Every backdrop is 320×128, fully opaque, anchored at the floor centre (160, `groundY`), and
  differs from every other backdrop in more than half its pixels. Add a new theme at the end of `CLOSEUP_THEMES`, so every
  shipped frame keeps its place and its pixels in the atlas (prove it: the other frames' pixels and every other output's
  hash are unchanged). The tournament arena keeps the arena's wall arc and floor line (its floor starts on the arena's row
  in every column), stays sand under the fighters' feet and shadows, and its stands read as four league colour blocks.

## Runtime notes for Tasks 12, 14 and 15

- Draw one body with its clothes: `body` and `cloth`, or `body-female` and `cloth-female` for a female
  body. Draw at most one hair layer: `hair` (short), `hair-long` or `hair-ponytail`, and none when bald.
- Multiply-tint every layer that has a `tint` key (`skin`, `cloth` or `hair`) with that player's
  colour. The `accent` sash, the front flap and the helmet crest share the cloth colour, so
  players stay recognisable under heavy armour.
- An equipped skin draws the body, one untinted costume from `actors.gladiator.skinLayers`, the saved hair and the held-prop layer. Gear silhouettes and attack variants still come from the equipped or recorded gear. The gladiator card's gear toggle restores the normal drawing layers in that portrait.
- Read `manifest.actors.gladiator.gear.templates` first for the level 15–30 pieces. Share the body frame suffix and pivot, use the gear atlas and draw the untinted feet, coat (includes mantle), head, shield and weapon in that order. Skip the generic accent with a tier coat, hide the shield with a two-handed weapon, and omit tier gear in sleep. On full-body skins the two optional equipment eyes use `skinEquipment` for hand placement and depth.
- For generic silhouettes use `manifest.equipmentLayers`, keyed by the catalog template id (the part of
  `sword:1:common` before the first colon). When the gladiator holds a two-handed weapon (spear or
  bow), hide `offhand-shield`. When it wears head gear, hide every hair layer. Draw `head-helmet-crest`
  only with `head-helmet`. Always draw `held`, last: it holds what is carried and the sleeper's eye cover, which is untinted so
  no skin or hair colour darkens it.
- Move walkers at `actors.gladiator.walk.tilesPerSecond`, which matches the walk stride.
- Attack variants: `thrust` for the spear and `shoot` for the bow
  (`actors.gladiator.attackVariants`).
- Use nearest-neighbour scaling everywhere. Phaser's pixel-art mode covers this.
- Close-up replays (Task 14): draw a `manifest.closeups` backdrop, the fighters and the effects at the same
  integer `closeups.scale` (3), so every art pixel sits on one grid. Fighters stand on row `groundY` at
  `fighterX` (left faces se; right is mirrored to face sw). `src/game/battle-stage.ts` derives every pose,
  effect and damage label from the revealed battle log. `backdropFor` picks the backdrop: an encounter uses its
  creature's expedition, a tournament bout (a bracket's, or a tournament run's) `tournament`, and every other bout
  (Arena, NPC, practice) `arena`.
- Lighting, sky tint and torch glow come from the scene (Task 12). Animated props reference the
  `prop-<atlas>-torch` and `prop-<atlas>-campfire` animations.
