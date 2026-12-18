// Review data from tests/fixtures/arena-build.ts, battles/pvp.json, arena and patches,
// the camp roster capture, and the same docs/game-info drafts as ?mode=fixture&info=draft.
;(() => {
  const replay=[
    {"names":["Aster","Cassia"],"start":[[134,8,6,935],[110,3,6,923]],"duration":16614,"winner":1,"events":[[923,1,0,134],[935,0,0,110],[1846,1,8,126],[1870,0,9,101],[2769,1,8,118],[2805,0,9,92],[3692,1,8,110],[3740,0,0,92],[4615,1,8,102],[4675,0,9,83],[5538,1,12,90],[5610,0,0,83],[6461,1,0,90],[6545,0,14,69],[7384,1,8,82],[7480,0,14,55],[8307,1,8,74],[8415,0,0,55],[9230,1,8,66],[9350,0,0,55],[10153,1,8,58],[10285,0,9,46],[11076,1,8,50],[11220,0,9,37],[11999,1,8,42],[12155,0,9,28],[12922,1,8,34],[13090,0,0,28],[13845,1,8,26],[14025,0,9,19],[14768,1,8,18],[14960,0,9,10],[15691,1,8,10],[15895,0,0,10],[16614,1,12,0]]},
    {"names":["Aster","Varro"],"start":[[134,8,6,935],[130,7,7,1132]],"duration":20570,"winner":0,"events":[[935,0,9,121],[1132,1,10,124],[1870,0,0,121],[2264,1,10,114],[2805,0,9,112],[3396,1,10,104],[3740,0,9,103],[4528,1,10,94],[4675,0,0,103],[5610,0,0,103],[5660,1,0,94],[6545,0,9,94],[6792,1,0,94],[7480,0,0,94],[7924,1,10,84],[8415,0,9,85],[9056,1,10,74],[9350,0,0,85],[10188,1,10,64],[10285,0,9,76],[11220,0,9,67],[11320,1,0,64],[12155,0,0,67],[12452,1,10,54],[13090,0,9,58],[13584,1,10,44],[14025,0,9,49],[14716,1,10,34],[14960,0,9,40],[15848,1,0,34],[15895,0,13,27],[16830,0,0,27],[16980,1,10,24],[17765,0,9,18],[18112,1,10,14],[18700,0,0,18],[19244,1,10,4],[19635,0,9,9],[20376,1,0,4],[20570,0,9,0]]},
    {"names":["Aster","Iron Warden"],"start":[[134,8,6,935],[113,8,6,935]],"duration":14025,"winner":0,"events":[[935,0,8,105],[935,1,0,134],[1870,0,8,97],[1870,1,7,127],[2805,0,8,89],[2805,1,7,120],[3740,0,0,89],[3740,1,7,113],[4675,0,8,81],[4675,1,7,106],[5610,0,8,73],[5610,1,0,106],[6545,0,8,65],[6545,1,7,99],[7480,0,8,57],[7480,1,0,99],[8415,0,13,44],[8415,1,7,92],[9350,0,8,36],[9350,1,7,85],[10285,0,8,28],[10285,1,0,85],[11220,0,0,28],[11220,1,7,78],[12155,0,8,20],[12155,1,0,78],[13090,0,13,7],[13090,1,7,71],[14025,0,8,0],[14025,1,7,64]]}
  ]
  const patches=[
    ["1.4","Watch your expedition, class bonuses and a clock setting",["Watch your expedition: while your gladiator is away, a button at the bottom of the camp shows where it is and opens the live view.","My gladiator shows your class's bonuses and its suggested split of points.","Clock: choose a 12-hour or 24-hour clock in the menu under your name. Every time in the game follows it on this device.","Patch numbers: the menu under your name shows the patch you are playing, each patch note shows its number, and Patch history lists what every patch added."]],
    ["1.3.1","Phone attribute points",["Each attribute has +1 and +5 buttons when you create a gladiator or plan a build, on their own line on a phone.","Tap a points number and type: what you type replaces it. A number above what you have left is corrected when you leave the box, and the game says why.","The build step has no minus: points in a build that has taken effect are permanent. A gray Respec button says it is coming later as a paid option."]],
    ["1.3","Messages, gold, fixed builds and bigger beds",["Messages: a button beside your name, with a count, where patch notes and news from the game arrive.","Notifications: what your training, expeditions, Arena fights and tournaments earned, with XP, level-ups, gear and gold.","Change your gladiator's look from the look patch note, free and as often as you like for now.","Money is now called gold everywhere. Your amount is unchanged.","When you level up, the build shows how many points are left. Saved points and your class are fixed; your stance can still change.","The beds in the camp are bigger, so a gladiator fits on one. Punchy asked for it."]],
    ["1.2.1","Clearer busy buttons",["While a build, market, inventory or shop button sends its command, it dims and keeps the keyboard focus, and pressing it again does nothing."]],
    ["1.2","Choose your gladiator's look",["Choose a look when you create a gladiator: a male or female body; short, long, ponytail or bald hair; skin, hair and clothes colours; a Random look and a live preview.","Every gladiator is drawn in its own look in the camp, on expeditions and in replays. Gladiators made before keep the original look.","A build the server refuses says why and reloads your gear, and the schedule drops an old saved note when the day changes in the background."]],
    ["1.1","Evening Arena, waiting monsters, clearer menus",["Arena runs in the evening part of the day only. Wednesday and Saturday tournaments start in the evening too, at 18:40 UTC.","Plan the whole day and save it once. The schedule says which part is running now.","Market sales pay a fee of at least 1 gold, and the lowest price is 2 gold.","Character creation says how many points are left and each attribute's cap.","My gladiator shows the gear you wear, and the inventory swaps it with Wear. A shield comes back when a one-handed weapon replaces a two-handed one.","On an expedition, each monster waits at its spot, named over its head, until its fight."]],
    ["1.0","Public launch",["Sign in with Google and create one gladiator: a name, a class (Berserker, Guardian or Duelist) and starting attribute points.","A shared camp where every gladiator lives out its day, with a camera you can move, on a desktop or a phone. Visitors can watch without signing in.","A day of three 80-minute parts (morning, afternoon and evening) that repeats until you change it: Training, Expedition, Arena or Rest.","Stamina: each activity spends it, a Rest refills it, and a part you cannot afford becomes a Rest.","Training earns attribute points for your build: five attributes, a fighting stance and gear in five slots.","Expeditions to the Woodland Path, the Ruined Outpost and the Mountain Pass earn XP, levels, gold and gear. Watch a trip live and replay its fights.","Automatic Arena fights in strength leagues, with a rating, renown and a replay of every bout.","Tournaments on Wednesdays and Saturdays, and four-week seasons with prestige awards.","Shops, a player market at fixed prices, and an inventory.","Results, the Gladiators list and every gladiator's profile."]]
  ]
  const roster={
    "Aster":["guardian",["weapon-sword","offhand-shield","head-helmet","armor-light"],"bronze",1,1015,412,2,1],
    "Varro":["berserker",["weapon-spear","head-hood","armor-heavy"],"bronze",3,1027,455,6,3],
    "Cassia":["duelist",["weapon-sword","head-hood","armor-light"],"bronze",2,1003,398,4,4],
    "Severus":["guardian",["weapon-sword","offhand-shield","head-helmet","armor-light"],"bronze",4,1085,430,8,2],
    "Bellator":["berserker",["weapon-axe","armor-light"],"bronze",2,1021,401,3,2],
    "Corvina":["duelist",["weapon-sword","offhand-shield","head-hood"],"bronze",2,988,377,2,3],
    "Faustina":["duelist",["weapon-sword"],"bronze",1,1000,344,1,1],
    "Gallus":["duelist",["weapon-sword"],"bronze",1,1000,344,0,0],
    "Lucilla":["guardian",["weapon-spear","head-helmet","armor-heavy"],"silver",6,1040,610,7,4],
    "Marcellus":["berserker",["weapon-axe","offhand-shield","armor-light"],"silver",5,1012,584,5,5],
    "Nerva":["duelist",["weapon-bow","head-hood","armor-light"],"bronze",3,1031,420,5,2],
    "Titus":["guardian",["weapon-sword","offhand-shield","armor-heavy"],"bronze",3,979,409,2,5],
    "Aurelia":["duelist",["weapon-spear","armor-light"],"bronze",2,1016,392,3,1],
    "Decimus":["berserker",["weapon-axe","head-helmet","armor-heavy"],"bronze",4,994,446,4,5],
    "Valeria":["guardian",["weapon-sword","head-helmet","armor-light"],"gold",9,1120,905,11,3],
    "Cato":["berserker",["weapon-bow","head-hood"],"bronze",2,970,366,1,4],
    "Ardea":["duelist",["weapon-sword","offhand-shield"],"bronze",1,1000,351,0,0]
  }
  const wiki=[
    ["Start in camp","Sign in with Google to create one gladiator. Every gladiator made from 9 December 2026 on gets a welcome gift once: 3 Health potions, 3 Stamina potions and 100 gold. A Welcome gift card opens in the camp; press Claim gift and it goes straight to your bag. Later or × closes it until your next visit. If your bag is full, press Open bag, make room, then claim again: the gift keeps waiting. Choose a name, a look, a class, and starting attributes. You can move the camp camera and open a gladiator’s profile by selecting their character or name. Visitors can explore the camp without signing in.","1:10"],
    ["Your daily schedule","Open Schedule, choose one activity for morning, afternoon, and evening, and save the whole day. Each slot lasts 80 minutes, so a game day takes four hours.\n Your schedule repeats while you’re away. Edits apply to slots that haven’t started. Dungeons run in the afternoon and Arena bouts run in the evening.\n\nAt level 5, open Schedule › Rotation › Create rotation to plan three game days. Day 1 follows Day 3. A new rotation starts next game morning. The tab of the plan your gladiator follows, Regular schedule or Rotation, says In use. To switch, open the other tab and press Use rotation or Use Regular schedule: the switch starts next game morning, and your rotation starts again at Day 1. Rotation edits also take effect next game morning. In Day plans, choose Change once for an upcoming slot today or in the next three game days, then Save this change. Each slot says where it comes from. To clear a change, pick the button that names its plan, such as Use Regular schedule or Use Rotation day 2. Bookings for The Deep, dungeon parties and raids take priority.\n\nIn Day plans, the next afternoon's card offers The Deep (level 15), Raids (level 27) and The Cinder Aerie (level 30). A locked one shows the level you need.\n","1:02"],
    ["Stamina and Rest","Activities use stamina. Rest restores it, and Schedule shows the expected recovery. If your gladiator cannot afford an activity, that slot becomes Rest. Heavy gear can raise stamina costs and make your gladiator less effective in combat. Check your load and capacity before planning a busy day.","0:54"],
    ["Training and leveling","Training earns attribute points up to your level’s Training limit. Two Training sessions count per game day; a third becomes Rest.\r Expeditions and dungeons award XP, which raises your level and unlocks harder content and more gear. Spend earned points in My gladiator → Worn equipment → Plan a build, or use Spend points in Attributes and stats.\n\nThe XP bar sits under Stamina in My gladiator, with a thin XP line in the corner chip. A lighter segment shows an upper estimate (“up to”) of what your next expedition could add, and says if it can level you up. The hint uses your scheduled expedition, or the best one available.\r\n\nLevel 30 is the cap. Training still earns base attribute points until you have 140. Class and gear bonuses are added separately. See Base points under Level and stamina in My gladiator.","0:59"],
    ["Classes and attributes","Berserkers favor Strength, Guardians favor Vitality and Endurance, and Duelists favor Agility and Precision. Any class can use any weapon it meets the requirements for.\n\nStrength increases damage. Agility shortens the time between attacks and makes you harder to hit. Vitality raises maximum health. Endurance increases maximum stamina and gear capacity. Precision increases your chances to hit and to land a critical hit, and critical damage. Your class and the points in an active build are fixed.\n\nIf your gladiator was created before 2.0, open My gladiator › Worn equipment › Plan a build and choose Use free reset (once). Place your points again and keep your class. The reset is spent when the build takes effect. Cancel before then to save it for later.\n\nIn My gladiator, hover, focus or tap an attribute or stat to read what it means and what changes it.\r\n\nFind PvE build tip beside your points and Gear tip in PvE roles. Check Preparation in the afternoon Schedule for survival tips, health potions and when your gladiator will drink one.","1:00"],
    ["Combat, dodge, and critical hits","Fights play automatically using your build. Offensive stance deals and takes more damage, Defensive deals and takes less, and Balanced has no adjustment.\r\n\nAttack speed is the time between attacks. Your weapon sets it, Agility shortens it and overload slows it. Precision and the defender's Agility affect accuracy. Critical chance is 2% per landed hit, plus 0.15 percentage points per Precision, up to 20%. Critical damage starts at 1.5 times normal, plus 0.01 per Precision, up to double.\n\nIn the Arena and tournaments, health is 123 + 3.25 per Vitality. Each weapon has its own damage, speed and guard. Try Spear or Bow for a two-handed build. Renown Armor counts 10% more and a renown weapon adds 1.25 percentage points to your chance to hit. Look for Arena under your stats and In the Arena on weapon cards. In expeditions and dungeons, health is 50 + 10 per Vitality.\n\nIn Plan a build, find Class and battle plan. Choose Stance, Health potion and Target priority, then press Queue build for the next slot. Target priority works in dungeon fights with several enemies. Pick Lowest health, Hardest hitter or Fastest attacker.","0:47"],
    ["Gear and builds","Equip a weapon, off-hand item, headgear, body armor, and footwear. A two-handed weapon uses both hands. Select an item tile in Inventory and shops to check its details or use Wear. In My gladiator, hover, focus or tap equipment for its stats and weight, or use Plan a build to inspect replacement gear.\r The pending build shows when changes take effect. Raise Endurance or wear lighter gear if you are over capacity.\n\nIdentical items you are not using show as one tile with a count, such as x3. Each item is still its own copy: Wear and Discard work on one at a time. Type in the search box to find an item by name, and use Sort to order items, for example by level or name. The arrow beside Sort turns the list around, for example lowest Damage first or names from Z to A. Each sort starts in its usual order.\n\nOpen a Worn equipment slot in My gladiator. Point at, focus or tap a tile to see its name, rarity and level above Worn (or Next) and New.\n\nShops sell gear at levels 1, 5 and 10. Find account-bound weapons and Armor at levels 15 to 30 in the new expeditions, dungeons, The Deep and raid or dragon chests. Bows and spears at these levels deal more damage in PvE.","1:00"],
    ["PvE roles","At level 3, open My gladiator › Overview › PvE roles. Choose Tank, Summoner, Buffer, Ranger or No role. Choose an ability and earn role XP to unlock a second at role level 3. Choose Use worn gear or Set PvE gear and pick separate gear and a stance. Press Save role for your next departure. Worn gear sets entry stamina. Ranger abilities need a bow. Roles and Ember, Frost and Storm damage and resistance are for expeditions, dungeons, The Deep and raids.",""],
    ["Potions","The Healer sells a stamina potion for 20 gold and a health potion for 15. Click the Healer to open Potions in Shops. Potions of a kind share one bag slot, up to 999.\n\nA stamina potion restores 30 stamina, up to your maximum. Drink one from its Inventory card or beside the stamina bar in My gladiator. You can drink two each game day.\n\nIn Plan a build beside Stance, set Health potion to Never drink one, Below 25% health, Below 40% health or Below 60% health. The default is 40%. The setting applies from the next slot. If you have a potion, your gladiator drinks one automatically below that threshold. It restores 40% of maximum health, once per fight. Replays show the drink. Potions a fight may use are set aside from the cutoff until it ends. Arena bouts get theirs in order. You can sell or discard the potions left free.",""],
    ["Salvage and the forge","Choose Salvage on the Inventory card of unused gear, even gear bound to your account. Level 1 gives 1 salvage, level 5 gives 2 and level 10 or higher gives 3. Uncommon adds 1 and rare adds 2. Renown gear gives the base amount. Check the amount before you confirm. Salvage is final. Salvaging an upgraded weapon returns the salvage its upgrades cost as well.\n\nOpen Forge in Inventory and shops and pick a weapon. Each step adds damage. Upgrades to +1, +2 and +3 cost 2, 4 and 6 salvage. The card shows the damage before and after. An upgrade stays on the weapon when worn, sold or listed. A worn weapon uses it from your next fight.",""],
    ["Expeditions and rewards","Pick an Expedition in Schedule. A successful Woodland Path run (level 1) pays 30 XP and 4 gold. Ruined Outpost (level 5) pays 75 XP and 10 gold. Mountain Pass (level 10) pays 150 XP and 18 gold. A successful run can also bring back salvage and gear. A defeat ends the trip without expedition rewards. Use the camp button to watch a trip live or replay it from the start.\n\nSchedule shows how much XP an expedition can pay. Explore four new maps. Slatewater Ford opens at level 15 (up to 300 XP), Cinderstep Pass at 20 (500 XP), Stormglass Ridge at 25 (750 XP) and Sunbreak Summit at 30 (950 XP).","0:47"],
    ["Party dungeons","Choose Dungeon in the afternoon for 40 base stamina. Wolf Den opens at level 3, Raider Stronghold at 7 and Troll Hall at 12. Explore new maps at Siltgate Cistern (17), Ashvault Foundry (22) and Skychain Bastion (27). In the new dungeons, Party challenge needs at least two players and gives less recovery but better boss loot. With fewer players, the run uses Standard. Automatic parties take up to three players, then eligible bots or hired fighters.\n\nHealth carries through three rooms and a boss. Bosses fight longer, pay more and gain health based on the party's Armor. Hired fighters are stronger. You earn rewards for fights you joined and won with the party. Beat the boss for a chest. Easier dungeons can pay less at higher levels. Watch live or replay from Results.\n\nTroll Hall hits hard: bring medium or heavy armor.\n\nIn Schedule, pick a dungeon and press Choose party to invite friends. An accepted Dungeon invite books one afternoon. A hired fighter fills the third seat for a pair. Automatic grouping is still available.\n\nWin a dungeon on Normal to unlock Hard for that dungeon. Select Hard under Difficulty. Bosses are tougher and change how they attack. Your first Hard dungeon boss win each week can drop higher-rarity gear when you qualify for full rewards. A Hard Party challenge with one player falls back to Standard on Hard.","0:56"],
    ["The Deep","In Schedule, press Plan The Deep to book one afternoon. This solo delve has its own map and costs 45 base stamina. Depths 15, 20, 25 and 30 open at matching levels. Normal and Hard share one weekly attempt, reset Monday at 00:00 UTC. If you rest instead, you keep your attempt. Use Watch live to follow the delve.\n\nWin a depth on Normal to unlock Hard for that depth. In The Deep on Hard, the boss grows stronger as the fight goes on and hits harder more often below half Health. A Hard win can drop higher-rarity gear.",""],
    ["Raids and the dragon","At level 27, open Raids under the afternoon in Schedule. Choose solo or Choose party for Ironwake Redoubt. Cross its map in five fights over one afternoon and evening for 60 base stamina paid once. A hired fighter joins a pair. You get up to two starts across Solo and Party each week. A full clear opens your chest and ends your raid week. The limit resets Monday at 00:00 UTC.\n\nTo bring friends to The Cinder Aerie or Ironwake Redoubt, press Choose party, press Add beside each friend, then Confirm trip. The party window, the raid page and Schedule's afternoon card then say Booked. If no friend has accepted when the afternoon starts, you rest instead and no stamina is used.\n\nThe Cinder Aerie is a level 30 dungeon with its own map. Bring at least one other level 30 player. It takes one afternoon and 40 base stamina. Veyr is weak to Frost. Choose Standard or Party challenge. You can open one boss chest a week and still help friends afterward.\n\nAt level 27, open Save Prince Tavin and press Read the note. Clear Skychain Bastion, then defeat Veyr with a party at level 30. Friends can join the fight without the quest. Press Meet Tavin at camp to earn Aerie rescuer and Tavin's signal lantern for your home.",""],
    ["Arena and renown","Choose Arena in the evening for three bouts with different foes in your league. The evening costs 25 base stamina. Bouts reveal at minute 60 and rewards arrive at minute 80. Player wins earn 5 renown and losses earn 1, with smaller rating steps than in tournaments. NPCs and Ludus Nimbus bots pay less and leave your rating alone. Find replays in Arena or Results › My bouts.\n\nThe leagues are Bronze, Silver, Gold, Platinum, Diamond and Champion. See Standings › How leagues work for point thresholds. At season end, up to the lowest 10% of eligible gladiators by win rate can drop one league. This applies above Bronze with at least 20 active gladiators and 10 eligible. You qualify after 60 regular Arena bouts against players. A promotion protects you that season and the next. Players tied across the cutoff stay. To climb back, fight at least 60 such bouts in a later season and win at least half.\n\nPractice fights: test your build against a dummy with stats you choose, or spar a copy of any gladiator. No stamina, no slot, no rating, nothing saved. Practice uses the Arena’s rules.","0:58"],
    ["Tournaments and seasons","Tournaments run on Wednesdays and Saturdays at 18:40 UTC. Set your evening slot to Arena and enable automatic entry before the cutoff. A single-elimination bracket needs at least two entrants in your league. A formed bracket costs no stamina; if none forms, the regular Arena costs apply. Seasons last four weeks. The Tournaments and standings panels show prizes and timing.\n\nTournament bouts play in their own arena, with stands in each league’s colours.\n\nYou can open and watch any league’s tournament, even if your gladiator is not in it. It opens on your own league, marked “(yours)”; pick another to see its bracket and replays.\n\nIn Tournaments › Brackets, use Latest or Earlier to see a league's brackets, placements and replays for the past seven days. A finished bracket shows when replays expire. If you were eliminated, it names your round.","0:39"],
    ["Shops and Marketplace","New gladiators start with 100 gold. Buy standard gear with gold and Arena rewards with renown. Sell salvage for 4 gold each. Shops show goods as icons with detail cards. Search, sort or filter by Weapons, Armor, Gold or Renown. The Weaponsmith's and Armorer's stalls open their filters in camp.\n\nOn a stack’s Inventory card, Sell or salvage has one Quantity and Max for both. Choose how many, press Sell or Salvage, and confirm once. Buy back shows your last 10 gear sales of this game day. Until the next game day, you can buy back the same item for the gold you got if you have a free bag slot. Salvage is final.\n\nAt any level, list eligible gear in Marketplace › Sell. The card shows the fee and what you receive. You can have 5 listings for up to 7 days each. Filter by Weapons, Armor or My listings, search by name or sort by newest, price or level; the arrow beside Sort turns the order around. Rows show the item's stats, time left and what a merchant would pay. View profile opens the seller's card. Buying from other players opens at level 3.\n\nThe gift button by Messages shows a gold dot when a reward is ready. Choose Daily reward and press Claim once a day from 00:00 UTC. Days 1 to 6 give 10, 10, 15, 15, 20 and 20 gold, plus 10% for each level your gladiator has when you claim: 20 to 40 gold at level 10, 40 to 80 at level 30. Day 7 is a supply chest: 2 stamina potions, 1 health potion, 3 salvage and 10 renown. If your bag is full, what does not fit is sold for its selling price. Miss a day and the streak starts again at Day 1.\n\nSister Iona, Brutus and Livia talk first. Press Shop in their speech bubble to open Potions, Weapons or Armor.\n","0:44"],
    ["Titles and profiles","My gladiator shows your titles and progress. Wear one or remove it for free. Earned titles can appear in Notifications or results. New marks stay until you see the title. Worn titles show in camp, profiles and fights.\n\nOn another gladiator's card, use ⇄ Compare with mine to see stats and attributes side by side. Green ▲ is better for you and red ▼ is worse. A shorter Attack speed is better.\n\nPress 📜 History to see Arena bouts, tournament fights and expeditions, newest first. Use Show more for older results or ▶ Watch for replays. Replays last seven days (for tournaments, from the end). Only your own history shows rewards and rating changes.\n\nPress ✦ Showoff card on a gladiator's card or ✦ Open my Showoff card in My gladiator › Worn equipment › Cosmetics. See their look, gear, banner, pet, titles and four achievements (Arena evenings won, Best tournament, Dungeon clears and Expeditions won). Gold, schedules and loot stay private.\n\nClear Depth 30 of The Deep to earn Maximus. Pioneer went to players whose gladiators were created before 2.0 launched.","0:42"],
    ["Friends and spars","Open any gladiator's card, in the camp, the Arena, the Marketplace or the Gladiators list, and press Add friend. My gladiator has a Friends button for your friends and requests. A new friend request shows a short note with the sender's name; press View to answer it.\r Open Gladiators › Friends › Requests to accept, decline or cancel. Use Manage to remove or block friends.\n\nChoose Invite to spar in Friends. The fight uses both builds when your friend accepts. Spars use no stamina or slot and give no rewards or rating changes. Both players have seven days from acceptance to use Watch replay in Spars.",""],
    ["Homes and trophies","In Home, use Build a lodge for two free trophy spots. Preview upgrade shows the price of a Trophy room (four spots) or Great hall (six). Use Trophies to place, move, swap or put away trophies you've earned.\n\nYour home starts private. In Guests, choose Allow invitations and invite a friend. For 48 hours they can choose Open invitation in Notifications, then Visit home to inspect trophies. Use End invite or Close home to guests.",""],
    ["Results, replays, and messages","Closed a live view? In My gladiator › Overview, press Watch live under Current activity to return to your expedition, dungeon or delve in The Deep.\n\nOpen Results for trips and fights. My bouts filters Arena and tournament replays by win or loss. Your rewards shows your raid and dragon results. Replays let you pause, change speed, reveal the result or go to the next bout. Notifications report rewards and link to kept replays. Use the tick on a message or Mark all to mark messages read. Patch history lists earlier updates.\n\nSchedule flags activities that will become Rest (low stamina, or the two-Training limit); camp notices open Schedule, and Results and Notifications say why you rested.\r After an expedition defeat, you rest at the safe return point until the slot ends.\n\nAfter 30 minutes away, While you were away can sum up your results and rewards. See all results opens Notifications. Got it marks the summarized notifications as seen.\n\nUse Send feedback in Messages or Settings › Help. Choose Bug, Idea, Balance or Other, write at least 10 characters and send up to 5 per game day. Include game details adds your patch, screen, device, browser, window size and time. My feedback shows replies and whether the team has read your message. Replies carry a Team reply tag. Keep passwords and personal details out.","0:45"],
    ["Menus and settings","Lists start in Scroll and menus start at Medium. Use the list button and S, M or L, or Lists and Menu size in Settings › Menu. In Pages, use Back, Next, circles, PageUp or PageDown. Where offered, Show sets rows per page. My gladiator has Overview, Level and stamina, Attributes and stats, Worn equipment and History. Inventory and shops has Inventory, Shops, Forge and Supporter shop. Use ← and → to switch sections.\n\nOn desktop, open Settings (⚙) to pin the menu and put it on the left, the right, or along the bottom. Your choice is saved in this browser only.\n\nIn Settings, under Names and titles, choose when names and titles show over the camp: Off, When zoomed in, or Always. Where names overlap, the nearer one stays.\n\nIn Settings › Menu › Menu width, switch from Standard to Wide for more room in Inventory and shops, My gladiator and Marketplace on large screens. This browser remembers menu settings.\n\nYou can change your look, worn title and tournament entry up to 200 times total per game day. You can make up to 1,000 saved actions per game day. Only changes count. If you reach either limit, try again after the next game day starts.\n\nSound starts off. Use the speaker in camp or scene headers. In Settings › Sound, adjust or mute Music (30%) and Sound effects (60%) separately. This browser remembers your choices.","1:07"],
    ["Camp life","Click or tap an NPC in camp to hear a line from them, and again for their next one. Each has four.\n\nA resting gladiator lies on their bed with an eye cover and a small ZzZ floating above them, and takes off armor and helmet until they get up.\n\nClick or tap a cat, dog, rabbit or bird to pet it and see its reaction.\n\nTownsfolk gather behind the Arena spectators each game evening. The crowd changes each game day.\n\nFrom December 1 through 31 (UTC), camp has snow, lights, a Christmas tree and wreaths. Decorations are on by default. Turn them off in Settings under Seasonal decorations.","0:47"],
    ["Supporter shop","Press 🛒 Shop in the menu, or open Inventory and shops › Supporter shop. The shop opens on Featured: the Supporter Banner and, while they last, limited-time offers such as the Season pass and the Christmas skins, with the days left. Tabs hold Skins, Pets, Cosmetics, Bag slots and Redeem a code.\n The Supporter Banner costs $2.99 USD and the Camp dog $3.99 USD. Add 10 bag slots for $1.99 USD or 300 renown, up to 90 slots. A code can hold any item the shop sells, such as the Winter pass or a skin. Redeem each code once per account.\n\nChoose Continue to PayPal; a card works without a PayPal account. The item arrives after PayPal confirms, with a receipt in Messages. Purchases give no combat bonus. A full refund removes the item. Use Send feedback in Messages for payment help.\n\nWear a skin, banner or pet in My gladiator › Worn equipment › Cosmetics, or in Inventory under the Cosmetics chip. Looks use no bag slot and give no combat bonus. Use Normal look or None to remove one. Find the Arena banner in the Armorer's Renown view. Pets follow you in camp.\n\nSkins show in camp, fights, replays and Showoff; Show gear on a card shows the gear underneath.\n The Christmas skins are above.\n\nLimited-time offers, such as the Christmas skins and the Winter pass, are sold only until their end date, which Featured shows as the days left. A skin you buy stays yours after the sale ends.\n\nIn December, the Supporter shop sells three Christmas skins for $2.99 USD each: Saturnalia Reveler, Frostbell Legionary and Yule Night Watch. They come back each December, and a skin you buy stays yours all year. The Reveler's wreath sits over the hair and the Night Watch's hood covers it; both come off while your gladiator sleeps. Skins change looks only.\n",""],
    ["Season pass","Open the gift button by Messages and choose Season pass. While a pass runs, press Claim today once per UTC day, separate from Daily reward. Missed days keep your progress. Claimed days count for both tracks. Use Claim reward when a reward unlocks, then press Wear beside it to put it on. Take off removes it again. A pass's sale ends at least 2 days before the pass ends: the Winter pass is sold until 1 January and runs until 31 January. You have seven days after the end to claim.\n\nThe Winter pass's $4.99 USD track gives the Winter Supporter title at 1 claimed day, the Ember banner at 7, the Frostbell Legionary skin at 14, the Ember hound at 21 and the Christmas deer at 25. The free track gives the Oak banner at 7 and the Pine banner at 21. Already bought Frostbell Legionary? Claiming it keeps the one you have. A refunded pass takes back its rewards, never a skin you bought on its own.\n\nThe Christmas deer follows your gladiator around the camp. Wear it from the gift button or My gladiator › Worn equipment › Cosmetics.\n",""]
  ]
  const future=[
    ["Limited-time skins and titles","Limited-time events offer skins to buy and titles to earn. The first, Lantern Vigil, starts soon and runs for 14 days with the Copper Lantern skin and the Vigil Keeper title. You keep the skins you buy and the titles you earn after an event ends. Skins change appearance only.","2.0"],
    ["Forge materials and armor upgrades","Weapons will go past +3 at the Forge, up to +6: +4 takes copper, and +5 and +6 take iron, along with salvage. Salvaging gear of level 15 and higher gives copper or iron, and level 25 to 30 expeditions, raids and dungeons sometimes drop them. The higher an item's level, the more salvage it gives. Salvaging an upgraded weapon gives back all the salvage its upgrades took and half of its copper and iron. Copper and iron stay with your gladiator: sell them at the shop, not on the Market. In the Arena a weapon still counts as at most +3. Armor upgrades come too, in their own update.","2.1"],
    ["Halloween and more seasonal events","Camp gets Halloween decorations, which you can turn off in Settings like the Christmas theme. More seasonal events follow through the year.","2.1"],
    ["Guilds and guild raids","Create or join a guild with other players. Once guilds arrive, guild raids let a guild take on a raid together. Details come later.","2.1"],
    ["Crossover events","Limited-time crossover events with other games, creators or brands, each one only once a partner agrees. Event skins change appearance only, and you keep the skins you buy and the titles you earn.","2.1"],
    ["Prize draws for pets and skins","Every few weeks or months, a free prize draw will give a few players codes for pets and skins. You earn your chance by playing; no purchase is needed. Details come later.","2.1"],
    ["More Ludus Nimbus gladiators","New Ludus Nimbus gladiators at higher levels will join parties and Arena nights for the level 15 to 30 dungeons, The Deep and raids.",""],
    ["Cleaner menus","Find your way around camp with pixel icons on desktop and a compact menu on phones. Roomier panels give you one main action at a time. Use the tabs or arrows to change sections, More for extra actions and Details for longer help.","2.0.3"],
    ["More pets","More pets that follow your gladiator are coming to the Supporter shop, beside the camp dog: a little bat, a winged cat and a tiny dinosaur for $3.99 each, and a fluffy cloud calf that floats above the ground for $4.99. Like every paid item, they give no combat bonus.","2.1"],
    ["A polearm with an axe head","A new two-handed weapon: a long polearm topped with an axe head.",""],
    ["A town of homes, and marriages","Later: a town where you can see every gladiator's home, and gladiators can marry each other. A wedding costs money and brings special titles and looks.",""],
    ["More sounds in the game","Menus, shops, purchases, rewards and friend requests will get their own sounds and music.",""],
    ["Notices about bugs and fixes","When you enter the game, a short line at the top will tell you about a bug we know of, or one we just fixed. Close it with the X; each notice goes away after a few hours.","2.0.3"],
    ["Quicker buttons","The stamina notice will offer Drink a stamina potion when you have one, so your gladiator can do his plan instead of resting. My gladiator › Attributes and stats will always have a button to the attribute planner. Save Prince Tavin will let you read the story again, part by part.","2.0.3"],
    ["Pictures for your day plans","Choosing Morning, Afternoon or Evening will show pictures instead of a list, in two sizes. Small tiles show many places at once: the Arena, an expedition, the dragon of the Cinder Aerie and more. Big cards fill the window one at a time: swipe left and right to see each place's foes and boss, what happens there and the items, gold and XP it can give.","2.1"],
    ["Search for friends","The Friends menu will get a search box that suggests gladiator names as you type, so you can add a friend in a few clicks.","2.1"],
    ["Filters for Messages and Notifications","Messages and Notifications will get filters, so you can show only admin messages, patch notes, receipts or other kinds. An Invitations filter will show every friend, party, spar and raid invite in one place, ready to accept or decline, and a Player messages filter will show messages between players.","2.1"],
    ["An Events tab","Activities that don't run every day, such as The Cinder Aerie and tournaments, will move out of the daily schedule into their own tab. Switch one on to sign up. On the day, you'll get a notice that your gladiator goes there instead of his usual plan.","2.1"],
    ["Name your pet","You name your pet when you buy it, free; if you already have one, Looks asks you to name it. A pet name tag from the Supporter shop, 150 renown, renames it. Click any pet in camp to see its name, its owner and what it has to say. The camp's own cats, dogs, rabbits and birds leave, so every pet in camp belongs to a player.","2.1"],
    ["Something with a red tail","Something with a red tail hides near the camp. Those with sharp eyes may be rewarded.","2.1"],
    ["House skins for every upgrade","Preview Firebird Villa, Frostglass Keep and Wildthorn Cottage inside and out in the Supporter shop. Each style costs $4.99 and comes with every piece, so you can mix roofs, doors, furniture, banners and rugs. Your look carries over from the Lodge to the Trophy room and Great hall. Decorations give no extra trophy spots or combat bonuses.","2.0.3"],
    ["Weapon skins and dyes for gear and pets","Try on 12 weapon skins from Firebird, Frostglass and Wildthorn. Each costs $2.49 and is yours to keep. Pick from 11 colors for your armor or regular weapon. A 30-day dye costs $0.99 or 200 renown, or get a pack of three for $1.99: Metals, Royal, Nature or Night and day. Using a color you already have adds 30 days. An eye in Cosmetics shows your weapon and shield over a full-body skin. The Camp dog, Ember hound and Christmas deer each get five permanent coat colors at $1.99 per color. These looks leave your stats unchanged.","2.0.3"],
    ["Permanent colors for full-body skins","Give a full-body skin a different color. Each color costs $1.99 and is yours to keep. Your stats stay the same.","2.1"],
    ["More armor and weapons to collect","More armor and weapons will join the gear you can collect. Each new piece will have its own look on your gladiator.","2.1"],
    ["Full help on attributes and stats","Hover an attribute in any menu to see what it does and which stats it changes. Hover a stat to see where every point comes from: each attribute with its calculation, and every other bonus such as gear, upgrades and titles, with the total.","2.0.3"],
    ["Free draws with prize codes","We will announce prize draws in the game and in our WhatsApp group. Press Join the draw in the game to enter; it is free, one entry per player. Winners are announced in the game and the group, and their prize codes arrive in Messages, ready for Redeem a code.","2.0.3"],
    ["A new all-black skin","A new skin is coming to the Supporter shop: all black, with dark clothes, a black hoodie and sharp edges.","2.0.3"],
    ["Find your gladiator in one tap","An eye button next to the Daily reward gift will move the camera to your gladiator and mark him in the camp.","2.0.3"],
    ["Marketplace history","A History tab in the Marketplace will list your past listings: what sold and for how much, and what was cancelled or expired.","2.0.3"],
    ["A week calendar for your schedule","Your rotation will cover a whole week, Sunday to Saturday, with one plan for each day of the game's calendar. Day plans will show that week as a calendar, with your one-time changes on top, so you can see your gladiator's whole week at a glance.","2.1"],
    ["The Cinder Aerie without friends","Join a group for The Cinder Aerie: the game puts together the players who signed up for that afternoon, and the card shows how many have joined. If nobody else joins, you can still go with two hired fighters, but alone it is very hard. Any win counts for Save Prince Tavin.","2.0.3"],
    ["An Activities menu","A new Activities menu shows every activity, from expeditions to the Arena, with the level it needs, whether you go alone or with a party, and when it runs. Go opens your schedule with that activity chosen.","2.0.3"],
    ["One place for your potions","A Potions place in My gladiator will show your stamina and health potions. Switch on automatic stamina potions, and your gladiator drinks one when the next activity needs more stamina, instead of resting, up to two a game day. Then you won't see a \"not enough stamina\" notice, and Schedule tells you a potion will be drunk. Your health potion setting for fights is there too.","2.0.3"],
    ["Your account-bound gear shown in Marketplace › Sell","Marketplace › Sell will also show your account-bound gear, such as the level 15 to 30 dungeon and raid pieces, greyed out, with a hint that says why it can't be listed, so nothing looks missing. It stays yours to wear or salvage.","2.0.3"],
    ["Easier parties","Parties for dungeons, raids and The Cinder Aerie will get the same picture tiles. You'll pick members in fewer steps, see which friends are free in that slot and their levels, see who has joined and who is ready, and know when the party runs.","2.1"],
    ["Resting at home, seen at home","When your gladiator rests at home, invited guests can see them asleep on the cot while they look at your trophies.","2.0.3"],
    ["See your level 15–30 gear on your gladiator","All 42 pieces will have their own look, right down to your boots. Mix a blue-plumed Skychain Helm with golden Summit Plate, or wear a full set. Swap a blade and shield for a spear or bow and you’ll see the change on your gladiator. Your gear keeps its stats.","2.0.3"],
    ["Fairer Arena fights, and stronger level 30 armor","Today a Guardian wins almost every Arena fight, because heavy gear blocks most of the damage. In the Arena, armor will count for less, every gladiator will have more health so fights last as long as now, and Duelists will hit harder. Arena opponents are picked by a combat strength that also counts armor, so well-armored gladiators meet equal foes. Axes and spears will hit harder per swing. Expeditions, dungeons and raids stay as they are. Summit Shield, Summit Plate and Crest Boots will be stronger than the level 27 pieces, as they should be. Pieces you already own get the new numbers too.",""],
    ["Emotes: dances and gestures","Choose a dance or gesture for your gladiator to do after a win: after an Arena or tournament bout, and when a boss falls in a dungeon. Everyone watching the replay sees it. The first set: Pony Ride, Coin Shower, Camp Groove, The Swing, Handstand, Robot and Disco Point, in a new Emotes tab of the Supporter shop. Crowd Bow and Flex are free for everyone. Later, you can dance in camp too.",""],
    ["Change your class, or reset your points","The Supporter shop will sell a class change and a points reset: try another class, or place your attribute points again, without starting a new gladiator. Your level, gear and gold stay. The one free reset in Plan a build stays too.","2.0.4"]
  ]
  const campActors={
    "Gaius":["Duelist","8","Bronze","Arriving at camp"],
    "Nero":["Duelist","1","Bronze","Arriving at camp"],
    "Ursa":["Duelist","1","Silver","Arriving at camp"],
    "Ardea":["Duelist","1","Bronze","In the arena"],
    "Aster":["Duelist","7","Bronze","Training"],
    "Atticus":["Duelist","2","Silver","Training"],
    "Aurelia":["Duelist","2","Bronze","In the arena"],
    "Bellator":["Berserker","2","Bronze","In the arena"],
    "Brennus":["Berserker","11","Bronze","Training"],
    "Bryn":["Berserker","6","Silver","Resting"],
    "Cassia":["Berserker","11","Bronze","Resting"],
    "Cato":["Berserker","2","Bronze","In the arena"],
    "Corvin":["Guardian","7","Bronze","At camp"],
    "Corvina":["Duelist","2","Bronze","In the arena"],
    "Dara":["Duelist","11","Bronze","On an expedition"],
    "Decimus":["Berserker","4","Bronze","In the arena"],
    "Drusus":["Guardian","3","Bronze","Resting"],
    "Eira":["Guardian","3","Bronze","Training"],
    "Elio":["Berserker","3","Gold","On an expedition"],
    "Faustina":["Duelist","1","Bronze","In the arena"],
    "Fenna":["Duelist","11","Champion","On an expedition"],
    "Flavia":["Duelist","7","Bronze","Resting"],
    "Galen":["Duelist","10","Gold","On an expedition"],
    "Gallus":["Duelist","1","Bronze","In the arena"],
    "Hale":["Guardian","7","Gold","On an expedition"],
    "Hesper":["Berserker","12","Bronze","At camp"],
    "Ilaria":["Berserker","12","Bronze","Training"],
    "Isolde":["Guardian","6","Gold","On an expedition"],
    "Jovan":["Guardian","4","Bronze","Training"],
    "Kael":["Duelist","1","Bronze","Resting"],
    "Livius":["Guardian","9","Bronze","Resting"],
    "Lucilla":["Guardian","6","Silver","In the arena"],
    "Marcellus":["Berserker","5","Silver","In the arena"],
    "Mira":["Berserker","5","Bronze","Training"],
    "Nerva":["Duelist","3","Bronze","In the arena"],
    "Octavia":["Guardian","10","Bronze","At camp"],
    "Pax":["Berserker","6","Bronze","Training"],
    "Quintus":["Duelist","2","Bronze","Training"],
    "Rhea":["Guardian","10","Bronze","Resting"],
    "Severus":["Berserker","6","Bronze","Training"],
    "Talia":["Duelist","3","Silver","Resting"],
    "Titus":["Guardian","3","Bronze","In the arena"],
    "Valeria":["Guardian","9","Gold","In the arena"],
    "Varro":["Berserker","5","Silver","At camp"],
    "Wren":["Berserker","5","Silver","Training"],
    "Xanthe":["Guardian","9","Silver","Training"],
    "Yara":["Guardian","10","Silver","Resting"],
    "Zeno":["Duelist","2","Silver","Resting"]
  }
  // Secondary views share the menu's state switch and Back stack. No network, device storage or game commands.
  const style=document.createElement('style')
  style.textContent=`
    .inbox-row {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}
    .inbox-row button:first-child,.duo-option {display:grid;gap:5px;text-align:left}
    .inbox-row span,.duo-option span {font-weight:400}
    .dialog-tiles {display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:6px}
    .dialog-tiles>div {display:grid;justify-items:center;gap:6px;padding:12px 3px;text-align:center}
    .dialog-tiles .today,.duo-choice:has(:checked){border-color:#ffcf79;background:#342e29;color:#ffcf79}
    .duo-choice {display:flex;gap:10px;align-items:center;cursor:pointer;min-width:0}
    .duo-choice>input {width:18px;height:18px;flex:none;accent-color:#ffcf79}
    .duo-choice>div {flex:1;min-width:0}
    .duo-choice:has(:disabled) {opacity:.64;cursor:default}
    .duo-data {display:grid;grid-template-columns:1fr auto auto;gap:8px 12px;align-items:center}
    .duo-data>b {text-align:right}
    .duo-progress {width:100%;accent-color:#80d6aa;height:12px}
    .duo-stage {background:#0b1321;position:relative;isolation:isolate;display:flex;align-items:end;justify-content:space-around;min-height:164px;overflow:hidden;border-radius:7px}
    .duo-stage>div:first-child {position:absolute;inset:0;display:grid;place-content:center;z-index:-1;opacity:.85}
    .duo-stage>div:last-child {transform:scaleX(-1)}
    .duo-text {white-space:pre-wrap;overflow-wrap:anywhere}
    .duo-box {width:100%;min-height:95px;background:#0b1321;color:#f5f2e9;font:inherit;border-radius:5px;border:1px solid #3a4b64;padding:9px}
    .duo-name {color:#ffcf79;font-weight:700;letter-spacing:.04em}
    @media(max-width:520px){.inbox-row{grid-template-columns:1fr}.duo-data{gap:8px 5px}.duo-stage{min-height:130px}.duo-stage>div:not(:first-child){max-width:44%}}
  `
  document.head.append(style)

  const pic=(key,n=28)=>sprite('icons',key,n)
  const portraitFor=name=>window.portrait?.(name)||pic((campActors[name]?.[0]||'Guardian').toLowerCase(),54)
  const link=(label,key,i=0,cls='')=>act(label,()=>go(key,i),cls)
  const card=(html,cls='')=>`<div class="card stack ${cls}">${html}</div>`
  const row=(left,right)=>`<div class="between"><div class="line">${left}</div><div class="line">${right}</div></div>`
  const meter=(n,total,label)=>`<progress class="duo-progress" aria-label="${label}" value="${n}" max="${total}"></progress>`
  const select=(label,list)=>`<label class="stack">${label}<select>${list.map(v=>`<option>${v}</option>`).join('')}</select></label>`
  const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const change=(s,values)=>{Object.assign(s,values);paint()}
  const choose=(s,key,labels)=>`<div class="line">${labels.map((label,i)=>act(label,()=>change(s,{[key]:i}),i===(s[key]||0)?'primary':'')).join('')}</div>`
  const confirm=(heading,reason,label,apply,keep='Cancel')=>modal(heading,`<p>${reason}</p><div class="line">${act(keep,()=>{})}${act(label,apply,'primary write')}</div>`)
  const preview=()=>toast('Offline preview only')
  function page(id,title,icon,tabs,render){
    pages[id]={title,icon,tabs,render(i,s){
      const result=render(i,s)
      return `<div class="stack">${result}</div>`
    }}
  }
  document.addEventListener('input',event=>{
    if(event.target.id==='feedback-note')document.getElementById('feedback-count').textContent=[...event.target.value].length+' / 1,000'
    if(event.target.matches('input[name="category"]')&&document.getElementById('category-hint'))
      document.getElementById('category-hint').textContent={Bug:'Something is broken or shows a wrong number.',Idea:'Something you would like in the game.',Balance:'Something feels too strong, too weak or unfair.',Other:'Anything else.'}[event.target.value]
  })
  const messages=[
    ['A note from the game master','Thanks for playing: tell us what you would like to see next.','Thanks for playing the preview.<br>Tell us what you would like to see next.'],
    ["New: choose your gladiator's look",'Pick a body, hair and colours. Changing your look is free for now.','<ul><li>Gladiators now have their own look.</li><li>New gladiators choose a look when they are created.</li></ul>','1.2'],
    ['Evening Arena and clearer menus','Arena and tournaments move to the evening.','What changed:<ul><li>Arena runs in the evening part of the day only.</li><li>Menus are easier to read.</li></ul>','1.1']
  ]
  const earned=['Founder','Wanderer','Tiro','Bloodied','Finalist','Collector','Rare Find','Moneyed']
  const inboxBack=()=>link('‹ Back to messages','messages')
  const privateNotice=()=>card('<h3>Sign in to see this panel</h3>'+link('Account','account'))
  page('messages','Messages','results',['Inbox','Patch history','My feedback','Send feedback'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    const read=s.read??=[false,false,true]
    const patchLink=number=>act(`Patch ${number}`,()=>{s.patch=number;go('messages',1)})
    const openMessage=index=>{
      const [title,,body,number]=messages[index]
      read[index]=true;paint()
      modal(title,`<div class="stack">${number?patchLink(number):'<small>Admin</small>'}<div>${body}</div>
        ${index===1?link('Change look','gladiator',7,'primary'):''}${act('‹ Back to messages',()=>go('messages'))}</div>`)
    }
    if(i===1)return row('<b>You are playing Patch 2.0.3</b>',inboxBack())+
      patches.map(([number,title,lines],index)=>{
        const note=messages.findIndex(msg=>msg[3]===number)
        return `<details class="card" name="versions" ${number===(s.patch||'1.4')?'open':''}><summary><b class="gold">Patch ${number}</b> · ${title} · ${[30,29,29,27,27,26,25][index]} Oct</summary>
          <ul>${lines.map(v=>`<li>${v}</li>`).join('')}</ul>${note<0?'':act('Read patch notes',()=>openMessage(note))}</details>`
      }).join('')
    if(i===2)return row(`<b>My feedback · ${s.feedback?1:0} sent · 0 answered</b>`,inboxBack())+
      (s.state==='empty'||!s.feedback?card('You have not sent any feedback yet.'):details(`${s.category} · Sent`, `<p class="duo-text">${escape(s.feedback)}</p><p>Sent. The team has not opened it yet.</p>`))+
      '<p>Statuses: Sent → Read → Answered. Answers also arrive as a message.</p>'+link('Send feedback','messages',3,'primary write')
    if(i===3&&s.state==='confirm')return card('<h3>Feedback sent</h3><p>Thanks — your feedback was sent. The team’s answer will arrive in your messages.</p>'+link('See my feedback','messages',2,'primary')+inboxBack())
    if(i===3)return card(`<h3>Send feedback</h3><p>Tell the team what you found or what you would like to see.</p>
      <small>What is it about?</small><div class="line">${['Bug','Idea','Balance','Other'].map((v,j)=>`<label><input type="radio" name="category" value="${v}" ${j===1?'checked':''}> ${v}</label>`).join('')}</div>
      <p id="category-hint">Something you would like in the game.</p>
      <label>Your message<textarea class="duo-box" id="feedback-note" maxlength="1000" placeholder="Write at least 10 characters."></textarea></label>
      <div class="between"><p>Please do not include passwords or personal details.</p><output id="feedback-count">0 / 1,000</output></div>
      <label><input type="checkbox" checked> Include game details</label>${details('What is sent?',`Patch 2.0.3 · Screen Messages · Device browser · Window ${innerWidth} × ${innerHeight} · Sent at local time`)}
      ${row('<span class="muted">You can send 5 a game day · 5 left today.</span>',link('Cancel','messages')+act('Send',()=>{
        const text=document.getElementById('feedback-note').value.trim()
        if([...text].length<10)return toast('Write at least 10 characters.')
        s.feedback=text;s.category=document.querySelector('[name="category"]:checked').value
        modal('Feedback sent',`<p>The team’s answer will arrive in your messages.</p>${link('See my feedback','messages',2,'primary')}${inboxBack()}`)
      },'primary write'))}`)
    const n=read.filter(v=>!v).length
    return row(`<b>${s.state==='empty'?0:3} messages · ${s.state==='empty'?0:n} new</b>`+link('Notifications ›','notifications'),s.state==='empty'?'':n?act(`Mark all as read (${n})`,()=>{read.fill(true);paint()},'write'):'<button disabled>Mark all as read</button>')+
      (s.state==='empty'?card('No messages yet.'):messages.map(([title,summary,,number],index)=>`<div class="inbox-row">
        ${act(`<small>${read[index]?'':'● '}${number?'Patch notes':'Admin'} · ${['10 Oct','10 Oct','9 Oct'][index]}</small><b>${title}</b><span class="muted">${summary}</span>`,()=>openMessage(index),'duo-option')}
        <div class="line">${number?patchLink(number):''}${read[index]?'':act('Mark as read',()=>{read[index]=true;paint()},'write')}</div></div>`).join(''))+
      row(link('Send feedback','messages',3,'primary write'),link('My feedback','messages',2))
  })
  page('notifications','Notifications','results',['Results','Invitations'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    const top=row(inboxBack(),s.marked||s.state==='empty'?'<button disabled>Mark all as read</button>':act('Mark all as read',()=>change(s,{marked:true}),'write'))
    if(s.state==='empty')return top+card(i?'No invitations.':'No results yet. What your training and expeditions earn shows here.')
    const notices=i?[
      ['guardian','Galen sent you a friend request.','',link('See request','friends',1)],
      ['arena','Cassia invited you to spar.','',act('See invite',()=>{friends.spars.Cassia='request';go('friends',2)})],
      ['arena','Spar with Cassia','Replay ready',link('Watch replay','replay')],
      ['rest','Galen invited you to visit their home.','16 Dec',link('Open invitation','home',4)],
      ['expedition','Wolf Den','Afternoon',link('Dungeon invite','schedule')],
      ['expedition','Ironwake Redoubt','Afternoon',link('Raid invite','schedule')]
    ]:[
      ['gold','Titles from your history','Patch 1.7 counted everything you have done since you joined.<br>'+earned.join(' · ')+'<br>You now wear Founder.',link('Choose a title','title',0,'primary')],
      ['arena','Arena victory','+30 renown · Rating +12'],
      ['sword','Expedition victory: Ruined Outpost','+120 gold · +250 XP · Rare Sword (tier 5) · +35 gold for items that did not fit'],
      ['training','Training finished','+1 attribute point'],
      ['expedition','Expedition defeat: Woodland Path','No rewards']
    ]
    return top+(i?'':`<p>Latest 4 results and 1 title notice · ${s.marked?0:3} new</p>`)+notices.map(([image,title,body,action],j)=>card(row(`${pic(image)}<b>${!s.marked&&j<3?'<span class="gold">●</span> ':''}${title}</b>`,action||'')+(body?`<p>${body}</p>`:''))).join('')+
      row(link('Send feedback','messages',3,'write'),link('My feedback','messages',2))
  })
  let editState
  document.addEventListener('change',event=>{
    if(event.target.id==='editor-entry')change(editState,{selected:Number(event.target.value)})
  })
  function editor(i,s,source){
    editState=s
    const list=s['draft'+i]??=source.slice()
    const pos=Math.min(s.selected||0,Math.max(0,list.length-1))
    const [title,body,extra,video]=list[pos]||['','','','']
    const save=()=>{
      const text=id=>document.getElementById('editor-'+id)?.value.trim()||''
      if(!text('title')||!text('body'))return toast('Give this entry a title and text.')
      list[pos]=[text('title'),text('body'),text('extra'),text('video')]
      change(s,{saved:true})
      toast('Draft saved in the preview')
    }
    return card(`<h3>Edit ${i?'Future Updates':'Wiki'}</h3>
      <label class="stack">Entry<select id="editor-entry">${list.map(([name],j)=>`<option value="${j}" ${j===pos?'selected':''}>${escape(name)||'Untitled entry'}</option>`).join('')}</select></label>
      <div class="line">${list.length>=40?'<button disabled>Add entry</button>':act('Add entry',()=>{list.push(['','','']);change(s,{selected:list.length-1,saved:false})})}
      ${act('Remove entry',()=>{list.splice(pos,1);change(s,{selected:Math.max(0,pos-1),saved:false})})}</div>
      <label class="stack">Title<input id="editor-title" value="${escape(title)}"></label>
      <label class="stack">Text<textarea class="duo-box" id="editor-body">${escape(body)}</textarea></label>
      ${i?'':'<label>YouTube guide <input id="editor-video" placeholder="Video address" value="'+escape(video||'')+'"></label>'}
      <label>${i?'Patch number (optional)':'Guide length'} <input id="editor-extra" value="${escape(extra)}"></label>
      ${row(act('Close editor',()=>change(s,{editing:false})),act('Save draft',save,'primary write')+
        (s.saved?act('Publish',()=>confirm('Publish?','This offline sample stays in this window.','Publish',preview),'write'):'<button disabled>Publish</button>'))}
      ${s.state==='confirm'?act('Discard local edits and reload',()=>change(s,{editing:false,['draft'+i]:null})):''}`)
  }
  function ownerTools(s){
    const bar=choose(s,'tool',['Feedback','Codes','Notices'])
    if(s.tool===1)return bar+card(`<h3>Make a code</h3>${choose(s,'kind',['All','Pets','Banners','Skins','Titles','Passes','Bag slots'])}
      ${select('Item',s.kind?[[''],['Camp dog','Christmas deer'],['Supporter banner'],['Frostbell Legionary'],['Winter Supporter'],['Winter pass'],['Bag slots']][s.kind]:['Camp dog','Supporter banner','Frostbell Legionary','Winter Supporter','Winter pass','Bag slots'])}
      <div class="grid"><label>Uses (1 to 1,000) <input type="number" min="1" max="1000" value="1"></label><label>Days valid (1 to 90) <input type="number" min="1" max="90" value="7"></label></div>
      <label>Note (only you see it) <input></label>${act('Make code',()=>change(s,{made:true,cancelled:false}),'primary write')}
      ${s.made&&!s.cancelled?row('<code>OFFLINE EXAMPLE</code>',act('Copy',preview)):''}`)+
      card(row('<h3>Your codes</h3>',s.cancelled?'Cancelled':act('Cancel code',()=>confirm('Cancel this code?','Players can no longer redeem it.','Cancel code',()=>change(s,{cancelled:true}),'Keep'),'write'))+'<p>Camp dog · 0 of 1 used</p>')
    if(s.tool===2)return bar+card(`<h3>Post a notice</h3>${choose(s,'noticeKind',['Known bug','Fixed'])}
      <label>Text<textarea class="duo-box" id="notice-line"></textarea></label><label>Show for (hours, 1 to 48) <input type="number" min="1" max="48" value="6"></label>
      ${act('Post',()=>{
        const line=document.getElementById('notice-line').value.trim()
        if(!line)return toast('Write a notice first.')
        change(s,{ended:false,notice:(s.noticeKind?'Fixed · ':'Known bug · ')+escape(line)})
      },'primary write')}`)+
      card(row('<h3>Live now</h3>',s.ended||!s.notice?'None':act('End now',()=>change(s,{ended:true}),'write'))+(!s.ended&&s.notice||'')+'<h3>Ended</h3>'+(s.ended?s.notice:''))
    const filter=bar+choose(s,'filter',['New','Answered','All'])
    if((!s.filter&&(s.answered||s.seen))||(s.filter===1&&!s.answered))return filter+card('No feedback here.')
    return filter+
      card(row(`<strong>Idea · Aster</strong>`,s.answered?'Answered':s.seen?'Read':'New')+'<p>Please leave room for Guard on the shop cards.</p>'+
      (s.answered?'<p>Answer sent.</p>':s.answer?
        `<label>Answer to gladiator Aster (they get a message)<textarea id="reply" class="duo-box">${escape(s.draft||'')}</textarea></label>
        ${row(act('Cancel',()=>change(s,{answer:false})),act('Send answer',()=>{
          s.draft=document.getElementById('reply').value
          if(!s.draft.trim())return toast('Write your answer first.')
          confirm('Send answer?',escape(s.draft),'Approve and send',()=>change(s,{answered:true}),'Edit')
        },'primary write'))}`:
        row(s.seen?'':act('Mark read',()=>change(s,{seen:true}),'write'),act('Answer',()=>change(s,{answer:true}),'primary write'))))
  }
  page('info','Game Info','settings',['Wiki','Future Updates'],(i,s)=>{
    const list=i?future:wiki,owner=s.owner&&s.state!=='visitor'
    if(owner&&s.editing)return editor(i,s,list)
    if(s.state==='empty')return card(i?'No updates yet.':'No topics yet.')
    const tools=s.state==='visitor'?'':details('Review owner controls',`<div class="stack"><p>Only the editor sees these tools in camp.</p>${act(owner?'Player view':'Show editor view',()=>change(s,{owner:!owner}))}${owner?ownerTools(s):''}</div>`)
    const controls=row(act('Watch Camp Life on YouTube ↗',preview),owner?act(i?'Edit Future Updates':'Edit Wiki',()=>change(s,{editing:true,selected:0}),'write'):'')
    const key=i?'updatePage':'wikiPage',limit=i?8:5,offset=(s[key]??(i?0:1))*limit
    const pager=row(`${offset+1}–${Math.min(offset+limit,list.length)} of ${list.length}`,
      (offset?act('‹ Back',()=>change(s,{[key]:offset/limit-1,...(i?{}:{topic:offset-limit})})):'<button disabled>‹ Back</button>')+
      (offset+limit<list.length?act('Next ›',()=>change(s,{[key]:offset/limit+1,...(i?{}:{topic:offset+limit})})):'<button disabled>Next ›</button>'))
    const slice=list.slice(offset,offset+limit)
    if(i)return controls+'<p>Plans for upcoming patches. Patch numbers appear when confirmed.</p>'+slice.map(([title,body,patch])=>card(row(`<h3>${escape(title)}</h3>`,patch?`<small>Patch ${patch}</small>`:'')+`<p class="duo-text">${escape(body)}</p>`)).join('')+pager+tools
    const selected=s.topic??5,[title,body,length]=list[selected]||list[0]
    return controls+`<div class="grid"><div class="stack" style="align-self:start">${slice.map(([name,,time],j)=>
      act(`${name}${time?' ▶':''}${selected===offset+j?' ✓':''}`,()=>change(s,{topic:offset+j}),selected===offset+j?'primary':'')).join('')}${pager}</div>
      ${card(`<h3>${title}</h3>`+(length?act(`▶ Watch the guide · ${length} · YouTube ↗`,preview):'<span class="muted">Video guide coming soon</span>')+`<p class="duo-text">${escape(body)}</p>`)}</div>`+tools
  })
  page('daily','Daily reward','inventory',['Daily reward'],(i,s)=>{
    if(s.state==='visitor')return link('Season pass','pass',0,'primary')
    const day=s.state==='overflow'?7:s.state==='empty'?1:3
    const amounts=[11,11,17,17,22,22],claimed=s.claimed===day||s.state==='confirm'
    const reward=day===7?'2 stamina potions, 1 health potion, 3 salvage and 10 renown':`${amounts[day-1]} gold`
    return row(`<h2>Day ${day} of 7</h2>`,link('Season pass ›','pass'))+
      `<p>${day===1?'You missed a day, so the streak starts again at Day 1.':'A reward each day you visit. Day 7 is the big one.'}</p>
      <div class="dialog-tiles">${[...amounts,0].map((v,j)=>`<div class="card ${day===j+1?'today':''}"><small>${day===j+1?'Today':claimed&&day===j?'Next':'Day '+(j+1)}</small>
        ${v?pic('money',32):icon('inventory',32)}<b>${v||'Supplies'} ${day>j+1||day===j+1&&claimed?'✓':''}</b></div>`).join('')}</div>`+
      details('Day 7 supplies',`<div class="line">${pic('stamina')}2 stamina potions ${pic('hp')}1 health potion ${pic('salvage')}3 salvage ${pic('renown')}10 renown</div>`)+
      (claimed?card(`<b class="good">✓ Claimed today · ${reward}</b>Next · Day ${day%7+1}`):act(`Claim ${reward}`,()=>change(s,{claimed:day}),'primary write'))+
      '<p>Claim once a day. Miss a day and the streak starts again at Day 1.</p>'
  })
  page('pass','Season pass','shop',['Free track','Cosmetic track'],(i,s)=>{
    if(s.state==='empty')return card('No season pass right now.')
    const visitor=s.state==='visitor',today=s.today||s.state==='confirm',days=(s.state==='overflow'?24:6)+(today?1:0)
    const rewards=i?[[1,'Winter Supporter'],[7,'Ember banner'],[14,'Frostbell Legionary'],[21,'Ember hound'],[25,'Christmas deer']]:[[7,'Oak banner'],[21,'Pine banner']]
    const progress=visitor?row('Sign in to claim rewards.',act('Sign in with Google',preview)):
      `${row(`<b>${days} of 28 days claimed</b>`,today?'Day claimed. Come back after 00:00 UTC.':act('Claim today',()=>change(s,{today:true}),'primary write'))}${meter(days,28,'Days claimed')}<p>Claim one day at a time. Missed days don’t reset your progress.</p>`
    const getTrack=()=>modal('Winter pass · $4.99 USD',`<div class="stack"><p>Account-bound cosmetics. Sales end 27 December, 00:00 UTC.</p>
      <p>You can still claim rewards you’ve earned.</p>${act('Continue to PayPal',()=>change(s,{pending:true}),'primary write')}${link('Back to Season pass','pass',1)}</div>`)
    return card(row('<h2>Winter pass</h2>',link('Daily reward','daily'))+'<p>Ends 29 December, 00:00 UTC</p>'+progress)+
      rewards.map(([n,label])=>{
        const frame=label.toLowerCase().replace(' ','-'),locked=visitor||n>days||i&&!s.unlocked
        const control=locked?`<span class="muted">${n>days?'Locked':'Track needed'}</span>`:
          !s[label]?act('Claim reward',()=>change(s,{[label]:true}),'primary write'):label==='Winter Supporter'?link('Wear title','title'):
            act(s.worn===label?'Take off':'Wear',()=>change(s,{worn:s.worn===label?'':label}),'write')
        return card(row(`${pic(frame,36)}<div><small>Day ${n}</small><h3>${label}</h3></div>`,control))
      }).join('')+
      (i?card(s.unlocked?'Cosmetic track unlocked.':`<b>$4.99 USD · One-time purchase</b>Sales end 27 December, 00:00 UTC
        ${visitor?link('Supporter shop','shop'):s.pending?'Payment pending. '+act('Check payment',()=>change(s,{unlocked:true}),'write'):act('Get cosmetic track',getTrack,'primary write')}`):'')+
      '<p>Days you’ve already claimed count for both tracks.</p>'+(visitor?'':link('All your banners, pets and skins · My gladiator › Cosmetics ›','gladiator',7))
  })
  page('account','Account','settings',['Account'],(i,s)=>{
    if(s.state==='visitor'||s.signedOut)return card(act('Sign in with Google to join',preview)+link('Game Info','info')+link('Season pass','pass'))
    if(s.state==='empty')return card(link('Create your gladiator','gladiator')+act('Sign out',()=>change(s,{signedOut:true}),'write'))
    return card(row(`<h2>Aster</h2>`,link('My gladiator','gladiator'))+
      `<div class="line">${pic('stamina')}104 / 104 ${pic('money')}100 ${pic('renown')}25 ${pic('clock')}39:58</div>
      ${meter(104,104,'Stamina')}<p>Stamina 104 of 104 · a Rest refills it</p>`+
      row('Clock',choose(s,'clock',['12-hour','24-hour']))+row('Patch 2.0.3',link('Patch history ›','messages',1))+
      row(link('Messages','messages')+link('Daily reward','daily'),link('Game Info','info')))+
      (s.state==='overflow'?card(row('Patch update available',act('Reload',preview))):'')+
      '<p>Local preview: no account is signed in.</p>'+
      `<details ${s.state==='confirm'?'open':''}><summary>Signed-in controls</summary>${act('Sign out',()=>change(s,{signedOut:true}),'write')}</details>`
  })
  const friends={list:['Cassia'],blocked:[],sent:[],incoming:['Galen'],spars:{}}
  const free='Free: no stamina, no schedule slot, no rewards.'
  const visitProfile=name=>{window.actor=name;go('profile')}
  const remove=(list,name)=>list.filter(value=>value!==name)
  const block=name=>confirm(`Block ${name}?`,'You won’t get friend requests or spar invites from this player.','Block player',()=>{
    friends.list=remove(friends.list,name);friends.sent=remove(friends.sent,name);friends.incoming=remove(friends.incoming,name)
    friends.blocked.push(name);delete friends.spars[name];go('friends',3)
  })
  const unblock=name=>act('Unblock',()=>change(friends,{blocked:remove(friends.blocked,name)}),'write')
  const spar=name=>confirm(`Invite ${name} to spar?`,free,'Send invite',()=>{friends.spars[name]='sent';go('friends',2)})
  const manage=name=>modal(`Manage ${name}`,`<div class="stack">${act('Remove friend',()=>{
    confirm(`Remove ${name}?`,'Remove this gladiator from your friends list.','Remove friend',()=>change(friends,{list:remove(friends.list,name)}))
  },'write')}${act('Block player',()=>block(name),'danger write')}${act('Cancel',()=>{})}</div>`)
  const replayFrom=window.playSample=(bout,kind='Arena',sequence=replay)=>{activeFights=sequence;selectedBattle=bout;replayKind=kind;go('replay')}
  page('friends','Friends','gladiators',['Friends','Requests','Spars','Blocked players'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    const empty=s.state==='empty',long=s.state==='overflow'
    const content=[]
    const action=(name,html,note='')=>content.push(card(row(`${pic('guardian',32)}${act(escape(name),()=>visitProfile(name))}`,html)+(note?`<p>${note}</p>`:'')))
    if(!empty){
      if(!i){
        const collection=long?Array.from({length:18},(_,j)=>`Friend ${j+1}`):friends.list
        const page=long?(s.list||0):0
        collection.slice(page*5,page*5+5).forEach(name=>action(name,
          friends.spars[name]&&friends.spars[name]!=='closed'&&friends.spars[name]!=='replay'?link('See invite','friends',2)+act('Manage',()=>manage(name),'write'):act('Invite to spar',()=>spar(name),'primary write')+act('Manage',()=>manage(name),'write')))
        if(long)content.push(row(`Page ${page+1} of 4`,(page?act('Back',()=>change(s,{list:page-1})):'<button disabled>Back</button>')+(page<3?act('Next',()=>change(s,{list:page+1})):'<button disabled>Next</button>')))
      }
      if(i===1){
        if(friends.incoming.length)content.push('<small>Incoming</small>')
        for(const name of friends.incoming)action(name,act('Accept',()=>{friends.incoming=remove(friends.incoming,name);friends.list.push(name);go('friends')},'primary write')+
          act('Decline',()=>change(friends,{incoming:remove(friends.incoming,name)}),'write'),`${name} sent you a friend request.`)
        if(friends.sent.length)content.push('<small>Sent</small>')
        for(const name of friends.sent)action(name,act('Cancel request',()=>change(friends,{sent:remove(friends.sent,name)}),'write'),'Friend request sent')
      }
      if(i===2){
        const list={...friends.spars}
        if(s.state==='confirm'&&list.Cassia===undefined)list.Cassia='request'
        for(const [name,status] of Object.entries(list)){
          const end=()=>change(friends.spars,{[name]:'closed'})
          if(status==='request')action(name,act('Accept',()=>change(friends.spars,{[name]:'replay'}),'primary write')+act('Decline',end,'write'),`${name} invited you to spar. ${free}`)
          if(status==='sent')action(name,act('Cancel invite',end,'write'),'Spar invite sent')
          if(status==='replay')action(name,act('Watch replay',()=>replayFrom(0,'Friendly spar'),'primary'),'Replay ready')
        }
      }
      if(i===3)friends.blocked.forEach(name=>action(name,unblock(name)))
    }
    const none=['No friends yet. Open a gladiator’s card to send a friend request.','No friend requests.','No spar invites or replays.','No blocked players.']
    return (s.state==='confirm'&&i===0?card(row('Invite Cassia to spar?',act('Send invite',()=>{friends.spars.Cassia='sent';go('friends',2)},'primary write')+act('Cancel',()=>state('normal')))+free):'')+
      (content.join('')||card(none[i]))+row(i<2?link('Find a gladiator','gladiators'):link('← Friends','friends'),i===0?link('Blocked players','friends',3):'')
  })

  const attrs=['Strength','Agility','Vitality','Endurance','Precision']
  const stats=['Health','Damage','Attack speed','Armor','Aim','Critical','Critical damage']
  const mine=['123','13','every 1.12 s','None','—','3% of hits','+57%']
  page('profile','Profile','gladiators',['Profile','Compare','History'],(i,s)=>{
    const name=typeof window.actor==='string'&&window.actor?window.actor:'Cassia',owner=name==='Aster',visitor=s.state==='visitor'
    const actor=escape(name)
    const [job,level,league,now]=owner?['Guardian',1,'Bronze','Training']:campActors[name]||['Guardian',1,'Bronze','At camp']
    const [,,rank,lv,rating,,wins,losses]=roster[name]||[]
    const known=owner||rank===league.toLowerCase()&&lv===Number(level)
    const gear=owner?'Rare Spear':name==='Cassia'?'Axe, shield, light armor':known?roster[name][1].map(v=>v.replace('-',' ')).join(', '):'Not available'
    const actorPortrait=()=>`<div style="width:96px;max-width:100%">${portraitFor(name)}</div>`
    const cardBack=()=>link('‹ Back to their card','profile')
    if(i===1){
      const compare=(labels,values)=>`<div class="duo-data"><small>Detail</small><b>Aster</b><b class="gold">${actor}</b>
        ${labels.map((key,j)=>`<span>${key}</span><b>${values[j]}</b><b>${owner?values[j]:'—'}</b>`).join('')}</div>`
      return row(`<h3>Compare · You and ${actor}</h3>`,cardBack())+(visitor?privateNotice():
        `<div class="grid">${card('<small>Attributes</small>'+compare(attrs,[2,2,2,2,2]))}${card('<small>Stats</small>'+compare(stats,mine))}</div>`+card(row('Worn gear',`Rare Spear · ${gear}`)))
    }
    if(i===2){
      const kind=s.history||0
      const rows=[['vs Varro','vs Cassia','vs Iron Warden'],['Semifinal','Final'],['Ruined Outpost','Woodland Path','Mountain Pass']][kind]
      return row(`<h3>${actor}’s history</h3>`,cardBack())+choose(s,'history',['Arena','Tournament fights','Expeditions'])+
        '<p>Newest first. Replays are kept for 7 days. ▶ Watch shows where a replay is still kept. Last 90 days, NPC and bot bouts included.</p>'+
        (s.state==='empty'||!known?card(['No Arena bouts yet','No tournament battles yet','No expeditions yet'][kind]):
          rows.map((label,j)=>card(row(`<b>${label}</b>`,act('▶ Watch',()=>replayFrom([1,0,2][j]),'primary')))).join('')+card('Replay no longer kept · Result'))
    }
    if(s.state==='empty')return card('This profile is not available right now.')
    const showoff=()=>modal(`✦ ${actor}`,`<div class="stack">${actorPortrait()}<h3>Worn gear</h3>${gear}<h3>Titles</h3>${owner?earned.join(' · '):'Not available'}<h3>Achievements</h3>${owner?'18 Arena wins · 34 expeditions won':'Not available'}</div>`)
    const social=visitor?'':owner?link('My gladiator','gladiator')+link('Schedule','schedule'):
      friends.blocked.includes(name)?unblock(name):
      (friends.list.includes(name)?act('Manage',()=>manage(name)):friends.sent.includes(name)?link('Friend request sent','friends',1):friends.incoming.includes(name)?link('See request','friends',1):
        act('Add friend',()=>{friends.sent.push(actor);paint()},'write'))+act('Block player',()=>block(actor),'write')
    return `<div class="grid">${card(`<div class="line">${actorPortrait()}<div><h2>${actor}</h2><p>${job} · Level ${level} · ${league} league</p></div></div>`+
      row(act('✦ Showoff card',showoff),act(s.following===name?'Following ✓':'Follow',()=>change(s,{following:s.following===name?'':name}),'primary'))+
      `<p>${job==='Berserker'?'Strength +10%':job==='Guardian'?'Vitality +5% · Endurance +5%':'Agility · Precision'}</p>`+
      row('<small>Gear</small>',gear))}${card(`<small>Record</small>${row('Now',now)}${row('Rating',known?rating:'Not available')}${known?row('Arena record',`${wins}–${losses}`):''}${row('History',link('See all','profile',2))}`+
      details('Attributes',owner?attrs.map(v=>row(v,2)).join(''):'Not available')+details('Stats',owner?stats.map((v,j)=>row(v,mine[j])).join(''):'Not available'))}</div>`+
      row(visitor||owner?'':link('Compare with mine','profile',1)+act('Spar a copy',()=>confirm('Practice fight',free,'Fight',()=>replayFrom(0,'Practice'))),link('History','profile',2))+
      more(`<div class="line">${social}${link('Watch bout','replay')}${link('Gladiators','gladiators')}</div>`)
  })
  page('away','While you were away','results',['Welcome back'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    if(s.state==='empty')return card('No results yet.'+act('Got it',back,'primary'))
    return row('<h3>2 d 0 h · 12 results</h3>',link('See all results','results'))+
      `<div class="grid">${card(`<div class="line"><div style="width:88px">${portraitFor('Aster')}</div><div><h2>Aster</h2><p>Guardian · Silver league</p></div></div>
        <small>Level up</small>${row('<b>Level 6 → 7</b>','<b class="good">+348 XP</b>')}${meter(168,700,'XP')}168 / 700 XP
        <div class="line">${pic('money')}+66 gold ${pic('renown')}+37 renown</div>`+
        `<small>New items · 4</small><div class="line">${['spear','helmet','boots-light','salvage'].map(k=>pic(k,32)).join('')}</div>
        <p>Rare Spear, Uncommon Iron helmet, Common Light boots, Salvage</p>`)}
        ${card([['arena','Arena','2 won · 1 lost · rating +14'],['tournament','Silver Tournament','3rd place'],['expedition','Ruined Outpost ×5','4 won · back with 3 items'],['shield','Wolf Den','your party won · 1 item'],['training','Training ×2','+2 attribute points to spend']].map(([key,title,detail])=>`<div class="line">${pic(key)}<div><b>${title}</b><p>${detail}</p></div></div>`).join('')+'<b class="gold">✦ New title · Rare Find</b>A first Rare item')}</div>`+
        card(row('Rested once instead of the Ruined Outpost expedition. Not enough stamina.',link('Open schedule','schedule'))+
        row('2 new messages, one is the team’s answer to your feedback',link('Read','messages')))+row(link('Open My gladiator','gladiator'),act('Got it',back,'primary'))
  })
  const titles=[
    ["WEAR NOTHING","No title","Show your name only.",""],
    ["SPECIAL","Founder","Made in Season 1",""],
    ["SPECIAL","Old Guard","100 days in camp","21 of 100 days"],
    ["SPECIAL","Bannerman","Own the Arena banner","Renown shop · 50 renown"],
    ["EXPEDITIONS","Wanderer","10 expeditions won",""],
    ["EXPEDITIONS","Pathfinder","50 expeditions won","34 of 50"],
    ["EXPEDITIONS","Trailblazer","200 expeditions won","34 of 200"],
    ["EXPEDITIONS","Wolfbane","25 wins on Woodland Path","21 of 25"],
    ["EXPEDITIONS","Raider's Bane","25 wins on Ruined Outpost","13 of 25"],
    ["EXPEDITIONS","Troll-Slayer","25 wins on Mountain Pass","Opens at level 10"],
    ["DUNGEONS","Den Breaker","Beat Alpha of the Den (Wolf Den)","Opens at level 3"],
    ["DUNGEONS","Warlord's End","Beat the Raider Warlord (Raider Stronghold)","Opens at level 7"],
    ["DUNGEONS","Kingslayer","Beat the Troll King (Troll Hall)","Opens at level 12"],
    ["DUNGEONS","Dungeoneer","25 dungeon clears","0 of 25"],
    ["DUNGEONS","Aerie rescuer","Save Prince Tavin","0 of 1"],
    ["TRAINING","Tiro","10 Trainings",""],
    ["TRAINING","Disciplined","100 Trainings","46 of 100"],
    ["TRAINING","Doctore","400 Trainings","46 of 400"],
    ["ARENA","Bloodied","A first Arena evening won",""],
    ["ARENA","Crowd-Pleaser","25 Arena evenings won","18 of 25"],
    ["ARENA","Lion of the Arena","100 Arena evenings won","18 of 100"],
    ["ARENA","Invictus","5 Arena evenings won in a row","Best run 3 of 5"],
    ["TOURNAMENTS","Finalist","Reach a tournament final",""],
    ["TOURNAMENTS","Victor","Win a tournament","0 of 1"],
    ["TOURNAMENTS","Triumphator","Win 5 tournaments","0 of 5"],
    ["SEASONS","Medalist","A season top-three place","0 of 1"],
    ["SEASONS","Champion","A season first place","0 of 1"],
    ["SEASONS","Thrice-Crowned","3 season first places","0 of 3"],
    ["GEAR COLLECTION","Collector","10 distinct items ever owned",""],
    ["GEAR COLLECTION","Curator","40 distinct items ever owned","14 of 40"],
    ["GEAR COLLECTION","Antiquarian","100 distinct items ever owned","14 of 100"],
    ["GEAR COLLECTION","Tempered","Every tier (1, 5, 10) of one item","Best item: 2 of 3 tiers"],
    ["GEAR COLLECTION","Connoisseur","Common, Uncommon and Rare of one item at one tier","Best item: 2 of 3 rarities"],
    ["GEAR COLLECTION","Rare Find","A first Rare item",""],
    ["WEALTH","Moneyed","1,000 gold earned",""],
    ["WEALTH","Patrician","4,000 gold earned","1,240 of 4,000"],
    ["WEALTH","Croesus","12,000 gold earned","1,240 of 12,000"],
  ]
  let currentPicker
  const radio=(group,value,selected,art,description,locked=false)=>`<label class="card duo-choice">
    <input type="radio" name="${group}" value="${escape(value)}" ${selected?'checked':''} ${locked?'disabled':''}>
    ${art}<div><b>${escape(value)}</b><p>${description}</p></div></label>`
  document.addEventListener('change',event=>{
    const input=event.target
    if(input.matches('.duo-choice input')&&currentPicker){
      const key=input.name
      change(currentPicker,{[key]:input.value})
      document.querySelector(`.duo-choice input[name="${key}"]:checked`)?.focus({preventScroll:true})
    }
    if(input.closest('.role-gear')){
      const [stance,weapon,shield]=input.closest('.role-gear').querySelectorAll('select')
      const both=weapon.value.startsWith('Bow')
      if(both)shield.value='Empty'
      shield.disabled=both
      const note=document.querySelector('[data-gear-note]')
      if(note)note.textContent=both?'Bow equipped.':currentPicker.role==='Ranger'?'Equip a bow to use Ranger abilities.':''
    }
  })
  page('title','Choose your title','tournaments',['Earned · 8','All · 36'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    currentPicker=s
    const worn=s.worn||'Founder',title=s.titleChoice||worn
    const rows=titles.filter(([,name,,progress])=>s.state==='empty'?name==='No title':i||!progress)
    const controls=row(title===worn?'You wear this now':'Preview',act('Cancel',()=>{s.titleChoice=worn;back()})+
      (title===worn?'<button disabled>Wear title</button>':act('Wear title',()=>{s.worn=title;back();toast(title==='No title'?'You now wear no title.':`You now wear ${title}.`)},'primary write')))
    return `<div class="grid">${card(row(`<div style="width:64px">${portraitFor('Aster')}</div><small>In the camp</small>`,`<b>${title==='No title'?'':`<span class="duo-name">${title}</span><br>`}Aster</b>`))}
      ${card(row('<small>In menus</small>',`<h3>Aster</h3><b class="gold">${title}</b>`))}</div>${controls}`+
      rows.map(([family,name,line,progress],j)=>(rows[j-1]?.[0]===family?'':`<small>${family}</small>`)+
        (progress?card(row(`<b>${name}</b>`,`<span class="gold">${progress}</span>`)+`<p>${line}</p>`):radio('titleChoice',name,title===name,'',line+(name==='No title'?'':' · ✓ Earned')))).join('')+
      (i?'<p>4 more arrive later: 2 in the Deep, Outfitter with the new gear, and Legend-Bearer if a Legendary rarity ever comes.</p>':'')
  })
  const roles={
    Tank:['Draw enemy attacks.',3,18,'Try a sword, shield and Defensive stance.',['Stand Firm','Draw single attacks for a short time and take less damage.'],['Shield Line','Reduce damage from enemy sweeps.']],
    Summoner:['Call a spirit for extra damage.',1,6,'Try a light weapon and armor.',['Call Ember Spirit','Call a spirit that deals Ember damage.'],['Call Frost Spirit','Call a spirit that deals Frost damage.']],
    Buffer:['Strengthen your allies.',1,0,'Try a light weapon and Balanced stance.',['Rally','Boost your party’s next attacks.'],['Ward','Reduce the next hit on each ally.']],
    Ranger:['Deal ranged damage with a bow.',1,0,'Try a bow and light armor.',['Longshot','Fire a stronger shot with your bow.'],['Split Shot','Shoot a second enemy when one is in reach.']]
  }
  page('role','Choose a role','gladiator',['PvE roles'],(i,s)=>{
    if(s.state==='visitor')return privateNotice()
    currentPicker=s
    const name=s.role||'No role',role=roles[name],locked=s.state==='empty',custom=s['gear'+name]===1
    const saved=()=>{s.saved=name;toast('Role saved for your next departure.')}
    let info='<h3>No role</h3><b>Gear tip</b><p>A one-handed weapon and shield can help you last through several fights.</p>'
    if(role){
      const [,level,xp,tip,a,b]=role,max=level===3?30:10
      const skill=s['ability'+name]||a[0]
      info=row(`<h3>${name}</h3>`,`Level ${level}`)+`${xp} / ${max} role XP${meter(xp,max,'Role XP')}
        <small>Abilities</small><p>Choose one ability.</p>`+[a,b].map(([label,line],j)=>{
          const off=level<3&&j===1
          return radio('ability'+name,label,label===skill,pic('pve-ability-'+label.toLowerCase().replaceAll(' ','-')),line+(off?' Level 3 needed.':''),off||locked)
        }).join('')+`<small>PvE build</small><p>${tip}</p>`+choose(s,'gear'+name,['Use worn gear','Set PvE gear'])+
        (custom?`<div class="grid role-gear">${select('Stance',['Balanced','Offensive','Defensive'])}${select('Weapon',['Empty','Sword, level 1 common','Bow, level 1 common'])}
          ${select('Off hand',['Empty','Round shield, level 1 common'])}${['Head','Body','Feet'].map(v=>select(v,['Empty'])).join('')}</div>`:'')+
        `<p data-gear-note>${name==='Ranger'?'Equip a bow to use Ranger abilities.':''}</p><p>Entry stamina uses worn gear.</p>`
    }
    return row('For expeditions and dungeons.',locked?'<button disabled>Save role</button>':act('Save role',saved,'primary write'))+
      (locked?'<p>Reach gladiator level 3 to choose a role.</p>':'')+
      `<div class="grid"><div class="stack" style="align-self:start">${radio('role','No role',!role,'','',locked)}${Object.entries(roles).map(([key,[purpose,level]])=>
        radio('role',key,key===name,pic('pve-role-'+key.toLowerCase(),36),`Level ${level} · ${purpose}`,locked)).join('')}</div>
        ${card(info+act('Back',back))}</div>`
  })

  let activeFights=replay,selectedBattle=1,replayKind='Arena',playTimer
  const time=ms=>`0:${String(Math.floor(ms/1000)).padStart(2,'0')}`
  page('replay','Replay controls','arena',['Replay'],(i,s)=>{
    clearInterval(playTimer)
    if(s.state==='empty')return card('Replay no longer kept. The result and rewards stay in your history for 90 days.'+act('‹ Back',back))
    const bout=activeFights[selectedBattle],duration=Math.ceil((bout.duration+1000)/1000)*1000
    const state={position:s.state==='confirm'?duration:selectedBattle===1?2000:0,speed:1,playing:false}
    const reset=index=>{selectedBattle=index;paint()}
    const update=()=>{
      const root=document.getElementById('replay-demo')
      if(!root||!root.isConnected||root.closest('[hidden]')){clearInterval(playTimer);return}
      const el=selector=>root.querySelector(selector)
      const ended=state.position>=duration
      if(ended)state.playing=false
      const hp=bout.start.map(p=>p[0]),lines=[]
      for(const [at,side,amount,after] of bout.events){
        if(at>state.position)break
        hp[1-side]=after
        lines.push(`${(at/1000).toFixed(2)} s · ${bout.names[side]} ${amount?`hits ${bout.names[1-side]} for ${amount} damage.`:'misses.'}`)
      }
      el('[data-log]').innerHTML=lines.map(line=>`<p>${line}</p>`).join('')||'No hits yet.'
      hp.forEach((value,j)=>{
        el(`[data-hp="${j}"]`).value=value
        el(`[data-health="${j}"]`).textContent=`${value} / ${bout.start[j][0]}`
      })
      el('input').value=state.position
      el('output').textContent=`${time(state.position)} / ${time(duration)}`
      el('.duo-play').textContent=state.playing?'Ⅱ Pause':'▶ Play'
      el('.duo-speed').textContent=`${state.speed}×`
      el('[data-end]').hidden=!ended
      el('[data-wait]').hidden=ended
    }
    const seek=value=>{state.position=Math.max(0,Math.min(duration,value));update()}
    const play=()=>{
      if(state.position===duration)seek(0)
      state.playing=!state.playing
      clearInterval(playTimer)
      if(state.playing)playTimer=setInterval(()=>{
        seek(state.position+100*state.speed)
        if(!state.playing)clearInterval(playTimer)
      },100)
      update()
    }
    const speed=()=>{state.speed=state.speed===4?1:state.speed*2;update()}
    const steps={p:()=>selectedBattle>0&&reset(selectedBattle-1),n:()=>selectedBattle+1<activeFights.length&&reset(selectedBattle+1),k:play,' ':play,f:speed,end:()=>seek(duration)}
    requestAnimationFrame(()=>{
      const root=document.getElementById('replay-demo')
      if(!root)return
      root.onkeydown=event=>{
        const key=event.key.toLowerCase()
        if((event.target.matches('button,input')&&key===' ')||!Object.hasOwn(steps,key))return
        event.preventDefault();steps[key]()
      }
      root.querySelector('input').oninput=event=>seek(Number(event.target.value))
      update()
    })
    const [left,right]=bout.names
    const fighter=(name,j)=>`<div><b>${name}</b> · <span data-health="${j}"></span><progress data-hp="${j}" class="duo-progress" max="${bout.start[j][0]}"></progress></div>`
    const stage=`<div class="duo-stage"><div>${sprite('closeups',replayKind==='Tournament'?'tournament':'arena',740)}</div>
      <div style="width:124px">${portraitFor(left)}</div><div style="width:124px">${portraitFor(right)}</div></div>`
    const playButtons=(selectedBattle?act('‹ Previous bout',steps.p,'duo-prev'):'<button disabled>‹ Previous bout</button>')+act('▶ Play',play,'duo-play primary')+(selectedBattle+1<activeFights.length?act('Next bout ›',steps.n,'duo-next'):'<button disabled>Next bout ›</button>')
    const start=['Health at start','Armor','Weapon damage','Attack interval'].map((label,j)=>`<span>${label}</span>${bout.start.map(values=>`<b>${j===3?(values[j]/1000).toFixed(2)+' s':values[j]}</b>`).join('')}`).join('')
    return `<div class="stack" id="replay-demo" tabindex="0">
      ${row(`<h3>${left} vs ${right}</h3>`,act('‹ Back',back))}<small>${replayKind}</small>
      <div class="between">${fighter(left,0)}${fighter(right,1)}</div>${stage}
      <input type="range" style="width:100%;accent-color:#ffcf79" aria-label="Replay position" min="0" max="${duration}" step="100">
      ${row(playButtons,`<output></output>${act('1×',speed,'duo-speed')}${act('⚑ Result',steps.end)}`)}
      <div data-wait>The result appears when the fight ends, or now with ⚑ Result.</div>
      <div data-end hidden>${row(`<h3>${bout.names[bout.winner]} wins</h3>`,act('Watch again',()=>{seek(0);play()},'primary')+link('Results','results'))}</div>
      ${details('Fighters at the start',`<div class="duo-data"><small>Detail</small><b>${left}</b><b>${right}</b>${start}</div>`)}
      ${details('Combat log','<div data-log></div>')}${details('Shortcuts','Play or pause with K or Space. P and N change bouts. F cycles speed. End skips to the result.')}</div>`
  })
})()
