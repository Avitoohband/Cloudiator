# Wiki changes to make when 2.0.3 ships

**Applied 2026-12-16 (2.0.3 release 34ee7df3, Avi's go):** the rest of this file. Wiki v26 (25 topics, 28,240 bytes) and Future Updates v14 (36 plans, 11,368 bytes; the shipped notices, quicker buttons, Potions place, bound gear in Sell and Arena balance entries removed, level 17 armor added). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Do not apply this file again.

**Applied 2026-12-10 20:05 UTC (Avi: "Publish both now (Recommended)", after release b3259e4a):** Wiki v24 carries Confirm trip, the sort arrow and Wear in Cosmetics (sections below); Future Updates v12 dropped `sort-direction`, `wear-and-cosmetics` and the Aerie Confirm sentence. The drafts equal the published documents.

**Applied 2026-12-10 06:2x UTC (Avi: "Publish both now"):** Wiki v22 carries the Welcome gift sentences in Start in camp; Future Updates v10 (36 plans) dropped the `welcome-gift` entry. `wiki.draft.json` and `future-updates.draft.json` now equal the published documents.

The Wiki explains live features only. Apply this copy at the release that makes the welcome gift live (the database update M56, the
game-command function and the client with the Welcome gift card), on Avi's go. Measured on the Wiki draft of 9 December
(`wiki.draft.json`, 25 topics, 25,126 bytes): the addition below keeps 25 topics and stays far under the 40,000-byte limit.

## Future Updates at release

When the welcome gift ships, remove the `welcome-gift` entry from `future-updates.draft.json`.

## Welcome gift [Start in camp]

*Add after the first sentence of Start in camp.*

Every gladiator made from 9 December 2026 on gets a welcome gift once: 3 Health potions, 3 Stamina potions and 100 gold. A Welcome gift card opens in the camp; press Claim gift and it goes straight to your bag. Later or × closes it until your next visit. If your bag is full, press Open bag, make room, then claim again: the gift keeps waiting.

## Confirm trip for raid parties [Raids and the dragon]

*Pending: apply at the 2.0.3 release that ships the Aerie confirm fix (client only), on Avi's go. Add after the first paragraph of Raids and the dragon.*

To bring friends to The Cinder Aerie or Ironwake Redoubt, press Choose party, press Add beside each friend, then Confirm trip. The party window, the raid page and Schedule's afternoon card then say Booked. If no friend has accepted when the afternoon starts, you rest instead and no stamina is used.

At that release, also remove the sentence "Choosing a party also gets a clear Confirm button, and Schedule then shows the trip you picked." from The Cinder Aerie entry in `future-updates.draft.json`.

## Sort up or down [Gear and builds; Shops and Marketplace]

*Pending: apply at the 2.0.3 release that ships the sort arrow (client only), on Avi's go.*

In Gear and builds, after "and use Sort to order items, for example by level or name.", add:

The arrow beside Sort turns the list around, for example lowest Damage first or names from Z to A. Each sort starts in its usual order.

In Shops and Marketplace, replace "search by name or sort by newest, price or level." with:

search by name or sort by newest, price or level; the arrow beside Sort turns the order around.

At that release, also remove the `sort-direction` entry ("Sort up or down") from `future-updates.draft.json`.

## Wear and Cosmetics [Titles and profiles; Supporter shop; Season pass]

*Pending: apply at the 2.0.3 release that ships Wear, the Cosmetics tab and the Inventory chip (client only), on Avi's go.*

In Titles and profiles, replace "✦ Open my Showoff card in Looks." with:

✦ Open my Showoff card in My gladiator › Worn equipment › Cosmetics.

In Supporter shop, replace "Set Skin, Banner and Pet in My gladiator › Worn equipment › Looks." with:

Wear a skin, banner or pet in My gladiator › Worn equipment › Cosmetics, or in Inventory under the Cosmetics chip. Looks use no bag slot and give no combat bonus.

In Season pass, replace "Use Claim reward when a reward unlocks, and equip it in Looks." with:

Use Claim reward when a reward unlocks, then press Wear beside it to put it on. Take off removes it again.

In Season pass, replace "Wear it under Looks." with:

Wear it from the gift button or My gladiator › Worn equipment › Cosmetics.

At that release, also remove the `wear-and-cosmetics` entry ("Wear your rewards, and a Cosmetics tab") from `future-updates.draft.json`.

## Account-bound gear in Sell [Shops and Marketplace]

*Pending: apply at the 2.0.3 release that ships greyed bound gear in Marketplace › Sell (client only), on Avi's go.*

In Shops and Marketplace, after "At any level, list eligible gear in Marketplace › Sell.", add:

Account-bound gear shows there too, greyed with a lock: it can't be listed, only worn or salvaged.

At that release, also remove the `bound-gear-in-sell` entry ("Your account-bound gear shown in Marketplace › Sell") from `future-updates.draft.json`.

## Bug and fix notices [The camp]

*Pending: apply at the 2.0.3 release that ships the notices (the database update M58, the game-info function and the client), on Avi's go. Add at the end of The camp. At that release, also remove the `bug-fix-notices` entry from `future-updates.draft.json`.*

A line at the top of the camp tells you about a bug we know of or one we just fixed; close it with ×. Known bug lines have an amber edge and Fixed lines a green one. Each shows for a few hours, and × hides it on that device.

## Arena class balance [Combat, dodge, and critical hits; Classes and attributes]

*Pending: apply at the 2.0.3 release that ships the Arena balance (the game-worker and game-command functions, then the client; no database update), on Avi's go. At that release, also remove the `arena-class-balance` entry from `future-updates.draft.json`.*

In Combat, dodge, and critical hits, replace "In the Arena and tournaments, health is 123 + 3.25 per Vitality." with:

In the Arena and tournaments, health is 175 + 5.25 per Vitality, and armor counts half, so heavy gear no longer decides most fights.

In Classes and attributes, after "Berserkers favor Strength, Guardians favor Vitality and Endurance, and Duelists favor Agility and Precision.", add:

In the Arena and tournaments, Duelists deal 40% more damage.

In Classes and attributes, replace "Strength increases damage." with:

Strength increases damage. In the Arena it gives the same damage per second with any weapon, so slow weapons hit harder per swing.

In Arena and renown, after "Choose Arena in the evening for three bouts with different foes in your league.", add:

You meet gladiators of similar combat strength, which counts health, damage, armor, stance and dodging.

## The Potions place [Potions; Stamina and Rest]

*Pending: apply at the 2.0.3 release that ships the Potions place (the database update M59, the game-command function, then the client), on Avi's go. At that release, also remove the `auto-stamina-potions` entry from `future-updates.draft.json`.*

In Potions, after "You can drink two each game day.", add:

My gladiator has a Potions section with the stamina and health potions you own. Switch on "Drink one by itself before an activity": when the next activity needs more stamina than your gladiator has, your gladiator drinks the fewest stamina potions that cover it, instead of resting. The two a game day still count. Schedule says when a potion will be drunk, and the activity's message and Results say what was drunk.

In Potions, after "The default is 40%.", add:

The same setting is in My gladiator › Potions, under In a fight.

In Stamina and Rest, replace "If your gladiator cannot afford an activity, that slot becomes Rest." with:

If your gladiator cannot afford an activity, that slot becomes Rest, unless the Potions switch has a stamina potion drunk first.

## Quicker buttons [Potions; Classes and attributes; Raids and the dragon]

*Pending: apply at the 2.0.3 release that ships the Quicker buttons (the client only), on Avi's go. At that release, also remove the `quicker-buttons-2-0-3` entry from `future-updates.draft.json`.*

In Potions, after the Potions place sentences, add:

When the stamina notice says your next activity will not run, and a stamina potion can still make it run, press Drink a stamina potion on it. The notice shows how many you have and how many you drank this game day, then says what the drink changed.

In Classes and attributes, after "In My gladiator, hover, focus or tap an attribute or stat to read what it means and what changes it.", add:

Attributes and stats always has a button to the planner: Spend points while points wait, otherwise Plan a build.

In Raids and the dragon, at the end, add:

Once Tavin's message is on the quest, press Read the story again to read the parts you reached, one at a time with Back and Next.

## Sort by rarity within a level [Gear and builds]

*Pending: apply at the 2.0.3 release that ships it (the client only), on Avi's go.*

In Gear and builds, after "Each sort starts in its usual order.", add:

Sorting by level puts Rare pieces first within each level, then Uncommon, then Common.
