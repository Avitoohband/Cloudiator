# Easier menus: bigger text, ⓘ details, buttons in view (2.1)

Status: approved by Avi on 2026-12-26 (mockup v2 and this written design).
Ideas 257, 258 and 259 in the [ideas log](2026-10-29-next-patch-ideas.md), the [roadmap](../../ROADMAP.md) (2.1) and the
Future Updates entry `easier-to-read`. Mockup (v2, approved): parent `logs/text-and-names-20261226/mockup/`.

## Why

Avi, playing on 2026-12-26:

- "I want to make the text bigger so it will be easy to read. Maybe we can like write a summary or the important stuff in
  big text, and when the player is hover or click on that in phone, mobile, he have the whole information, because it's
  hard to read."
- On the first mockup: "I want it bigger." And: "those buttons should be in the card, so everything is the same screen, and
  the player doesn't need to scroll every time you want to do some action".
- "The notification at the bottom of my Gladiator ... is hiding the menu's names when hover in PC, when the number is
  bottom." (Settings > Menu set to Bottom.)

Measured on 2026-12-26: menus open at the Medium size, which draws them at 90% (`.surface` zoom). On the Schedule, small
labels render at 10.4 px and texts at 12.8 px.

## What Avi decided

- "Short + big, ⓘ details (Recommended)": short lines in big text; the longer explanation behind an ⓘ.
- "Both in 2.1 (Recommended)": the bigger text and the menu-names fix both ship in 2.1.
- On the first mockup: "I want it bigger", and "Every menu (Recommended)".
- Mockup v2 (normal text 18 px, buttons that stay in view): "Looks good (Recommended)".
- The menu names: "B: bar steps up (Recommended)".
- The camp's own pop-ups get the bigger text too: "Yes, them too (Recommended)".
- This design: "Approve it (Recommended)".

## Goals

1. At the default menu size, on desktop and phone, menu text renders as in the approved mockup v2: small labels 15 to
   16 px, normal text 18 px, names, card lines and buttons 19 to 24 px (all tiers in section 1).
2. Long explanations become short lines; the full words are one hover, click or tap away behind an ⓘ. Nothing is removed.
3. After the player picks something, no button that acts on it needs scrolling to reach.
4. With the menu at the bottom on PC, the camp bar never covers the menu's names.

## Non-goals

- The camp's own text (names over heads, speech bubbles, the top bar): it has its own Settings.
- New menus, new actions or changed rules. Only the size and place of text and buttons change.
- Rewording beyond turning a long line into a short line plus its details.

## Anti-goals

- Information lost: every word shown today stays reachable.
- An action hidden behind an ⓘ or a hover: buttons stay buttons, always visible.
- Bigger text that pushes buttons out of view (goal 3 exists for this).
- Worse keyboard or screen reader use.

## Constraints

- Menu panels use `.surface` with `zoom: var(--menu-zoom)`: Large 1, Medium 0.9 (the default), Small 0.8
  (`src/features/shell/shell.module.css`). The size is saved in `cloudiator.menu.v1`
  (`src/features/shell/menu-prefs.ts`, `DEFAULT_MENU_PREFS.size = 'medium'`). A saved size is kept, so the bigger text
  must come from what each size draws, not from a new default: a player who never opened Settings gets it too.
- Game Info and Messages scale their text with `PANEL_TEXT_ZOOM` (0.9, 1, 1.125); they follow the same new scale.
- The pinned footer already exists: `PanelFooter` (`src/features/paging/PanelFooter.tsx`) moves buttons into the menu's
  bottom strip, outside the scrolling part. The Schedule's activity card (`BigCard`) uses it for Use activity, which is
  why that button never scrolls away today.
- Reference screens: desktop 1280×720 and phone 384×646 (the sizes of the measurements and the mockup).

## Approaches

