# Wiki changes to make when 2.0.8 ships

Pending: apply at the 2.0.8 release, on Avi's go. Staged 2026-12-25 at Task 12. Nothing here is published, and `wiki.draft.json` and `future-updates.draft.json` are NOT edited yet: the release step applies these edits to the drafts, publishes them with Avi's go, and then marks this file Applied. Apply it only after the 2.0.8 client is live (the release order is database, Edge function, client).

## Size check (measured 25 December)

- `wiki.draft.json` today: 26 topics, 37,894 bytes on disk (2-space JSON), 36,745 compact, 36,965 as jsonb text.
- After these edits: 26 topics, about 38,072 bytes on disk, 36,923 compact, 37,143 as jsonb text (+178). Limits: 40 topics, 40,000 bytes as jsonb text, so about 2,850 bytes stay free.
- Topic bodies (characters, limit 4,000 each): Gear and builds 1,608 to 1,841; Titles and profiles 1,063 to 1,046; Supporter shop 3,475 to 3,458; Season pass 1,031 to 1,014.
- Measured by applying the edits below to a copy of the draft. Remeasure after applying.

## Future Updates marks for release

- Remove the three entries tagged 2.0.8, which all ship: `armor-for-her` ("Armor made for her"), `meadow-camp-pieces` ("A fresh look for the well and seats") and `menu-click-sounds` ("A sound for every control").
- Keep `more-game-sounds` (2.1) and every other entry.
- `future-updates.draft.json` today: 39 entries, 12,612 bytes on disk (11,283 as jsonb text). After: 36 entries, about 11,793 bytes on disk (10,566 as jsonb text). Limits: 40 entries and 14,000 bytes on disk.

## Wiki text (player words; each find must match once; the topic is the id in brackets)

- **Gear and builds** (`gear`). Replace:

  > Level 15 to 30 gear now shows on your gladiator, each piece on its own.

  with:

  > Level 15 to 30 gear now shows on your gladiator, each piece on its own.
  >
  > A female gladiator wears her own cut of every armor: an open face, her own hair out behind a half helmet or half hood, a waist, a skirt and slimmer boots. It is the same item, with the same stats and price, and dyes work on it too.

Cosmetics has been its own section of My gladiator since 2.0.4 part 3. These three topics still give the older path; after these edits no topic says "Worn equipment › Cosmetics".

- **Titles and profiles** (`titles`). Replace:

  > ✦ Open my Showoff card in My gladiator › Worn equipment › Cosmetics.

  with:

  > ✦ Open my Showoff card in My gladiator › Cosmetics.

- **Supporter shop** (`supporter-shop`). Replace:

  > Choose one under Weapon skin in My gladiator › Worn equipment › Cosmetics.

  with:

  > Choose one under Weapon skin in My gladiator › Cosmetics.

- **Season pass** (`season-pass`). Replace:

  > Wear it from the gift button or My gladiator › Worn equipment › Cosmetics.

  with:

  > Wear it from the gift button or My gladiator › Cosmetics.
