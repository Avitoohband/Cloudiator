// Patch 1.9 Task 33: My gladiator and Inventory and shops show one named section at a time (the approved paged-menus mockup). Specs reach
// a section the way a player does, with the strip under the menu's title: 2.0.4 part 3, its tabs (named by the full section names).
import { expect, type Locator, type Page } from '@playwright/test';
import { openMenu } from './shell-helpers';

/** The section navigation under a menu's title (`SectionStrip`, the `nav` "Sections"). */
export const sectionStrip = (menu: Locator) => menu.getByRole('navigation', { name: 'Sections', exact: true });
/** The bottom bar of a section with no paged list of its own (`SectionPager`, the `nav` "Section bar"). */
export const sectionBar = (menu: Locator) => menu.getByRole('navigation', { name: 'Section bar', exact: true });
/** The strip's tab of the section named `name` (its accessible name is the full name; it may show a short one). */
export const sectionTab = (menu: Locator, name: string) => sectionStrip(menu).getByRole('tab', { name, exact: true });
/** The name of the section shown, as the strip's heading says it. */
export const shownSection = (menu: Locator) => sectionStrip(menu).locator('[data-section-name]');

/** Shows `menu`'s section named `name` with its tab in the strip (nothing happens when it shows already), and returns the menu. */
export async function openSection(menu: Locator, name: string): Promise<Locator> {
  // The strip comes with the owner (My gladiator says "Loading your gladiator…" before). Every menu with sections has it, so a strip that does
  // not come fails here, never a silent pass on the section already shown (final review M8).
  await expect(sectionStrip(menu)).toBeVisible({ timeout: 45_000 });
  const tab = sectionTab(menu, name);
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await expect(shownSection(menu)).toHaveText(name);
  return menu;
}

/** Opens the menu named `label` (`openMenu`) on its section named `name`. */
export async function openMenuSection(page: Page, label: string, name: string): Promise<Locator> {
  return openSection(await openMenu(page, label), name);
}

/**
 * Task 33 fix round 1: on a phone the Inventory's and the Shops' card shows only once a tile is chosen, over the grid. Opens the chosen
 * tile's card (a tap on it) in the section shown when it is closed; nothing on a pointer layout, where the card is always beside the grid.
 */
export async function openItemCard(scope: Locator): Promise<void> {
  const closed = scope.locator('[data-card="closed"]:visible');
  if (!(await closed.count())) return;
  await closed.first().locator('[data-page-row][aria-pressed="true"]').first().click();
  await expect(scope.locator('[data-card="open"]:visible')).toHaveCount(1);
}

/** Opens Inventory and shops on its Shops section and returns the Shops region. */
export async function openShops(page: Page): Promise<Locator> {
  const menu = await openMenuSection(page, 'Inventory and shops', 'Shops');
  return menu.getByRole('region', { name: 'Shops', exact: true });
}

/** 2.0.3 (idea 189): My gladiator › Worn equipment's Cosmetics tab, where the looks live now (the old Looks block's place). */
export const cosmeticsPanel = (scope: Locator | Page) => scope.getByRole('tabpanel', { name: 'Cosmetics', exact: true });
/** Opens the Cosmetics tab of My gladiator's Worn equipment and returns its panel. */
export async function openCosmetics(menu: Locator): Promise<Locator> {
  const worn = await openSection(menu, 'Worn equipment');
  await worn.getByRole('tab', { name: /^Cosmetics/ }).click();
  await expect(cosmeticsPanel(worn)).toBeVisible();
  return cosmeticsPanel(worn);
}
/** A Cosmetics slot (Skin, Banner, Pet) and the name it shows. */
export const wornSlot = (panel: Locator, kind: 'skin' | 'banner' | 'pet') => panel.locator(`[data-worn-slot="${kind}"]`);
