# 2.1 Easier menus: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At the default Medium size, every menu, Messages, Game Info and the camp's pop-ups draw their text at the approved mockup v2 sizes. Long explanations become short lines with an ⓘ. Every button that acts on a pick stays in view. With the menu at the bottom on PC, the camp bar steps up above the menu's names.

**Architecture:**
- One text scale. Ten CSS tokens each hold a tier's rendered Medium size divided by `--medium-zoom`, the zoom a part is drawn at when the size is Medium (0.9 in a menu's zoomed parts, 1 elsewhere). The Size zooms do not change, so Small and Large stay one step each way and a saved size is kept.
- One shared ⓘ component (`InfoTip`), built on a pure open/close reducer and a pure placement function. Short lines live beside their full text in each feature's text file.
- Buttons move into the pinned footer (`PanelFooter`, or a `PagingScope` foot for a panel outside the menu window), or pin at their card's foot (one shared sticky class, `cardFoot`).
- The camp bar's lift is one CSS variable, worked out from the rail and its names.
- Two test harnesses make every menu's size check one call (`text-sizes.ts`) and every place's buttons check one call (`in-view.ts`).

**Tech Stack:** Next.js 16.4 static client, React 19.3, CSS Modules, Vitest 5 (node environment, `renderToStaticMarkup`, `tests/fixtures/hook-runtime.ts`), Playwright 1.64 (projects `desktop` 1280×720 and `mobile` Pixel 7).

**Spec:** `docs/superpowers/specs/2026-12-26-easier-menus-design.md`. Avi approved it on 26 Dec 2026, answering "Yes, them too" for the pop-ups.

**Read-only references:**
- The approved mockup v2: `C:/Avi/Studies/Projects/Cloudiator/logs/text-and-names-20261226/mockup/index.html`. Its big sizes are at lines 77-122, the ⓘ look at lines 111 and 124-128, and its ⓘ script at lines 233-276.
- The button audit: `C:/Avi/Studies/Projects/Cloudiator/logs/text-and-names-20261226/actions-audit.md`. Its verdicts are estimates; where this plan's places differ, this plan wins.
- The bigger-world design: `docs/superpowers/specs/2026-12-26-bigger-world-minimap-design.md`. It lands after this plan.

## Global Constraints

**Sizes** (spec section 1; "Rendered size means the computed font size multiplied by every zoom on the way")

| Token | Rendered at Medium | Used for |
|---|---|---|
| `--text-heading-big` | 32 px | a card's name; the desktop menu title |
| `--text-heading` | 27 px | a section's title |
| `--text-name-big` | 24 px | a slot's activity name and other big names; the phone menu title |
| `--text-name` | 19 px | names, card lines, buttons, sub-headings (`h3`) |
| `--text-body` | 18 px | normal text; the header's stat values |
| `--text-list` | 17 px | the list of menus (window list, phone chooser, rail names); the ⓘ bubble; Back links; a phone footer's text and buttons |
| `--text-label-big` | 16 px | slot facts, chips, the ⓘ's "i" |
| `--text-label` | 15 px | kickers such as MORNING; slot labels |
| `--text-chrome-big` | 14 px | the header's small line, tabs, the paging bar |
| `--text-chrome` | 13 px | the header's stat labels; counts and badges on tiles |

- The checks enforce two floors everywhere: 15 px for text and 13 px for Chrome text. Chrome text is tabs, paging bars, Lists and Size, and anything marked `data-text-tier="chrome"`.
- "Small and Large stay one step each way from Medium." `--menu-zoom` (0.8, 0.9, 1) and `PANEL_TEXT_ZOOM` (0.9, 1, 1.125) do not change. A menu's body text is then 16, 18 or 20 px. Messages' and Game Info's text is 16.2, 18 or 20.25 px.
- `DEFAULT_MENU_PREFS.size` stays `'medium'` and a saved size is kept: "a player who never opened Settings gets it too". The phone keeps its "Menus open" choice, Half or Full.
- Pictures and layouts change only where the bigger text needs room. A menu may use more of the screen's height (the builder's call, per menu).

**Short lines with an ⓘ** (spec section 2)
- A line of more than about 12 words, or one that wraps past two lines at the new size, becomes a short line plus an ⓘ that holds the full text.
- Exempt:
  - Reading content (Game Info, the Wiki, patch notes, messages, player-written text) gets the bigger text but no ⓘ.
  - "Warnings, errors, the reason a button is unavailable, confirmations, and anything about money or spending stay in full and always visible."
  - Text from the server, or built from values, keeps its full form unless it has a written short form.
- Nothing is removed. No action hides behind an ⓘ or a hover. Keyboard and screen reader use get no worse.
- Short and full texts live in each feature's own text file. Avi sees the short lines in the build's pictures before release (Task 20).

**Buttons in view** (spec section 3)
- After the player picks something, every button that acts on it is visible without scrolling. This holds at Medium, on desktop and phone, even with long content.
- A button that acts on the whole view moves into the pinned footer through `PanelFooter`. For a panel outside the menu window, that is the panel's own `PagingScope` foot.
- A button on a card in a list stays on the card, beside its name or price. When the card is taller than the view, it is pinned at the card's foot (`cardFoot`).
- On a phone, a footer's buttons leave `var(--pager-room)` free on their right, where Lists and Size sit.
- A test that found a moved button inside a region, tabpanel or article now finds it in the menu footer (`[data-menu-footer]`) or the scope foot, with no new attribute for it.
- The only new markers are `data-text-scale` (the token rule reads it), and `data-menu-choices` and `data-text-tier="chrome"` (the floor checks read them).

**Non-goals:**
- The camp's own text: names over heads, speech bubbles and the top bar. The camp bar keeps its size too (R6).
- New menus, new actions or changed rules.
- Rewording beyond a short line plus its details.

**The bottom menu's names** (spec section 4)
- At 1280×720 the bottom rail sits 8 px above the bottom edge and is 54 px tall (40 px buttons plus 14 px of padding and border). Its names show 12 px above it.
- Fix B: while the bottom rail shows, the camp bar sits above the names. Its distance from the bottom is the rail's offset, plus the rail's height, the names' gap and height, and a 16 px margin, worked out from those values.
- The bar slides with the rail (0.22 s) and comes back down when the rail hides. With reduced motion it moves without sliding.

**For the 2.1 map work that follows** (bigger-world design)
- The Map button and the minimap stack above the camp bar, reading `--camp-bar-bottom` (and, with the bottom rail, `--rail-names-top`) from Task 3 rather than a number.
- They never cover the camp bar, the Find bar, a menu or the bottom rail's names. The map work changes `.awayStack`'s position only through `--camp-bar-bottom`.
- The map's place card uses the tier tokens. Its Plan it and Close pass `expectInView` on the four screens of `onEachScreen` (Task 4).

**Working rules**
- Reference screens: desktop 1280×720 and phone 384×646. The mobile project is 412×839, and some specs resize per project in a `beforeEach`. So checks set the size with `page.setViewportSize(DESKTOP or PHONE)` (`text-sizes.ts`) after those hooks.
- The suite's default stays `menuPrefs: { lists: 'pages', size: 'large' }`, and new checks set their own prefs through `onEachScreen`.
  - An existing case that fails only because the bigger text wraps a line or lengthens a list is updated to the new layout.
  - A unit test that pins an old font size is updated to the token.
  - Text never shrinks below its tier to make a test pass.
- Browser runs: `pw <specs>` below means `npx.cmd playwright test --config node_modules/.cache/pw-design-tcp.config.mjs <specs>`, in dev mode. If `npm ci` wiped `.cache`, recreate the config as `docs/operations/verification-gates.md` says. Rerun failures serially under host load.
- New checks run on the fixture camp or the routed live owner, so each skips the production run (`test.skip(process.env.PLAYWRIGHT_STATIC === 'true', …)`).
- The production-mode rule: once per task, after a serialized `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build` and never during a browser run, run the task's specs with `PLAYWRIGHT_STATIC=true PLAYWRIGHT_STATIC_ROOT=.next/browser-test`. Its new cases must report skipped.
- Escape inside a menu calls `preventDefault()` only when it closes something of its own (AGENTS.md).
- No Next.js API is touched. If one must be, read `node_modules/next/dist/docs/` first.
- `zz-*` files are never committed. `.superpowers/` and `codex-evidence/` stay untracked.
- Every commit stages its files by name and ends with the executing session's `Co-Authored-By` attribution line.
- Player words follow the spec, with the game's spelling (Armor). No push, release, Wiki or Future Updates move here.
- Every new browser check ends with `captureTaskShot(page, 'easier-t<task>-<screen>-<what>.png')` (`tests/browser/task-shots.ts`).

## Rulings in this plan (*mine*, on gaps in the spec)

- **R1. Buttons.**
  - Buttons render 19 px (the Name tier), as Goal 1 says.
  - The one exception is a phone footer's text and buttons, which render 17 px like the approved mockup's phone footer (index.html line 120), so the buttons fit one row beside Lists and Size.
  - The mockup drew desktop buttons at 18 px; Goal 1's 19 px wins there.
- **R2. Chips** take 16 px, the table's Label tier; the mockup drew them at 17.
- **R3. The header.**
  - On desktop it follows the mockup: small line 14 px, stat labels 13, stat values 18, title 32.
  - On a phone the header stays one row in Half and in Full, with a 24 px title and a 13 px small line. Its stat facts stay hidden, as today. This is the spec's "In Half the header gets more compact".
