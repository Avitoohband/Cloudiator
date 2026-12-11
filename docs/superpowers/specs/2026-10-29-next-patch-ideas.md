# Next-patch ideas (Avi, 2026-10-29) — collected, not yet designed

See the [Cloudiator roadmap](../../ROADMAP.md) for the consolidated release history and future plans.

Avi's list after the game-messages release, in his order, with Claude's reading. Nothing here is designed or planned yet;
the UI items get a clickable mockup over a real screenshot before Avi approves them (his rule).

1. **Party PvE dungeons (big; needs its own design).** Avi: "Party for pve dungeons and run system for the dengine majors for
   expeditions working sumoners and keep it balance". Claude's reading (to confirm with Avi): gladiators can form a party
   for PvE dungeons; dungeon runs with major (boss) encounters as a new kind of expedition; keep it balanced for party size.
   **Summoners (Avi, 2026-10-29): a future class** that summons spirits or animal spirits, like warlocks. "That's for the
   future": not part of the party-dungeon design; design it as its own class later.
2. **Announce a new player.** When a new gladiator arrives in the camp, everyone sees an announcement.
3. **Watch an expedition while it runs.** A better way to watch the expedition in progress: a button on screen while my
   gladiator is away on an expedition that opens the live expedition view.
4. **Class bonuses on My gladiator.** Show the class's bonuses on the My gladiator page, and the class's suggested point
   distribution there too (the creation dialog already suggests one).
5. **Phone: tap my name for the bar.** On a phone, tapping my name opens the same bar as on a PC (stamina and the rest).
6. **Rest shows its stamina.** Write how much stamina a rest gives.
7. **12-hour / 24-hour clock.** A setting to switch the times shown between 12-hour and 24-hour.
8. **Players count.** Show the number of players in the Players menu.

Already noted earlier for a future patch (HANDOFF): a named team of bot gladiators (AI players) to make the camp livelier.
Still open in the current plan: Task 10, expedition replays that show the whole trip (leaving camp, the fights, coming back,
resting), design and mockup first. Items 3 and Task 10 overlap (watching an expedition) and should be designed together.

Avi, 2026-10-29: "Yes, you can plan them." Planning starts with a design pass (code map + clickable mockups over real screenshots for the UI items), then a spec and a plan.

Avi, 2026-10-29 after the mockups (local clickable page over 37 real screenshots) and the party-dungeon proposal: "yes, and
your recommendations, go". Decisions: (1) announce a new player during their first slot only (no database change); (2) the
whole-trip replay runs about 1¼ minutes (walking sped up, fights at real speed); (3) the 12/24-hour setting is per device;
(4) a dungeon run is 3 rooms then a boss in one afternoon; (5) automatic grouping plus hired fighters first, friend invites
later; (6) dungeons in the afternoon only; (7) a party that loses to the boss still gets paid for the rooms it cleared;
(8) friends in a party may see each other's planned dungeon, only within the party (with invites, later). Next: Patch A (items
2-8 + whole-trip replay, no migration) and Patch B (party dungeons MVP, M26), each with a spec and a plan, then build.

9. **Arena replays, more comfortable to watch (Avi, 2026-10-29).** "there need to be more comfort way to see my arena replays." To design with a clickable mockup over the real replay screens (how players find their Arena replays, and the viewer itself); reuse Patch A's replay bar where it fits.

Avi, 2026-10-29, after the Arena-replay mockup (`.superpowers/design/2026-10-29-arena-replays/mockups.html`, over real
screenshots): (1) "My bouts" rows show Won/Lost and the rating change (no spoiler hiding); (2) a replay ends on the result
card with Watch again / Next bout / Back (no autoplay); (3) build it as a small patch right after Patch A, reusing Patch A's
replay bar, before Patch B. Next: spec and plan for that patch.

More ideas from Avi, 2026-10-29 (collected, not yet designed):

10. **A rotating schedule.** "an option to form a dynamic schedule. Like 3 days different schedule routine": a routine of
    several different days (for example 3) that repeats, instead of one day's plan.
11. **Undo a purchase.** "an undo button for buying things": take back a purchase just made (shops; the market needs care,
    since another player was paid).
12. **How many I already have.** "if I have an item that is showing in the market or shops, show how much I currently have
    from the same item": the owned count beside each market and shop listing.

Bug from Avi, 2026-10-29 (production, phone): the attribute points can't be added. Typing any number resets it to the
most. Wanted: +1 and +5 beside each attribute (wrapping to a second row on a phone if needed), and typing still possible.
Being fixed as a hotfix from the release branch (`claude/points-hotfix`).

Avi, 2026-10-29: the Arena-replay spec and plan (`docs/superpowers/specs/2026-10-29-arena-replays-design.md`,
`docs/superpowers/plans/2026-10-29-arena-replays.md`) are approved ("Ok"). It ships as patch 1.5, after Patch A (1.4) and
before Party dungeons (1.6).

Economy and progression feedback from Avi, 2026-10-29 (collected; an economy design pass follows):

13. **Gold harder to get**, so it matches the tournament prizes: "about gold, it should be harder to get, so it match the
    trounements prises".
14. **A skins shop for renown**: "about renown, start the skins shop".
    **Superseded 2026-11-25:** Avi chose $2.99 each in the Supporter shop for the 2.0 launch skins (idea 112).
15. **More PvE**: "we need to develop the pve aspect more".
16. **Higher leagues, higher prizes**: "higher leagues have higher prises".
17. **Lower prizes and lower expedition gold**: "again the prises should be lower and the gold from expeditions".
18. **Harder progression**: "the game should be harder to progress".

Gear feedback from Avi, 2026-10-29 (collected; a gear design pass follows, aligned with the economy pass):

19. **More gear**, "much more clothes, and weapons": "we need to add more gear".
20. **Attribute requirements**: "certain gear demands certain attributes to wear".
21. **New weapons**: "also new weapons".

More from Avi, 2026-10-29:

