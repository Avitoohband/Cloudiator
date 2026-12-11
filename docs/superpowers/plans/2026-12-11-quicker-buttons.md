# Quicker buttons (2.0.3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three shortcuts from Avi's approved mockup: a Drink a stamina potion button on both stamina notices, an always-present Plan a build button under Attributes and stats, and a Read the story again reader on Save Prince Tavin.

**Architecture:** Client only. The notices reuse the existing `drink-stamina-potion` command through the shared `useStaminaDrink` hook, inside a new shell component that owns the drink and its confirmation; the planner button reuses `CharacterPanel`'s `spend`; the story reader is client state in the quest card, fed by one shared list of story parts.

**Tech Stack:** Next.js client (React, CSS modules), Vitest (`renderToStaticMarkup` for components), Playwright (live routed transport).

**Spec:** `docs/superpowers/specs/2026-12-11-quicker-buttons-design.md`

## Global Constraints

- No server, database, Edge or contract change; existing commands only (`drink-stamina-potion`).
- Player words, verbatim from the spec: "Drink a stamina potion", "Open schedule", "N stamina potions · D of 2 drunk this game day" ("1 stamina potion" in the singular), "You drank a stamina potion: +G stamina. Stamina A / M." then "Your next <Activity> will run." or "<Name> rests until this part ends and is ready for the next activity.", "Change where your points go", "Plan a build ›", "Spend points ›", "Read the story again ›", "The story so far · Part P of N", "‹ Back", "Next ›", "Close the story".
- The Drink button is gold (the notice's existing `.reload` look); Open schedule beside it is outlined while Drink is offered, and keeps today's gold look when it is the only button.
- Phone: notice buttons at least 40 px high; the existing Spend points 44 px rule covers Plan a build; nothing wider than 360 px.
- Commands: unit `node node_modules/vitest/vitest.mjs run <files>`; types `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`; browser `node node_modules/@playwright/test/cli.js test --config node_modules/.cache/pw-design-tcp.config.mjs <specs> --retries=0 --reporter=line`.
- No build while a browser run is active in this worktree (AGENTS.md, "Build and browser output separation").
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage files by name.

## Review Focus

1. The game day turned since the last owner read (`nowMs >= staminaPotions.nextGameDayAtMs`) while `drunkToday` is 2: Drink must be offered again (the allowance has reset). Pinned in Task 1 (`drinkOffer`).
2. Every stamina potion reserved (a pending build's `reservedItemIds`, or `reservation !== null`): no Drink button, as My gladiator › Potions counts them. Pinned in Task 1.
3. A refused drink (2 drunk in another tab, `daily-limit`): the notice keeps its warning, shows no "will run" confirmation, and the Drink button goes once the reread owner shows 2 drunk. Pinned in Task 2's browser test.
4. Next on the last story part, Back on the first: keyboard focus stays on the pressed button (`aria-disabled`, not `disabled`). Pinned in Task 4's browser test.
5. Closing the confirmation, then reloading in the same slot: no notice comes back (the drink made the slot runnable; the dismissal holds). Pinned in Task 2's browser test.

---

### Task 1: The notice's drink logic (pure)

**Files:**
- Modify: `src/features/schedule/stamina-text.ts` (`nextSlotNotice` at 64-78, `restingNowPopup` at ~166-172)
- Create: `src/features/shell/notice-drink.ts`
- Test: `tests/features/notice-drink.test.ts` (new); update `tests/domain/stamina-notices.test.ts:121`

**Interfaces:**
- Produces:
  - `nextSlotNotice(...)` now returns `{ slot: number; text: string; reason: 'stamina' | 'limit'; activity: string } | null` (`activity` is `KIND[choice.kind]`, e.g. "Expedition").
  - `restingNowPopup(...)` now returns `{ slot: number; heading: string; text: string; reason: RestReason } | null`.
  - In `notice-drink.ts`:
    - `type DrinkOffer = { units: number; drunkToday: number }`
    - `drinkOffer(owner: Pick<OwnerState, 'inventory' | 'pendingBuild' | 'staminaPotions'>, nowMs: number): DrinkOffer | null`
    - `offerLine(offer: DrinkOffer): string`
    - `type Drank = { kind: NoticeKind; slot: number; message: string; activity: string | null }` (`NoticeKind` from `src/features/shell/stamina-dismissals.ts`; `RestReason` from `stamina-text.ts`)
    - `drankNoticeText(drank: Drank, name: string): string`
    - `type NoticeView = { slot: number; heading: string; text: string; offer: DrinkOffer | null; note: string | null; drank: boolean }`
    - `nextNoticeView(args: { notice: ReturnType<typeof nextSlotNotice>; drank: Drank | null; offer: DrinkOffer | null; nextSlot: number; dismissed: ReadonlySet<number>; name: string }): NoticeView | null`
    - `nowNoticeView(args: { popup: ReturnType<typeof restingNowPopup>; drank: Drank | null; offer: DrinkOffer | null; name: string }): NoticeView | null`

- [ ] **Step 1: Write the failing tests** in `tests/features/notice-drink.test.ts`, and change the `toEqual` at `tests/domain/stamina-notices.test.ts:121` to include `reason: 'stamina', activity: 'Expedition'`; add `expect(limit?.reason).toBe('limit')` beside the limit case. New tests (build inventory stacks inline with the `InventoryItem` shape `ownerFixture.inventory` uses; `tests/browser/items-flow.ts` is browser-only):
  - `drinkOffer`: 3 free units, drunkToday 0 → `{ units: 3, drunkToday: 0 }`; units 0 → `null`; drunkToday 2 with `nowMs < nextGameDayAtMs` → `null`; drunkToday 2 with `nowMs >= nextGameDayAtMs` → `{ units: 3, drunkToday: 0 }`; `staminaPotions` absent → `null`; a stack whose id is in `pendingBuild.reservedItemIds` and a stack with `reservation !== null` are not counted (only reserved stacks → `null`).
  - `offerLine({ units: 3, drunkToday: 0 })` → `'3 stamina potions · 0 of 2 drunk this game day'`; `{ units: 1, drunkToday: 1 }` → `'1 stamina potion · 1 of 2 drunk this game day'`.
  - `drankNoticeText({ kind: 'next', slot: 5, message: 'You drank a stamina potion: +30 stamina. Stamina 42 / 104.', activity: 'Expedition' }, 'Aster')` → `'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.'`; the same with `kind: 'now'` → `'… Stamina 42 / 104. Aster rests until this part ends and is ready for the next activity.'`
  - `nextNoticeView`: a stamina notice → `{ slot, heading: 'Stamina', text, offer, note: null, drank: false }`; a limit notice → `offer: null`; a stamina notice plus a `drank` for the same slot (still short) → the warning with `note: drank.message`; no notice plus `drank` for `nextSlot` → `{ text: drankNoticeText(...), offer: null, note: null, drank: true }`; the same with `nextSlot` in `dismissed` → `null`; `drank` for another slot → `null`.
  - `nowNoticeView`: a stamina popup → its heading and text with `offer`; a `'limit'` popup → `offer: null`; a popup plus `drank` (kind `'now'`, same slot) → the confirmation (`drank: true`, `offer: null`); no popup → `null` even with `drank`.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/features/notice-drink.test.ts tests/domain/stamina-notices.test.ts`
Expected: FAIL (module `notice-drink` not found; the `toEqual` lacks `reason`/`activity`).

- [ ] **Step 3: Implement.** Add `reason` and `activity` to `nextSlotNotice`'s result and `reason` to `restingNowPopup`'s. Write `notice-drink.ts`: `drinkOffer` counts units exactly as `PotionsSection` does (unreserved, not in `pendingBuild.reservedItemIds`, catalog `'stamina-potion'`), treats `drunkToday` as 0 once `nowMs >= nextGameDayAtMs`, and returns `null` when units are 0, the allowance is absent, or the effective `drunkToday >= STAMINA_POTION.perGameDay` (import from `@domain/potions`). `offerLine` reuses `drinkCountText` from `src/features/inventory/potion-text.ts`. Views: `heading` is `'Stamina'` for `next`; offers only on `reason === 'stamina'`.

- [ ] **Step 4: Run them to see them pass**

Run: the Step 2 command, plus `node node_modules/vitest/vitest.mjs run tests/domain/auto-stamina-walk.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** `src/features/schedule/stamina-text.ts src/features/shell/notice-drink.ts tests/features/notice-drink.test.ts tests/domain/stamina-notices.test.ts` as `feat(shell): the stamina notice's drink offer and confirmation texts (2.0.3)`.

### Task 2: Drink a stamina potion on the notices

**Files:**
- Modify: `src/features/shell/StaminaNotice.tsx`, `src/features/shell/shell.module.css` (beside `.staminaNotice` ~1931 and the phone block ~1461), `src/features/inventory/useStaminaDrink.ts`, `src/features/shell/CampShell.tsx` (~976-998 and the two `<StaminaNotice>` at ~1157-1160)
- Create: `src/features/shell/OwnerStaminaNotices.tsx`
- Test: `tests/features/stamina-notice.test.ts` (new); `tests/browser/stamina-notices.spec.ts` (new tests inside the `'stamina notices'` describe, which already skips production)

**Interfaces:**
- Consumes: Task 1's `drinkOffer`, `offerLine`, `nextNoticeView`, `nowNoticeView`, `Drank`, `NoticeView`.
- Produces:
  - `useStaminaDrink(...).drink(): Promise<string | null>`: resolves the `drankText` it shows on success, `null` otherwise (existing callers keep `void drinking.drink()`).
  - `StaminaNotice` new optional props: `offer?: DrinkOffer | null; onDrink?(): void; busy?: boolean; note?: string | null; error?: string | null; actions?: boolean` (`actions` false hides both buttons; default true).
  - `OwnerStaminaNotices({ owner, gateway, refreshOwner, preview, nowMs, hidden, next, now, dismissedNext, onOpen, onDismiss }: { owner: OwnerState; gateway: GameGateway; refreshOwner(): Promise<void>; preview: boolean; nowMs: number; hidden: boolean; next: ReturnType<typeof nextSlotNotice>; now: ReturnType<typeof restingNowPopup>; dismissedNext: ReadonlySet<number>; onOpen(): void; onDismiss(kind: NoticeKind, slot: number): void })`: renders the `now` notice then the `next` notice (today's order).

- [ ] **Step 1: Write the failing tests.**
  - `tests/features/stamina-notice.test.ts` (`renderToStaticMarkup(createElement(StaminaNotice, …))`): with `offer: { units: 3, drunkToday: 0 }` and `onDrink` → a button "Drink a stamina potion" before "Open schedule", the text `3 stamina potions · 0 of 2 drunk this game day`, and Open schedule carrying the outline class (not the `.reload` class); without `offer` → only "Open schedule" with today's class; `actions: false` → no button but the × dismiss; `error: 'Your stamina is full.'` → that text; `busy` → Drink has `aria-disabled="true"`.
  - Browser, in `stamina-notices.spec.ts`: add helpers `withPotions(state: OwnerState, units = 3, drunkToday = 0): OwnerState` (inventory `[stamina-potion × units]` when units > 0, built like `items-flow.ts`'s `item()`; `staminaPotions: { drunkToday, nextGameDayAtMs: (Math.floor(MORNING / 14_400_000) + 1) * 14_400_000 }`) and `serveDrinks(context, live, owner, refuse?: 'daily-limit')`, modelled on `serveSeenMarks`: on `drink-stamina-potion` it records the command; with `refuse`, it sets `owner.staminaPotions.drunkToday = 2`, `live.setOwner(structuredClone(owner))` and replies `{ ok: false, code: 'daily-limit' }`; otherwise it adds `min(30, max − current)`, removes one unit, increments `drunkToday`, `live.setOwner(structuredClone(owner))` and replies `{ ok: true, value: { staminaBefore, staminaAfter, ...owner.staminaPotions } }`. Tests:
    1. `'drinks from the next-slot notice: the posted command, then the notice says the Expedition will run (2.0.3)'`: `aster(12)` with potions at `MORNING`; the notice contains `3 stamina potions · 0 of 2 drunk this game day`; on mobile the Drink button is ≥ 40 px high and `fitsWidth`; click Drink; commands `toEqual([{ kind: 'drink-stamina-potion', operationId: expect.any(String) }])`; the notice text is `'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.'` (after "STAMINA") with no "Open schedule" button; dismiss → `toHaveText('')`; `reloadAt(page, MORNING + MIN)` → still `''`.
    2. `'drinks from the resting pop-up: the rest goes on, ready for the next activity (2.0.3)'`: `restingInstead(AFTERNOON_SLOT)` with potions at `AFTERNOON`; click Drink in `popup(page)`; it reads `'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Aster rests until this part ends and is ready for the next activity.'`.
    3. `'offers no Drink without a potion, after 2 this game day, or on the Training limit (2.0.3)'`: `aster(12)` without potions → notice has "Open schedule" and no "Drink a stamina potion"; `live.setOwner(withPotions(aster(12), 3, 2))` + `reloadAt` → no Drink; then the Training limit pop-up setup of the existing test at line 297 with potions → no Drink.
    4. `'a refused drink keeps the warning and claims nothing (2.0.3)'`: `serveDrinks(..., 'daily-limit')`; click Drink; the notice still contains `Not enough stamina for your next Expedition`, never contains `will run`, and the Drink button reaches count 0.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/features/stamina-notice.test.ts` and the browser command with `tests/browser/stamina-notices.spec.ts -g "2.0.3"`
Expected: FAIL (no Drink button).

- [ ] **Step 3: Implement.**
  - `useStaminaDrink.drink` returns the drank text on success, `null` on refusal, error or preview.
  - `StaminaNotice`: an actions row (`.staminaActions`, flex-wrap, gap 6px) with Drink (`.reload`, `aria-disabled={busy || undefined}`, ignores clicks while busy) then Open schedule (`.staminaOutline`: transparent, 1px gold border, gold text) when `offer && onDrink`; otherwise today's single gold Open schedule. Under the row `<small className={styles.staminaFoot}>{offerLine(offer)}</small>`; `note` as a plain line; `error` as a line inside the existing live region. Phone media block: `.staminaNotice .reload, .staminaOutline { min-height: 40px }`.
  - `OwnerStaminaNotices`: one `useStaminaDrink(owner, gateway, refreshOwner, preview)`; state `drank: Drank | null` and `pressed: NoticeKind | null`. `offer = preview ? null : drinkOffer(owner, nowMs)`. Views from Task 1 (`nextSlot = Math.floor(nowMs / SLOT_MS) + 1`); both `null` when `hidden`. Drink on a notice sets `pressed` and awaits `drink()`; a non-null result sets `drank = { kind, slot: view.slot, message, activity: kind === 'next' ? next?.activity ?? null : null }`. The hook's `error` shows only on the `pressed` notice. Dismiss calls `onDismiss(kind, view.slot)` and clears a `drank` of that kind.
  - `CampShell`: render `<OwnerStaminaNotices>` when `owner && viewer === 'player'`, otherwise the two empty `<StaminaNotice kind="now" text={null} …/>` and `<StaminaNotice kind="next" text={null} …/>` (the live regions stay in the page). Pass `hidden = scene !== null || practising || summaryOpen`, the unfiltered `staminaNotice` and `restingPopup`, `dismissedNext`, `onOpen = () => show('schedule')`, `onDismiss = dismissStamina`, `preview = fixture`.

- [ ] **Step 4: Run them to see them pass**

Run: the Step 2 commands, then the whole `tests/browser/stamina-notices.spec.ts` and `tests/browser/potions.spec.ts tests/browser/sections.spec.ts -g "Potions"` (the shared hook).
Expected: PASS, both projects.

- [ ] **Step 5: Commit** the files above as `feat(shell): Drink a stamina potion on the stamina notices (2.0.3)`.

### Task 3: Plan a build › always on Attributes and stats

**Files:**
- Modify: `src/features/character/CharacterPanel.tsx:126` (doc comment) and `:152-156` (`BuildFacts`)
- Test: `tests/domain/character-panel.test.ts:238-270`; `tests/browser/planning.spec.ts` (the 1.9.2 test at 1824 and a new test after it)

**Interfaces:**
- Consumes: the existing `onSpend` (`spend` at `CharacterPanel.tsx:259`), `pointsToSpend(owner)`.
- Produces: the row `.spend` always present when `onSpend` is set: `<p id data-testid="points-to-spend">` + "Spend points ›" while `toSpend > 0`; otherwise `<p id data-testid="change-points">Change where your points go</p>` + "Plan a build ›"; the button `aria-describedby` its line in both cases.

- [ ] **Step 1: Write the failing tests.**
  - Unit: rename `'says nothing with no points left, in the fixture preview, or when a pending build spends them'` to `'offers Plan a build › with no points left or when a pending build spends them; nothing in the fixture preview'`: `text(attributes(10))` contains `'Change where your points go Plan a build ›'` and not `'to spend'`; `attributes(10)` matches `/<button[^>]*type="button"[^>]*aria-describedby="[^"]+"[^>]*>Plan a build <span aria-hidden="true">›<\/span><\/button>/`; the pending-build case contains `Plan a build ›`; the fixture case (`attributes(58, () => {}, true)`) contains neither `Plan a build` nor `to spend`.
  - Browser: in the 1.9.2 test, after the last two assertions, add `await expect(menu.getByRole('button', { name: 'Plan a build', exact: true })).toBeVisible()`. New test `'Attributes and stats always offers Plan a build ›, which opens Plan a build with the focus (2.0.3)'`: `planningFlow(context)` with no points waiting; open the section; `menu.getByTestId('change-points')` has text `Change where your points go`; on mobile the button is ≥ 44 px high; `noHorizontalScroll`; click "Plan a build" → `shownSection(menu)` is `Worn equipment` and the heading "Plan a build" is focused.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/domain/character-panel.test.ts` and the browser command with `tests/browser/planning.spec.ts -g "Plan a build|Spend points"`
Expected: FAIL (no Plan a build button at 0 points).

- [ ] **Step 3: Implement** the row in `BuildFacts` (condition `onSpend` alone), the two lines and labels above; update the doc comment at 126 to say "2.0.3: otherwise Change where your points go with Plan a build ›".

- [ ] **Step 4: Run them to see them pass** (Step 2 commands). Expected: PASS, both projects.

- [ ] **Step 5: Commit** as `feat(character): Plan a build › always on Attributes and stats (2.0.3)`.

### Task 4: Read the story again on Save Prince Tavin

**Files:**
- Create: `src/features/raids/tavin-story.ts`, `src/features/raids/TavinStory.tsx`
- Modify: `src/features/raids/RaidSchedule.tsx` (`Quest`, 197-221), the raids CSS module `Quest` already uses (`styles.callout`, `styles.quest`)
- Test: `tests/features/tavin-story.test.ts` (new); `tests/browser/raids.spec.ts` (inside `'Raids and the dragon'`)

**Interfaces:**
- Produces:
  - `type StoryPart = { id: 'note' | 'message' | 'meeting'; title: string; text: string; portrait: boolean }`
  - `TAVIN_STORY: readonly StoryPart[]` with the quest's existing words: note "Watchkeeper’s note" / "The survey crew made it down. Prince Tavin stayed behind. Look for his lamp above Skychain Bastion."; message "Tavin’s message" / "I’ve knotted a rope through the hatch. When Veyr falls, follow the lamp."; meeting "Prince Tavin" / "You found the hatch. I’ll light the upper road again." (portrait true).
  - `storyReached(step: number): readonly StoryPart[]` (note from step 1, message from 2, meeting from 3); `canReread(step: number): boolean` (`step >= 2`); `partLabel(index: number, count: number): string` → `The story so far · Part ${index + 1} of ${count}`.
  - `TavinStory({ parts, onClose }: { parts: readonly StoryPart[]; onClose(): void })`.

- [ ] **Step 1: Write the failing tests.**
  - Unit (`tests/features/tavin-story.test.ts`): `storyReached(0)` and `(1)` lengths 0 and 1, `(2)` ids `['note', 'message']`, `(3)` and `(4)` all three; `canReread` false at 0-1, true at 2-4; `partLabel(1, 3)` → `'The story so far · Part 2 of 3'`; `renderToStaticMarkup(createElement(TavinStory, { parts: storyReached(3), onClose() {} }))` contains `The story so far · Part 1 of 3`, `Watchkeeper’s note`, buttons `‹ Back` (`aria-disabled="true"`), `Next ›` (`aria-disabled="false"` or absent) and `Close the story`, and does not contain `Choose party`.
  - Browser (`raids.spec.ts`), using `player(context, page, false, step)` and `openRaids(page)` then the "Save Prince Tavin" tab:
    1. `'reads the story again, part by part, from the meeting step (2.0.3)'` (step 3): click "Read the story again"; `Part 1 of 3` and the note; Back is focused-safe: focus Next, press Enter twice → `Part 3 of 3`, "You found the hatch", Next still focused and `aria-disabled="true"`; "Close the story" → the steps again and "Read the story again" is focused.
    2. `'shows only the parts reached, and no button before a part has left the card (2.0.3)'`: step 2 → reader says `Part 1 of 2`, Next → `Part 2 of 2`, no "You found the hatch"; step 1 → no "Read the story again" button; step 4 → the button is there.
    3. A phone check inside test 1 on mobile: `noHorizontalScroll(page)`.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/features/tavin-story.test.ts` and the browser command with `tests/browser/raids.spec.ts -g "2.0.3"`
Expected: FAIL (module not found; no button).

- [ ] **Step 3: Implement.** `Quest` keeps a `reading` boolean: when false, today's card with a "Read the story again ›" button (class beside the callout styles, secondary look like the mockup, right-aligned) right after the steps `<ol>` when `canReread(step)`; when true, the title, intro line and `<TavinStory parts={storyReached(step)} onClose=…/>` replace the steps and step bodies. `Quest`'s callouts take their titles and texts from `TAVIN_STORY` (the message callout keeps its own "Bring a party to The Cinder Aerie." line and button). `TavinStory` holds the index; its label line `<p tabIndex={-1} aria-live="polite">` takes the focus on mount; dots are `aria-hidden` markers; Back/Next use `aria-disabled` and ignore clicks at the ends; Close calls `onClose`, after which `Quest` focuses the Read the story again button (a ref and a flag set on close).

- [ ] **Step 4: Run them to see them pass** (Step 2 commands, then all of `tests/browser/raids.spec.ts` and `tests/features/raids.test.ts`). Expected: PASS, both projects.

- [ ] **Step 5: Commit** as `feat(raids): Read the story again on Save Prince Tavin (2.0.3)`.

### Task 5: Records and the gate

**Files:**
- Modify: `docs/CHANGELOG.md` (2.0.3 › Built: one bullet, ≤ 240 characters; the section stays ≤ 20 bullets), `docs/ROADMAP.md` (2.0.3 row: Quicker buttons built 2026-12-11, awaiting release), `docs/superpowers/specs/2026-10-29-next-patch-ideas.md` (ideas 152, 153, 154: one "Built 2026-12-11" sentence each), `docs/game-info/wiki-2.0.3-pending.md` (a "Quicker buttons" section in player words, pronoun-free; note that the `quicker-buttons-2-0-3` Future Updates entry is removed at release)
- Test: `tests/domain/patch.test.ts` (existing limits)

- [ ] **Step 1: Write the records.** CHANGELOG bullet: `Quicker buttons: the stamina notice has Drink a stamina potion, Attributes and stats always has Plan a build, and Save Prince Tavin has Read the story again.`

- [ ] **Step 2: Run the record checks**

Run: `node node_modules/vitest/vitest.mjs run tests/domain/patch.test.ts tests/domain/game-info-draft-preview.test.ts`
Expected: PASS.

- [ ] **Step 3: The gate, serialized.** Unit (all), `npm run typecheck`, browser dev on `stamina-notices potions sections planning raids paging menu-zoom inventory away-summary` specs, then `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build`, then the three changed specs with `PLAYWRIGHT_STATIC=true PLAYWRIGHT_STATIC_ROOT=.next/browser-test`. Logs to `../logs/quicker-buttons-20261211/gate/`. No SQL or Edge change, so `test:db` is not part of this task's gate (the release gate runs it).
Expected: all pass; production mode skips the routed cases, 0 failed.

- [ ] **Step 4: Commit** the docs as `docs: Quicker buttons built (2.0.3)`.