- **R4. "The footer stays one row"** (in Half).
  - A footer's action buttons share one row; a label may wrap inside its button.
  - A status line may take its own line above them, as in the mockup.
  - A paging bar keeps its own row, and Lists and Size keep their place.
  - `expectFooterRow` checks this on the phone screens.
- **R5. The List tier (17 px)** covers three lists: the window's list of menus, the phone's Menu chooser and the rail's hover names. The camp bar's lift then follows the bigger names, as spec section 4 says: 121.8 px at 1280×720.
- **R6. The camp bar and the away pill keep their size.** They are camp HUD like the top bar, which is a non-goal. The bar only moves (Task 3).
- **R7. The pop-ups and result reveals this plan covers.**
  - Pop-ups: While you were away, the welcome gift and gift cards, the daily reward panel, the notices column, the arrival banner, the promo welcome, Create your gladiator, the home guest dialog and the other dialogs built on the shared `SupporterDialog`. The notices column holds the patch, bug, stamina, connection, look saved, skin refunded and sign-in notices.
  - Result reveals: the replay's end card (`[data-end-card]`). Arena, practice, friend spar, party and bracket replays share it.
  - Scenes opened from menus (replays, expeditions, dungeon and raid views) count as "opened from them", so their panels get the tiers. The drawn scene and its HUD (`src/game/*Viewport.module.css`) do not.
- **R8. The party rows** that scroll away are the afternoon card's (`SchedulePanel.tsx` `partyRows`), not the Parties section, which is short and gets a check that pins it. The afternoon card's rows pin at its foot.
- **R9. The ⓘ.**
  - Its bubble is always in the page, hidden when closed, so `aria-describedby` reads it without a hover.
  - A kept bubble survives the button's blur, as in the mockup; a merely shown one does not.
  - One help bubble shows at a time, the stat hints included (one document event).
  - A press or a scroll inside the bubble keeps it open.
  - On touch its hit area is 44 px.
- **R10. Short lines** have at most 8 words (`isShortLine`). The Cinder Aerie's is the spec's "3 rooms, then the dragon Veyr".
- **R11. Shops.** On the pointer layout, Buy moves to the footer ("Buy in a detail view"). On a phone it pins at the item card's foot, because that card closes on any press outside it.
- **R12. Long content no fixture has yet:** the party panel gets eight friends, two of them with long names.
- **R13. The Deep and Raids.**
  - The Deep keeps its buttons pinned at the foot of its own section, in both places it shows (the afternoon card and Rotations), so its region locators keep working.
  - Raids replace the whole Schedule view, so they use the footer.

## Review Focus

1. **A saved Large size on a phone in Half.** This is the biggest text in the smallest sheet: a player who chose Large and Half. Every place's buttons stay in view and its footer stays one row. Tested by `onEachScreen`'s fourth screen in every place check (harness in Task 4).
2. **Escape with an ⓘ open inside a menu, or inside a modal dialog over one.** Only the bubble closes, the menu or dialog stays open, and focus stays on the ⓘ. Tested in Task 2 (a menu) and Task 6 (the role picker, a native modal dialog).
3. **Long unbroken names at the bigger text on the 384 px phone**, such as "Varro of the Black Mountains", or a long item or title name. Nothing scrolls sideways and no word is cut. Tested by `expectReadable` in every size check (Task 1), with long names in Tasks 4, 5 and 6.
4. **A camp pop-up with long content on the 384×646 phone**: While you were away with many lines, or a gift card. It fits the screen and its buttons are visible without scrolling. Tested in Task 19.
5. **An ⓘ at an edge**: the first line under the header, or the right edge of the phone. The bubble stays inside the screen and the visible part of the menu, flipping below or above. Tested in Task 2 (unit `placeBubble` and the phone check).

**Task order:**
- Task 1 comes first.
- Task 2 must precede any task that adds an ⓘ.
- Task 4 creates `in-view.ts` and Task 5 creates `cardFoot`, so both precede Tasks 6-19.
- Task 3 can run any time after Task 1. Tasks 6-19 then run in order, and Task 20 runs last.

**Every menu task (4-19) also does this:**
- Pass `expectReadable` one probe for each tier the view shows (at least a heading or a name, and a label where it has one), where a step lists none.
- Write each short line by the rule, with a unit test named `'… has a short line of at most 8 words and keeps its full words'`.
- Grep `tests/` for each full text it moves behind an ⓘ, and change those assertions to `toHaveAccessibleDescription(full)` on the ⓘ.
- Check the menu's other buttons that act on a pick with `expectInView`. One that fails becomes a place: treat it by the buttons rule and give it its own check.

---

### Task 1: The text scale and the menu frame

**Files:**
- Create: `src/features/shell/text-scale.ts`, `tests/features/text-scale.test.ts`, `tests/browser/text-sizes.ts`, `tests/browser/text-sizes.spec.ts`
- Modify:
  - `src/app/globals.css`:
    - The tokens.
    - The shared classes: `.eyebrow` (label), `.section-title h2` (heading), `.tag` (labelBig), `.muted` and `.panel-notice` (body), `.primary-button, .primary-link` and `.more > summary, .details > summary` (name), `.back-link` (list).
  - `src/features/shell/shell.module.css`:
    - `--medium-zoom` declared beside each zoom rule it mirrors: 0.9 on `.surface`; inside the framed window's media query, 1 on `.window .surface` and 0.9 on `.window .surface .body, .window .surface .foot`.
    - `.body` and `.foot` text. An unclassed button in `.body` or `.foot` takes the Name tier.
    - The header (R3), `.route` and the Menu chooser's destinations (R5), `.footChoices`, and the Settings panel's classes.
  - `src/features/shell/MenuSurface.tsx`:
    - `data-text-scale=""` on the section, `.body` and `.foot`.
    - `data-menu-choices=""` on `.footChoices`.
    - `data-text-tier="chrome"` on `.brandLabel` and `.facts`.
  - `src/features/paging/paging.module.css`: the paging bar, page dots and section tabs (chromeBig), and the counts (chrome).
  - `src/features/audio/SoundControls.module.css` (in Settings).
- Test: `tests/features/text-scale.test.ts`, `tests/features/menu-size.test.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Produces:
  - In `text-scale.ts`:
    - `TEXT_TIERS = { chrome: 13, chromeBig: 14, label: 15, labelBig: 16, list: 17, body: 18, name: 19, nameBig: 24, heading: 27, headingBig: 32 } as const`.
    - `type TextTier = keyof typeof TEXT_TIERS`.
    - `tierVar(tier: TextTier): string`, which gives `'--text-chrome-big'` for `chromeBig`.
    - `TEXT_FLOOR = 15` and `CHROME_FLOOR = 13`.
  - In `globals.css`, the rule `:root, [data-text-scale]` declares `--text-<tier>: calc(<px>px / var(--medium-zoom, 1))` for every tier. Each use is `font-size: var(--text-<tier>)`. A part drawn at another zoom when the size is Medium sets `--medium-zoom` to that zoom and carries `data-text-scale`.
  - In `text-sizes.ts`:
    - `DESKTOP = { width: 1280, height: 720 }` and `PHONE = { width: 384, height: 646 }`. Checks set them with `page.setViewportSize`, which also overrides a spec's own per-project size.
    - `CHROME_TEXT = '[role="tab"], [data-pager], [data-page-dots], [data-menu-choices], [data-text-tier="chrome"]'`.
    - `renderedPx(target: Locator): Promise<number>`: the target's computed font size × `currentCSSZoom`.
    - `belowFloor(scope: Locator): Promise<string[]>`: every visible text run and text field inside the scope that is under 13 px within `CHROME_TEXT`, or under 15 px elsewhere. Each entry reads `"<first 40 chars> <px> px"`. It skips `[aria-hidden="true"]` and hidden elements.
    - `type Probe = { at: Locator; tier: TextTier }`.
    - `expectReadable(page: Page, scope: Locator, what: string, probes: readonly Probe[] = []): Promise<void>`:
      - `belowFloor` is empty;
      - the body renders 18 px ± 0.3 (the scope's `menu-body` test id, else the scope), unless a probe gives the body;
      - every probe renders `TEXT_TIERS[tier]` px ± 0.3;
      - `noHorizontalScroll(page)` holds.
  - In `text-sizes.spec.ts`:
    - `SIZED_MENUS: { menu: string; sections?: readonly string[]; probes: readonly (readonly [selector: string, tier: TextTier])[] }[]` lists the menus checked on the fixture camp. `sections` limits the check to those section tabs.
    - `probes` holds one selector for each tier the menu shows (at least a heading or a name, and a label where it has one), chosen by the task that adds the menu.
    - `SIZED_ELSEWHERE: Record<string, string>` maps each menu checked in a live spec to that spec's file. That spec calls `expectReadable` with the same kind of probes.
    - Later tasks add to both.

- [ ] **Step 1: Write the failing tests.**
  - `text-scale.test.ts`:
    - `'globals.css gives each tier its Medium size over --medium-zoom'`: for each tier, the `:root, [data-text-scale]` rule holds `` `${tierVar(tier)}: calc(${px}px / var(--medium-zoom, 1))` ``.
    - `'a menu's zoomed parts are drawn at 0.9 at Medium, its framed header at 1'`: the three `--medium-zoom` declarations from Files.
    - `'the sizes keep their steps and Medium stays the default'`:
      - `--menu-zoom` is 0.8 on `.surface[data-menu-size='small']` and 0.9 on `.surface[data-menu-size='medium']`;
      - `PANEL_TEXT_ZOOM` is `{ small: 0.9, medium: 1, large: 1.125 }`;
      - `DEFAULT_MENU_PREFS.size` is `'medium'`;
      - `parseMenuPrefs('{"size":"small"}').size` is `'small'`.
  - `menu-size.test.ts`: `'marks the parts that carry the text scale (easier menus)'`. The drawn surface, its `menu-body` and its `[data-menu-footer]` carry `data-text-scale`. The footer choices carry `data-menu-choices`.
  - `text-sizes.spec.ts`: the fixture camp `/game/?mode=fixture&bag=demo`, with `quietArrivals` and `menuPrefs: { lists: 'scroll', size: 'medium', phoneSheet: 'half' }`.
    - Desktop, `'the menu frame at Medium: header, list of menus and body at the mockup's sizes'`, in Settings, with `renderedPx`:
      - the brand label is 14, the title (`menu-title`) 32, and the first header fact's label 13 and value 18 (`[data-header-facts]`: Gold and Renown);
      - a window route is 17;
      - the body is 18;
      - the footer choices are at least 13.
    - Phone (`PHONE`), in Half and in Full, `'the phone header stays one row with a 24 px title'`: the title is 24, and the header is at most 52 px tall.
    - Phone, `'the Menu chooser lists the menus at 17 px'`.
    - Desktop, `'Small and Large stay one step each way'`: the body renders 16, 18 and 20 px as Settings' Menu size radio turns Small, Medium and Large.
    - For each `SIZED_MENUS` entry (now `[{ menu: 'Settings', probes: [['h3', 'name']] }]`), on desktop and on the phone in Half, `` `${menu} reads at the new sizes` ``: open the menu, then run `expectReadable` with the entry's probes on each of its section tabs (all of them, or only those listed).