22. **A respec offered in a message**, with an explanation of which attributes suit which class, coming with a video: "respec
    option for attributes in messages with explanation about which attrubutes good for which class. it will come with video."
    (Like 1.3's free look change from a patch note. It fits the gear-requirement change, ideas 19-21.) Avi approved a class
    guide in the 2.0 cap release message on 2026-11-25 (idea 110).
23. **New classes ahead, maybe**: "maybe new classes ahead" (summoners are already noted as a future class).
24. **A suggested spread per class in the attributes section**: "the attributes section should have suggestion for spread
    attributes for each class". Built in 1.4 (Patch A Task 5): the class card's "of every 10 points" split on My gladiator, and
    "Suggested for {Class}" with Undo in the Build panel.

25. **Long endgame dungeons (Avi, 2026-10-29).** "a player could go the dungeon, it takes a whole day, even more than a day. he
    going thorugh stages there. every few levels there is mini boss, and there is the dungeon final boss at the end which is
    high level gladitor, or monster. big prises at the end, those dungeos are super hard and not for early game at all."
    Different from 1.6's party dungeons (3 rooms and a boss in one afternoon): a multi-day delve of many stages, mini bosses
    every few stages, a final boss, big prizes, endgame only. Goes into the PvE part of the economy pass, then its own design.

26. **Titles a gladiator wears (Avi, 2026-10-30).** "I want to add titles that gladiator wear and it shows something. From
    tournaments. Dungeons, number of expeditions, number of training and more. A unique title for the first batch of players
    that they are the test group." Earned titles (tournament wins, dungeon clears, expedition and Training counts, and more);
    a gladiator wears one, shown with its name; a unique founders' title for the first batch of players (the test group).
    Today only the season "champion" title exists (prestige, Task 21). Avi added: "Titles for gear collection as well" and "For amount of gold".

27. **More NPCs, more guards (Avi, 2026-10-30).** "Add more npcs. More guards".
28. **A bigger camp map.** "i want to make the map bigger".
29. **Future facilities where the trees are.** "also where there are trees in the camp, in the future it will be new
    facilities": the wooded parts of the camp are reserved as plots for new buildings later.

More from Avi, 2026-10-30 (collected for the plans, not yet designed):

30. **Player support.** "Add players reach out support option": a way for players to contact support from the game.
31. **A watch mode for the Arena and tournaments, for streams.** "a button when arena is live which shows different battle
    and a text narration it, who's fighting, wins, blows and more": while the Arena is live, a button opens a spectator view
    that moves between bouts, with a running text commentary (who fights, the blows, the winner). It builds on 1.5's replay
    viewer.
32. **Stream the game 24/7 on YouTube (to check).** "checking the option to live stream the game 24/7 somehow at YouTube":
    a feasibility check, likely a headless browser on the watch mode (idea 31) pushed to a YouTube live stream on the Indigo
    Labs channel; cost and hosting to be checked.
33. **An NPC "the Champ".** "Add npc 'the champ' - which was the champ of the arena, level unknown": a legendary former Arena
    champion in the camp, level shown as unknown (fits the 1.5.1 camp NPCs and the bigger camp's plots).

34. **An in-game guide (a small wiki) and an explainer clip (Avi, 2026-10-31).** "all of those should be in the game
    details somewhere, maybe a little wiki, when it comes out. also a clip should explain that as well. and what each stat does,
    how agility, precision affect the game, and fights, why someone miss or dodge." Covers: stamina costs per activity and
    overload; what each attribute does (Strength, Agility, Vitality, Endurance, Precision) in numbers; class bonuses; how a
    fight resolves (hit, miss, dodge, critical, armour, attack speed); Rest and the Training cap. The numbers must be read from
    the active rules, never typed by hand.
    On 2026-11-11 Avi confirmed two tabs. **Wiki** explains all game systems and will link to two planned YouTube videos.
    Both videos still need to be produced and linked. **Future Updates** shows the player-facing plan for future patches,
    with patch numbers when decided and a place for unassigned ideas if needed. Avi wants to edit pages inside the game
    and give Codex MCP access to edit the same wiki. The editing and publishing workflow still needs design.

35. **Class quests that raise the class bonus (Avi, 2026-10-31, future).** "quest per class, that improve their class
    bonuses, should be very hard to achieve. for example, Berserker has more % STR and Guardian have 10% endurance instead of 5."
    One long, very hard quest chain per class; finishing it upgrades that class's bonus (Berserker Strength above +10 %,
    Guardian Endurance +5 % → +10 %, Duelist Agility/Precision up). Endgame; fits with the Deep and titles (a title for each).

More from Avi, 2026-10-31 (a pasted list; items already listed are folded into 30-34):

36. **Videos in the guide.** "In the wiki your links to YouTube videos and explanation and links to the patch notes videos on
    YouTube": earlier idea for a broader video archive. The confirmed Wiki scope in idea 34 is two planned YouTube links.
37. **A better inventory with item pictures, and in the shops too.** "Better inventory setup with items appearance. Also in
    shop": each item shown with its picture, in Inventory and in the shops.
    Avi reiterated on 2026-11-01 that inventory item appearance is still wanted later; coordinate this with idea 45.
38. **A look-change option.** "appearance look change option": change look from the menu at any time (today only from the 1.3
    patch note's one free change); maybe priced, or tied to the renown skins shop.
    **Superseded 2026-11-25 for skins:** Avi chose a Skin slot under Looks and paid ownership through the Supporter shop (idea 112).
39. **Support with triage.** Idea 30 plus "with jev to classify those issues": support requests are classified (bug, account,
    balance, idea…) automatically; Avi's word "jev" to confirm.
40. **A world tournament with a statue for the winner.** "World tournament for statue for winner": a big all-leagues
    tournament; the winner gets a statue in the camp (a facility plot, idea 29).
41. **Events.** "Make events": timed in-game events.
42. **Potions for stamina and health.** "Potions for stamina and health": consumables (fits the 1.6 economy and the shops).
43. **Houses, decorations and achievements.** "When camp full, the gladiator rest in house, add decorations and achievements":
    when the camp's beds are full, a gladiator rests in a house; houses can be decorated; achievements.
44. **Guilds and raids.** "Guilds in the future with raids. And special items to sell in market": guilds, raid content, and
    special raid items that can be sold on the market.

Already listed: the watch mode for streams (31), the 24/7 stream (32), the Champ (33), Endurance and load and what each stat
does (34).

Avi, 2026-11-01, added to the future gear/inventory plan:

45. **Gear attributes on hover in My gladiator.** When choosing or switching gear in the My gladiator menu, hovering over
    an item shows that item's attributes/stats. Avi also reiterated that these inventory items should have a visual
    appearance later (idea 37). Keep the requested stat preview and the later item-art work linked when the gear UI is
    designed; keyboard/touch behavior and the concrete presentation are to be settled in that design pass.

Avi, 2026-11-01, added a standalone social feature after the economy patch:

46. **Friends list and friend requests.** "Also need to add friends list and friend request". Avi chose to ship this as a
    standalone feature after the economy patch (1.6). Avi approved the [Friends and free spars mockup](2026-11-25-friends-design.md)
    on 2026-11-25 for 2.0. Open Friends from Gladiators to manage requests and invite an accepted friend to spar (idea 67).
    Both builds are frozen when the friend accepts. Both players can watch the same replay for seven days. Spars cost no
    stamina or schedule slot and give no rewards or rating changes. Dungeon party invitations (idea 107) build on accepted friendships.

47. **Game music, sound effects and Audio settings (Avi, 2026-11-01).** Add music and sound effects, with separate Music
    and SFX volume sliders and independent mute controls in a Settings menu. Avi chose to remember these preferences per
    device, so phone and desktop can differ. Avi approved the [Sound mockup](2026-11-25-audio-design.md) on 2026-11-25 for 2.0.
    Sound starts off. When turned on, music defaults to 30% and effects to 60%. A speaker button toggles sound in camp and
    scene headers. Choose Avi's own Suno songs and a licensed effects pack together with Avi before any download.

Avi's list of 2026-11-12 (pasted), with "compare it with yours, make sure everything is noted ... anything can be included in 1.9
should be in" and "next patch should be a big one, implementing payment as well", then "skip questions, do recommendations".
Numbering continues at 58 because ideas 48-57 live on `claude/task-24`. Items already built or decided are not repeated here:
mark as read, talking NPCs, names and titles, menu pin and position, attack speed (1.8.1), stat and attribute help, the XP bar,
stacks with search and sort, the Wiki and Future Updates, salvage, sleeping straight on the bed, harder dungeons and Arena
evenings. Placement and recommendations are in the [roadmap](../../ROADMAP.md).

58. **Rest without armour?** "Rest no armor?". Read as: a sleeping gladiator is drawn without armour (1.9, client art).
59. **Homes with trophies.** "Home, with tropies, any one can build home and guest friend" (later; builds on idea 43, needs Friends).
60. **Dungeon-only items.** "Items that can only be getting in the dungeons" (2.0, boss chests).
61. **Stripe and Google Pay.** "stripe and google pay for monetization" (2.0 payments; Stripe's support for Israeli sellers is checked first).
62. **What critical damage is.** "What is the dmg of the crit dmg" (1.9: show x1.5).
63. **Raise critical damage.** "add a way to increas crit dmg ?" (2.0 balance).
64. **Less luck, more strategy.** "make the battles not RNG only based ... people could interfier with the battle, strategy wise" (later design; the 2.0 potion setting comes first).
65. **Lower critical chance.** "down the crit rate" (2.0 balance, after the 1.9 simulations).
66. **Feedback.** "feedback mechanism" (moved into 1.9 by Avi on 2026-11-12 and built there, with ideas 30 and 39; idea 76).
67. **Spar a chosen player.** "invite specific player for spar battle (stamina free and slot free)?" (1.9 spars a copy of a gladiator.) Avi approved mutual spar invitations with Friends on 2026-11-25 for 2.0 (idea 46).
68. **Build-test dummy.** "add option to fight with dummy that I choose stats, for checking my build (stamina free)" (1.9 practice fights).
69. **Bag slots for real money or coupons.** "bad slots for real money coupons", read as bag slots (2.0 payments).
70. **PvE roles with abilities.** "pve roles, builds, and abilites (roles: tank, summoner, buffer, adc)" and "parties roles. Tank, etc" (later).
71. **Check damage against the block share.** Avi, in Hebrew: check that the damage calculation against the block percentage is correct. Checked 2026-11-12 by reading the code: one formula, min(2% per armour point, 70%), in combat and on the card; the card does not show the Arena's renown armour bonus (shown in 1.9).
72. **Checks for balance.** "check about the 2 handed advanted of one handed", "check about the weapons from renown", "check for the arena algorithm, matches" (1.9 simulations, 2.0 balance; the Arena matching is the 2.0 Arena evenings).
73. **Pets?** The paid pet follower is in 2.0 payments. Avi approved pettable camp animals for 2.0 on 2026-11-25 (idea 109).
74. **Drop-only gear above level 10.** Avi, 2026-11-12: "I want also items in game, but items that cannot be bought in the store. Items above level 10, like level 12, 15, and more. New armors, new weapons, and all of those." Placed: level 12 tier from dungeon boss chests in 2.0; levels 15-30 with the 2.1 content; shops keep levels 1, 5 and 10.
75. **Security first.** Avi, 2026-11-12: "add also to do before next patch (after 1.9), security measures, pt testing and all derives from those". Placed: a security pass and penetration test after 1.9 and before 2.0 work starts (ROADMAP "Before 2.0").
76. **2.0 is the full release.** Avi, 2026-11-12: "next patch is generally payments and balances, so anything related to payments should be included next as well (dyts, skins, pets and so on.) but for this one, anything non related payments and balance, should be in. next patch might be 2 instead of 1.10 beause it would be the release patch (from open beta to open.) also would consider pay for cloudflrare and supabase for scaling and supporting mass pplayers income". Placed: the payments patch is 2.0 (1.11 is 2.1); Feedback and Buy back move into 1.9 (his choice); dyes, skins and pets join 2.0; scaling prep joins the pre-2.0 security pass. Numbers in ideas above were renamed (1.10 to 2.0, 1.11 to 2.1).

Avi's additions of 2026-11-12/13 (numbering continues after 76).

77. **Compare stats with mine.** "add an option to compare stats with my gladiator and other gladiators in the camp". Placed: 1.9, built (Task 23c): "Compare with mine" on another gladiator's card.
78. **Marketplace as a list with big icons.** "rework the visuality of the free market, to be compile with the inventory and the new shops" and "the items in marketplace should have big icon like the other tabs, but the player who sell should have more emphasize, it still should be a list with all the details and the big iconisuality". Placed: 1.9, built (Task 26); seller fields arrive with M37.
79. **Gladiator history on every card.** "option to see gladiators arena match history\expedition history and tournaments battles history", then "also expedition replays". Placed: 1.9, being built (Tasks 25 and 27): Arena, tournament and expedition history; every kept replay watchable by anyone; rewards and loot of others stay private.
80. **Tournament fights look different.** "for the tournament view, it should look different from the arena match. should be fancier, so people can distinguish" and "for the tournaments, change the scene as well, the battle ground and the crowd". Placed: 1.9, being built (Tasks 27 and 28): gold header band, tournament rows in history, the "League Stands" scene.
81. **Arena league rework.** "and threshholds to get derank in arena league, not only rank up" and "add more league, platinum diamond than champion". Placed: 2.0 with the balance pass: Platinum and Diamond between Gold and Champion; at each season's end the bottom few of a league (lowest win rate, enough bouts) drop one league; a just-promoted gladiator is safe for one season; thresholds and prizes from the 2.0 simulations; new badges and titles with mockups first.

Avi's additions of 2026-11-13 (stamina notices; mockup approved by Avi on 2026-11-13, `.superpowers/design/2026-11-13-stamina-notices/`).

82. **Predict stamina and warn.** "about the stamina, try to predict if could do next action in schedule and a notification both on screen and in schedule on the slot". Placed: 1.9, built (Task 29): the Schedule marks a part that will not run (not enough stamina, or a third Training of a game day) and shows the stamina after the parts that run; a Stamina notice in camp warns before the next slot (Open schedule, dismiss once per slot). Client only, from the Schedule's existing stamina walk.
83. **Say it rested instead.** "if the character should have go expedition or arena, training, whatever, write that he rested instead, cause not enough stamina". Placed: 1.9, built (Task 29): the running Schedule card, the owner's Notifications and the owner's own Results line say "rested instead" and why; other players still see only "finished resting". The numbers ("had 12, needed 30") show on the running card only: after the slot the client cannot read the stamina the boundary found (it is in the private snapshot), so a notification says "Not enough stamina" without them; showing them afterwards would need a server change (not planned).
84. **Expedition or resting? (player report).** A player reported that the game said the gladiator was on an expedition while Follow showed him resting. Finding (2026-11-13): the public data is right; three of the owner's screens misled. The running card showed the planned choice when the slot had become a Rest (fixed by idea 83); after a lost expedition fight the gladiator rests at the safe return point, and the expedition view and away button now say so; and in the minute or two after a slot boundary the owner's screens no longer name the next slot's activity before the server has processed it. Placed: 1.9, built (Task 29).

Avi's additions of 2026-11-13, evening (not built; each needs a mockup first).

85. **Menus with Back and Next.** "remind you : Menus next and backwards instead of scrolling". An older plan (wider menus with previous and next arrows between sections) that Avi asked not to forget: long menus turn into pages with Back and Next instead of long scrolling. Placed: 1.9 (Avi, 2026-11-13, asked whether to hold the release for it: "Inside 1.9, hold the gate"); mockup approved the same evening (`.superpowers/design/2026-11-13-paged-menus/`: rows per page fixed per list, the phone sheet opens tall, sections only for My gladiator and Inventory and shops); being built as plan Tasks 30-33 before the 1.9 gate. Avi's additions: "For list, add an option to show item cap, like 10 items or 50 items", "the circles down could be clicked to go to a certain page right away and not go one by one", and "when hover on the circle, it hints which page is it. And on mobiles, just click, maybe the name pop for a quick second, or if someone hold it with his finger, it show and it can move like that on the pages".
86. **Showoff card.** "in gladiator card, show have an option for Showoff card, big visuality, in the future where people want to showoff their gear and achivements, skins and dye items". An option on the gladiator card that opens a big card: the gladiator drawn large with gear, titles and achievements, and later skins and dyes. Nothing private on it. Placed: *recommended* 2.0, with the cosmetics it shows off.
87. **Marketing the game.** "Add to future plans the marketing thing, how to market the game, like Google Ads, Instagram, maybe through YouTube if it can involve in Steam platform". A marketing plan: Google Ads, Instagram, YouTube, and whether the game can be listed on Steam. Placed: roadmap "Marketing and ads" (internal, so not in the in-game Future Updates); *recommended* after 1.9 ships and before the 2.0 open release; every paid campaign and store listing needs Avi's go.
88. **Ads inside the game.** "how ads can integrate because it's browser, and to make money, like if someone need to watch ad to refill his stamina and things like that at the beginning". Optional rewarded ads in the browser, for example a short ad for a stamina refill. Placed: roadmap "Marketing and ads" and the Future Updates "payments" entry; *recommended* with 2.0 (payments and balance): opt-in only, a daily limit, no combat power, privacy and consent reviewed.
89. **Protect the game from copying and hacking.** "i need to know How to protect my game , so it won't be replicate or hacked". Placed: the roadmap's "Before 2.0" security section (internal, not in Future Updates): Terms of Use and a copyright line in the game, a trademark for the name (Avi's decision and cost), proof of authorship and takedowns of clones, two-step sign-in on admin accounts, and alerts for unusual gains and multi-accounting, on top of the planned review and penetration test.

Avi's addition of 2026-11-14 (not built; needs a mockup first).

90. **Crossover skins and titles.** "i want in the future: Crossover skins? And Crossover titles". Timed crossover events with a partner (another game, a YouTube creator or a brand): skins in the partner's style and a title earned during the event. Placed: roadmap "Camp, social, and events" and Future Updates ("crossovers", no patch number); *recommended* after 2.0, when skins exist (titles are live since 1.7). Each crossover needs the partner's written permission for their characters, names or logos; skins change looks only.
    **Superseded 2026-11-25:** Avi chose original skins for 2.0 and licensed crossover sales after 2.0. An event can optionally offer an earned title (idea 112).
91. **While you were away.** "another thing I want to add, Total achivments pop on screen (exp,money,level, items , and more )from last entrance". A pop-up on return with what each gladiator gained since the last visit (XP and levels, gold and renown, items, fights, tournaments, expeditions). Placed: 1.9 (Avi, 2026-11-14, asked whether it waits for 2.0: "Inside 1.9, hold the gate"); mockup first, then plan Task 35. Future Updates was full (40/40): "Much harder dungeon bosses" and "Gear you cannot buy" were merged into one entry to make room.
92. **A New mark on new titles.** "Have also a tiny new mark near new titles in the titles menu". A small "New" mark beside a newly earned title in the titles menu until the player has seen it. Placed: 1.9 (the patch in progress; client only, plan Task 36).
93. **Watch any tournament.** "Also be able to watch tournament replays even if I not playing". Today a player sees only their own league's bracket (visitors pick a league). Players get the same league picker, opening on their own league, so they can watch any league's bouts. Placed: 1.9 (the patch in progress; client only, plan Task 37). Earlier tournaments within the seven-day replay window: planned for 2.0, the next patch (Avi, 2026-11-15: "yes, plan it for the next patch").
94. **Payments through PayPal.** Avi chose PayPal on 2026-11-16 (Stripe's country list has no Israel). Placed: 2.0 payments, built on the approved 2026-11-08 PayPal design and sandbox plan; card checkout without a PayPal account; Google Pay only where PayPal offers it.
95. **Marketplace buying from level 3.** From the pre-2.0 security review (S-04): one person with many new Google accounts could pass each account's 100 starting gold to a main gladiator by buying his junk item. Avi chose "Buy from level 3 (Recommended)" on 2026-11-16. Placed: 2.0 (security fixes before payments); the starting gold stays for the shops and selling is unchanged.
96. **2.0 mockups batch 1 approved.** Avi, 2026-11-16: "Approve all three" (earlier tournaments, daily reward, Marketplace from level 3), with "Real day, 00:00 UTC" for the daily reward, "Only on tap" (the card never opens by itself) and "Seven days" for earlier tournaments. Placed: 2.0; mockup in `.superpowers/design/2026-11-16-2.0-batch-1/`.
97. **2.0 mockups batch 2 approved.** Avi, 2026-11-17, all "Recommended": approve all four mockups as drawn. (a) A Supporter shop, the 4th section of Inventory and shops, paid through PayPal in the same tab (card without a PayPal account); banner and pet chosen in a "Looks" block in My gladiator › Worn equipment; coupons are redeem codes; Supporter Banner $2.99, camp dog $3.99, +10 bag slots $1.99 or 300 renown, at most 3 times (90 slots); the first pet is a camp dog. (b) Potions: the Healer sells them for gold (about 20 stamina, 15 health; placeholders); stamina +30, at most 2 a game day, from its card or by the stamina bar; the health potion drinks itself in a fight below a share set next to Stance (no manual drink between fights). (c) Salvage from the item card: 1 / 2 / 3 by item level 1 / 5 / 10, +1 uncommon, +2 rare, account-bound gear included, one confirm. (d) The Forge, first version: 3rd section of Inventory and shops, weapons only, +1 to +3 for 2, 4 and 6 salvage; materials and armor upgrades later. (e) "✦ Showoff card" on every gladiator's card: gladiator drawn large in its gear, banner, pet, title, titles and achievements, nothing private. Placed: 2.0 (all of it); mockup in `.superpowers/design/2026-11-17-2.0-batch-2/`.
98. **2.0 balance and security decisions.** Avi, 2026-11-17, on the balance proposal (docs/balance/2026-11-16-2.0-proposal.md, branch codex/2.0-balance, 7 simulation rounds): leagues "Option A (Recommended)" (keep Silver 25, Gold 60, Champion 120; add Platinum and Diamond between Gold and Champion; new leagues empty until 2.1); a one-time optional free attribute reset at release ("Yes, optional, once"); "Stronger helpers first" (a solo run with 2 helpers wins about 1 in 10, a full party of 3 stays about 1 in 4, adding a player never costs more than 3 points); "Raise to today's pay" for boss rewards; Troll Hall accepted as hard for light armor, with an entry-screen hint (*recommended*); bosses twice as long, no hit above 30% of health, critical hits rarer but harder, Spear and Bow ahead of sword and shield, renown weapons with slightly better aim, Arena evenings paying about 50% more renown with smaller rating steps. Security: "Yes, generous cap" (about 1,000 commands per game day per account; "Too many actions today. Try again tomorrow."; closes the S-01 residual) and "Yes, check and upgrade" (Next.js 16.4.3, within 16.x before 2.0); the Look text keeps "as often as you like" ("Keep your words"). Placed: 2.0 (security items only in the ROADMAP's "Before 2.0" section).
99. **My gladiator: equipment names and Watch live.** Avi, 2026-11-17: "In worn equipment should be shown the name of the hovered item or clicked item, so I know if it's common, rare, uncommon, and all of those." Above Worn/New, show the chosen or inspected item with the inventory name, rarity colours, tier and rarity frames; renown items retain their real rarity and Account-bound description. Hover never moves keyboard focus. Also: "In my gladiator menu, if the gladiator is in expedition or dungeon, there should be [a way] to go live, and not only on the notification and screen if the player already closed it." Overview gets "Watch live ›" only for the owner's running expedition or dungeon and opens the existing live viewer. Placed: 2.0, client only; built on codex/2.0-my-gladiator; browser cases passed on desktop and at 360px (2026-11-17). The Future Updates draft records both; the Wiki changes when it ships.
100. **Salvaging an upgraded weapon refunds its upgrade salvage.** Avi, 2026-11-17, "Refund upgrade salvage": "Salvaging a +2 sword also returns the 6 salvage spent on it, so upgrading never feels like a trap." The refund is the sum of the forge costs paid (+1 2, +2 6, +3 12), added to the level and rarity yield. Placed: 2.0, built locally in SQL34 B4 (Task 6b). The Future Updates draft and ROADMAP record it; the Wiki gets it when it ships (the Wiki draft has no forge entry yet).
101. **Health potions a fight may drink are set aside.** Avi, 2026-11-21, chose "Set aside at cutoff": "the potions a fight may drink are locked from the cutoff until the fight is settled (no list, sell or discard then). Their card says 'Set aside for a fight: free again when it ends.'" Potions a fight may drink are set aside from the cutoff until it ends. It closes a loophole the Task 9 review found (list a potion stack after the cutoff, let the fights drink it, cancel the listing). Placed: 2.0, built locally in SQL34 B3 and the item card (Task 9b). The Future Updates draft and ROADMAP record it; the Wiki potions entry adds it when it ships.
102. **Menus: Scroll or Pages, and three sizes.** Avi, 2026-11-21: "something is feel akward with the menues on pc, mobile also, it is too big. and something with the back and next dones't feels right, what about adding option to see few tiles of menues, and back to scorlling, in the option or at the top right or left of the menu". Mockup approved ("Approve: Scroll + Medium default"): Scroll (one list) or Pages, Small / Medium / Large, from two header buttons and Settings; everyone starts on Scroll and Medium. Placed: 2.0 (design docs/superpowers/specs/2026-11-21-menu-scroll-size-design.md).
103. **A huge dragon: a dungeon and a save-the-prince quest.** Avi, 2026-11-21: "Huge dragon save the prince quest." and "Huge dragon dungeon". Placed: later, patch not chosen; Future Updates says it without a patch.
104. **Maximus title.** Avi, 2026-11-21: "Maximus title". How to earn it is open. Placed: later, patch not chosen.
105. **Crossover examples.** Avi, 2026-11-21: "Crossover skins? And titles / Bleach crossover / Lion fair skin". Adds to idea on crossovers (2026-11-14): a Bleach crossover needs a licence from its rights holder before it can be planned; "lion fair skin" to confirm with Avi. Placed: later (crossovers), no patch.
     **Superseded 2026-11-25 for the launch:** Avi chose original anime-style archetypes. Named examples remain historical. Each future crossover needs permission and a license before it can be added (idea 112).

106. **Wider menus (Avi, 2026-11-25).** Avi picked Wider menus from Future Updates and approved the [mockup](2026-11-25-wider-menus-design.md)
     for 2.0. Standard is the default. Choose Wide only in Settings for Inventory and shops, My gladiator and Marketplace
     on large screens. Wide fits more tiles and gives the cards more room. Builds on the size and list choices in idea 102.
107. **Choose your dungeon party (Avi, 2026-11-25).** Avi approved the [mockup](2026-11-25-parties-design.md) for 2.0.
     Invite accepted friends for one afternoon at a time. A hired fighter fills the third seat for a pair. The party enters
     automatically at the cutoff, and automatic grouping remains available. This follows the party dungeon work in idea 1.
108. **Christmas camp theme (Avi, 2026-11-25).** Avi approved the [design and mockup](2026-11-25-seasonal-design.md) for
     2.0. Christmas decorations appear December 1–31 UTC. They are “on by default, with a Settings switch” and use a sparse,
     static layout with a tree, lights, wreaths and ground snow. The calendar ships with the game.
109. **More life in camp (Avi, 2026-11-25).** Avi approved the [design and mockup](2026-11-25-camp-life-design.md) for 2.0.
     Pettable cats, dogs, rabbits and birds wander the camp. Avi chose “petting shows a short line and a pose” and “the crowd
     appears every evening.” Up to four animals and four townsfolk appear at once on desktop, two of each on phones. The
     townsfolk rotate behind the Arena spectators. This puts the camp animals from idea 73 in 2.0.
110. **Level and attribute caps (Avi, 2026-11-25).** Avi approved the [design and mockup](2026-11-25-progression-cap-design.md)
     for 2.0. Cap gladiators at level 20 and 100 base points across five attributes. Apply class and gear bonuses separately.
     Open extra Training room at level 20. Adjust characters above the caps while preserving their leagues and history.
     Avi chose “one shared free reset if both ship together” for the cap and combat balance (idea 98). Include a class guide
     in the release message (idea 22) and run a balance simulation before release.
     **Superseded 2026-11-26: Avi chose a level cap of 30** and a fresh cap and Arena placement tuning pass for 2.0 (idea 113).
111. **Season pass (Avi, 2026-11-25).** Avi approved the [design and mockup](2026-11-25-season-pass-design.md) for 2.0,
     with “$4.99 once per season for the cosmetic track” and a free track for all players. The free track offers Oak and
     Pine banners. The cosmetic track offers the Ember banner and Ember hound. A season lasts 28 days, with milestones
     at 7 and 21 claimed days and claims separate from the Daily reward. Sales stop 48 hours before the season ends.
     Earned rewards can be claimed for seven more days. The approved reward list replaces the earlier suggestion of potions.
112. **Purchasable skins (Avi, 2026-11-25).** “I want crossover skins to purchase”. Avi chose “ORIGINAL ANIME-STYLE skins” for
     2.0, sold for $2.99 USD each in the Supporter shop and worn under Looks. They change appearance only. Licensed crossover
     skins can follow later through timed partner events, optionally with an earned title. Placed in 2.0 and in Future Updates
     under “cosmetics” and “crossovers”. On 2026-11-25 Avi approved Ashroad Ronin, Threadstep Ninja and Bellgrove Guardian,
     their prices and copy. **Superseded 2026-11-25: Avi chose** “skins shows over gear, a toggle to see gear can be showen in the gladiator card”.
     A replay reads the current skin at open, over recorded gear. Seek lasting wear rights after partner events. See the approved
     [design and mockup](2026-11-25-skins-design.md).

113. **Bring future game content into 2.0 (Avi, 2026-11-26).** “I want all game content (from future updates) to be in 2.0”.
     This expands the 2.0 scope and moves the release out by weeks. Avi accepted four recommendations.

     1. Set the level cap to 30 and build game content for levels 15–30. Retune the caps for level 30 and aim closer to 2.0’s own
        Arena placements. The superseded level-20 build is preserved on `codex/2.0-caps` at `b77cf78`. A prior read-only check
        of 21 human players against production data projected seven Gold players into Diamond under that build’s placement rules.
     2. Ship the limited-time event system for skins and titles in 2.0, ready to switch on. Licensed content can follow once a
        partner agrees. Buyers keep their skins after an event ends, as Avi decided on 2026-11-25 (ideas 90 and 112).
     3. Put solo and party raids in 2.0. Guild raids follow guilds (idea 44).
     4. Codex designs three to four features at a time. Avi approves each mockup before its build. **Batch 1, now:** PvE to 30
        (Tougher expeditions and The Deep), PvE builds and party roles, More strategy in fights, and Homes and trophies.
        **Batch 2, later:** Raids and The dragon, Plan several game days ahead, and the crossover event system and Maximus title.

     Placed in the 2.0 [roadmap](../../ROADMAP.md) and the [Future Updates draft](../../game-info/future-updates.draft.json).

Avi's promotion plan of 2026-11-26.

114. **Campaign welcome and visit counts.** The welcome shipped in 1.9.4 on 2026-11-26. Campaign links open the live camp with a dismissible welcome designed for phones. Play free in your browser starts Google sign-in, Explore the camp keeps browsing open, and signed-in players enter directly. The browser keeps the first approved campaign source for 30 days, including through the Google round trip. Weekly landing requests by source depend on confirming the live Pages metric without a tracker. Attributing new gladiators to campaign sources remains planned for 2.0. [Design](2026-11-26-front-door-design.md) and [promotion links and reporting](../../operations/promo-sources.md).

115. **Batch 1 approved (Avi, 2026-11-26).** Avi approved all four batch-1 mockups with the recommended answers:
     [PvE to level 30](2026-11-26-pve30-design.md) (cap 30, 140 base points, Arena leagues at 25 / 60 / 80 / 100 / 108,
     The Deep once a week, Party challenge for at least two players, account-bound drops), [PvE builds and party
     roles](2026-11-26-pve-roles-design.md) (merging into 2.0 after its final checks), the [battle
     plan](2026-11-26-strategy-design.md) (stance, potion timing, target priority) and [Homes and
     trophies](2026-11-26-homes-design.md). Balance follow-ups: dungeons "Keep the bands, re-tune", level pace "Keep it", party roles "Re-tune Troll
     Hall", then "Allow 3.5 for Troll Hall". Placed in the 2.0 [roadmap](../../ROADMAP.md) and the [Future Updates
     draft](../../game-info/future-updates.draft.json).

116. **Pioneer title (Avi, 2026-11-26).** In the promotion plan Avi chose the Pioneer option: every gladiator created
     before 2.0 launches receives the Pioneer title in 2.0, and posts say "Join before 2.0 and earn the Pioneer title."
     Sign-ups record the campaign link that brought them (kept 90 days) for the weekly review. [Design](2026-11-26-pioneer-design.md).
     Placed in the 2.0 [roadmap](../../ROADMAP.md) and the [Future Updates draft](../../game-info/future-updates.draft.json).

117. **Batch 2 approved (Avi, 2026-11-26).** Avi approved all three batch-2 mockups with the recommended answers:
     [Raids and the dragon](2026-11-26-raids-design.md) (Ironwake Redoubt, a level-27 solo or party raid over the
     afternoon and evening; The Cinder Aerie, a level-30 party dungeon with the dragon Veyr and Prince Tavin, ideas 44 and
     103), [Plan several game days ahead](2026-11-26-rotations-design.md) (a three-game-day rotation from level 5) and
     the [event system and Maximus title](2026-11-26-crossovers-design.md) (Lantern Vigil as the first original event;
     Maximus for clearing The Deep at depth 30, idea 104). The specs merge into 2.0 with their builds. Placed in the 2.0
     [roadmap](../../ROADMAP.md) and the [Future Updates draft](../../game-info/future-updates.draft.json).

118. **Entirely new maps for new places (Avi, 2026-11-26).** "there should be entirely new maps, for raids for instance, high
     level dungeons and more. the expedition maps should not be reused so much". The PvE-30 places were drawn as recoloured
     woodland and mountain layouts; each new 2.0 place now gets its own layout (the four new expeditions, the three upper
     dungeons, The Deep, the raid and the dragon dungeon). Placed in the 2.0 [roadmap](../../ROADMAP.md) and the [Future
     Updates draft](../../game-info/future-updates.draft.json).

119. **Every class and role in the new content (Avi, 2026-11-27).** After the class and role coverage check
     (docs/balance/2026-11-27-class-coverage.md, on its branch until it merges), Avi chose "Strengthen bows + show build
     tips", "Re-tune for prepared players", then "Opt-in harder mode" (one set of boss numbers could not fit both entry and
     prepared players), "Yes, and fix the 3 Duelist builds" (two potions count as normal preparation) and approved the
     build-tips mockup with the recommended answers. Placed in the 2.0 [roadmap](../../ROADMAP.md) and the [Future Updates
     draft](../../game-info/future-updates.draft.json).
120. **Hard mode calibration (Avi, 2026-11-28 and 2026-11-29).** The first Hard balance check missed most bands across
     every class and role. Avi chose "Test on prepared kits" (balance Hard for prepared reference builds and party
     line-ups; the full spread stays a report) and "Accept as sample noise" for Troll Hall's duo Salvage (−10.41%). Claude
     let The Deep's reference kits use the Common drops players earn there (Avi confirmed it on 2026-11-30). When tanky builds still found Hard Deep too
     easy, Avi chose "Boss rage on Hard": the Deep boss grows stronger as the fight goes on, and he approved the line "In
     The Deep on Hard, the boss grows stronger as the fight goes on." All 27 reference checks passed. Placed in the 2.0
     [roadmap](../../ROADMAP.md) and the [Future Updates draft](../../game-info/future-updates.draft.json).
121. **Prize draws (Avi, 2026-12-02).** "I also want to add to the game like gacha, where people can achieve redeem codes for pets,
     maybe skins. It should be like a lottery, and maybe 5 to 10 people can earn that. Every few weeks or months, we will
     decide it later." Claude's recommendation: free entry earned by playing, never paid (a giveaway, not gambling), 5-10
     winners a draw, prizes as one-time redeem codes. Placed under later ideas in the [roadmap](../../ROADMAP.md) and in the
     [Future Updates draft](../../game-info/future-updates.draft.json); timing and rules decided later.

122. **Patch 2.1 scope (Avi, 2026-12-02).** Pointing at the 2.0 patch film's coming-next list, Avi said: "let's do that,
     after we release 2.0 we start working on those". The list: forge materials (copper, iron) and armor upgrades; Halloween
     and more seasonal events; guild raids, after guilds arrive; crossover events, if a partner agrees; and the prize draw
     (idea 121). In the form he named the patch 2.1 and chose guilds first in the same patch so guild raids can follow.
     Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the
     [Future Updates draft](../../game-info/future-updates.draft.json) (new 2.1 entries; prize draws marked 2.1).

123. **Quality Evaluation Lead title (Avi, 2026-12-02).** "i want to give a title for 100ponipower "Quality Evaluation Lead" and u can do a
     vaiation of it with humor". In the form Avi chose the name Quality Evaluation Lead with the card line "Finds the bugs before
     they find you" (hand-given, like Game Master), built as patch 2.0.1 right after the 2.0 release, then given to 100PoniPower.
     Placed in the [roadmap](../../ROADMAP.md) (2.0.1 row). Later the same day the full name proved too long for the camp label
     (cut to "Quality Evaluati…"), so Avi chose: "make it QEL, and in the desc write the full name".

124. **The Deep and raids from Day plans (Avi, 2026-12-02).** "in the day plans\roations there are no deep, cinder aerie and raids." They are next-afternoon bookings made from the Repeating schedule's afternoon picker; Day plans shows The Deep only on the next afternoon's card and only when that afternoon is not a dungeon (Indigo's is), and never offers raids. In the form Avi chose: the next afternoon's card always offers The Deep, The Cinder Aerie and Raids, even on a dungeon afternoon (not any coming afternoon; rotations unchanged). Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, number *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json). Mockup first.

125. **Higher-level Ludus Nimbus bots (Avi, 2026-12-02).** "for later, more bots are should be added (Ludus Nimbus) to fit with the new game content, higher levels bots." Today's bots are levels 3 to 12. Placed in the [roadmap](../../ROADMAP.md) (2.1 details, placement *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json).

126. **Cleaner menus (Avi, 2026-12-02).** "also the menus are too messy, should solve that somehow." In the forms he named all menus (Schedule, Inventory and shops, My gladiator) and all four problems: too many buttons at once, too much text, hard to find things, and a cramped or uneven layout. Then: "the menues should be bigger, and more space in between stuff"; he tried Large menus with Wide and chose "Better, start from there", so the mockups start from Large + Wide as the default, with more spacing. Next: screenshots of the current menus with the problem spots marked, then clean-up directions as clickable mockups over real screenshots. Placed in the [roadmap](../../ROADMAP.md) (2.1 details, placement *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json).

127. **Merchants talk first, with a Shop button (Avi, 2026-12-02).** "the potions should be reachable from the shop menu. and not only from the npc, the npc should show text only and maybe another button apear in text bubble for entering the shop itself". Potions are already in Shops (the Potions filter, and All for gold), so the change is the click: today the Healer talks and opens Potions at once; instead her speech bubble shows a Shop button that opens Shops at Potions. Applying the same to the weaponsmith and armorer is *recommended*. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, number *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json). Mockup first.

128. **More pets for sale (Avi, 2026-12-03).** "also add pets". Asked whether he meant testing pet purchases or selling more pets, he chose "More pets for sale". Today the camp dog ($3.99) is the only paid pet. Placed in the [roadmap](../../ROADMAP.md) (2.1 details, placement *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json). Pet designs and prices go to Avi first.

129. **Christmas deer (Avi, 2026-12-03).** "add a dear, temporary for purchse for chrismas time (till end of dec) then it come back only next year". A paid pet that follows the gladiator like the camp dog, sold only in December (until 31 Dec UTC) and offered again each December; owners keep it all year. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, number *recommended*, because it must ship in December) and the [Future Updates draft](../../game-info/future-updates.draft.json). The 2.0 limited-time offer system (Lantern Vigil) is the likely base. In the form Avi chose $3.99 (like the camp dog) and "ASAP, by mid-December": art and mockup to him first, then ship in 2.0.2 right after the shop opens.

