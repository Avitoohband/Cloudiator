# Wiki changes to make when 2.0.9 part 1 ships

Pending: apply at the 2.0.9 part 1 release, on Avi's go. Staged 2026-12-25. Nothing here is published, and `wiki.draft.json` and `future-updates.draft.json` are NOT edited yet: the release step applies these edits to the drafts, publishes them with Avi's go, and then marks this file Applied. Apply it only after the 2.0.9 client is live (the release order is database, Edge functions, client).

## Size check (measured 25 December)

- `wiki.draft.json` today: 26 topics, 38,085 bytes on disk (2-space JSON), 36,936 compact, 37,156 as jsonb text.
- After these edits: 26 topics, about 39,343 bytes on disk, 38,194 compact, 38,414 as jsonb text (+1,258). Limits: 40 topics, 40,000 bytes as jsonb text, so about 1,586 bytes stay free.
- Topic bodies (characters, limit 4,000 each): Results, replays, and messages 1,580 to 1,850; Shops and Marketplace 1,849 to 2,009; Your daily schedule 2,073 to 2,388; Classes and attributes 1,829 to 1,955; Gear and builds 1,841 to 1,929; Pets 2,223 to 2,337; Supporter shop 3,458 to 3,586; Titles and profiles 1,046 to 1,089.
- Measured by applying the edits below to a copy of the draft. Remeasure after applying.

## Future Updates marks for release

- Remove the eight entries tagged 2.0.9 that part 1 ships: `feedback-follow-ups` ("Follow up on an answered report"), `message-filters` ("Invitations counted once"), `entry-cf1ae480-1413-4936-9c9b-bbd777577de0` ("Full help on attributes and stats"), `entry-dabe3ff5-d6a1-495b-9b70-2e1d7118c8cc` ("Marketplace history"), `plain-weapons-bigger` ("Plain weapons you can see"), `entry-721694f6-3af7-49ba-842d-3e2748f99224` ("An Activities menu"), `pet-stays-in-sight` ("A pet left in camp stays in sight") and `showoff-pet-bigger` ("A bigger pet on the Showoff card"). "· one time" has no entry.
- Keep for part 2: `class-change-and-reset` ("Change your class, or reset your points") and `entry-7a1a48c5-2293-4271-969b-ab2e7d7e6b2e` ("House skins for every upgrade"). Keep every other entry.
- `future-updates.draft.json` today: 38 entries, 12,495 bytes on disk (11,200 as jsonb text). After: 30 entries, about 10,000 bytes on disk (8,977 as jsonb text). Limits: 40 entries and 14,000 bytes on disk.

## Wiki text (player words; each find must match once; the topic is the id in brackets)

- **Results, replays, and messages** (`results`). Replace:

  > My feedback shows replies and whether the team has read your message. Replies carry a Team reply tag.

  with:

  > My feedback shows replies and whether the team has read your message. Replies carry a Team reply tag. On an answered report, press Escalate to write back, up to 3 times on that report. It shows Escalated until the team answers again. Follow-ups don’t use your 5 a day.

- **Results, replays, and messages** (`results`). Replace:

  > Invitations shows your friend, spar, party and raid invites.

  with:

  > Invitations shows your friend, spar, party and raid invites. A new invite counts once, on Messages. Notifications lists invites under Social without counting them.

- **Shops and Marketplace** (`economy`). Replace:

  > Buying from other players opens at level 3.

  with:

  > Buying from other players opens at level 3. Marketplace › History lists your listings of the last 90 days: Sold, with the price and what you got after the fee, Cancelled or Expired. Buyers are not shown.

- **Your daily schedule** (`schedule`). Replace:

  > Under the slots, Book next afternoon opens the card of The Deep or a raid you can book. The Parties tab lists your party plans, and Requirements what you need before departure.

  with:

  > Under the slots, Book next afternoon opens the card of The Deep or a raid you can book. The Parties tab lists your party plans, and Requirements what you need before departure.
  >
  > Activities, after Schedule in the menu, lists every place your gladiator can go, with its level, who goes, when it runs and its stamina. Places above your level are grey. Go opens Schedule with that place chosen; nothing is saved until you save. Tournaments opens its own menu. Rest and Training stay in Schedule.

- **Classes and attributes** (`attributes`). Replace:

  > In My gladiator, hover, focus or tap an attribute or stat to read what it means and what changes it.

  with:

  > Hover, focus or tap an attribute or stat, in My gladiator or on a gladiator’s card, to read what it does and how its number adds up, with the Arena difference. In Plan a build, attributes also show what one more point changes.

- **Gear and builds** (`gear`). Replace:

  > Select an item tile in Inventory and shops to check its details or use Wear.

  with:

  > Select an item tile in Inventory and shops to check its details or use Wear. On an item’s details, hover, focus or tap a stat to see how that item’s number is made.

- **Pets** (`pets`). Replace:

  > A pet that stays wanders by the campfire and the tents while you are out, and others can still read and pet it.

  with:

  > A pet that stays follows you to the gate, looks out for a moment and walks back; it walks to you when you return. A pet that stays wanders by the campfire and the tents while you are out, and others can still read and pet it.

- **Supporter shop** (`supporter-shop`). Replace:

  > and pet coats $1.99 USD each (see Pets).

  with:

  > and pet coats $1.99 USD each (see Pets). A look bought once, such as a pet, coat or weapon skin, says one time after its price; dyes can be bought again, so they don’t.

- **Titles and profiles** (`titles`). Replace:

  > Gold, schedules and loot stay private.

  with:

  > The pet is drawn big beside the gladiator. Gold, schedules and loot stay private.