- [ ] **Step 2: Run them.**
  - Run `npx.cmd vitest run tests/features/text-scale.test.ts tests/features/menu-size.test.ts` and `pw tests/browser/text-sizes.spec.ts`.
  - Expected: FAIL. There are no tokens; the title renders 29 px and the body 12.6 px.
- [ ] **Step 3: Build the scale and the frame** as Files lists, using the token the Sizes table gives each element.
  - The desktop `.foot` has body text and Name buttons.
  - The phone footer uses `--text-list` for its text and its buttons (R1).
- [ ] **Step 4: Run them, and the menu specs.**
  - Run the Step 2 commands.
  - Run `npx.cmd vitest run tests/features tests/domain/perf-overlay.test.ts`.
  - Run `pw tests/browser/text-sizes.spec.ts tests/browser/menu-zoom.spec.ts tests/browser/menu-footers.spec.ts tests/browser/menu-window.spec.ts tests/browser/menu-pin.spec.ts tests/browser/menu-chooser.spec.ts tests/browser/paging.spec.ts tests/browser/wider-menus.spec.ts tests/browser/menu-options.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): one text scale for the menus, and the menu frame at the new sizes`

### Task 2: The ⓘ, on Activities and the activity cards

**Files:**
- Create: `src/features/shell/info-tip.ts`, `src/features/shell/InfoTip.tsx`, `src/features/shell/info-tip.module.css`, `tests/features/info-tip.test.ts`
- Modify:
  - `src/features/shell/menu-zoom.ts` and `src/features/character/stat-hints.tsx`:
    - `scrollingAncestor` moves unchanged from `stat-hints.tsx` into `menu-zoom.ts`, and `seen` moves as `seenBox`.
    - `stat-hints.tsx` imports them and `HELP_OPENED`, and its `OPENED` constant goes.
  - `src/features/activities/activities.ts` (`ACTIVITIES_INTRO`), `ActivitiesPanel.tsx` (short line plus ⓘ), `ActivitiesPanel.module.css` (tiers).
  - `src/features/schedule/cards/card-text.ts` (`CARD_SHORT`), `src/features/schedule/cards/BigCard.tsx`: the card's line becomes `CARD_SHORT[card.key]`, followed by `<InfoTip about={card.name}>{card.text}</InfoTip>`.
- Test: `tests/features/info-tip.test.ts`, `tests/features/activity-cards.test.ts`, `tests/features/activities.test.ts`, `tests/browser/activities.spec.ts`, `tests/browser/schedule-bookings.spec.ts`

**Interfaces:**
- Consumes: Task 1's tokens, `expectReadable` and `renderedPx`; `scroller()` from `src/features/paging/scroller.ts`; `menuZoom`.
- Produces, in `info-tip.ts`:
  - `type InfoTipState = { open: false } | { open: true; kept: boolean }` and `CLOSED: InfoTipState`.
  - `type InfoTipEvent = 'hover' | 'unhover' | 'focus' | 'blur' | 'press' | 'escape' | 'outside' | 'scroll' | 'other'`.
  - `nextInfoTip(state: InfoTipState, event: InfoTipEvent): InfoTipState`:
    - `hover` and `focus` open a closed bubble (`kept: false`);
    - `unhover` and `blur` close it only when it is not kept;
    - `press` opens it kept, keeps a shown one, and closes a kept one;
    - `escape`, `outside`, `scroll` and `other` close it.
  - `type Box = { left: number; top: number; right: number; bottom: number }`.
  - `placeBubble(anchor: Box, size: { width: number; height: number }, bounds: Box): { left: number; top: number; below: boolean; maxHeight: number | null }`:
    - the bubble sits `BUBBLE_GAP = 8` px above the anchor, centred on it, and `BUBBLE_EDGE = 8` px inside `bounds`;
    - it goes below, with the same gap, when the room above is short;
    - when neither side has room, it takes the roomier side, with `maxHeight` set to that room.
  - `HELP_OPENED = 'cloudiator-stat-hint'`: every help bubble (ⓘ and stat hint) dispatches it on opening, so one shows at a time.
  - `SHORT_LINE_WORDS = 8` and `isShortLine(text: string): boolean`.
- Produces, in `InfoTip.tsx`, `InfoTip({ about, children, id }: { about: string; children: ReactNode; id?: string })`:
  - An inline round button named `` `More about ${about}` ``. Its `aria-expanded` says whether the bubble shows, and it is always `aria-describedby` its bubble.
  - The bubble has `role="tooltip"` and is always rendered, `hidden` while closed. Its id is `id`, or a generated one.
  - The bubble is placed by `placeBubble`. Its bounds are the visible part of its scroller (`seenBox(scroller(button))`), or else the menu surface or dialog around it, cut to the screen. Positions are converted with `menuZoom`.
  - Events:
    - mouse `pointerenter` and `pointerleave`, when `(any-hover: hover)`;
    - `focus` when `:focus-visible`, and `blur`;
    - `click` (Enter and Space press the button).
  - While the bubble is open:
    - a document `keydown` Escape, in capture. It is ignored when already `defaultPrevented`, or when it comes from inside an open dialog that does not hold this ⓘ. Otherwise it closes the bubble and calls `preventDefault()`, so a modal dialog around the ⓘ stays open;
    - a document `pointerdown` outside the button and the bubble;
    - a `scroll` in capture, except inside the bubble;
    - `HELP_OPENED` from another id.
  - A press inside the bubble keeps it: its mousedown is prevented, as in `stat-hints.tsx`.
  - Look: the mockup's `.info` and `.bubble`. The button is 30×30 px with a 16 px "i" (`--text-label-big`). The bubble is 17 px (`--text-list`), at most 320 px wide, at z-index 20. All sizes are divided by `var(--medium-zoom, 1)`, and on `(hover: none)` a transparent hit area of 44 px is added.
- Produces `ACTIVITIES_INTRO: { short: string; full: string }`, where `full` is today's sentence, and `CARD_SHORT: Readonly<Record<CardKey, string>>`.

