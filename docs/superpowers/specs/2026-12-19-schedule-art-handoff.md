# Schedule art · 19 Dec 2026

[Cards at 4×](../../operations/art-review/schedart/cards-4x.png) · [Keeper cues](../../operations/art-review/schedart/keeper-4x.png) · [Aerie](references/2026-12-18-2-0-4-ui/schedule.html?state=party) · [Ironwake](references/2026-12-18-2-0-4-ui/schedule.html?state=raid)

## Claude’s lookups

Read `art = manifest.raidArt`. Extend the type in `src/game/assets.ts` for `cards`, `foes` and `keeper`. The bundled `raid-art` page already loads them. Resolve images through `manifest.atlases`. The preview’s `schedule-raids.js` is a file-safe snapshot.

- On a 216×106 canvas, draw `art.cards[raidId].sky` from `art.atlas` at (0,0). Draw its `layers` in order from atlas **raidId**, then the players, then `boss` from `art.atlas`. Each placement is `[frame, left, top, width, height]`. Clip at card edges, smoothing off. See `schedule-art.js` for party positions.
- Read `art.foes[id].name` and `.portrait` (64×64). All names [already approved](2026-11-26-raids-design.md#approvals-after-the-build-2026-11-27). IDs below are art keys, independent of per-fight IDs.

| Raid ID | Ordered `foes` | Extra `partyOnly` |
| --- | --- | --- |
| `cinder-aerie` | cinder-runner, hatch-guard, ashcaller, veyr | — |
| `ironwake-redoubt` | gate-sentry, winch-runner, floodwall-sentry, yard-runner, ironwake-keeper | winch-guard, wall-archer, ironwake-captain, yard-archer |

For guards and the Keeper, resolve `manifest.animations[art.foes[id].animations[action].se]` for timing and frames. Keys are `<id>/<action>/se/<i>`, 64×64, pivot (32,58) px, mirror for SW. Idle, walk, attack, hit, defend, evade, defeat and victory use 4/6/4/2/2/3/4/4 frames. Veyr keeps `art.dragon`. The Keeper’s left-facing `art.keeper[cue]` gives `keeper/{idle,chain-warning,chain-sweep,defeat}` at Veyr’s 160×88 and (104,81).

**My calls** · A volcanic sunset behind the ash bridge and a moonlit harbour behind the floodwall. Only the horizons needed new scenery. The Keeper swings the fortress anchor. Four extra portraits sit under Party foes.

## Checks and remaining work

All 11,553 prior frames matched before and after. In manifest/table order, SHA-256 over the concatenated frame digests (atlas/key, JSON entry, decoded RGBA) was `5a1d5e8f2e03a397164eb873dbf60ae2df0f614746f72bbc95e4c38536eae78d` both times. The other 27 atlas PNG/table pairs were byte-identical.

Build and `--check` passed (73 files). Node verified the four game asset validators, two draws of 375 raid frames, 96 animations, five 1×/4× sheet pairs and the preview draw calls. No browser run. **Vitest pending** · The supplied checkout has no `node_modules` junction. Offline npx returned `ENOTCACHED` before collection. Run `tests/assets` with the project’s read-only junction and dotenv safeguards once available. Claude owns runtime, browser checks, CHANGELOG, commit and release.
