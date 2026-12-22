import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import type { ClaimWelcomeGiftCommand, WelcomeGiftValue } from '../../supabase/functions/_shared/contracts/commands';
import type { OwnerState, WelcomeGiftStatus } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { emptyWorld, isPresence, routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';
import { campReady, closeMenu, expectOwnerShown, joinButton, menuDialog, openMenu } from './shell-helpers';
import { noHorizontalScroll } from './a11y-helpers';

// Patch 2.0.3 (SQL64, M56; Avi, 2026-12-09): the Welcome gift card. A new player's camp opens it once per page load until the gift is
// claimed; the server decides (claim-welcome-gift), the card only shows its answer.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const NOW = worldFixture.serverNowMs;
const VALUE: WelcomeGiftValue = { healthPotions: 3, staminaPotions: 3, gold: 100 };
const TITLE = `Welcome to the camp, ${ownerFixture.name}!`;
const CLAIMED = 'Added to your bag: 3 Health potions, 3 Stamina potions and 100 gold.';
const WAITING = 'A new slot is starting. Your gift comes in a minute.';
const STILL_BUSY = 'The camp is still busy. Try again in a minute.';
const card = (page: Page) => page.locator('[data-welcome-gift]');
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
type Reply = 'ok' | 'inventory-full' | 'redeemed' | 'unavailable' | 'processing';

/** A signed-in player whose welcome_gift_state says `gift` (or a failed read); the command route stands in for SQL64's claim. */
async function player(page: Page, options: { gift?: WelcomeGiftStatus; failRead?: boolean; replies?: Reply[]; noWebGL?: boolean; clock?: boolean } = {}) {
  if (options.clock) await page.clock.install();
  const user = await seedSession(page.context());
  let owner: OwnerState = { ...structuredClone(ownerFixture), currentActivity: null, processedSlotIndex: Math.floor(NOW / 4_800_000) };
  owner.inbox = { ...owner.inbox, notificationsSeenMs: NOW };
  const live = await routeLiveReads(page.context(), { world: emptyWorld(NOW), owner, ownerAccountId: user.id, serverNowMs: () => NOW,
    ...(options.gift ? { welcomeGift: options.gift } : {}) });
  if (options.failRead) live.fail('welcome_gift_state');
  await page.addInitScript(({ id, since }) => localStorage.setItem('cloudiator.away-seen.v1', JSON.stringify({ [id]: since })),
    { id: owner.gladiatorId, since: NOW });
  const commands: ClaimWelcomeGiftCommand[] = [];
  const replies = [...(options.replies ?? [])];
  await page.context().route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const body = route.request().postDataJSON();
    const answer = (status: number, json: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, json });
    if (body.kind !== 'claim-welcome-gift') return route.fallback();
    commands.push(body);
    const reply = replies.shift() ?? 'ok';
    if (reply === 'unavailable') return answer(503, { ok: false, code: 'unavailable' });
    if (reply === 'processing') return answer(409, { ok: false, code: 'processing', retryAfterMs: 300 });
    if (reply !== 'ok') return answer(409, { ok: false, code: reply });
    owner = { ...owner, wallets: { ...owner.wallets, money: owner.wallets.money + VALUE.gold } };
    live.setOwner(owner);
    live.setWelcomeGift('claimed');
    return answer(200, { ok: true, receiptId: randomUUID(), value: VALUE });
  });
  if (options.noWebGL) {
    // A device that cannot draw the camp (no WebGL): the shell's no-scene mode, menus still work.
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
      } as typeof original;
    });
  }
  await load(page, options.noWebGL);
  return { live, commands, setOwner: (next: OwnerState) => { owner = next; live.setOwner(next); }, owner: () => owner };
}
async function load(page: Page, noWebGL = false) {
  await page.goto('/game/');
  if (noWebGL) await expect(page.getByText(/needs WebGL/)).toBeVisible({ timeout: 30_000 });
  else await campReady(page);
  await expectOwnerShown(page, ownerFixture.name);
}

