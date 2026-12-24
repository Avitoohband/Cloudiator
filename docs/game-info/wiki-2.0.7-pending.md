# Wiki changes to make when 2.0.7 ships

**Applied 2026-12-24** with the 2.0.7 release (8706ebc3): published as Wiki v40 (26 topics, 36,965 bytes) and Future Updates v32 (31 plans, 9,328 bytes), with Avi's go ("Today 13:00 Israel (Recommended)"). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Kit: parent `logs/p207-release-20261224/`.

Pending: apply at the 2.0.7 release, on Avi's go. Staged 2026-12-24 at Task 14. Nothing here is published, and `wiki.draft.json` and `future-updates.draft.json` are NOT edited yet: as in 2.0.4, the release step applies these edits to the drafts, publishes them with Avi's go, and then marks this file Applied. Apply it only after the 2.0.7 client is live (the release order is database, Edge functions, client).

Words for the secret in camp: only the hint "Something with a red tail hides near the camp." Nothing about where it is, what it gives, how often or when, here, in the Wiki, the changelog or Future Updates.

## Size check (measured 24 December)

- `wiki.draft.json` today (= the published Wiki v38): 25 topics, 35,249 bytes on disk (2-space JSON), 34,135 compact, 34,349 as jsonb text.
- After these edits: 26 topics, about 37,894 bytes on disk, 36,745 compact, 36,965 as jsonb text (+2,616; remeasured after the final review's wording fixes). Limits: 40 topics, 40,000 bytes as jsonb text, so about 3,000 bytes stay free.
- Topic bodies (characters, limit 4,000 each): Menus and settings 1,923 to 1,933; Camp life 975 to 1,097; Supporter shop 3,290 to 3,475; Pets (new) 2,223.
- Measured by applying the edits below to a copy of the draft and checking it against the server's document rule (keys, ids, 40 entries, titles of at most 80 and bodies of at most 4,000 characters, 40,000 bytes of jsonb text); the client's `parseGameInfo` reads it whole. Remeasure after applying, for example: `node -e "const d=JSON.parse(require('fs').readFileSync('docs/game-info/wiki.draft.json','utf8'));console.log(d.entries.length,Buffer.byteLength(JSON.stringify(d)),Math.max(...d.entries.map(e=>e.body.length)))"`.

## Future Updates marks for release

- Remove the three entries tagged 2.0.7, which all ship: `entry-5cade841-58b0-4c7c-97d9-b5af84ee2788` ("Name your pet"), `entry-3f41434a-94bc-45e3-9138-d68e2a5bedc9` ("Something with a red tail"; its hint moves to the Wiki's Camp life below) and `pet-coats-and-winged-cat` ("Pet coats, two cats and an owl"). Checked against what 2.0.7 builds: every sentence in the three holds (the name and its free change, hover or tap, the camp's own animals leaving, three lines, Pet and Report, Comes along or Stays in camp, coats at $1.99 for the pet you own, the two cats and the owl at $3.99, the owl that flies behind you and lands, five coats each, no combat bonus), so none keeps a part for later.
- Keep `more-pets` (2.1: the bat, the tiny dinosaur and the cloud calf) and every other entry.
- `future-updates.draft.json` today (= the published Future Updates v30): 34 entries, 11,849 bytes on disk (10,786 as jsonb text). After: 31 entries, about 10,289 bytes on disk (9,328 as jsonb text). Limits: 40 entries and 14,000 bytes on disk (the record-plans practice; the server's own limit is 40,000 bytes).

## Wiki text (player words; each find must match once; the topic is the id in brackets)

- **Menus and settings** (`interface`). Replace:

  > You can change your look, worn title and tournament entry up to 200 times total per game day.

  with:

  > You can change your look, your pet, worn title and tournament entry up to 200 times total per game day.

- **Camp life** (`camp`). Replace:

  > Click or tap a cat, dog, rabbit or bird to pet it and see its reaction.

  with:

  > Every animal in camp is a player’s pet. Hover a pet, or tap it on a phone, to read its name and a line, and press Pet to see it react (see Pets).
  >
  > Something with a red tail hides near the camp.

- **Supporter shop** (`supporter-shop`). Replace:

  > The Supporter Banner costs $2.99 USD and the Camp dog $3.99 USD.

  with:

  > The Supporter Banner costs $2.99 USD. The Camp dog, the winged cat, the tabby cat and the owl cost $3.99 USD each, and pet coats $1.99 USD each (see Pets).

- **Supporter shop** (`supporter-shop`). Replace (Cosmetics has been its own section of My gladiator since 2.0.4 part 3):

  > Wear a skin, banner or pet in My gladiator › Worn equipment › Cosmetics, or in Inventory under the Cosmetics chip.

  with:

  > Wear a skin, banner or pet in My gladiator › Cosmetics, or in Inventory under the Cosmetics chip.

- **Supporter shop** (`supporter-shop`). Replace:

  > Pets follow you in camp.

  with:

  > Pets follow you in camp and can come along on trips. Name your pet and choose its coat with the Pets chip in My gladiator › Cosmetics.

- **Pets** (`pets`, a new topic, placed right after Camp life). Body:

  > Your pet follows your gladiator around the camp. Open My gladiator › Cosmetics and press Pets: your pet’s page shows it with its name, What it says, When you leave camp and its coats, and one Save. Under All pets, Wear one of yours or Try it on for any other.
  >
  > A name has 3 to 20 letters, numbers, spaces, - or _, and two pets may share one. Write up to three lines of 60 characters each, in any language. Renaming is free. Each pet keeps its own name, lines and coat, so switching pets loses nothing. A pet without a name shows its kind, and one without lines says a line of its kind.
  >
  > Every animal in camp belongs to a player. Hover a pet on a computer, or tap it on a phone, to see its name, whose pet it is and one of its lines, the next one each time. Press Pet for hearts and a reaction. Petting shows only on your screen.
  >
  > When you leave camp, your pet Comes along or Stays in camp; it starts on Comes along. A pet that comes along walks beside you on expeditions, in The Deep and in dungeons, live and in replays. It stops when you stop, sits while you rest, waits at the side in a fight and hops when you win. In a party dungeon, each member’s pet that comes along joins the party. Raids show no pets yet. A pet that stays wanders by the campfire and the tents while you are out, and others can still read and pet it. A trip keeps the pet, coat and choice it started with: a change counts from your next trip. Replays show a pet’s name and lines as they are now.
  >
  > The winged cat, the tabby cat and the owl cost $3.99 USD each in Supporter shop › Pets. The owl flies where the other pets walk and lands when you stop. Coats change a pet’s colors: five for each of the six pets, $1.99 USD each and yours to keep. A coat needs its pet, from a code too. Choose one under Coat on your pet’s page; a $ marks a coat you can buy. You can try any pet or coat on there, but only your own can be saved. Pets and coats are looks only.
  >
  > On another player’s pet, Report asks once, then sends its name and lines to the crew. You can report five pets per game day, and a pet without words has nothing to report. If the words don’t fit the camp, the crew removes its name and lines; the owner gets a message and can write new ones.

The Season pass topic needs no change: the Ember hound and the Christmas deer are pets like the others, named and dressed on the same page. The Camp life guide video (filmed before 2.0.7) still shows the camp's own animals; it is left as it is until a new guide is filmed.
