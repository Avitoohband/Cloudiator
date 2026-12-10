# Wear and Cosmetics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (Avi: Claude builds, one final review).

**Goal:** Wear/Take off in the gift menu, a Cosmetics tab in Worn equipment and a Cosmetics chip in Inventory.

**Architecture:** Client only. One look catalog and one wear hook feed three surfaces; saves use the existing
`set-looks` command via `saveLooks`.

**Tech Stack:** Next.js client components, CSS modules, Vitest (`renderToStaticMarkup`), Playwright (private config).

**Spec:** `docs/superpowers/specs/2026-12-10-wear-and-cosmetics-design.md`

## Global Constraints

- Copy verbatim: `Wear`, `Take off`, `✓ Wearing`, `✓ Claimed`, `X is on.`, `X is off.`, `Claim it ›`, `Opens on day N`,
  `In the shop ›`, `In the Winter pass ›`, `More looks in the shop ›`, `N looks · looks use no bag slot`,
  `All your banners, pets and skins: My gladiator › Cosmetics ›`, `All looks: My gladiator › Cosmetics ›`,
  `Banners, pets and skins are in Cosmetics ›`, `No combat bonus · uses no bag slot`.
- Refusals keep today's texts (`ACTION_LIMIT_TEXT`, `DAILY_CHANGES_TEXT`, not-found, generic).
- 360px phone and 1280px desktop, no horizontal scroll; the fixture preview never sends (shows `LOOK_PREVIEW`).
- Browser runs serialized, never beside a build in this worktree.

## Review Focus

1. A refused save (daily limit) leaves the row/card unchanged and shows the refusal where the player pressed.
2. A look refunded while a menu is open: Wear answers not-found text; the card falls back to its source.
3. An older owner read without `looks.skin` (legacy server) still saves banner/pet (`looksCommand` legacy path).
4. Pass ended (no season): unowned pass rewards vanish; owned ones stay wearable.
5. Two surfaces open at once (gift menu over Inventory) agree after a save (both read the refreshed owner).

---

### Task 1: Look catalog

**Files:** Create `src/features/character/look-catalog.ts`; Test `tests/features/look-catalog.test.ts`.

**Produces:** `type LookKind = 'banner'|'pet'|'skin'`; `type LookEntry = { key: string; kind: LookKind; name: string;
choice: LooksChoice; owned: boolean; worn: boolean; source: LookSource }` with
`LookSource = { from: 'arena' } | { from: 'shop'; tab: ShopTab } | { from: 'pass'; day: number; state: 'claim'|'later'|'track' }`;
`lookCatalog(owner, pass: SeasonPass|null): LookEntry[]` (banners, pets, skins; within a kind sorted worn, owned,
pass claim, pass later/track, shop); `lookForReward(sku): string|null`; `takeOffChoice(kind)`; `lookByKey(entries, key)`.

- [ ] Tests: Oak banner owned + worn → `worn` true, choice `{ banner: 'oak-banner' }`; unowned pass rewards absent
  when `pass` null or phase `archived`/`grace`; present with state `claim` when the milestone is claimable, `later`
  when `claimedDays < requiredDays`, `track` otherwise; Arena banner only when owned; Frostbell Legionary is a pass
  entry while a pass shows, else a shop entry on `tabForSku`; `lookForReward('skin:frostbell-legionary')` →
  `'frostbell-legionary'`, title → null; order worn < owned < claim < later < shop.
- [ ] Run, watch fail; implement on `looksFor`; run, pass; commit.

### Task 2: Wear hook and New marks

**Files:** Create `src/features/character/useWearLook.ts`, `src/features/character/new-looks.ts`;
Test `tests/features/wear-look.test.ts`.

**Produces:** `useWearLook({ owner, send, preview }) → { wear(entry), takeOff(kind), busy, error, notice }`
(`notice` = `X is on.`/`X is off.` or `LOOK_PREVIEW`); pure `wearAttempt(previous, fresh)` and `looksRefusal(code)`;
`useNewLooks(gladiatorId, ownedKeys) → { fresh: ReadonlySet<string>; seen(): void }` over localStorage key
`cloudiator.looks-seen.<gladiatorId>` (first read stores all owned keys).

