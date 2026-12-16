# House skins and camp menus · Patch 2.0.3

Avi approved the [house designer](references/2026-12-15-house-skins.html) and [camp menu](references/2026-12-15-camp-menu.html) on 15 December 2026 for the [next patch](../../ROADMAP.md). These offline previews establish the art and navigation direction. The menu has 11 entry points and 25 sample sections. The game still needs implementation, review and release approval.

This moves the menu work and home portions of [ideas 126, 133, 157 and 191](2026-10-29-next-patch-ideas.md) into 2.0.3. Keep [gear progression](2026-12-15-gear-progression-design.md) and [skins and dyes](2026-12-15-skins-and-dyes-design.md) aligned with the same three collections. The preview's Cirrus calf is a concept for 2.1.

## One house skin fits every upgrade

In **Supporter shop → Home**, choose Firebird Villa, Frostglass Keep or Wildthorn Cottage. Open **Upgrades** to compare all nine combinations from outside or inside. Pick one to try it in **Decorate**. Switch tiers without losing the current mix of roof, door, furniture, wall banners and rug. **Show original** compares against the classic home at the same tier. **Undo** reverses the last edit.

| Existing room | Trophy spots | Firebird Villa | Frostglass Keep | Wildthorn Cottage |
| --- | ---: | --- | --- | --- |
| Lodge · free | 2 | Red tiles and sun crest | Snowy blue tiles and crystal crest | Moss, ivy and a round window |
| Trophy room · 60 gold | 4 | Lit dormer with brass trim | Ice-framed dormer | Timber dormer in the leaves |
| Great hall · 150 gold | 6 | Sun tower and pennant | Crystal spire | Leaf turret |

- Keep one shared camp entrance. Show the personalized exterior and cutaway when the home opens. The existing [Home rules](2026-11-26-homes-design.md) still govern building, gold costs, trophy capacity, placement, privacy and invitations.
- A skin covers all three tiers. An upgrade keeps the selected look, mixed pieces and placed trophies without a second purchase. Trying a tier only changes the preview. Skin ownership grants no room upgrade, extra stand, stat or reward. The shop sells cosmetics. *Decided 16 Dec 2026 (Avi):* each style costs **$4.99** and covers all three tiers and every piece; pieces are not sold separately. Codes can give a house skin.
- **My home** has Room, Trophies and Guests. An invited guest can inspect trophies and see the owner asleep when the owner is resting at home. This replaces the previous empty guest cot in that case. Use the actual home sleep placement, never the inactivity flag. Keep the cot empty when the owner is away. The sample Resting toggle and sample invitations are preview controls only.

## Menu coverage for implementation

Apply the style to every player menu. Use the illustrated navigation on desktop, a compact Menu chooser on phones, and labeled tabs with small previous and next arrows. Keep the earlier Roomy direction with a clear main action, secondary actions under More and longer help under Details. Honor saved size, width and rail placement preferences. The sample character, prices, activities and counts illustrate layout only.

The [registry](../../../src/features/shell/menus.ts) has ten player panels when Home is enabled. [Shop](../../../src/features/shell/MenuRail.tsx) is the eleventh shortcut. Preserve the following flows even where the preview shows only a few rows.

| Entry | Keep in the finished design |
| --- | --- |
| My gladiator | Overview, Level and stamina, Potions, Attributes and stats, Worn equipment, History, build planning, Gear and Cosmetics, Friends and profile actions |
| Schedule | Edit, save and undo, Day plans, parties and activity requirements. Carry the same style into the planned Activities entry after Schedule |
| Inventory and shops | Item grid, filters and sorting, item details, equip, sell, salvage, buyback, shops and Forge |
| Shop | Open Featured in the Supporter shop. Retain Skins, Pets, Cosmetics, Bag slots and Redeem a code. Add Home and keep the fitting room accessible |
| Marketplace | Browse, Sell, listing management and history |
| Arena | Standings, bout cards and replay links |
| Tournaments | Registration, brackets and placements |
| Results | My bouts, Everyone, Your rewards and replay actions |
| Gladiators | Roster, search, profiles, camera actions, friends and visits |
| Home | Build, upgrade, decorate, arrange trophies, manage guest access and visit |
| Settings | Menu preferences, names and titles, seasonal decorations, sound and help |

Use the same visual language for related dialogs and secondary screens. Include Messages, Notifications, Game Info, daily rewards, season pass, account controls, profiles, Friends, role and title pickers, replay controls and While you were away in the review. These flows still need individual checks. Preserve player and visitor access, existing shortcuts and return paths. The week calendar, picture tiles, new filters, new pets and a future town retain their own schedules.

## Handoff for Claude

Checked against `claude/2.0` at `93a169cd`. The two linked files are self-contained. Local art and browser checks are in `.superpowers/design/2026-12-15-house-skins/` in the design worktree.

- [ ] Start with failing tests for tier changes, preview isolation, ownership and guest access. Test all nine combinations, a mixed house across both upgrades, unchanged trophy placements, an expired invitation and a sleeping or absent owner. Check that previews cannot spend gold, buy an item or send an invitation.
- [ ] Check every row against the current menu registry and release branch before replacing any view. Keep added features from concurrent work. Review missing screens over real screenshots before building them. Verify keyboard, touch, focus return, narrow layouts and existing interactions with real game data.
- [ ] Check the game at 1280 × 720 and 360 px wide. Include loading, empty, error, confirmation, overflow and read-only states. Prototype checks cover the example screens only.
- [ ] On release, update the Wiki and retire the matching [Future Updates](../../game-info/future-updates.draft.json) entries `cleaner-menus`, `entry-7a1a48c5-2293-4271-969b-ab2e7d7e6b2e` and `rest-at-home` when each feature ships.