- [ ] **Step 1: Write the failing tests.**
  - `info-tip.test.ts`:
    - `'pointing shows the details and moving off hides them'`
    - `'a click keeps them open; another click closes them'`: hover, press, unhover, then press again.
    - `'a tap opens them and a tap again closes them'`
    - `'keyboard focus shows them, Enter or Space keeps them, Escape closes them'`
    - `'a click elsewhere, scrolling or another ⓘ closes them, kept or not'`
    - `'a kept bubble stays when its button loses focus; a shown one goes'`
    - `'the bubble sits 8 px above its button, centred, and 8 px inside its bounds'`: anchor `{ left: 100, top: 300, right: 130, bottom: 330 }`, size 320×80, bounds 384×646 gives `{ left: 8, top: 212, below: false, maxHeight: null }`; an anchor at `left: 350, right: 380` gives `left: 56`.
    - `'it flips below when the room above is short'`: an anchor at `top: 40, bottom: 70` gives `top: 78, below: true`. With bounds that start at 120 under a header, an anchor at `top: 150, bottom: 180` gives `top: 188, below: true`.
    - `'a bubble taller than both rooms takes the roomier side with a height limit'`: height 700 at the 300-330 anchor gives `below: true, maxHeight: 300`.
    - `'the ⓘ is a button named for what it explains, always described by its bubble'`. With `renderToStaticMarkup(createElement(InfoTip, { about: 'Training' }, 'Full words.'))`:
      - the button has `aria-label="More about Training"`, `aria-expanded="false"`, and an `aria-describedby` that equals the id of a `role="tooltip"` element that is `hidden` and holds "Full words.";
      - with `id="note"`, that id is used.
    - `'short lines have at most 8 words'`.
  - `activity-cards.test.ts`: `'every card has a short line of at most 8 words, and the Cinder Aerie's is the approved mockup's'`. `CARD_SHORT['cinder-aerie']` is `'3 rooms, then the dragon Veyr'`, and each entry passes `isShortLine` and differs from `CARD_TEXT`.
  - `activities.test.ts`: `'the Activities intro keeps its full words behind a short line'`.
  - `activities.spec.ts`, a new describe `'the ⓘ (easier menus)'` using `signedIn`:
    - Desktop, `'pointing at the intro's ⓘ shows the full words; a click keeps them; a click elsewhere or scrolling closes them'`:
      - `More about Activities` has the accessible description `ACTIVITIES_INTRO.full`;
      - hover shows the tooltip with that text and moving away hides it;
      - hover then click keeps it after moving away, and a click on the menu's text closes it;
      - with the bubble kept, scrolling the body 40 px closes it;
      - the bubble renders 17 px, and the button box is 30×30 ± 1.
    - Desktop, `'with the keyboard, focus shows the words, Enter keeps them, and Escape closes only the bubble'`: the Activities menu stays open and the focus stays on the ⓘ (Review Focus 2).
    - Phone (`PHONE`), `'a tap opens the words, a tap again or elsewhere closes them, and the bubble stays inside the screen'`:
      - the intro is the menu's first line, so its bubble opens below it;
      - the bubble's box lies within 8 px of the screen's sides and inside the body's visible box (Review Focus 5).
  - `schedule-bookings.spec.ts`, desktop and phone, `'the activity card's line is short, its full words behind the ⓘ'`: `player(context, page, { level: 30, raids: { cleared: true } })`, then `afternoonCard(page, 'The Cinder Aerie')`.
    - "3 rooms, then the dragon Veyr" is visible;
    - `More about The Cinder Aerie` has the accessible description `CARD_TEXT['cinder-aerie']`.
  - `activities.spec.ts`, in the same describe:
    - Desktop and phone, `'Activities reads at the new sizes'`: `expectReadable(page, menu, 'Activities', probes)`, the probes being an activity's name (`name`) and an 'Activity filters' chip (`labelBig`). Add `SIZED_ELSEWHERE.Activities = 'activities.spec.ts'`.
- [ ] **Step 2: Run them.** Run `npx.cmd vitest run tests/features/info-tip.test.ts tests/features/activity-cards.test.ts tests/features/activities.test.ts` and `pw tests/browser/activities.spec.ts tests/browser/schedule-bookings.spec.ts`. Expected: FAIL (no `info-tip` module).
- [ ] **Step 3: Implement** as Interfaces and Files say. Change `activities.spec.ts:63`, which reads the intro, to the ⓘ's description.
- [ ] **Step 4: Run them, and the stat hints.**
  - Run the Step 2 commands.
  - Run `npx.cmd vitest run tests/features/stat-tip.test.ts tests/features/activity-picker.test.ts`.
  - Run `pw tests/browser/activities.spec.ts tests/browser/schedule-cards.spec.ts tests/browser/profile-card.spec.ts tests/browser/gladiator-sections.spec.ts tests/browser/xp-help.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): the ⓘ details button, on Activities and the activity cards`

### Task 3: The bottom menu's names stay clear of the camp bar

**Files:**
- Modify `src/features/shell/shell.module.css`:
  - `.tip`: `font-size: var(--text-list)` and `line-height: 1.4` (R5). The bottom rail's `.tip` uses `bottom: calc(100% + var(--rail-name-gap))`.
  - On `.shell`, in every layout: `--camp-bar-bottom: 24px`.
  - On `.shell`, in the hover layout beside `--rb`:
    - `--rail-offset: 8px`, `--rail-name-gap: 12px`, and `--rail-name-height: calc(var(--text-list) * 1.4 + 8px)`;
    - `--rail-names-top: calc(var(--rail-offset) + var(--rb) + 14px + var(--rail-name-gap) + var(--rail-name-height))`.
  - `.awayStack` gets `bottom: var(--camp-bar-bottom)`.
  - `.shell[data-menu-place='bottom'][data-rail='shown']` sets `--camp-bar-bottom: calc(var(--rail-names-top) + 16px)`, replacing `bottom: 78px`.
  - `.shell[data-menu-place='bottom'] .awayStack` gets `transition: bottom 0.22s ease`, which becomes `transition: none` under `prefers-reduced-motion: reduce`.
  - The phone's own `.awayStack` rules stay as they are.
- Create: `tests/features/menu-names.test.ts`, `tests/browser/menu-names.spec.ts`

**Interfaces:**
- Consumes: Task 1's `--text-list` and `renderedPx`.
- Produces: `--rail-names-top` and `--camp-bar-bottom` on `.shell`, for the 2.1 map work.

- [ ] **Step 1: Write the failing tests.**
  - `menu-names.test.ts`:
    - `'the camp bar's lift over the bottom rail is worked out from the rail and its names'`:
      - the bottom-rail rule sets `--camp-bar-bottom` through `var(--rail-names-top)`, and the file has no `bottom: 78px`;
      - `--rail-names-top` reads `--rb`, `--rail-name-gap` and `--rail-name-height`;
      - `.tip` uses `var(--text-list)`.
    - `'with reduced motion the camp bar moves without sliding'`.
  - `menu-names.spec.ts`:
    - Setup: desktop only, 1280×720, `menuPrefs: { place: 'bottom', pinned: false, lists: 'scroll', size: 'medium' }`, the fixture camp.
    - For the hit test only, a test style `[data-testid='menu-rail'] [role='tooltip'] { pointer-events: auto }`.
    - `'pointing at each rail button shows its name clear of the camp bar, on top'`: for every button in `menu-rail` that has a name tooltip, reveal the rail (pointer to the bottom edge), hover the button and wait for both transitions. Then:
      - the bottom of `away-stack`'s box is above the tooltip's top;
      - `elementFromPoint` at the tooltip's centre is inside the tooltip;
      - the tooltip renders 17 px.
    - `'the bar slides up with the rail and comes back down when it hides'`:
      - while the rail shows, `away-stack`'s computed `bottom` is 121.8 px ± 1 (8 + 54 + 12 + 31.8 + 16);
      - after the pointer leaves and the rail hides, it is 24 px;
      - the `bottom` transition lasts 0.22s.
    - `'with reduced motion it moves without sliding'`: under `page.emulateMedia({ reducedMotion: 'reduce' })` the transition lasts `0s`, with the same positions.
- [ ] **Step 2: Run them.** Run `npx.cmd vitest run tests/features/menu-names.test.ts` and `pw tests/browser/menu-names.spec.ts`. Expected: FAIL: the bar sits at 78 px and covers the names.
- [ ] **Step 3: Implement** the CSS from Files.
- [ ] **Step 4: Run them, and the rail and bar specs.**
  - Run the Step 2 commands.
  - Run `pw tests/browser/menu-pin.spec.ts tests/browser/away-button.spec.ts tests/browser/phone-bar.spec.ts tests/browser/camp.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `fix(2.1): the camp bar steps up above the bottom menu's names`

### Task 4: Schedule, the day: Save schedule and Undo changes in the footer

**Files:**
- Create: `tests/browser/in-view.ts`, `tests/features/schedule-short-lines.test.ts`, `src/features/schedule/ScheduleFooter.module.css`
- Modify:
  - `src/features/schedule/SchedulePanel.tsx`:
    - Save schedule, Undo changes, the unsaved line and the outcome line (saved or error) move into one `PanelFooter` bar. It keeps `aria-disabled` while busy and the outcome focus (`useOutcomeFocus`).
    - The bar styles its buttons with its own class, since a portal leaves `.planning-form`.
    - The left note and the plan warning stay in the body, in full.
    - The one-save note becomes `SAVE_NOTE.short` with `<InfoTip about="saving" id={noteId}>`, so Save is still described by the full words.
  - `src/features/schedule/schedule-text.ts` (`SAVE_NOTE: { short: string; full: string }`).
  - `src/features/schedule/cards/card-text.ts` (`REQUIREMENTS_SHORT: readonly string[]`) and `src/features/schedule/RequirementsSection.tsx` (short lines with ⓘ; its links stay visible).
  - Sizes:
    - `src/app/globals.css`: `.schedule-*`, `.slot-*`, `.running-*` and `.planning-form`.
    - `src/features/schedule/cards/ActivityPicker.module.css`: a tile's name is name, its meta labelBig, and its `.mark` chrome (marked `data-text-tier="chrome"`). The big card follows the probes below.
    - `RotationsPanel.module.css`, `BookedSlot.module.css`, `BookedCalendar.module.css`.