Text size (Claude's call; Avi described the outcome he wants):

1. Raise the menu zoom, one number. Fastest, but it scales pictures, padding and layouts too, phone layouts overflow,
   and the tiny label styles stay tiny next to the rest. Not chosen.
2. **A shared text scale with floors (chosen).** Menu text uses a few shared sizes (label, body, name, title), set so the
   default size draws labels at 15 px or more, body text at 18 px and names at 19 to 24 px. Pictures and layouts change
   only where the bigger text needs room. The Size choice in Settings still makes the whole menu a step smaller or
   bigger around the new default.
3. Tweak each menu by hand. Inconsistent, and menus get missed. Not chosen.

Details: Avi chose the ⓘ, over a "More" fold-out under each line or a separate details view.

The menu names: A, the menu drawn above the bar; **B, the bar steps up (chosen)**; C, the bar fades while the menu shows.

## Design

### Where it applies

- The rail's menus, Messages and Game Info, and everything that opens from them: dialogs, cards and popovers.
- The camp's own pop-ups too (While you were away, gift cards, notices, result reveals): Avi, "Yes, them too
  (Recommended)".
- On a phone, the player's "Menus open" choice (Half or Full) is kept. In Half the header gets more compact and the
  footer stays one row; the buttons-in-view check runs in both (Claude's call).

### 1. Bigger text

- At the default size (Medium), on desktop and phone, text falls in these tiers, taken from the approved mockup v2
  (Claude's call: the floors follow the mockup Avi approved, including its smaller header and list text):

| Tier | What | Size |
|---|---|---|
| Heading | a section's title, a card's name | 27 to 32 px |
| Name | names, card lines, buttons | 19 to 24 px |
| Body | normal text | 18 px |
| List | the menu's own list of menus | 17 px |
| Label | kickers such as MORNING, slot facts, chips | 15 to 16 px |
| Chrome | the header's small line and stat labels, tabs, the paging bar, counts and badges on tiles | 13 px or more |

- Small and Large stay one step each way from Medium.
- Rendered size means the computed font size multiplied by every zoom on the way, as the mockup's checks measured it.
- A menu may use more of the screen's height so that what fits today still fits (the builder's call, per menu).

### 2. Short lines with an ⓘ

- Rule: a line of more than about 12 words, or one that wraps to more than two lines at the new size, becomes a short
  line (a few words, the key fact) with an ⓘ holding the full text. From the approved mockup: "3 rooms, then the dragon
  Veyr", with the ⓘ holding "Fight through three rooms to reach Veyr. Bring tier 27 gear and use Frost against the
  dragon."
- The ⓘ is a round "i" button beside its line. On PC, pointing at it shows the details; a click keeps them open; another
  click, Escape, a click elsewhere or scrolling closes them. On a phone, a tap opens them and a tap again or elsewhere
  closes them. With the keyboard, focus shows them, Enter or Space keeps them open and Escape closes them. One is open at
  a time, and the bubble stays inside the screen.
- The button's name says what it explains ("More about Training"); it carries `aria-expanded`, and the bubble is linked
  with `aria-describedby`, so a screen reader reads the full text without a hover.
- One shared component serves every menu; the texts stay in each feature's own text files.
- The short lines are plain player words. Avi sees them in the build's screenshots before release.
- Exempt (Claude's call): reading content (Game Info, the Wiki, patch notes, messages, player-written text) gets the
  bigger text but no ⓘ. Warnings, errors, the reason a button is unavailable, confirmations, and anything about money or
  spending stay in full and always visible. Text that comes from the server or is built from values keeps its full form
  unless it has a written short form.

### 3. Buttons stay in view

- Rule: after the player picks something, every button that acts on it is visible without scrolling, at the default
  size, on desktop and phone, even with long content (a long description, many friends, many rows).
- A button that acts on the whole view (Save schedule, Undo changes, Queue build, Save, Confirm trip, List for sale, Buy
  in a detail view) moves into the menu's pinned footer through `PanelFooter`, as Use activity does. A button on a card
  in a list stays on that card, beside its name or price, or pinned at the card's foot when the card is taller than the
  view.
- The places found on 2026-12-26 by reading the code. Each is checked in the game during the build, and the build adds
  any further place it finds:

| Menu | Buttons | Code |
|---|---|---|
| Schedule, the day | Save schedule, Undo changes | `schedule/SchedulePanel.tsx` |
| Schedule, Hard, challenge and party rows | Choose party, Change role, View party | `schedule/PartiesSection.tsx` |
| The Deep | Plan The Deep, Cancel delve | `schedule/DeepSchedule.tsx` |
| Raids | Choose solo or party, Plan solo raid | `raids/RaidSchedule.tsx` |
| Party for a dungeon or raid | Confirm trip, Done, Cancel | `dungeon/DungeonPartyPanel.tsx` |
| Inventory, Wearing now | Cancel changes | `inventory/InventoryPanel.tsx` |
| Shops | Buy | `shops/ShopCard.tsx` |
| Supporter shop (phone) | Buy, Preview | `supporter/SupporterShop.tsx`, `supporter/PaidItemCard.tsx` |
| Season pass | Buy, Continue to PayPal | `season-pass/SeasonPassShop.tsx` |
| Marketplace, Sell | List for sale | `market/MarketPanel.tsx` |
| My gladiator, gear (desktop) | Wear, Undo, Remove | `character/WornEquipment.tsx` |
| Plan a build | Queue build | `build/BuildPanel.tsx` |
| Pets | Save | `character/PetEditor.tsx` |
| Home (phone) | Place, Put away, Upgrade, Invite | `homes/HomeOwnerPanel.tsx` |
| Home, a trophy close up (phone) | Move, Put away | `homes/TrophyCloseUp.tsx` |
| Gladiators, a player's card (desktop) | Follow, Compare, Spar, History | `character/ProfileCard.tsx` |
| Arena (phone) | Watch replay | `arena/ArenaPanel.tsx` |
| Messages and events with long text | Change look, View, Open shop | `messages/MessagesPanel.tsx`, `events/CrossoverDetail.tsx` |
| Game Info editor (team only) | Make code, Save draft, Publish | `game-info/CodesTab.tsx`, `game-info/GameInfoEditor.tsx` |

(Paths under `src/features/`.)

### 4. The bottom menu's names

- Cause, measured at 1280×720 with Settings > Menu set to Bottom: the menu rail sits 8 px above the bottom edge and is
  54 px tall; its names appear 12 px above it and are 25.5 px tall. While the rail shows, the camp bar (`.awayStack`) is
  raised to 78 px, so it overlaps the names by about 20 px. Both have z-index 7 and the bar comes later in the page, so
  the bar is drawn over the names.
- Fix B: while the bottom rail shows, the camp bar sits above the names. Its distance from the bottom is the rail's
  offset, plus the rail's height, the names' gap and height, and a small margin (about 116 px at today's sizes). It is
  worked out from those values, so it follows the bigger text. It slides with the rail (0.22 s) and comes back down when
  the rail hides; with reduced motion it moves without sliding.

## Testing

- Sizes: a browser check opens every menu at the default size, on desktop and phone, and checks each tier's rendered
  size (section 1).
- The ⓘ: unit tests for its open and close rules (hover, click to keep, Escape, a click elsewhere, scrolling, one at a
  time), and a browser check on desktop and phone.
- Buttons: one browser check per place in the table. It picks the thing with long content and checks that the button's
  box lies inside the visible part of the menu without scrolling, on desktop and phone.
- Names: with the bottom menu at 1280×720, point at each rail button; the name's box does not touch the camp bar's box,
  and the point at the name's centre hits the name.
- Existing tests that read a long text move to its details text.

## Left to the builder

- How the shared scale is built in CSS, and each menu's height.
- Which lines get an ⓘ (by the rule above), and their short lines (by the same rule).
- For each place in the table, pinned footer or button on the card (by the rule above).

The work touches every menu and splits naturally by menu.
