// 2.0.6 final wave: a phone menu's footer holds its own buttons (a paging bar, a section bar, Edit rotation, the picker's action bar) and, at its
// bottom right, Lists and Size. No two of these tap targets may share a place, in any text size. And the Schedule's Rotation and Day plans
// tabs wear the menus' own button looks, never the browser's plain gray button.
import { writeFileSync } from 'node:fs';
import { contrastIssues, noHorizontalScroll } from './a11y-helpers';
import { expect, test, type Locator, type Page } from './fixtures';
import { ROTATION, rotationsFixture, tab, type RotationsOptions } from './rotations-fixture';
import { openCard, openPicker, pickerBar, showAllTiles } from './schedule-helpers';
import { inventoryFlow } from './inventory-flow';
import { campReady, closeMenu, openMenu, quietArrivals, railMenus, revealRail } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const SIZES = ['small', 'medium', 'large'] as const;
const shots = process.env.TASK_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

/** The footer's visible tap targets, and every pair of them that shares a place (the circles of a paging bar are one slider: a hold slides over them). */
const footer = (menu: Locator) => menu.locator('[data-menu-footer]').evaluate(foot => {
  const targets = [...foot.querySelectorAll<HTMLElement>('button, select, input, a[href]')]
    .filter(node => !node.closest('[data-page-dots], [inert]') && node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(node => ({ name: node.getAttribute('aria-label') ?? node.textContent ?? '', box: node.getBoundingClientRect() }));
  const clashes: string[] = [];
  targets.forEach((one, at) => targets.slice(at + 1).forEach(two => {
    const wide = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left);
    const tall = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
    if (wide > .5 && tall > .5) clashes.push(`${one.name} / ${two.name}: ${Math.round(wide)} × ${Math.round(tall)}`);
  }));
  const frame = foot.getBoundingClientRect();
  // The paging bar's Show choice sits in a one-line box that cuts what does not fit: the word may go, the choice never.
  const cut = [...foot.querySelectorAll('select')].filter(node => {
    const [box, around] = [node.getBoundingClientRect(), node.parentElement!.getBoundingClientRect()];
    return box.top < around.top - .5 || box.bottom > around.bottom + .5 || box.left < around.left - .5 || box.right > around.right + .5;
  }).map(node => node.getAttribute('aria-label'));
  return { cut, own: targets.map(target => target.name).filter(name => !/^(Lists|Menu size): /.test(name)), clashes,
    outside: targets.filter(({ box }) => box.left < frame.left - .5 || box.right > frame.right + .5).map(target => target.name),
    low: targets.filter(({ box }) => box.height < 39.5).map(({ name, box }) => `${name}: ${Math.round(box.height)}`) };
});
/** Turns the menu to `size` with its own footer button. */
async function setSize(menu: Locator, size: typeof SIZES[number]) {
  for (let turn = 0; turn < 3 && (await menu.getAttribute('data-menu-size')) !== size; turn++) {
    await menu.locator('[data-menu-footer]').getByRole('button', { name: /^Menu size: / }).click();
  }
  await expect(menu).toHaveAttribute('data-menu-size', size);
}
/** Checks the footer shown in all three sizes; returns the names of its own buttons. */
async function checkFooter(page: Page, menu: Locator, what: string): Promise<string[]> {
  let own: string[] = [];
  for (const size of SIZES) {
    await setSize(menu, size);
    const seen = await footer(menu);
    expect(seen.clashes, `${what}, ${size}: tap targets that share a place`).toEqual([]);
    expect(seen.outside, `${what}, ${size}: tap targets outside the footer`).toEqual([]);
    expect(seen.cut, `${what}, ${size}: choices cut off`).toEqual([]);
    // Small is the player's own choice of a menu at 80%: its 44 px buttons, Lists and Size among them, are 35 px there.
    if (size !== 'small') expect(seen.low, `${what}, ${size}: tap targets under 40 px`).toEqual([]);
    expect(await noHorizontalScroll(page), `${what}, ${size}: no sideways scroll`).toBe(true);
    if (/^(Gladiators|Marketplace)/.test(what)) await shot(page, `paging-${what.split(' ')[0]!.toLowerCase()}-${size}-360`);
    own = seen.own;
  }
  return own;
}