- [ ] Tests: `wearAttempt` reuses the operation id for the same choice and mints a new one for another;
  `looksRefusal` maps the four codes to today's texts; New store: first read → nothing fresh, a later owned key →
  fresh, `seen()` clears it and persists.
- [ ] Fail, implement (move logic out of `LooksBlock`), pass, commit.

### Task 3: Gift menu Wear

**Files:** Modify `SeasonPassCard.tsx` (RewardRow + SeasonPassDialog), `season-pass.module.css`,
`season-pass-text.ts`, `DailyRewardButton.tsx`, `CornerChip.tsx`, `CampShell.tsx`.
Test `tests/features/season-pass-wear.test.ts`, browser `tests/browser/season-pass.spec.ts`.

- [ ] `SeasonPassDialog` takes `wear?: { owner: OwnerState; send(command): Promise<FreeChangeResult<unknown>>; preview?: boolean }`;
  the shell passes `saveLooks(command, gateway.command, refreshLook)`. Rows: claimed + owned + not worn → `✓ Claimed`
  and `Wear` (`aria-label="Wear, <name>"`); worn → `✓ Wearing` and `Take off`; title → `✓ Claimed`. One status line
  and the "All your banners…" link (`onLooks`) under the list. New mark beside a fresh reward's name.
- [ ] Unit: rows render per state; browser: claim Oak banner → Wear → `✓ Wearing` → Take off, desktop and mobile.

### Task 4: Cosmetics tab

**Files:** Create `src/features/character/CosmeticsTab.tsx` + `.module.css`; modify `WornEquipment.tsx`,
`CharacterPanel.tsx`, `CampShell.tsx`; delete `LooksBlock.tsx`/css after migrating its tests
(`paid-looks`, `skins`, `season-pass-review` unit; `paid-looks`, `skins`, `payments-ui-review` browser).

- [ ] Worn equipment heading row gains a `tablist` "Worn equipment" (Gear, Cosmetics with a New dot). Gear: today's
  content and the "Banners, pets and skins are in Cosmetics ›" line where Looks was. Cosmetics: slots Skin/Banner/Pet,
  chips All · Banners · Pets · Skins (`role=group aria-label="Show"`), groups with cards and actions per catalog
  source, status/alert line, foot "Looks give no combat bonus." and the Showoff button. Hidden heading keeps
  `data-looks-heading`. Leaving Cosmetics calls `seen()`.
- [ ] `openLooks` (gift menu link, coupon line, crossovers) opens the Cosmetics tab: CampShell bumps a
  `cosmeticsRequest` passed down; WornEquipment switches tab and focuses the heading.
- [ ] Pass rewards' "Claim it ›"/"In the Winter pass ›" call `openPass` (CampShell `openSeasonGift`).

### Task 5: Inventory Cosmetics chip

**Files:** Create `src/features/inventory/InventoryLooks.tsx` (tiles + LookCard); modify `InventoryPanel.tsx`,
`inventory.module.css` if needed, `CampShell.tsx` (`sendLooks` prop). Test unit + browser `tests/browser/inventory.spec.ts`.

- [ ] Chip `Cosmetics` after Potions (dot while fresh). In Cosmetics: tiles for owned looks (not the Normal look),
  fresh first then banner, pet, skin; Worn/New marks; dashed shop tile (`openShop('featured')`); count line; search
  filters by name; no pager. Card per the spec copy, phone card with × like items. Leaving the chip calls `seen()`.

### Task 6: Records and checks

- [ ] CHANGELOG 2.0.3 Built bullet; Wiki pending text (My gladiator › Cosmetics, Inventory chip); Future Updates
  entry stays until release. Desktop + 360px screenshots for Avi; focused unit + browser specs; final review.