- Test: `tests/browser/schedule-bookings.spec.ts`, `tests/browser/schedule-cards.spec.ts`, `tests/features/schedule-short-lines.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces, in `in-view.ts`:
  - `type Screen = 'desktop' | 'phone-half' | 'phone-full' | 'phone-half-large'`.
  - `onEachScreen(title: string, body: (screen: Screen) => void): void`:
    - one `test.describe` per screen, with `test.use({ menuPrefs: { lists: 'scroll', size, phoneSheet } })`;
    - a `test.beforeEach` inside each describe calls `page.setViewportSize(DESKTOP or PHONE)`, so it runs after, and wins over, a spec's own per-project resize;
    - the size is Medium, except Large for `phone-half-large`;
    - each describe skips the other project and the production run.
  - `reachable(target: Locator): Promise<{ inside: boolean; hit: boolean }>`:
    - it measures after the page's animations finish, and reads only;
    - `inside`: the target's box lies, to ±0.5 px, inside the screen and inside the client box of every ancestor whose overflow is not visible (scaled by `currentCSSZoom`);
    - `hit`: `elementFromPoint` at its centre is the target or inside it.
  - `expectInView(targets: Locator[], what: string): Promise<void>`: every target is visible and `reachable`, and no scroll position changed during the check (the window's and every scrolling ancestor's).
  - `expectFooterRow(menu: Locator, what: string): Promise<void>` (R4): in `[data-menu-footer]` or a scope foot, the action buttons (not Lists, Size or a paging bar) share one top ± 1 px, no label is cut (`scrollWidth ≤ clientWidth`), and none is under 40 px tall.

- [ ] **Step 1: Write the failing tests.**
  - `schedule-bookings.spec.ts`, a describe `'easier menus: the day'`. It uses `player()` with the afternoon `SILTGATE` and the party and invite from `long_names_in_party_rows` ("Varro of the Black Mountains").
    - `onEachScreen('Save schedule and Undo changes stay in view', …)`, test `'with long party rows and an unsaved change'`:
      - make one unsaved change with `chooseActivity`, in a part other than the running morning;
      - then `expectInView([save, undo], 'Schedule day')`;
      - on phone screens, also `expectFooterRow(menu, 'Schedule day')`.
    - Desktop and phone-half, `'the day reads at the new sizes'`: `expectReadable(page, menu, 'Schedule', probes)`, with these probes:
      - in `[data-slot="morning"]`, the part label (`label`, 15), the activity name (`nameBig`, 24), the place line (`body`, 18) and the time line (`labelBig`, 16);
      - the section title (`heading`, 27);
      - Save schedule (`name`, 19, on desktop; `list`, 17, on the phone).
    - Desktop, `'one ⓘ at a time: the second Requirements ⓘ closes the first'`:
      - click the first ⓘ so it stays open, then point at the second: the first bubble hides and the second shows;
      - Escape hides the second bubble, and Schedule stays open.
    - Add `SIZED_ELSEWHERE.Schedule = 'schedule-bookings.spec.ts'`.
  - `schedule-cards.spec.ts`, desktop and phone-half, `'the activity card reads at the new sizes'`: `expectReadable` with the big card's name (`headingBig`, 32), its kicker (`label`, 15), its facts line (`labelBig`, 16) and a reward line (`name`, 19); Use activity is `name` on desktop and `list` on the phone.
  - `schedule-short-lines.test.ts`:
    - `'every Requirements line has a short line of at most 8 words and keeps its full words'`: there is one short line per `REQUIREMENTS.lines` entry, and each passes `isShortLine`.
    - `'the one-save note keeps its full words'`.
- [ ] **Step 2: Run them.** Run `npx.cmd vitest run tests/features/schedule-short-lines.test.ts` and `pw tests/browser/schedule-bookings.spec.ts tests/browser/schedule-cards.spec.ts`. Expected: FAIL (Save sits below all three parts; the labels render 10.4 px).
- [ ] **Step 3: Implement** as Files says, then do what every menu task does.
- [ ] **Step 4: Run them, and the Schedule specs.**
  - Run the Step 2 commands.
  - Run `npx.cmd vitest run tests/features/build-tips.test.ts tests/features/activity-picker.test.ts tests/features/activity-cards.test.ts`.
  - Run `pw tests/browser/schedule-switch.spec.ts tests/browser/hard-mode.spec.ts tests/browser/rotations.spec.ts tests/browser/booked-afternoon.spec.ts tests/browser/leave-everywhere.spec.ts tests/browser/activities.spec.ts tests/browser/menu-footers.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Schedule at the new sizes, with Save and Undo in the footer`

### Task 5: Schedule: party rows, The Deep and Raids

**Files:**
- Create: `src/features/shell/card-foot.module.css`
- Modify:
  - `src/features/schedule/SchedulePanel.tsx`: in `partyRows`, the row's Choose party, Change role and invite buttons go into a `cardFoot` row at the afternoon card's foot (R8). In globals, size `.schedule-parties` and `.schedule-party-*`.
  - `src/features/schedule/PartiesSection.tsx`: `CHOOSE_PARTY_TEXT` becomes `CHOOSE_PARTY_SHORT` plus `<InfoTip about="parties">`, and the section's text gets the tiers.
  - `src/features/schedule/DeepSchedule.tsx`: `.actions` goes into a `cardFoot` at its section's foot, in the afternoon card and in Rotations alike (R13). Size `PvePicker.module.css`.
  - `src/features/raids/RaidSchedule.tsx`: in the list view and in the solo panel, the action row, the Back row and the outcome line (`status`, with its focus) go into one `PanelFooter` bar. Size `raids.module.css`.
- Test: `tests/browser/schedule-bookings.spec.ts`, `tests/browser/raids.spec.ts`, `tests/browser/parties.spec.ts`, `tests/features/schedule-short-lines.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.
- Produces `card-foot.module.css` with `.cardFoot`:
  - `position: sticky; bottom: 0`, above the card's content (z-index 3);
  - the look of the mockup's sticky foot (index.html line 104): the footer background, a line on top and the upward shadow;
  - a card with `overflow: hidden` switches to `overflow: clip`, so the foot can stick.

- [ ] **Step 1: Write the failing tests.**
  - `schedule-bookings.spec.ts`:
    - `onEachScreen('the afternoon's party rows keep Choose party and Change role in view', …)`, test `'with long names, Hard and Party challenge'`, set up as `long_names_in_party_rows` (`:545`) is, on every screen.
    - `onEachScreen('The Deep keeps Plan The Deep and Cancel delve in view', …)`, test `'at depth 20 on Hard'`, opened as `plan_the_deep_with_depth_and_hard` (`:205`) opens it. In `deepBoard(menu)`, Plan The Deep is in view, and after it is pressed, Cancel delve is.
  - `raids.spec.ts` (`openRaids`):
    - `onEachScreen('Raids keep Choose solo, Choose party and Plan solo raid in view', …)`:
      - in the list view, Choose solo and Choose party are in view;
      - after Choose solo, Plan solo raid and Back to Raids are in view;
      - on phones, `expectFooterRow` holds.
    - `expectReadable(page, menu, 'Raids')`.
  - `parties.spec.ts` (`partyFlow`):
    - `onEachScreen('the Parties section keeps View party in view', …)`. It passes today, and pins R8.
    - `'Choose party's line is short, its full words behind the ⓘ'`: `More about parties` has the accessible description `CHOOSE_PARTY_TEXT`.
  - `schedule-short-lines.test.ts`: `'Choose party's line has a short line of at most 8 words and keeps its full words'`.
- [ ] **Step 2: Run them.** Run `npx.cmd vitest run tests/features/schedule-short-lines.test.ts` and `pw tests/browser/schedule-bookings.spec.ts tests/browser/raids.spec.ts tests/browser/parties.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
  - In `schedule-bookings.spec.ts`, `raidBoard(page)` (`:124`) finds buttons that move: Cancel raid, Back to Raids, Back to Schedule and Plan solo raid at `:199-201, :281, :287, :292-293`. Those locators change to the menu footer, while `raidTab` keeps the region. `raids.spec.ts` finds its buttons in the whole menu (`openRaids` returns it), so it needs no change.
  - Move `CHOOSE_PARTY_LINE`'s assertions to the ⓘ's description.
- [ ] **Step 4: Run them, and the party and dungeon specs.**
  - Run the Step 2 commands.
  - Run `pw tests/browser/hard-mode.spec.ts tests/browser/leave-everywhere.spec.ts tests/browser/rotations.spec.ts tests/browser/dungeon.spec.ts tests/browser/pve30.spec.ts`.
  - Run `npx.cmd vitest run tests/features/raids.test.ts tests/features/deep-week.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): party rows, The Deep and Raids keep their buttons in view`

### Task 6: The party panel, roles and Friends

**Files:**
- Modify:
  - `src/features/dungeon/DungeonPartyPanel.tsx`: its body goes inside a `PagingScope`. Confirm trip, Done and Cancel, with their status lines, go into a `PanelFooter`, at the panel's own foot.
  - `DungeonPartyPanel.module.css`: the tiers. The panel is unzoomed, so the tokens apply at the root.
  - `src/features/roles/role-text.ts`: gains `ROLE_COPY`, moved from `RolePicker.tsx`, with a `tipShort` for each role.
  - `RolePicker.tsx`: each gear tip shows `tipShort` plus `<InfoTip about={`${roleName} gear`}>`.
  - `RolePicker.module.css`, `RoleDetails.module.css`, `src/features/friends/friends.module.css`.
- Test: `tests/browser/parties.spec.ts`, `tests/browser/roles.spec.ts`, `tests/browser/friends.spec.ts`, `tests/features/role-text.test.ts` (create)

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `parties.spec.ts` (R12):
    - `partyFlow` gains an optional `friends` list, which its party read returns in place of `[VARRO, CASSIA, RUFUS]`.
    - `EIGHT_FRIENDS` is those three plus five more, two of them with names over 24 characters.
    - `onEachScreen('the party panel keeps Confirm trip, Done and Cancel in view with eight friends', …)`: a new raid party for The Cinder Aerie, as the case at `:289` picks one.
    - `expectReadable(page, panel, 'Party panel', probes)`.
  - `roles.spec.ts`:
    - Desktop, `'Escape with a gear tip's ⓘ open closes only the bubble; the role picker stays open'` (Review Focus 2). The role picker, the dialog 'Choose a role' opened as at `:67`, is a native modal dialog.
      - Click the Ranger gear tip's ⓘ so it stays open, then press Escape: the bubble hides, the dialog stays open, and the focus stays on the ⓘ.
      - A second Escape closes the picker, as before.
    - Desktop and phone-half: `expectReadable` on the picker.
  - `friends.spec.ts`, desktop and phone-half: `'Friends read at the new sizes'`.
  - `role-text.test.ts`: `'every role's gear tip has a short line of at most 8 words and keeps its full words'`.
