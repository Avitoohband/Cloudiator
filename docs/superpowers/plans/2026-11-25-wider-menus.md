# Wider menus implementation plan

**Goal** — Give Inventory and shops, My gladiator and Marketplace more room on large pointer screens when a player chooses Wide in Settings.

**Design** — [Approved Wider menus design](../specs/2026-11-25-wider-menus-design.md). Use the existing browser preference store, CSS-zoomed menu surfaces and local Scroll/Pages controller.

## 1. Add the width preference and Settings row

- [x] In `tests/domain/menu-prefs.test.ts`, `tests/features/menu-prefs.test.ts` and `tests/features/settings-panel.test.ts`, cover old saves, malformed width, persistence, the labelled radio group, and its absence on compact layouts. Run focused tests before editing production code.
- [x] In `src/features/shell/menu-prefs.ts`, persist `width: 'standard' | 'wide'` independently of the other fields. In `SettingsPanel.tsx`, add the radio group below Menu size with the four approved strings.
- [x] In `MenuSurface.tsx` and `shell.module.css`, apply the width choice to eligible surfaces only. Keep the 704 px Standard desktop width and cap the 960 px Wide target against available shell space at the current zoom. Apply the width from 1220 px on hover layouts. Keep Overview text readable.

## 2. Make grid columns and paging agree

- [x] Extend `tests/domain/grid-page.test.ts`, `tests/domain/paging.test.ts` and `tests/features/paging-scroll.test.ts` for 15/24/32 tile pages, four complete Wide rows and reflow around a stable item. Confirm the new assertions fail first.
- [x] In `InventoryPanel.module.css`, let the inner grid draw eight columns when Wide applies and there is room for eight 54 px slots and seven 9 px gaps. In `grid-page.ts` and the Inventory, Shop and Forge consumers, derive page size from the rendered tracks. Use the existing zoom measurement and keep the Marketplace listing picker on its current grid.
- [x] In `usePagedList.ts` and `page-controller.ts`, keep the focused or already visible selected tile on the page when capacity changes. Otherwise retain the first visible tile by ID. Keep the ordinary paging, list-size choices and data reads intact.

## 3. Verify and hand off browser cases

- [x] Add desktop and mobile cases in `tests/browser/wider-menus.spec.ts`. Cover 24 versus 32 inventory tiles, visible camp and width at S/M/L, My gladiator and Marketplace in Scroll and Pages, Settings persistence and the 360 px phone. Leave Playwright app cases to Claude.
- [x] Run focused Vitest cases and the full offline suite using the junction-safe runner, cache off and workspace-local temp. Keep the parallel reporter-fixture failure log and rerun with one worker. Run `npm run typecheck` after the unit suite.
