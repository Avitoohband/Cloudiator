# Menus: Scroll or Pages, and three sizes (2.0) — short design

Approved by Avi 2026-11-21 from the clickable mockup https://claude.ai/artifact/J4r1gGfKugTb7aGJdKT2A4 ("Approve: Scroll + Medium default").

## Intent

Avi: "something is feel akward with the menues on pc, mobile also, it is too big. and something with the back and next dones't feels right, what about adding option to see few tiles of menues, and back to scorlling, in the option or at the top right or left of the menu".

Today (1.9): menus are a 380 px panel beside the rail; Inventory and shops, My gladiator and the Marketplace grow to 704 px wide and full height on wide screens; on a phone a tall sheet. Long lists are pages (Back/Next, dots, "Show N").

## Goals

- **Lists: Scroll | Pages.** Scroll: one list that scrolls inside the panel (wheel, trackpad, finger, keyboard); no Back, Next, dots or Show bar. Pages: today's paging, unchanged.
- **Menu size: Small | Medium | Large.** Large is today. Medium and Small make the whole panel and its contents smaller and shorter so more of the camp shows; on a phone the sheet opens lower.
- **Defaults for everyone: Scroll and Medium** (Avi's choice), including players who used 1.9.
- **Where:** two small buttons in every menu's header, left of ×: the list-style toggle (≡ in Scroll, ▤ in Pages) and the size button (S, M or L; each press goes to the next size). The same two choices in Settings under Menu. Saved on this device like the menu's place.

## Non-goals and anti-goals

- No change to the section circles (My gladiator, Inventory and shops): they stay on top and still move between sections. In Scroll mode the bottom section bar (the SectionPager's Back/Next between sections) is hidden too; the circles are the way between sections.
- No new content, no change to what any list holds or its order; no server change.
- Anti-goal: an option that silently breaks keyboard use or the existing focus rules (the pages' keys, section ← →, focus after closing a picker).

## Exact texts (approved in the mockup)

Settings (under the Menu heading): `Lists` with `Scroll` and `Pages`; `Menu size` with `Small`, `Medium`, `Large`.
Header buttons: the list toggle's accessible name `Lists: Scroll` or `Lists: Pages` (title `Scroll or pages`), showing `≡` or `▤`; the size button's accessible name `Menu size: Small|Medium|Large` (title `Menu size: small, medium or large`), showing `S`, `M` or `L`.

## Decisions (Claude's calls, stated in the mockup)

- Size steps scale the panel and everything in it: Small 0.8, Medium 0.9, Large 1 (CSS `zoom` on the panel, so popovers and layout scale with it). Heights: desktop panels are as tall as their content up to Small 440 px / Medium 540 px / Large today's max (the full-height owner menus keep `height: 100%` only at Large); the phone sheet opens at Small 48% / Medium 62% / Large today's height of the screen, and its handle (already draggable to close) expands it to Large's height when dragged up or tapped.
- Prefs: `cloudiator.menu.v1` gains `lists: 'scroll' | 'pages'` (default `scroll`) and `size: 'small' | 'medium' | 'large'` (default `medium`); each field parsed on its own as today (a bad value falls back to its default; place and pinned unchanged).
- Scroll mode uses the existing `usePagedList` with the page size set to all items (one page, no footer, no dots, no Show); the list's own keyboard keys that turned pages (PageUp/PageDown) scroll instead.
- Tests: the shared browser fixture (`tests/browser/fixtures.ts`) seeds `cloudiator.menu.v1` with `{ lists: 'pages', size: 'large' }` by default, so every existing case keeps today's layout; an option (`menuPrefs`) lets new cases choose Scroll and the sizes.

## Approaches considered

1. **Two device preferences + header buttons + Settings (chosen):** matches Avi's "in the option or at the top right or left of the menu", one code path for all paged lists via `usePagedList`.
2. Scroll only (remove paging): simpler, but Avi asked for an option, and some players like pages.
3. A separate compact layout per menu: more design work, no gain over a uniform size scale.

## Left to the builder

The CSS mechanics of each size within the numbers above; where the header buttons sit in the narrow header on a phone (they must not push the title off); how Scroll mode restores a list's scroll position when a menu reopens (keep it simple: top on open, as a new page 1 is today).
