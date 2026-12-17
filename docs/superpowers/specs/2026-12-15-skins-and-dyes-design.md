# Weapon skins and dyes for gear and pets · Patch 2.0.3

Avi approved the [clickable preview](references/2026-12-15-skins-and-dyes.html) on 15 December 2026 and moved these cosmetics to [the next patch](../../ROADMAP.md) alongside [the 42 gear designs](2026-12-15-gear-progression-design.md). This updates [ideas 158, 173 and 179](2026-10-29-next-patch-ideas.md) and keeps idea 180’s prices. The preview is an offline design reference. The game and shop still need implementation and release approval.

## What players see

In **Collections**, choose a sword, axe, spear or bow and press **Try this look**. The **Dye chart** shows colors side by side. In the **Fitting room**, switch between the dye hall, camp and expedition backgrounds. **Show original** compares the outfit and pet with their original appearance. **Reset** clears the preview. Trying a look spends nothing and leaves the equipped outfit alone.

| Collection | Sword | Axe | Spear | Bow |
| --- | --- | --- | --- | --- |
| Firebird | Sunflare | Firewing | Phoenix Pike | Ember Arc |
| Frostglass | Ice Shard | Frostbite | Prism Lance | Northlight |
| Wildthorn | Briar Blade | Oakheart | Thornspire | Ivy Arc |

- **Weapon skins** cost $2.49 each. All 12 are permanent. Each works on its matching weapon type. A weapon dye previews the regular weapon in that color. Returning to a skin restores the skin’s own palette.
- **Armor and weapon dyes** last 30 days. One costs $0.99 or 200 renown. A pack of three costs $1.99. Armor dye covers the worn headpiece, body, boots and shield together. The regular weapon has its own color choice. The 11 colors are Bronze, Silver, White, Black, Blue, Platinum, Gold, Crimson, Jade, Violet and Emerald. Original clears the preview.
- **Pet dyes** cost $1.99 per permanent color for that pet. Keep the coat markings, face and accessories readable. The pet is earned or acquired separately.

## Decided 16 December 2026 (Avi)

- **Dye packs ($1.99):** the game chooses the colors, in four themed packs of three dyes: Metals (Bronze, Silver, Gold), Royal (Platinum, Crimson, Violet), Nature (Jade, Emerald, Blue) and Night and day (Black, White, Silver). Avi: "3 dyes, the system chose the colors, there would be few packs of 3 dyes." Each dye is used when the player chooses and lasts 30 days from then (Claude's reading of the offered option).
- **The same color again adds 30 days** to the time still running.
- **Showing the weapon and shield over a full-body skin:** an eye icon on the weapon line and on the shield line in Cosmetics. When it is on, that piece shows over the full-body skin, with its weapon skin and dyes. Armor dye on head, body and boots shows only when the armor shows. Avi: "option to choose in menu, some plays would like to show their weapon, weapon skin or dye, there could be an eye icon on the on that skin\dye in the cosmetic menu which toggle it", then "Weapon and shield".
- **Codes can give dyes** (one dye, 30 days from when it is used) as well as weapon skins and pet colors.

## Pet availability

*Superseded 2026-12-17:* Avi moved the pet coats to the build after the weapon skins and dyes, and added the winged cat (Kite tabby row) with its five colors to that build ("next build, and also add the cat pet with dyes"). The bat and the cloud calf keep 2.1. These looks ship in 2.0.4 or later, not 2.0.3; see the [build design](2026-12-17-skins-and-dyes-build-design.md).

All 30 coat designs are included in the 2.0.3 art handoff. Only offer a color when its pet is available. The last three rows are labeled as concepts in the preview. Their pets retain Claude’s 2.1 schedule, so their 15 colors wait for those releases.

| Pet | Five colors | Available with |
| --- | --- | --- |
| Camp dog | Pearl, Ink, Honey, Lagoon, Amethyst | 2.0.3 |
| Ember hound | Glacier, Moss, Plum, Ink, Maple | 2.0.3 |
| Christmas deer | Pearl, Pine, Chestnut, Azure, Amethyst | 2.0.3 |
| Belfry bat | Cinder, Honey, Lagoon, Glacier, Rose | Bat in 2.1 |
| Kite tabby | Silver, Ink, Sorrel, Rose, Amethyst | Winged cat in 2.1 |
| Cirrus calf | Honey, Rose, Mint, Glacier, Amethyst | Cloud calf in 2.1 |

Permanent full-body skin colors, pet naming, the tiny dinosaur, additional gear and Forge upgrades keep their separate 2.1 plans.

## Handoff for Claude

Checked against `claude/2.0` at `93a169cd`. The linked HTML includes the approved sprites, all seven armor sets and 14 regular weapons. The local art sources and preview checks are in `.superpowers/design/2026-12-15-dyes-and-skins/` in the design worktree.

- [ ] Start with failing tests for preview isolation, compatible weapon types, separate armor and weapon colors, and pet-specific ownership. Preserve the [full-body skin and Show gear rules](2026-11-25-skins-design.md). A two-handed weapon still hides the shield. Cosmetics never change stats, attack timing or outcomes.
- [ ] Use the [game art pipeline](../../../assets/source/README.md) to adapt the static poses for both bodies, movement, sleep and battle. Check camp, portraits, Showoff and replays on desktop and a 360 px phone. Include mixed gear, the bow beside a pet and switching back to Original.
- [ ] Test 30-day expiry separately from permanent ownership. Verify that a preview cannot grant an item, start a timer or charge a player. Check both payment options and the three-color pack before release.
- [ ] Once built, update the changelog and feature list. When shipped, move the matching [Future Updates draft](../../game-info/future-updates.draft.json) entry `entry-8bcfd9ed-5000-43de-a959-9c2832006b68` to the Wiki. Keep `entry-17cd9390-9466-4c17-b779-e6a584257682` for 2.1 full-body skin colors.