- [ ] **Step 2: Run them.** Run `npx.cmd vitest run tests/features/role-text.test.ts` and `pw tests/browser/parties.spec.ts tests/browser/roles.spec.ts tests/browser/friends.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them, and the raid party specs.**
  - Run the Step 2 commands.
  - Run `pw tests/browser/raids.spec.ts tests/browser/dungeon.spec.ts tests/browser/party-bar.spec.ts` and `npx.cmd vitest run tests/features/party-bar.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): the party panel, roles and Friends at the new sizes`

### Task 7: Inventory and Shops

**Files:**
- Modify:
  - `src/features/inventory/InventoryPanel.tsx`: Cancel changes goes into the `PanelFooter` that holds the bag's `Pager`, as its own bar above the pager. Size `InventoryPanel.module.css` and `ItemPresentation.module.css`.
  - `src/features/shops/ShopCard.tsx` (R11): Buy, with its price and lock lines, goes into a `PanelFooter` on the pointer layout, and into a `cardFoot` inside the phone item card on touch (`useCompactLayout`). Size `ShopPanel.module.css`.
  - `src/features/build/EquipmentInspection.module.css`, `src/features/forge/ForgePanel.module.css`.
- Test: `tests/browser/inventory.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 and 5.

- [ ] **Step 1: Write the failing tests.**
  - `inventory.spec.ts`:
    - `onEachScreen('Cancel changes stays in view with a swap queued', …)`: set up and swap the second sword as `'shows what is worn and swaps a second sword with its badges, Undo and Cancel changes'` (`:1101`) does, then `expectInView([cancelChanges(page)], 'Wearing now')`.
    - `onEachScreen('Buy stays in view on a long offer, beside its price', …)`: the locked Sword offer with its lock and reservation lines, chosen as `'shows level locks and reservation restrictions with both currencies'` (`:741`) chooses it. Buy is in view, and the offer's price is in the same footer bar or card foot as Buy.
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains `{ menu: 'Inventory and shops', probes }`, probing an item's name (`name`).
- [ ] **Step 2: Run them.** Run `pw tests/browser/inventory.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does. On the pointer layout, Buy is no longer inside the 'Offer details' region (`offerDetails`, `inventory.spec.ts:45`). Where a case finds Buy through it (`details.getByRole('button', …)` at `:754, :1006, :1024, :1046, :1799`), it finds Buy in the menu footer instead.
- [ ] **Step 4: Run them, and the item specs.**
  - Run the Step 2 command.
  - Run `pw tests/browser/inventory-looks.spec.ts tests/browser/equipment-inspection.spec.ts tests/browser/forge.spec.ts tests/browser/menu-zoom.spec.ts tests/browser/buy-back.spec.ts`.
  - Run `npx.cmd vitest run tests/domain/phone-card-layout.test.ts tests/features/shop-offers.test.ts tests/features/forge-ui.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Inventory and Shops at the new sizes, Cancel changes and Buy in view`

### Task 8: Supporter shop and Season pass

**Files:**
- Modify:
  - `src/features/supporter/SupporterShop.tsx` and `src/features/supporter/PaidItemCard.tsx`: where the cards stack in one column (container at most 520 px), Buy and Preview are pinned at the card's foot (`cardFoot`). In two columns their row stays as it is. Size `supporter.module.css` and `SupporterDialog.tsx`'s styles.
  - `src/features/season-pass/SeasonPassShop.tsx`: in `SeasonProduct`, the offer's "Buy for $4.99" and the focused product's Continue to PayPal and Check payment, with their status lines, are pinned at the product's foot (`cardFoot`). They stay inside its article, beside the price and payment lines, so every existing locator keeps working.
  - Size `SeasonPassCard.tsx`'s styles and `season-pass.module.css`.
- Test: `tests/browser/supporter-shop.spec.ts`, `tests/browser/supporter-featured.spec.ts`, `tests/browser/season-pass.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 and 5.

