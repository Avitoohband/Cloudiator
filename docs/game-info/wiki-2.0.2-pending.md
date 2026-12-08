# Wiki changes to make when 2.0.2 ships

**Applied 2026-12-05 (patch 2.0.2 release, Avi's go):** stages (a), (b) and (c) together, because the Winter pass and the `christmas-2026` event were published the same hour. Production Wiki v16 (25 topics, 24,815 bytes) and Future Updates v6 (20 entries, 5,212 bytes; the five shipped entries plus `christmas-deer`, `season-pass` and `real-money-shop` removed). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Do not apply this file again.

The Wiki explains live features only. Apply this copy in three stages, each only when its features are live: (a) at release, after the 40,000-byte limit update is live; (b) when the Winter pass is published; (c) when the Christmas event is published. Stages (b) and (c) wait because the Winter pass and the Christmas skins go on sale only when an operator publishes them, after 2.0.2 ships. The copy goes after the copy in `wiki-2.0-pending.md` (the sections of that file not yet in `wiki.draft.json` are the three new topics Supporter shop, Season pass and Limited-time events, plus Limited titles). Brackets give the topic title. Add the copy to that topic unless the section gives a placement or replacement. Keep the existing guide links. Every section is in exactly one stage; a section headed "again" or "once more" replaces the sentence an earlier stage added, and every other sentence keeps its wording.

Measured on the Wiki draft of 4 December plus the 2.0 copy, with each stage applied on the one before (the count the server checks: `octet_length(document::text)`, at most 40 topics and 40,000 bytes):

| After | Topics | Bytes |
| --- | --- | --- |
| Draft of 4 December alone | 23 | 21,524 |
| Stage (a), release | 24 | 23,144 |
| Stage (b), Winter pass published | 25 | 24,322 |
| Stage (c), Christmas event published | 25 | 24,815 |

All four fit the 40,000-byte limit that the 2.0.2 database update sets. Stage (c) is over today's 24,000, so apply stage (a) onward only after that update is live in production. The 2.0 sections below are applied in their shorter form, and Limited-time events (Lantern Vigil) is held back until it is live. Script: `.superpowers/sdd/2026-12-03-patch-2-0-2/final-wiki-stages-measure.mjs`.

## Future Updates at release

When 2.0.2 ships, remove these entries from `future-updates.draft.json`: `shop-front-page`, `bigger-daily-reward`, `easier-friends`, `merchant-shop-button` and `deep-raids-day-plans`. Keep `season-pass` (it already names Winter Supporter and Frostbell Legionary) and `real-money-shop`: they move out only when live checkout opens and the Winter pass is published, not with 2.0.2. Do not edit the draft before the release.

At stage (b), when the Winter pass is published, also remove `christmas-deer` and `season-pass` (the deer is a Winter pass reward, so it is not live before then). `real-money-shop` leaves when live checkout opens.

# Stage (a): apply at release, after the 40,000-byte limit update is live

## Day plans bookings [Your daily schedule]

In Day plans, the next afternoon's card offers The Deep (level 15), Raids (level 27) and The Cinder Aerie (level 30). A locked one shows the level you need.


## Merchant Shop [Shops and Marketplace]

*Also remove “Brutus and Livia talk too; click their stalls to open the shops.” from Camp life.*

Sister Iona, Brutus and Livia talk first. Press Shop in their speech bubble to open Potions, Weapons or Armor.

## Featured page and the Shop button [Supporter shop]

*Replace the first sentence of Supporter shop and payments.*

Press 🛒 Shop in the menu, or open Inventory and shops › Supporter shop. The shop opens on Featured: the Supporter Banner and, while they last, limited-time offers, with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code.

## Daily reward [Shops and Marketplace]

*Replace the Daily reward paragraph.*

The gift button by Messages shows a gold dot when a reward is ready. Choose Daily reward and press Claim once a day from 00:00 UTC. Days 1 to 6 give 10, 10, 15, 15, 20 and 20 gold, plus 10% for each level your gladiator has when you claim: 20 to 40 gold at level 10, 40 to 80 at level 30. Day 7 is a supply chest: 2 stamina potions, 1 health potion, 3 salvage and 10 renown. If your bag is full, what does not fit is sold for its selling price. Miss a day and the streak starts again at Day 1.

## Adding friends [Friends and spars]

*Replace the first sentence (“On another player's card, choose Add friend.”).*

Open any gladiator's card, in the camp, the Arena, the Marketplace or the Gladiators list, and press Add friend. My gladiator has a Friends button for your friends and requests. A new friend request shows a short note with the sender's name; press View to answer it.

## Shortened 2.0 copy (replaces the same sections of wiki-2.0-pending.md)

The 2.0 sections below are applied in this shorter form (same facts, fewer words), and the Ashroad Ronin, Threadstep Ninja and Bellgrove Guardian sentence of Skins, banners and pets waits until those skins are built (they are not in the client; the Wiki explains live features only). No 2.0.2 change was dropped or shortened, and no published sentence is deleted.

### Supporter shop and payments [Supporter shop, new topic]

*Follows the Featured page sentence above, which replaces the first sentence.*

The Supporter Banner costs $2.99 USD and the Camp dog $3.99 USD. Add 10 bag slots for $1.99 USD or 300 renown, up to 90 slots. A code can hold any item the shop sells, such as the Winter pass or a skin. Redeem each code once per account.

Choose Continue to PayPal; a card works without a PayPal account. The item arrives after PayPal confirms, with a receipt in Messages. Purchases give no combat bonus. A full refund removes the item. Use Send feedback in Messages for payment help.

### Skins, banners and pets [Supporter shop, new topic]

Set Skin, Banner and Pet in My gladiator › Worn equipment › Looks. Use Normal look or None to remove one. Find the Arena banner in the Armorer's Renown view. Pets follow you in camp.

Skins show in camp, fights, replays and Showoff; Show gear on a card shows the gear underneath.


### Tighter wording of published sentences (same facts)

Each line is a topic, the sentence as published, and its shorter form.

- Your daily schedule | Each slot lasts 80 minutes in real time, so a game day takes four hours. | Each slot lasts 80 minutes, so a game day takes four hours.
- Training and leveling | Training earns attribute points up to your current level’s Training limit. You can complete two Training sessions per game day. A third becomes Rest. | Training earns attribute points up to your level’s Training limit. Two Training sessions count per game day; a third becomes Rest.
- Training and leveling | and a thin XP line shows in the corner chip. A lighter segment shows what your next expedition could add, as an upper estimate (“up to”). If it says the expedition can level you up, finishing it may take you to the next level. The hint uses your scheduled expedition, or the best one available if none is scheduled. | with a thin XP line in the corner chip. A lighter segment shows an upper estimate (“up to”) of what your next expedition could add, and says if it can level you up. The hint uses your scheduled expedition, or the best one available.
- Classes and attributes | My gladiator has Attributes and Stats blocks. Hover, focus, or tap an attribute or stat to read what it means and what changes it. | In My gladiator, hover, focus or tap an attribute or stat to read what it means and what changes it.
- Combat, dodge, and critical hits | Offensive stance deals more damage and takes more damage. Defensive stance deals less and takes less. Balanced has no stance adjustment. | Offensive stance deals and takes more damage, Defensive deals and takes less, and Balanced has no adjustment.
- Gear and builds | Open Inventory and shops and select an item tile to check its details or use Wear. In My gladiator, hover, focus, or tap equipment to check its stats and weight, or use Plan a build to inspect replacement gear. | Select an item tile in Inventory and shops to check its details or use Wear. In My gladiator, hover, focus or tap equipment for its stats and weight, or use Plan a build to inspect replacement gear.
- Results, replays, and messages | Schedule flags planned activities that will become Rest for lack of stamina or the two-Training limit. Camp notices let you open Schedule. Results and Notifications say why you rested. | Schedule flags activities that will become Rest (low stamina, or the two-Training limit); camp notices open Schedule, and Results and Notifications say why you rested.

# Stage (b): apply when the Winter pass is published

Only then does the Wiki describe the Winter pass, its rewards and the Christmas deer. The `season-pass` Future Updates entry stays until this stage.

## Season pass [Season pass, new topic]

*Add as its own topic.*

Open the gift button by Messages and choose Season pass. While a pass runs, press Claim today once per UTC day, separate from Daily reward. Missed days keep your progress. Claimed days count for both tracks. Use Claim reward when a reward unlocks, and equip it in Looks. A pass's sale ends at least 2 days before the pass ends: the Winter pass is sold until 1 January and runs until 31 January. You have seven days after the end to claim.


## Winter pass rewards [Season pass]

The Winter pass's $4.99 USD track gives the Winter Supporter title at 1 claimed day, the Ember banner at 7, the Frostbell Legionary skin at 14, the Ember hound at 21 and the Christmas deer at 25. The free track gives the Oak banner at 7 and the Pine banner at 21. Already bought Frostbell Legionary? Claiming it keeps the one you have. A refunded pass takes back its rewards, never a skin you bought on its own.

## Christmas deer [Season pass]

The Christmas deer follows your gladiator around the camp. Wear it under Looks.

## Featured page and the Shop button again [Supporter shop]

*Replace the Featured sentence from stage (a) with this one.*

Press 🛒 Shop in the menu, or open Inventory and shops › Supporter shop. The shop opens on Featured: the Supporter Banner and, while they last, limited-time offers such as the Season pass, with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code.


## Limited-time offers [Supporter shop]

Limited-time offers, such as the Winter pass, are sold only until their end date, which Featured shows as the days left.

# Stage (c): apply when the Christmas event is published

Only then do the Wiki and Future Updates describe the Christmas skins as for sale.

## Christmas skins [Supporter shop]

In December, the Supporter shop sells three Christmas skins for $2.99 USD each: Saturnalia Reveler, Frostbell Legionary and Yule Night Watch. They come back each December, and a skin you buy stays yours all year. The Reveler's wreath sits over the hair and the Night Watch's hood covers it; both come off while your gladiator sleeps. Skins change looks only.

## Featured page and the Shop button once more [Supporter shop]

*Replace the Featured sentence from stage (b) with this one.*

Press 🛒 Shop in the menu, or open Inventory and shops › Supporter shop. The shop opens on Featured: the Supporter Banner and, while they last, limited-time offers such as the Season pass and the Christmas skins, with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code.


## Limited-time offers again [Supporter shop]

*Replace the Limited-time offers sentence from stage (b) with this one.*

Limited-time offers, such as the Christmas skins and the Winter pass, are sold only until their end date, which Featured shows as the days left. A skin you buy stays yours after the sale ends.

## The Christmas skins mention [Supporter shop]

*Add to Skins, banners and pets.*

The Christmas skins are above.
