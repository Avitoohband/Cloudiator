// 2.0.4 part 3 (design Decisions 4 to 7, Task 5): under rules v4 a schedule slot's activity is chosen in the picture picker. A slot's
// Edit (Regular schedule, a rotation draft) or Change once (Day plans) opens the picker on its phase; a tile opens its big card, whose
// action bar applies the card on screen with its modes. Specs reach it the way a player does.
import { expect, type Locator, type Page } from './fixtures';
import { menuDialog, openMenu } from './shell-helpers';
import { sectionStrip, sectionTab } from './section-helpers';

export type PhaseName = 'Morning' | 'Afternoon' | 'Evening';
export type PlanName = 'Regular schedule' | 'Day plans' | 'Rotation';

/** The open picker inside the Schedule menu (its root carries `data-activity-picker`, "tiles" or "big"). */
export const pickerRoot = (scope: Locator | Page) => scope.locator('[data-activity-picker]');
/** The big card's action bar, in the menu's footer. */
export const pickerBar = (scope: Locator | Page) => scope.locator('[data-picker-bar]');

/** A slot's opener on the plan shown: Edit on the Regular schedule and in a rotation draft, Change once (or Edit, for a changed slot) in Day plans. */
export function slotOpener(menu: Locator, phase: PhaseName, plan: PlanName): Locator {
  if (plan === 'Regular schedule') return menu.getByRole('button', { name: `Edit ${phase} activity`, exact: true });
  if (plan === 'Day plans') return menu.getByRole('button', { name: new RegExp(`^(Change once|Edit) ${phase}$`) }).first();
  return menu.getByRole('button', { name: `Edit ${phase}`, exact: true });
}

/** The plan whose tab is selected (the Regular schedule when the strip has no plan tabs). */
async function shownPlan(menu: Locator): Promise<PlanName> {
  for (const plan of ['Day plans', 'Rotation'] as const) {
    const tab = sectionTab(menu, plan);
    if (await tab.count() && (await tab.getAttribute('aria-selected')) === 'true') return plan;
  }
  return 'Regular schedule';
}

/**
 * Opens the Schedule menu when it is closed, shows `plan`'s tab (the tab shown when `plan` is left out), and opens the picker on `phase`
 * with that slot's opener. A rotation's Edit buttons show only in a draft (Edit rotation or Create rotation first). Returns the Schedule
 * menu, which the picker fills (header, body and footer).
 */
export async function openPicker(page: Page, phase: PhaseName, plan?: PlanName): Promise<Locator> {
  let menu = menuDialog(page, 'Schedule');
  if (!(await menu.isVisible())) menu = await openMenu(page, 'Schedule');
  await expect(sectionStrip(menu)).toBeVisible({ timeout: 45_000 });
  const wanted = plan ?? await shownPlan(menu);
  const tab = sectionTab(menu, wanted);
  if (plan && (await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await slotOpener(menu, phase, wanted).click();
  await expect(pickerRoot(menu)).toBeVisible();
  return menu;
}

/** Shows the tiles of every activity type (Tiles, then All: the phone's "Activity type" select or the desktop's All button). */
export async function showAllTiles(menu: Locator): Promise<void> {
  const tiles = menu.getByRole('group', { name: 'Card size', exact: true }).getByRole('button', { name: 'Tiles', exact: true });
  if ((await tiles.getAttribute('aria-pressed')) !== 'true') await tiles.click();
  await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'tiles');
  const select = menu.getByRole('combobox', { name: 'Activity type', exact: true });
  if (await select.count()) await select.selectOption('all');
  else {
    const all = menu.getByRole('group', { name: 'Activity type', exact: true }).getByRole('button', { name: /^All\b/ });
    if ((await all.getAttribute('aria-pressed')) !== 'true') await all.click();
  }
}

/** The tile whose accessible name starts with `"{name},"` ("Siltgate Cistern, Dungeon, level 17, 40 base stamina. View details"). */
export const tile = (menu: Locator, name: string) =>
  pickerRoot(menu).getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},`) });

/** Pages the tiles from the first page until `name`'s tile shows (nothing to do in Scroll mode or on one page). */
export async function pageToTile(menu: Locator, name: string): Promise<Locator> {
  const target = tile(menu, name);
  if (await target.count()) return target;
  const previous = menu.getByRole('button', { name: '‹ Previous', exact: true });
  while (await previous.count() && await previous.isEnabled()) await previous.click();
  const next = menu.getByRole('button', { name: 'Next ›', exact: true });
  while (!(await target.count()) && await next.count() && await next.isEnabled()) await next.click();
  return target;
}

/** Opens `name`'s big card in the open picker (Tiles and All first), without applying it. */
export async function openCard(menu: Locator, name: string): Promise<void> {
  await showAllTiles(menu);
  await (await pageToTile(menu, name)).click();
  await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
  await expect(menu.getByRole('heading', { name, exact: true })).toBeVisible();
}

/**
 * Picks `name` for `phase` on the plan shown: opens the picker, shows all tiles, opens that tile's big card, sets the modes (Hard,
 * Party challenge, the Deep's depth) and presses the card's primary button (Use activity, Save this change, Plan The Deep, Choose solo...).
 */
export async function chooseActivity(page: Page, { phase, name, mode }: {
  phase: PhaseName; name: string; mode?: { hard?: boolean; challenge?: boolean; depth?: 15 | 20 | 25 | 30 };
}): Promise<void> {
  const menu = await openPicker(page, phase);
  await openCard(menu, name);
  if (mode?.depth !== undefined) await menu.getByRole('group', { name: 'Depth', exact: true }).getByRole('radio', { name: String(mode.depth), exact: true }).check();
  if (mode?.hard !== undefined) {
    await menu.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: mode.hard ? 'Hard' : 'Normal', exact: true }).check();
  }
  if (mode?.challenge !== undefined) await menu.getByRole('checkbox', { name: 'Party challenge', exact: true }).setChecked(mode.challenge);
  await pickerBar(menu).locator('.primary-button').click();
}
