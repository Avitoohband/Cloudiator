import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from './fixtures';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import type { ActivitySummary } from '../../supabase/functions/_shared/contracts/events';
import type { OwnerState, PrestigeAward, PublicProfile } from '../../supabase/functions/_shared/contracts/reads';
import { titleText } from '../../src/features/seasons/season-text';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { ASTER_AWARD, ASTER_TITLES, withAsterTitles } from '../fixtures/titles';
import { a11yShot, contrastIssues, expectNamedControls, focusDrops, noHorizontalScroll, watchFocus } from './a11y-helpers';
import { SUPABASE_URL, isPresence, routeLiveReads, seedSession, type LiveNotification } from './live-routes';
import { cornerChip, expectOwnerShown, menuDialog, openMenu, quietArrivals } from './shell-helpers';

// Patch 1.7 Task 10 (spec "My gladiator: the Title button", "The picker"; the approved mockup, section 4): a Title button beside the name on
// My gladiator opens "Choose your title", a modal dialog like Change look: a preview of how others see the choice, Earned or All by family,
// No title first, and Wear title. Live mode uses the development-only intercepted transport; its command handler stands in for the Edge
// function and the database (`wear-title` stores the title the owner read then carries). Set TASK_SHOTS to keep the review screenshots.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const CORS = { 'access-control-allow-origin': '*' };

type WearReply = 'ok' | 'invalid' | 'daily-limit';
type Setup = {
  /** How each `wear-title` is answered, in order ('ok' once they run out). */
  replies?: WearReply[];
  /** The title the owner wears at first (Founder). */
  worn?: string | null;
  /** Extra titles the owner holds, after Aster's 8. */
  extra?: OwnerState['titles'];
  /** Public profiles (the picker reads the owner's prestige when it holds Champion). */
  profiles?: Record<string, PublicProfile>;
  /** The owner's settled results, for the Notifications tab (Task 11). */
  notifications?: LiveNotification[];
};

/** A signed-in Aster in live mode, with 8 titles earned, wearing Founder; the server keeps the title a wear stores. */
async function player(page: Page, setup: Setup = {}) {
  const context = page.context();
  await quietArrivals(context);
  await seedSession(context);
  const server = { worn: setup.worn === undefined ? 'founder' : setup.worn };
  const ownerOf = (): OwnerState => {
    const owner = withAsterTitles(structuredClone(ownerFixture), server.worn);
    return { ...owner, titles: [...owner.titles, ...structuredClone(setup.extra ?? [])] };
  };
  const live = await routeLiveReads(context, { world: { ...worldFixture, revision: 'live-1' }, owner: ownerOf(), profiles: setup.profiles, notifications: setup.notifications });
  const commands: GameCommand[] = [];
  let wears = 0;
  /** While set, a `wear-title` waits for it before the server stores the title and answers (the answer is on its way). */
  let held: Promise<void> | null = null;
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const command = route.request().postDataJSON() as GameCommand;
    commands.push(command);
    const answer = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
    if (command.kind !== 'wear-title') return answer(400, { ok: false, code: 'invalid' });
    const reply = setup.replies?.[wears++] ?? 'ok';
    if (held) await held;
    if (reply !== 'ok') return answer(reply === 'daily-limit' ? 409 : 400, { ok: false, code: reply });
    server.worn = command.titleId;
    live.setOwner(ownerOf());
    return answer(200, { ok: true, receiptId: randomUUID(), value: { titleId: command.titleId, receivedAtMs: live.serverNowMs() } });
  });
  return {
    live, commands, server, ownerOf,
    /** Holds every later `wear-title` before it is stored and answered, until the returned release is called. */
    holdWears(): () => void {
      let release!: () => void;
      held = new Promise<void>(resolve => { release = resolve; });
      return () => { held = null; release(); };
    },
  };
}
const wears = (commands: readonly GameCommand[]) => commands.filter(c => c.kind === 'wear-title');

/**
 * Holds the owner reads that arrive from now on: each answers, when released, the owner as the server had it when the read arrived (a read
 * that started before a wear carries the old title). `stop` lets every held read go and serves later reads at once.
 */
async function holdOwnerReads(page: Page, ownerNow: () => OwnerState) {
  const held: { worn: string | null; release(): void }[] = [];
  let holding = true;
  await page.context().route(url => url.href.startsWith(`${SUPABASE_URL}/rest/v1/owner_state`), async route => {
    if (!holding || route.request().method() !== 'GET') return route.fallback();
    const owner = ownerNow();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    held.push({ worn: owner.wornTitle, release });
    await gate;
    const single = (route.request().headers().accept ?? '').includes('application/vnd.pgrst.object+json');
    await route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(single ? { state: owner } : [{ state: owner }]) });
  });
  return { held, stop() { holding = false; held.forEach(read => read.release()); } };
}
/** Lets the held read `index` go and waits until its answer has reached the page. */
async function land(page: Page, reads: Awaited<ReturnType<typeof holdOwnerReads>>, index: number) {
  const landed = page.waitForResponse(response => response.url().startsWith(`${SUPABASE_URL}/rest/v1/owner_state`) && response.request().method() === 'GET');
  reads.held[index].release();
  await landed;
  // The page renders what it read (or drops it) on its next tasks.
  await page.waitForTimeout(400);
}
/** A tab coming back to focus reads the owner (not within 2 s of the last owner read): a background update, for a page that is open. */
async function backgroundRead(page: Page) {
  await page.waitForTimeout(2_500);
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
}

