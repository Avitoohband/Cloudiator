# Cloudiator features: what to film

Every player-visible feature, from the launch (1.0) to the planned 1.8, for whoever makes a reel or a video. The exact
words players see are in [CHANGELOG.md](CHANGELOG.md). This file says what each feature gives a player, where to find it on
screen, and which video already showed it. Updated 2026-11-01: patch 1.5 is live.

## New since the last video

The last video, `messages-look-and-beds-update` (2026-10-29), covered patch 1.3. Since then:

**Live 2026-12-26: 2.0.9** (follow-ups, stat help, market history and Activities)

- 2.0.9 · Escalate on answered feedback; invitations counted once; help on attributes and stats; Marketplace History; bigger plain weapons; the Activities menu; a pet that walks back; one time on looks; a bigger Showoff pet. Rows are in the tables below.

**Live 2026-12-25: 2.0.8** (armor made for her)

- 2.0.8 · Her own cut of every armor for a female gladiator; the last old camp pieces in the Meadow style; a sound for each kind of menu control; fixes to trip views and pets. Rows are in the tables below.

**Live 2026-12-24: 2.0.7** (your pets, and something with a red tail)

- 2.0.7 · The Pets page (a pet's name, three lines, When you leave camp, coats, Try it on); every animal in camp is a player's pet, with a bubble, Pet and Report; pets on expeditions, in The Deep and in dungeons, live and in replays; the winged cat, the tabby cat, the owl and 30 coats in the Supporter shop; something with a red tail near the camp. Rows are in the tables below.

**Live 2026-12-23: 2.0.6** (a livelier camp, new maps and clearer party plans)

- 2.0.6 · The camp bar with Find and the You mark; the gold party bar; a booked afternoon and its Are you sure?; raids you can watch; new maps for every place outside the camp; living water, the dock and the fountain; the new item card and its sounds; upgrade marks; phone menus at half or full screen. Rows are in the tables below.

**In progress: 2.0.3** (a welcome gift)

- 2.0.3 · A new gladiator's first camp visit: the Welcome gift card (3 Health potions, 3 Stamina potions, 100 gold), Claim gift, then "Added to your bag" and Open bag. Show it on a phone too. Fixed: a wheel or a swipe over the item grid in Inventory and the Shops scrolls the menu again. The arrow beside Sort turns any item list around; raid parties book only on Confirm trip and say Booked.

**In progress: 2.0.2** (Christmas skins, a Featured shop and bigger daily rewards)

- 2.0.2 · Three Christmas skins, a Featured shop page and a Shop button; the Winter pass's Christmas deer; a daily reward that grows with level with a Day 7 supply chest; Add friend on every card, a friend-request note and a Friends button; Shop in the merchants' speech bubbles; Deep, Raids and Cinder Aerie in Day plans. Rows are in the tables below.

**In progress: 1.9.4**

- 1.9.4 · Open a campaign link on a phone as a visitor. Show the welcome, choose Explore the camp, then show how to sign in from the camp. The Camp Life link is in Game Info.

**Out now**

- 1.3.1 · Each attribute has +1 and +5 buttons at creation and in a build, on their own line on a phone.
- 1.3.1 · Tap a points number and type a new one; too many is corrected when you leave the box, and the game says why.
- 1.3.1 · A build has no minus: points that took effect stay, and a gray Respec button says a paid respec comes later.

---

**Out now: 1.4 (released 2026-10-31)**

Live in production:

- 1.4 · New arrivals: everyone sees a banner when a gladiator arrives, Find goes to the gate, newcomers get a NEW tag.
- 1.4 · My gladiator shows your class's bonuses and suggested split; in a build, "Suggested" spends points your class's way.
- 1.4 · A Rest says how much stamina it will give back.
- 1.4 · Clock: choose a 12-hour or 24-hour clock; every time in the game follows it.
- 1.4 · On a phone, tap your name to see stamina, gold, renown and the time to the next slot.
- 1.4 · The Gladiators list shows how many players there are and where they are.
- 1.4 · On an expedition, the gladiator searches slowly around each spot and looks around, instead of squatting.
- 1.4 · The live expedition view shows LIVE, the minute and named marks; "Watch from the start" replays what you missed.
- 1.4 · Replay a whole trip in about a minute and a quarter: out through the camp gate, the fights, home, and to bed when
  a Rest follows.
- 1.4 · A replay names and draws your gladiator from its first moment, not only from its first fight.
- 1.4 · Watch your expedition: a button on the camp while your gladiator is away, and the whole trip when it is back.
- 1.4 · Patch numbers: the patch you play in the menu, a number on each patch note, and Patch history.
- 1.4 · When a new patch is out, an open game says so, and Reload brings it in.
- 1.4 · A bigger profile card: click a gladiator's name for its look, class bonuses, attributes, stats, gear and Arena
  record.

Avi folded the 1.3.1 clip into the 1.4 clip: one "what's new" video covers both. The clip/posts reminder was sent after release; no new video was requested or produced.

**Out now: 1.5 (released 2026-11-01)**

My bouts, the shared replay bar/result card, Next bout, named Back, Notifications/Arena/camp Watch links and full-screen tournament chapters are live. The exact feature wording is in CHANGELOG 1.5 and the server record. The clip/feature-post reminder was sent; no video was made or published for this release.

## How to use this file

- For a "what's new" video, show the list above.
- For a general trailer, pick from the areas below (start with "Best moments to film").
- After making a video, add its row to the "Videos" table in CHANGELOG.md, and fill in "Shown in video" here.

## Filming kit

- **Fixture camp:** start the local dev server with `NEXT_PUBLIC_FIXTURE_ENABLED=true npm run dev` and open
  `/game/?mode=fixture`. It is sample data: nothing saves, and the camp opens in a morning. Add `&as=visitor` for what a
  visitor sees, or `&as=resting` for your gladiator resting at home. The live site has no fixture camp. In it, Results
  lists "Sample replays" and "Sample expeditions", the Arena menu its sample bouts, and Tournaments its sample brackets.
- **Replay page:** `/replay/?mode=fixture&activity=<id>`.
- **Expedition page:** `/expedition/?mode=fixture&activity=<id>`; add `&minute=<0-90>` to open at that minute of the
  trip, or `&play=trip` for the whole-trip replay (1.4).
- **Test player:** screens that save (creating a gladiator, the Schedule, Wear, a build, changing a look) need a signed-in
  player. The last videos used a temporary capture spec with test data:
  `D:\Avi\Projects\Animation\Cloudiator\messages-look-and-beds-update\capture\scripts\zz-patch-capture.spec.ts`
  (never commit it).
- **Live game:** `https://cloudiator-arena.pages.dev`, with real players. The evening part of each game day (torches
  lit) starts at 02:40, 06:40, 10:40, 14:40, 18:40 and 22:40 UTC and lasts 80 minutes.
- **Phone:** a window 390 × 844, or 360 px wide.
- Don't film while something else builds or runs browser tests in the same worktree: they share the dev output.

| Sample | Id | Open on |
| --- | --- | --- |
| `<Aster vs Varro>`: an Arena bout | `a1d0c2e4-5f60-4b7a-9c3d-1e2f3a4b5c61` | Replay page |
| `<Tie-break bout>`: Aster vs Cassia | `d4a3f5b7-8c93-4eab-8f60-4b5c6d7e8f94` | Replay page |
| `<NPC bout>`: Aster vs the Iron Warden | `b2e1d3f5-6a71-4c8b-8d4e-2f3a4b5c6d72` | Replay page |
| `<Expired bout>`: replay no longer kept | `e5b4a6c8-9da4-4fbc-9071-5c6d7e8f9aa5` | Replay page |
| `<Woodland fights>`: three creature fights | `c3f2e4a6-7b82-4d9c-9e5f-3a4b5c6d7e83` | Replay page |
| `<Woodland trip>`: three wins, then a Rest | `f6c5b7d9-0eb5-4a1d-8e2f-6d7e8f9a0b16` | Expedition page |
| `<Outpost defeat>`: lost the second fight | `a7d6c8ea-1fc6-4b2e-9f30-7e8f9a0b1c27` | Expedition page (opens at minute 65) |
| `<Mountain defeat>`: lost the third fight | `b8e7d9fb-2ad7-4c3f-8a41-8f9a0b1c2d38` | Expedition page |
| `<Last stand>`: the last fight won at 0 HP | `2f3e4d5c-7b6a-4f8e-8d9c-1b2a3f4e5d6c` | Expedition page |
| `<Varro's trip>`: someone else's expedition | `ebab0cce-5d0a-4f62-9d74-bc2d3e4f5a6b` | Expedition page |

## Features by area

**Status:** Live (in the game now) · Planned 1.8 (designed, not built: don't film
them, don't promise them on an end card, and expect details to change). Avi's videos end with no "Coming soon" line.

**Shown in video:** Concept trailer = `concept-video` (2026-10-23) · Looks update = `appearance-and-ui-update`
(2026-10-28) · Too Tiny = `camp-life-too-tiny` (2026-10-29) · Messages update = `messages-look-and-beds-update`
(2026-10-29) · 1.6 update = `patch-1-6-economy` (2026-11-05, https://youtu.be/WrzLvSFmEpQ) · Supporter shop film = `cloudiator-supporter-shop` (2026-12-04, https://youtu.be/JjI0Atk_ETs) · 2.0.2 update = `cloudiator-patch-2-0-2-christmas` (2026-12-06, https://youtu.be/ZLdAbj7AOB8) · 2.0.3 update = `patch-2-0-3-fairer-arena` (2026-12-16, https://youtu.be/zR4lgdCEI54; part times in the kit's REVIEW.md) · 2.0.4 update = `patch-2-0-4-dressed-for-the-fight` (2026-12-19, https://youtu.be/kG1AUJHCQrw; parts 1 and 2) · 2.0.4 part 3 film = `patch-2-0-4-find-your-way` (2026-12-21, https://youtu.be/EuBryEOF1WQ) · 2.0.6 film = `patch-2-0-6-world-woke-up` (2026-12-23, https://youtu.be/k1fGsX1-zR0; covers 2.0.5 and 2.0.6) · 2.0.7 film = `patch-2-0-7-day-with-biscuit` (2026-12-24, https://youtu.be/2kv4HiyBYso). Folders are under `D:\Avi\Projects\Animation\Cloudiator\`. "—" means no video has shown it yet.

### Camp

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| A shared, living camp | Every player's gladiator lives out its day in one camp: training, eating, resting, going out through the gate. | 1.0 | Live | Fixture camp, or the live game | Concept trailer; Too Tiny |
| Move the camera | Drag to look around; scroll, pinch or the zoom buttons to zoom. | 1.0 | Live | Fixture camp; zoom buttons at the bottom of the left rail | — |
| Day and night | Morning, afternoon and evening each have their own light, and torches burn in the evening. | 1.0 | Live | Live game in an evening part (see Filming kit) | Too Tiny |
| Resting at home | A gladiator whose player is away rests at home, and says when it will be back. | 1.0 | Live | Fixture camp → Gladiators → Otho; `&as=resting` for your own | — |
| Bigger beds | The camp's beds fit a whole gladiator. Punchy asked for them. | 1.3 | Live | Live camp while gladiators Rest (the Messages update used the fixture camp with test gladiators sent to rest) | Messages update; Too Tiny |
| More guards | Five guards in all: two at the gate, a lookout at the watchtower and two patrols walking along the inside of the walls. | 1.5.1 | Live | Fixture camp: zoom in at the gate (east side) and follow a wall; names show from zoom 2 | — |
| Night watch | In the evening the two wall patrols carry torches, and the light goes with them along the walls. | 1.5.1 | Live | An evening part (torches lit; see Filming kit); the fixture camp opens in a morning | — |
| New camp NPCs | Petra the water carrier, Felix the herald, Quintus the porter (a crate on his shoulder) and Silva the forester (an axe) walk their rounds through the camp. | 1.5.1 | Live | Fixture camp, zoomed in: the well and training yard, the Arena gate, the stalls, the wooded corners | — |
| Talking NPCs | Click or tap any of the 14 camp NPCs: a pixel speech bubble with their name and one of their four lines; click again for the next. Brutus and Livia talk too; their stalls open the shops. | 1.9 | Built | Fixture camp: hover an NPC (pointer and a gold ring), click Doctore Cassius in the training yard, then again; the bubble follows a walking NPC and fades after 4 to 6 s | — |
| Bug and fix notices | A line at the top of the camp tells you about a bug we know of or one we just fixed; × closes it. | 2.0.3 | Live | The top of the camp while a notice is up | 2.0.3 update |
| Crowds on open ground | Gladiators in the camp stand on open ground: nobody behind a market stall roof, and on a busy Arena evening they spread out around the ring, never on top of each other or on the wall. | 2.0.3 | Live | A busy Arena evening in the camp; the market stalls | 2.0.3 update |
| Camp bar and Find | A bar at the bottom of the camp says what your gladiator is doing and what comes next. Find moves the camera to it: a gold ring and the word You. The mark also shows for a moment when the game opens. At home the bar offers Open home; away it is the Watch button. | 2.0.6 | Live | Fixture camp → the bar at the bottom → Find | 2.0.6 film |
| A livelier camp | Gladiators with nothing to do, and off-duty Ludus Nimbus fighters, sit by the campfire, practice at the dummies, visit the stalls or stroll around, instead of standing at the market. | 2.0.6 | Live | Live camp in the morning, a wide shot | 2.0.6 film |
| Living water, a dock and a running fountain | Waves, a little shine and foam along the shore, a sailboat, two rowing boats and jumping fish. The gate bridge ends in a timber dock, and the fountain runs. Reduced motion keeps the water still. | 2.0.6 | Live | Fixture camp → the shore, the gate bridge and the fountain, by day and by night | 2.0.6 film |
| Pets in camp | Every animal in camp is a player's pet: the camp's own cats, dogs, rabbits and birds left. Hover a pet (tap it on a phone) for a bubble with its name, whose pet it is and its next line. Pet gives hearts and a reaction (only on your screen). On somebody else's pet, Report asks once, then sends its words to the crew. A pet whose owner is in camp stays by its owner. | 2.0.7 | Live | Fixture camp: Talia's winged cat Mochi or Dara's tabby cat → hover or tap, then Pet | 2.0.7 film |
| A pet that stays in camp | With Stays in camp, a pet whose owner is out wanders slowly between the campfire and the tents, and can still be read and petted. Reduced motion keeps it still. | 2.0.7 | Live | Fixture camp: Dara's tabby cat while Dara is away | 2.0.7 film |
| Something with a red tail | Something with a red tail hides near the camp. Only this hint goes in Game Info and the patch notes. | 2.0.7 | Live | Ask Avi before filming it; never say where it hides or what it gives | 2.0.7 film |
| Camp pieces in the Meadow style | The well, benches, log seats, table, campfire, torches, weight rack, weapon rack and barrels are redrawn to match the Meadow camp. The schedule cards and trip maps keep the older drawings. | 2.0.8 | Live | Fixture camp, zoomed in: the well, the training yard and the campfire | 2.0.8 film |
| A pet left in camp walks back | When its owner leaves, a pet set to Stays in camp follows to the gate, looks out, and walks back to the campfire; it walks to its owner when they return. | 2.0.9 | Live | Fixture camp: a pet with Stays in camp as its owner goes out through the gate | 2.0.9 film |

### Your gladiator: creation, looks, class, attributes and build

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Sign in and create | Sign in with Google and create one gladiator: a name and a class (Berserker, Guardian or Duelist). | 1.0 | Live | A new account's first screen (test player) | Looks update (the creation dialog) |
| Attributes and stance | Spend points on Strength, Agility, Vitality, Endurance and Precision, and pick a fighting stance. | 1.0 | Live | My gladiator → Plan a build | Concept trailer |
| Gear in five slots | Weapon, off-hand, head, body and feet, each shown on your gladiator. | 1.0 | Live | Inventory and shops → "Wearing now" | Looks update |
| Clear creation points | Creation shows the points left, each attribute's cap and effect, a Reset and a suggestion for your class. | 1.1 | Live | Creation dialog, points step (test player) | Looks update |
| Wear your gear | My gladiator shows what you wear, and Wear in the inventory swaps it; a shield comes back when a one-handed weapon replaces a two-handed one. | 1.1 | Live | Inventory and shops → Wear (test player) | Looks update |
| Choose a look | Pick a male or female body; short, long, ponytail or bald hair; skin, hair and clothes colours; or a Random look, with a live preview. | 1.2 | Live | Creation dialog, look step (test player) | Looks update |
| Your look everywhere | Every gladiator is drawn in its own look in the camp, on expeditions and in replays. | 1.2 | Live | The camp crowd; any replay | Looks update |
| Free look change | Change your gladiator's look from the look patch note, free and as often as you like for now. | 1.3 | Live | Messages → the look note → Change look (test player to save) | Messages update (named as coming in Looks update) |
| Free changes per game day | Your look, worn title and tournament entry can change up to 200 times a game day in all; past that each says "Too many changes today. Try again tomorrow." and keeps what you had. Choosing what you already have changes nothing and is not counted. | 2.0 | Built | Messages → the look note → Change look, Save look (test player); the 201st change of a game day shows the line | — |
| Points after a level-up | The build shows how many points are left; saved points and your class are fixed, and your stance can still change. | 1.3 | Live | My gladiator → Plan a build after a level-up (test player) | Messages update (named as coming in Looks update) |
| +1 and +5 buttons | Each attribute has +1 and +5 buttons at creation and in a build, on their own line on a phone. | 1.3.1 | Live | Plan a build at phone width (test player) | — |
| Type your points | Tap a points number and type; too many is corrected when you leave the box, and the game says why. | 1.3.1 | Live | Plan a build, type a number above what is left (test player) | — |
| Points that stay | A build has no minus: points that took effect are permanent, and a gray Respec button says a paid respec comes later. | 1.3.1 | Live | Plan a build (test player) | — |
| Class bonuses | My gladiator shows your class's bonuses and its suggested split of every 10 points. | 1.4 | Live | Fixture camp → My gladiator (Aster is a Guardian) | — |
| Suggested build | "Suggested for Guardian" (or your class) spends the points left your class's way, with Undo. | 1.4 | Live | My gladiator → Plan a build with points left (test player) | — |
| Points with a gear list open | On a computer, the build planner under Worn equipment works while a slot's list of gear is open: +1, +5 and Queue build respond, and a click or Tab outside the list closes it (on 1.9 and 1.9.1 the planner did nothing then). | 1.9.2 | Built | Test player with points to spend → My gladiator → Worn equipment → the Weapon slot → +1 Strength → Queue build | — |
| Spend points | My gladiator's Attributes and stats says "48 points to spend" (or "1 point to spend") while points wait, with Spend points ›, which opens Worn equipment at Plan a build: its heading at the top of the menu, with the focus. While you were away's Open My gladiator opens there too when its Training line says "to spend". A queued build that spends them all hides the line. | 1.9.2 | Built | Test player with points to spend → My gladiator → Attributes and stats → Spend points › | — |
| Free attribute reset | Every gladiator gets one free attribute reset with 2.0: in Plan a build choose Use free reset (once) and place the points again; the class stays, and the reset is spent when that build takes effect. | 2.0 | Built | Live (dev) mode with a test player after the 2.0 switch: My gladiator › Overview offer; Worn equipment › Plan a build › Use free reset (once) | — |
| Looks and the camp dog | Choose your banner and pet under Looks. The Camp dog follows your gladiator in camp and sits beside it on the Showoff card. | 2.0 | Built | Fixture camp with `&looks=supporter` → My gladiator › Worn equipment › Looks, then ✦ Open my Showoff card | — |
| Original skins | Preview or buy any of three original skins for $2.99 each. Choose a skin in Looks to cover gear in camp, the Arena, dungeons, replays and Showoff. The gladiator card has a Show gear toggle. | 2.0 | Planned | Signed-in Supporter shop › Skins, then My gladiator › Worn equipment › Looks | Supporter shop film |
| Wear your looks | Claimed banners, pets and skins get Wear and Take off in the gift menu; My gladiator › Worn equipment has a Cosmetics tab and Inventory a Cosmetics chip; New marks show fresh ones. | 2.0.3 | Live | Gift menu → a claimed look → Wear; My gladiator › Worn equipment › Cosmetics; Inventory › Cosmetics | 2.0.3 update |
| Weapon skins | 12 weapon skins in three sets (Firebird, Frostglass, Wildthorn), one each for the sword, axe, spear and bow, $2.49 each and kept. Choose one in My gladiator › Worn equipment › Cosmetics; it shows while you hold its kind of weapon, and the line says "Shows when you hold an axe." otherwise. | 2.0.4 | Live | Fixture camp → Inventory and shops › Supporter shop › Weapon skins; then My gladiator › Worn equipment › Cosmetics › Weapon skin | 2.0.3 update (a first look, labelled Coming); 2.0.4 update |
| Dyes and the dye stock | 11 colors at $0.99 or 200 renown, or a pack of three for $1.99 (Metals, Royal, Nature, Night and day). Bought dyes wait in the dye stock; Use starts 30 days of that color, or adds 30 days to a running one. One running color can go on the armor, the weapon or both, and everyone sees it in camp, on trips, in dungeons, replays and on cards. With no armor on, an armor dye colors the belt. | 2.0.4 | Live | Supporter shop › Dyes (Buy for 200 renown), then My gladiator › Worn equipment › Cosmetics › Dye stock › Use, and the Weapon dye and Armor dye choices | 2.0.3 update (a first look, labelled Coming); 2.0.4 update; 2.0.4 part 3 film |
| Eyes over a full-body skin | With a full-body skin on, two eyes in Cosmetics show the weapon and the shield over it, with their skins and colors; a two-handed weapon still hides the shield. | 2.0.4 | Live | Cosmetics with a skin worn → the weapon and shield eyes; then the camp, a replay or the Showoff card | 2.0.4 update |
| Try this look | Try this look on each weapon skin and dye in the shop opens a fitting room: your own gladiator in the hall, the camp or on your expedition, with Sword, Axe, Spear and Bow, every skin, the armor dye, Show original and Reset. Nothing is worn or bought. | 2.0.4 | Live | Supporter shop › Weapon skins or Dyes → Try this look | 2.0.4 update |
| Quicker buttons | The stamina notice has Drink a stamina potion, Attributes and stats always has Plan a build, and Save Prince Tavin has Read the story again. | 2.0.3 | Live | The stamina notice; My gladiator › Attributes and stats; Save Prince Tavin | 2.0.3 update |
| Upgrade marks on gear | An upgraded piece shows +1, +2 or +3 on its tile in My gladiator and on the Marketplace Sell page, as in the Inventory. | 2.0.6 | Live | My gladiator › Worn equipment with an upgraded sword | 2.0.6 film |
| The Pets page | My gladiator › Cosmetics › Pets: the pet moving on a patch of grass, its name (3 to 20 letters, numbers, spaces, - or _) and up to three lines of 60 characters with counters, When you leave camp (Comes along or Stays in camp), its coats with a $ on the ones in the shop, and one Save. All pets lists the six, with Wear or Try it on. Renaming is free; each pet keeps its own words and coat. | 2.0.7 | Live | Live (dev) mode with a test player who owns a pet (the browser spec's live transport) → My gladiator › Cosmetics › Pets | 2.0.7 film |
| Armor made for her | A female gladiator wears her own cut of every armor: an open face, her own hair out behind a half helmet or hood (none when bald), a waist, a flared or pleated skirt and slimmer boots. Same item, stats and price; dyes, weapon skins and season looks work, and item pictures in the bag stay as they were. It shows everywhere a gladiator is drawn. | 2.0.8 | Live | Fixture camp: the two women in armor training in the yard; or a female gladiator in Plan a build and the looks previews | 2.0.8 film |
| Help on attributes and stats | Hover, focus or tap an attribute or stat: what it does, how its number adds up, and the Arena difference. In My gladiator, profile cards, Plan a build (with One more point) and item cards. | 2.0.9 | Live | My gladiator → Attributes and stats; a profile card; Plan a build; an item card | 2.0.9 film |
| Plain weapons you can see | The plain sword, axe, spear and bow are drawn bigger, on him and on her. | 2.0.9 | Live | Camp or a replay, a gladiator with a plain weapon | 2.0.9 film |

### Schedule and stamina

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| A day that repeats | A game day is three 80-minute parts (morning, afternoon, evening) that repeat until you change them. | 1.0 | Live | Schedule (the fixture camp shows a sample plan) | Concept trailer |
| Training | Training earns attribute points for your build; gladiators lift weights and hit dummies in the yard. | 1.0 | Live | The camp's training yard; Schedule | Concept trailer |
| Stamina | Each activity costs stamina, a Rest refills it, and a part you cannot afford becomes a Rest. | 1.0 | Live | The ⚡ number beside your name; Schedule | — |
| Plan the whole day | Plan all three parts and save once; the schedule says which part is running now. | 1.1 | Live | Schedule (test player) | Looks update |
| A Rest shows its stamina | A Rest says how much stamina it gives back, in the Schedule and on My gladiator. | 1.4 | Live | Schedule, under a Rest (test player) | — |
| Training limit | Training gives a point until your gladiator has 10 + 4 × its level in points; at that limit the Schedule says Training is full and until which level, and Notifications say a Training gave no point. At most two Training activities run per game day: another request becomes a Rest, and the Schedule warns before saving. | 1.6 | Live | Schedule, under a Training choice and above Save, once v2 is active (after the economy switch) | 1.6 update |
| Stamina warnings | The Schedule marks a part that will not run (not enough stamina, or a third Training of a game day) and says the stamina after the parts that do; a notice warns before the next slot, and a pop-up says when your gladiator is resting instead of its plan now (each with Open schedule and dismiss, once per slot, kept after a reload); the running card says so too; Notifications and your own Results line say it rested instead and why (others still see only "finished resting"). After a lost expedition fight the expedition view and the away button say it rests at the safe return point. | 1.9 | Built | Live test player with low stamina and an expedition planned → camp notice, Schedule | — |
| Day plans offer Deep and raids | The next afternoon's Day plans card offers The Deep (level 15), Raids (level 27) and The Cinder Aerie (level 30); a locked one shows the level you need. | 2.0.2 | Live | Live (dev) mode with a test player: Schedule › Rotation › Day plans › the next afternoon | 2.0.2 update; 2.0.4 part 3 film |
| Plan in use | Schedule marks the plan your gladiator follows, Regular schedule or Rotation, as In use; Use rotation or Use Regular schedule switches. | 2.0.2 | Live | Schedule: the In use mark and the Use button | 2.0.3 update |
| A Potions place | My gladiator › Potions shows your stamina and health potions; switch on Drink one by itself and a tired gladiator drinks a stamina potion before an activity instead of resting. | 2.0.3 | Live | My gladiator › Potions (the Drink one by itself switch) | 2.0.3 update; 2.0.4 part 3 film |
| A booked afternoon | The afternoon card is locked while a trip is booked: Booked, the picture, the time and your party in green, and your usual afternoon in gray under it. The Rotation tab shows the trip too, and Day plans locks the slot. For dungeon parties, raids and The Deep. | 2.0.6 | Live | Test player with an accepted party → Schedule › Regular schedule, Rotation, Day plans | 2.0.6 film |
| Are you sure? | Leaving or cancelling a booked trip asks first and says what happens to your party: Keep my booking, or Leave / Cancel. The same question in the party window, the raid page and The Deep. | 2.0.6 | Live | Schedule › the booked afternoon → Change, or Leave party | 2.0.6 film |
| Activities menu | Every place a gladiator can go (18), with its level, who goes, when it runs and its stamina. Go opens Schedule with it chosen, or the Tournaments menu. | 2.0.9 | Live | Menu → Activities (players only) | 2.0.9 film |

### Expeditions and dungeons

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Three expeditions | The Woodland Path, then the Ruined Outpost and the Mountain Pass at higher levels, pay XP, gold and gear. | 1.0 | Live | Fixture camp → Results → Sample expeditions | Concept trailer |
| Three fights a trip | Fights at minutes 20, 40 and 60; lose one and the gladiator rests at a safe point, keeping all its gear. | 1.0 | Live | Expedition page, `<Outpost defeat>` | Concept trailer |
| Watch a trip | Follow a gladiator on the trail as it happens, and replay each fight. | 1.0 | Live | Expedition page, `<Woodland trip>`, `&minute=30`; or Gladiators → Watch expedition | Concept trailer |
| Waiting monsters | Each monster waits at its spot, named over its head, until its fight; a beaten one fades away. | 1.1 | Live | Expedition page, `<Woodland trip>`, `&minute=18`, then the fight at 20 | Looks update |
| A real search | The gladiator searches slowly around each spot: crouching, shading its eyes and looking around. | 1.4 | Live | Expedition page, `<Woodland trip>`, `&minute=10`; one search lasts about 15 s | — |
| LIVE with named marks | The live view shows LIVE and the minute, and names each mark: leaving camp, each fight, the way back. "Watch from the start" replays what you missed, never past now. | 1.4 | Live | Expedition page, `<Woodland trip>`, `&minute=30` → ⏪ | — |
| Whole-trip replay | Replay a whole trip in about a minute and a quarter: out through the camp gate, the trail, the fights at real speed, home through the gate, and to bed when a Rest follows. | 1.4 | Live | Expedition page, `<Woodland trip>`, `&play=trip` → ▶; it opens at the camp gate and ends in bed | — (named as coming in Looks update) |
| Your gladiator from the start | A replay names and draws your gladiator from its first moment, not only from its first fight. | 1.4 | Live | The first seconds of any whole-trip replay | — |
| Watch your expedition | While your gladiator is away, a button on the camp shows where it is and opens the live view; once back, it offers the whole trip with your rewards. | 1.4 | Live | The camp while the owner's gladiator is on a trip (test player); on a phone it sits beside ☰. Once the trip is back, the same button offers the whole trip | — |
| Slower levels | Expeditions pay less: 30, 75 and 150 XP and 4, 10 and 18 gold, so level 10 takes about three weeks; gear is found half as often. | 1.6 | Live | Not in the fixture camp: a trip's rewards once v2 is active (after the economy switch) | 1.6 update |
| Dungeons | Choose a dungeon for the afternoon: Wolf Den (level 3), Raider Stronghold (level 7) or Troll Hall (level 12). | 1.8 | Planned 1.8 | Not built | — |
| Team up | Everyone who chose the same dungeon is put in a party of up to 3; hired fighters fill empty seats, so you can always go, even alone. | 1.8 | Planned 1.8 | Not built | — |
| Rooms, then the boss | A run is 3 rooms, then the boss, in one afternoon; health carries from fight to fight. | 1.8 | Planned 1.8 | Not built | — |
| Dungeon rewards | Every fight your party wins pays you; the boss pays most and opens a chest; lose to the boss and you keep what the rooms paid. A run costs 40 stamina. | 1.8 | Planned 1.8 | Not built | — |
| Watch your run | Watch the party walk the dungeon live, with the camp button and a replay of the whole run. | 1.8 | Planned 1.8 | Not built | — |
| Off to the dungeon | The party leaves through the camp gate together, and the camp shows where it went ("In Wolf Den"). | 1.8 | Planned 1.8 | Not built | — |
| Tougher dungeon bosses | Dungeon bosses are tougher, fight longer and grow with the party's armor. Hired helpers are stronger and boss rewards are larger. Troll Hall says to bring medium or heavy armor on the Schedule and at the top of its run. | 2.0 | Built | `/dungeon/?mode=fixture&rules=v3&activity=…` (the Troll Hall sample); live (dev) Schedule › Afternoon › Troll Hall | — |
| Cinder Aerie on Party challenge | A party for The Cinder Aerie starts on Party challenge; choose Standard before you book for the easier run. | 2.0.3 | Live | Raids → The Cinder Aerie → Choose party | 2.0.3 update |
| Raids you can watch | The real party walks from room to room and fights every guard and the boss, live and in replays, at The Cinder Aerie and Ironwake Redoubt. Your gladiator has the gold ring and the You tag; zoom, drag, and Follow to come back. | 2.0.6 | Live | Results › Your rewards → Replay on a raid | 2.0.6 film |
| New maps outside the camp | New art for every place outside the camp: the seven expeditions, the new dungeons, The Deep and both raids, each with a dark backdrop of its own. | 2.0.6 | Live | Watch or replay a trip to each place | 2.0.6 film |
| Pets on trips | A pet that comes along walks a step behind on expeditions, in The Deep and in dungeons, live and in replays, also in a whole trip's leaving and coming-home chapters. It stops when its owner stops, sits while they rest, waits at the side in a fight and hops after a win. In a party dungeon each member's own pet comes. A trip keeps the pet and coat it started with. Raids show none yet. Its bubble, Pet and Report work there too. | 2.0.7 | Live | `/expedition/?mode=fixture&activity=…` with the Woodland sample: Aster's camp dog in its honey coat; the dungeon spec's three-player run (a camp dog, a tabby cat and an owl) | 2.0.7 film |

### Arena and tournaments

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Automatic Arena | Your gladiator fights others of similar strength on its own, climbing leagues from Bronze to Champion for rating and renown. | 1.0 | Live | Arena menu; its sample bouts | Concept trailer (league ladder) |
| Stance, not buttons | Nobody presses attack: you choose a stance, and the server decides every blow. | 1.0 | Live | Replay page, `<Aster vs Varro>` | Concept trailer |
| Fights in the camp ring | Arena bouts play live in the camp's rings at their real time. | 1.0 | Live | Live game, minute 60 of an evening part (for example 19:40 UTC); the fixture camp shows the warm-up | Concept trailer (warm-up only) |
| NPC opponents | When no player can be matched, your gladiator fights an NPC instead. | 1.0 | Live | Replay page, `<NPC bout>` | — |
| Standings | League standings, season by season, in the Arena menu. | 1.0 | Live | Arena → standings | — |
| Tournaments | Brackets every Wednesday and Saturday. | 1.0 | Live | Tournaments → a sample bracket | Concept trailer |
| Seasons | Four-week seasons end with awards for the top 3: rewards, titles and badges. | 1.0 | Live | Arena → standings → a season | Concept trailer (as "28 days") |
| Evening Arena | The Arena runs in the evening part only, and tournaments start in the evening too, at 18:40 UTC. | 1.1 | Live | Schedule: Arena is offered in the evening only | Looks update |
| Your recent bouts | The Arena menu lists your three latest bouts, each with ▶ Watch. | 1.5 | Live | Arena → Your recent bouts; All my bouts opens Results on My bouts (All) | — |
| Watch from the camp | After your bout, a button on the camp says who won and plays it. | 1.5 | Live | Camp → settled Arena bout button | — |
| Full-screen tournament bouts | Tournament bouts play full screen, and Next bout walks through the bracket. | 1.5 | Live | Tournaments → Watch replay → bracket chapters | — |
| Tournament prizes by league | A win pays 40, 60, 80 or 100 gold in Bronze, Silver, Gold or Champion, the other places scaled the same way; the Tournaments rules list them. | 1.6 | Live | Fixture camp → Tournaments → Registration: the last rule lists each league's prizes (the preview words the 1.6 rules); live once v2 is active | 1.6 update |
| Season prizes by league | From the first season after 1.6, gold prizes depend on the league (200 to 500 for first place); the season card shows every league's prizes. | 1.6 | Live | Fixture camp → Arena → standings: the current sample season's prize table, Aster's Bronze row marked "· yours" (live: the first season opened after the switch) | 1.6 update |
| Free tournament entry | Tournament entry costs no stamina; regular Arena still costs its stamina when no bracket forms. | 1.6 | Live | Fixture camp → Tournaments → Registration: "0 stamina for tournament entry" and the first rule; the Schedule's evening Arena line in the live game once v2 is active | 1.6 update |
| Practice fights | Two ways in. ⚔ Practice fight under Stats in My gladiator sets up a training dummy (Balanced, Tank, Glass cannon or Custom; its level, stance, points and shop gear) beside your own numbers under Arena rules, then fights it with your current build in the replay viewer; Change dummy goes back to the setup. ⚔ Spar a copy on any gladiator's card (your own too: a mirror) fights a copy of the build that card shows, at once. Fight again rolls a new fight. Free: no stamina, no schedule slot, no rating, nothing saved, and nobody is told. | 1.9 | Built | Fixture camp → My gladiator → ⚔ Practice fight → Tank → ⚔ Fight; Gladiators → Lucilla → ⚔ Spar a copy; ⚑ Result shows the practice end card | 2.0.4 part 3 film |
| Compare stats with mine | A player's card on another gladiator has ⇄ Compare with mine after Follow (a toggle, `aria-pressed`; disabled until the card's build is read; never on your own card, to a visitor or to an account without a gladiator). On, Gear and Record give way to COMPARE · YOU AND <NAME>: Stat / You / <Name> for Level, Health, Damage, Attack speed, Armor, Critical, Critical damage (and a Stance row only when the stances differ), your cell marked ▲ green better / ▼ red worse with your value minus theirs, `same`, Level neutral, Attack speed lower-is-better, the Arena sub-lines kept; an overload sentence for an overloaded side; then ATTRIBUTES · n AND m POINTS. Both sides use the card's own `cardStats`/`statRows` (yours from `ownBuild`); nothing is sent. Stays on across cards (state in the shell); Back to their card turns it off. | 1.9 | Built | Fixture camp → Gladiators → Lucilla → ⇄ Compare with mine; Back to their card; Aster's own card has no button | — |
| Tournament arena | Tournament bouts play in their own arena, easy to tell from an Arena bout: the stands are split into Bronze, Silver, Gold and Champion sections, each crowd, awning and tall banner in its league's colours, around a striped royal box with the trophy, six gold braziers, and raked sand with a ring painted in the four league colours and the league seal in front of the fighters. Bracket replays and a tournament run's bouts use it; Arena bouts (and practice fights), expeditions and dungeons keep their scenes, and the fighters stand exactly where they always do. | 1.9 | Built | Fixture camp → Tournaments → "Bronze, 26 Sep: completed" → Watch replay of Severus vs Varro (the Final); Replay page, `<Aster vs Varro>` for the Arena scene beside it | — |
| Gladiator history | Every player's card has 📜 History (and "History · See all" in RECORD): "<Name>'s history" ("My history" on your own), newest first by day, 20 at a time with Show more. Chips Arena (won–lost) · 🏆 Tournament fights (n) · Expeditions (n), each with how long its replays are kept. ▶ Watch opens any kept replay (Arena bout, a tournament bout at its round, an expedition's whole trip) for anyone, and its Back ("← Lucilla's history", "← My history") returns to that History at the same chip; a row whose replay is gone is dimmed with Result. The Arena line says the list holds the last 90 days, NPC and bot bouts included. Tournament fights are gold rows (a double gold frame, a trophy medallion with laurels, the round in gold small caps, the tournament's name, WON or LOST), and a tournament bout's replay has a gold "🏆 TOURNAMENT · <league> · <round>" band with round pips and a gold frame around the picture. Rewards stay private: only your own card shows your renown, rating, prize and loot. Bots have no history. | 1.9 | Built | Fixture camp → Arena → Bronze standings → Varro → 📜 History (Show more; Expeditions → ▶ Watch); Gladiators → Corvina → 📜 History → Tournament fights → ▶ Watch on the Final; Aster's own card → My history | — |
| Combat balance 2.0 | Critical hits are rarer but stronger, and Precision raises their damage (up to double). In the Arena, health is 123 + 3.25 per Vitality, each weapon plays its own way, Spear and Bow beat sword and shield, renown weapons aim better; My gladiator shows the Arena line under each stat that differs, an Aim row, and a weapon card has an In the Arena box. | 2.0 | Built | Fixture camp with `?mode=fixture&rules=v3` → My gladiator › Attributes and stats (Aster in the rare Spear); Inventory › the Spear's card | — |
| Arena evenings of three bouts | Each Arena entry fights 3 bouts against 3 different opponents. Every bout pays renown (5 for a win and 1 for a loss against a player) and moves the rating half as much as before; My bouts, the Arena card and the notification show the evening and each bout. | 2.0 | Built | `?mode=fixture&rules=v3` → Results › My bouts (the evening line and its three bouts, each ▶ Watch); Arena › Your last evening | — |
| Platinum and Diamond leagues | Platinum and Diamond sit between Gold and Champion, each with its badge. At a season's end the lowest win rates of a busy league can drop one league; a newly promoted gladiator is safe for that season and the next. | 2.0 | Built | `?mode=fixture&rules=v3` → Arena › League standings › Platinum; How leagues work | — |
| Fairer Arena fights | In the Arena and tournaments armor counts half, health is 175 + 5.25 per Vitality and Duelists deal 40% more damage, so a Guardian no longer wins almost every fight. | 2.0.3 | Live | Arena bouts and replays; My gladiator stats | 2.0.3 update |
| Fairer Arena pairing | Combat strength also counts armor, stance and dodging, so a well-armored gladiator meets truly equal opponents. | 2.0.3 | Live | Arena → upcoming opponents and results | 2.0.3 update |
| Arena weapons | Strength gives the same damage per second with any weapon, so axes and spears hit harder per swing: the Arena axe is 19 damage with 7.5 Guard, the spear 21 with 10 Guard. | 2.0.3 | Live | Weapons shop → the axe and spear cards; a bout with each | 2.0.3 update |

### Results and replays

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Results | Everyone's results, newest first, each fight with its replay. | 1.0 | Live | Results | Concept trailer |
| A fight up close | Watch any bout up close, blow by blow, with health bars. | 1.0 | Live | Replay page, `<Aster vs Varro>`; `<Tie-break bout>` for a close finish | Concept trailer |
| Replays kept a week | Every replay can be watched for 7 days. | 1.0 | Live | Replay page, `<Expired bout>` shows the "no longer kept" card | — |
| The whole trip from Results | Replay on an expedition in Results opens the whole-trip replay. | 1.4 | Live | Results → Replay on an expedition row | — |
| My bouts | Results opens on your own Arena and tournament bouts, by day, with Won or Lost, the rating change and a dot until watched; show All, Won or Lost. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| A new replay bar | Play and pause, a track you can drag, the time, a speed of 1×, 2× or 4× that the device remembers, and ⚑ Result. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| The result on the arena | When a bout ends, its result shows on the arena with Watch again and Next bout. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| Next bout | Watch your bouts one after another, with a counter and "Up next". | 1.5 | Live | Results → My bouts → Watch → ⏭; Lost follows only losses | — |
| Back where you were | Back names where you came from (My bouts, Arena, Notifications…) and takes you there in one step. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| No spoilers | The replay no longer shows who won above the fight before it plays. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| Replays on a phone | On a phone the replay shows who won without scrolling. | 1.5 | Live | Results → My bouts → Watch; replay page | — |
| Your Arena result on the camp | After your bout ends, see who won and the credited rewards, Watch the bout, or dismiss it on this device. | 1.5 | Live | Live camp after your Arena bout; phone beside ☰ | — |
| Party fights up close | Any dungeon fight up close, up to 3 against 3, the boss bigger and sweeping the whole party. | 1.8 | Planned 1.8 | Not built | — |
| Dungeon results | Results and Notifications say "Wolf Den cleared" or "the party was beaten", with your own rewards. | 1.8 | Planned 1.8 | Not built | — |
| Practice replays show your looks | A practice fight shows your weapon skin and your dyes. | 2.0.6 | Live | My gladiator → ⚔ Practice fight with a dye on | 2.0.6 film |

### Market, shops and gold

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Shops and inventory | Buy gear from the weaponsmith and the armorer, and keep it in your inventory. | 1.0 | Live | Inventory and shops | Concept trailer |
| Item cards on phones | On a phone, tapping an inventory tile or a shop cell scrolls its card into view (with small fixes to the inventory, shops, messages, Settings and the Wiki list). | 1.9 | Built | Phone: Inventory and shops → scroll down to the Shops → tap a cell: its card comes up under the grid | — |
| Buy back | Changed your mind after selling gear to a merchant? Shops → Buy back (n) lists your last 10 gear sales of this game day, newest first, with the same grid and card: when you sold it, for how much, and how long is left. Buy it back for exactly the gold you got: the same item, level, rarity and stats. Until the next game day (every 4 hours); salvage is not bought back. After a sale, the line under the item says so, with Open Buy back. | 1.9 | Built | Fixture camp with `?bag=demo` → Inventory and shops → Shops → Buy back (5): the Sword's card (live: sell an item, then Open Buy back) | — |
| Marketplace as a list | Each listing is a row: a big item icon (level, rarity, Yours or Expired), the stats, when it was listed, the time left and the NPC sale value, the price with Buy or Cancel listing, and a seller band with the seller's name, class, league and level (the name alone until the server sends the rest) and View profile. Chips All, Weapons, Armor and My listings (n), a search and Sort (Newest, Price low-high, Price high-low, Level). Sell lists from a tile grid, the price and fee lines in the card. Desktop 704 px wide. Rules, fees and limits unchanged. | 1.9 | Built | Fixture camp → Marketplace (desktop: the wide list; Varro's band shows Berserker · Bronze league · Level 3) → View profile; My listings chip; Sell tab with `?bag=demo` → Axe | — |
| Player market | Buy from and sell to other players at fixed prices; visitors can browse. | 1.0 | Live | Marketplace (the fixture camp has sample listings) | Concept trailer |
| A fair market fee | A sale's fee is at least 1 gold and the lowest price is 2 gold; the sell form shows what you receive. | 1.1 | Live | Marketplace → Sell | Looks update |
| Gold | Money is called gold everywhere; your amount is unchanged. | 1.3 | Live | Marketplace; My gladiator | Messages update |
| Marketplace buying from level 3 | Buying from other players on the Marketplace unlocks when your gladiator reaches level 3: below it every Buy is disabled and says "Buying unlocks at level 3". Selling, listing and the shops are open from the start, and new gladiators still get 100 gold. | 2.0 | Built | Fixture camp → Marketplace (Aster is level 1: every Buy reads "Buying unlocks at level 3"); a level 3 test player buys as before | — |
| Earlier tournaments | Under the league buttons, Latest and Earlier open each league's tournaments of the past seven days, with brackets, placements and bout replays. | 2.0 | Built | Live (dev) mode with a test player (the fixture preview has no league or date buttons): Tournaments → Brackets → Earlier · <date> | — |
| Daily reward | A gift button by Messages with a gold dot when the day's reward waits; seven day tiles; one claim a day from 00:00 UTC; Days 1 to 6 pay gold that grows with level, and Day 7 is a supply chest (since 2.0.2). | 2.0 | Built | Fixture camp → the gift button left of Messages (Day 3 ready; Claim says it is unavailable in the preview); to claim, live (dev) mode with a test player | — |
| Welcome gift | Every gladiator made from 9 December 2026 gets, once, 3 Health potions, 3 Stamina potions and 100 gold from a Welcome gift card in the camp: Claim gift puts them in the bag; a full bag says to make room (Open bag), and the gift keeps waiting; Later or × close it until the next visit. | 2.0.3 | Live | Live (dev) mode with a test player made from 9 December (the browser spec's live transport); not in the fixture preview | 2.0.3 update |
| Gift card | A reusable gift from the crew: a card in the camp lists what a gift gives (potions, gold, full stamina) and its Claim it by day; Claim gift adds it, a full bag says to make room (Open bag) and the gift keeps waiting; Later or × close it until the next visit. A gift that was already claimed or has ended says so ("You already claimed this gift." or "This gift has ended.") with a Close button. The first gift, an apology for the frozen day of 20 December, gives 200 gold, 3 Health potions, 3 Stamina potions and full stamina to every gladiator made before the fix, until 4 January. The Welcome gift shows first when both wait. | 2.0.5 | Live | Live (dev) mode with a test player and an open gift (the browser spec's live transport); not in the fixture preview | 2.0.6 film |
| Notices in Messages | Each Known bug or Fixed notice also arrives under Messages › Admin messages, titled Known bug or Fixed, so a player who closed it with × can read it again; it stays there after the notice ends. | 2.0.5 | Live | Post a notice from the owner Notices tab, then open Messages › Admin messages | 2.0.6 film |
| Sort up or down | An arrow beside Sort in Inventory, the Shops, Buy back and the Marketplace turns the list around (lowest Damage first, Z to A, oldest first); it goes gold when turned and names the order on hover or after a tap. Each sort starts in its usual order; the Marketplace has one Price sort. | 2.0.3 | Live | Fixture camp → Inventory and shops (Sort, then the arrow); Marketplace → Browse | 2.0.3 update |
| Confirm trip for raid parties | Choose party for The Cinder Aerie or Ironwake: Add beside each friend, then Confirm trip. The party window, the raid page and Schedule's afternoon card then say Booked, and warn that you rest if no friend accepts. | 2.0.3 | Live | Live (dev) mode at level 27+ → Raids → Choose party | 2.0.3 update; 2.0.4 part 3 film |
| Daily action cap | Each account can make up to 1,000 saved actions a game day (purchases, sales, listings, schedule and build changes and the like). | 2.0 | Built | Fixture: none; live (dev) with a test player at the cap: "Too many actions today. Try again tomorrow." | — |
| Potions at the Healer | The Healer sells a stamina potion for 20 gold and a health potion for 15 in Shops, under Potions; up to 10 of a kind share one bag slot. | 2.0 | Built | Fixture camp → Inventory and shops › Shops › Potions; click the Healer in camp | — |
| Stamina potion | A stamina potion gives +30 stamina, up to 2 each game day: drink it from its card in Inventory or beside the stamina bar in My gladiator. | 2.0 | Built | Fixture camp → Inventory › a potion tile; My gladiator › the stamina bar | — |
| Health potion in fights | A health potion is drunk by itself in any fight below the share set next to Stance (40% for a new gladiator), restoring 40% of health once a fight, with the drink shown in the replay. | 2.0 | Built | Fixture camp → My gladiator › Worn equipment › Plan a build › next to Stance; a kept fight replay with a potion drink | — |
| Salvage | Salvage unused gear from its card, even account-bound gear: 1, 2 or 3 salvage by item level, plus 1 for uncommon and 2 for rare; salvage cannot be undone. | 2.0 | Built | Fixture camp → Inventory › a gear card › Salvage | — |
| Forge | The Forge, the third section of Inventory and shops, upgrades a weapon with salvage: +1, +2 and +3 cost 2, 4 and 6, each adding damage and staying with the weapon, named on every card, such as Sword +2. | 2.0 | Built | Fixture camp → Inventory and shops › Forge | — |
| Supporter shop | Buy the Supporter Banner for $2.99 or the Camp dog for $3.99 on PayPal’s page. A card works without a PayPal account. | 2.0 | Built | Fixture camp → Inventory and shops › Supporter shop, with both cosmetic cards in view | Supporter shop film |
| +10 bag slots | Buy +10 bag slots for $1.99 or 300 renown, up to 90 slots. | 2.0 | Built | Fixture camp → Inventory and shops › Supporter shop › +10 bag slots, with both prices in view | Supporter shop film |
| Coupons | Redeem giveaway and gift codes in the Supporter shop. Each code works once per account. Since 2.0.2 (8 December) a code can hold any item the shop sells, such as the Winter pass or a skin. | 2.0 | Built | Fixture camp → Inventory and shops › Supporter shop › REDEEM A COUPON | — |
| Showoff card | ✦ Showoff card on every gladiator's card opens a big card with the gladiator's portrait, worn gear, titles and four achievements. | 2.0 | Built | Fixture camp → any gladiator's card › ✦ Showoff card | — |
| Salvage at 4 gold | Salvage sells to merchants for 4 gold instead of 10 (a game message warns a day before). | 1.6 | Live | A merchant sale after the economy switch | 1.6 update |
| A new economy | When 1.6 goes live everyone's gold is cut to a quarter; levels, items, points and renown stay, and shop prices do not change. | 1.6 | Live | Not visual: the patch note says it | 1.6 update |
| Merchants say Shop | Sister Iona, Brutus and Livia talk first; Shop in their speech bubble opens Potions, Weapons or Armor. | 2.0.2 | Live | Fixture camp → click Sister Iona, Brutus or Livia, then Shop | 2.0.2 update |
| Christmas skins | Saturnalia Reveler, Frostbell Legionary and Yule Night Watch cost $2.99 each in December only, come back next December and stay yours once bought. | 2.0.2 | Live | Signed-in Supporter shop › Skins in December; then My gladiator › Worn equipment › Looks | 2.0.2 update |
| Wreath and hood | The Saturnalia Reveler wears a laurel wreath over the hair and the Yule Night Watch a snowy hood; both come off while the gladiator sleeps. Skins change looks only. | 2.0.2 | Live | Fixture camp with a Christmas skin chosen in Looks; then a sleeping gladiator | 2.0.2 update |
| Featured page | The Supporter shop opens on Featured: the Supporter Banner and the limited-time offers with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code. | 2.0.2 | Live | Fixture camp → Inventory and shops › Supporter shop | 2.0.2 update |
| Shop button | A Shop button in the main menu, next to Inventory and shops, opens the Supporter shop. | 2.0.2 | Live | Fixture camp → the main menu, then the Shop button | 2.0.2 update |
| Christmas deer | The Winter Season pass's $4.99 track ends with a Christmas deer at 25 claimed days; it follows the gladiator around the camp, and it is worn under Looks. | 2.0.2 | Live | Fixture camp with `&looks=supporter` (deer) → Worn equipment › Looks | 2.0.2 update |
| Winter pass sold until 1 January | The Winter Season pass is on sale until 1 January and runs until 31 January, with claims until 7 February (extended on 8 December; a pass can now last 28 to 92 days). | 2.0.2 | Live | Signed-in Supporter shop › Featured, with the days left | 2.0.2 update |
| Winter pass title and skin | The $4.99 track also gives the Winter Supporter title at 1 claimed day and the Frostbell Legionary skin at 14; a skin already bought is kept, never doubled. | 2.0.2 | Live | Season pass (test player after the pass is published): Claim reward at 1 and 14 days | 2.0.2 update |
| Daily reward grows with level | Days 1 to 6 give 10 to 20 gold plus 10% a level (40 to 80 gold at level 30). Day 7 is a supply chest: 2 stamina potions, 1 health potion, 3 salvage and 10 renown. | 2.0.2 | Live | Fixture camp → the gift button; to claim, live (dev) mode with a test player | 2.0.2 update |
| Full bag on Day 7 | If the bag is full, the Day 7 supplies that do not fit are sold for their selling price. | 2.0.2 | Live | Live (dev) mode with a test player with a full bag, claiming Day 7 | 2.0.2 update |
| Scroll over the item grid | A mouse wheel or a swipe over the item grid in Inventory and the Shops scrolls the menu again. | 2.0.3 | Live | Inventory or a Shop: wheel or swipe over the grid | 2.0.3 update |
| Potions in one slot | Potions of a kind share one bag slot, up to 999, like salvage; potions you already had joined into one slot per kind. | 2.0.2 | Live | Inventory: one potion slot per kind with its count | 2.0.3 update |
| Sell or salvage several | Sell or salvage several pieces of a stack at once: one Quantity and Max serve both, and you confirm once. | 2.0.2 | Live | Inventory → a stack → Sell or Salvage (Quantity, Max) | 2.0.3 update; 2.0.4 part 3 film |
| Locked gear in Sell | Marketplace › Sell shows your account-bound gear too, greyed with a lock, after the gear you can list; hover a piece to see why. | 2.0.3 | Live | Marketplace › Sell (the locked pieces at the end; hover one) | 2.0.3 update |
| Level 30 armor above level 27 | Summit Shield 9.5, Summit Plate 15 and Crest Boots 5.5 Armor (Common); pieces already owned got the new numbers too. | 2.0.3 | Live | Armor shop or Inventory → a Summit piece next to a level 27 one | 2.0.3 update |
| Sort by Level, rarest first | Sort by Level puts the rarest first within each level: level 30 Rare, Uncommon and Common, then level 27, and so on, in Inventory, the Shops, Buy back and the Marketplace. | 2.0.3 | Live | Inventory and shops → Sort: Level | 2.0.3 update |
| Item card with the buttons on top | Wear, then Sell, Salvage and Discard with what each one gives, right under the item's name, and the numbers below. For a stack, choose how many. On a phone the card opens with the buttons in view. | 2.0.6 | Live | Inventory and shops → tap an item | 2.0.6 film |
| Sounds for gear | Wearing makes a blacksmith, wood or plate sound; taking off, selling, salvaging and discarding have their own. | 2.0.6 | Live | Sound effects on → Inventory → Wear a sword, an axe, then armor | 2.0.6 film |
| Cats, an owl and coats | Supporter shop › Pets: the winged cat, the tabby cat and the owl, $3.99 each (the owl flies where the others walk and lands when its owner stops), and 30 coats at $1.99 each, five for each of the six pets. A coat needs its pet ("Needs the Winged cat"), from a code too. Yours to keep; looks only. | 2.0.7 | Live | Live (dev) mode (the browser spec's live transport) → Inventory and shops › Supporter shop › Pets | 2.0.7 film |
| Marketplace history | Your listings of the last 90 days: sold (price, and what you got after the fee), cancelled or expired. Buyers are not shown. | 2.0.9 | Live | Marketplace → History | 2.0.9 film |
| One time on every look | Looks bought once, such as pets, coats and weapon skins, say one time after the price. Dyes do not. | 2.0.9 | Live | Supporter shop → Pets or Weapon skins | 2.0.9 film |

### Messages and notifications

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| While you were away | Return to camp after 30 minutes away to see your gladiator's XP, level, rewards, results, titles, and missed activities. Got it marks the summarized notifications as seen, along with any older ones, so the Messages count drops. | 1.9 | Built | Fixture camp with `?mode=fixture&as=away`, or add `&day=small` for one expedition | — |
| Messages | A button beside your name, with a count, where patch notes and news from the game arrive. | 1.3 | Live | Fixture camp: the button beside your name | Messages update; Too Tiny (a drawn copy) |
| Notifications | See what your training, expeditions, Arena fights and tournaments earned: XP, level-ups, gear and gold. | 1.3 | Live | Messages → Notifications | Messages update (named as coming in Looks update) |
| Patch numbers | The menu under your name shows the patch you play, each patch note shows its number, and Patch history lists what every patch added. | 1.4 | Live | The chip menu: tap or click your name for "Patch 1.4" and Patch history ›; a patch note's number opens the history at that patch | — |
| New patch notice | When a new patch is out, an open game says so, and Reload brings it in. | 1.4 | Live | Needs a server ahead of the game: in the test camp call `setLatestPatch` with a version strictly above the current client `PATCH` (increment its major number), then focus the window; the notice shows under your name | — |
| Watch from Notifications | Arena and tournament results get ▶ Watch, and expeditions ▶ Watch the trip. | 1.5 | Live | Messages → Notifications → Watch; Back returns to the Notifications tab | — |
| Feedback | Send the team a bug report, an idea, a balance note or anything else from the game: Messages → Send feedback, or Settings → Help. Up to 5 a game day, with optional game details (patch, screen, device, window size, send time). My feedback shows each one as Sent, Read or Answered, and the team's answer arrives as a green "Team reply" message. | 1.9 | Built | Live game, signed in: Messages → Send feedback (the fixture preview has no feedback) | — |
| Party bar | A gold bar in the camp for a party invite: who, where and when, with Open invite and Later. The same bar says when someone joins or leaves your party, or when the leader cancels it. Invites stay under Messages › Invitations. | 2.0.6 | Live | Two test players: one invites the other to a dungeon | 2.0.6 film |
| A gift waits for the new slot | A gift claimed in the minute a new slot starts waits a moment and then adds itself. | 2.0.6 | Live | Claim a gift just after a slot starts | 2.0.6 film |
| Escalate | Write back on an answered report, up to 3 times, without using the 5 feedback a day; the team answers each one. | 2.0.9 | Live | Messages → My feedback → an answered report | 2.0.9 film |
| Invitations counted once | Friend, spar, party and raid invites count in Messages only. Notifications still lists them under Social. The Player messages filter is gone. | 2.0.9 | Live | Messages → Invitations | 2.0.9 film |

### Players and community

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Gladiators and profiles | See every gladiator, open its profile, and Find or Follow it in the camp. | 1.0 | Live | Gladiators | — |
| Visitors welcome | Anyone can watch the camp and the public menus without signing in. | 1.0 | Live | `/game/?mode=fixture&as=visitor` | — |
| New arrivals | Everyone sees a banner when a gladiator arrives; Find goes to the gate, and newcomers come first in the Gladiators list with a NEW tag. | 1.4 | Live | Fixture camp (it always shows a banner) → Find | — |
| Players count | The Gladiators list shows how many players there are and where they are now. | 1.4 | Live | Fixture camp → Gladiators, the line on top | — |
| Richer profile card | Click a gladiator's name to open a bigger card: their look, class bonuses, attributes, stats, gear with level and rarity, Arena record and days in camp. | 1.4 | Live | Fixture camp → Gladiators → a name (Lucilla has a sample build); a click on a gladiator in the camp opens it too | — |
| Profile stat hints | Attack speed has a clear label, and each combat stat or attribute explains what it does when hovered, focused, or tapped. | 1.8.1 | Live | Fixture camp → Gladiators → Lucilla → Attack speed or Agility | — |
| Game Info | Read the Wiki and upcoming patch plans from the camp. A Wiki topic with a video shows a guide card that opens it on YouTube; the others say the guide is coming soon. The owner can edit and publish both tabs, and add a guide link and length to each Wiki topic. | 1.9 | Built | Camp → Game Info → Wiki or Future Updates | — |
| Camp Life playlist | Watch the Camp Life comedy series on YouTube from either Game Info tab. | 1.9.3 | Built | Camp → Game Info → Watch Camp Life on YouTube | — |
| Arena banner on the profile | A bought Arena banner shows on your profile card. | 1.6 | Live | Fixture camp → Gladiators → Aster (she owns it): the 🚩 Arena banner pill under her name; Inventory → Armorer: the shop's banner lines | 1.6 update |
| Bot gladiators | A named team of bot gladiators fills dungeon seats and lives in the camp. | 1.8 | Planned 1.8 | Being designed | — |
| Add friend everywhere | Add friend is on every gladiator's card wherever it opens: the camp, the Arena or the Marketplace. | 2.0.2 | Live | Fixture camp → any gladiator's card; Arena and Marketplace cards | 2.0.2 update |
| Friend request note | A new friend request shows a short note with the sender's name. | 2.0.2 | Live | Live (dev) mode with two test players: send a request, watch the other tab | 2.0.2 update |
| Friends button | My gladiator has a Friends button for your friends and requests. | 2.0.2 | Live | Fixture camp → My gladiator › Friends | 2.0.2 update |
| Showoff card at level 30 | A level 30 gladiator's Showoff card shows the whole worn build again (it showed no gear). | 2.0.2 | Live | A level 30 gladiator's Showoff card | 2.0.3 update |
| Report a pet's words | Report, on somebody else's pet in camp or on a trip, asks once ("Report Mochi's words to the crew?") and says "Thanks. The crew will take a look." Five reports per game day. The crew removes words that don't fit; the owner gets a message and can write new ones. | 2.0.7 | Live | Signed-in live (dev) camp → somebody else's pet → Report | 2.0.7 film |
| A bigger pet on the Showoff card | The pet on the Showoff card is drawn bigger, on a computer and on a phone. | 2.0.9 | Live | A profile card → Showoff card | 2.0.9 film |

### Titles

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Titles to earn | 31 titles for expeditions won, Trainings, Arena wins, tournaments, season places, gear ever owned, gold earned and a few special ones; a gladiator wears one beside its name. | 1.7 | Live | The server counts and grants them; My gladiator → the Title button → "Choose your title" → All · 31 lists every title by family, the earned ones (✓ Earned) to wear and the locked ones with how close you are ("34 of 50") | — |
| Your history counts | Everything done before 1.7 counts: a notice in Notifications lists the titles a gladiator's history earned. | 1.7 | Live | The server counts history at the release; Messages → Notifications: the card "Titles from your history" with "Patch 1.7 counted everything you have done since you joined.", the earned titles as gold chips (the worn one first, filled), "Choose a title" (opens the picker on My gladiator) and "You now wear Founder."; it counts on the Messages badge and in "Latest 4 results and 1 title notice · 3 new" | — |
| Founder | Every gladiator made in Season 1 (it ends on 22 Nov 2026) is a Founder; nobody gets it again. | 1.7 | Live | The server grants it (at creation, and to Season 1's gladiators by the release back-fill); it shows with the name in the camp, the Gladiators list and on the profile card | — |
| Choose your title | A Title button on My gladiator opens "Choose your title": one title or none, free, any time; locked titles show how close you are. | 1.7 | Live | My gladiator: the Title button beside the name (TITLE, the worn title, ›) opens the picker: the preview shows the choice in the camp and in menus, Earned · {n} or All · 31, No title first; pick one, Wear title, and "You now wear {name}." shows under the name. On a phone it fills the screen with Wear title and Cancel pinned at the foot | — |
| Your title with your name | A gold line over the name in the camp, and the title in the Gladiators list, on the profile card, in Arena bouts and replays, and in tournament brackets. | 1.7 | Live | In the camp: zoom in (2 or more) and a gold italic line stands over each name; the selected or followed gladiator's shows from zoom 1.4; also the Gladiators list and the profile card; the Arena card's header and its Opponent row, the replay header (under each fighter's name; an NPC has none) and each fighter in a tournament bracket's bout cells show the title too | — |
| New-title notices | New titles arrive in Notifications; one earned by a result shows inside that result, with Wear. | 1.7 | Live | Messages → Notifications: a result that earned a title (an expedition that was the 10th won) has a gold line "New title: Wanderer · 10 expeditions won" with Wear; press it and it reads "Worn ✓" (the Title button agrees). A title earned elsewhere (a season place, a shop) is its own card, "New title: {name}" or "New titles"; each counts on the Messages badge | — |
| Titles on the card | The profile card counts the titles a gladiator has earned. | 1.7 | Live | A gladiator's profile card: RECORD → Titles, "{n} earned" or "None yet"; the worn title also shows under the name there and in the Gladiators list | — |
| Hand-given titles | The Game Master can give a special title to a gladiator (Game Master, High Ground); only its holder sees it in the picker, and it arrives in Notifications with Wear. | 1.7.1 | Live | Messages → Notifications: a card "New title: Game Master" with its rule line ("The game's Game Master") and Wear. My gladiator → Title → "Choose your title": the holder's All · 32 lists it under Special and Earned counts it; everyone else still sees All · 31 and no such title. No patch note is shown | — |
| Wear title from the Season pass | A claimed title in the Season pass, such as Winter Supporter, has a Wear title button that opens the title picker. | 2.0.3 | Live | Season pass → a claimed title → Wear title | 2.0.3 update |

### Settings and accessibility

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Desktop and phone | On a desktop the menus slide in from the left edge; on a phone, ☰ opens each menu as a sheet from the bottom. | 1.0 | Live | Any menu; phone width for ☰ | — |
| Menus | Menus are smaller and scroll by default. Switch between one scrolling list and pages, and between Small, Medium and Large menus, from the two buttons at the top of any menu or in Settings. | 2.0 | Built | Any menu or Settings | — |
| Wider menus | Choose Wide in Settings on a large screen for more items per page and more room for cards. | 2.0 | Built | Settings › Menu width, then Inventory and shops, My gladiator or Marketplace | — |
| Keyboard and reduced motion | Every camp action also works from the keyboard through the menus, everything has screen-reader names, and reduced motion turns off the sliding. | 1.0 | Live | Hard to film | — |
| Clearer busy buttons | While a button sends its command, it dims and keeps the keyboard focus, and pressing it again does nothing. | 1.2.1 | Live | Wear, Buy or Queue build (test player) | — |
| 12- or 24-hour clock | Choose a 12-hour or 24-hour clock in the menu under your name; every time in the game follows it. | 1.4 | Live | Menu under your name → Clock; watch the times in Results change | — |
| Phone status bar | On a phone, tap your name to see stamina, gold, renown and the time to the next slot. | 1.4 | Live | Fixture camp at phone width → tap your name | — |
| Critical damage and Arena lines | My gladiator and the gladiator card list Critical damage (+50%) after Critical. Where renown gear counts 10% more in the Arena, a dim "Arena" line under Armor (and Damage, for a renown weapon) gives the Arena figure; on My gladiator the tooltip names both contexts. | 1.9 | Built | My gladiator → Stats (wear renown armor): the Arena line under Armor; hover Armor for both contexts; open a gladiator card for the same rows | — |
| Names and titles | Settings → Names and titles: Off, When zoomed in (as before) or Always, for names and for titles; names that overlap fade behind the nearer one. Saved in this browser, phones too. | 1.9 | Built | Fixture camp → Settings (the gear) → Names: Always, then zoom out: every name, at its zoom-1 size; hover a faded name to bring it back | — |
| Sleeping without armor | Asleep in bed, a gladiator takes off its armor, hood and helmet and its hair shows; it puts them back on when it gets up. Sitting and eating keep the gear. Camp beds, the whole-trip replay's Resting chapter and the expedition camp's night (sit, then sleep, repeating) all do it; the gladiator's sprites are only hidden and shown, never rebuilt. | 1.9 | Built | Fixture camp: a gladiator asleep on a bed shows its clothes and hair only; the same gladiator awake wears its armor (helmet over the hair) | — |
| Menus with Back and Next | Long menus show one page at a time instead of a long scroll: "‹ Back · Page 2 of 8 · Next ›" pinned to the menu's bottom edge (left, right or bottom), circles that jump straight to a page (hover, focus or tap shows "Page 3 of 8"; on a phone press, hold and slide along them), Show: Fit (7), 10, 25 or 50 rows a page (saved in this browser), PageDown and PageUp. The filter stays on top and typing goes back to page 1. The phone sheet opens tall for these menus. Grids page whole rows, and on a phone the chosen item's card opens over the grid. My gladiator opens as five named sections (Overview, Level and stamina, Attributes and stats, Worn equipment, History); Inventory and shops as two. | 1.9 | Built | Fixture camp → Gladiators → Next, the circles, Show: 25; phone: hold a circle and slide | — |
| New title mark | A title you just earned carries a small New mark in the titles menu until you have seen it. Titles you already had are not marked. | 1.9 | Built | Live (dev) mode with a test player, not the fixture camp (a device's first open counts every title held as seen, so the fixture shows no New): open My gladiator → Title once, earn a title (for example the 10th expedition won), open it again: the new title shows New; close and reopen, the mark is gone | — |
| Watch any tournament | Open any league's tournament and watch its bouts, even when your gladiator is not in it. It opens on your own league, marked "(yours)". | 1.9 | Built | Live (dev) mode with a test player, not the fixture camp (the fixture preview has no league buttons): Tournaments → the League buttons above the bracket, your own marked "(yours)" → pick another league | — |
| Replay keys | Space or K plays and pauses, the arrows skip 5 s, N and P change bout, F the speed, R restarts. | 1.5 | Live | Open a replay and use its keys | — |
| Phone menus: half or full screen | Settings › Menu › Menus open on a phone. The choice and the size S, M or L stay after you close a menu. | 2.0.6 | Live | Phone: Settings › Menu › Menus open | 2.0.6 film |
| Menu sounds | Each kind of menu control has its own sound: buttons, tabs, radio choices, switches, opening and closing, confirm, cancel and the plus and minus steppers. They follow Settings › Sound › Sound effects, and sound starts off. | 2.0.8 | Live | Sound on → open a menu, change tabs, flip a switch in Settings, close it | 2.0.8 film |
| Text size everywhere | Messages and Game Info follow the size S, M or L you pick. | 2.0.6 | Live | Settings › Menu → L, then Messages and Game Info | 2.0.6 film |

### Under the hood

| Feature | What players get | Patch | Status | How to film it | Shown in video |
| --- | --- | --- | --- | --- | --- |
| Nothing shown early | Fights and expedition stages appear at their time, so nobody sees a result before it happens. | 1.0 | Live | Not visual | — |
| Clear refusals | A build the server refuses says why and reloads your gear; the schedule drops an old note when the day changes. | 1.2 | Live | Not visual | — |

### Ideas, not in a patch yet (don't film or promise)

- A rotating schedule: a routine of several different days that repeats.
- Undo a purchase you just made.
- How many you already own, beside each market and shop item.
- Friend parties and invites for dungeons (after 1.8).
- A renown skins shop: colours and dyes for clothes and weapons. Patch number open. *Built for 2.0.4 (17 Dec): dyes for armor and weapons (200 renown or $0.99) and weapon skins; see Your gladiator.*
- New gear with level and attribute requirements (a later patch).
- The Deep: a weekly solo delve from level 15 (after the dungeons).
- A summoner class, with spirits or animal spirits.
- Respec as a paid option (the gray Respec button since 1.3.1).

## Best moments to film

1. **The whole-trip replay** (1.4). Expedition page, `<Woodland trip>`, `&play=trip`, then ▶: a whole trip in about a
   minute and a quarter; ⏭ jumps chapter to chapter for a short cut.
2. **A fight up close** (1.0). Replay page, `<Aster vs Varro>`: health bars and every blow; `<Tie-break bout>` for a finish
   decided by a tie-break.
3. **The camp at night** (1.0). The live game in an evening part: blue light and lit torches; pan slowly across the camp.
4. **The new search** (1.4). Expedition page, `<Woodland trip>`, `&minute=10`: the gladiator crouches, shades its eyes and
   looks around; hold about 15 s for one whole search.
5. **Bigger beds** (1.3). Gladiators asleep on the cots while they Rest; Punchy's story is ready-made (Too Tiny).
6. **Look creation** (1.2). The creation dialog: press Random look a few times and watch the live preview change.
7. **A monster waits, then the fight** (1.1). Expedition page, `<Woodland trip>`, `&minute=18`: the named creature waits
   at its spot, and the fight starts at minute 20.
8. **An Arena bout in the camp ring** (1.0). Minute 60 of an evening part (for example 19:40 UTC): the bout plays live
   in the ring and lasts 12 to 23 s.
9. **A new arrival** (1.4). Fixture camp: the NEW ARRIVAL banner, then Find moves the camera to the newcomer at the gate.
10. **LIVE on the trail** (1.4). Expedition page, `<Woodland trip>`, `&minute=30`: the red LIVE badge and the named marks,
    then ⏪ Watch from the start.
