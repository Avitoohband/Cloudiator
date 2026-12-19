// Drives the full-screen camp shell (Task 13.5) the way a player does: the hidden rail on desktop, the ☰ button and
// bottom sheets on touch. Specs open menus through these helpers instead of relying on any page layout.
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { ARRIVALS_KEY } from '../../src/features/arrivals/arrivals';
import { CHOOSER_QUERY, COMPACT_QUERY } from '../../src/features/shell/rail-reveal';
import { isNewcomer } from '../../src/game/actors';
import { createDemoWorld } from '../../src/game/demo-world';
import { worldFixture } from '../fixtures/domain';

/** The shell's touch layout: no hover (plan Decision 3, the Playwright mobile project) or a window under 481 px. */
export const touchLayout = (page: Page) => page.evaluate(query => matchMedia(query).matches, COMPACT_QUERY);
/** 2.0.4 part 3 (Decision 2): the chooser layout, no hover or a window of 700 px or less, where ☰ opens the Menu chooser (no rail). */
export const chooserLayout = (page: Page) => page.evaluate(query => matchMedia(query).matches, CHOOSER_QUERY);
/** The Menu chooser (the chooser layout's destinations and camera buttons). */
export const menuChooser = (page: Page) => page.getByRole('dialog', { name: 'Camp menus', exact: true });

/** Waits until the camp scene is ready. */
export const campReady = (page: Page) => page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });

/** The menu panel (desktop) or sheet (touch) named `label`. */
export const menuDialog = (page: Page, label: string) => page.getByRole('dialog', { name: label, exact: true });
/** The rail's menu icons (the touch dock shows the same buttons). */
export const railMenus = (page: Page) => page.getByRole('navigation', { name: 'Game menus' });
/** Every menu icon of the rail in order: the eight menus, then the gear (Settings) after the camera buttons. */
export const railIcons = (page: Page) => page.getByTestId('menu-rail').locator('[data-menu-icon]');
/** The corner chip, top right. */
export const cornerChip = (page: Page) => page.getByTestId('corner-chip');
/** A visitor's corner chip button: "Sign in with Google to join", or "Sign in to join" in the touch layout (Task 13.6). */
export const joinButton = (page: Page) => cornerChip(page).getByRole('button', { name: /^Sign in (with Google )?to join$/ });
/** The "Create your gladiator" dialog over the camp (signed in without a gladiator, Task 13.6). */
export const creationDialog = (page: Page) => page.getByRole('dialog', { name: 'Create your gladiator', exact: true });
/**
 * Spends all ten points in the creation dialog with "Suggested for {class}" (the points start at 0, launch feedback), so
 * Create is enabled. The suggestion follows the class picked now.
 */
export const spendSuggestedPoints = (page: Page) => creationDialog(page).getByRole('button', { name: /^Suggested for / }).click();

/**
 * Shows the rail: the pointer at the left edge on desktop, the Menu chooser in the chooser layout (2.0.4 part 3: ☰ opens it; an open
 * sheet hides ☰, so it closes first). With a menu window open on desktop the window's own rail is the shown one (the edge rail is not
 * rendered then), so the move to the edge changes nothing.
 */