async function openLive(page: Page) {
  await page.goto('/game/');
  await expectOwnerShown(page, 'Aster');
}
const titleButton = (page: Page) => menuDialog(page, 'My gladiator').getByRole('button', { name: /^Title: .*\. Choose your title$/ });
const pickerOf = (page: Page) => page.getByRole('dialog', { name: 'Choose your title', exact: true });
/** Waits for an opening slide or a sheet's rise (anything animating in `locator`) to end. */
const settled = (locator: Locator) => locator.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
/** Opens My gladiator and presses the Title button: the picker opens. */
async function openPicker(page: Page) {
  await settled(await openMenu(page, 'My gladiator'));
  const button = titleButton(page);
  await expect(button).toBeVisible();
  await button.click();
  const dialog = pickerOf(page);
  await expect(dialog).toBeVisible();
  return { button, dialog };
}
/** Patch 1.9 Task 31: the choices are paged (8 a page); a test that reads the whole list chooses Show 50, which holds all 36 on one page. */
const showAll = (dialog: Locator) => dialog.getByRole('combobox', { name: 'Rows per page' }).selectOption('50');
const wearButton = (dialog: Locator) => dialog.getByRole('button', { name: 'Wear title', exact: true });
const status = (page: Page) => page.getByTestId('title-status');
/** The Messages button in the corner chip (Task 11). */
const cornerChipMessages = (page: Page) => cornerChip(page).getByRole('button', { name: /^Messages(, \d+ new)?$/ });

