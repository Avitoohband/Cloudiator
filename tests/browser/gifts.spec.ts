import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import type { ClaimGiftCommand, GiftValue } from '../../supabase/functions/_shared/contracts/commands';
import type { OpenGift, OwnerState, WelcomeGiftStatus } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { emptyWorld, isPresence, routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';
import { campReady, closeMenu, expectOwnerShown, joinButton, menuDialog } from './shell-helpers';
import { noHorizontalScroll } from './a11y-helpers';

// Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the reusable gift card, the Welcome gift card's twin. The first gift is the apology for the
// frozen day of 20 December. The server decides (claim-gift); the card only shows its answer. Run in the release gate.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const NOW = worldFixture.serverNowMs;
const APOLOGY: OpenGift = { giftId: 'frozen-day-apology', title: 'Sorry about the frozen day', message: 'The game stopped for a day on 20 December. This is for your patience.',
  gold: 200, healthPotions: 3, staminaPotions: 3, refillStamina: true, closesAtMs: Date.UTC(2026, 0, 5) };
const VALUE: GiftValue = { giftId: APOLOGY.giftId, gold: 200, healthPotions: 3, staminaPotions: 3, staminaRefilled: true };
const CLAIMED = 'Added: 3 Health potions, 3 Stamina potions, 200 gold and full stamina.';
const WAITING = 'A new slot is starting. Your gift comes in a minute.';
const STILL_BUSY = 'The camp is still busy. Try again in a minute.';
const card = (page: Page) => page.locator('[data-gift]');
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
type Reply = 'ok' | 'inventory-full' | 'redeemed' | 'expired' | 'unavailable' | 'processing';

/** A signed-in player whose open_gifts says `gifts`; the command route stands in for SQL72's claim. */
async function player(page: Page, options: { gifts?: OpenGift[]; welcome?: WelcomeGiftStatus; failRead?: boolean; replies?: Reply[]; clock?: boolean } = {}) {
  if (options.clock) await page.clock.install();
  const user = await seedSession(page.context());
  let owner: OwnerState = { ...structuredClone(ownerFixture), currentActivity: null, processedSlotIndex: Math.floor(NOW / 4_800_000) };
  owner.inbox = { ...owner.inbox, notificationsSeenMs: NOW };
  const live = await routeLiveReads(page.context(), { world: emptyWorld(NOW), owner, ownerAccountId: user.id, serverNowMs: () => NOW,
    ...(options.gifts ? { gifts: options.gifts } : {}), ...(options.welcome ? { welcomeGift: options.welcome } : {}) });
  if (options.failRead) live.fail('open_gifts');
  await page.addInitScript(({ id, since }) => localStorage.setItem('cloudiator.away-seen.v1', JSON.stringify({ [id]: since })),
    { id: owner.gladiatorId, since: NOW });
  const commands: ClaimGiftCommand[] = [];
  const replies = [...(options.replies ?? [])];
  await page.context().route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const body = route.request().postDataJSON();
    const answer = (status: number, json: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, json });
    if (body.kind !== 'claim-gift') return route.fallback();
    commands.push(body);
    const reply = replies.shift() ?? 'ok';
    if (reply === 'unavailable') return answer(503, { ok: false, code: 'unavailable' });
    if (reply === 'processing') return answer(409, { ok: false, code: 'processing', retryAfterMs: 300 });
    if (reply !== 'ok') return answer(409, { ok: false, code: reply });
    owner = { ...owner, wallets: { ...owner.wallets, money: owner.wallets.money + VALUE.gold } };
    live.setOwner(owner);
    live.setGifts([]);
    return answer(200, { ok: true, receiptId: randomUUID(), value: VALUE });
  });
  await load(page);
  return { live, commands };
}
async function load(page: Page) {
  await page.goto('/game/');
  await campReady(page);
  await expectOwnerShown(page, ownerFixture.name);
}

