# Sell Shows Account-Bound Gear Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marketplace › Sell lists the player's account-bound equipment after the listable gear, greyed with a lock, with a hover hint and a "Can't be listed" card.

**Architecture:** Client only. `market-text.ts` gains the bound-piece selection and its copy; `SellForm` in `MarketPanel.tsx` renders the bound tiles as a second group of the same radiogroup and swaps the price box for a locked box when a bound tile is chosen. No database, Edge or contract change: the owner read already carries every item's `binding`, and the database already refuses a bound listing.

**Tech Stack:** React 19 / Next.js 16 client, CSS modules, Vitest (`tests/domain`), Playwright (`tests/browser`, desktop and mobile projects).

**Spec:** `docs/superpowers/specs/2026-12-10-sell-bound-gear-design.md` (mockup https://claude.ai/artifact/9DJFG69GbB9bWYz566x5GU).

## Global Constraints

- Bound pieces: equipment in `CATALOG_V2.items` (v1 and v2 gear), `binding === 'bound'`, not renown gear (catalog `renownPrice !== null` or `origin === 'renown'`), `quantity === 1`. Salvage, potions and cosmetics never show. Worn pieces show, marked Worn.
- Listable gear first, then bound; sort, direction, search and the All / Weapons / Armor chips apply inside each group.
- A bound tile never reaches a price field, List for sale or any command.
- Copy (straight apostrophes, as the codebase writes them):
  - hint: **Account-bound:** can't be listed. — plus " Worn." when worn
  - tile label: `<name>, level <tier>, <rarity>, account-bound, can't be listed` + `, worn` when worn + `, <n> owned` for a stack
  - grade line: `Level <tier> · <rarity> · Account-bound` + ` · Worn` when worn
  - box heading: `Can't be listed`
  - box text: `Account-bound gear from dungeons, raids and The Deep stays on your account. It can't be listed or sold to NPCs.`
  - box action line, not worn: `Wear it, or salvage it for <n> salvage, in Inventory.` (`salvageYield` of the piece; without a yield: `Wear it, or salvage it, in Inventory.`)
  - box action line, worn: `You are wearing it. Take it off before you salvage it.` (Ruling 1)
  - tile line with at least one bound tile shown: `<tiles> tile(s) · <listable tiles> can be listed`; with none, today's `<n> tile(s) · free, tradable equipment only` (Ruling 2)
  - footer: `Not offered: equipped or reserved items, renown gear, salvage. Account-bound gear shows greyed: it can't be listed.`
- Greyed look: icon at grayscale .9, brightness .62, opacity .7; a lock badge in the bottom-right corner; the chosen ring stays gold and fully visible.

**Rulings (made while planning, against the approved spec):**
1. The spec's worn copy said "You are wearing it. Wear it, or salvage it for N salvage, in Inventory." Gear being worn can't be salvaged (the Wiki: "Salvage on the Inventory card of unused gear"), so the worn line tells the truth instead. Cost if wrong: one sentence differs from the mockup; Avi sees it in the final report.
2. The spec's tile line "8 tiles · 4 can be listed" is used only when bound tiles are shown; a player with no bound gear keeps today's line (existing test at `tests/browser/market.spec.ts:651`). Cost if wrong: low-level players see the old line.

## Review Focus

1. A Weapons or Armor chip with v2 gear: `matchesItemFilter` reads `CATALOG_V1.items`, so a Chainward Blade has no slot and vanishes under Weapons. Expected: v2 weapons under Weapons, v2 armor under Armor (Task 1 test).
2. Only bound pieces owned, nothing listable: today's early "Nothing to list right now" return would hide them. Expected: the grid with the greyed pieces (Task 2 browser test).
3. Keyboard: arrow keys and Home/End move across the listable and bound tiles as one radiogroup; choosing a bound tile by keys shows the locked card and no price field (Task 2 browser test).
4. A chosen listable tile, then a search that hides it while a bound tile stays: the card must not keep a price box for a hidden piece or show the locked box for the wrong piece (existing `tile` lookup by key over `shown`; Task 2 test types a query matching only the bound blade).
5. Two identical unworn bound pieces stack as one tile with ×2 and ", 2 owned"; a worn one stays its own tile (`isStackable`), so a worn and an unworn Chainward Blade are two tiles (Task 1 test on `boundSellItems` order plus Task 2 count).

---

### Task 1: Bound pieces and their copy (`market-text.ts`)

**Files:**
- Modify: `src/features/market/market-text.ts` (near `listableItems`, `matchesItemFilter`, `NOT_OFFERED_TEXT`)
- Test: `tests/domain/market-panel.test.ts`

**Interfaces:**
- Produces:
  - `boundSellItems(owner: OwnerState): ItemInstance[]` — the bound pieces, in inventory order.
  - `isWorn(owner: OwnerState, item: ItemInstance): boolean` — the piece is in `owner.currentBuild.equipment`.
  - `boundHint(worn: boolean): string` — `"can't be listed."` / `"can't be listed. Worn."` (the UI bolds "Account-bound:" before it).
  - `boundTileLabel(item: ItemInstance, worn: boolean, owned: number): string`
  - `boundGrade(item: ItemInstance, worn: boolean): string`
  - `BOUND_HEADING = "Can't be listed"`, `BOUND_TEXT` (the box text above), `boundAction(item: ItemInstance, worn: boolean): string`
  - `sellTilesLine(tiles: number, listable: number, bound: number): string`
  - `NOT_OFFERED_TEXT` with the new footer copy.
  - `matchesItemFilter` reads `CATALOG_V2.items` (v1 entries included).

- [ ] **Step 1: Write the failing tests** in `tests/domain/market-panel.test.ts`, a new `describe('account-bound pieces on the Sell tab (idea 182)')`:

```ts
it('lists bound equipment, worn too, but never renown, salvage, potions or tradable gear', () => {
  const owner: OwnerState = structuredClone(ownerFixture);
  const v2 = (id: string, key: string): ItemInstance => ({ ...itemFixture(CATALOG_V2.items[id]), id: key, catalogVersion: 'v2', origin: 'dungeon', binding: 'bound' });
  owner.inventory = [
    item('axe:5:common', 'free-axe'),
    item('sword:1:renown', 'renown-sword'),
    item('light-armor:1:common', 'bound-armor', { binding: 'bound' }),
    v2('chainward-blade:27:rare', 'worn-blade'),
    v2('sunbreak-blade:30:uncommon', 'sun-blade'),
    { ...item('axe:1:common', 'salvage'), catalogId: 'salvage', quantity: 12 },
  ];
  owner.currentBuild.equipment.weapon = 'worn-blade';
  expect(boundSellItems(owner).map(i => i.id)).toEqual(['bound-armor', 'worn-blade', 'sun-blade']);
  expect(isWorn(owner, owner.inventory[3])).toBe(true);
  expect(isWorn(owner, owner.inventory[4])).toBe(false);
  expect(listableItems(owner).map(i => i.id)).toEqual(['free-axe']);
});
it('files v2 gear under Weapons and Armor', () => {
  expect(matchesItemFilter('chainward-blade:27:rare', 'Weapons')).toBe(true);
  expect(matchesItemFilter('chainward-plate:27:common', 'Armor')).toBe(true);
  expect(matchesItemFilter('chainward-plate:27:common', 'Weapons')).toBe(false);
});
it('says why a bound piece cannot be listed', () => {
  const blade = { ...itemFixture(CATALOG_V2.items['chainward-blade:27:rare']), id: 'b', catalogVersion: 'v2', binding: 'bound' as const };
  expect(boundHint(false)).toBe("can't be listed.");
  expect(boundHint(true)).toBe("can't be listed. Worn.");
  expect(boundTileLabel(blade, true, 1)).toBe("Chainward Blade, level 27, rare, account-bound, can't be listed, worn");
  expect(boundTileLabel(blade, false, 2)).toBe("Chainward Blade, level 27, rare, account-bound, can't be listed, 2 owned");
  expect(boundGrade(blade, true)).toBe('Level 27 · rare · Account-bound · Worn');
  expect(BOUND_HEADING).toBe("Can't be listed");
  expect(BOUND_TEXT).toBe("Account-bound gear from dungeons, raids and The Deep stays on your account. It can't be listed or sold to NPCs.");
  expect(boundAction(blade, false)).toBe(`Wear it, or salvage it for ${salvageYield(blade)} salvage, in Inventory.`);
  expect(boundAction(blade, true)).toBe('You are wearing it. Take it off before you salvage it.');
  expect(sellTilesLine(8, 4, 4)).toBe('8 tiles · 4 can be listed');
  expect(sellTilesLine(1, 0, 1)).toBe('1 tile · 0 can be listed');
  expect(sellTilesLine(2, 2, 0)).toBe('2 tiles · free, tradable equipment only');
  expect(NOT_OFFERED_TEXT).toBe("Not offered: equipped or reserved items, renown gear, salvage. Account-bound gear shows greyed: it can't be listed.");
});
```

(Import `CATALOG_V2` from `@domain/catalog-v2` and `salvageYield` from `@domain/forge`.)

- [ ] **Step 2: Run to verify they fail**

Run: `node node_modules/vitest/vitest.mjs run tests/domain/market-panel.test.ts`
Expected: FAIL — `boundSellItems` (and the other new names) not exported; the v2 Weapons filter returns false.

- [ ] **Step 3: Implement** the Interfaces block in `market-text.ts`. `boundSellItems` filters `owner.inventory` by the Global Constraints rule (look the entry up with `catalogItem(item.catalogVersion, item.catalogId)` from `@domain/catalog`, or `CATALOG_V2.items[item.catalogId]`; skip salvage, potions and entries without a slot). `boundAction` uses `salvageYield`. Update the `listableItems` doc comment only if needed; its behaviour does not change. `matchesItemFilter` switches to `CATALOG_V2.items`.

- [ ] **Step 4: Run to verify they pass, and the file's other tests too**

Run: `node node_modules/vitest/vitest.mjs run tests/domain/market-panel.test.ts`
Expected: PASS, all tests in the file.

- [ ] **Step 5: Commit**

```bash
git add src/features/market/market-text.ts tests/domain/market-panel.test.ts
git commit -m "feat(market): account-bound pieces and their Sell copy (idea 182)"
```

### Task 2: Greyed bound tiles and the locked card (`SellForm`)

**Files:**
- Modify: `src/features/market/MarketPanel.tsx` (`SellForm`, about lines 339-460)
- Modify: `src/features/market/MarketPanel.module.css` (bound tile, lock badge, hint, locked box)
- Test: `tests/browser/market.spec.ts` (the existing Sell grid test's footer line, and a new test)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: tiles with `data-bound="true"` (greyed), each with a lock badge (`aria-hidden`) and a hint element (`role="tooltip"`, shown on hover and on `:focus-visible`); the details region's locked box has `data-testid="bound-box"`.

- [ ] **Step 1: Write the failing browser test** after "lists from a tile grid of the free, tradable pieces…":

```ts
test('shows account-bound pieces greyed after the listable ones, with why they cannot be listed (idea 182)', { tag: '@render' }, async ({ page, context }, info) => {
  const flow = await marketFlow(context, { level: 30 });
  const v2 = (id: string): ItemInstance => ({ ...itemFixture(CATALOG_V2.items[id]), id: randomUUID(), catalogVersion: 'v2', origin: 'dungeon', binding: 'bound' });
  const worn = v2('chainward-blade:27:rare'), sun = v2('sunbreak-blade:30:uncommon'), plate = v2('chainward-plate:27:common');
  flow.state.inventory.push(worn, sun, plate);
  flow.state.currentBuild.equipment.weapon = worn.id;
  flow.live.setOwner(flow.state);
  const market = await openMarket(page);
  await market.getByRole('tab', { name: 'Sell', exact: true }).click();
  const sell = market.getByRole('tabpanel', { name: 'Sell' });
  const grid = sell.getByRole('radiogroup', { name: 'Item to list' });
  await expect(grid.getByRole('radio')).toHaveCount(4);
  // Listable first, then the bound pieces (newest first inside each group).
  await expect(grid.getByRole('radio').first()).toHaveAccessibleName('Axe, level 5, common');
  await expect(grid.locator('[data-bound="true"]')).toHaveCount(3);
  await expect(sell).toContainText('4 tiles · 1 can be listed');
  await expect(sell).toContainText("Not offered: equipped or reserved items, renown gear, salvage. Account-bound gear shows greyed: it can't be listed.");
  const blade = grid.getByRole('radio', { name: "Chainward Blade, level 27, rare, account-bound, can't be listed, worn", exact: true });
  // The hint sits inside the tile (a button's children are not in the accessibility tree), so it is found by its role attribute.
  await blade.hover();
  await expect(blade.locator('[role="tooltip"]')).toBeVisible();
  await expect(blade.locator('[role="tooltip"]')).toHaveText("Account-bound: can't be listed. Worn.");
  await blade.click();
  const box = sell.getByTestId('bound-box');
  await expect(box).toContainText("Can't be listed");
  await expect(box).toContainText("Account-bound gear from dungeons, raids and The Deep stays on your account. It can't be listed or sold to NPCs.");
  await expect(box).toContainText('You are wearing it. Take it off before you salvage it.');
  await expect(sell).toContainText('Level 27 · rare · Account-bound · Worn');
  await expect(sell.getByLabel('Price in gold')).toHaveCount(0);
  await expect(sell.getByRole('button', { name: 'List for sale' })).toHaveCount(0);
  // Keys move across both groups: Home reaches the listable Axe and its price box, End the last bound piece and its locked box.
  await page.keyboard.press('Home');
  await expect(grid.getByRole('radio').first()).toBeFocused();
  await expect(sell.getByLabel('Price in gold')).toBeVisible();
  await page.keyboard.press('End');
  await expect(grid.getByRole('radio').last()).toHaveAttribute('aria-checked', 'true');
  await expect(box).toBeVisible();
  await expect(sell.getByLabel('Price in gold')).toHaveCount(0);
  // A piece that is not worn says how to wear or salvage it.
  await grid.getByRole('radio', { name: "Sunbreak Blade, level 30, uncommon, account-bound, can't be listed", exact: true }).click();
  await expect(box).toContainText('Wear it, or salvage it for');
  // Chips and search act inside each group.
  await sell.getByRole('group', { name: 'Item filters' }).getByRole('button', { name: 'Armor' }).click();
  await expect(grid.getByRole('radio')).toHaveCount(1);
  await sell.getByRole('group', { name: 'Item filters' }).getByRole('button', { name: 'All' }).click();
  await sell.getByLabel('Search your items').fill('sunbreak');
  await expect(grid.getByRole('radio')).toHaveCount(1);
  expect(flow.commands).toEqual([]);
  await a11yShot(page, info, 'sell-bound');
});

test('with only account-bound gear, Sell shows it greyed instead of "Nothing to list" (idea 182)', async ({ page, context }) => {
  const flow = await marketFlow(context, { level: 30 });
  flow.state.inventory = flow.state.inventory.filter(i => i.binding === 'bound' || i.reservation !== null);
  flow.state.inventory.push({ ...itemFixture(CATALOG_V2.items['sunbreak-blade:30:uncommon']), id: randomUUID(), catalogVersion: 'v2', origin: 'dungeon', binding: 'bound' });
  flow.live.setOwner(flow.state);
  const market = await openMarket(page);
  await market.getByRole('tab', { name: 'Sell', exact: true }).click();
  const sell = market.getByRole('tabpanel', { name: 'Sell' });
  await expect(sell).not.toContainText('Nothing to list right now');
  await expect(sell.getByRole('radio')).toHaveCount(1);
  await expect(sell).toContainText('1 tile · 0 can be listed');
});
```

Also change line 653's expectation to the new footer copy. Import `CATALOG_V2` from `../../supabase/functions/_shared/domain/catalog-v2`. Check `a11yShot`'s use in the file for its exact signature before relying on it; drop that line if it does not fit.

- [ ] **Step 2: Run to verify they fail**

Run: `node node_modules/@playwright/test/cli.js test --config node_modules/.cache/pw-design-tcp.config.mjs tests/browser/market.spec.ts --reporter=line`
Expected: the two new tests FAIL (4 radios expected, 1 found; "Nothing to list right now" shown) and the footer assertion at line 653 FAILS; every other market test passes.

- [ ] **Step 3: Implement** in `SellForm`:
  - `bound = boundSellItems(owner)`, `boundTiles = groupStacks(bound, item => isStackable(owner, item))`; `shown` = the listable tiles' query result followed by the bound tiles' query result (same filter, query, sort and direction); `hiddenBy` considers both groups.
  - The "Nothing to list right now" return only when both `items` and `bound` are empty.
  - A bound tile: the same `inventory.tile` radio with `data-bound="true"`, `aria-label` from `boundTileLabel`, the lock badge and the hint (`<b>Account-bound:</b> ` + `boundHint`).
  - The card for a bound piece: icon, name, `boundGrade`, `ItemStats`, then the locked box (`data-testid="bound-box"`, `h4` `BOUND_HEADING`, `BOUND_TEXT`, `boundAction`) and no price field or button.
  - The tile line: `MatchCount` while searching as today; otherwise `sellTilesLine(shown.length, listableShown, boundShown)`.
  - CSS in `MarketPanel.module.css`: the greyed icon, the lock badge, the hint (hidden until `:hover` or `:focus-visible`, above the tile, not clipped by the grid's scroll box: place it inside the tile and let `gridScroll` keep its overflow, or flip it below for the first row; check both rows in the screenshot), the locked box in the card's colours (`#17161b`, border `#3c3a44`, heading `#c7c0d6`).

- [ ] **Step 4: Run to verify they pass**

Run: `node node_modules/@playwright/test/cli.js test --config node_modules/.cache/pw-design-tcp.config.mjs tests/browser/market.spec.ts --reporter=line`
Expected: PASS, desktop and mobile. Look at the `sell-bound` screenshot on both projects: greyed tiles with the lock, the gold ring on the chosen bound tile, the hint fully visible.

- [ ] **Step 5: Run the unit suite and the type check**

Run: `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json && node node_modules/vitest/vitest.mjs run`
Expected: no type errors; every unit test passes.

- [ ] **Step 6: Commit**

```bash
git add src/features/market/MarketPanel.tsx src/features/market/MarketPanel.module.css tests/browser/market.spec.ts
git commit -m "feat(market): Sell shows account-bound gear greyed with why (idea 182)"
```
