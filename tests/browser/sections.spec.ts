import { expect, test, type Locator, type Page } from './fixtures';
import { noHorizontalScroll } from './a11y-helpers';
import { closeMenu, cornerChip, openMenu, quietArrivals } from './shell-helpers';
import { openSection, sectionBar, sectionStrip, sectionTab, shownSection } from './section-helpers';
import { emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { ownerFixture } from '../fixtures/domain';

// Patch 1.9 Task 33 (menus with Back and Next, the approved paged-menus mockup): My gladiator opens as five named sections and Inventory and
// shops as three; the strip under the title is the section navigation (2.0.4 part 3: its heading, ‹ 3 / 8 ›, its tabs, ← and →), and a
// section with no paged list of its own also has the bottom bar "‹ Level and stamina · 3 of 5 · Worn equipment ›". The inventory grid and the
// shop grid page whole rows: 24 tiles on a desktop panel (six columns), 15 on a phone (five). The fixture preview's demo bag holds 16 tiles.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
// 2.0.3: Potions after Level and stamina (the approved Potions place mockup). 2.0.4 part 3: Cosmetics and Plan a build after Worn equipment,
// so eight sections; the tabs show short words where the name is long.
const SECTIONS = ['Overview', 'Level and stamina', 'Potions', 'Attributes and stats', 'Worn equipment', 'Cosmetics', 'Plan a build', 'History'];
const SHORT = ['Overview', 'Level', 'Potions', 'Stats', 'Worn', 'Cosmetics', 'Build', 'History'];

async function openCamp(page: Page) {
  await quietArrivals(page.context());
  await page.goto('/game/?mode=fixture&bag=demo');
}
/** The strip's section tabs (2.0.4 part 3: they replaced its circles). */
const tabs = (menu: Locator) => sectionStrip(menu).getByRole('tab');
/**
 * Whether the tab named `name` is wholly inside its tab row's box (and the row inside the menu's body). Task 2 fix round 1: read it without
 * clicking, hovering or focusing the tab first, since Playwright's scroll before an action would bring the tab into view by itself.
 */
const tabInsideRow = (menu: Locator, name: string) => sectionTab(menu, name).evaluate(tab => {
  const row = tab.closest('[role="tablist"]')!.getBoundingClientRect(), box = tab.getBoundingClientRect();
  const body = tab.closest('[data-testid="menu-body"]')!.getBoundingClientRect();
  return box.left >= row.left - 0.5 && box.right <= row.right + 0.5 && row.left >= body.left - 0.5 && row.right <= body.right + 0.5;
});
const pages = (menu: Locator) => menu.getByRole('navigation', { name: 'Pages', exact: true });
/** The page label ("Page 2 of 3"). */
const pageLabel = (menu: Locator) => pages(menu).locator('b').first();
/** The cells of the page shown in a grid: its tiles and its free (empty) cells. */
const gridCells = (grid: Locator) => grid.locator(':scope > *');
/** Tiles a page holds on this layout: 24 in six columns (desktop), 15 in five (the phone's sheet). */
const pageSize = (page: Page) => page.evaluate(() => (matchMedia('(hover: none), (max-width: 480px)').matches ? 15 : 24));

test.describe('named sections and paged grids (fixture preview)', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');

  test('My gladiator opens as eight sections; the strip, its tabs, the bottom bar and ← → move between them, each control in its section', async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openMenu(page, 'My gladiator');
    const strip = sectionStrip(menu), bar = sectionBar(menu);
    await expect(shownSection(menu)).toHaveText('Overview');
    await expect(tabs(menu)).toHaveCount(8);
    for (const [n, name] of SECTIONS.entries()) await expect(tabs(menu).nth(n)).toHaveAccessibleName(name);
    await expect(tabs(menu)).toHaveText(SHORT);
    await expect(tabs(menu).first()).toHaveAttribute('aria-selected', 'true');
    await expect(strip).toContainText('1 / 8');
    // The Overview: the name, the Title button, the class, the activity, gold and renown with the gold laurel (fix 3).
    await expect(menu.getByRole('heading', { name: 'Aster', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: /^Title/ })).toBeVisible();
    const renown = menu.locator('dt').filter({ hasText: 'Renown' });
    await expect(renown.locator('[data-currency-icon="renown"]')).toBeVisible();
    await expect(bar).toContainText('1 of 8');
    await expect(bar.getByRole('button', { name: 'Previous section', exact: true })).toHaveAttribute('aria-disabled', 'true');
    // The bottom bar's Next: Level and stamina (the stamina and the XP bar); the strip's status says the section.
    await bar.getByRole('button', { name: 'Next section: Level and stamina', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Level and stamina');
    await expect(strip.getByRole('status')).toHaveText('Level and stamina, section 2 of 8');
    await expect(menu.getByRole('heading', { name: 'Aster', exact: true })).toBeHidden();
    await expect(menu.getByRole('progressbar', { name: 'Stamina', exact: true })).toBeVisible();
    await expect(menu.getByRole('progressbar', { name: 'Experience', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Stamina', exact: true })).toBeVisible();
    // 2.0.3: the bottom bar's Next: Potions, the stamina and health potions and the switch (which the preview cannot change).
    await bar.getByRole('button', { name: 'Next section: Potions', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Potions');
    await expect(bar).toContainText('3 of 8');
    await expect(menu.getByText('Your potions in one place. Your gladiator can drink both kinds by itself.', { exact: true })).toBeVisible();
    await expect(menu.getByRole('switch', { name: /^Drink one by itself before an activity/ })).toBeDisabled();
    await expect(menu.getByRole('switch', { name: /^Drink one by itself in a fight/ })).toBeDisabled();
    await expect(menu.getByText('This preview cannot change it.', { exact: true })).toHaveCount(2);
    // The strip's next: Attributes and stats, with the attribute and stat help and ⚔ Practice fight. (2.0.4 part 3: a phone's strip has its
    // small ‹ › too.)
    await strip.getByRole('button', { name: 'Next section: Attributes and stats', exact: true }).click();
    await expect(strip).toContainText('4 / 8');
    await expect(shownSection(menu)).toHaveText('Attributes and stats');
    await expect(bar).toContainText('4 of 8');
    await expect(menu.getByRole('region', { name: 'Attributes', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Strength', exact: true })).toBeVisible();
    const practice = menu.getByRole('button', { name: /Practice fight/ });
    await expect(practice).toBeVisible();
    // → with the focus in the panel (not in a control that keeps the arrows) moves a section; the focus left in the hidden section goes to
    // the panel (as the shell's focus rescue does), and the strip says the section.
    await practice.focus();
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Worn equipment');
    await expect(menu).toBeFocused();
    await expect(strip.getByRole('status')).toHaveText('Worn equipment, section 5 of 8');
    await expect(menu.getByRole('region', { name: 'Worn equipment', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: /^Feet:/ })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(shownSection(menu)).toHaveText('Attributes and stats');
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Worn equipment');
    // 2.0.4 part 3: then Cosmetics (the looks, its own section now) and Plan a build (the planner, which the preview cannot use).
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Cosmetics');
    await expect(strip.getByRole('status')).toHaveText('Cosmetics, section 6 of 8');
    await expect(menu.getByRole('region', { name: 'Cosmetics', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Plan a build');
    await expect(bar).toContainText('7 of 8');
    await expect(menu.getByText('This preview cannot change the build.', { exact: true })).toBeVisible();
    // A tab: History, with the gladiator's own history and no section bar (its list pages with its own bar).
    await tabs(menu).nth(7).click();
    await expect(shownSection(menu)).toHaveText('History');
    await expect(tabs(menu).nth(7)).toHaveAttribute('aria-selected', 'true');
    await expect(menu.getByRole('heading', { name: 'My history', exact: true })).toBeVisible();
    await expect(menu.getByRole('group', { name: 'Show history', exact: true })).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect(strip.getByRole('button', { name: 'Next section', exact: true })).toHaveAttribute('aria-disabled', 'true');
    expect(await noHorizontalScroll(page)).toBe(true);
    // The menu reopens on the last section seen in this visit; a reload starts at the Overview.
    await closeMenu(page);
    const again = await openMenu(page, 'My gladiator');
    await expect(shownSection(again)).toHaveText('History');
    await page.reload();
    const reloaded = await openMenu(page, 'My gladiator');
    await expect(shownSection(reloaded)).toHaveText('Overview');
  });

  test('My gladiator’s Renown wears the gold laurel of the shops, the cards and the corner chip (fix 3)', async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openMenu(page, 'My gladiator');
    const renown = menu.locator('dt').filter({ hasText: 'Renown' });
    await expect(renown).toBeVisible();
    // The same atlas frame as the corner chip's laurel, decorative: the term still reads "Renown".
    const laurel = renown.locator('[data-currency-icon="renown"]');
    await expect(laurel).toBeVisible();
    await expect(laurel).toHaveAttribute('aria-hidden', 'true');
    await expect(renown).toHaveText('Renown');
    const chipLaurel = page.getByTestId('corner-chip').locator('[data-currency-icon="renown"]').first();
    expect(await laurel.evaluate(element => getComputedStyle(element).backgroundImage)).toBe(await chipLaurel.evaluate(element => getComputedStyle(element).backgroundImage));
    // Gold keeps its word only, as before.
    await expect(menu.locator('dt').filter({ hasText: 'Gold' }).locator('[data-currency-icon]')).toHaveCount(0);
  });

  test('the arrow keys in the Worn equipment picker stay in its grid and never move the section', async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    await menu.getByRole('button', { name: /^Feet:/ }).click();
    const dialog = menu.getByRole('dialog', { name: 'Change Feet', exact: true });
    const tiles = dialog.locator('[data-tile]');
    await expect(tiles.first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(tiles.first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(tiles.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(tiles.last()).toBeFocused();
    await expect(shownSection(menu)).toHaveText('Worn equipment');
  });

  test('Inventory and shops opens on Inventory; tiles page in whole rows, padding the last row; the arrow keys stay in the grid', async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openMenu(page, 'Inventory and shops');
    await expect(shownSection(menu)).toHaveText('Inventory');
    // 2.0: Inventory, Shops, Forge and the Supporter shop, which always ends the strip.
    await expect(sectionTab(menu, 'Forge')).toHaveCount(1);
    await expect(tabs(menu)).toHaveCount(4);
    await expect(tabs(menu).last()).toHaveAccessibleName('Supporter shop');
    // 2.0.4 part 3: the small ‹ › on every layout, a phone's too.
    await expect(sectionStrip(menu).getByRole('button', { name: 'Next section: Shops', exact: true })).toBeVisible();
    // A section with a paged grid: its bottom bar is the grid's, never the section bar.
    await expect(sectionBar(menu)).toHaveCount(0);
    const size = await pageSize(page);
    const grid = menu.getByTestId('inventory-grid');
    // The two potion stacks add two tiles: one desktop page, two phone pages. Only the last row is padded with free slots.
    await expect(grid.getByRole('button')).toHaveCount(Math.min(size, 16));
    await expect(gridCells(grid)).toHaveCount(size === 24 ? 18 : 15);
    await expect(pages(menu)).toHaveCount(size === 24 ? 0 : 1);
    if (size === 15) {
      await pages(menu).getByRole('button', { name: 'Next page', exact: true }).click();
      await expect(grid.getByRole('button')).toHaveCount(1);
      await expect(gridCells(grid)).toHaveCount(5);
      await pages(menu).getByRole('button', { name: 'Go to page 1', exact: true }).click();
    }
    await expect(menu.getByText('21 / 60 slots', { exact: true })).toBeVisible();
    const columns = await grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(size === 24 ? 6 : 5);
    // ← and → on a tile stay with the grid; on a filter chip they move the section.
    await grid.getByRole('button').first().focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await expect(shownSection(menu)).toHaveText('Inventory');
    await menu.getByRole('group', { name: 'Inventory filters', exact: true }).getByRole('button', { name: 'All', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Shops');
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.4 part 3 (design Decision 3, the menus mockup's phone page head): on a phone the strip is the section's name with ‹ 4 / 8 › beside
  // it, then one row of 44 px tabs, as compact as that allows. Ruling: the tab row is taller than the 2.0.3 circles' row, so on the
  // 360 × 780 sheet Attributes and stats keeps everything through ⚔ Practice fight above the bar unscrolled, and the note under it scrolls.
  test('a phone’s section strip: the name and ‹ n / 8 › on one row, the tabs in one row under them; Practice fight shows above the bar on the 360 × 780 sheet', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Attributes and stats');
    const strip = sectionStrip(menu);
    await expect(strip.getByRole('button', { name: /^(Previous|Next) section/ })).toHaveCount(2);
    await expect(strip).toContainText('4 / 8');
    await expect(sectionBar(menu).getByRole('button', { name: 'Previous section: Potions', exact: true })).toBeVisible();
    await expect(sectionBar(menu).getByRole('button', { name: 'Next section: Worn equipment', exact: true })).toBeVisible();
    const middle = async (locator: Locator) => { const box = (await locator.boundingBox())!; return box.y + box.height / 2; };
    // The name and the arrows share a row; the tabs are one row under it.
    const name = (await shownSection(menu).boundingBox())!, next = strip.getByRole('button', { name: /^Next section/ });
    expect(Math.abs((await middle(next)) - (name.y + name.height / 2))).toBeLessThan(4);
    const row = await middle(tabs(menu).first());
    for (const n of [1, 2, 3]) expect(Math.abs((await middle(tabs(menu).nth(n))) - row)).toBeLessThan(2);
    expect((await next.boundingBox())!.y + (await next.boundingBox())!.height).toBeLessThanOrEqual((await tabs(menu).first().boundingBox())!.y);
    // paging.module.css: a 44 px heading row, a 6 px gap, the 44 px tabs in their well (3 px padding, 1 px border).
    expect((await strip.boundingBox())!.height).toBeLessThanOrEqual(44 + 6 + 44 + 8 + 0.5);
    // Attributes, Stats and Practice fight above the bottom bar, the body unscrolled.
    const body = menu.getByTestId('menu-body'), practice = menu.getByRole('button', { name: /Practice fight/ });
    expect(await body.evaluate(element => element.scrollTop)).toBe(0);
    expect((await practice.boundingBox())!.y + (await practice.boundingBox())!.height).toBeLessThanOrEqual((await sectionBar(menu).boundingBox())!.y);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // Task 33 fix round 2 (re-review I-1, the coordinator's rulings), 2.0.4 part 3: on a phone every control in the strip is a 44 px target (the
  // ‹ › and each tab, its accessible name the full section name), the tabs sit in one row in order, and the name ellipsizes only when it does
  // not fit: at 360 px "Worn equipment" and "Level and stamina" show at least eight characters, at 320 px the first word.
  for (const width of [320, 359, 360]) test(`on a phone the strip’s ‹ › and eight tabs are 44 px targets under a readable section name (${width} × 780)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Attributes and stats');
    const strip = sectionStrip(menu);
    await expect(tabs(menu)).toHaveCount(8);
    for (const arrow of await strip.getByRole('button', { name: /^(Previous|Next) section/ }).all()) {
      const box = (await arrow.boundingBox())!;
      expect(Math.min(box.width, box.height), await arrow.getAttribute('aria-label') ?? '').toBeGreaterThanOrEqual(44);
    }
    const boxes = await tabs(menu).evaluateAll(list => list.map(tab => { const r = tab.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }));
    for (const [n, box] of boxes.entries()) {
      expect(box.width, SECTIONS[n]).toBeGreaterThanOrEqual(44);
      expect(box.height, SECTIONS[n]).toBeGreaterThanOrEqual(44);
    }
    // The tabs, left to right, none over another, in one row under the name.
    for (let n = 1; n < boxes.length; n++) expect(boxes[n].x).toBeGreaterThanOrEqual(boxes[n - 1].x + boxes[n - 1].width - 0.5);
    const middles = boxes.map(box => box.y + box.height / 2);
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(2);
    const name = (await shownSection(menu).boundingBox())!;
    expect(name.y + name.height).toBeLessThanOrEqual(boxes[0].y);
    // paging.module.css on phones: a 44 px heading row, a 6 px gap, the 44 px tabs in their well (3 px padding, 1 px border).
    expect((await strip.boundingBox())!.height).toBeLessThanOrEqual(44 + 6 + 44 + 8 + 0.5);
    expect(await shownSection(menu).evaluate(element => getComputedStyle(element).textOverflow)).toBe('ellipsis');
    expect(await noHorizontalScroll(page)).toBe(true);
    // At 320 px the ellipsis must leave the first word readable. The Task 33 eight-character check remains at 359/360 px.
    for (const section of ['Worn equipment', 'Level and stamina']) {
      await sectionTab(menu, section).click();
      await expect(shownSection(menu)).toHaveText(section);
      const room = await shownSection(menu).evaluate((element, width) => {
        const style = getComputedStyle(element), context = document.createElement('canvas').getContext('2d')!;
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const text = element.textContent ?? '';
        const firstWord = text.trim().split(/\s+/)[0];
        const prefix = width === 320 ? firstWord : text.slice(0, 8);
        return { shown: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), needed: context.measureText(`${prefix}…`).width };
      }, width);
      expect(room.shown, `${section}: ${JSON.stringify(room)}`).toBeGreaterThanOrEqual(room.needed);
    }
  });

  // 2.0.3: Potions sits between two long names, so on a phone Back and Next both ellipsize and leave "3 of 8" its own room between them.
  for (const width of [320, 360]) test(`on a phone the bottom bar's "3 of 8" stays clear of Back and Next between two long names (${width} × 780)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    const bar = sectionBar(menu);
    const back = (await bar.getByRole('button', { name: 'Previous section: Level and stamina', exact: true }).boundingBox())!;
    const next = (await bar.getByRole('button', { name: 'Next section: Attributes and stats', exact: true }).boundingBox())!;
    const where = await bar.getByText('3 of 8', { exact: true }).evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      const box = range.getBoundingClientRect(); return { left: box.left, right: box.right };
    });
    expect(where.left).toBeGreaterThanOrEqual(back.x + back.width + 4);
    expect(where.right).toBeLessThanOrEqual(next.x - 4);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.4 part 3: the strip's ‹ › show at every width now, a phone's included; the touch boundary keeps the strip to its two rows.
  test('a wide touch tablet keeps the section arrows, and so do phone widths', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Uses the touch project to cover the tablet hover query.');
    await page.setViewportSize({ width: 768, height: 1024 });
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    await openCamp(page);
    const menu = await openMenu(page, 'My gladiator');
    const strip = sectionStrip(menu), arrows = strip.getByRole('button', { name: /^(Previous|Next) section/ });
    for (const width of [768, 480]) {
      await page.setViewportSize({ width, height: width === 768 ? 1024 : 780 });
      await expect(arrows).toHaveCount(2);
      for (const arrow of await arrows.all()) await expect(arrow).toBeVisible();
    }
    await page.setViewportSize({ width: 481, height: 780 });
    await expect(arrows).toHaveCount(2);
    for (const section of SECTIONS) {
      await openSection(menu, section);
      expect(await noHorizontalScroll(page)).toBe(true);
      // paging.module.css .strip: the heading row (the name or the 44 px arrows, the taller), an 8 px gap and the tabs' row.
      const [head, row] = [Math.max((await shownSection(menu).boundingBox())!.height, 44), (await strip.getByRole('tablist').boundingBox())!.height];
      // One row of 44 px tabs in the well (3 px padding, 1 px border) on touch: a tab row that wrapped to two lines fails here.
      expect(row).toBeLessThanOrEqual(44 + 8 + 0.5);
      expect((await strip.boundingBox())!.height).toBeLessThanOrEqual(head + 8 + row + 0.5);
    }
  });

  for (const section of ['Inventory', 'Shops']) test(`the open ${section} phone card follows position-only and body-height changes`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), section);
    const grid = section === 'Inventory' ? menu.getByTestId('inventory-grid') : menu.getByRole('group', { name: 'Shop items', exact: true });
    await grid.getByRole('button').first().click();
    const card = menu.getByRole('region', { name: section === 'Inventory' ? 'Item details' : 'Offer details', exact: true });
    await expect(card).toBeVisible();
    const anchor = section === 'Inventory' ? grid.locator('xpath=../..') : grid;
    const body = menu.getByTestId('menu-body');
    // Fix the ancestors' heights so moving just the anchor cannot notify the old ResizeObserver.
    await card.evaluate(element => {
      const host = element.closest<HTMLElement>('[data-card]')!, body = element.closest('[data-testid="menu-body"]')!;
      for (let box: HTMLElement | null = host; box && box !== body; box = box.parentElement) box.style.height = `${box.getBoundingClientRect().height}px`;
    });
    await anchor.evaluate(element => { (element as HTMLElement).style.transform = 'translateY(32px)'; });
    // 2.0.6 Task 17: the grid's top when the card fits under it, else rising just enough, never above the body.
    await expect.poll(async () => {
      const [sheet, start, view] = await Promise.all([card.boundingBox(), anchor.boundingBox(), body.boundingBox()]);
      return Math.abs(sheet!.y - Math.max(view!.y, Math.min(start!.y, view!.y + view!.height - sheet!.height)));
    }).toBeLessThan(2);
    await body.evaluate(element => {
      const box = element as HTMLElement;
      box.style.flex = 'none'; box.style.height = `${box.getBoundingClientRect().height - 80}px`;
    });
    await expect.poll(async () => {
      const sheet = (await card.boundingBox())!, view = (await body.boundingBox())!;
      return sheet.y + sheet.height - (view.y + view.height);
    }).toBeLessThanOrEqual(1);
    await expect(card.getByRole('button', { name: /Close .* card/ })).toBeVisible();
    // Fixed-size countdowns in the card and the panel keep ticking while the card's geometry stays idle (2.0 round 2).
    const idle = await card.evaluate(async element => {
      const tickers = [element, element.closest('[data-testid="menu-body"]')!].map(parent => {
        const ticker = document.createElement('span');
        ticker.style.cssText = 'position:absolute;top:0;left:0;width:40px;height:16px;overflow:hidden;pointer-events:none';
        parent.append(ticker);
        return ticker;
      });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const host = element.closest<HTMLElement>('[data-card]')!;
      const original = host.getBoundingClientRect;
      let reads = 0, ticks = 0;
      host.getBoundingClientRect = function () { reads += 1; return original.call(this); };
      const timer = window.setInterval(() => {
        ticks += 1;
        for (const ticker of tickers) { ticker.textContent = String(ticks); ticker.style.opacity = ticks % 2 ? '0.8' : '1'; }
      }, 10);
      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        return { reads, ticks };
      } finally {
        window.clearInterval(timer);
        host.getBoundingClientRect = original;
        tickers.forEach(ticker => ticker.remove());
      }
    });
    expect(idle.ticks).toBeGreaterThan(2);
    expect(idle.reads).toBe(0);
    // A visible area smaller than the card: the card is the whole visible area and scrolls inside.
    await body.evaluate(element => { (element as HTMLElement).style.height = '80px'; });
    await expect.poll(async () => Math.abs((await card.boundingBox())!.height - (await body.boundingBox())!.height)).toBeLessThanOrEqual(1);
    await expect.poll(async () => Math.abs((await card.boundingBox())!.y - (await body.boundingBox())!.y)).toBeLessThanOrEqual(1);
  });

  for (const section of ['Inventory', 'Shops']) test(`the ${section} phone card follows window scroll events without a scrolling ancestor`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), section);
    const grid = section === 'Inventory' ? menu.getByTestId('inventory-grid') : menu.getByRole('group', { name: 'Shop items', exact: true });
    // Exercise the fallback before opening, when the hook chooses its scroll event source.
    await grid.evaluate(element => {
      for (let box = element.parentElement; box; box = box.parentElement) box.style.overflow = 'visible';
    });
    await grid.getByRole('button').first().click();
    const card = menu.getByRole('region', { name: section === 'Inventory' ? 'Item details' : 'Offer details', exact: true });
    await expect(card).toBeVisible();
    const anchor = section === 'Inventory' ? grid.locator('xpath=../..') : grid;
    await card.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await anchor.evaluate(element => {
      // A paused animation moves the anchor without an attribute mutation or a size change.
      const animation = element.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(32px)' }], { duration: 1000, fill: 'both' });
      animation.pause(); animation.currentTime = 1000;
      window.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(async () => {
      const [sheet, start] = await Promise.all([card.boundingBox(), anchor.boundingBox()]);
      return Math.abs(sheet!.y - Math.max(0, Math.min(start!.y, 780 - sheet!.height)));
    }).toBeLessThan(2);
  });

  test('while a Worn equipment picker is open, ← and → leave the section alone (desktop)', async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'A phone’s picker sheet hides the slots, so nothing outside the picker takes the focus.');
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    const feet = menu.getByRole('button', { name: /^Feet:/ });
    await feet.focus();
    await page.keyboard.press('Enter');
    const dialog = menu.getByRole('dialog', { name: 'Change Feet', exact: true });
    await expect(dialog.locator('[data-tile]').first()).toBeFocused();
    // Back to the slot behind the picker (the picker's ✕ comes first, then the slot), then the arrows: the section stays, the picker stays open.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(feet).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Worn equipment');
    await expect(dialog).toBeVisible();
  });

  // Final review I1: Notifications' "Choose a title" moves My gladiator to the Overview while a Worn equipment picker is still open in the hidden
  // Worn section. Only the Worn section's own picker locks the section navigation, so the strip, ← → and the bottom bar move the section again,
  // and the picker is still open when the player comes back to Worn equipment. Patch 1.9.2: a desktop popover closes on a click outside it, so
  // there the click on Messages closes it, and Worn equipment comes back with no picker and its navigation free; a phone's sheet stays open.
  for (const returnBy of ['tab', 'bar', 'arrow'] as const) test(`a Worn equipment picker left open under "Choose a title" does not lock the sections elsewhere, return by ${returnBy}`, async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    await menu.getByRole('button', { name: /^Feet:/ }).click();
    const feet = menu.getByRole('dialog', { name: 'Change Feet', exact: true });
    await expect(feet).toBeVisible();
    // Notifications → "Choose a title": the shell shows the Overview and opens the title picker over it.
    await cornerChip(page).getByRole('button', { name: /^Messages(, \d+ new)?$/ }).click();
    const messages = page.getByRole('region', { name: 'Messages', exact: true });
    await messages.getByRole('tab', { name: /^Notifications/ }).click();
    await messages.getByRole('button', { name: 'Choose a title', exact: true }).click();
    const titles = page.getByRole('dialog', { name: 'Choose your title', exact: true });
    await expect(titles).toBeVisible();
    await expect(shownSection(menu)).toHaveText('Overview');
    await titles.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(titles).toBeHidden();
    // ← and → move the section from the Title button, the strip's tabs move it, and so does the bottom bar.
    await expect(menu.locator('[data-title-button]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Level and stamina');
    await tabs(menu).nth(3).click();
    await expect(shownSection(menu)).toHaveText('Attributes and stats');
    await sectionBar(menu).getByRole('button', { name: 'Previous section: Potions', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Potions');
    // Back on Worn equipment a phone's picker is still open, focus goes back into it, and the section navigation waits for it again; the
    // desktop's closed on the click.
    if (returnBy === 'tab') await tabs(menu).nth(4).click();
    else {
      await tabs(menu).nth(3).click();
      if (returnBy === 'bar') await sectionBar(menu).getByRole('button', { name: 'Next section: Worn equipment', exact: true }).click();
      else { await menu.focus(); await page.keyboard.press('ArrowRight'); }
    }
    await expect(shownSection(menu)).toHaveText('Worn equipment');
    if (phone) {
      await expect(feet).toBeVisible();
      await expect(sectionStrip(menu).locator('xpath=..')).toHaveAttribute('inert', '');
      await expect.poll(() => feet.evaluate(element => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(feet).toBeHidden();
      await expect(menu).toBeVisible();
      await expect(sectionStrip(menu).locator('xpath=..')).not.toHaveAttribute('inert', /.*/);
    } else {
      await expect(feet).toHaveCount(0);
      await expect(sectionStrip(menu).locator('xpath=..')).not.toHaveAttribute('inert', /.*/);
    }
  });

  test('the Shops section: the shop grid pages whole rows, a currency goes back to page 1, and the arrow keys stay in the grid', async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
    const shops = menu.getByRole('region', { name: 'Shops', exact: true });
    await expect(shops).toBeVisible();
    await expect(menu.getByTestId('inventory-grid')).toBeHidden();
    const size = await pageSize(page);
    const grid = shops.getByRole('group', { name: 'Shop items', exact: true }).locator('[data-page-list] > div');
    await expect(gridCells(grid)).toHaveCount(size);
    await expect(pageLabel(menu)).toHaveText(/^Page 1 of \d+$/);
    const chosen = grid.locator('[aria-pressed="true"]');
    const chosenId = await chosen.getAttribute('data-cell-id');
    await pages(menu).getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(pageLabel(menu)).toHaveText(/^Page 2 of \d+$/);
    // The chosen offer stays chosen (its card stays) on another page; the grid's one Tab stop is on the page shown. (On a phone the card
    // shows only once a cell is tapped, over the grid: Task 33 fix round 1.)
    if (info.project.name === 'mobile') await expect(shops.locator('[data-card="closed"]')).toHaveCount(1);
    else await expect(shops.getByRole('region', { name: 'Offer details' })).toBeVisible();
    await expect(grid.locator(`[data-cell-id="${chosenId}"]`)).toHaveCount(0);
    const stops = grid.locator('[data-shop-cell][tabindex="0"]');
    if (await grid.locator('[data-shop-cell]').count()) {
      await expect(stops).toHaveCount(1);
      await expect(grid.locator('[data-page-row]').first()).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await expect(shownSection(menu)).toHaveText('Shops');
    }
    // A currency goes back to page 1.
    await shops.getByRole('group', { name: 'Shop currency', exact: true }).getByRole('button', { name: 'Renown', exact: true }).click();
    await expect(pages(menu).locator('b').first()).toHaveText(/^Page 1 of \d+$/);
    // The strip's previous section (2.0.4 part 3: ‹ on a phone too): the inventory, as it was left.
    await sectionStrip(menu).getByRole('button', { name: 'Previous section: Inventory', exact: true }).click();
    await expect(menu.getByTestId('inventory-grid')).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.4 part 3 (design Decision 3; replaces the 1.9.1 circles' bubble check, as the tabs have no bubble): a chosen tab is never cut off. In a
  // row that scrolls (a phone) every tab chosen comes wholly into the row's view, and the row stays inside the menu's body. Fix round 1
  // (review Minor 4): the strip's › and ‹ move the section, never a click on the tab itself, so the row's own scroll is what is measured.
  for (const label of ['My gladiator', 'Inventory and shops'] as const) {
    test(`${label}: every tab chosen is wholly inside the tab row and the menu (360 × 780 phone, desktop panel)`, async ({ page }, info) => {
      if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
      await openCamp(page);
      const menu = await openMenu(page, label);
      await expect(sectionStrip(menu)).toBeVisible({ timeout: 45_000 });
      const names = await tabs(menu).evaluateAll(list => list.map(tab => tab.getAttribute('aria-label')!));
      const strip = sectionStrip(menu);
      const steps = [...names.slice(1).map(name => ['Next', name]), ...names.slice(0, -1).reverse().map(name => ['Previous', name])];
      for (const [way, name] of steps) {
        await strip.getByRole('button', { name: new RegExp(`^${way} section: `) }).click();
        await expect(shownSection(menu)).toHaveText(name);
        await expect.poll(() => tabInsideRow(menu, name), `${way} to ${name}`).toBe(true);
      }
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  }

  // Task 2 fix round 1 (review Important 1; design Decision 3, "the row centres the active tab on narrow screens"): a menu opened on a later
  // section (reopened where it was left) shows its chosen tab in the row at once, with nothing clicked or hovered in the row first.
  test('a menu reopened on a later section shows its chosen tab inside the tab row (360 × 780)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    let menu = await openMenu(page, 'My gladiator');
    await expect(sectionStrip(menu)).toBeVisible({ timeout: 45_000 });
    for (let n = 1; n < SECTIONS.length; n++) await sectionStrip(menu).getByRole('button', { name: /^Next section: / }).click();
    await expect(shownSection(menu)).toHaveText('History');
    await closeMenu(page);
    menu = await openMenu(page, 'My gladiator');
    await expect(shownSection(menu)).toHaveText('History');
    await expect(sectionTab(menu, 'History')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => tabInsideRow(menu, 'History')).toBe(true);
  });

  // 2.0.4 part 3 (Review Focus 2, "tabs with roving focus"): one tab in the tab order; ← → wrap and Home End jump, each showing its section and
  // taking the focus (the nav's own ← → never move a second time); Tab leaves the row. On a phone the chosen tab comes to the row's middle.
  test('tabs_roving_focus: one tab in the tab order; ← → Home End show the section and focus its tab; Tab leaves the row; a phone centres the tab', async ({ page }, info) => {
    await openCamp(page);
    const menu = await openMenu(page, 'My gladiator');
    const strip = sectionStrip(menu), row = strip.getByRole('tablist', { name: 'Section tabs', exact: true });
    await expect(row.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    await sectionTab(menu, 'Overview').focus();
    await page.keyboard.press('ArrowRight');
    await expect(shownSection(menu)).toHaveText('Level and stamina');
    await expect(sectionTab(menu, 'Level and stamina')).toBeFocused();
    await expect(sectionTab(menu, 'Level and stamina')).toHaveAttribute('aria-selected', 'true');
    await expect(row.locator('[role="tab"][tabindex="0"]')).toHaveAccessibleName('Level and stamina');
    await expect(strip.getByRole('status')).toHaveText('Level and stamina, section 2 of 8');
    // ← back one (not two), then ← wraps to the last.
    await page.keyboard.press('ArrowLeft');
    await expect(shownSection(menu)).toHaveText('Overview');
    await page.keyboard.press('ArrowLeft');
    await expect(shownSection(menu)).toHaveText('History');
    await expect(sectionTab(menu, 'History')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(shownSection(menu)).toHaveText('Overview');
    await expect(sectionTab(menu, 'Overview')).toBeFocused();
    await page.keyboard.press('End');
    await expect(shownSection(menu)).toHaveText('History');
    await expect(sectionTab(menu, 'History')).toBeFocused();
    if (info.project.name === 'mobile') {
      // The row scrolls on a phone: History's centre within its own width of the strip's centre.
      await expect.poll(async () => {
        const [tab, nav] = [(await sectionTab(menu, 'History').boundingBox())!, (await strip.boundingBox())!];
        return Math.abs(tab.x + tab.width / 2 - (nav.x + nav.width / 2)) <= tab.width;
      }).toBe(true);
    }
    await page.keyboard.press('Home');
    await expect(sectionTab(menu, 'Overview')).toBeFocused();
    // Only one tab is in the tab order: Tab leaves the row, and Shift+Tab comes back to the chosen tab.
    await page.keyboard.press('Tab');
    expect(await row.evaluate(element => element.contains(document.activeElement))).toBe(false);
    expect(await menu.evaluate(element => element.contains(document.activeElement) && document.activeElement !== document.body)).toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect(sectionTab(menu, 'Overview')).toBeFocused();
    await expect(shownSection(menu)).toHaveText('Overview');
  });
});

// 1.9.2 review (Minor): on a desktop the Worn equipment popover lies over the section's own content only, and a press outside it closes it, so the
// section strip, the bottom bar and the stale notice's Retry are no longer inert while it is open: one click both closes it and acts. ← and →
// still leave the section alone while the picker shows (above). A phone's sheet covers them and they stay inert, as before.
test.describe('a desktop picker leaves the section navigation and Retry usable (1.9.2 review)', () => {
  /** The Feet slot of Worn equipment (the planner's own Feet button is another). */
  const feetSlot = (menu: Locator) => menu.getByRole('region', { name: 'Worn equipment', exact: true }).getByRole('button', { name: /^Feet:/ });
  test.beforeEach(({}, info) => { test.skip(info.project.name === 'mobile', 'A phone’s sheet covers the strip, the bar and the notice.'); });

  test('one click on the bottom bar or a strip tab closes the picker and moves the section', async ({ page }) => {
    test.skip(production, 'The camp harness runs on the fixture preview only.');
    await openCamp(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    const feet = menu.getByRole('dialog', { name: 'Change Feet', exact: true });
    await feetSlot(menu).click();
    await expect(feet).toBeVisible();
    await expect(sectionStrip(menu).locator('xpath=..')).not.toHaveAttribute('inert', /.*/);
    await expect(sectionBar(menu).locator('xpath=..')).not.toHaveAttribute('inert', /.*/);
    // 2.0.4 part 3: Cosmetics follows Worn equipment.
    await sectionBar(menu).getByRole('button', { name: 'Next section: Cosmetics', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Cosmetics');
    await expect(feet).toHaveCount(0);
    await tabs(menu).nth(4).click();
    await expect(shownSection(menu)).toHaveText('Worn equipment');
    await feetSlot(menu).click();
    await expect(feet).toBeVisible();
    await tabs(menu).nth(0).click();
    await expect(shownSection(menu)).toHaveText('Overview');
    await expect(feet).toHaveCount(0);
  });

  test('one click on the stale notice’s Retry closes the picker and reads the gladiator again', async ({ page, context }) => {
    test.skip(production, 'Live UI uses development-only intercepted identity transport.');
    await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(), owner: ownerFixture });
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    const feet = menu.getByRole('dialog', { name: 'Change Feet', exact: true });
    await feetSlot(menu).click();
    await expect(feet).toBeVisible();
    // A refresh that fails (a tab return reads the owner 2 s or more after the last read) keeps the last gladiator and says so.
    const stale = menu.getByRole('status').filter({ hasText: 'could not be refreshed' });
    live.fail('owner_state');
    await page.waitForTimeout(2_100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(stale).toBeVisible();
    await expect(feet).toBeVisible();
    live.fail('owner_state', false);
    await menu.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(stale).toHaveCount(0);
    await expect(feet).toHaveCount(0);
  });
});