test.describe('the Title button and "Choose your title" in live mode', () => {
  test.skip(production, 'Live mode uses the development-only intercepted Supabase transport.');

  test('opens the picker from the Title button', async ({ page }, testInfo) => {
    await watchFocus(page);
    const { commands } = await player(page);
    await openLive(page);
    const panel = await openMenu(page, 'My gladiator');
    await settled(panel);
    const button = titleButton(page);
    await expect(button).toHaveAccessibleName('Title: Founder. Choose your title');
    await expect(button).toContainText('TITLE');
    await expect(button).toContainText('Founder');
    expect(await contrastIssues(button), 'the Title button').toEqual([]);
    await a11yShot(page, testInfo, 'title-button');
    await button.click();
    const dialog = pickerOf(page);
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el => el.matches('dialog:modal'))).toBe(true);
    await expect(dialog.getByRole('heading', { name: 'Choose your title', exact: true })).toBeFocused();
    // The preview: how the camp and the menus show the choice (the worn title at first).
    await expect(dialog.getByText('IN THE CAMP', { exact: true })).toBeVisible();
    await expect(dialog.getByText('IN MENUS', { exact: true })).toBeVisible();
    await expect(dialog.getByTestId('title-preview')).toContainText('Founder');
    // Earned or All, Earned pressed.
    const which = dialog.getByRole('group', { name: 'Which titles', exact: true });
    await expect(which.getByRole('button', { name: 'Earned · 8', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(which.getByRole('button', { name: 'All · 36', exact: true })).toHaveAttribute('aria-pressed', 'false');
    // First "Wear nothing", then each family with its earned titles, the worn one chosen.
    const nothing = dialog.getByRole('group', { name: 'Wear nothing', exact: true });
    await expect(nothing.getByRole('radio', { name: 'No title', exact: true })).not.toBeChecked();
    await expect(nothing.getByText('Show your name only.', { exact: true })).toBeVisible();
    await showAll(dialog);
    await expect(dialog.getByRole('radio', { name: 'Founder', exact: true })).toBeChecked();
    await expect(dialog.getByRole('radio')).toHaveCount(9);
    await expect(dialog.getByRole('group', { name: 'Gear collection', exact: true }).getByRole('radio')).toHaveCount(2);
    await expect(dialog.getByRole('group', { name: 'Seasons', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('group', { name: 'Expeditions', exact: true })).toContainText('✓ Earned');
    await expect(dialog.getByRole('group', { name: 'Expeditions', exact: true })).toContainText('10 expeditions won');
    // Wear title is off while the choice is the worn one, and says why.
    await expect(wearButton(dialog)).toBeDisabled();
    await expect(dialog.getByText('You wear this now', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await expectNamedControls(dialog, 'the title picker');
    expect(await contrastIssues(dialog), 'the title picker').toEqual([]);
    await a11yShot(page, testInfo, 'title-picker-earned');
    // Another choice turns Wear title on; the preview follows it.
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    await expect(wearButton(dialog)).toBeEnabled();
    await expect(dialog.getByText('You wear this now', { exact: true })).toHaveCount(0);
    await expect(dialog.getByTestId('title-preview')).toContainText('Wanderer');
    await dialog.getByRole('radio', { name: 'No title', exact: true }).check();
    await expect(dialog.getByTestId('title-preview')).toContainText('No title');
    // Escape and × cancel: nothing is sent and the focus is back on the Title button.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await button.click();
    await expect(dialog).toBeVisible();
    // It opens on the worn title again.
    await expect(dialog.getByRole('radio', { name: 'Founder', exact: true })).toBeChecked();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await expect(panel).toBeVisible();
    expect(wears(commands)).toEqual([]);
    await expect(status(page)).toHaveText('');
    expect(await focusDrops(page)).toEqual([]);
  });

  test('wears another title', async ({ page }, testInfo) => {
    await watchFocus(page);
    const { commands, server } = await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    await wearButton(dialog).click();
    await expect(dialog).toBeHidden();
    expect(wears(commands)).toEqual([{ kind: 'wear-title', operationId: expect.stringMatching(/^[0-9a-f-]{36}$/), titleId: 'wanderer' }]);
    expect(server.worn).toBe('wanderer');
    await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
    await expect(button).toContainText('Wanderer');
    await expect(status(page)).toHaveAttribute('role', 'status');
    await expect(status(page)).toHaveText('You now wear Wanderer.');
    await expect(button).toBeFocused();
    expect(await contrastIssues(status(page)), 'the status line').toEqual([]);
    await a11yShot(page, testInfo, 'title-worn-status');
    // Opened again, it opens on Wanderer; No title is worn the same way, and the status says so.
    await button.click();
    await expect(dialog.getByRole('radio', { name: 'Wanderer', exact: true })).toBeChecked();
    await expect(status(page)).toHaveText('');
    await dialog.getByRole('radio', { name: 'No title', exact: true }).check();
    await wearButton(dialog).click();
    await expect(dialog).toBeHidden();
    await expect(button).toHaveAccessibleName('Title: No title. Choose your title');
    await expect(status(page)).toHaveText('You now wear no title.');
    expect(wears(commands)).toHaveLength(2);
    expect(wears(commands)[1]).toMatchObject({ kind: 'wear-title', titleId: null });
    expect(wears(commands)[1].operationId).not.toBe(wears(commands)[0].operationId);
    expect(await focusDrops(page)).toEqual([]);
  });

  test('shows locked titles in All', async ({ page }, testInfo) => {
    const { commands } = await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    const all = dialog.getByRole('button', { name: 'All · 36', exact: true });
    await all.click();
    await showAll(dialog);
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'Earned · 8', exact: true })).toHaveAttribute('aria-pressed', 'false');
    const expeditions = dialog.getByRole('group', { name: 'Expeditions', exact: true });
    const pathfinder = expeditions.getByTestId('locked-title').filter({ hasText: 'Pathfinder' });
    await expect(pathfinder).toBeVisible();
    await expect(pathfinder).toContainText('50 expeditions won');
    await expect(pathfinder).toContainText('34 of 50');
    // The lock is decoration: hidden from the accessibility tree.
    await expect(pathfinder.getByText('🔒', { exact: true })).toHaveAttribute('aria-hidden', 'true');
    // A locked title cannot be chosen: no radio, and a press on it changes nothing.
    await expect(dialog.getByRole('radio', { name: 'Pathfinder' })).toHaveCount(0);
    await pathfinder.click();
    await expect(dialog.getByRole('radio', { name: 'Founder', exact: true })).toBeChecked();
    await expect(wearButton(dialog)).toBeDisabled();
    // Every family is listed, every title once, and the earned ones are still radios.
    await expect(dialog.getByRole('group', { name: 'Seasons', exact: true })).toContainText('A season first place');
    await expect(dialog.getByRole('group', { name: 'Dungeons', exact: true })).toContainText('25 dungeon clears');
    await expect(dialog.getByRole('radio')).toHaveCount(9);
    await expect(dialog.getByTestId('locked-title')).toHaveCount(28);
    // Patch 1.7.1: a title nobody can earn by play is shown only to its holder.
    await expect(dialog.getByText('Game Master', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('High Ground', { exact: true })).toHaveCount(0);
    await expect(expeditions.getByTestId('locked-title').filter({ hasText: 'Troll-Slayer' })).toContainText('Opens at level 10');
    await expect(dialog.getByRole('group', { name: 'Wealth', exact: true }).getByTestId('locked-title').filter({ hasText: 'Patrician' })).toContainText('1,240 of 4,000');
    // The list ends with the titles that arrive later.
    const body = dialog.getByTestId('title-picker-body');
    await expect(body.locator(':scope > *').last()).toHaveText('4 more arrive later: 2 in the Deep, Outfitter with the new gear, and Legend-Bearer if a Legendary rarity ever comes.');
    expect(await contrastIssues(dialog), 'the title picker, All').toEqual([]);
    await body.locator('xpath=..').evaluate(el => { el.scrollTop = 520; });
    await a11yShot(page, testInfo, 'title-picker-all');
    // Earned again hides the locked ones.
    await dialog.getByRole('button', { name: 'Earned · 8', exact: true }).click();
    await expect(dialog.getByTestId('locked-title')).toHaveCount(0);
    expect(wears(commands)).toEqual([]);
  });

  // Patch 1.9 Task 31 (menus with Back and Next): the choices are 4 a page (fix round 1: 8 did not fit the dialog); Earned and All go back to page 1;
  // the choice survives page turns; the picker opens on the page that holds the worn title.
  test('shows 4 choices a page, goes back to page 1 for Earned and All, and keeps the choice across pages', async ({ page }) => {
    const { commands } = await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    const bar = dialog.getByRole('navigation', { name: 'Pages' });
    const choices = dialog.locator('[data-page-row]');
    const label = bar.locator('b').first();
    await expect(choices).toHaveCount(4);
    await expect(label).toHaveText('Page 1 of 3');
    await expect(dialog.getByRole('radio', { name: 'No title', exact: true })).toBeVisible();
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText('Page 2 of 3');
    await bar.getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(label).toHaveText('Page 1 of 3');
    await bar.getByRole('button', { name: 'Go to page 3', exact: true }).click();
    await expect(choices).toHaveCount(1);
    await dialog.getByRole('button', { name: 'All · 36', exact: true }).click();
    await expect(label).toHaveText('Page 1 of 10');
    await expect(choices).toHaveCount(4);
    // Choose No title on page 1, turn to the last page, come back: still chosen.
    await dialog.getByRole('radio', { name: 'No title', exact: true }).check();
    await bar.getByRole('button', { name: 'Go to page 10', exact: true }).click();
    await expect(dialog.getByText('4 more arrive later', { exact: false })).toBeVisible();
    await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: 'No title', exact: true })).toBeChecked();
    await dialog.getByRole('button', { name: 'Earned · 8', exact: true }).click();
    await expect(label).toHaveText('Page 1 of 3');
    expect(wears(commands)).toEqual([]);
  });

  // Final review M3: a title's radio is no text field, so PageDown and PageUp turn the choices' pages with it focused.
  test('PageDown and PageUp turn the pages with a title\'s radio focused', async ({ page }) => {
    await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    const label = dialog.getByRole('navigation', { name: 'Pages' }).locator('b').first();
    await expect(label).toHaveText('Page 1 of 3');
    await dialog.getByRole('radio', { name: 'No title', exact: true }).focus();
    await page.keyboard.press('PageDown');
    await expect(label).toHaveText('Page 2 of 3');
    await dialog.getByRole('radio').first().focus();
    await page.keyboard.press('PageUp');
    await expect(label).toHaveText('Page 1 of 3');
  });

  test('the line about titles that arrive later follows the rows of the last page, never a page of its own', async ({ page }) => {
    await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    await dialog.getByRole('button', { name: 'All · 36', exact: true }).click();
    const bar = dialog.getByRole('navigation', { name: 'Pages' });
    await expect(bar.locator('b').first()).toHaveText('Page 1 of 10');
    await expect(dialog.getByText('4 more arrive later')).toHaveCount(0);
    await bar.getByRole('button', { name: 'Go to page 10', exact: true }).click();
    await expect(dialog.getByText('4 more arrive later')).toBeVisible();
    await expect(dialog.locator('[data-page-row]').first()).toBeVisible();
  });

  // Patch 1.9 Task 36 (Avi, 2026-11-14): a tiny New mark on a title earned but not yet seen in the picker; seen once its row was on a page viewed there.
  const SEEN_KEY = 'cloudiator.titles-seen.v1';
  /** Aster's earned titles, as the device record holds them: everything but Moneyed (the last row of Earned, alone on page 3), unless `all`. */
  const seenRecord = (all = false) => ({ [ownerFixture.gladiatorId]: ASTER_TITLES.map(t => t.id).filter(id => all || id !== 'moneyed') });
  const seed = (page: Page, record: unknown) => page.context().addInitScript(([key, value]) => { localStorage.setItem(key as string, JSON.stringify(value)); }, [SEEN_KEY, record]);
  const toLastPage = (dialog: Locator) => dialog.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: 'Go to page 3', exact: true }).click();
  const newMarks = (dialog: Locator) => dialog.locator('[data-title-new]');

  test('a newly earned title shows New, as part of its name, and is gone the next time the picker opens', async ({ page }) => {
    await seed(page, seenRecord());
    await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await toLastPage(dialog);
    const moneyed = dialog.getByRole('radio', { name: /^Moneyed, new$/i });
    await expect(moneyed).toBeVisible();
    await expect(newMarks(dialog)).toHaveText(['New']);
    // The mark stays while the picker is open (turn away and back), and is gone after closing and reopening.
    await dialog.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await toLastPage(dialog);
    await expect(newMarks(dialog)).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await button.click();
    await toLastPage(dialog);
    await expect(dialog.getByRole('radio', { name: 'Moneyed', exact: true })).toBeVisible();
    await expect(newMarks(dialog)).toHaveCount(0);
  });

  test('after a quota failure the picker keeps local marks and reads another tab’s later seen titles', async ({ page, context }) => {
    const original = { [ownerFixture.gladiatorId]: ASTER_TITLES.map(title => title.id).filter(id => !['wanderer', 'moneyed'].includes(id)) };
    await page.addInitScript(({ key, original }) => {
      localStorage.setItem(key, JSON.stringify(original));
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('quota', 'QuotaExceededError');
        return write.call(this, name, value);
      };
    }, { key: SEEN_KEY, original });
    await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await expect(dialog.getByRole('radio', { name: /^Wanderer, new$/i })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    const other = await context.newPage();
    try {
      await other.goto('/');
      await other.evaluate(({ key, original, id }) => localStorage.setItem(key, JSON.stringify({ ...original, [id]: [...original[id], 'moneyed'] })),
        { key: SEEN_KEY, original, id: ownerFixture.gladiatorId });
      await page.bringToFront();
      await button.click();
      await expect(dialog.getByRole('radio', { name: 'Wanderer', exact: true })).toBeVisible();
      await toLastPage(dialog);
      await expect(dialog.getByRole('radio', { name: 'Moneyed', exact: true })).toBeVisible();
      await expect(newMarks(dialog)).toHaveCount(0);
    } finally { await other.close(); }
  });

  test('a new title on page 1 stays New when the picker opened on the worn title page, until page 1 is viewed', async ({ page }) => {
    // Moneyed is worn, so the picker opens on page 3; Wanderer (page 1) is new and has not been on screen.
    await seed(page, { [ownerFixture.gladiatorId]: ASTER_TITLES.map(t => t.id).filter(id => id !== 'wanderer') });
    await player(page, { worn: 'moneyed' });
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    const bar = dialog.getByRole('navigation', { name: 'Pages' });
    await expect(bar.locator('b').first()).toHaveText('Page 3 of 3');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await button.click();
    await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: /^Wanderer, new$/i })).toBeVisible();
    // Now page 1 has been viewed: the mark is gone the next time.
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await button.click();
    await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: 'Wanderer', exact: true })).toBeVisible();
    await expect(newMarks(dialog)).toHaveCount(0);
  });

  test('with no record on the device, nothing is marked', async ({ page }) => {
    await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    await showAll(dialog);
    await expect(dialog.getByRole('radio')).toHaveCount(9);
    await expect(newMarks(dialog)).toHaveCount(0);
  });

  test('a new title on a page the player never turned to stays New after closing', async ({ page }) => {
    await seed(page, seenRecord());
    await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await expect(newMarks(dialog)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await button.click();
    await toLastPage(dialog);
    await expect(newMarks(dialog)).toHaveCount(1);
  });

  test('the mark shows in All too, on a title earned and not seen, and not on a locked one', async ({ page }) => {
    await seed(page, seenRecord());
    await player(page);
    await openLive(page);
    const { dialog } = await openPicker(page);
    await dialog.getByRole('button', { name: 'All · 36', exact: true }).click();
    await showAll(dialog);
    await expect(newMarks(dialog)).toHaveCount(1);
    await expect(dialog.getByTestId('locked-title').locator('[data-title-new]')).toHaveCount(0);
    expect(await contrastIssues(dialog), 'the picker with a New mark').toEqual([]);
  });

  test('opens on the page that holds the worn title', async ({ page }) => {
    // Moneyed (Wealth) is one of the last rows of Earned (page 3 at 4 a page); worn, the picker opens there with it checked.
    await player(page, { worn: 'moneyed' });
    await openLive(page);
    const { dialog } = await openPicker(page);
    await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(1);
    await expect(dialog.getByRole('navigation', { name: 'Pages' }).locator('b').first()).not.toHaveText('Page 1 of 3');
  });

  // Task 31 fix round 1 (I1): a full page of choices does not scroll at the reference sizes (1280x720 and the 360x780 phone).
  for (const [name, size] of [['desktop 1280x720', { width: 1280, height: 720 }], ['phone 360x780', { width: 360, height: 780 }]] as const) {
    test(`a full page of choices fits the picker (${name})`, async ({ page }, testInfo) => {
      test.skip((testInfo.project.name === 'mobile') !== (size.width === 360), 'Each reference size runs in its own project: the touch layout at 360 x 780, the pointer layout at 1280 x 720.');
      await page.setViewportSize(size);
      await player(page);
      await openLive(page);
      const { dialog } = await openPicker(page);
      await settled(dialog);
      const scroller = dialog.getByTestId('title-picker-body').locator('xpath=..');
      const room = () => scroller.evaluate(el => ({ scroll: el.scrollHeight, client: el.clientHeight }));
      const earned = await room();
      for (const page of [1, 2, 3]) {
        await dialog.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: `Go to page ${page}`, exact: true }).click();
        const earnedPage = await room();
        expect.soft(earnedPage.scroll, `Earned page ${page}: ${JSON.stringify(earnedPage)}`).toBeLessThanOrEqual(earnedPage.client + 1);
      }
      expect.soft(earned.scroll, `Earned page 1: ${JSON.stringify(earned)}`).toBeLessThanOrEqual(earned.client + 1);
      await dialog.getByRole('button', { name: 'All · 36', exact: true }).click();
      const bar = dialog.getByRole('navigation', { name: 'Pages' });
      for (const page of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        await bar.getByRole('button', { name: `Go to page ${page}`, exact: true }).click();
        const all = await room();
        expect.soft(all.scroll, `All page ${page}: ${JSON.stringify(all)}`).toBeLessThanOrEqual(all.client + 1);
      }
    });
  }

  test('keeps the answer over an older owner read', async ({ page }) => {
    const { commands, ownerOf } = await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    const reads = await holdOwnerReads(page, ownerOf);
    try {
      // An owner read starts before the wear is answered (the server still says Founder), and is held.
      await backgroundRead(page);
      await expect.poll(() => reads.held.length).toBe(1);
      expect(reads.held[0].worn).toBe('founder');
      await wearButton(dialog).click();
      await expect(dialog).toBeHidden();
      // The answer shows at once, before any read after it has landed (the one the answer started is held too).
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
      await expect.poll(() => reads.held.length).toBe(2);
      expect(reads.held[1].worn).toBe('wanderer');
      // The older read lands after the answer: the button keeps Wanderer.
      await land(page, reads, 0);
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
      await expect(button).toContainText('Wanderer');
      await expect(status(page)).toHaveText('You now wear Wanderer.');
      // Then the newer one, which agrees.
      await land(page, reads, 1);
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
      expect(wears(commands)).toHaveLength(1);
    } finally {
      reads.stop();
    }
  });

  // AGENTS.md (React async state): a background update that arrives before the answer never decides what the answer shows.
  test('keeps the answer when a background read lands before it', async ({ page }) => {
    const { commands, ownerOf, holdWears, live } = await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    const release = holdWears();
    let reads: Awaited<ReturnType<typeof holdOwnerReads>> | null = null;
    try {
      await wearButton(dialog).click();
      await expect.poll(() => wears(commands).length).toBe(1);
      // While the wear is on its way, a background read lands with Founder (the title is not stored yet).
      const owners = live.count('owner_state');
      const landed = page.waitForResponse(response => response.url().startsWith(`${SUPABASE_URL}/rest/v1/owner_state`));
      await backgroundRead(page);
      await landed;
      expect(live.count('owner_state')).toBeGreaterThan(owners);
      await expect(dialog).toBeVisible();
      await expect(wearButton(dialog)).toHaveAttribute('aria-disabled', 'true');
      // Then the answer: Wanderer, at once, while the read it starts is held.
      reads = await holdOwnerReads(page, ownerOf);
      release();
      await expect(dialog).toBeHidden();
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
      await expect.poll(() => reads!.held.length).toBe(1);
      await page.waitForTimeout(400);
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
      await land(page, reads, 0);
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
    } finally {
      release();
      reads?.stop();
    }
  });

  // Task 11 (fold-in from Task 10's review): Chrome closes a modal dialog on a repeated Escape with no user activation in between (a cancel
  // event that cannot be cancelled), so the picker can be gone while the wear is sent. The shell still hears the answer: the Title button shows the title at once.
  test('a wear accepted after the dialog was closed during the send still shows', async ({ page }) => {
    const { commands, server, holdWears } = await player(page);
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    const release = holdWears();
    try {
      await wearButton(dialog).click();
      await expect.poll(() => wears(commands).length).toBe(1);
      // The dialog's own Escape does nothing while the wear is sent; after a cancelled one or two (Chrome's anti-abuse rule, with no user
      // activation in between) Chrome closes the modal dialog with a cancel event that cannot be cancelled.
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      for (let press = 0; press < 5 && await dialog.isVisible(); press++) await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(button).toHaveAccessibleName('Title: Founder. Choose your title');
      release();
      await expect.poll(() => server.worn).toBe('wanderer');
      await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title', { timeout: 3_000 });
      expect(wears(commands)).toHaveLength(1);
    } finally {
      release();
    }
  });

  // Task 11 (ruling SI2, Review Focus 5): a notice's Wear button follows the same answered wear as the Title button, so an owner read that
  // started before the answer never puts Founder back on it.
  test.describe('a notice\'s Wear button', () => {
    const OUTPOST_ID = '00000000-0000-4000-8000-000000000044';
    const outpost: LiveNotification = { expeditionId: 'outpost', summary: { activityId: OUTPOST_ID, resolvedKind: 'expedition', result: 'victory', success: true,
      rewards: { money: 90, xp: 120, renown: 0, attributePoints: 0, items: [], overflowMoney: 0 }, receiptId: '00000000-0000-4000-9000-000000000044',
      settledAtMs: worldFixture.serverNowMs - 5 * 60_000, replayExpiry: { state: 'expired' } } satisfies ActivitySummary };
    /** Aster's 8 history titles and Pathfinder, which the Outpost expedition earned. */
    const setup = { notifications: [outpost], extra: [{ id: 'pathfinder', earnedAtMs: outpost.summary.settledAtMs, activityId: OUTPOST_ID, source: 'result' as const, detail: null }] };
    async function openNotices(page: Page) {
      await cornerChipMessages(page).click();
      const panel = page.getByRole('region', { name: 'Messages', exact: true });
      await panel.getByRole('tab', { name: /^Notifications/ }).click();
      const wear = panel.getByRole('button', { name: 'Wear Pathfinder', exact: true });
      await expect(wear).toHaveAttribute('aria-pressed', 'false');
      return { panel, wear, history: panel.locator('[data-title-notice="history"]') };
    }

    test('keeps the answer over an older owner read', async ({ page }) => {
      const { commands, ownerOf } = await player(page, setup);
      await openLive(page);
      const { wear, history } = await openNotices(page);
      const reads = await holdOwnerReads(page, ownerOf);
      try {
        // An owner read starts before the wear is answered (the server still says Founder), and is held.
        await backgroundRead(page);
        await expect.poll(() => reads.held.length).toBe(1);
        expect(reads.held[0].worn).toBe('founder');
        await wear.click();
        // The answer shows at once, before any read after it has landed.
        await expect(wear).toHaveText('Worn ✓');
        await expect(wear).toHaveAttribute('aria-pressed', 'true');
        await expect(history.getByText('You now wear Pathfinder.', { exact: true })).toBeVisible();
        await expect.poll(() => reads.held.length).toBe(2);
        expect(reads.held[1].worn).toBe('pathfinder');
        // The older read lands after the answer: the notice keeps Worn ✓.
        await land(page, reads, 0);
        await expect(wear).toHaveText('Worn ✓');
        await expect(wear).toHaveAttribute('aria-pressed', 'true');
        await expect(history.getByText('You now wear Pathfinder.', { exact: true })).toBeVisible();
        await land(page, reads, 1);
        await expect(wear).toHaveAttribute('aria-pressed', 'true');
        expect(wears(commands)).toHaveLength(1);
      } finally {
        reads.stop();
      }
    });

    // AGENTS.md (React async state): a background update that arrives before the answer never decides what the answer shows.
    test('keeps the answer when a background read lands before it', async ({ page }) => {
      const { commands, ownerOf, holdWears, live } = await player(page, setup);
      await openLive(page);
      const { wear } = await openNotices(page);
      const release = holdWears();
      let reads: Awaited<ReturnType<typeof holdOwnerReads>> | null = null;
      try {
        await wear.click();
        await expect.poll(() => wears(commands).length).toBe(1);
        await expect(wear).toHaveAttribute('aria-disabled', 'true');
        // While the wear is on its way, a background read lands with Founder (the title is not stored yet).
        const owners = live.count('owner_state');
        const landed = page.waitForResponse(response => response.url().startsWith(`${SUPABASE_URL}/rest/v1/owner_state`));
        await backgroundRead(page);
        await landed;
        expect(live.count('owner_state')).toBeGreaterThan(owners);
        await expect(wear).toHaveText('Wear');
        // Then the answer: Worn ✓ at once, while the read it starts is held.
        reads = await holdOwnerReads(page, ownerOf);
        release();
        await expect(wear).toHaveText('Worn ✓');
        await expect.poll(() => reads!.held.length).toBe(1);
        await page.waitForTimeout(400);
        await expect(wear).toHaveAttribute('aria-pressed', 'true');
        await land(page, reads, 0);
        await expect(wear).toHaveAttribute('aria-pressed', 'true');
        expect(wears(commands)).toHaveLength(1);
      } finally {
        release();
        reads?.stop();
      }
    });

    // S-01 (2.0): a notice's Wear says the same as the picker when the day of free changes is used up, on its line.
    test('says on its line when the day of free changes is used up, and the next press is a new operation (S-01)', async ({ page }) => {
      const { commands, server } = await player(page, { ...setup, replies: ['daily-limit'] });
      await openLive(page);
      const { panel, wear } = await openNotices(page);
      await wear.click();
      const line = panel.locator('[data-title-line="pathfinder"]');
      await expect(line.getByRole('alert')).toHaveText('Too many changes today. Try again tomorrow.');
      await expect(wear).toHaveText('Wear');
      await expect(wear).toHaveAttribute('aria-pressed', 'false');
      expect(server.worn).toBe('founder');
      await wear.click();
      await expect(wear).toHaveText('Worn ✓');
      const [refused, accepted] = wears(commands);
      expect(accepted).toMatchObject({ titleId: 'pathfinder' });
      expect(accepted.operationId).not.toBe(refused.operationId);
    });
  });

  // Patch 1.7.1: a title the Game Master gave (source `award`) is listed only for its holder; All counts what is shown.
  test.describe('a hand-given title', () => {
    const holder = { extra: [structuredClone(ASTER_AWARD)] };

    test('is listed for its holder with 37 visible titles and nine earned', async ({ page }, testInfo) => {
      const { commands } = await player(page, holder);
      await openLive(page);
      const { dialog } = await openPicker(page);
      await showAll(dialog);
      const which = dialog.getByRole('group', { name: 'Which titles', exact: true });
      await expect(which.getByRole('button', { name: 'Earned · 9', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(which.getByRole('button', { name: 'All · 37', exact: true })).toBeVisible();
      const special = dialog.getByRole('group', { name: 'Special', exact: true });
      await expect(special.getByRole('radio', { name: 'Game Master', exact: true })).toBeVisible();
      await expect(special).toContainText("The game's Game Master");
      await expect(dialog.getByText('High Ground', { exact: true })).toHaveCount(0);
      await which.getByRole('button', { name: 'All · 37', exact: true }).click();
      await showAll(dialog);
      await expect(dialog.getByRole('radio')).toHaveCount(10);
      await expect(dialog.getByTestId('locked-title')).toHaveCount(28);
      await expect(dialog.getByRole('group', { name: 'Special', exact: true }).getByRole('radio', { name: 'Game Master', exact: true })).toBeVisible();
      await expect(dialog.getByText('High Ground', { exact: true })).toHaveCount(0);
      await a11yShot(page, testInfo, 'title-picker-holder-all');
      // It can be worn like any held title.
      await dialog.getByRole('radio', { name: 'Game Master', exact: true }).check();
      await wearButton(dialog).click();
      await expect(dialog).toBeHidden();
      await expect(status(page)).toHaveText('You now wear Game Master.');
      expect(wears(commands)).toMatchObject([{ kind: 'wear-title', titleId: 'game-master' }]);
    });

    test('arrives in Notifications as an own-title notice with Wear', async ({ page }, testInfo) => {
      const { commands } = await player(page, holder);
      await openLive(page);
      await cornerChipMessages(page).click();
      const panel = page.getByRole('region', { name: 'Messages', exact: true });
      await panel.getByRole('tab', { name: /^Notifications/ }).click();
      const notice = panel.locator(`[data-title-notice="award:${ASTER_AWARD.earnedAtMs}"]`);
      await expect(notice).toBeVisible();
      await expect(notice.locator('[data-notice-title]')).toHaveText('New title: Game Master');
      await expect(notice.locator('[data-title-line="game-master"]')).toContainText("The game's Game Master");
      const wear = notice.getByRole('button', { name: 'Wear Game Master', exact: true });
      await expect(wear).toHaveAttribute('aria-pressed', 'false');
      await a11yShot(page, testInfo, 'title-notice-award');
      await wear.click();
      await expect(wear).toHaveText('Worn ✓');
      expect(wears(commands)).toMatchObject([{ kind: 'wear-title', titleId: 'game-master' }]);
    });

    test('fits a phone for a holder', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await player(page, holder);
      await openLive(page);
      const { dialog } = await openPicker(page);
      await settled(dialog);
      await dialog.getByRole('button', { name: 'All · 37', exact: true }).click();
      await showAll(dialog);
      await expect(dialog.getByRole('radio', { name: 'Game Master', exact: true })).toBeAttached();
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await a11yShot(page, testInfo, 'title-picker-holder-360');
    });
  });

  test('says when a wear is refused', async ({ page }) => {
    await watchFocus(page);
    const { commands, server } = await player(page, { replies: ['invalid'] });
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    await wearButton(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText('That title could not be worn. Try again.');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Wanderer', exact: true })).toBeChecked();
    await expect(wearButton(dialog)).toBeEnabled();
    expect(server.worn).toBe('founder');
    expect(await contrastIssues(dialog), 'the picker with the error').toEqual([]);
    // The button behind it is unchanged.
    await expect(page.locator('[data-title-button]')).toHaveAttribute('aria-label', 'Title: Founder. Choose your title');
    // A refusal decided the matter: the next try is a new command, and it wears.
    await wearButton(dialog).click();
    await expect(dialog).toBeHidden();
    const [refused, accepted] = wears(commands);
    expect(accepted.operationId).not.toBe(refused.operationId);
    await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
    await expect(status(page)).toHaveText('You now wear Wanderer.');
    expect(await focusDrops(page)).toEqual([]);
  });

  // S-01 (2.0): the look, the worn title and the tournament entry share 200 changes a game day; over it the server answers daily-limit (409)
  // and writes nothing. The picker says so word for word and keeps the worn title; the next try is a new operation.
  test('says when the day of free changes is used up, keeps the title, and the next try is a new operation (S-01)', async ({ page }) => {
    await watchFocus(page);
    const { commands, server } = await player(page, { replies: ['daily-limit'] });
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await dialog.getByRole('radio', { name: 'Wanderer', exact: true }).check();
    await wearButton(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText('Too many changes today. Try again tomorrow.');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Wanderer', exact: true })).toBeChecked();
    expect(server.worn).toBe('founder');
    await expect(page.locator('[data-title-button]')).toHaveAttribute('aria-label', 'Title: Founder. Choose your title');
    await wearButton(dialog).click();
    await expect(dialog).toBeHidden();
    const [refused, accepted] = wears(commands);
    expect(accepted).toMatchObject({ titleId: 'wanderer' });
    expect(accepted.operationId).not.toBe(refused.operationId);
    await expect(button).toHaveAccessibleName('Title: Wanderer. Choose your title');
    expect(await focusDrops(page)).toEqual([]);
  });

  test('fits a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await player(page);
    await openLive(page);
    await settled(await openMenu(page, 'My gladiator'));
    const button = titleButton(page);
    await expect(button).toBeVisible();
    const target = (await button.boundingBox())!;
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.x + target.width).toBeLessThanOrEqual(360);
    expect(await noHorizontalScroll(page)).toBe(true);
    await a11yShot(page, testInfo, 'title-button-360');
    await button.click();
    const dialog = pickerOf(page);
    await expect(dialog).toBeVisible();
    // The dialog fills the screen less a 10–14 px margin (measured once its opening slide has ended).
    await settled(dialog);
    const box = (await dialog.boundingBox())!;
    for (const [edge, gap] of [['left', box.x], ['top', box.y], ['right', 360 - box.x - box.width], ['bottom', 740 - box.y - box.height]] as const) {
      expect(gap, edge).toBeGreaterThanOrEqual(10);
      expect(gap, edge).toBeLessThanOrEqual(14);
    }
    // Wear title and Cancel are in view before any scroll, 44 px tall.
    const footTargets = async () => {
      for (const name of ['Wear title', 'Cancel']) {
        const b = (await dialog.getByRole('button', { name, exact: true }).boundingBox())!;
        expect(b.height, name).toBeGreaterThanOrEqual(44);
        expect(b.y, name).toBeGreaterThanOrEqual(box.y);
        expect(b.y + b.height, name).toBeLessThanOrEqual(box.y + box.height);
        expect(b.x + b.width, name).toBeLessThanOrEqual(360);
      }
    };
    await footTargets();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await a11yShot(page, testInfo, 'title-picker-360-earned');
    // In All the titles scroll inside the body; the preview stays at the top and the foot at the bottom.
    await dialog.getByRole('button', { name: 'All · 36', exact: true }).click();
    await showAll(dialog);
    // Task 31: the scrolling part is the paging surface's body, the parent of the list; a page of 8 still scrolls on this short phone.
    const body = dialog.getByTestId('title-picker-body').locator('xpath=..');
    expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const preview = dialog.getByTestId('title-preview');
    const before = (await preview.boundingBox())!;
    await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await preview.boundingBox()).toEqual(before);
    await footTargets();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await a11yShot(page, testInfo, 'title-picker-360-all');
  });

  // A regression guard (ruling R4): it passed before the button existed, and keeps a visitor without one.
  test('has no Title button for a visitor', async ({ page, context }) => {
    await quietArrivals(context);
    await routeLiveReads(context, { world: { ...worldFixture, revision: 'live-1' } });
    await page.goto('/game/');
    const panel = await openMenu(page, 'My gladiator');
    await expect(panel.getByRole('heading', { name: 'A legend awaits' })).toBeVisible();
    await expect(page.locator('[data-title-button]')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^Title:/ })).toHaveCount(0);
  });

  // Ruling D2: the picker reads the owner's prestige and names Champion's latest first place in the menus' preview; the button and the camp
  // preview say "Champion".
  test('names Champion with its latest first place in the menus preview', async ({ page }) => {
    const award: PrestigeAward = { seasonId: '1', league: 'silver', place: 1, badge: 'gold', title: 'champion' };
    const actor = worldFixture.actors.find(a => a.gladiatorId === ownerFixture.gladiatorId)!;
    const profile: PublicProfile = { actor: structuredClone(actor), combatStrength: 400, rating: 1000, prestige: [award] };
    await player(page, { worn: 'champion', profiles: { [ownerFixture.gladiatorId]: profile },
      extra: [{ id: 'champion', earnedAtMs: worldFixture.serverNowMs, activityId: null, source: 'season', detail: { seasonIndex: 1, league: 'silver', place: 1 } }] });
    await openLive(page);
    const { button, dialog } = await openPicker(page);
    await expect(button).toHaveAccessibleName('Title: Champion. Choose your title');
    const preview = dialog.getByTestId('title-preview');
    await expect(preview.getByTestId('menu-title')).toHaveText(titleText(award)!);
    await expect(preview.getByTestId('camp-title')).toHaveText('Champion');
    await expect(dialog.getByRole('radio', { name: 'Champion', exact: true })).toBeChecked();
    await expect(dialog.getByRole('button', { name: 'Earned · 9', exact: true })).toBeVisible();
  });
});