130. **Polearm with an axe head (Avi, 2026-12-03).** "I want to have a polearm with axe head, two-handed weapons." A new two-handed weapon type. Placed in the [roadmap](../../ROADMAP.md) (2.1 details, placement *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json).

131. **A town of gladiator houses, and marriages (Avi, 2026-12-03).** "in the future, like a town where we can see all the gladiator houses, and gladiator can get married with each other. The marriage costs money, and it gives special titles and other cosmetic things." No patch yet. Open questions for the design: game gold or real money, consent from both players, and what ending a marriage does. Placed in the [roadmap](../../ROADMAP.md) (Later patches and ideas) and the [Future Updates draft](../../game-info/future-updates.draft.json).

132. **The deer comes with the Winter pass; Christmas skins in December only (Avi, 2026-12-03).** "the dear pet for the Christmas is come for the season pass, and there are other schemes of Christmas that should be temporary for the Christmas time." In the form he chose "Deer inside the Winter pass": the deer is a reward on the pass's $4.99 track, and the pass starts once the deer is ready (the shop can open before). Superseded 2026-12-03: idea 129's $3.99 December-only deer. Christmas skins are sold only in December and come back next December. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

133. **Mockup decisions (Avi, 2026-12-03).** After four clickable mockups over real screenshots (Day plans bookings, merchant Shop button, Winter pass deer, cleaner menus), Avi chose in the forms: Day plans bookings greyed with "Level N needed" below their level; the buttons under the details on every Day plans card; the Shop button for all three merchants; a merchant's bubble stays until a click elsewhere; the deer as the Winter pass's day-28 reward (the Ember hound stays on day 21); the Winter pass sale ends 31 December; cleaner menus follow direction A Roomy. Mockups: [Day plans](https://claude.ai/artifact/4tqPhnPtzbuRC9vcrYt1jd), [merchants](https://claude.ai/artifact/NEDZLCzypw9q8y9unXpR4g), [deer](https://claude.ai/artifact/XhMMuxVNc7NGUL2cbdAWv1), [menus](https://claude.ai/artifact/PFzdJEbSk3rjobEYzau8uq). Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, 2.1 cleaner menus).

134. **Deer at 25 claimed days; Christmas skins proposed by Claude; 2.0.2 design approved (Avi, 2026-12-03).** Day 28 would need a claim on every day of the 28-day pass, so Avi chose 25 claimed days. For the December-only Christmas skins he chose "You propose 2–3, mockup first". He approved the [2.0.2 design](2026-12-03-patch-2-0-2-design.md).

135. **Deer art approved; three Christmas skins picked (Avi, 2026-12-03).** Shown the full deer sheet (`docs/operations/art-review/pets/pets-christmas-deer-4x.png`: standing, walking and lying in four facings, as tall as a gladiator), Avi chose "Approve as is". From the [Christmas skins mockup](https://claude.ai/artifact/DKtszAvPyYYsHuAxLrsbj9) he picked all three, names kept: **Saturnalia Reveler** (white festival tunic with red stripes, red cloak, laurel wreath with berries), **Frostbell Legionary** (red festival armor trimmed with white fur, a belt of gold bells) and **Yule Night Watch** (pine-green hooded cloak dusted with snow, holly pin, small lantern); $2.99 each, December only. The wreath and the hood need skins drawn over the hair. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

136. **A featured Supporter shop (Avi, 2026-12-03).** "When the shop is open, I want a feature page that shows the supported banner and the limited purchases. There's the Christmas and the season pass and all of those. And then we have by tabs or categories, skins, cosmetics, pets, so on and so on." Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, placement *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json). Mockup over real screenshots first.

137. **Featured shop decisions (Avi, 2026-12-03).** From the [featured Supporter shop mockup](https://claude.ai/artifact/54Kpej1s8HswxtF5h9X6mN) Avi chose: rename the Banners tab to **Cosmetics**; the shop **always opens on Featured**; the Winter pass is **sold in the shop too**, as drawn. The mockup's "receipt to your Messages" line is wrong: receipts go by email (Avi's receipt plan, 3 Dec). Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row).

138. **The shop in the main menu (Avi, 2026-12-03).** "for the shop, should be easier to get there, should be in the main navbar" and "Yeah, just make it more reachable, the store, through the navbar." A Shop entry in the main menu opens the Supporter shop on Featured. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row, with the featured shop) and the [Future Updates draft](../../game-info/future-updates.draft.json).

139. **Auto-drink stamina potions (Avi, 2026-12-03).** "in my Gladiator page stamina portion when I can drink, it should drink automatically, it should be a toggle there somewhere. So he won't rest if he doesn't have enough stamina. If he have potions, he should drink and continue." A switch on My gladiator; the server drinks owned stamina potions (still at most 2 per game day) when the next activity needs more stamina, instead of resting. Placed in the [roadmap](../../ROADMAP.md) (2.1 row; placement and the switch starting off are *recommended*) and the [Future Updates draft](../../game-info/future-updates.draft.json). Superseded 2026-12-08 by idea 184: moved to 2.0.3.

140. **A bigger daily reward (Avi, 2026-12-03).** "I think the daily reward should be a little higher because 10 gold is not much. Maybe the day 7s should be more. Do a calculation and offer something else." Avi chose option A: days 1 to 6 pay today's gold times (1 + level / 10), rounded; day 7 is a supply chest (2 stamina potions, 1 health potion, 3 salvage, 10 renown). A week is worth about 167 gold at level 1, 247 at level 10 and 427 at level 30 (today 94 and 2 renown at every level). Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

141. **Friends that are easy to find (Avi, 2026-12-03).** "make sure that the friend requests are visible, there is notifications, and it's working." Local tests passed (16/16 database, 20/20 browser), but production had no friend request ever: Add friend showed only on profiles opened from the Gladiators list, and a new request was a silent badge. Avi chose all three fixes for 2.0.2: Add friend on every profile, a sound and pop-up for a new request, and a Friends button on My gladiator. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

142. **More game sounds (Avi, 2026-12-03).** "all the soundtracks we've created should be added to the game. Like when I click on the shops, on the menus, I want a lot... You can add even some free sound effects if possible." Avi chose: start now (list our own Suno music and effects, map them to game moments, a listening page for Avi), ship in 2.1. Free effects only under CC0 and only after Avi approves each download. Placed in the [roadmap](../../ROADMAP.md) (2.1 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

143. **A Winter pass worth buying (Avi, 2026-12-03).** "About the season pass, we will need to think of what will be worth to buy." Today its $4.99 track gave three cosmetics (Ember banner 7, Ember hound 21, Christmas deer 25). Avi chose to add one Christmas skin, **Frostbell Legionary at 14 claimed days**, and a wearable title, **"Winter Supporter" at 1 claimed day**, so buyers show it at once. Not chosen: a reward every ~4 days (too much new art for this pass; maybe the next season) and extra daily gold for buyers (pay-to-win). Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

144. **Christmas skins art approved (Avi, 2026-12-04).** Shown the in-game sheet (`docs/operations/art-review/skins/skins-christmas-4x.png`: the three skins on both bodies with every hair style, standing, walking and asleep) and the sitting, eating, defeated and asleep poses, where the long robes of Yule Night Watch and Saturnalia Reveler now stop inside the frame instead of running off its bottom edge (and Saturnalia Reveler asleep shows his red cape as a small wedge under him), Avi chose "Approve as they are". Standing and walking match the approved [concept](https://claude.ai/artifact/DKtszAvPyYYsHuAxLrsbj9) pixel for pixel.

145. **Bug and fix notices (Avi, 2026-12-04).** "I want a notification experience in the game, maybe a toast or something that is floating whenever someone enters the game, that will say a bug is known about here, this and that, and when it fixed for like few hours, there was a bug that fixed about changing schedule or another things. I want the player to be like feel involved with the bugs and fixes." Then: "at the header of the game ... one line or something that he can press X, and it appears for a few hours when every time a player enters the game, and it's gone." Raised during the 4 December outage (one Deep trip held every player's changes for about 15 hours). Avi chose 2.0.3, right after 2.0.2; mockup first. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json). Decided 2026-12-11: Avi chose "You, from an owner tab" (Game Info › Notices, like Codes) and "A: within 30 s, everyone" (the 30-second revision read carries the live notices), then "skip questions for now. do recommendations"; [design](2026-12-11-bug-fix-notices-design.md), migration M58.

146. **Friend search (Avi, 2026-12-04).** "easier to add friends. maybe some search with autocomplete in the friends menu to add people more convinietly." Today a request can be sent only from a profile card (2.0.2 adds Add friend on every profile). Avi chose 2.1, with the cleaner menus. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

147. **Schedule picture tiles (Avi, 2026-12-04).** "When a player in the schedule clicked on day, like morning, afternoon, or evening, it won't appear as drop-down, it will appear as tiles, and the tiles will have an image of what he does. For instance, for the raid or the dragon something, it will have a picture of the dragon. For the arena, it will have a picture of the arena. And for the expedition, picture of the expedition. So it will be more visual and more self-explanatory with written text what he will do there and what items and gold and XP he can get." Avi chose "2.1, with the cleaner menus"; mockup first. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

148. **Filters for Messages and Notifications (Avi, 2026-12-04).** "need an option to filter the messages, admin\patch notes\ receipts and more", then "filter also for the notificaitons". Avi chose 2.1, with the cleaner menus. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

149. **Gladiators on the stall roof (Avi, 2026-12-04).** "why is everyone by the stalls, is it bug ?" with a camp screenshot during the outage's catch-up. Gathering at the market is the camp's rule for a gladiator with no current activity (`idle` goes to the merchants zone), so it was expected while the world was behind. Two gladiators were drawn on top of the striped stall roof, though: a crowd fills tiles under the awning. Avi chose to fix it in 2.0.3. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row).

150. **An Events tab for what does not run every day (Avi, 2026-12-04).** "if it's not happening every day, it shouldn't be in the schedule and should be in another tab. Maybe in the tournament tab we can do like mixed tab that you can toggle to sign in whenever it's on", and on the day "the player will get some notification that he will go there instead of his regular schedule". Today choosing The Cinder Aerie for an afternoon when it does not run looks like a bug, and the drop-down is already crowded; picture tiles (idea 147) would not fix that. Avi chose a quick 2.0.3 fix (the drop-down offers only what can run that day) and the full tab in 2.1 with the tiles and cleaner menus, mockup first. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 and 2.1 rows, 2.1 details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

151. **Supporter shop polished to the mockup (Avi, 2026-12-04).** Shown the 2.0.2 Supporter shop beside his approved featured-shop mockup, Avi chose "Polish to match the mockup". Done for 2.0.2 (commit 61c82b8a): skin figures twice as large on the shop cards, the whole Christmas deer on the Winter pass offer and the Pets deer card, the camp dog card with its large art, Buy above Preview on skin cards, and prices that read "$2.99 · one time" without "USD" (screen readers still hear USD). Sticky tabs were not in his list and stay as they are. A second polish round (commit 8d598362) gave the Winter pass offer card the mockup's layout (the whole deer, the five rewards in one row, buttons at the foot), moved its "You can still reach day N" line into the Buy confirmation, and dropped the camp dog card's type line. On 4 Dec Avi approved four 2.0.2 screens as shown: the Winter pass offer card, the Friends button on My gladiator, the Day 7 supply chest tile and the new friend-request note.

152. **Drink a stamina potion from the stamina notice (Avi, 2026-12-04).** "Why the notification of the stamina appears in your character Inigo is resting instead of something blah blah blah, not enough stamina, head. Needed. So add option there instead of open schedule to drink stamina potion." Both stamina notices (the next slot will not run; the running slot rests instead of its plan) get a "Drink a stamina potion" button beside Open schedule, shown only when he owns a stamina potion and has drunk fewer than 2 that game day; it uses the existing drink. Before the slot, the drink saves the planned activity; during a rest, the rest goes on and he is ready for the next activity, and the notice says so. Avi chose 2.0.3 and both notices. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

153. **A planner button on Attributes and stats (Avi, 2026-12-04).** "From my gladiator menu in the attributed stats, there should be a button that jumps to the attribute spent window." Today "Spend points ›" shows only while points wait. My gladiator › Attributes and stats always shows a button: "Spend points ›" while points wait, otherwise "Plan a build ›", both opening the same attribute planner. Avi chose 2.0.3. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

154. **Read the Tavin story again (Avi, 2026-12-04).** "After reading the story of tavin. Option to read it again, and all the part back". Today each part of Save Prince Tavin (the watchkeeper’s note, Tavin’s message, the meeting) disappears once its step is done. A "Read the story again" button on the quest shows the parts he has reached, one at a time with Back and Next; parts not reached stay hidden, so nothing is spoiled. Avi chose 2.0.3 and "Parts reached, Back/Next". Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

155. **Choose same every day or a 3-day rotation (Avi, 2026-12-04).** "Add options to choose whether do schedule normally day plans or rotation. It’s kinda not intuitive which one takes place". Today the repeating schedule runs unless a rotation is on, a rotation starts or pauses on its own tab, and Day plans changes one slot; nothing says plainly which plan runs. Avi chose one switch at the top of Schedule, "Same every day | 3-day rotation", the one in use marked "In use"; a change starts the next game morning, as starting or pausing a rotation does today; Day plans stays for one-time changes and each slot says which plan it comes from. Avi chose 2.0.3; mockup over a real screenshot first. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

156. **The Wiki can hold more (Avi, 2026-12-05).** The 2.0.2 Wiki copy first fitted the 24,000-byte limit only by deleting live rules (for example "Hired fighters are stronger."). With every rule kept, the Season pass topic and a note on limited-time offers, it measures 24,702 bytes, and 2.0.3 will add more. Avi chose "Raise limit in 2.0.2 (Recommended)": a Wiki or Future Updates document may hold 40,000 bytes. The 2.0.2 Wiki copy is applied only after that database update is live. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row); internal, so not in Future Updates.

157. **House cosmetics and more pets (Avi, 2026-12-05).** "I want to add house cosmetics" and "and more pets". House cosmetics are paid decorations for the 2.0 Homes, sold in a new Home tab of the Supporter shop: furniture, wall banners, rugs, and roof and door styles that show in his home; like every paid item, no combat bonus. More pets join the camp dog in the Supporter shop (idea recorded 2026-12-03). Avi chose "Paid, in Supporter shop" and "2.1, mockups first". Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

158. **Three new pets and weapon skins (Avi, 2026-12-05).** "add to pets a bat pet follower, weapon skins, pet looking like happy from fairytail and one looking like small appa from avatar. adjust those so they won't break copyrights." Pets for the Supporter shop, our own designs: a small bat; a winged cat (an orange-and-cream tabby with feathered wings, not blue, no bundle on its back, no fish); and a cloud calf (a fluffy sky-ox calf floating a little above the ground, four legs, cloud-white with storm-grey patches, a cloud-wisp tail, no arrow marking, no saddle). Each gets its own name; no character, show name or marking from those series appears in the game or its text. Weapon skins: new looks for his weapon, stats unchanged, no combat bonus. 2.1 with the other pets (Avi chose 2.1 for pets in idea 157); weapon skins in 2.1 is *recommended*. Mockups first. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

159. **The Cinder Aerie without friends, and a content guide (Avi, 2026-12-05).** "it dones't clear to get out for the cinder aerie with party. and it dones't have to be with party imo, just very hard to do alone. but people 'without friends' shouldn't feel alone in this game.. neeed to work on the ux of the schedule a little more, and the menus to go for content." Today the Aerie needs at least two human players (a hired fighter fills only the third seat), so a player without friends cannot go. Avi chose "Join a group, or go alone": a Join a group button groups the players who signed up for that afternoon; if nobody else signed up, he goes with two hired fighters, very hard. Placed in 2.0.3, mockup first. For the schedule and menus Avi chose a content guide mockup now: one place listing every activity with its level, solo or party, and a Go button that books it; the patch follows after he sees it. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row; Later ideas, menus) and the [Future Updates draft](../../game-info/future-updates.draft.json).

160. **The Activities guide and the Aerie flow approved (Avi, 2026-12-05).** From the [mockup](https://claude.ai/artifact/KmYsaLGfqjfKfigqGgTRiF) over real level-30 screens Avi chose: "🧭 Activities in main menu" (its own entry right after Schedule); "Approve as shown" for The Cinder Aerie (Join a group, Choose party, Go alone, very hard, with the sign-up states, and Join a group offered when no friend can come); "Any win counts" for Save Prince Tavin (the step becomes "Defeat Veyr"); "Yes, show the count" of players who joined so far; and "2.0.3 with the Aerie" for the guide. Claude's calls, told to Avi: Add friend stays after a group run, and Go picks the next free slot for Training and Expeditions. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json).

161. **Named pets, and no more camp animals (Avi, 2026-12-05).** "in the future all the pets are gone, and the pets of the players are stays, they will name them when buying. and when clicking a pet, it will show its name, its owner and the text bubble the pet has." The camp's own pettable cats, dogs, rabbits and birds (idea 109, 2.0) go away and only players' pets stay. Avi chose: 2.1 with the new pets; owners of earlier pets name them once in Looks (until then the pet shows its kind); renaming costs a pet name tag in the Supporter shop ("rename cost pet name tag in the supporter shup"; price to decide); the bubble has a few lines per kind of pet, a new one on each click. Names pass the gladiator-name filter. Mockup first. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json); the [camp life design](2026-11-25-camp-life-design.md) carries a note.

162. **Spread the evening crowd at the Arena (Avi, 2026-12-05).** "note: when evening and there arena fights, the npcs are crowding around the arena." In the evening, gladiators with an Arena bout walk to the Arena and a small townsfolk crowd stands behind the spectators. Avi chose "Too bunched: spread them": they stand on free ground around the Arena, never on top of each other, the wall or a roof. A camp fix in 2.0.3 beside the market fix (2026-12-04). Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row); a fix, so not in Future Updates (as the market fix).

