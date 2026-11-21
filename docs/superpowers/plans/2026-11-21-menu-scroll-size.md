# Menus: Scroll or Pages, and three sizes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every menu can show its lists as one scrolling list or as today's pages, at Small, Medium or Large size, chosen from two header buttons or Settings; everyone starts on Scroll and Medium.

**Architecture:** Two new device preferences in the existing menu store (`menu-prefs.ts`, key `cloudiator.menu.v1`). The paging layer (`usePagedList`, `Pager`, `SectionPager`) reads the list style and, in Scroll mode, shows all rows as one page with no bar. The menu surface reads the size and applies a `zoom` and height per step. The shared browser fixture pins today's layout for existing cases.

**Tech Stack:** Next.js 16 client (React 19, CSS modules), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-21-menu-scroll-size-design.md` (approved by Avi 2026-11-21 from the mockup).

## Global Constraints

- Defaults for everyone: `lists: 'scroll'`, `size: 'medium'`; saved in `cloudiator.menu.v1` with `pinned` and `place`, each field parsed on its own (a bad value → its default).
- Exact texts: Settings `Lists` (`Scroll`, `Pages`), `Menu size` (`Small`, `Medium`, `Large`); header buttons: accessible names `Lists: Scroll` / `Lists: Pages` (title `Scroll or pages`, shows `≡` / `▤`), `Menu size: Small` / `Medium` / `Large` (title `Menu size: small, medium or large`, shows `S` / `M` / `L`). No other new player text.
- Size steps: zoom Small 0.8, Medium 0.9, Large 1. Desktop panel height: as tall as its content up to Small 440 px, Medium 540 px, Large today's (only Large keeps the owner menus' `height: 100%`). Phone sheet opens at Small 48%, Medium 62%, Large today's height of the viewport; its handle expands it to Large's height when tapped or dragged up.
- Section circles (My gladiator, Inventory and shops) stay and still move between sections; in Scroll mode `SectionPager`'s bottom bar is hidden.
- No server change; no change to what lists hold or their order; keyboard and focus rules keep working (PageUp/PageDown scroll natively in Scroll mode).
- Repo rules (AGENTS.md): TDD; stage by path; no installs; no network.

## Review Focus

1. A player who saved 1.9 prefs (`{pinned, place}` only) opens 2.0: gets Scroll + Medium, keeps pinned and place — Task 1 test.
2. Scroll mode on a list that loads more rows as you page (`more` in `usePagedList`, e.g. Results or Notifications that fetch older rows): the list must still load more when scrolled to its end, not stop at the first batch — Task 2 test.
3. A page jump made from outside (e.g. `goToIndex` used by Back from a replay to the row it came from, or "Find" scrolling a row into view) must still land on that row in Scroll mode — Task 2 test.
4. Size Small on a 360 px phone: the header buttons and × never push the title off or wrap — Task 3 browser case.
5. Switching Scroll ↔ Pages while a list is on page 3: Pages starts again at the page holding the first row that was in view (or page 1), never an empty page — Task 2 test.

---

### Task 1: Preferences, Settings rows and header buttons

**Files:**
- Modify: `src/features/shell/menu-prefs.ts` (types, defaults, `parseMenuPrefs`), `src/features/shell/SettingsPanel.tsx` (two rows under the Menu heading, shown on phones too — today the Menu section shows a "mouse or trackpad" note on compact layouts; the new rows show on every layout), `src/features/shell/MenuSurface.tsx` (two header buttons left of ×)
- Test: `tests/features/menu-prefs.test.ts` (existing or new), `tests/features/settings-panel.test.ts` or the existing Settings unit test file

**Interfaces:**
- Produces: `export type MenuLists = 'scroll' | 'pages'`, `export type MenuSize = 'small' | 'medium' | 'large'`, `MenuPrefs = { pinned: boolean; place: MenuPlace; lists: MenuLists; size: MenuSize }`, `DEFAULT_MENU_PREFS = { pinned: false, place: 'left', lists: 'scroll', size: 'medium' }`, `export const MENU_SIZES: readonly MenuSize[] = ['small', 'medium', 'large']`, `export function nextMenuSize(size: MenuSize): MenuSize` (small→medium→large→small). `useMenuPrefs()` / `writeMenuPrefs(partial)` unchanged in shape.

- [ ] **Step 1: Failing tests:** `it('reads a 1.9 menu choice as Scroll and Medium, keeping pinned and place (menus 2.0)')` (`parseMenuPrefs('{"pinned":true,"place":"right"}')` → `{ pinned: true, place: 'right', lists: 'scroll', size: 'medium' }`); `it('keeps each new choice on its own and drops a bad one (menus 2.0)')` (`{"lists":"pages","size":"huge"}` → lists pages, size medium); `it('cycles the size button small, medium, large (menus 2.0)')`; Settings: `it('shows Lists and Menu size on every layout and saves them (menus 2.0)')` (both radiogroups with the exact labels; choosing Pages writes `lists: 'pages'`); header: `it('names the header buttons by the current choice and changes them (menus 2.0)')` (accessible names `Lists: Scroll` → press → `Lists: Pages`; `Menu size: Medium` → press → `Menu size: Large`).
- [ ] **Step 2: Run, watch them fail.** `npx vitest run <files>`
- [ ] **Step 3: Implement** per the Interfaces and Global Constraints (Settings rows reuse `settingsField` + `settingsSeg` radiogroups like Menu position).
- [ ] **Step 4: Run** the files, `npm run typecheck`. **Step 5: Commit** `feat: menu list style and size choices (Settings and header buttons)`.

### Task 2: Scroll mode in the paging layer

**Files:**
- Modify: `src/features/paging/usePagedList.ts`, `src/features/paging/Pager.tsx`, `src/features/paging/SectionPager.tsx` (`SectionPager` only; `SectionStrip` unchanged), `src/features/paging/usePageKeys.ts` (PageUp/PageDown turn pages only in Pages mode), and the menu surface's `data-paged` (`MenuSurface.tsx`: only in Pages mode)
- Test: `tests/features/paging-scroll.test.ts` (new) and the existing paging unit tests

**Interfaces:**
- Consumes: Task 1's `useMenuPrefs().lists`.
- Produces: in Scroll mode `usePagedList` returns `page: 0`, `pages: 1` (or null while more may load), `size` = all loaded rows, `rows` = all loaded rows, `canBack/canNext` false; `goToIndex(i)` scrolls row `i` into view (via `listRef` and `pageRowsOf`); with `more` (lists that fetch older rows) it requests the next batch when the list's last row scrolls into view (an IntersectionObserver on the last row, or the existing "more" trigger reused). `Pager` and `PageDots` render nothing in Scroll mode; `SectionPager` renders nothing in Scroll mode.

- [ ] **Step 1: Failing tests:** `it('shows every row on one page with no bar in Scroll mode (menus 2.0)')`; `it('still loads older rows when the end of the list scrolls into view (menus 2.0)')` (Review Focus 2); `it('goToIndex scrolls the row into view in Scroll mode (menus 2.0)')` (Review Focus 3); `it('switching to Pages starts on the page of the first row in view, never an empty page (menus 2.0)')` (Review Focus 5); `it('PageDown and PageUp turn pages only in Pages mode (menus 2.0)')`; `it('Pages mode is unchanged (menus 2.0)')` (the existing paging cases pass with `lists: 'pages'`).
- [ ] **Step 2: Run, watch them fail. Step 3: Implement. Step 4: Run** the files, the full `npx vitest run`, `npm run typecheck`. **Step 5: Commit** `feat: Scroll mode shows a menu's list as one scrolling list`.