export async function revealRail(page: Page) {
  if (await chooserLayout(page)) {
    if (!(await menuChooser(page).isVisible())) {
      await closeMenu(page);
      await page.getByRole('button', { name: 'Menus', exact: true }).click();
    }
    await expect(menuChooser(page)).toBeVisible();
  } else {
    // Seen once, 2026-11-14 (stamina-notices, under a heavy run): the rail did not show after one move to the edge. The cause is not known (the
    // pointer may already have been at x = 2, or the strip not ready); a real player moves the mouse again, so this does the same: move off and in
    // again until the rail's own state says it is shown. The assertion is unchanged. A ruled change to a shared helper (Task 31 fix round 1).
    const y = page.viewportSize()!.height / 2;
    await expect(async () => {
      await page.mouse.move(120, y);
      await page.mouse.move(2, y);
      await expect(page.getByTestId('menu-rail')).toHaveAttribute('data-revealed', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }
  // A translated-offscreen rail still satisfies toBeVisible. Wait for the shell's actual reveal state before clicking an icon.
  await expect(page.getByTestId('menu-rail')).toHaveAttribute('data-revealed', 'true');
  await expect(railMenus(page)).toBeVisible();
}

/**
 * Opens the menu named `label` and returns its dialog. Desktop: the pointer to x = 2, then the rail icon. Touch: ☰,
 * then the icon in the row (an open sheet is closed first, as it hides the row). A menu already open is returned as is.
 * It returns once the panel's opening slide (`pop`, 0.16 s) has finished: a click on a still-moving panel is retried by
 * Playwright, whose fourth try scrolls its target to the top of the menu, a scroll no player makes (2026-11-13).
 */
export async function openMenu(page: Page, label: string): Promise<Locator> {
  const dialog = menuDialog(page, label);
  if (await dialog.isVisible()) return dialog;
  await revealRail(page);
  await page.getByTestId('menu-rail').getByRole('button', { name: label, exact: true }).click();
  await expect(dialog).toBeVisible();
  // The panel's own animations and its window's (2.0.4 part 3: the framed window pops in), not its content's, which may loop; a canceled
  // one counts as done.
  await dialog.evaluate(panel => Promise.allSettled([...panel.getAnimations(), ...(panel.closest('[data-menu-window]')?.getAnimations() ?? [])]
    .map(animation => animation.finished)).then(() => undefined));
  return dialog;
}

/**
 * Opens Results on Everyone (today's list of everyone's results) for a player, whose Results opens on My bouts (Arena replays Task 4),
 * and returns the menu. It waits for the player's tabs, so it is for a signed-in player's (or the fixture owner's) camp; a visitor's
 * Results has no tabs and shows Everyone as it opens.
 */
export async function everyoneResults(page: Page): Promise<Locator> {
  const results = await openMenu(page, 'Results');
  const everyone = results.getByRole('tab', { name: 'Everyone', exact: true });
  await expect(everyone).toBeVisible({ timeout: 45_000 });
  if ((await everyone.getAttribute('aria-selected')) !== 'true') await everyone.click();
  await expect(everyone).toHaveAttribute('aria-selected', 'true');
  await expect(results.getByText('RECENT RESULTS', { exact: true })).toBeVisible();
  return results;
}

/** Closes the open menu panel or sheet, if any, with its × button. */
export async function closeMenu(page: Page) {
  const open = page.locator('[data-menu-surface]:visible');
  if (await open.count()) {
    await open.locator('[data-menu-close]').click();
    await expect(open).toHaveCount(0);
  }
}

/** The signed-in corner chip's account button, which opens its small menu (a viewer without a gladiator also has "Create your gladiator"). */
export const chipToggle = (page: Page) => cornerChip(page).locator('[data-account-button]');

/** Opens the corner chip's small menu (Sign out) and returns it. */
export async function openChipMenu(page: Page): Promise<Locator> {
  const chip = cornerChip(page);
  const toggle = chipToggle(page);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const menu = chip.getByRole('group', { name: 'Account' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Signs out from the corner chip's menu. */
export async function signOutFromChip(page: Page) {
  await (await openChipMenu(page)).getByRole('button', { name: 'Sign out', exact: true }).click();
}

/** Waits until the corner chip shows the signed-in owner `name` (the shell's sign that the owner has loaded). */
export async function expectOwnerShown(page: Page, name: string, timeout = 45_000) {
  await expect(cornerChip(page).getByTestId('chip-name')).toHaveText(name, { timeout });
}

/**
 * Marks the fixture preview's newcomers (the demo crowd's gladiators in orientation) as already announced on this device, before
 * every page load of `context`, so the arrival banner (Patch A item 2) does not cover what a fixture-mode test clicks, types into or
 * screenshots. A test about the banner itself does not call it. The crowd's ids come from its first hundred gladiators (the preview
 * uses the first forty or so), a superset that costs nothing: the fixture gateway itself cannot be loaded by the runner, which cannot
 * import the JSON the fixtures hold.
 */
export async function quietArrivals(context: BrowserContext): Promise<void> {
  const crowd = createDemoWorld(worldFixture.serverNowMs, 100, 0).actors;
  const ids = [...worldFixture.actors, ...crowd].filter(isNewcomer).map(actor => actor.gladiatorId);
  await context.addInitScript(({ key, ids }) => {
    try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* No storage: nothing is remembered, and nothing to quiet. */ }
  }, { key: ARRIVALS_KEY, ids });
}

/**
 * Patch 1.9 Task 30: the Gladiators list (and later every long list) shows one page at a time. Turns `menu`'s pages from the first
 * until `target` is on the page shown (a row on another page is not in the page at all), and leaves it there. Nothing happens when
 * it is already shown or the list has one page.
 */
export async function pageTo(menu: Locator, target: Locator): Promise<void> {
  if (await target.count()) return;
  const bar = menu.getByRole('navigation', { name: 'Pages' });
  if (!(await bar.count())) return;
  const first = bar.getByRole('button', { name: 'Go to page 1', exact: true });
  if ((await first.getAttribute('aria-current')) !== 'page') await first.click();
  const next = bar.getByRole('button', { name: 'Next page', exact: true });
  while (!(await target.count()) && (await next.getAttribute('aria-disabled')) !== 'true') {
    const label = await bar.locator('b').first().textContent();
    await next.click();
    await expect(bar.locator('b').first()).not.toHaveText(label ?? '');
  }
}