163. **A secret fox in the trees (Avi, 2026-12-05).** "note: a secret animal tail(red fox) in the trees outside of the camp, if clicking, easter egg for special prize, gold or potions, everytime something else" Avi chose: "Once a day, new tree" (the tail peeks from a different tree outside camp each game day, UTC; the first click that day gives a prize, later clicks make it dart away); "Gold or a potion, varied" (some gold, more at higher levels, or a stamina or health potion, never the same prize twice in a row; the server chooses and grants it, once per gladiator per day); "2.1"; and "A hint, not where" in Future Updates. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json).

164. **The schedule switch: three tabs, shipped first (Avi, 2026-12-05).** "continue, the schedule fix is important, toggle which to select, day plans, roatations or regular schedule". Supersedes the two-way switch of idea 155. Avi chose "Three tabs, one plan in use": Regular schedule, Rotation and Day plans in one switch at the top of Schedule; Regular schedule or Rotation is the plan that runs, marked "In use", with a button to use the other (from the next game morning); Day plans shows the coming days with one-time changes on top of the plan in use. Today the header shows only Day plans and Rotation, and the repeating schedule hides behind a button at the bottom. Avi chose "On its own, as soon as ready": it ships by itself ahead of the rest of 2.0.3. Mockup first. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json). **Approved 2026-12-06** (mockup https://claude.ai/artifact/MrmnACTimdhENgBKJFJ37T, decisions in parent `logs/mockups-20261206/schedule-switch/DECISIONS.md`): "Approve as shown"; back to the rotation starts at "Day 1, as today"; a new rotation "Starts by itself"; "Keep all four" defaults (a waiting rotation edit stays saved, Schedule opens on the plan in use, locked tabs show "Level 5" below level 5, "Repeating schedule" renamed "Regular schedule" everywhere).

165. **Potions in one bag slot (Avi, 2026-12-06).** "potions should stack as well." Avi reported "Same potion in several slots", then sent the bag (stamina ×6 and ×10, health ×10 and ×10): "this is wrong: should be at the same slot". Cause: a potion stack is capped at 10 by design (the game rules, the item guard, the bag plan, the shop purchase and the Winter pass chest), so 16 potions take two slots. Avi chose "999, like salvage", "Merge at release" (stacks listed on the Marketplace or held for a fight stay apart until free) and "With the schedule switch". Buying stays at up to 10 at a time (Claude's call). Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and the [Future Updates draft](../../game-info/future-updates.draft.json) ("potions-one-slot").

166. **Full help on attributes and stats (Avi, 2026-12-06).** "Take note when hovering an attribute in all menus, it should say what it does, what it affects, and when hovering a stat, it should say which attribute affected, and what is the calculation of what affected, if it's from attributes or from other bonuses. It should write everything." In every menu (My gladiator, the profile card, shops, the forge, inventory details, build), an attribute's tooltip says what it does and which stats it changes; a stat's tooltip lists every source with its share and the total: each attribute with the formula, then other bonuses (gear, upgrades, titles, potions, Hard mode or other effects). Today some stats have help (Armor, Damage, Stamina, Load). Placed in the [roadmap](../../ROADMAP.md) 2.0.3 row (Avi chose "2.0.3") and the [Future Updates draft](../../game-info/future-updates.draft.json) ("stat-help-everywhere").

167. **A week calendar for the schedule (Avi, 2026-12-06).** "Side note, for the schedule, for the day plans, we should have the rotation, and the day plans should have a weekly a rotation, like a Sunday, Monday, Tuesday, until Saturday, all the week, not only a few days forward. And it should look maybe more like a calendar, so it would be easier for the player to understand how we manage this time and schedule." Avi chose "7 days, Sunday to Saturday" (the rotation gets one plan per weekday and repeats every week; today it is 3 repeating game days), "Game days" (the game's own calendar; a game day is about 4 real hours, a week about 28 hours) and "2.1, mockup first", with the picture tiles and cleaner menus. Partly supersedes the 3-day rotation kept by the schedule switch (idea 164): the tabs and the In use switch stay; the Rotation tab and Day plans become the week. Needs a server change (rotation length and the Day plans range). Placed in the [roadmap](../../ROADMAP.md) 2.1 row and the [Future Updates draft](../../game-info/future-updates.draft.json) ("weekly-calendar").

168. **Invitations in one place (Avi, 2026-12-06, relayed by another session).** "a place where we can see all invitations, maybe the sort in the messages for invitations or player to players." Avi chose "Add to 2.1 message filters": joins idea 148. Messages gets an Invitations filter listing every friend, party, spar and raid invite in one place with Accept and Decline, and a Player messages filter. Placed in the [roadmap](../../ROADMAP.md) (2.1 row and details) and the [Future Updates draft](../../game-info/future-updates.draft.json) ("message-filters").

169. **Growth and hosting, right after the break (Avi, 2026-12-06, relayed by the clips session; internal).** "As soon as we get back from the break, together with feature updates and new patches, I want us to think how we start to make the community of the game bigger, how we can promote, advertise it, and what needed in terms of paying to services like Supabase and Cloudflare to have that support in wider amount of players." A planning workstream beside the next patches, no patch number: growing the community, promotion and advertising, and the Supabase and Cloudflare paid plans and limits for more players. Links the 2026-11-26 promotion plan and `capacity.md` in the channel repo (`marketing/cloudiator-growth/`). Internal, so not in the public Future Updates. Placed in the [roadmap](../../ROADMAP.md) ("Marketing and ads").

170. **A free draw with redeem codes, sign-up in the game (Avi, 2026-12-06).** "And a lottery that we will start that will give redeem codes for players. We will do something maybe in the WhatsApp group or in the game. Maybe in the game and in the WhatsApp group we will send a message that people can sign up to this lottery, and we will announce the winners and give them redeem code." Avi chose "Sign up in the game, 2.0.3": a game message and a WhatsApp post announce it; Join the draw in the game, one free entry per player, no purchase (a giveaway, not gambling); the server draws the winners; codes arrive in Messages and work in Redeem a code; winners announced in the game and the group. Builds on the 2.1 prize draws (earlier idea, 2026-12-02), which add tickets earned by playing. Placed in the [roadmap](../../ROADMAP.md) 2.0.3 row and the [Future Updates draft](../../game-info/future-updates.draft.json) ("free-draw").

171. **Gifts for Indigo and Chuchi, and a gift tool (Avi, 2026-12-06, relayed by the clips session; internal).** "And I want the dir and some skin to indigo, and whenever the bird comes out, give it to Chuchi." Avi chose "All three" Christmas skins with the deer for Indigo, and "Gift tool in 2.0.3": codes hold only the Supporter Banner, the Camp dog and bag slots today (SQL40 coupons check), and nothing can gift a skin or the deer (a season reward), so one 2.0.3 database update lets the Game Master give any skin or pet and lets codes hold any skin or pet (also for the free draws, idea 170). Then, each on Avi's go: Indigo gets the Christmas deer, Saturnalia Reveler, Frostbell Legionary, Yule Night Watch and the new edgy skin (idea 172); Chuchi gets a bird pet when one ships. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row; Prize draws). Not in the public Future Updates.

172. **A new edgy skin (Avi, 2026-12-06, relayed by the clips session).** "I want another skin an edgy skin with like black with black clothes and black hoodie. Something look edgy with sharp edges." Avi chose "New shop skin for all" (sold in the Supporter shop like the others; Indigo gets one) and "2.0.3, mockup first" (a mockup on the real camp first). Name and price not decided. Placed in the [roadmap](../../ROADMAP.md) 2.0.3 row and the [Future Updates draft](../../game-info/future-updates.draft.json) ("edgy-skin").

173. **Colors and weapon skins with prices (Avi, 2026-12-07).** "add to the store armor colors for 1.99$ each. they are available for 30 days. bronze\shining silver\white\black\blue\platinum and more, they dye regular gear. and also for skins, for skins the colors are permanent. also for weapons. dye for 30 days, skins and skin colors are permanent. the permanent weapon skin are 3.99 and the permanent colors are 2.99." Avi asked for pricing ideas and chose "Yours, plus renown and a bundle": a 30-day dye colors all worn armor (or the weapon), $1.99 or 200 renown; skin colors $2.99 and weapon skins $3.99, both permanent; a pack of 3 dyes $4.99. "2.1, mockup first". Placed in the roadmap 2.1 (weapon skins) and Future Updates ("gear-colors").

174. **New gear looks (Avi, 2026-12-07).** "the chainward\chainstep gear should look different from the iron gear. need to add more armors and weapons. that should look different". "2.1, mockup first", with the forge materials. Future Updates "new-gear-looks".

175. **Find my gladiator by the Daily reward (Avi, 2026-12-07).** "about find my gladiator. should be easier to spot. maybe a button in the navbar, maybe an eye icon in the top bar near the daily rewards menu." Avi chose "Eye icon by Daily reward, 2.0.3". Future Updates "find-my-gladiator".

176. **Marketplace history (Avi, 2026-12-07).** "for marketplace, have history of sales. if sold, for how much, or cancelled." "2.0.3": a History tab with his own past listings, sold (price), cancelled or expired. Future Updates "market-history".

177. **Salvage several at once (Avi, 2026-12-07).** "for item salvage, add an option to do for multiply, like selling." Avi chose "With the Showoff fix": ships with the level-30 Showoff gear fix, ahead of 2.0.3 (built 2026-12-07).

178. **Showoff card shows no gear at level 30 (bug, Avi, 2026-12-07).** His Showoff card showed None in every Worn gear slot. Cause: the profile parser accepted only tiers 1, 5 and 10 and dropped the whole build for catalog v2 gear. Fixed 4b55a763; Avi chose "After the gate passes" to release it.

179. **Pet dyes (Avi, 2026-12-07).** "dyes for animals too 1.99 for permenant color". A dye for a pet: $1.99, and the color is permanent (unlike the 30-day gear dyes). Placed with the gear colors in 2.1 (roadmap "Weapon skins" line, Future Updates "gear-colors"); colors per pet are *recommended* to be chosen at mockup time.

180. **Price list review (Avi, 2026-12-08).** "what do u think of the price list, is it balanced?" Claude found three items out of line (a weapon skin dearer than a whole skin, a 30-day dye priced like a permanent one, a skin color priced like the skin) and suggested new prices; Avi chose "Adopt all", then for dyes "one color 0.99, 3 colors 1.99. one color cost 200 renown.". Now: 30-day armor or weapon dye $0.99 or 200 renown, a pack of 3 $1.99; skin colors $1.99; weapon skins $2.49; pet dyes $1.99; the bat and the winged cat $3.99 each, the cloud calf $4.99; first pet name free, a pet name tag 150 renown. Supersedes the prices in ideas 173 and 179. Recorded in the roadmap (2.1) and Future Updates (gear-colors, weapon-skins, more-pets, named-pets).

181. **Codes for any shop item, and a longer Winter pass (Avi, 2026-12-08).** "give indigo the season pass, cosmetic track. about the pass, the but untill 1 jan, but the season should be open so people should get all prizes untill when u think ?" Then: "We can have also via the redeem code mechanism, we can generate one redeem code. With those, later we want to give Chuchi things, so we'll have another redeem code, and for the [lotteries]. So I think the redeem code mechanism should be improved for that." Through the question form he chose "Sale to 1 Jan, run to 31 Jan" (on sale through 1 January, the pass through 31 January, claims to 7 February, so a player who buys on 1 January can still reach the deer at 25 claimed days), "Add an owner gift" and "Build it now". Built in 2.0.2 (SQL61, M53): a code can hold any item the Supporter shop sells, a pass can last 28 to 92 days, and a running pass can be extended while on sale. Season pass rewards stay earned by claiming. Pulls idea 171's code half forward; its Game Master gift for items the shop does not sell stays in 2.0.3. Placed in the [roadmap](../../ROADMAP.md) (2.0.2 row).

182. **Account-bound gear shown in Marketplace › Sell (Avi, 2026-12-08).** "in marketplace sell, I don't see all my items. my chain items don't apear there, also for chainward bade and subbreak blade". Not a bug: the Chainward Blade, Sunbreak Blade and the Skychain Bastion pieces are level 15 to 30 drops, account-bound since PvE to level 30 (idea 115, "account-bound drops"); Sell offers only tradable gear and says so in its footer, but nothing shows that the bound pieces exist. Through the question form Avi chose "Show them greyed", then added "show them greyed with hint": Sell also lists the account-bound pieces, greyed, with a hint on hover or tap saying why (account-bound gear from dungeons, raids and The Deep can't be listed, only worn or salvaged); they stay bound. Mockup first, then 2.0.3. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and Future Updates. Mockup approved 2026-12-10 ("Approve, build it (Recommended)", https://claude.ai/artifact/9DJFG69GbB9bWYz566x5GU): bound pieces greyed with a lock after the listable gear, bound pieces being worn shown too and marked Worn, a Can't be listed card instead of the price box; [design](2026-12-10-sell-bound-gear-design.md).

183. **A Codes tab for the owner (Avi, 2026-12-08).** After the Winter pass code script failed in his PowerShell window: "I should have a way to generate redeem code for those items to give players. It shouldn't be something complicated like a PowerShell script. It should be like in-game menu or dashboard for admins to generate redeem codes." Through the question form he chose "Codes only" (no gift by name). An owner-only Codes tab in Game Info beside Feedback: item, uses, days valid and a note, then Make code; the code shows once with Copy, because the database stores only its fingerprint; a list of the codes made with Cancel. The live database already makes, checks and cancels codes (SQL36, SQL53, SQL61); the tab adds the screen and an owner-only server action. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row, *recommended*). Internal, so not in Future Updates. Avi approved the design and the [mockup](https://claude.ai/artifact/SzoeyA8xehcPf7brTJrk8m) on 2026-12-08 ("Approve both").

184. **One place for potions, both drinking themselves (Avi, 2026-12-08).** "one place to mange potions for stamina and health, auto consume for both. if stamina consume sholuld remove the message of the 'not enough stamina'. if potions of stamina gonna be consumed, write in the hint of the not enough stamina." He chose "2.0.3". A Potions place in My gladiator: the potions he owns, a switch to drink stamina potions automatically (idea 139, still at most two a game day) and the health potion setting from Plan a build (*recommended*: the same setting, shown in both places). With the switch on and a potion he may still drink, the "not enough stamina" rest notice does not appear; the Schedule hint for that slot says a stamina potion will be drunk. Placed in the [roadmap](../../ROADMAP.md) (2.0.3 row) and Future Updates. Mockup first.

185. **Better party management with picture tiles (Avi, 2026-12-08).** "better schedule and party management, tiles for the content with pictures to have more understadning and feeling of what the user is choosing." He kept it in 2.1 with the schedule picture tiles (idea 147) and named all four pains: picking members takes too many steps; it is hard to see which friends are free in that slot, and their levels; hard to see who has joined, who is ready and when the party runs; unclear where to start a party for each kind of content. Placed in the [roadmap](../../ROADMAP.md) (2.1 details, Schedule picture tiles) and Future Updates. Mockup first.

186. **A tiny dinosaur pet (Avi, 2026-12-09).** After Camp Life reel 79 "Time Traveler", where a baby dinosaur appears in the camp's dinosaur age: "send to the dev agent to create those pets for buying of the dinosaurs, the tiny dinosaur." In the form he chose 2.1 with the other pets, $3.99, and a mockup on the real camp first. It follows the gladiator like the camp dog and gives no combat bonus; the reel's baby dinosaur (our own pixel art) is the starting reference. Placed in the [roadmap](../../ROADMAP.md) (2.1, More pets for sale) and Future Updates (More pets).

187. **A welcome gift for new players (Avi, 2026-12-09).** "we need to release SOS ASAP the starter bundle, which includes potions and things to start with the game for new players to get it." In the form he chose a free welcome gift (not a paid pack), 3 Health potions + 3 Stamina potions + 100 gold, for every gladiator made from 9 December (so the week-1 ad players get it too), delivered by a Welcome gift card with Claim. Mockup approved 9 Dec ("Approve, build it"). Placed in 2.0.3; design `2026-12-09-welcome-gift-design.md`.

188. **Sort up or down in the item menus (Avi, 2026-12-09).** "in the menues, when sorting, should be ascending or decending option". Today each sort has one fixed direction (Level, Price and Name low to high; Damage, Armor, Weight and Sell value high to low), and the Marketplace lists Price twice (low-high, high-low). In the form he chose "Arrow button by Sort": a small up/down button beside the Sort list in Inventory, the Shops (and Buy back), Marketplace Buy and Sell; each sort starts in its natural direction and a tap flips it, and the Marketplace keeps one Price. He placed it in 2.0.3, after the welcome gift. Mockup over the real Inventory screenshot (https://claude.ai/artifact/7C8neSxcfjZtvrC6AZeTRU) approved the same day: "Approve, Claude builds it after the gift". Released 2026-12-10 17:48 UTC (release b3259e4a, with database M57) on Avi's go.

189. **Wear after a claim, and a Cosmetics tab (Avi, 2026-12-09).** "when claiming something from the gift icon after claim add wear button. the banner are not showing in the look gear. no claer if I got the banner or not, shold be showen in the gear menu as well under cosmetic tab for banner, pets and everything under supporter shop". Today a claimed pass reward shows "✓ Claimed" and a small "In Looks" link, and Looks sits at the bottom of My gladiator › Worn equipment with no tabs. Avi chose "2.0.3, with the sort arrow": a Wear button on each claimed look in the gift menu, and a Cosmetics tab in My gladiator listing every banner, pet, skin and other Supporter shop look he owns, with Wear. Why his banner did not show in production is still to be checked (a production read needs his go). Mockup approved 2026-12-10 (https://claude.ai/artifact/9gWsDv5N4PdweaqktNmjCt): Avi chose "Looks right, build it", then added "So need to do how it shows in the item grid, not only in the warn items"; the mockup gained an Inventory Cosmetics chip and he chose "Looks right, build all" and "Only under Cosmetics" (looks do not show under All). Building in 2.0.3. Released 2026-12-10 17:48 UTC (release b3259e4a, with database M57) on Avi's go.

190. **Codes for any item, with search and a kind filter (internal; Avi, 2026-12-10).** "in the codes tab, should be able to generate everythin, lilke the dear it self. should be able to search in the drop down(auto complete). should be able to sort(pets, banners, clothes, so on..)". Today a code holds any Supporter shop item or a pass (public.paid_catalog), not a pass reward such as the Christmas deer, the Ember hound, the Oak, Pine or Ember banner or the Frostbell Legionary skin; those need a database update. The item picker becomes a search box with suggestions as you type, and a filter by kind (pets, banners, skins and so on). Avi chose "2.0.3, mockup first". Mockup approved the same day (https://claude.ai/artifact/PvzQg7VFW59T6P3PdLhduF): "Approve, build it"; Claude's calls in it: kind chips with counts (All, Pets, Banners, Skins, Titles, Passes, Bag slots), up to 8 suggestions with picture, kind and source tag, a line under the box saying what the code gives, and the Winter Supporter title among the season rewards. Internal: roadmap and ideas log only, not Future Updates. Supersedes the "Game Master gift for an item the shop does not sell" part of the 2.0.3 gift tool for codes. Built 2026-12-10 (database M57: codes hold any product, the six season rewards included, the Winter Supporter title by code; the picker with chips, search and the gives line); the Frostbell Legionary was already codable as a paid Christmas skin. Releases with 2.0.3 on Avi's go. Released 2026-12-10 17:48 UTC (release b3259e4a, with database M57) on Avi's go.

191. **Resting at home, seen at home (Avi, 2026-12-10).** "when resting at home, should be showen in home when the players see his house." When a gladiator's slot is a rest at home, he is shown at his house, so other players who look at the house see him there. Avi confirmed the reading and chose "2.1" (with the house skins and other camp work), mockup first.

192. **The Cinder Aerie party pick is unclear (bug, Avi, 2026-12-10).** "the cinder aeirie is not clear if u go to that or not, after choosing a party there is not confirmation button and in the schedule it shows the previous pick". After he chose a party for The Cinder Aerie there was no Confirm button, and Schedule still showed the slot's previous pick, so he could not tell whether his gladiator goes. Placed in 2.0.3 with the Aerie change already planned there (Join a group, Choose party, Go alone; mockup approved 2026-12-05), as a fix first; cause to be found. Released 2026-12-10 17:48 UTC (release b3259e4a, with database M57) on Avi's go.

193. **Schedule cards in two sizes (Avi, 2026-12-10).** "The cards should be sorted in two options. Small cards like you showed me, and big cards that the card will consume all the space in the menu, in the window of the menu, and you will scroll them left and right, and everyone will have a detailed image of the main content in this expedition or dungeon. And a little detail about what is going on there and what items can be achieved." Added to idea 147 (Schedule picture tiles, 2.1): a Small · Big switch; Big is one card filling the Schedule window, swiped left and right, with a large picture of the place's foes and boss, what happens there, and the salvage, gold, XP and gear it can give. Claude's calls in the mockup: the chips on top jump to a group, Choose sits under the card with a "4 of 18" counter, and the game remembers the size last used. Placed in the [roadmap](../../ROADMAP.md) (2.1 details) and the [Future Updates draft](../../game-info/future-updates.draft.json) (`schedule-picture-tiles`). Avi approved the mockup the same day: "Looks right, keep for 2.1".

194. **Every piece of gear looks different (Avi, 2026-12-11).** "the gear should look different on the gladiator look, each gear should look different". Today every shield draws the same; helmets have 2 looks, armor 2, weapons 4, and boots are not drawn, whatever the item. Placed in 2.1 (*recommended*: about 42 level 15-30 pieces need their own pixel art); a mockup of a few sets first. Future Updates `gear-looks`.

195. **Level 30 armor stronger than level 27's (bug, Avi, 2026-12-11).** "the level 30 shield has the same stats as the level 27, should be better". Summit Shield equals Bastion Shield (armor 9), Summit Plate equals Chainward Plate (14) and Crest Boots equal Chainstep Boots (5). Claude's call (Avi: "skip questions for now. do recommendations"): 9.5, 15 and 5.5, continuing each slot's steps, and pieces players already own get the new numbers too. Placed in 2.0.3. Future Updates `level-30-armor`. Built 2026-12-11 (SQL67, with the notices in M58): owned pieces rise in the migration and late grants rise on insert; the Arena is unchanged (it uses level 10 stats).

196. **The Cinder Aerie starts on Party challenge (bug, Avi, 2026-12-11).** "when going to cinder aerie with party, it must tick the party challenge. because now I booked a party but the tick was off". The Aerie page and its quest button started every booking on Standard, which locks once booked. Built 2026-12-11 in 2.0.3: a party starts on Party challenge; Standard is one press away before booking.

197. **Where to wear Winter Supporter (Avi, 2026-12-11).** "I still don't see my banner in my gear to wear it", with a screenshot of Winter Supporter claimed and an empty Cosmetics list. Winter Supporter is a title, worn with the Title button in My gladiator; the pass's first banners come on Day 7. Claude's call: a claimed title reward says where to wear it, with a button, and the empty Cosmetics list mentions titles. Placed in 2.0.3. Built 2026-12-11: a Wear title button on the claimed row.

198. **Arena class balance (Avi, 2026-12-11).** "we need to balance the guardian, he has a lot of hp in the arena, so we need to make berserk hit stronger maybe. watch the logs from the fights and see where and how we can balance, berserk and duelist and guradian". Analysis 2026-12-11 with the game's own combat code (no production logs read), 2,000 fights a pairing at levels 10, 20 and 30: today the Guardian beats the Berserker 86-92% and the Duelist 99-100%, and the Berserker beats the Duelist 86-89%. The cause is armor, not class health: the Guardian's kit passes the Arena's 70% damage cap (35.5 armor), so the Berserker's harder hits land for 11-18. Avi's own idea (Berserker hits harder, Guardian less health) breaks as soon as both wear heavy armor. Claude's call (*recommended*; Avi: "do recommendations"): in the Arena only, armor counts half, health is 175 + 5.25 per Vitality so fights last as long as now, and the Duelist deals 30% more damage. Simulated: Guardian-Berserker 43-56%, Guardian-Duelist 48-56%, Berserker-Duelist 51-56%. Expeditions, dungeons and raids unchanged. Placed in 2.0.3. Superseded 2026-12-11 (design): no rules version v5 and no migration; the Arena values join v4's Arena fighter build and are frozen into each fighter when prepared, so fights already prepared keep theirs ([Arena balance design](2026-12-11-arena-class-balance-design.md)). Built 2026-12-11 for 2.0.3; the build's own fighters give 42-57% for every pairing.

199. **Emotes and gestures (Avi, 2026-12-11).** "continuing the cloudiator drama and clips, he made an html for to show me examples of animations. i want to make those into the game gestures, and emotes that the player can choose to do after winning, killing a boss and so on. we will sell those in the supported shop. make modern dances like ganggam style, make it rain, the fortnite dance, and more. also the handstand emote." The example page is the Camp Life animation lab (camp-life/animation-lab), which plays the game's own sprite poses. The gladiator art is drawn by the asset build's rig, so each emote is a new pose set. Claude's calls (*recommended*; Avi: "do recommendations"): our own names, no song, game or brand names and no music (Pony Ride, Coin Shower, Camp Groove, The Swing, Handstand, Robot, Disco Point; gestures Crowd Bow and Flex); one chosen emote plays after an Arena or tournament win and after a boss falls in a dungeon, seen by everyone watching the replay (raids draw no gladiators yet, so raids join when they do: design 2026-12-11); a Supporter shop Emotes tab at $1.99 each, six dances $6.99, Bow and Flex free; dancing in camp on demand in 2.1. Placed in 2.0.4, right after 2.0.3. Preview made 2026-12-11 with the real rig in three looks: [emotes preview](https://claude.ai/artifact/XvbxZvn1jCBhzKQqfd3uv4). Design: [emotes design](2026-12-11-emotes-design.md).
