# Marketplace › Sell shows account-bound gear, greyed (2.0.3, idea 182)

**Status:** approved by Avi 2026-12-10 from the clickable mockup ("Approve, build it (Recommended)"):
https://claude.ai/artifact/9DJFG69GbB9bWYz566x5GU (source and screenshots: parent `logs/mockups-20261210/sell-bound/`).

## Why

Avi, 2026-12-08: "in marketplace sell, I don't see all my items. my chain items don't apear there, also for chainward bade and
subbreak blade". Not a bug: the level 15 to 30 drops (Chainward Blade, Sunbreak Blade, the Skychain Bastion pieces) are
account-bound, and Sell offers only free, tradable equipment. Its footer says so, but nothing shows that the bound pieces exist,
so they look lost. Avi chose "show them greyed with hint" (idea 182). Success: a player opening Sell sees every bound piece they
own and understands at once why it can't be listed.

## What the player sees

- Sell's grid lists the listable gear first, as today, then every account-bound equipment piece the player owns, greyed, with a
  small lock in the corner. Sort, direction, search and the All / Weapons / Armor chips apply inside each group; listable gear
  always comes first.
- Hover (or keyboard focus) on a bound tile shows a hint: **Account-bound:** can't be listed. A worn piece adds "Worn."
- Choosing a bound tile (click, tap or keys) shows its card: icon, name, "Level 27 · rare · Account-bound" (plus " · Worn" when
  worn), its stats, and instead of the price box a **Can't be listed** box: "Account-bound gear from dungeons, raids and The Deep
  stays on your account. It can't be listed or sold to NPCs." then "You are wearing it. " when worn, then "Wear it, or salvage it
  for N salvage, in Inventory." (N is the salvage the Inventory card names for that piece.)
- The tile line reads "8 tiles · 4 can be listed" (counts of what is shown); the footer reads "Not offered: equipped or reserved
  items, renown gear, salvage. Account-bound gear shows greyed: it can't be listed."
- On a phone, tapping a bound tile reveals its card below the grid, as tapping a listable tile does today.
- With nothing listable but bound pieces owned, the grid shows the bound pieces (no "Nothing to list right now" screen); the
  card prompt stays "Choose an item from the grid to list it."

## Goals, non-goals, anti-goals

- Goal: nothing the player owns as equipment looks missing from Sell because it is bound.
- Non-goals: listing bound gear, selling it to NPCs, a button that jumps to Inventory (Avi approved the card text without one).
- Anti-goals: a bound tile that can reach List for sale or send a listing command; renown gear, salvage, potions or tradable worn
  or reserved gear appearing (they stay out, as today).

## Approaches

1. **Client only (chosen).** The owner state the client already reads holds every inventory item with its `binding`, so the Sell
   tab can show bound equipment beside `listableItems` with no database or Edge change. The database already refuses a listing
   of a bound item, so nothing new needs guarding.
2. A server-side "shown in Sell" list: rejected, no new data is needed and it would add a migration for display only.
3. Showing every unlisted item with its own reason (worn, reserved, renown, bound): offered to Avi as "Also grey worn tradable
   gear"; he chose the bound-only version.

## Decided details (Claude's calls in the mockup, approved with it)

- Bound pieces the player is wearing show too, marked Worn.
- Which items: equipment of the current catalog (`CATALOG_V2.items`, so v1 and v2 gear), `binding === 'bound'`, not renown gear
  (a catalog entry with a renown price, or renown origin), quantity 1. Cosmetics, salvage and potions never show.
- A bound tile is a radio in the same radiogroup (keyboard reachable, arrow keys move across both groups) with the label
  "<name>, level <tier>, <rarity>, account-bound, can't be listed" (", worn" when worn).
- Nothing is sent for a bound tile: no price field, no List for sale button.

## Left to the builder

The lock badge's drawing, exact greyed filter values (the mockup uses grayscale .9, brightness .62, opacity .7 on the icon), the
tooltip's placement, and test names. Copy above is fixed.

## Release

Client only, in a 2.0.3 release on Avi's go. At that release the Wiki's Shops and Marketplace topic gets one sentence on greyed
bound gear (`docs/game-info/wiki-2.0.3-pending.md`) and Future Updates drops `bound-gear-in-sell`.
