# Wear after a claim, a Cosmetics tab and an Inventory Cosmetics chip (2.0.3, idea 189)

Approved by Avi on 2026-12-10 from the clickable mockup
(https://claude.ai/artifact/9gWsDv5N4PdweaqktNmjCt): "Looks right, build it", then, after he asked for the
Inventory grid ("So need to do how it shows in the item grid, not only in the warn items"), "Looks right, build
all" and "Only under Cosmetics".

## Why

Avi claimed a banner from the gift menu and could not tell whether he had it: it did not show under the gear,
and nothing offered to put it on. Players should see every look they own in one place, wear a fresh reward at
once, and find their looks where they look for items.

## What the player gets

1. **Gift menu, Season pass page.** A claimed banner, pet or skin shows `✓ Claimed` and a **Wear** button. Once
   worn the row shows `✓ Wearing` and **Take off**. Titles keep `✓ Claimed` only. Under the rewards a line says
   "All your banners, pets and skins: My gladiator › Cosmetics ›" (it replaces the per-row "In Looks" link).
2. **My gladiator › Worn equipment** gets two tabs, **Gear** and **Cosmetics**. Gear is today's gear, with the
   Looks block replaced by one line: "Banners, pets and skins are in Cosmetics ›". Cosmetics shows what is worn
   (Skin, Banner, Pet, like the gear slots), the chips All · Banners · Pets · Skins, and a card for every banner,
   pet and skin. Order in each group: worn, owned (Wear), Winter pass rewards still to claim (Claim it › or
   "Opens on day N"), then the Supporter shop's (In the shop ›, which opens the shop on that item's page).
3. **Inventory** gets a **Cosmetics** chip after Potions. It shows the owned banners, pets and skins as tiles
   (Worn on the worn one, New on a fresh one) and a dashed "More looks in the shop ›" tile. A tile opens a card
   with Wear or Take off and "All looks: My gladiator › Cosmetics ›". The count line says
   "N looks · looks use no bag slot". Looks never show under All.
4. **New marks.** A look gained since the player last opened Cosmetics (tab or chip) is marked New, and the
   Cosmetics tab and chip carry a dot until opened.
5. Wear and Take off say "X is on." / "X is off.". Looks give no combat bonus; the daily limit on changes and
   its message stay as today.

## How (Claude's calls)

- No server change: Wear and Take off send the existing `set-looks` command through `saveLooks`, so ownership,
  the action cap and the daily limit stay enforced by SQL.
- One catalog (`look-catalog.ts`) lists every look with its kind, owner state and source, used by all three
  surfaces. One hook (`useWearLook`) holds the save logic now in `LooksBlock` (operation reuse, lock, refusal
  text); `LooksBlock` is replaced by the Cosmetics tab.
- Unowned Winter pass rewards appear only while a pass is on sale or active; after it ends only owned ones show.
  "Claim it ›" and "In the Winter pass ›" open the gift menu on the Season pass page.
- The Arena banner (1.6) shows only to its owners. The Normal look is the skin slot's empty state, not a card in
  Inventory.
- New marks are kept per gladiator in the browser (`localStorage`); the first read marks everything owned as
  seen, so nothing old is New.

## Not in scope

Why Avi's banner did not show in production (needs a production read with his go); any change to claiming,
prices or the shop itself.
