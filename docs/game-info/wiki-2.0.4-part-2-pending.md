# Wiki changes to make when 2.0.4 part 2 ships

**Applied 2026-12-19 (2.0.4 part 2, release 3bd71b23, Avi's go):** the rest of this file. Wiki v30 (25 topics, 30,969 bytes) and Future Updates v20 (35 plans, 10,717 bytes: the trophies and practice dummy entry removed, the message filters entry narrowed to the Player messages filter, and the shipped live-stats sentence dropped from the class change and reset entry). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Do not apply this file again.

## Size check (measured 19 December)

- `wiki.draft.json` today: 30,773 bytes on disk (2-space JSON, 29,659 bytes compact). Limit 40,000 bytes.
- After these edits: about 31,866 bytes on disk (30,752 compact), +1,093 bytes. Within the limit.
- Topic bodies (characters, limit 4,000 each): potions 1,559 to 1,688; Classes and attributes 1,325 to 1,558; Homes and trophies 430 to 676; Arena and renown 1,192 to 1,418; Results, replays, and messages 1,323 to 1,580.
- Remeasure after applying, with a node one-liner over the file.

## Future Updates marks for release

- Remove `trophies-and-practice-dummy`.
- In `message-filters`, keep only what is left for later: "A Player messages filter will show messages between players, and invitations will count once, in Messages."
- In `class-change-and-reset`, drop the last sentence ("While you place points, after a reset or a level up, your stats show in the same window and change with each point."), which shipped.
- Keep `cleaner-menus` and `schedule-picture-tiles` (part 3), and `emotes` (part 4).

## Wiki text (player words, one block per topic)

- **Potions.** Replace "Click the Healer to open Potions in Shops." with: "Tap or click Sister Iona, the Healer, and press Shop in her bubble to open Potions in Shops. On a phone a tap near her counts, and she waits while her Shop button is open."
- **Classes and attributes.** After the free reset paragraph, add: "While you place points, after a level up or with the free reset, Live stats shows each stat Before and After, with green for better and red for worse. A shorter attack time is better. On a phone, pick one attribute above the table."
- **Homes and trophies.** Add: "Click a trophy in your room, or View in the trophy list, to see it up close: its name, what it was won for and, for titles the game recorded with a date, when. Use the arrows to see the next one. Visitors can look at your displayed trophies too."
- **Arena and renown** (the practice paragraph). Replace "Practice uses the Arena’s rules." with: "Practice uses the Arena’s rules unless you choose Adventure rules, which fight as on expeditions and in dungeons. The dummy can wear gear up to its level, up to level 30. Under Arena rules, level 15 to 30 gear fights as its level 10 version, as in the Arena."
- **Results, replays, and messages.** After "Use the tick on a message or Mark all to mark messages read.", add: "Filters above each list show one kind at a time, with the count of new ones. Invitations shows your friend, spar, party and raid invites. Accept or Decline a friend or spar invite there. A party or raid invite opens its card, to check the time and stamina."

## Future Updates draft size (unchanged by this task)

36 entries, 12,478 bytes on disk (limits 40 entries and 14,000 bytes). Removing `trophies-and-practice-dummy` and shortening two entries at release only shrinks it.
