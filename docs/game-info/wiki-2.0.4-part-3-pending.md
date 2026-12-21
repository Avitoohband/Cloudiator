# Wiki changes to make when 2.0.4 part 3 ships

**Applied 2026-12-21** with the part 3 release (0dc6465a): published as Wiki v34 (25 topics, 32,985 bytes) and Future Updates v24 (36 plans, 10,938 bytes), with Avi's go ("Release now (Recommended)"). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Kit: parent `logs/p206-release-204p3-20261221/`.

Staged 2026-12-21 at Task 9. Nothing here is published, and `wiki.draft.json` and `future-updates.draft.json` are NOT edited yet: as in part 2, the release step applies these edits to the drafts, publishes them with Avi's go, and then marks this file Applied. Do not apply it before part 3 ships.

## Size check (measured 21 December)

- `wiki.draft.json` today: 32,197 bytes on disk (2-space JSON, 31,083 bytes compact). Limit 40,000 bytes.
- The texts staged in `wiki-2.0.4-part-2-pending.md` and `wiki-2.0.4-fixes-pending.md` (live as Wiki v32) are already in the draft: it holds the Potions, Live stats, Homes, Results, Arena practice, raid Watch live and Drink one by itself sentences. Their sizes are in the numbers above. Only sentences that no longer hold are replaced below; none of the earlier text conflicts.
- After these edits: about 33,733 bytes on disk (32,619 compact), +1,536 bytes compact. Within the limit.
- Topic bodies (characters, limit 4,000 each): Menus and settings 1,330 to 1,657; Your daily schedule 1,225 to 1,744; Gear and builds 1,332 to 1,475; Shops and Marketplace 1,758 to 1,849; Classes and attributes 1,558 to 1,846; Start in camp 594 to 750.
- Remeasure after applying with a node one-liner over the file, for example: `node -e "const d=JSON.parse(require('fs').readFileSync('docs/game-info/wiki.draft.json','utf8'));console.log(Buffer.byteLength(JSON.stringify(d)),Math.max(...d.entries.map(e=>e.body.length)))"`.

## Future Updates marks for release

- Remove `cleaner-menus`, `schedule-picture-tiles`, `sell-or-salvage-many` and `try-other-points` (all four ship in part 3).
- Keep `meadow-camp`, `feedback-follow-ups` and `class-change-and-reset` (later 2.0.4 batches; their 2.0.4 tag stays), `easier-parties` (2.1), the Activities menu entry (`events-tab`) and "Find your gladiator in one tap" (the corner chip's eye, a different feature).
- `future-updates.draft.json` before: 40 entries, 13,638 bytes on disk (12,093 compact). After: 36 entries, 12,062 bytes on disk (10,686 compact). Limits: 40 entries and 14,000 bytes on disk (the limit the record-plans practice names; 40,000 is the Wiki document's).

## Wiki text (player words; each find must match once; the topic is the id in brackets)

- **Menus and settings** (`interface`). Replace:

  > My gladiator has Overview, Level and stamina, Attributes and stats, Worn equipment and History. Inventory and shops has Inventory, Shops, Forge and Supporter shop. Use ← and → to switch sections.

  with:

  > My gladiator has eight sections: Overview, Level and stamina, Potions, Attributes and stats, Worn equipment, Cosmetics, Plan a build and History. Inventory and shops has Inventory, Shops, Forge and Supporter shop. Use ← and → to switch sections, or the tabs. More and Details hold the extras of a card.
  >
  > Menus open in a framed window. On desktop a rail of pixel icons with labels lists the menus. On a phone, press Menu and choose one. The footer has Lists (Scroll or Pages) and Size (S, M or L). Menu position and Menu width are in Settings › Menu.

- **Your daily schedule** (`schedule`). Replace:

  > A locked one shows the level you need.

  with:

  > A locked one shows the level you need.
  >
  > Edit, and Change once in Day plans, open the activities as picture cards. Pick Tiles to see many at once, or Big cards to see an activity’s foes, boss, rewards and the level it needs. The list of kinds (All, Camp, Expeditions, Dungeons, Bookings) shows one kind at a time. Use activity, or Save this change in Day plans, applies only the card you are looking at. The Rotation uses the same cards. Under the slots, Book next afternoon opens the card of The Deep or a raid you can book. The Parties tab lists your party plans, and Requirements what you need before departure.

- **Gear and builds** (`gear`). Replace:

  > or use Plan a build to inspect replacement gear.

  with:

  > or use Plan a build, its own section in My gladiator, to inspect replacement gear. Cosmetics is a section of its own too.

- **Gear and builds** (`gear`). Replace:

  > Each item is still its own copy: Wear and Discard work on one at a time.

  with:

  > Each item is still its own copy: Wear and Discard work on one at a time. On a card, More holds what a merchant would pay, Salvage and Discard.

- **Shops and Marketplace** (`economy`). Replace:

  > On a stack’s Inventory card, Sell or salvage has one Quantity and Max for both.

  with:

  > Tick several items in Inventory to sell or salvage them all with one confirm. On a stack’s Inventory card, More holds Sell or salvage, with one Quantity and Max for both.

- **Classes and attributes** (`attributes`). Replace:

  > Spend points while points wait, otherwise Plan a build.

  with:

  > Spend points while points wait, otherwise Plan a build.
  >
  > When every point is placed, Plan a build says so, and says whether your free reset can still move them. Try other points shows your stats with other points, and Fight the dummy with these points tests them against the practice dummy. Nothing is saved: Back to my build returns to yours.

- **Start in camp** (`start`). Replace:

  > You can move the camp camera

  with:

  > To find your own gladiator, open My gladiator › Overview and press Find my gladiator: in camp it shows you on the map, and away the button reads Watch: and the place, such as Watch: Siltgate Cistern, and opens the live view. You can move the camp camera

The raid fix (gladiators on a raid read On a raid, not at the market) needs no Wiki text: the Wiki does not describe where raiders stand.