test.describe('Gift card with the live transport', () => {
  test.skip(production, 'Uses the development-only player transport.');

  test('shows the frozen-day gift and claims it once (gift card)', async ({ page }) => {
    const { live, commands } = await player(page, { gifts: [APOLOGY] });
    const dialog = page.getByRole('dialog', { name: APOLOGY.title, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-gift', '');
    await expect(dialog.getByText('A gift from the crew', { exact: true })).toBeVisible();
    await expect(dialog.getByText(APOLOGY.message, { exact: true })).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'In the gift' }).getByRole('listitem'))
      .toHaveText(['× 3Health potion', '× 3Stamina potion', '200Gold', 'Full stamina']);
    await expect(dialog.getByText('One per gladiator. Claim it by 4 January.', { exact: true })).toBeVisible();
    await expect(button(page, 'Claim gift')).toBeFocused();
    await expect(button(page, 'Later')).toBeVisible();
    const reads = live.count('owner_state');
    await button(page, 'Claim gift').click();
    await expect(dialog.getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toEqual([{ kind: 'claim-gift', operationId: expect.stringMatching(/^[0-9a-f-]{36}$/), giftId: APOLOGY.giftId }]);
    await expect.poll(() => live.count('owner_state')).toBeGreaterThan(reads);
    await expect(button(page, 'Open bag')).toBeFocused();
    await button(page, 'Close').last().click();
    await expect(card(page)).toHaveCount(0);
    await load(page);
    await expect.poll(() => live.count('open_gifts')).toBe(2);
    await expect(card(page)).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });

  test('Later, × and Escape hide the card until the next load (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY] });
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

  test('a full bag shows Open bag; the card returns when the bag closes (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: ['inventory-full', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('Your bag is full. Make room for the potions, then claim again. The gift keeps waiting.');
    await expect(button(page, 'Open bag')).toBeFocused();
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

  test('a redeemed answer says so, and Close closes the card for good (gift card)', async ({ page }) => {
    const { live, commands } = await player(page, { gifts: [APOLOGY], replies: ['redeemed'] });
    const reads = live.count('owner_state');
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('You already claimed this gift.');
    await expect(button(page, 'Close').last()).toBeFocused();
    await expect(button(page, 'Claim gift')).toHaveCount(0);
    await expect(card(page).getByText(/Claim it by/)).toHaveCount(0);
    await expect.poll(() => live.count('owner_state')).toBeGreaterThan(reads);
    await button(page, 'Close').last().click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-camp-view] [role="application"]')).toBeFocused();
    expect(commands).toHaveLength(1);
  });

  test('an ended gift says so, and Escape closes the card for good (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: ['expired'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('This gift has ended.');
    await expect(button(page, 'Close').last()).toBeFocused();
    await expect(button(page, 'Claim gift')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    expect(commands).toHaveLength(1);
  });

  test('a gift that has closed says so; Close closes it, and the next open gift shows on the next load (gift card)', async ({ page }) => {
    const second: OpenGift = { ...APOLOGY, giftId: 'holiday-2026', title: 'Happy holidays', message: 'From all of us.', gold: 50, healthPotions: 0, staminaPotions: 0, refillStamina: false };
    const { live, commands } = await player(page, { gifts: [APOLOGY, second], replies: ['expired'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('This gift has ended.');
    await expect(page.getByRole('dialog', { name: 'Happy holidays', exact: true })).toHaveCount(0);
    await button(page, 'Close').last().click();
    // Closing hides gift cards until the next load (useGifts `hide`), as after a claim; the server no longer lists the ended gift.
    await expect(card(page)).toHaveCount(0);
    live.setGifts([second]);
    await load(page);
    await expect(page.getByRole('dialog', { name: 'Happy holidays', exact: true })).toBeVisible();
    expect(commands.map(c => c.giftId)).toEqual([APOLOGY.giftId]);
  });

  test('retries a busy server once with the same operation (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: ['processing', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual(commands[0]);
    await expect(card(page).getByText(WAITING)).toHaveCount(0);
  });

  // 2.0.6 Task 14: a claim made while a slot starts waits for the server and claims itself. The page clock is faked, so each 10 s wait is
  // one fast-forward once the sends so far have been answered (`sent` of them).
  async function nextTry(page: Page, commands: ClaimGiftCommand[], sent: number) {
    await expect.poll(() => commands.length).toBe(sent);
    await page.waitForTimeout(250);
    await page.clock.fastForward(10_000);
  }

  test('a claim while a slot starts shows a waiting line, then the gift, all with one operation (gift card)', async ({ page }, testInfo) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: ['processing', 'processing', 'processing'], clock: true });
    await button(page, 'Claim gift').click();
    await expect(button(page, 'Claiming…')).toBeDisabled();
    await expect(card(page).getByRole('status')).toHaveText(WAITING);
    await expect(button(page, 'Waiting…')).toBeDisabled();
    await expect(button(page, 'Later')).toBeEnabled();
    expect(commands).toHaveLength(2);
    if (process.env.TASK_SHOTS) await page.screenshot({ path: `${process.env.TASK_SHOTS}/gift-waiting-${testInfo.project.name}.png` });
    await nextTry(page, commands, 2);
    await expect(card(page).getByRole('status')).toHaveText(WAITING);
    await nextTry(page, commands, 3);
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(new Set(commands.map(c => c.operationId)).size).toBe(1);
    await expect(button(page, 'Open bag')).toBeFocused();
  });

  for (const how of ['Later', '×', 'Escape'] as const) {
    test(`${how} while it waits closes the card and stops the tries (gift card)`, async ({ page }) => {
      const { commands } = await player(page, { gifts: [APOLOGY], replies: Array(8).fill('processing'), clock: true });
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

  test('a busy server for the whole wait ends with the busy alert and Claim gift back (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: Array(30).fill('processing'), clock: true });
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

  test('an unanswered claim is sent again with the same operation (gift card)', async ({ page }) => {
    const { commands } = await player(page, { gifts: [APOLOGY], replies: ['unavailable', 'ok'] });
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('alert')).toHaveText('The gift could not be claimed. Try again in a moment.');
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText(CLAIMED);
    expect(commands[1].operationId).toBe(commands[0].operationId);
  });

  test('a gift of only gold lists only the Gold line (gift card)', async ({ page }) => {
    const goldOnly: OpenGift = { ...APOLOGY, healthPotions: 0, staminaPotions: 0, refillStamina: false, gold: 75 };
    await player(page, { gifts: [goldOnly] });
    await expect(card(page).getByRole('list', { name: 'In the gift' }).getByRole('listitem')).toHaveText(['75Gold']);
    await button(page, 'Claim gift').click();
    await expect(card(page).getByRole('status')).toHaveText('Added: 75 gold.');
  });

  test('with the Welcome gift ready, only that card shows; the gift card follows it (gift card)', async ({ page }) => {
    await player(page, { gifts: [APOLOGY], welcome: 'ready' });
    await expect(page.locator('[data-welcome-gift]')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await page.locator('[data-welcome-gift]').getByRole('button', { name: 'Later', exact: true }).click();
    await expect(page.locator('[data-welcome-gift]')).toHaveCount(0);
    await expect(card(page)).toBeVisible();
  });

  test('the gift card waits for a slow Welcome gift read, so it never shows before the welcome card (gift card)', async ({ page }) => {
    const user = await seedSession(page.context());
    const owner: OwnerState = { ...structuredClone(ownerFixture), currentActivity: null, processedSlotIndex: Math.floor(NOW / 4_800_000) };
    owner.inbox = { ...owner.inbox, notificationsSeenMs: NOW };
    const live = await routeLiveReads(page.context(), { world: emptyWorld(NOW), owner, ownerAccountId: user.id, serverNowMs: () => NOW,
      gifts: [APOLOGY], welcomeGift: 'ready' });
    live.delay('welcome_gift_state', 2_500);
    await page.addInitScript(({ id, since }) => localStorage.setItem('cloudiator.away-seen.v1', JSON.stringify({ [id]: since })),
      { id: owner.gladiatorId, since: NOW });
    await load(page);
    // The gifts read has answered long before the welcome read; the gift card must not show in between. Hold the check over a settle
    // window (1.5 s, inside the welcome read's 2.5 s delay), so a card that shows late is caught: every sample must find no card.
    await expect.poll(() => live.count('open_gifts')).toBeGreaterThan(0);
    const settleUntil = Date.now() + 1_500;
    while (Date.now() < settleUntil) {
      await expect(card(page)).toHaveCount(0, { timeout: 100 });
      await page.waitForTimeout(100);
    }
    await expect(page.locator('[data-welcome-gift]')).toBeVisible({ timeout: 10_000 });
    await expect(card(page)).toHaveCount(0);
    await page.locator('[data-welcome-gift]').getByRole('button', { name: 'Later', exact: true }).click();
    await expect(card(page)).toBeVisible();
  });

  test('nothing for no open gifts or a failed read (gift card)', async ({ page }) => {
    const { live } = await player(page, { gifts: [APOLOGY], failRead: true });
    await expect.poll(() => live.count('open_gifts')).toBeGreaterThan(0);
    await expect(card(page)).toHaveCount(0);
  });

  test('nothing for a visitor (gift card)', async ({ page }) => {
    const live = await routeLiveReads(page.context(), { world: emptyWorld(NOW), serverNowMs: () => NOW, gifts: [APOLOGY] });
    await page.goto('/game/');
    await campReady(page);
    await expect(joinButton(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect(live.count('open_gifts')).toBe(0);
  });

  test('fits 360 px with no horizontal scroll (gift card)', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await player(page, { gifts: [APOLOGY] });
    await expect(card(page)).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    const box = (await card(page).boundingBox())!, width = page.viewportSize()!.width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    for (const name of ['Claim gift', 'Later']) expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

test('nothing in the fixture preview (gift card)', async ({ page }) => {
  test.skip(production, 'The fixture preview is development-only.');
  await page.goto('/game/?mode=fixture');
  await campReady(page);
  await expect(card(page)).toHaveCount(0);
});