test.describe('Welcome gift with the live transport', () => {
  test.skip(production, 'Uses the development-only player transport.');

  test('shows the welcome gift to a new player and claims it once (welcome gift)', async ({ page }) => {
    const { live, commands } = await player(page, { gift: 'ready' });
    const dialog = page.getByRole('dialog', { name: TITLE, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-welcome-gift', '');
    await expect(dialog.getByText('Welcome gift', { exact: true })).toBeVisible();
    await expect(dialog.getByText('A starter pack for your first days. It goes straight to your bag.', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'In the gift' }).getByRole('listitem'))
      .toHaveText(['× 3Health potion', '× 3Stamina potion', '100Gold']);
    await expect(dialog.getByText('One gift per gladiator. If you close it, it waits here for your next visit.', { exact: true })).toBeVisible();
    await expect(button(page, 'Claim gift')).toBeFocused();
    await expect(button(page, 'Later')).toBeVisible();
    await expect(button(page, 'Close')).toHaveText('×');
    const reads = live.count('owner_state');
    await button(page, 'Claim gift').click();
    await expect(dialog.getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toEqual([{ kind: 'claim-welcome-gift', operationId: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    await expect.poll(() => live.count('owner_state')).toBeGreaterThan(reads);
    await expect(button(page, 'Open bag')).toBeFocused();
    // The claimed card has two ways to close it: the × (named Close) and the Close button beside Open bag.
    await button(page, 'Close').last().click();
    await expect(card(page)).toHaveCount(0);
    await load(page);
    await expect.poll(() => live.count('welcome_gift_state')).toBe(2);
    await expect(card(page)).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });

  test('Later, × and Escape hide the card until the next load (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready' });
    await button(page, 'Later').click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-camp-view] [role="application"]')).toBeFocused();
    await load(page);
    await expect(card(page)).toBeVisible();
    await button(page, 'Close').click();
    await expect(card(page)).toHaveCount(0);
    await load(page);
    await expect(button(page, 'Claim gift')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    expect(commands).toEqual([]);
  });

  test('a full bag shows Open bag; the card returns when the bag closes (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready', replies: ['inventory-full', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('Your bag is full. Make room for the potions, then claim again. The gift keeps waiting.');
    await expect(button(page, 'Open bag')).toBeFocused();
    await expect(button(page, 'Later')).toBeVisible();
    await expect(button(page, 'Claim gift')).toHaveCount(0);
    await button(page, 'Open bag').click();
    await expect(menuDialog(page, 'Inventory and shops')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await closeMenu(page);
    await expect(button(page, 'Claim gift')).toBeVisible();
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toHaveLength(2);
    expect(commands[0].operationId).not.toBe(commands[1].operationId);
  });

  test('a redeemed answer closes the card for good (welcome gift)', async ({ page }) => {
    const { commands, live, setOwner, owner } = await player(page, { gift: 'ready', replies: ['redeemed'] });
    // Claimed in another tab meanwhile: this tab's wallet is out of date until it reads the owner again.
    setOwner({ ...owner(), wallets: { ...owner().wallets, money: owner().wallets.money + VALUE.gold } });
    const reads = live.count('owner_state');
    await button(page, 'Claim gift').click();
    await expect(card(page)).toHaveCount(0);
    await expect.poll(() => live.count('owner_state'), { timeout: 3_000 }).toBeGreaterThan(reads);
    await openMenu(page, 'Inventory and shops');
    await closeMenu(page);
    await expect(card(page)).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });

  test('retries a busy server once with the same operation (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready', replies: ['processing', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual(commands[0]);
  });

  // 2.0.6 Task 14: a claim made while a slot starts waits for the server and claims itself. The page clock is faked, so each 10 s wait is
  // one fast-forward once the sends so far have been answered (`sent` of them).
  async function nextTry(page: Page, commands: ClaimWelcomeGiftCommand[], sent: number) {
    await expect.poll(() => commands.length).toBe(sent);
    await page.waitForTimeout(250);
    await page.clock.fastForward(10_000);
  }

  test('a claim while a slot starts shows a waiting line, then the gift, all with one operation (welcome gift)', async ({ page }, testInfo) => {
    const { commands } = await player(page, { gift: 'ready', replies: ['processing', 'processing', 'processing'], clock: true });
    await button(page, 'Claim gift').click();
    await expect(button(page, 'Claiming…')).toBeDisabled();
    await expect(card(page).getByRole('status')).toHaveText(WAITING);
    await expect(button(page, 'Waiting…')).toBeDisabled();
    await expect(button(page, 'Later')).toBeEnabled();
    expect(commands).toHaveLength(2);
    if (process.env.TASK_SHOTS) await page.screenshot({ path: `${process.env.TASK_SHOTS}/welcome-gift-waiting-${testInfo.project.name}.png` });
    await nextTry(page, commands, 2);
    await expect(card(page).getByRole('status')).toHaveText(WAITING);
    await nextTry(page, commands, 3);
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(new Set(commands.map(c => c.operationId)).size).toBe(1);
    await expect(button(page, 'Open bag')).toBeFocused();
  });

  for (const how of ['Later', '×', 'Escape'] as const) {
    test(`${how} while it waits closes the card and stops the tries (welcome gift)`, async ({ page }) => {
      const { commands } = await player(page, { gift: 'ready', replies: Array(8).fill('processing'), clock: true });
      await button(page, 'Claim gift').click();
      await expect(card(page).getByRole('status')).toHaveText(WAITING);
      await expect(button(page, 'Later')).toBeFocused();
      if (how === 'Escape') await page.keyboard.press('Escape');
      else await (how === 'Later' ? button(page, 'Later') : button(page, 'Close')).click();
      await expect(card(page)).toHaveCount(0);
      for (let i = 0; i < 3; i += 1) { await page.waitForTimeout(250); await page.clock.fastForward(10_000); }
      await page.waitForTimeout(250);
      expect(commands).toHaveLength(2);
      // A new load offers the gift as usual, and Claim works again.
      await load(page);
      await expect(button(page, 'Claim gift')).toBeEnabled();
    });
  }

  test('a busy server for the whole wait ends with the busy alert and Claim gift back (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready', replies: Array(30).fill('processing'), clock: true });
    await button(page, 'Claim gift').click();
    for (let sent = 2; sent <= 14; sent += 1) {
      if (await card(page).getByRole('alert').count()) break;
      await nextTry(page, commands, sent);
    }
    await expect(card(page).getByRole('alert')).toHaveText(STILL_BUSY);
    await expect(button(page, 'Claim gift')).toBeEnabled();
    await expect(card(page).getByText(WAITING)).toHaveCount(0);
    expect(commands.length).toBeLessThanOrEqual(14);
    expect(new Set(commands.map(c => c.operationId)).size).toBe(1);
  });

  test('an unanswered claim is sent again with the same operation, so a claim that went through shows the gift (welcome gift)', async ({ page }) => {
    // The first send's answer is lost (the gateway reports unavailable): the server may have claimed it. Claim again replays that
    // operation (command-attempt.ts keepsAttempt), so the player sees the gift instead of an "already claimed" close.
    const { commands } = await player(page, { gift: 'ready', replies: ['unavailable', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('The gift could not be claimed. Try again in a moment.');
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toHaveLength(2);
    expect(commands[1].operationId).toBe(commands[0].operationId);
  });

  test('shows and claims the gift where the camp cannot be drawn (no WebGL) (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready', noWebGL: true });
    await expect(card(page)).toBeVisible();
    await expect(button(page, 'Claim gift')).toBeFocused();
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    await button(page, 'Close').last().click();
    await expect(card(page)).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });

  test('another refusal shows a one-line alert and keeps Claim (welcome gift)', async ({ page }) => {
    const { commands } = await player(page, { gift: 'ready', replies: ['unavailable'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('The gift could not be claimed. Try again in a moment.');
    await expect(button(page, 'Claim gift')).toBeEnabled();
    expect(commands).toHaveLength(1);
  });

  for (const gift of ['claimed', 'none'] as const) {
    test(`nothing for a ${gift} gift (welcome gift)`, async ({ page }) => {
      const { live } = await player(page, { gift });
      await expect.poll(() => live.count('welcome_gift_state')).toBe(1);
      await expect(card(page)).toHaveCount(0);
    });
  }

  test('nothing for a failed read (welcome gift)', async ({ page }) => {
    const { live } = await player(page, { gift: 'ready', failRead: true });
    await expect.poll(() => live.count('welcome_gift_state')).toBeGreaterThan(0);
    await expect(card(page)).toHaveCount(0);
  });

  test('nothing for a visitor (welcome gift)', async ({ page }) => {
    const live = await routeLiveReads(page.context(), { world: emptyWorld(NOW), serverNowMs: () => NOW, welcomeGift: 'ready' });
    await page.goto('/game/');
    await campReady(page);
    await expect(joinButton(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect(live.count('welcome_gift_state')).toBe(0);
  });

  test('fits 360 px with no horizontal scroll (welcome gift)', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await player(page, { gift: 'ready' });
    await expect(card(page)).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    const box = (await card(page).boundingBox())!, width = page.viewportSize()!.width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    if (testInfo.project.name === 'mobile') expect(Math.abs(box.width - (width - 16))).toBeLessThanOrEqual(1);
    for (const name of ['Claim gift', 'Later']) expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

test('nothing in the fixture preview (welcome gift)', async ({ page }) => {
  test.skip(production, 'The fixture preview is development-only.');
  await page.goto('/game/?mode=fixture');
  await campReady(page);
  await expect(card(page)).toHaveCount(0);
});