test.describe('a phone menu’s footer at 360 px: the Schedule’s own buttons', () => {
  test.skip(production, 'The rotation fixture needs development transport.');
  test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });
  test.beforeEach(async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'Lists and Size sit over the footer’s corner on a phone only.');
    await page.setViewportSize({ width: 360, height: 780 });
    await quietArrivals(context);
  });

  test('Edit rotation, the rotation being edited and the picker leave Lists and Size their place', async ({ page, context }) => {
    await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    expect(await checkFooter(page, menu, 'Your rotation')).toEqual(['Edit rotation']);
    await setSize(menu, 'medium');
    await shot(page, 'rotation-footer-360');
    await menu.getByRole('button', { name: 'Edit rotation', exact: true }).click();
    expect(await checkFooter(page, menu, 'Edit rotation')).toEqual(['Save rotation', 'Cancel']);
    await setSize(menu, 'medium');
    expect((await footer(menu)).low, 'Medium: tap targets under 40 px').toEqual([]);
    await shot(page, 'rotation-draft-footer-360');
    await openPicker(page, 'Afternoon', 'Rotation');
    await showAllTiles(menu);
    expect(await checkFooter(page, menu, 'The picker’s pages')).toEqual(['‹ Previous', 'Next ›']);
    await openCard(menu, 'Siltgate Cistern');
    await expect(pickerBar(menu)).toBeVisible();
    expect((await checkFooter(page, menu, 'The picker’s big card')).length).toBeGreaterThan(0);
  });

  test('Create rotation and a day plan’s card leave Lists and Size their place', async ({ page, context }) => {
    await rotationsFixture(context, { afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern' } });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    expect(await checkFooter(page, menu, 'No rotation yet')).toEqual(['Create rotation']);
    await openPicker(page, 'Afternoon', 'Day plans');
    await openCard(menu, 'Siltgate Cistern');
    expect((await checkFooter(page, menu, 'A day plan’s big card')).length).toBeGreaterThan(1);
  });
});

test.describe('a phone menu’s footer at 360 px: every menu and section', () => {
  test.skip(production, 'The fixture camp needs development transport.');
  test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });

  test('no paging or section bar shares a place with Lists and Size in Small, Medium or Large', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'Lists and Size sit over the footer’s corner on a phone only.');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 360, height: 780 });
    await quietArrivals(context);
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    await revealRail(page);
    // Shop is a way into Inventory and shops, whose sections are all looked at there.
    const names = await railMenus(page).locator('[data-menu-icon]:not([data-menu-icon="shop"])').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') ?? node.textContent!.trim()));
    expect(names.length).toBeGreaterThan(6);
    await page.keyboard.press('Escape');
    const looked: string[] = [];
    for (const name of names) {
      const menu = await openMenu(page, name);
      const tabs = menu.getByRole('tab');
      await page.waitForTimeout(400);
      const count = await tabs.count();
      for (let at = 0; at < Math.max(count, 1); at++) {
        const section = count ? (await tabs.nth(at).getAttribute('aria-label')) ?? (await tabs.nth(at).textContent())! : '';
        if (count) { await tabs.nth(at).click(); await page.waitForTimeout(150); }
        const own = await checkFooter(page, menu, `${name}${section && ` › ${section}`}`);
        if (own.length) looked.push(`${name}${section && ` › ${section}`}: ${own.join(', ')}`);
      }
      await closeMenu(page);
    }
    if (shots) writeFileSync(`${shots}/footers-looked-at.txt`, `${looked.join('\n')}\n`);
    // The list, the grids and the section bars were really there.
    expect(looked.length).toBeGreaterThan(8);
  });
});

/** The buttons of `menu` in the browser's own look: an unstyled button is the only one with an outset border. */
const plain = (menu: Locator) => menu.locator('button').evaluateAll(nodes => nodes
  .filter(node => node.checkVisibility() && getComputedStyle(node).borderTopStyle === 'outset').map(node => node.textContent!.trim()));
const look = (button: Locator) => button.evaluate(node => { const { color, backgroundColor, borderTopColor } = getComputedStyle(node); return { color, backgroundColor, borderTopColor }; });