- [ ] **Step 1: Write the failing tests.**
  - `supporter-shop.spec.ts` (`supporterFlow`): `onEachScreen('Buy and Preview stay in view on a skin card', …)`.
  - `supporter-featured.spec.ts`: `onEachScreen('the Season pass offer keeps Buy for $4.99 in view', …)`. The offer is `[data-season-product]` under Limited time, reached as `pass_offer_is_no_taller_than_the_skins_large` (`:217`) reaches it.
  - `season-pass.spec.ts`: `onEachScreen('the chosen Season pass keeps Continue to PayPal in view, its price beside it', …)`, opened as the case at `:268` opens it (Get cosmetic track in the daily reward panel's Season pass tab).
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains `{ menu: 'Shop', probes }`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/supporter-shop.spec.ts tests/browser/supporter-featured.spec.ts tests/browser/season-pass.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does. Prices and payment lines stay in full beside their buttons, never behind an ⓘ.
- [ ] **Step 4: Run them, and the paid-item specs.**
  - Run the Step 2 commands.
  - Run `pw tests/browser/weapon-skins-dyes.spec.ts tests/browser/paid-looks.spec.ts tests/browser/payments-ui-review.spec.ts`.
  - Run `npx.cmd vitest run tests/features/paid-item-card.test.ts tests/features/supporter-shop-tabs.test.ts tests/features/season-pass-layout.test.ts tests/features/supporter-text.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Supporter shop and Season pass at the new sizes, their buy buttons in view`

### Task 9: Marketplace

**Files:**
- Modify:
  - `src/features/market/MarketPanel.tsx`: on Sell, List for sale goes into a `PanelFooter` with its hint, its problem line, the fee and "You receive". Browse keeps its `Pager` there.
  - `MarketPanel.module.css`, `MarketHistory.module.css`.
- Test: `tests/browser/market.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `market.spec.ts`: `onEachScreen('List for sale stays in view with its fee and what you receive', …)`, set up as `'lists an eligible item with the fee and NPC value shown, then cancels it'` (`:314`) is (`marketFlow`, `openMarket`, Sell, its eligible item). The fee and "You receive" lines show in the same bar as List for sale.
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains `{ menu: 'Marketplace', probes }`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/market.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does. In `market.spec.ts`, `sell` (the Sell tabpanel, as at `:324`) finds List for sale at `:331, :360, :444, :662, :701`. Those locators change to the menu footer.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command, `pw tests/browser/buy-back.spec.ts`, and `npx.cmd vitest run tests/features/market-history.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Marketplace at the new sizes, List for sale in the footer`

### Task 10: My gladiator: overview, level, potions, stats, worn gear and pets

**Files:**
- Modify:
  - `src/features/character/CharacterPanel.module.css`.
  - `WornEquipment.tsx`: on the pointer layout, the picker popover gets a height limit inside the visible menu and a scrolling body. Its `.act` row (Wear, Undo and Remove, with its notes) is pinned at its foot through a `PagingScope`, like the phone sheet. Size `WornEquipment.module.css`.
  - `PetEditor.tsx`: Save goes into a `PanelFooter` with its status, hint, error, not-owned and link lines; the buttons on a pet card stay. Size `PetEditor.module.css`.
  - `PotionsSection.module.css`, `PointsStepper.module.css`, `BotTag.module.css`.
  - `stat-tip.module.css`: stat hint text at 17 px, like the ⓘ bubble.
  - Globals `.gear-*` and `.build-counter`.
- Test: `tests/browser/equip-from-gladiator.spec.ts`, `tests/browser/pets.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `equip-from-gladiator.spec.ts`: `onEachScreen('Wear, Undo and Remove stay in view in the gear picker', …)`, using `gearFlow` with twelve weapons for the main hand in the bag, so that slot's picker is long.
  - `pets.spec.ts`: `onEachScreen('Save stays in view on a long pet', …)`, with a name, three lines and a coat filled in, as `:87` fills them.
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains `{ menu: 'My gladiator', sections: ['Overview', 'Level and stamina', 'Potions', 'Attributes and stats', 'Worn equipment'], probes }`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/equip-from-gladiator.spec.ts tests/browser/pets.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them, and the My gladiator specs.**
  - Run the Step 2 command.
  - Run `pw tests/browser/gladiator-sections.spec.ts tests/browser/potions.spec.ts tests/browser/xp-help.spec.ts tests/browser/profile-card.spec.ts`.
  - Run `npx.cmd vitest run tests/features/pet-editor.test.ts tests/features/worn-equipment-ui.test.ts tests/features/potions-section.test.ts tests/features/stat-tip.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): My gladiator at the new sizes, gear and pet buttons in view`

### Task 11: My gladiator: Plan a build

**Files:**
- Modify:
  - `src/features/build/BuildPanel.tsx`: Queue build goes into a `PanelFooter` bar with `form={formId}`, and the form gains `id={formId}` (`useId`). Its lines (`:399-405`: the review line, the timing line, Available gold and the outcome) move with it.
  - `src/features/build/BattlePlan.module.css`, globals `.build-*`, `.planning-form` (if Task 4 left a size in it).
- Test: `tests/browser/strategy.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `strategy.spec.ts`: `onEachScreen('Queue build stays in view on the whole planner', …)`. Open it as `:57` does (`planner(context)`, then `openMenuSection(page, 'My gladiator', 'Plan a build')`), and change one attribute so Queue build is enabled. The form is longer than the view on every screen.
  - `strategy.spec.ts`, desktop and phone-half: `'Plan a build reads at the new sizes'`, which runs `expectReadable`. Add `SIZED_ELSEWHERE['My gladiator: Plan a build'] = 'strategy.spec.ts'`; the planner is not in the fixture camp.
- [ ] **Step 2: Run them.** Run `pw tests/browser/strategy.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does. Change the locators that find Queue build inside the form: `form.getByRole(…)` at `equip-from-gladiator.spec.ts:1011`, and `build.getByRole(…)` (`build` is `.planning-form`) at `planning.spec.ts:2230, :2271`.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/planning.spec.ts tests/browser/build-tips.spec.ts tests/browser/equip-from-gladiator.spec.ts`.
  - Run `npx.cmd vitest run tests/features/battle-plan.test.ts tests/features/build-tips.test.ts tests/features/try-points.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Plan a build at the new sizes, Queue build in the footer`

### Task 12: My gladiator: cosmetics, titles, history and show-off

**Files:**
- Modify: `src/features/character/CosmeticsTab.module.css`, `src/features/character/GladiatorHistory.module.css`, `src/features/titles/TitlePicker.module.css`, `src/features/showoff/ShowoffCard.module.css`.
- Test: `tests/browser/text-sizes.spec.ts`, `tests/browser/titles.spec.ts`, `tests/browser/showoff.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `text-sizes.spec.ts`: the My gladiator entry drops its `sections` (all sections).
  - `titles.spec.ts`: `onEachScreen('the title picker keeps Wear title in view', …)`: `wearButton(pickerOf(page))` is in view after a title is chosen. Then `expectReadable` on the picker.
  - `showoff.spec.ts`: desktop and phone-half, `expectReadable` on the show-off card.
- [ ] **Step 2: Run them.** Run `pw tests/browser/text-sizes.spec.ts tests/browser/titles.spec.ts tests/browser/showoff.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/history.spec.ts tests/browser/skins.spec.ts tests/browser/inventory-looks.spec.ts tests/browser/gear-looks.spec.ts`.
  - Run `npx.cmd vitest run tests/features/cosmetics-tab.test.ts tests/features/showoff-panel.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): cosmetics, titles, history and show-off at the new sizes`

### Task 13: Home

**Files:**
- Modify:
  - `src/features/homes/HomeOwnerPanel.tsx`: Place, Put away, Upgrade and Invite, with their confirm lines, go into the menu's `PanelFooter`, in the step where each shows. A trophy row's own buttons stay on the row.
  - `TrophyCloseUp.tsx`: its body goes inside a `PagingScope`, and Move and Put away into its `PanelFooter`.
  - `homes.module.css`: its 44 px targets keep `calc(44px / var(--menu-zoom, 1))`.
- Test: `tests/browser/homes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `homes.spec.ts`:
    - `onEachScreen('Place, Put away, Upgrade and Invite stay in view', …)`: after `setup`, each in the step where it shows (placing a trophy, "Upgrade for 60 gold" as at `:145`, an invite).
    - `onEachScreen('the trophy close-up keeps Move and Put away in view', …)`, in `closeUp(page)`.
    - Desktop and phone-half: `expectReadable(page, menu, 'Home')`. Add `SIZED_ELSEWHERE.Home = 'homes.spec.ts'`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/homes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `npx.cmd vitest run tests/features/trophy-closeup.test.ts tests/features/homes.test.ts tests/features/home-notices.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Home at the new sizes, its buttons in view`

### Task 14: Gladiators: the list, standings and the profile card

**Files:**
- Modify:
  - `src/features/character/ProfileCard.tsx`: on the pointer layout, the actions row (Follow, Compare, Spar and History) goes into a `cardFoot` at the card's foot; touch keeps its column.
  - `ProfileCard.module.css`, `src/features/arena/StandingsPanel.module.css`, and the roster's styles.
- Test: `tests/browser/compare.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 and 5.

- [ ] **Step 1: Write the failing tests.**
  - `compare.spec.ts`: `onEachScreen('Follow, Compare, Spar and History stay in view on a long card', …)`: Lucilla's card with Compare on, set up as the case at `:86` (`openCamp`, `openCard(page, 'Lucilla')`).
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains `{ menu: 'Gladiators', probes }`, probing a gladiator's name (`name`).
- [ ] **Step 2: Run them.** Run `pw tests/browser/compare.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/profile-card.spec.ts tests/browser/patch-a-roster.spec.ts tests/browser/viewer.spec.ts tests/browser/visitor.spec.ts tests/browser/seasons.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Gladiators at the new sizes, the profile card's buttons in view`

### Task 15: Arena, Tournaments and Results

**Files:**
- Modify:
  - `src/features/arena/ArenaPanel.tsx`: Watch replay is pinned at the bout card's foot (`cardFoot`).
  - `ArenaPanel.module.css`, `ArenaMenu.tsx`, `src/features/tournaments/TournamentPanel.module.css`, `src/features/results/ResultsPanel.module.css`, `src/features/bouts/bouts.module.css`, and globals `.sample-replays`.
- Test: `tests/browser/arena.spec.ts`, `tests/browser/text-sizes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 and 5.

- [ ] **Step 1: Write the failing tests.**
  - `arena.spec.ts`, in the describe at `:539`: `onEachScreen('Watch replay stays in view on a finished bout', …)`, using `arenaFlow.openAtMinute(page, 80, 'ownerHumanWin')`, the credited bout the case at `:560` ends on.
  - `text-sizes.spec.ts`: `SIZED_MENUS` gains Arena, Tournaments and Results, each with its probes.
- [ ] **Step 2: Run them.** Run `pw tests/browser/arena.spec.ts tests/browser/text-sizes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/arena-live.spec.ts tests/browser/tournament.spec.ts tests/browser/results.spec.ts tests/browser/my-bouts.spec.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Arena, Tournaments and Results at the new sizes`

### Task 16: Scenes and result reveals

**Files:**
- Modify:
  - `src/features/arena/BattleReplay.module.css`: the side panel, the log and the end card `[data-end-card]`. In the end card, the RESULT label is label, the verdict heading, the reason body, the chips labelBig and the buttons name.
  - `src/features/character/ExpeditionView.module.css`, `src/features/dungeon/PartyReplay.module.css`, `src/features/dungeon/DungeonView.module.css`, `src/features/replay/ReplayBar.module.css`, `src/features/replay/ReplayPotions.module.css`, `src/features/practice/practice.module.css`.
  - The drawn scene and its HUD stay as they are (R7).
- Test: `tests/browser/practice.spec.ts`, `tests/browser/replay.spec.ts`, `tests/browser/expedition.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `practice.spec.ts`: `onEachScreen('the result card reads at the new sizes and keeps its buttons in view', …)`. After the fight ends (`resultScene`):
    - `expectReadable` on the end card, with probes for its RESULT label (`label`, 15), the verdict (`heading`, 27), the reason (`body`, 18) and a button (`name`, 19);
    - `expectInView` holds on its buttons.
  - `replay.spec.ts` and `expedition.spec.ts`, desktop and phone-half: `expectReadable` on the scene's panel.
- [ ] **Step 2: Run them.** Run `pw tests/browser/practice.spec.ts tests/browser/replay.spec.ts tests/browser/expedition.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/trip-replay.spec.ts tests/browser/scenes.spec.ts tests/browser/friends.spec.ts tests/browser/dungeon.spec.ts`.
  - Run `npx.cmd vitest run tests/features/practice-result-looks.test.ts tests/features/pve-fight-log.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): scenes and the result card at the new sizes`

### Task 17: Messages and events

**Files:**
- Modify:
  - `src/features/messages/messages.module.css`, `src/features/messages/feedback.module.css`, `src/features/events/crossovers.module.css`.
  - `src/features/messages/MessagesPanel.tsx`: a message's Change look, with its `LookDisclaimer`, goes into a `PanelFooter` in the Messages `PagingScope` foot.
  - `src/features/events/CrossoverDetail.tsx`: `.actions` (View and Open shop) goes into the same foot.
  - The "Change your look" dialog that Change look opens: `src/features/character/ChangeLookDialog.module.css` and `LookPicker.module.css`.
  - This is reading content, so no ⓘ.
- Test: `tests/browser/messages.spec.ts`, `tests/browser/crossovers.spec.ts`, `tests/browser/menu-options.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `messages.spec.ts`:
    - `onEachScreen('Change look stays in view on a long message', …)`, set up as the case at `:821` is.
    - `onEachScreen('the Change your look dialog keeps Save look in view', …)`: `openLookDialog(page)`, choose a look, then `saveButton(lookDialog(page))` is in view.
  - `crossovers.spec.ts`: `onEachScreen('View and Open shop stay in view on a long event', …)`.
  - `menu-options.spec.ts`, in the describe `'Messages and Game Info follow the menu size'`:
    - `'Messages read at the new sizes, a step each way'`: `expectReadable(page, messagesPanel(page), 'Messages', probes)`, with a message's text (`body`) and its title (`name`). At Small the text renders 16.2 px and at Large 20.25 (± 0.3).
    - Add `SIZED_ELSEWHERE.Messages = 'menu-options.spec.ts'`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/messages.spec.ts tests/browser/crossovers.spec.ts tests/browser/menu-options.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/feedback.spec.ts tests/browser/owner-notices.spec.ts`.
  - Run `npx.cmd vitest run tests/features/messages.test.ts tests/features/crossovers-shop.test.ts tests/features/feedback-review.test.ts tests/features/look-change.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Messages and events at the new sizes, their buttons in view`

### Task 18: Game Info

**Files:**
- Modify:
  - `src/features/game-info/game-info.module.css`.
  - `src/features/game-info/GameInfoEditor.tsx`: Save draft and Publish go into the `editBar` slot (`GameInfoPanel.tsx:313`), with `form=`. While editing, the reader's empty `PagingScope` collapses, leaving no 11rem gap.
  - `src/features/game-info/CodesTab.tsx`: Make code goes into a `PanelFooter` in the scope foot, with `form=`.
  - `src/features/game-info/GameInfoPanel.tsx`.
  - This is reading content, so no ⓘ.
- Test: `tests/browser/game-info-editor.spec.ts`, `tests/browser/owner-codes.spec.ts`, `tests/browser/menu-options.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `game-info-editor.spec.ts`: `onEachScreen('Save draft and Publish stay in view while editing a long article', …)`, after `setup(page)`.
  - `owner-codes.spec.ts`: `onEachScreen('Make code stays in view', …)`, after `openGameInfo`.
  - `menu-options.spec.ts`: `'Game Info reads at the new sizes, a step each way'`. Run `expectReadable` on the Game Info dialog, with Wiki text (`body`) and an article's title (`heading`) as probes. At Small the Wiki text renders 16.2 px and at Large 20.25. Add `SIZED_ELSEWHERE['Game Info'] = 'menu-options.spec.ts'`.
- [ ] **Step 2: Run them.** Run `pw tests/browser/game-info-editor.spec.ts tests/browser/owner-codes.spec.ts tests/browser/menu-options.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/game-info.spec.ts tests/browser/patches.spec.ts`.
  - Run `npx.cmd vitest run tests/features/game-info tests/features/owner-codes.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): Game Info at the new sizes, the editor's buttons in view`