### Task 3: The three sizes

**Files:**
- Modify: `src/features/shell/MenuSurface.tsx` (`data-menu-size={size}` on the surface), `src/features/shell/shell.module.css` (`.surface` zoom and max-height per `data-menu-size`; the owner menus' `height: 100%` only at Large; the phone sheet's height per size and the handle expanding to Large's height), the sheet handle's existing pointer code in `MenuSurface.tsx` (tap or drag up → expanded, a component state reset when the menu closes)
- Test: `tests/features/menu-size.test.ts` (new; the attribute and the expand state), browser cases in Task 4

**Interfaces:**
- Consumes: Task 1's `useMenuPrefs().size`.
- Produces: `data-menu-size="small|medium|large"` and `data-sheet-expanded` on the surface (browser cases select on them).

- [ ] **Step 1: Failing tests:** `it('marks the panel with the chosen size (menus 2.0)')`; `it('expands a phone sheet from its handle and forgets it on close (menus 2.0)')`.
- [ ] **Step 2: Run, watch them fail. Step 3: Implement** with the Global Constraints' numbers. **Step 4: Run** the files, `npx vitest run`, `npm run typecheck`. **Step 5: Commit** `feat: Small, Medium and Large menus`.

### Task 4: Test fixture, browser cases and player docs

**Files:**
- Modify: `tests/browser/fixtures.ts` (a `menuPrefs` option, default `{ lists: 'pages', size: 'large' }`, written to `localStorage['cloudiator.menu.v1']` by `context.addInitScript` before any page loads, merged with any prefs a case sets itself; a case that tests the defaults passes `menuPrefs: null` to write nothing), `docs/CHANGELOG.md` (one bullet under `## 2.0` → `### Built`, ≤ 240 characters, the section ≤ 20 bullets), `docs/FEATURES.md` (a row, version 2.0, Built), `docs/game-info/wiki.draft.json` (the menus entry's first paragraph, the one beginning "Long menus show one page at a time", rewritten for Scroll and Pages and the two Settings choices; within the 24,000-byte draft limit), `tests/domain/patch.test.ts` stays green
- Create: `tests/browser/menu-options.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–3.

- [ ] **Step 1: Fixture.** Add the option; run `npx vitest run tests/harness.test.ts` (the harness check of the shared fixture).
- [ ] **Step 2: Browser cases (Claude runs them):** `test('a new player gets Scroll and Medium: one scrolling Gladiators list with no page bar (menus 2.0)')` (`menuPrefs: null`); `test('the header buttons switch Scroll to Pages and the size, and Settings shows the same choices (menus 2.0)')`; `test('Small on a 360 px phone keeps the title, the two buttons and × on one line (menus 2.0)')` (Review Focus 4); `test('a phone sheet opens at its size and its handle expands it (menus 2.0)')`; `test('Results in Scroll mode loads older results at the end of the list (menus 2.0)')` (Review Focus 2).
- [ ] **Step 3: Docs.** CHANGELOG bullet text: `Menus are smaller and scroll by default. Switch between one scrolling list and pages, and between Small, Medium and Large menus, from the two buttons at the top of any menu or in Settings.` FEATURES row to match. Wiki paragraph (exact): `Menus show their lists as one list you scroll, or as pages with ‹ Back and Next ›: switch with the ≡ button at the top of any menu, or in Settings under Lists. The S, M and L button sets the menu size (Small, Medium or Large); Settings has the same choice. Both are saved in this browser. In Pages, the bar at the bottom says which page you are on; press PageDown and PageUp, tap a circle to jump, and Show sets rows per page. My gladiator opens as five sections (Overview, Level and stamina, Attributes and stats, Worn equipment, History); Inventory and shops open as two. ← and → move between them.`
- [ ] **Step 4: Run** `npx vitest run`, `npm run typecheck`. **Step 5: Commit** `test+docs: menu options fixture, browser cases and player docs`.
