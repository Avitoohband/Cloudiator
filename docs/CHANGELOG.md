# Cloudiator changelog

**How to use it:** newest patch first. Everything above the last video's patch is new since that video (see "Videos"
just below). Each bullet is one player-visible feature or fix, in plain words; the released sections are the server's patch
list word for word (`public.patches` and `public.patch_features`, Patch A spec "Patch numbers and the changelog").

Rules for agents: a task that builds a player-visible feature adds its bullet to the in-progress section in the same commit.
The release moves the section to released (its date in the heading, the "Built"/"Planned" sub-headings removed) and
records it on the server. A fix-only release from `release` takes the next third number (1.3.1). After a video is made, add
its row to "Videos". Bullets are plain text, one line each, at most 240 characters, no Markdown inside them: players read
them as they are.
That task also adds its row to [FEATURES.md](FEATURES.md); after a video is made, fill in its "Shown in video" column there.

## Videos

Project folders under `D:\Avi\Projects\Animation\Cloudiator\`.

| Video | Made | Covers |
| --- | --- | --- |
| [patch-2-0-9-follow-ups-and-activities](https://youtu.be/-qOs6LDXRpE) | 2026-12-26 (2:40, cut v1 "You asked"; public 26 Dec 13:33 Israel on Indigo Labs; "Cloudiator — New Patch: 2.0.9 — You Asked: Activities, Stat Help & Market History") | 2.0.9 (0131dff1): all 9 released bullets; 2.0.9 is complete, as its planned part 2 moved to 2.1. Kit `indigo-labs/cloudiator-patch-2-0-9` (6432d1cb). |
| [patch-2-0-8-armor-made-for-her](https://youtu.be/BmlhVSZL4t0) | 2026-12-26 (2:08, cut v2; public 26 Dec 10:08 Israel on Indigo Labs; "Cloudiator — New Patch: 2.0.8 — Armor Made for Her, a Fresh Camp & Menu Sounds") | 2.0.8 (95c02f9b): all 6 released bullets with the FEATURES details, every change side by side (2.0.7 left, 2.0.8 right). Its What's next ending, re-cut after the 2.0.9 release, names Activities, stat help and Marketplace history as out now, one line each; the 2.0.9 film shows all of 2.0.9. Kit `indigo-labs/cloudiator-patch-2-0-8`. |
| [patch-2-0-7-day-with-biscuit](https://youtu.be/2kv4HiyBYso) | 2026-12-24 (public 24 Dec 15:13 Israel on Indigo Labs; "Cloudiator — New Patch: 2.0.7 — Name Your Pet, Two Cats, an Owl & Coats") | 2.0.7 (8706ebc3): all 10 released bullets, with the red tail only as its hint, plus the Wiki's Pets limits. The Camp Life special 111 "Hi, Friend" is a reel, not a patch video. |
| [patch-2-0-6-world-woke-up](https://youtu.be/k1fGsX1-zR0) | 2026-12-23 (4:14; public 23 Dec 14:06 Israel on Indigo Labs) | 2.0.5 (no film of its own: the frozen-day fix, the gift, Known bug and Fixed notices in Admin messages) and 2.0.6 (29306501): its released features, including potion help; the Arena floor lines and the raider count are not shown. Kit `indigo-labs/cloudiator-patch-2-0-6`. |
| [patch-2-0-4-find-your-way](https://youtu.be/EuBryEOF1WQ) | 2026-12-21 (3:37; public 21 Dec about 15:58 Israel on Indigo Labs) | 2.0.4: the 19 December fixes (3343fbc3), part 3 (0dc6465a) and the Meadow camp (b435d7d7); with the 19 Dec film this completes 2.0.4. Season 2 is not in it. Kit `indigo-labs/cloudiator-patch-2-0-4-part-3`. |
| [patch-2-0-4-dressed-for-the-fight](https://youtu.be/kG1AUJHCQrw) | 2026-12-19 (4:19; public 19 Dec about 10:33 Israel on Indigo Labs) | 2.0.4 part 1 (18 Dec) and part 2 (19 Dec): all 12 released bullets. Part 3 (menus, schedule cards) is not in it. Kit `indigo-labs/cloudiator-patch-2-0-4`. |
| [patch-2-0-3-fairer-arena](https://youtu.be/zR4lgdCEI54) | 2026-12-16 (434.0 s; public 17 Dec 10:00 Israel on Indigo Labs) | 2.0.3: all 17 released bullets, plus the 2.0.2 lines dated 6–8 December the 2.0.2 film left out (potions in one slot, the schedule switch, sell or salvage several, the Showoff fix). Chapters: The gate, The Arena, The market, Your potions, Your looks, Your plans, A first look, What's next. "A first look" shows gear looks levels 10–30 (labelled Coming, no patch number), weapon skins, dyes and pet coats (Coming). Kit `indigo-labs/cloudiator-patch-2-0-3`. |
| [cloudiator-patch-2-0-2-christmas](https://youtu.be/ZLdAbj7AOB8) | 2026-12-06 (published on Indigo Labs) | 2.0.1 (the QEL title) and 2.0.2 (its first 15 bullets); chapters Morning, Midday, Afternoon, Evening, Night, What's next. Kit `indigo-labs/cloudiator-patch-2-0-2-christmas`. Not shown: the four 2.0.2 lines dated 6 and 7 December (potions in one slot, the schedule switch, sell or salvage several, the Showoff fix), for the next film. |
| [cloudiator-supporter-shop](https://youtu.be/JjI0Atk_ETs) | 2026-12-04 (published on Indigo Labs) | The 2.0 Supporter shop: the Supporter Banner, the Camp dog, +10 bag slots and three original skins. Kit `indigo-labs/cloudiator-supporter-shop`. |
| [cloudiator-patch-2-0-payments-and-balance](https://youtu.be/55qch2muVBE) | 2026-12-02 (521.8 s; public about 20:00 Israel) | 2.0: all released bullets, plus 1.9.1–1.9.4 ("Since 1.9"); ends with coming-next plans, including prize draws. Says the Supporter shop opens for payments soon, Season pass and Lantern Vigil later. |
| [cloudiator-patch-1-9-game-info](https://youtu.be/TUc5PSPIr98) | 2026-11-15 (272.7 s; public 15 Nov, 10:00 Israel) | 1.9: Game Info and the Wiki, the pixel-art inventory, practice fights. Cut before 1.9 shipped; two scenes were stand-ins (away summary mockup, watch). |
| [cloudiator-patch-1-8-party-dungeons](https://youtu.be/XsSvz7SrhbA) | 2026-11-08 (49 s trailer; published that day) | 1.8 trailer: party dungeons and Ludus Nimbus (Wolf Den, Raider Stronghold, Troll Hall). |
| [cloudiator-patch-1-7-titles](https://youtu.be/rzyGTxaGbrI) | 2026-11-06 (published about 21:50 Israel) | 1.7: wearable titles, Founder and your history (the seven released bullets). |
| [patch-1-6-economy](https://youtu.be/WrzLvSFmEpQ) | 2026-11-05 (82.4 s; published about 16:35 Israel) | 1.6: all ten released bullets ("A new economy: slower levels and prizes by league"). |
| [patch-1-5-1-update-and-roadmap](https://youtu.be/vjJBTTAEjww) | 2026-11-02 (133 s; scheduled 3 Nov, 10:00 Israel) | 1.3.1, 1.4, 1.5 and original 1.5.1: 30 released feature bullets. Brief 1.6–1.8 preview is explicitly planned. |
| `messages-look-and-beds-update` | 2026-10-29 (rendered 09:41 UTC) | 1.3. It was rendered before 1.3.1 shipped. |
| `camp-life-too-tiny` | 2026-10-29 | No patch: a comedy episode. It shows 1.3's bigger beds. |
| `appearance-and-ui-update` | 2026-10-28 | 1.1 and 1.2. It showed 1.3's free look change as "coming soon". It did not show 1.2.1. |
| `concept-video` | 2026-10-23 | Before 1.0: the concept trailer. |

**Last video's patch: 2.0.9.** The 26 Dec film (https://youtu.be/-qOs6LDXRpE) covers all of 2.0.9, after the 2.0.8 film the same morning. Everything above 2.0.9 is new since.

## 2.0.9 — Follow-ups, stat help, market history and Activities (2026-12-26)

- Not solved? Press Escalate on an answered report in Messages › My feedback and write back, up to 3 times. Follow-ups don't use your 5 feedback a day, and the team can answer each one.
- Friend, spar, party and raid invites now count once, in Messages, not on Notifications too. Notifications still lists them under Social. The Player messages filter is gone.
- Hover, focus or tap an attribute or stat to see what it does and how its number adds up: in My gladiator, on profile cards, in Plan a build and on item cards. Plan a build also shows what one more point changes.
- The Marketplace has a History tab: your listings of the last 90 days, what sold, for how much and what you got after the fee, and what was cancelled or expired. Buyers are not shown.
- Plain weapons you can see: the plain sword, axe, spear and bow are drawn bigger, so your gladiator clearly holds them.
- A new Activities menu shows every place your gladiator can go, with its level, who goes, when it runs and its stamina. Go opens your schedule with it chosen, or the Tournaments menu. Nothing changes until you save or join.
- A pet set to Stays in camp no longer vanishes at the gate: it walks back to the campfire on its own, and walks to you when you come back.
- In the Supporter shop, every look you buy once, such as pets, coats and weapon skins, says one time after its price. Dyes can be bought again, so they don't show it beside their price.
- Your pet is drawn bigger on the Showoff card.

## 2.0.8 — Armor made for her (2026-12-25)

- A female gladiator now wears her own cut of every armor: an open face, her hair out behind a half helmet or hood, a waist, a skirt and slimmer boots. It is the same item, with the same stats and price.
- Her armor shows wherever your gladiator appears: camp, Arena, trips, replays, portraits, cards and previews. Dyes work on it, and weapons, shields and bows fit her.
- The camp's well, benches, log seats, table, campfire, torches, weight rack, weapon rack and barrels are redrawn in the Meadow style.
- Menus now have sounds for buttons, tabs, choices, switches, opening and closing, confirm, cancel and the plus and minus buttons. They follow your Sound effects setting.
- Fix: after a dungeon win the live view no longer says Preparing the dungeon again, The Deep shows no empty Result card, Back in camp stays on one line, and a late trip stage no longer flickers.
- Fix: a pet walks beside its owner to the gate, and pressing Wear or Try it on among your pets keeps the menu still.

## 2.0.7 — Your pets, and something with a red tail (2026-12-24)

- Name your pet and write up to three lines it says, in My gladiator › Cosmetics › Pets. Renaming is free, and each pet keeps its own name, lines and coat.
- Every animal in camp now belongs to a player: the camp's own cats, dogs, rabbits and birds have left. Hover a pet, or tap it on a phone, to see its name, whose it is and one of its lines. Press Pet to make it react.
- When you leave camp, your pet comes along or stays in camp: choose on the Pets page. A pet that stays wanders by the campfire and the tents, where others can still read and pet it.
- A pet that comes along walks beside you on expeditions, in The Deep and in dungeons, live and in replays. In a fight it waits at the side and hops when you win. In a party, each member's pet that comes along joins.
- A trip keeps the pet and coat it started with: a change counts from your next trip. Raids show no pets yet.
- New in the Supporter shop: the winged cat, the tabby cat and the owl, $3.99 each and yours to keep. The owl flies where the others walk and lands when you stop.
- Coats: five colors for each of the six pets, $1.99 each and yours to keep. A coat needs its pet. Try any pet or coat on the Pets page before you buy. Looks only, like every paid item.
- Report, on another player's pet, sends its name and lines to the crew. Words that don't fit the camp are removed, and the owner can write new ones.
- Something with a red tail hides near the camp.
- Fix: The Deep's live view no longer says 'Travelling the The Deep'.

## 2.0.6 — A livelier camp, new maps and clearer party plans (2026-12-23)

- A new camp bar at the bottom of the screen says what your gladiator is doing and what comes next. Find shows it with a gold ring and the word You, which also appear for a moment when the game opens.
- Party invites show in a bar on your screen, with Open invite and Later. The same bar tells you when a friend joins or leaves your party, or when the leader cancels it.
- A booked afternoon looks booked: its card is locked and shows the trip, the time and your party, with your usual afternoon in gray under it. This covers dungeon parties, raids and The Deep, in Regular, Rotation and Day plans.
- Leaving or cancelling a booked trip asks Are you sure? first and says what happens to your party. Keep my booking is always there.
- Watch your gladiator in a raid: the real party walks from room to room and fights every guard and the boss, live and in replays, at The Cinder Aerie and Ironwake Redoubt.
- New maps for every trip outside the camp: all expeditions, all dungeons, The Deep and both raids, each with a dark backdrop of its own.
- The sea around the camp moves: waves, foam at the shore, a sailboat, two rowing boats and jumping fish. The gate bridge now ends in a timber dock, and the fountain runs.
- A livelier camp: gladiators with nothing to do sit by the campfire, practice at the dummies, visit the stalls or stroll around instead of crowding the market.
- Item cards put the buttons next to the item: Wear, then Sell, Salvage and Discard with what each one gives, and the numbers below. On a phone the card opens with the buttons in view.
- Wearing, taking off, selling, salvaging and discarding gear each have a sound.
- Upgraded gear shows its +1, +2 or +3 on the tiles in My gladiator and on the Marketplace Sell page.
- Phone menus open at half or full screen, your choice in Settings, and the game remembers it.
- Messages and Game Info follow the text size you pick in Settings.
- Claim a gift in the minute a new slot starts and it waits a moment, then adds itself, instead of saying it could not be claimed.
- Practice fight replays show your weapon skin and dye.
- Fix: thin lines on the Arena floor, and trees and fences that looked cut off on the maps, are gone.
- Fix: the Gladiators list counts raiders as on a raid, and potion help points to Plan a build.

## 2.0.5 — A gift after the frozen day (2026-12-21)

- Fix: on 20 December the world stopped for a day when Season 1 could not close. It is moving again: Season 1 closed, Season 2 began and every missed hour was played.
- A gift for everyone who played through the frozen day: 200 gold, 3 health potions, 3 stamina potions and full stamina. Claim it from its card in the camp by 4 January.
- Known bug and Fixed notices also go to Messages › Admin messages, so you can read one again after closing it.

## 2.0.4 — Gear looks, weapon skins and dyes (2026-12-18)

Part 1 of 2.0.4 went live on 18 December (release f109539d, database updates M60 and M61). Part 2, the items under Built in part 2, went live on 19 December (release 3bd71b23, no database update), and the items under Built in the 19 December fixes went live the same afternoon (release 3343fbc3, no database update). Part 3, the items under Built in part 3, went live on 21 December (release 0dc6465a, no database update), and the Meadow camp, the items under Built in the Meadow camp release, went live the same afternoon (release b435d7d7, no database update).

### Built in part 1

- Level 15 to 30 gear shows on your gladiator, each piece with its own look: in the camp, on trips and in dungeons, in replays, on profile and Showoff cards and asleep at home.
- Level 17 heavy armor stronger than level 10's: Sluiceplate 12.5 and Mooring Boots 4.25 Armor (Common), for pieces you already own too.
- Weapon skins: 12 looks for the sword, axe, spear and bow in three sets, Firebird, Frostglass and Wildthorn, at $2.49 each in the Supporter shop. A skin shows while you hold its kind of weapon. Yours to keep.
- Dyes: 11 colors at $0.99 or 200 renown each, or a pack of three for $1.99 (Metals, Royal, Nature, Night and day). Dyes wait in your dye stock until you press Use in My gladiator › Cosmetics.
- A used dye colors your armor, your weapon or both for 30 days. Using a color that is still running adds 30 days. Everyone sees your colors in the camp, on trips, in dungeons, in replays and on your cards.
- Two eyes in Cosmetics show your weapon and your shield over a full-body skin, with their skins and colors. A two-handed weapon still hides the shield.
- Try this look: see a weapon skin or a dye on your own gladiator in the hall, the camp or on an expedition before you buy. Nothing is worn or bought.

### Built in part 2

- Filters for Messages and Notifications show one kind at a time, such as Admin messages or Arena results. Invitations lists friend, spar, party and raid invites: Accept or Decline friend and spar ones; party and raid ones open a card.
- The potions shop keeper can be tapped on phones again: a tap near her counts, and she waits while her Shop button is open.
- Placing attribute points after a level up or with the free reset shows your stats Before and After in the same window, changing with each point. On phones, pick one attribute at a time.
- Click a trophy in your house, or View in the trophy list, to see it in a big window with what it was won for. Visitors can look too.
- The practice dummy can wear level 15 to 30 gear. Choose Adventure rules to test it as it fights on expeditions and in dungeons.

### Built in the 19 December fixes

- The potion switches in My gladiator › Potions move as soon as you tap them, and the health potion has its own switch with the health level to drink it at beside it.
- Watch live on a raid shows your gladiator first, marked You: its hits, potions and falls, the foe it is fighting and Moving to between fights. On the map a dot marks each fighter, and yours is ringed.
- Fixes: dyes count their 30 days by the game's clock. Show original in Try this look shows your worn look. A practice result names its rules, and the practice dummy's points go up or down five at a time, as well as one.

### Built in part 3

- Camp menus: a framed window, a rail of pixel icons and labels, Lists and Size in the footer, a Menu chooser on phones, section tabs, More and Details. My gladiator has eight sections; Find my gladiator shows you in camp.
- Schedule picture cards: tiles or big cards with foes, boss, rewards and level, used in the Regular schedule, Day plans and the Rotation, and to book the Deep and raids.
- Tick several items in Inventory and sell or salvage them with one confirm. An item card's More holds the resale value, Salvage and Discard. Fix: gladiators on a raid show as away (On a raid), not standing at the market.
- Plan a build says when every point is placed, and when your free reset can still move them. Try other points shows your stats with other points and lets you fight the practice dummy with them. Nothing is saved.

### Built in the Meadow camp release

- Meadow camp: a timber fence, grass and dirt paths, new Arena stands and halls, and beds with woven blankets. Every spot, shop and control works as before.

## 2.0.3 — A fairer Arena, a Potions place and a welcome gift (2026-12-16)

- A welcome gift: every gladiator made from 9 December gets 3 Health potions, 3 Stamina potions and 100 gold once. Press Claim gift on the Welcome gift card in the camp. Bag full? Make room and claim again.
- Fixed: a mouse wheel or a swipe over the item grid in Inventory and the Shops scrolls the menu again.
- Fixed: a raid party (The Cinder Aerie, Ironwake) is booked only when you Add friends and press Confirm trip. The party window, the raid page and Schedule's afternoon card then say Booked, and warn that you rest if no friend accepts.
- Sort up or down: an arrow beside Sort in Inventory, the Shops, Buy back and the Marketplace turns the list around. Each sort starts in its usual order. The Marketplace now has one Price sort.
- Wear your looks: claimed banners, pets and skins get Wear and Take off in the gift menu. My gladiator › Worn equipment has a Cosmetics tab, and Inventory a Cosmetics chip with your looks. New marks show fresh ones.
- Marketplace › Sell shows your account-bound gear too, greyed with a lock, after the gear you can list. Hover a piece to see why, or choose it for its stats and why it can't be listed.
- Fixed: a party for The Cinder Aerie starts on Party challenge. Choose Standard before you book if you want the easier run.
- A claimed title in the Season pass, such as Winter Supporter, has a Wear title button that opens the title picker in My gladiator.
- Level 30 armor is stronger than level 27's: Summit Shield 9.5, Summit Plate 15 and Crest Boots 5.5 Armor (Common). Pieces you already own get the new numbers too.
- Bug and fix notices: a line at the top of the camp tells you about a bug we know of or one we just fixed. Close it with ×.
- Fairer Arena fights: in the Arena and tournaments armor counts half, health is 175 + 5.25 per Vitality, and Duelists deal 40% more damage. A Guardian no longer wins almost every fight.
- Fairer Arena pairing: your combat strength now also counts armor, stance and dodging, so a well-armored gladiator meets truly equal opponents.
- Fixed: a crowd in the camp stands on open ground. At the market nobody stands behind a stall roof, and on a busy Arena evening gladiators spread out, never on top of each other or on the wall; the extra ones wait around it.
- Arena weapons: Strength now gives the same damage per second with any weapon, so axes and spears hit harder per swing. The Arena axe is 19 damage with 7.5 Guard, the spear 21 damage with 10 Guard.
- A Potions place: My gladiator › Potions shows your stamina and health potions. Switch on Drink one by itself, and a tired gladiator drinks a stamina potion before an activity instead of resting. The health potion setting is there too.
- Quicker buttons: the stamina notice has Drink a stamina potion, Attributes and stats always has Plan a build, and Save Prince Tavin has Read the story again.
- Sort by Level puts the rarest first within each level: level 30 Rare, Uncommon and Common, then level 27, and so on, in Inventory, the Shops, Buy back and the Marketplace.

## 2.0.2 — Christmas skins, a Featured shop and bigger daily rewards (2026-12-05)

- Day plans: the next afternoon's card offers The Deep (level 15), Raids (level 27) and The Cinder Aerie (level 30). A locked one shows the level you need.
- Sister Iona, Brutus and Livia talk first now. Press Shop in their speech bubble to open Potions, Weapons or Armor.
- The Winter Season pass has a new final reward on its $4.99 track: a Christmas deer that follows your gladiator around the camp, at 25 claimed days. Wear it under Looks.
- Three Christmas skins, Saturnalia Reveler, Frostbell Legionary and Yule Night Watch, are $2.99 each in December only. They come back next December, and you keep the ones you buy.
- The Saturnalia Reveler wears a laurel wreath over the hair and the Yule Night Watch a snowy hood. Both come off while your gladiator sleeps. Skins change looks only.
- The Supporter shop opens on a Featured page: the Supporter Banner and the limited-time offers with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code.
- A Shop button in the main menu, next to Inventory and shops, opens the Supporter shop.
- The Winter pass's $4.99 track also gives the Winter Supporter title at 1 claimed day and the Frostbell Legionary skin at 14. Already bought the skin? You keep it; nothing is doubled.
- Daily reward grows with your level: Days 1 to 6 give 10 to 20 gold plus 10% a level (40 to 80 gold at level 30). Day 7 is a supply chest: 2 stamina potions, 1 health potion, 3 salvage and 10 renown.
- If your bag is full, the Day 7 supplies that do not fit are sold for their selling price.
- Add friend is on every gladiator's card now, wherever you open it: in the camp, the Arena or the Marketplace.
- A new friend request shows a short note with the sender's name.
- My gladiator has a Friends button for your friends and requests.
- Fixed (4 December): one Deep reward could hold the whole world, so changes and claims were refused for hours. The world settles it now, and the missed hours were paid out.
- Added (6 December): potions of a kind share one bag slot, up to 999, like salvage. The potions you already had joined into one slot per kind.
- Added (6 December): Schedule marks the plan your gladiator follows, Regular schedule or Rotation, as In use. Press Use rotation or Use Regular schedule to switch.
- Added (7 December): sell or salvage several pieces of a stack at once. One Quantity and Max serve both, and you confirm once.
- Fixed (7 December): a level-30 gladiator's Showoff card showed no worn gear. It shows the whole build again.
- Changed (8 December): the Winter Season pass is sold until 1 January and runs until 31 January, with claims until 7 February, so late buyers can still reach the deer.
- Added (8 December): a redeem code can hold any Supporter shop item now, such as the Winter pass or a skin. Redeem it in Supporter shop › Redeem a code.

## 2.0.1 — The QEL title (2026-12-02)

Released 2026-12-02: M46, M47 (the level-30 switch fix), game-command and the client; the Game Master gave QEL to one player. No patch note.

- A new special title, QEL (Quality Evaluation Lead), honors a player who helps find bugs. It arrives in Notifications with Wear.

## 2.0 — Level 30, raids, Friends and a new balance (2026-12-02)

- New gladiators get 100 gold and can shop, list and sell. Marketplace buying opens at level 3. Per game day, change looks, worn titles and tournament entries up to 200 times and save up to 1,000 actions. Unchanged choices don’t count.
- Tournaments: dates under the leagues (Latest and Earlier) open each league's past seven days: brackets, placements and bout replays. Finished tournaments say when replays expire and which round you were eliminated in.
- Daily reward: the gift button by Messages has a gold dot when ready. Claim once a day from 00:00 UTC: Days 1 to 6 give 10 to 20 gold; Day 7 gives 1 salvage and 2 renown (full bag: 4 gold for the salvage). Miss a day: back to Day 1.
- The Healer sells stamina potions for 20 gold (+30 stamina, max 2 a game day) and health potions for 15. Stacks hold up to 10. Below the Stance threshold (40% default), a health potion heals 40% automatically once per fight. Replays show it.
- Salvage unused gear from its card, even if bound. Get 1–3 by level, +1 uncommon or +2 rare. It's final. The Forge in Inventory and shops uses 2/4/6 salvage for +1/+2/+3 weapon upgrades. They add damage, stay on weapons and show on cards.
- Supporter shop, a new section of Inventory and shops, opens for payments soon: the Supporter Banner ($2.99), a camp dog ($3.99) and +10 bag slots ($1.99, or 300 renown now, up to 90). Pay on PayPal's page; a card works without an account.
- Choose your banner and pet under Looks in My gladiator › Worn equipment. Redeem each giveaway code once per account in the Supporter shop. Nothing paid gives a combat bonus, and a fully refunded item is taken back.
- ✦ Showoff card on every gladiator's card opens a big card with the gladiator's portrait, worn gear, titles and four achievements. It shows nothing private.
- Menus are smaller and scroll by default. Switch between one scrolling list and pages, and between Small, Medium and Large menus, from the two buttons at the top of any menu or in Settings.
- Combat: critical hits are rarer but stronger, and Precision raises their damage (up to double). In the Arena, health is 123 + 3.25 per Vitality, each weapon plays its own way, Spear and Bow beat sword and shield, renown weapons aim better.
- Face 3 different Arena foes nightly. Player wins earn 5 renown, losses 1. Rating changes halve. Platinum and Diamond sit between Gold and Champion. Low win rates risk demotion at season end. Promotion protects you through the next season.
- Dungeon bosses fight harder and longer, grow with party armor and pay more. Hired helpers are stronger. Wear medium or heavy armor for Troll Hall. In Plan a build, Use free reset lets you place your points again once and keep your class.
- Choose Wide in Settings for more room on large screens in Inventory and shops, My gladiator and Marketplace. Sound starts off. Use the speaker or control music (30%) and effects (60%) separately in Settings.
- Open Friends from Gladiators. Free spars use builds at acceptance. Replays last seven days. Spars give no rewards or rating changes. Invite friends to an afternoon dungeon. A hired fighter fills a duo's third seat. Auto grouping stays.
- Pet cats, dogs, rabbits and birds. Townsfolk gather behind Arena spectators nightly. Hide Dec 1–31 UTC Christmas snow, lights, tree and wreaths in Settings. Build a home, show off trophies and invite friends over.
- Coming soon: a 28-day Season pass with free and $4.99 cosmetic tracks (rewards at 7 and 21 claimed days; Daily reward stays separate) and $2.99 skins to equip under Looks. Use Show gear on the gladiator card.
- Reach level 30 and earn up to 140 base attribute points. Explore new maps: expeditions at 15, 20, 25 and 30 and dungeons at 17, 22 and 27. Find drop-only weapons and armor for levels 15–30. See each expedition's XP.
- Set a battle plan: stance, potion timing and targets. Level PvE roles (Tank, Summoner, Buffer, Ranger) with abilities and elements. Build tips sit by the points. Win on Normal to unlock Hard in The Deep and dungeons.
- Enter The Deep, a weekly solo delve from level 15. Raid Ironwake Redoubt solo or in a party. Rescue Prince Tavin from the dragon Veyr. Guild raids follow guilds. Plan 3-day rotations for Training, fights, trips and Rest.
- Timed events with skins to buy and titles to earn start soon with Lantern Vigil. Bought skins stay yours. Clear The Deep at depth 30 for the Maximus title. Gladiators made before 2.0 get the Pioneer title.

## 1.9.4 — A welcome for new visitors (2026-11-26)

- Campaign links open the camp with a welcome designed for phones. Choose Play free in your browser to sign in with Google, or Explore the camp to keep watching. Already signed in? Go straight to camp.

## 1.9.3 — Camp Life on YouTube (2026-11-26)

- Game Info links to the Camp Life series on YouTube.

## 1.9.2 — Spending attribute points (2026-11-20)

- On a computer, the build planner works again while a Worn equipment slot’s list is open: +1, +5 and Queue build respond, and a click or Tab outside the list closes it.
- My gladiator’s Attributes and stats says how many points you have to spend, and Spend points takes you straight to Plan a build. While you were away opens there too when Training left points to spend.

## 1.9.1 — Section names on phones (2026-11-15)

- The section name that shows when you touch a circle in My gladiator or Inventory and shops is no longer cut off by the top of the menu.

## 1.9 — Game Info, a pixel-art inventory and paged menus (2026-11-15)

- Open Game Info from camp to read the Wiki and the Future Updates plans. Wiki topics cover combat, attributes, stamina, Training, the Arena, dungeons and more, with their own YouTube video guide, and more guides on the way.
- Open Inventory and shops to browse your inventory in a square grid of pixel-art items. Select a tile to check its details, wear it, or manage it.
- In My gladiator, hover, focus or tap worn gear and replacements to see stats, attribute bonuses and weight, and any attribute or stat to see what it does. Wear or replace gear straight from the Worn equipment slots in My gladiator.
- Shops are an icon grid with the same detail card as your inventory. Search and sort both. The Marketplace is a list with big item icons, every detail on the row and the seller in front.
- A new Settings menu (⚙) pins the menu to the left, bottom or right on desktop, and sets when names and titles show over the camp: Off, When zoomed in, or Always. It is remembered in this browser.
- A gold laurel marks renown, including in the corner chip, and an XP bar shows your progress and whether your next expedition can level you up.
- Identical items stack with a count and Sell lets you choose how many. Buy back any of the last 10 pieces of gear you sold to a merchant, until the next game day, for the gold you got.
- Mark messages as read one by one or all at once, and notifications all at once.
- Click or tap a camp NPC to hear a line from them, and again for the next. The Weaponsmith's and Armorer's stalls open the shops.
- Resting gladiators lie straight on their beds, with an eye cover and a floating ZzZ, and take off their armor while they sleep. Camp patrols walk around the sleeping area.
- My gladiator and gladiator cards show the extra damage of a critical hit, and how much renown armor and weapons add in the Arena.
- Compare your gladiator's stats with any other gladiator's from their card. Practice fights: test your build against a dummy with stats you choose, or spar a copy of any gladiator. No stamina, no slot, no rating, nothing saved.
- See any gladiator's Arena, tournament and expedition history from their card and watch kept replays. Tournament fights look different: gold rows, a gold header and their own arena.
- Phones open a tapped item's card over the grid, plus small fixes to the inventory, shops, messages, Settings and the Wiki list.
- A Feedback button: send a bug report or an idea from the game, and read the team's answer.
- The schedule warns when your gladiator will not have the stamina for a planned activity, and says when he rested instead.
- Long menus turn into pages with Back and Next. Jump with the circles, and choose how many rows a page shows with Show. My gladiator opens as five named sections; Inventory and shops as two.
- When you come back, a pop-up sums up what your gladiators gained since your last visit: XP and levels, gold and renown, items, and fight, tournament and expedition results.
- Newly earned titles carry a small New mark in the titles menu until you have seen them.
- Watch any league's tournament and its bout replays, even when your gladiator is not in it. It opens on your own league, marked (yours).

## 1.8.1 — Clearer gladiator stats (2026-11-11)

- The profile calls attack speed by name. Hover, focus, or tap a stat or attribute to see what it means and what changes it.

## 1.8 — Party dungeons and Ludus Nimbus (2026-11-08)

- Choose a dungeon for the afternoon: Wolf Den at level 3, Raider Stronghold at level 7, or Troll Hall at level 12.
- Players group into parties of up to three. Eligible bots take open seats after players, and hired fighters fill the rest.
- Fight three rooms and a boss in one afternoon. Health carries through the run, and a dungeon costs 40 base stamina.
- Earn personal rewards for the fights you enter and your party wins. A boss win opens a chest, and a boss loss still pays for cleared rooms.
- Watch your party leave camp and explore live, replay the full run, or watch a room or boss fight up close.
- Dungeon Results and Notifications show the outcome and your rewards. Earn Den Breaker, Warlord’s End, Kingslayer, and Dungeoneer through dungeon clears.
- Meet Ludus Nimbus, five gladiators marked BOT. Eligible bots can fill dungeon seats or replace an Arena NPC in an unranked bout.

## 1.7.1 — Hand-given titles (2026-11-06)

Released 2026-11-06: M29 and the client; the Game Master gave Game Master to Indigo and High Ground to Tommy. No patch note.

- The Game Master can now give special titles; a given title arrives in Notifications with Wear.

## 1.7 — Wearable titles: show what your gladiator has done (2026-11-06)

Released 2026-11-06: M28 with the one-time history back-fill (every gladiator got the titles its history earned, and Founder), the game-command function and the client.

- Titles: your gladiator earns titles for expeditions, Training, the Arena, tournaments, seasons, gear owned and gold earned, and wears one beside its name.
- Everything you did before 1.7 counts: a notice in Notifications lists the titles your history earned.
- Founder: every gladiator made in Season 1 has it, and it is never given again.
- Choose your title, or none, on My gladiator: free, any time. Locked titles show how close you are.
- Your title shows with your name in the camp, the Gladiators list, the profile card, Arena bouts, replays and tournament brackets.
- New titles arrive in Notifications; one earned by a result shows in that result, with Wear.
- The profile card counts the titles a gladiator has earned.

## 1.6 — A new economy: slower levels and prizes by league (2026-11-05)

Released 2026-11-05: the economy patch. The database, the server code and the client went live first, on the old economy; the gold cut and the new economy followed at the announced time, after a warning a day ahead.

- Expeditions give less XP and gold: 30 XP and 4 gold on the Woodland Path, 75 and 10 on the Ruined Outpost, 150 and 18 on the Mountain Pass. Level 10 takes about three weeks.
- Gear is found half as often on expeditions, and salvage sells to merchants for 4 gold.
- Tournament gold depends on the league: a win pays 40 in Bronze, 60 in Silver, 80 in Gold and 100 in Champion, the other places scaled the same way. The Tournaments rules list them.
- Season gold prizes depend on the league from the next season, up to today's: 200, 300, 400 or 500 gold for first place. The season card shows every league's prizes. Season 1 pays what it promised.
- Training gives a point below 10 + 4 × its level in points, and at most two Training activities run per game day. Another request becomes ordinary Rest at no Training cost; the Schedule warns before saving. Points you have stay.
- A Training that gave no point says so in Notifications.
- Everyone's gold was cut to a quarter when 1.6 went live. Levels, items, points and renown stayed, and shop prices did not change.
- The Arena banner shows on your profile card.
- Tournament entry costs no stamina. Regular Arena still costs its normal stamina when no bracket forms.
- The profile card's Damage row shows just the number, as Health does.

## 1.5.1 — More guards and new faces in the camp (2026-11-01)

Released 2026-11-01: a small app-only patch after 1.5, with the three features below recorded on the server. The verified client follow-up shipped 2026-11-02 without reposting its note or record. The bigger camp and its plots remain a later patch after 1.8.

- More guards watch the camp: a second guard at the gate, a lookout at the watchtower and two patrols that walk along the walls.
- In the evening the two wall patrols are the night watch: they carry torches, and the light goes with them.
- New faces in the camp: Petra carries water from the well, Felix the herald walks between the Arena gate and the camp gate, Quintus carries crates to the stalls and the kitchen, and Silva the forester tends the woods.

## 1.5 — Watch your Arena bouts more easily (2026-11-01)

Released 2026-11-01: Arena replays are live. The exact ten features below are recorded on the server with the patch note.

- Results opens on My bouts: your Arena and tournament bouts by day, with All, Won and Lost filters, rating changes and a dot until watched on this device.
- The replay bar has play and pause, a track, the time, a remembered speed of 1×, 2× or 4×, and ⚑ Result.
- A bout's result appears on the arena after the victory poses, with Watch again and Next bout, or a button back at the end of your list.
- The replay header keeps the result hidden while the fight plays. On a phone, who won stays in view and Fighters and Combat log fold away.
- Back names where you opened the replay and returns there in one step.
- Next bout follows your list, with a counter and Up next.
- Notifications open your kept Arena and tournament replays with Watch, and expeditions with Watch the trip; Back returns to Notifications.
- The Arena menu shows your three latest bouts with Watch and a link to all your bouts in Results.
- After your Arena bout ends, a camp button names who won, shows rewards once credited and opens the replay; dismiss it for that bout on this device.
- Tournament brackets open the full-screen viewer, with each decided bout as a chapter.

## 1.4 — Watch your expedition, gladiator cards and a clock (2026-10-31)

Released 2026-10-31: M26, client `26dd0d7`, note 5 and the linked 14-feature record are live.
Patch A (branch `claude/task-24`). Avi approved the exact note and patch-history wording. After 1.4:
1.5 Arena replays, 1.6 the economy rebalance, 1.7 wearable titles, then 1.8 party dungeons and the bot team (all planned,
not built); new gear comes in a later patch.

- New arrivals: everyone in the camp sees a banner when a gladiator arrives. Find takes you to the gate, and the Gladiators list shows newcomers first with a NEW tag.
- My gladiator shows your class's bonuses and its suggested split of points. When you plan a build, Suggested spends the points left your class's way.
- A Rest says how much stamina it will give back, in the Schedule and on My gladiator.
- Clock: choose a 12-hour or 24-hour clock in the menu under your name. Every time in the game follows it on this device.
- On a phone, tap your name to see your stamina, gold, renown and the time to the next slot.
- The Gladiators list shows how many players there are and where they are now.
- On an expedition, a gladiator searches slowly around each spot instead of squatting.
- The live view of an expedition shows LIVE with the minute and names each mark on its timeline: leaving camp, each fight and the way back. Watch from the start replays what you missed, never past now.
- Replay a whole trip in about a minute and a quarter: out through the camp's gate, the trail, the fights at their real speed, home through the gate, and to bed in camp when a Rest follows.
- A replay names and draws your gladiator from its first moment, not only from its first fight.
- While your gladiator is away, a button on the camp shows where it is and opens the live view. Once it is back, the same button offers the whole trip with your own result.
- Patch numbers: the menu under your name shows the patch you are playing, each patch note shows its number, and Patch history lists what every patch added.
- When a new patch is out, an open game says so, and Reload brings it in.
- Click a gladiator's name to open a bigger card: their look, class bonuses, attributes, stats, gear with level and rarity, Arena record and days in camp.

## 1.3.1 — Phone attribute points (2026-10-29)

- Each attribute has +1 and +5 buttons when you create a gladiator or plan a build, on their own line on a phone.
- Tap a points number and type: what you type replaces it. A number above what you have left is corrected when you leave the box, and the game says why.
- The build step has no minus: points in a build that has taken effect are permanent. A gray Respec button says it is coming later as a paid option.

## 1.3 — Messages, gold, fixed builds and bigger beds (2026-10-29)

- Messages: a button beside your name, with a count, where patch notes and news from the game arrive.
- Notifications: what your training, expeditions, Arena fights and tournaments earned, with XP, level-ups, gear and gold.
- Change your gladiator's look from the look patch note, free and as often as you like for now.
- Money is now called gold everywhere. Your amount is unchanged.
- When you level up, the build shows how many points are left. Saved points and your class are fixed; your stance can still change.
- The beds in the camp are bigger, so a gladiator fits on one. Punchy asked for it.

## 1.2.1 — Clearer busy buttons (2026-10-27)

- While a build, market, inventory or shop button sends its command, it dims and keeps the keyboard focus, and pressing it again does nothing.

## 1.2 — Choose your gladiator's look (2026-10-27)

- Choose a look when you create a gladiator: a male or female body; short, long, ponytail or bald hair; skin, hair and clothes colours; a Random look and a live preview.
- Every gladiator is drawn in its own look in the camp, on expeditions and in replays. Gladiators made before keep the original look.
- A build the server refuses says why and reloads your gear, and the schedule drops an old saved note when the day changes in the background.

## 1.1 — Evening Arena, waiting monsters, clearer menus (2026-10-26)

- Arena runs in the evening part of the day only. Wednesday and Saturday tournaments start in the evening too, at 18:40 UTC.
- Plan the whole day and save it once. The schedule says which part is running now.
- Market sales pay a fee of at least 1 gold, and the lowest price is 2 gold.
- Character creation says how many points are left and each attribute's cap.
- My gladiator shows the gear you wear, and the inventory swaps it with Wear. A shield comes back when a one-handed weapon replaces a two-handed one.
- On an expedition, each monster waits at its spot, named over its head, until its fight.

## 1.0 — Public launch (2026-10-25)

- Sign in with Google and create one gladiator: a name, a class (Berserker, Guardian or Duelist) and starting attribute points.
- A shared camp where every gladiator lives out its day, with a camera you can move, on a desktop or a phone. Visitors can watch without signing in.
- A day of three 80-minute parts (morning, afternoon and evening) that repeats until you change it: Training, Expedition, Arena or Rest.
- Stamina: each activity spends it, a Rest refills it, and a part you cannot afford becomes a Rest.
- Training earns attribute points for your build: five attributes, a fighting stance and gear in five slots.
- Expeditions to the Woodland Path, the Ruined Outpost and the Mountain Pass earn XP, levels, gold and gear. Watch a trip live and replay its fights.
- Automatic Arena fights in strength leagues, with a rating, renown and a replay of every bout.
- Tournaments on Wednesdays and Saturdays, and four-week seasons with prestige awards.
- Shops, a player market at fixed prices, and an inventory.
- Results, the Gladiators list and every gladiator's profile.
