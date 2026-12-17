# Camp menus · art handoff for Claude

*Note (Claude, 17 Dec): the clickable review and its 274 screenshots (51 MB) are kept out of the public repo. They live in the `design-looks` worktree's `docs/superpowers/specs/references/2026-12-16-menus/` (untracked; open `index.html` there), with a backup in the parent `logs/codex-looks-20261216/menus-mockups-backup/`.*

[Open the review](references/2026-12-16-menus/index.html) directly from this checkout. Keep the folder beside the [fitting room](references/2026-12-15-skins-and-dyes.html) with access to `public/assets`. [Style and component map](2026-12-16-menus-style.md).

**Review** · Rail or phone Menu opens 11 destinations. Shortcuts or ••• opens the 12 secondary pages. Phone embeds a 360 px frame. Before opens a paired screenshot with source and width selectors. The footer stages review states. All actions are local.

**Rail art** · In `public/assets/manifest.json`, use `menus.atlas` = `icons`, `menus.icons[id]` and the manifest’s image path. The frame table is `ui/icons.json`. All icons are single 18 × 18 drawings anchored at (9, 9), shared by all bodies and states. No actor layers. Keep the old symbol as fallback. Add the menus field to the client manifest type during wiring.

| Registry or shortcut id | Frame | Review |
| --- | --- | --- |
| `gladiator` | `menu-gladiator` | [Open](references/2026-12-16-menus/gladiator.html) |
| `schedule` | `menu-schedule` | [Open](references/2026-12-16-menus/schedule.html) |
| `inventory` | `menu-inventory` | [Open](references/2026-12-16-menus/inventory.html) |
| `shop` | `menu-shop` | [Open](references/2026-12-16-menus/shop.html) |
| `market` | `menu-market` | [Open](references/2026-12-16-menus/market.html) |
| `arena` | `menu-arena` | [Open](references/2026-12-16-menus/arena.html) |
| `tournaments` | `menu-tournaments` | [Open](references/2026-12-16-menus/tournaments.html) |
| `results` | `menu-results` | [Open](references/2026-12-16-menus/results.html) |
| `gladiators` | `menu-gladiators` | [Open](references/2026-12-16-menus/gladiators.html) |
| `home` | `menu-home` | [Open](references/2026-12-16-menus/home.html) |
| `settings` | `menu-settings` | [Open](references/2026-12-16-menus/settings.html) |

[1× rail sheet](../../operations/art-review/menus/menus-1x.png) · [4× rail sheet](../../operations/art-review/menus/menus-4x.png) · Regenerate with `node assets/source/tools/review-sheets.mjs --menus [dir]`.

**Evidence** · 137 screenshot pairs, 1280 × 720 and 360 × 780. Fixture mode hides some authenticated features. Those captures use the repository’s intercepted browser doubles and are marked in Before. Examples span different fixture levels and inventories. `art.js` is a frozen review subset of the manifest, standings, roster and fixture logs. Use the generated manifest for the game.

**Codex design decisions** · Exposed Gear, Cosmetics and Build as direct tabs alongside Worn. Kept Shop as the Featured shortcut. History in Marketplace demonstrates local trades because the current panel has no separate history screen. New house styling uses Room as its comparison. The seasonal visitor study exposes only Featured. Keep invitations separate from anonymous visits. Guard gets a nonbreaking label and values wrap as a unit.

**Claude owns** · Real access, focus and saved preferences, renderer, scene links, data refresh, payments, commands and release tests. Mockups illustrate state changes. The camera, sound, practice, unsupported replay examples and external actions are simulations. No runtime edits, service writes or commits.

**Checked** · Asset build and check, 210 tests in 22 files, 23 pages plus index opened offline, 75 tabs exercised at both widths, focused interaction checks including party setup, role, replay return, trade, fitting room and 1.5× Guard.
