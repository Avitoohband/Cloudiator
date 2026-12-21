# Schedule art · 19 Dec 2026

## Card sheet

[Cards 1×](../../operations/art-review/cardsheet/cards-1x.png) · [4×](../../operations/art-review/cardsheet/cards-4x.png) · [Foes 1×](../../operations/art-review/cardsheet/foes-1x.png) · [4×](../../operations/art-review/cardsheet/foes-4x.png)

**Claude** · Register `ui/schedule-cards.json` in `ATLAS_DATA` in `src/game/assets.ts` and type `scheduleCards`. For Schedule load only `manifest.atlases[manifest.scheduleCards.atlas].image`. The `schedule-cards` PNG is 922×910, 133,673 bytes (3.20 MiB decoded RGBA). Use `scheduleCards.cards[key]` for a 216×106 picture or `scheduleCards.foes[id]` for a 64×64 portrait. Both values are frame names on that sheet. Use nearest-neighbour scaling. The raid layering notes below describe the build and preview.

| Card key | Portrait keys in display order, boss last where applicable |
| --- | --- |
| `training`, `rest`, `arena` | None |
| `deep`, `deep-15` | flooded-steps, silt-guard, stillwater-gallery, the-undertow |
| `deep-20` | cinder-landing, kiln-warden, ember-gallery, the-coal-crown |
| `deep-25` | glass-stair, shale-warden, echo-span, the-hollow-gale |
| `deep-30` | sunless-landing, vault-warden, stillforge-bridge, the-last-lantern |
| `cinder-aerie` | cinder-runner, hatch-guard, ashcaller, veyr |
| `ironwake-redoubt` | gate-sentry, winch-runner, floodwall-sentry, yard-runner, ironwake-keeper |
| Ironwake party extras | winch-guard, wall-archer, ironwake-captain, yard-archer |
| `woodland` | dire-wolf, timber-wolf, dire-wolf |
| `outpost` | raider, raider-archer, raider |
| `mountain` | rock-troll, frost-troll, rock-troll |
| `slatewater-ford` | reed-crawler, ford-scavenger, slateback |
| `cinderstep-pass` | coal-runner, kiln-prowler, ashback |
| `stormglass-ridge` | ridge-prowler, glasshorn, gale-stalker |
| `sunbreak-summit` | crest-runner, sunhorn, summit-sentinel |
| `wolf-den` | timber-wolf, dire-wolf, timber-wolf, dire-wolf |
| `raider-stronghold` | raider, raider, raider-archer, raider |
| `troll-hall` | rock-troll, frost-troll, frost-troll, rock-troll |
| `siltgate-cistern` | silt-runner, gate-guard, watercaller, the-sluicekeeper |
| `ashvault-foundry` | coal-runner, kiln-guard, embercaster, the-bellows-heart |
| `skychain-bastion` | chain-runner, anchor-guard, windcaller, the-chain-marshal |

- Camp and Deep use `ActivityChoice.kind`. The preview defaults to depth 15. Each `DEEP_DEPTHS[level].enemies` list supplies its own `creature` IDs. The four bosses share identical source pixels, so all five Deep pictures look alike.
- The seven `CATALOG_V2.expeditions` use `ENCOUNTER_CREATURES` for the first three and `PVE_EXPEDITIONS.names` via `artId` for the rest. For `CATALOG_V2.dungeons` (including `PVE_DUNGEONS`), take each distinct room foe name on first appearance, then `major`. Use each foe’s `creature` key, keeping repeats.
- Raid sites and stage order follow `src/features/raids/raid-state.ts`. Use `raidArt.cards[site].foes` and `partyOnly` for stable portrait IDs. Combat IDs are local to each fight. The preview’s `aerie` and `raid` map to the two site IDs above. All encounters matched.

**Checks** · The 348 image placements match the approved preview. Lighting is baked into the shared palette. Both 4× sheets match their 1× pixels. Build and `--check` passed for 75 files. Five card tests passed directly. The full suite hit the missing table registration, then passed 220/220 with only that entry supplied in temporary Vitest setup. Rerun after Claude wires it in.

All 11,920 previous frames and 28 atlas pairs matched before and after. In manifest/table order, SHA-256 of the concatenated binary frame hashes (each over JSON `[atlas, name, entry]` followed by cropped RGBA) was `7ea42a162fb62518abf60099bb8fbc3a7081d82cacc43cdc85d64ff3d6a140db` both times. SHA-256 of the PNG then table bytes for those same pages was `49d72ff8d962a73d667ff52b37b950de89a2b0ab13b4bf1c56f06b7d289af84f` both times.

## Earlier raid art

[Cards at 4×](../../operations/art-review/schedart/cards-4x.png) · [Keeper cues](../../operations/art-review/schedart/keeper-4x.png) · [Aerie](references/2026-12-18-2-0-4-ui/schedule.html?state=party) · [Ironwake](references/2026-12-18-2-0-4-ui/schedule.html?state=raid)

### Claude’s lookups

Read `art = manifest.raidArt`. Extend the type in `src/game/assets.ts` for `cards`, `foes` and `keeper`. The bundled `raid-art` page already loads them. Resolve images through `manifest.atlases`. The preview’s `schedule-raids.js` is a file-safe snapshot.

- On a 216×106 canvas, draw `art.cards[raidId].sky` from `art.atlas` at (0,0). Draw its `layers` in order from atlas **raidId**, then the players, then `boss` from `art.atlas`. Each placement is `[frame, left, top, width, height]`. Clip at card edges, smoothing off. See `schedule-art.js` for party positions.
- Read `art.foes[id].name` and `.portrait` (64×64). All names [already approved](2026-11-26-raids-design.md#approvals-after-the-build-2026-11-27). IDs below are art keys, independent of per-fight IDs.

| Raid ID | Ordered `foes` | Extra `partyOnly` |
| --- | --- | --- |
| `cinder-aerie` | cinder-runner, hatch-guard, ashcaller, veyr | — |
| `ironwake-redoubt` | gate-sentry, winch-runner, floodwall-sentry, yard-runner, ironwake-keeper | winch-guard, wall-archer, ironwake-captain, yard-archer |

For guards and the Keeper, resolve `manifest.animations[art.foes[id].animations[action].se]` for timing and frames. Keys are `<id>/<action>/se/<i>`, 64×64, pivot (32,58) px, mirror for SW. Idle, walk, attack, hit, defend, evade, defeat and victory use 4/6/4/2/2/3/4/4 frames. Veyr keeps `art.dragon`. The Keeper’s left-facing `art.keeper[cue]` gives `keeper/{idle,chain-warning,chain-sweep,defeat}` at Veyr’s 160×88 and (104,81).

**My calls** · A volcanic sunset behind the ash bridge and a moonlit harbour behind the floodwall. Only the horizons needed new scenery. The Keeper swings the fortress anchor. Four extra portraits sit under Party foes.

### Checks and remaining work

All 11,553 prior frames matched before and after. In manifest/table order, SHA-256 over the concatenated frame digests (atlas/key, JSON entry, decoded RGBA) was `5a1d5e8f2e03a397164eb873dbf60ae2df0f614746f72bbc95e4c38536eae78d` both times. The other 27 atlas PNG/table pairs were byte-identical.

Build and `--check` passed (73 files). Node verified the four game asset validators, two draws of 375 raid frames, 96 animations, five 1×/4× sheet pairs and the preview draw calls. Offline npx initially returned `ENOTCACHED` before collection. With the dependency junction available, all 215 pre-card-sheet asset tests passed. Claude owns runtime, browser checks, CHANGELOG, commit and release.