test.describe('the Title button in the fixture preview', () => {
  test.skip(production, 'The production export carries no fixture preview data.');

  test('the preview, which takes no commands, says so and keeps the title', async ({ page, context }) => {
    await quietArrivals(context);
    await page.goto('/game/?mode=fixture');
    await expectOwnerShown(page, 'Aster');
    const { button, dialog } = await openPicker(page);
    await expect(button).toHaveAccessibleName('Title: Founder. Choose your title');
    await expect(dialog.getByRole('button', { name: 'Earned · 8', exact: true })).toBeVisible();
    await dialog.getByRole('radio', { name: 'Tiro', exact: true }).check();
    await wearButton(dialog).click();
    await expect(dialog.getByRole('alert')).toHaveText('Title changes are unavailable in this preview. Your title is unchanged.');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(button).toHaveAccessibleName('Title: Founder. Choose your title');
  });

  // A regression guard (ruling R4): it passed before the button existed.
  test('has no Title button for the visitor preview', async ({ page, context }) => {
    await quietArrivals(context);
    await page.goto('/game/?mode=fixture&as=visitor');
    const panel = await openMenu(page, 'My gladiator');
    await expect(panel.getByRole('heading', { name: 'A legend awaits' })).toBeVisible();
    await expect(page.locator('[data-title-button]')).toHaveCount(0);
  });
});