### Task 19: The camp's pop-ups

**Files:**
- Modify, for the R7 pop-ups:
  - `src/features/away-summary/AwaySummaryDialog.module.css`.
  - `src/features/welcome-gift/welcome-gift.module.css`, which the welcome gift card and `src/features/gifts/GiftCard.tsx` share.
  - `src/features/daily-reward/daily-reward.module.css`, and `daily-reward-text.ts` (short forms where `readyNote` runs over 12 words).
  - `src/features/arrivals/arrivals.module.css`, `src/features/promo/promo.module.css`.
  - In `shell.module.css`, the notices column (`[data-notices]`).
  - The other dialogs built on the shared `SupporterDialog` (sized in Task 8) and the home guest dialog (`homes.module.css`, sized in Task 13) only get their checks here.
  - `src/features/character/CreateCharacter.module.css` and globals `.creation-*`, `src/features/auth/SignIn.module.css`.
  - The camp bar and the away pill keep their size (R6).
- Test: `tests/browser/away-summary.spec.ts`, `tests/browser/welcome-gift.spec.ts`, `tests/browser/gifts.spec.ts`, `tests/browser/daily-reward.spec.ts`, `tests/browser/bug-notices.spec.ts`, `tests/browser/stamina-notices.spec.ts`, `tests/browser/identity.spec.ts`, `tests/browser/arrivals.spec.ts`, `tests/browser/crater.spec.ts`, `tests/browser/front-door.spec.ts`, `tests/browser/homes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.

- [ ] **Step 1: Write the failing tests.**
  - `away-summary.spec.ts`: `onEachScreen('While you were away fits and keeps Got it in view with many lines', …)` (Review Focus 4), with the eight lines plus Bag full of `:227`:
    - the dialog's box lies inside the screen;
    - Got it passes `expectInView`;
    - `expectReadable(page, dialog, 'While you were away', probes)`, with its title (`heading`) and a line (`body`).
  - `welcome-gift.spec.ts` and `gifts.spec.ts`: `onEachScreen('the gift card fits and keeps Claim and Later in view', …)`, followed by `expectReadable`.
  - `daily-reward.spec.ts`, desktop and phone-half: `expectReadable` on the panel, and `claim(page)` in view.
  - `bug-notices.spec.ts` and `stamina-notices.spec.ts`, desktop and phone-half: `expectReadable` on `[data-notices]`.
  - `identity.spec.ts`: Create your gladiator (`creationDialog`) passes `expectReadable`, and Create gladiator is in view after `spendSuggestedPoints`.
  - `arrivals.spec.ts`, `crater.spec.ts`, `front-door.spec.ts` (the promo welcome) and `homes.spec.ts` (the guest dialog, `setup(context, page, true)`): one desktop and phone-half `expectReadable` each.
- [ ] **Step 2: Run them.** Run `pw` on the eleven specs in Test. Expected: FAIL.
- [ ] **Step 3: Implement**, then do what every menu task does.
- [ ] **Step 4: Run them.**
  - Run the Step 2 command and `pw tests/browser/owner-notices.spec.ts tests/browser/away-button.spec.ts tests/browser/phone-bar.spec.ts`.
  - Run `npx.cmd vitest run tests/features/daily-reward.test.ts tests/features/crater-dialog.test.ts tests/domain/away-summary.test.ts tests/domain/promo-welcome.test.ts`.
  - Run `npx.cmd tsc --noEmit`, then the production-mode rule.
  - Expected: PASS.
- [ ] **Step 5: Commit.** `feat(2.1): the camp's pop-ups at the new sizes`

### Task 20: Every menu covered, the pictures for Avi, and the changelog

**Files:**
- Modify: `tests/browser/text-sizes.spec.ts`, `docs/CHANGELOG.md`
- Create, never committed:
  - `tests/browser/zz-easier-shots.spec.ts`;
  - the folder `C:/Avi/Studies/Projects/Cloudiator/logs/easier-menus-build/`, outside the repo.

**Interfaces:**
- Consumes: every earlier task's `SIZED_MENUS` and `SIZED_ELSEWHERE` entries and short-line tables.

- [ ] **Step 1: Write the completeness test.** In `text-sizes.spec.ts`, `'every menu is sized: the rail's menus, Home, Messages and Game Info'`:
  - on the fixture camp, every menu button in `railMenus(page)` (the camera's zoom buttons aside) is named in `SIZED_MENUS`, with no `sections` left, or in `SIZED_ELSEWHERE`;
  - `Home`, `Messages` and `Game Info` are in `SIZED_ELSEWHERE`.
- [ ] **Step 2: Run it.** Run `pw tests/browser/text-sizes.spec.ts`. Expected: PASS. A failure names a menu still unsized: size it in the task that owns it, then rerun.
- [ ] **Step 3: Make the pictures for Avi.**
  - Run every new check once with `TASK_SHOTS=C:/Avi/Studies/Projects/Cloudiator/logs/easier-menus-build/shots`.
  - `zz-easier-shots.spec.ts` opens each menu at Medium on desktop and on the phone in Half. It keeps each visible ⓘ open in turn, screenshots it into the same folder, and writes `short-lines.md` there: every short line beside its full text, by menu.
- [ ] **Step 4: Write the changelog.** In `docs/CHANGELOG.md`, under `## 2.1 (in progress)` (create the heading if the map work has not), add `### Easier menus` with four player bullets:
  - bigger text in every menu, Messages, Game Info and the camp's pop-ups, with Small and Large still a step smaller or bigger;
  - long explanations shown as short lines, with an ⓘ for the whole text;
  - the buttons for what you picked stay in view;
  - with the menu at the bottom on PC, the camp bar moves up so the menu's names show.

  Then run `npx.cmd vitest run` (the whole unit suite) and `npx.cmd tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit.** `docs(2.1): easier menus in the changelog; every menu sized`

---

**After the last task** (not a task):
- The final whole-branch review runs.
- Then the full gate runs in the documented order, with `--config` and 4 shards: `node scripts/verify.mjs --config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4 --results <fresh-unique-directory> --json <summary-file>`.
- Avi sees the pictures and `short-lines.md` before any release. The coordinator asks him with the question form.
- The release kit is separate: the in-game patch notes, the Wiki, moving Future Updates' `easier-to-read` entry, and the patch video.
- The 2.1 map work starts from this branch and keeps the map constraints above.
