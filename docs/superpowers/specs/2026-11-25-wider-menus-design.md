# Wider menus (Cloudiator 2.0)

Design for Avi’s review, 2026-11-25. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-wider-menus/index.html).

## Why and goals

Avi picked **Wider menus** from Future Updates on 2026-11-25. “Menus can grow wider on large screens, so more rows and bigger cards fit on a page.”

Idea **85** records the earlier menus work alongside Avi’s reminder “Menus next and backwards instead of scrolling.” Idea **102** records the follow-up in Avi’s words: “something is feel akward with the menues on pc, mobile also, it is too big. and something with the back and next dones't feels right, what about adding option to see few tiles of menues, and back to scorlling, in the option or at the top right or left of the menu”. The approved 2026-11-21 design starts everyone on Scroll and Medium and gives each menu header the two existing controls. [Ideas log](2026-10-29-next-patch-ideas.md) · [Scroll/Pages and sizes design](2026-11-21-menu-scroll-size-design.md) · [Wiki draft](../../game-info/wiki.draft.json).

- Make better use of a large desktop window while leaving recognizable camp space around the menu.
- Fit more items in the same pages of the bag and shops. Give the paired item detail card more room for names, stats and actions.
- Let players choose width independently of list style, size and rail position. Remember the choice in this browser.

## Non-goals

Freeform resizing, more menu sizes, new inventory sorts or gear actions, new art, wider narrow forms, increased read limits, cross-device sync and updates to game or combat rules are outside this design.

## Approaches and recommended behavior

1. **Recommended — Standard or Wide in Settings.** Target the three menus with content that can use more space: Inventory and shops, My gladiator and Marketplace. Wide gives grids extra columns, widens the side-by-side equipment and item detail cards, and gives existing Marketplace row details more room. Single-column readable text such as an overview or an item description keeps a readable line length. Settings and narrow forms keep their current width.
2. Automatic width on large windows saves a click and makes the feature immediately visible. It would change the amount of visible camp for current players on their next visit.
3. A draggable panel allows more precise choices. Each rail position, zoom level and panel-size change would need a safe drag and keyboard equivalent.

## Player flow

1. **Recommended.** On a desktop, open **Settings › Menu**, then choose **Wide** under **Menu width**. The existing size and list settings remain available.
2. **Recommended.** Open **Inventory and shops**. At 1280 × 720 with Medium, the default 704 design-pixel panel renders at roughly 634 px, and Wide targets 960 design px, roughly 864 px. The desktop grid shows six columns in Standard and up to eight in Wide. Wide can hold 32 tiles across four rows where Standard holds 24. The item detail card beside them gains room.
3. Switch between **Scroll** and **Pages** with the existing button. Scroll shows one continuous list. Pages keeps the existing **Back**, **Next**, page circles and **Show** where applicable. **Recommended.** Grid pages take the full rows the actual grid can draw. Text and history lists keep their existing row count choices. Changing width keeps the selected item visible if its page changes. Otherwise anchor to the first visible row or tile, using its ID and the current sort order.
4. **Recommended.** Change the width back to Standard any time. If the window shrinks below the Wide breakpoint, the layout returns to its fitting width. The setting still says Wide and takes effect when the window grows again.

### Exact new player text

| Place | Text |
| --- | --- |
| Settings › Menu, after Menu size | **Menu width** |
| Radio choices | **Standard**, **Wide** |
| Help next to the choices, also used at narrow desktop widths | **More room for items and cards on large screens.** |

The heading supplies the radio group’s accessible name. The selected choice is announced by the native control. The existing Settings footer “Saved in this browser. Changes apply at once.” also covers width. The mockup’s review controls and dashed outlines are review aids.

## Desktop and phone

- **Recommended.** Use the existing large-desktop start point of 1220 CSS px and pointer/hover layout. Use measured shell space and rail insets to cap the 960 design-pixel target at each size. Keep at least 16 rendered px of shell edge clearance and about 240 px of visible camp across the width of the stage at the qualifying breakpoint. On left and right rails, expand away from the rail. Above a bottom rail, grow around the center. If a cap would make Wide smaller than the existing layout, use the existing width.
- **Recommended.** Resolve widths in the menu's local coordinates and use effective CSS zoom for viewport measurements. At Standard, the existing shell is 380 design px with the current 704 design-pixel exception at large desktop widths. In Wide, allow eight grid columns only when the actual grid has space for them at the current view, with a recommended minimum slot width of 54 local CSS px plus current gaps. Preserve a readable detail card and allow the existing grid/list fallback when space is tight. The menu body scrolls independently from its header and footer.
- **Recommended.** Below 1220 px, a noncompact desktop still shows the setting and uses the existing layout. At 360 px and on touch layouts the width setting is hidden, the sheet remains screen-width, and Small, Medium, Large, Scroll and Pages work as today. In Pages the phone bag fits five columns by three rows. The sheet handle, item detail overlay, tap targets and safe-area spacing retain the established behavior.
- **Recommended.** Reflow with keyboard focus on the same control or visible selected item. If its node must remount, restore focus by stable item identity or to the menu header when the item is absent. Keep current Escape and focus return, dialog and profile card coverage, page keys and section navigation. Pointer hover leaves keyboard focus alone.

## Data, rules and migration

- **Recommended.** Extend the field-by-field parser in `src/features/shell/menu-prefs.ts` with `width: 'standard' | 'wide'` in `cloudiator.menu.v1`. Default missing or invalid width to Standard while parsing pin, edge, lists and size independently. Reuse the existing storage and memory fallback and subscription. No backfill or account field.
- **Recommended.** Put the effective width on the relevant MenuSurface panels. Use `SettingsPanel.tsx` for the radio group and `shell.module.css` for the available width and intersections with size/position. Update the consumers of `inventory/grid-page.ts` and the corresponding CSS together. Derive the column count and page capacity from the same effective grid layout. Keep slot identities, selected items, list order, limits, cursor semantics and existing `usePagedList` reads. Width changes can reflow local data and should issue zero requests solely for setting changes.
- No tables, commands, server permission changes, SQL source or migration. The SQL37+ and post-M42 sequence is available to the server features. Existing game rules, bag capacity and commerce rules apply. Accept only the known width values from local storage. Client styling carries no authority over items, limits or reads.
- **Recommended later checks.** Old and malformed preferences, desktop at 1219/1220/1280 and after resize, all three rail positions and sizes, switching Scroll/Pages mid-list, paged grids at 24/32 and 15 items, exact same-name selected instance and keyboard focus across reflow, 360 px touch layout, and no gaps in existing list reads. After shipping, add the Settings path to **Menus and settings** in the Wiki.

## Questions for Avi

1. Default width — **Standard, with Wide opt-in (recommended)** or Wide automatically on qualifying desktops?
2. First release scope — **Inventory and shops, My gladiator and Marketplace (recommended)** or Inventory and shops only?
3. Control placement — **Settings only (recommended)** or also a width icon in eligible desktop menu headers?