test.describe('the Rotation and Day plans tabs wear the menus’ own buttons', () => {
  test.skip(production, 'The rotation fixture needs development transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await quietArrivals(context);
  });
  const DUNGEON = { kind: 'dungeon', dungeonId: 'siltgate-cistern' } as const;
  const dayPlans: [string, RotationsOptions, string[]][] = [
    ['a dungeon next afternoon', { afternoon: DUNGEON }, ['Choose party', 'Change once Afternoon']],
    ['a booked dungeon party', { partyBooked: true }, ['Dungeon party']],
    ['The Deep booked', { deep: 'booked', level: 30 }, ['The Deep']],
    ['a raid booked for tomorrow', { raid: true, level: 30, active: true }, ['View schedule']],
  ];
  for (const [what, options, buttons] of dayPlans) {
    test(`Day plans with ${what}`, async ({ page, context }, info) => {
      await rotationsFixture(context, options);
      await page.goto('/game/');
      const menu = await openMenu(page, 'Schedule');
      await tab(page, 'Day plans').click();
      const days = menu.getByRole('button', { name: /^(Today|Next game day)$/ });
      const shown = options.raid ? 1 : 0;
      await days.nth(shown).click();
      for (const name of buttons) await expect(menu.getByRole('button', { name, exact: true }).first()).toBeVisible();
      expect(await plain(menu)).toEqual([]);
      const [pressed, other] = await Promise.all([look(days.nth(shown)), look(days.nth(1 - shown))]);
      expect(await days.nth(shown).getAttribute('aria-pressed')).toBe('true');
      // The pressed day keeps its gold under the pointer that has just pressed it.
      expect(pressed.backgroundColor).toBe('rgb(69, 54, 32)');
      expect(other.backgroundColor).not.toBe(pressed.backgroundColor);
      expect(pressed.color).not.toBe(other.color);
      expect(await contrastIssues(menu)).toEqual([]);
      expect(await noHorizontalScroll(page)).toBe(true);
      if (what === 'a dungeon next afternoon') {
        await days.first().evaluate(node => node.scrollIntoView({ block: 'start' }));
        await shot(page, `day-plans-${info.project.name}`);
      }
    });
  }

  test('the Rotation tab: the days, a rotation being edited, Cancel and the undo of a switch', async ({ page, context }, info) => {
    await rotationsFixture(context, { saved: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await expect(menu.getByRole('button', { name: 'Edit rotation', exact: true })).toBeVisible();
    expect(await plain(menu)).toEqual([]);
    expect(await contrastIssues(menu)).toEqual([]);
    await shot(page, `rotation-${info.project.name}`);
    await menu.getByRole('button', { name: 'Edit rotation', exact: true }).click();
    await expect(menu.getByRole('button', { name: 'Edit Morning', exact: true })).toBeVisible();
    expect(await plain(menu)).toEqual([]);
    expect(await contrastIssues(menu)).toEqual([]);
    await shot(page, `rotation-draft-${info.project.name}`);
    await menu.getByRole('button', { name: 'Cancel', exact: true }).click();
    // "Use rotation" asks first, and then offers to keep the Regular schedule.
    await menu.getByRole('button', { name: 'Use rotation', exact: true }).click();
    await expect(menu.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
    expect(await plain(menu)).toEqual([]);
    await menu.getByRole('button', { name: 'Use rotation', exact: true }).last().click();
    await expect(menu.getByRole('button', { name: 'Keep Regular schedule', exact: true })).toBeVisible();
    expect(await plain(menu)).toEqual([]);
    expect(await contrastIssues(menu)).toEqual([]);
    expect(ROTATION).toHaveLength(3);
  });
});

test.describe('the Inventory’s More bag slots', () => {
  test.skip(production, 'The routed owner needs development transport.');
  test('wears the menus’ outline, not the browser’s button', async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await quietArrivals(context);
    await inventoryFlow(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    const more = menu.getByRole('button', { name: 'More bag slots ›', exact: true });
    await expect(more).toBeVisible();
    if (info.project.name === 'mobile') expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    expect(await plain(menu)).toEqual([]);
    expect(await contrastIssues(menu)).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, `inventory-${info.project.name}`);
  });
});
