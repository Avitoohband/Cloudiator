import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './fixtures';
import type { ClaimDailyRewardCommand, DailyRewardValue } from '../../supabase/functions/_shared/contracts/commands';
import type { DailyRewardState, OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { emptyWorld, isPresence, routeLiveReads, seedSession, SUPABASE_URL, type LiveNotification } from './live-routes';
import { campReady, chipToggle, expectOwnerShown } from './shell-helpers';
import { noHorizontalScroll } from './a11y-helpers';
import { watchSyncPoll } from './sync-poll';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const DAY_MS = 86_400_000, NOW = worldFixture.serverNowMs;
const NEXT = (Math.floor(NOW / DAY_MS) + 1) * DAY_MS;
const ready: DailyRewardState = { day: 3, missed: false, nextDayAtMs: NEXT, claimed: null };
// Patch 2.0.2: the fixture's gladiator is level 1 (ownerFixture), so Days 1 to 6 pay 11, 11, 17, 17, 22, 22 and Day 7 is the supply chest.
const paid: DailyRewardValue = { day: 3, gold: 17, renown: 0, salvage: 0, salvageSoldFor: 0, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 0, nextDayAtMs: NEXT };
const CHEST = { gold: 0, renown: 10, salvage: 3, staminaPotions: 2, healthPotions: 1 };
const gift = (page: Page) => page.locator('[data-daily-reward-button]');
const card = (page: Page) => page.locator('[data-daily-reward-panel]');
const claim = (page: Page) => card(page).getByRole('button', { name: /^Claim / });

/** The owner read and command transport stand in for SQL33; no claim decision is made by the UI. */
async function player(page: Page, options: { reward?: DailyRewardState; replies?: ('ok' | 'unavailable' | 'daily-limit')[]; away?: boolean; delayMs?: number;
  chest?: Partial<DailyRewardValue> } = {}) {
  const user = await seedSession(page.context());
  let now = NOW;
  let owner: OwnerState = { ...structuredClone(ownerFixture), currentActivity: null, processedSlotIndex: Math.floor(now / 4_800_000),
    dailyReward: structuredClone(options.reward ?? ready) };
  const since = options.away ? now - 120 * 60_000 : now;
  owner.inbox = { ...owner.inbox, notificationsSeenMs: since };
  const notifications: LiveNotification[] = options.away ? [{ summary: { activityId: randomUUID(), receiptId: randomUUID(),
    resolvedKind: 'training', result: 'completed', success: true, settledAtMs: now - 15 * 60_000,
    replayExpiry: { state: 'expired' }, rewards: { xp: 0, money: 4, renown: 0, attributePoints: 1, items: [], overflowMoney: 0 } } }] : [];
  const live = await routeLiveReads(page.context(), { world: emptyWorld(now), owner, notifications, ownerAccountId: user.id, serverNowMs: () => now });
  await page.addInitScript(({ id, since }) => localStorage.setItem('cloudiator.away-seen.v1', JSON.stringify({ [id]: since })), { id: owner.gladiatorId, since });
  const commands: ClaimDailyRewardCommand[] = [];
  const replies = [...(options.replies ?? [])];
  await page.context().route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const body = route.request().postDataJSON();
    const answer = (status: number, json: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, json });
    if (body.kind === 'see-notifications') {
      owner = { ...owner, inbox: { ...owner.inbox, notificationsSeenMs: body.upToMs, newNotifications: 0 } };
      live.setOwner(owner);
      return answer(200, { ok: true, value: { seenMs: body.upToMs } });
    }
    if (body.kind !== 'claim-daily-reward') return route.fallback();
    commands.push(body);
    if (options.delayMs) await new Promise(resolve => setTimeout(resolve, options.delayMs));
    const reply = replies.shift() ?? 'ok';
    if (reply === 'unavailable') return answer(503, { ok: false, code: 'unavailable' });
    const day = owner.dailyReward!.day;
    const value: DailyRewardValue = day === 7 ? { ...paid, ...CHEST, ...options.chest, day, nextDayAtMs: owner.dailyReward!.nextDayAtMs }
      : { ...paid, day, gold: [11, 11, 17, 17, 22, 22][day - 1], nextDayAtMs: owner.dailyReward!.nextDayAtMs };
    owner = { ...owner, dailyReward: { ...owner.dailyReward!, claimed: value }, wallets: { ...owner.wallets,
      money: owner.wallets.money + value.gold + value.salvageSoldFor + (value.potionsSoldFor ?? 0), renown: owner.wallets.renown + value.renown } };
    live.setOwner(owner);
    return reply === 'daily-limit' ? answer(409, { ok: false, code: 'daily-limit' }) : answer(200, { ok: true, receiptId: randomUUID(), value });
  });
  await page.goto('/game/');
  await campReady(page);
  await expectOwnerShown(page, ownerFixture.name);
  await expect(gift(page)).toBeVisible();
  return { live, commands, owner: () => owner, setReward(reward: DailyRewardState) { owner = { ...owner, dailyReward: reward }; live.setOwner(owner); },
    nextDay() {
      now = NEXT + 60_000;
      owner = { ...owner, processedSlotIndex: Math.floor(now / 4_800_000), dailyReward: { day: 4, missed: false, nextDayAtMs: NEXT + DAY_MS, claimed: null } };
      live.setOwner(owner);
      live.setWorld(emptyWorld(now));
    } };
}

test.describe('Daily reward with the live transport', () => {
  test.skip(production, 'Uses the development-only player transport.');

  test('shows the gift button left of Messages with a gold dot, opens the card only on tap, and closes with × and Escape (daily reward)', async ({ page }) => {
    await player(page);
    await expect(gift(page)).toHaveAccessibleName('Daily reward, ready to claim');
    await expect(gift(page)).toHaveAttribute('title', 'Daily reward');
    await expect(gift(page).getByTestId('daily-reward-dot')).toBeVisible();
    expect(await gift(page).evaluate(button => !!(button.compareDocumentPosition(document.querySelector('[data-messages-button]')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    const giftBox = (await gift(page).boundingBox())!, messagesBox = (await page.locator('[data-messages-button]').boundingBox())!;
    expect(giftBox.x + giftBox.width).toBeLessThanOrEqual(messagesBox.x);
    expect(await gift(page).evaluate(button => button.getBoundingClientRect().width)).toBe(44);
    await gift(page).hover();
    await expect(card(page)).toHaveCount(0);
    await gift(page).click();
    await expect(claim(page)).toBeFocused();
    await expect(gift(page)).toHaveAttribute('aria-controls', await card(page).getAttribute('id') as string);
    await card(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(gift(page)).toBeFocused();
    await gift(page).click();
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect(gift(page)).toBeFocused();
    await gift(page).click();
    await page.mouse.click(4, page.viewportSize()!.height - 4);
    await expect(card(page)).toHaveCount(0);
  });

  test('claims Day 3: Claimed today: +17 gold, the dot goes and the corner gold rises (daily reward)', async ({ page }) => {
    const server = await player(page);
    const money = server.owner().wallets.money;
    await gift(page).click();
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +17 gold');
    expect(server.commands).toEqual([{ kind: 'claim-daily-reward', operationId: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    await expect(gift(page)).toHaveAccessibleName('Daily reward');
    await expect(gift(page).getByTestId('daily-reward-dot')).toHaveCount(0);
    // The same corner gold is in the account menu on touch and on the chip on desktop.
    await chipToggle(page).click();
    await expect(page.getByTestId('bar-money')).toContainText(String(money + 17));
    await expect(page.getByTestId('chip-money')).toContainText(String(money + 17));
  });

  test('a lost answer keeps the operation id, and a daily-limit answer shows today’s claim with no error (daily reward)', async ({ page }) => {
    const server = await player(page, { replies: ['unavailable', 'ok', 'daily-limit'] });
    await gift(page).click();
    await claim(page).click();
    await expect(card(page).getByRole('alert')).toHaveText('The claim could not be confirmed. Retry to confirm the same claim.');
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +17 gold');
    expect(server.commands[1]).toEqual(server.commands[0]);
    server.setReward(ready);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await gift(page).click();
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +17 gold');
    await expect(card(page).getByRole('alert')).toHaveCount(0);
  });

  test('a keyboard claim keeps the focus on Claim while it is sent and after a refusal, then gives it to the claimed line (daily reward)', async ({ page }) => {
    await player(page, { replies: ['unavailable', 'ok'], delayMs: 500 });
    await gift(page).focus();
    await page.keyboard.press('Enter');
    await expect(claim(page)).toBeFocused();
    await page.keyboard.press('Enter');
    // A busy command button stays focusable (aria-disabled; useFocusRescue's rule): Chrome drops the focus of a disabled one.
    await expect(claim(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(card(page).getByRole('alert')).toHaveText('The claim could not be confirmed. Retry to confirm the same claim.');
    await expect(claim(page)).toBeFocused();
    await page.keyboard.press('Enter');
    const done = card(page).getByRole('status');
    await expect(done).toContainText('Claimed today: +17 gold');
    // Claim leaves the card: the claimed line takes the focus (a screen reader reads it), and the retry line goes with the claim.
    await expect(done).toBeFocused();
    await expect(card(page).getByRole('alert')).toHaveCount(0);
  });

  test('the dot and Claim come back when the owner read moves to the next day (daily reward)', async ({ page }) => {
    await page.clock.install();
    const poll = await watchSyncPoll(page);
    const server = await player(page);
    await gift(page).click();
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +17 gold');
    server.nextDay();
    await poll.nextSyncPoll();
    await expect(card(page).getByRole('heading', { name: 'Day 4 of 7' })).toBeVisible();
    await expect(claim(page)).toHaveAccessibleName('Claim 17 gold');
    await expect(gift(page)).toHaveAccessibleName('Daily reward, ready to claim');
    await expect(gift(page).getByTestId('daily-reward-dot')).toBeVisible();
    await expect(card(page)).not.toContainText('Claimed today:');
  });

  test('shows the broken streak, and Day 7 with the supplies that did not fit sold (daily reward)', async ({ page }) => {
    // One free slot: the stamina potions take it; the health potion (6) and the salvage (3 × 4) are sold.
    const server = await player(page, { reward: { ...ready, day: 1, missed: true },
      chest: { healthPotions: 0, salvage: 0, potionsSoldFor: 6, salvageSoldFor: 12 } });
    await gift(page).click();
    await expect(card(page)).toContainText('You missed a day, so the streak starts again at Day 1.');
    await expect(claim(page)).toHaveAccessibleName('Claim 11 gold');
    server.setReward({ ...ready, day: 7 });
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await gift(page).click();
    await expect(claim(page)).toHaveAccessibleName('Claim 2 stamina potions, 1 health potion, 3 salvage and 10 renown');
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +18 gold, +2 stamina potions, +10 renown');
    await expect(card(page)).toContainText('Bag full: supplies that did not fit were sold for 18 gold. Next: Day 1 of a new streak, 11 gold, at');
  });

  test('day_7_card_shows_supplies: the Day 7 tile shows stamina, health, salvage and renown with their amounts, inside the tile, and the claim lists them (daily reward)', async ({ page }) => {
    await player(page, { reward: { ...ready, day: 7 } });
    await gift(page).click();
    const tile = card(page).locator('li[aria-label="Day 7: 2 stamina potions, 1 health potion, 3 salvage and 10 renown, today"]');
    await expect(tile).toBeVisible();
    const supplies = tile.locator('[data-daily-supply]');
    await expect(supplies).toHaveCount(4);
    expect(await supplies.evaluateAll(nodes => nodes.map(node => [node.getAttribute('data-daily-supply'), node.textContent]))).toEqual([
      ['stamina-potion', '2'], ['health-potion', '1'], ['salvage', '3'], ['renown', '10']]);
    await expect(tile.locator('[data-item-icon="stamina-potion"]')).toBeVisible();
    await expect(tile.locator('[data-item-icon="health-potion"]')).toBeVisible();
    // Each supply sits inside the tile (a 360 px phone's tile is the narrowest), and nothing scrolls sideways.
    const box = (await tile.boundingBox())!;
    for (const supply of await supplies.all()) {
      const inner = (await supply.boundingBox())!;
      expect(inner.x).toBeGreaterThanOrEqual(box.x);
      expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(inner.y).toBeGreaterThanOrEqual(box.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(card(page)).toContainText('The supplies go to your inventory. After Day 7 the streak starts again at Day 1.');
    await claim(page).click();
    await expect(card(page)).toContainText('Claimed today: +2 stamina potions, +1 health potion, +3 salvage, +10 renown');
    await expect(card(page)).toContainText('The supplies are in your inventory. Next: Day 1 of a new streak, 11 gold, at');
  });

  test('one popover at a time with Messages, the account menu and Game Info (daily reward)', async ({ page }) => {
    await player(page);
    await gift(page).click();
    await page.locator('[data-messages-button]').click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('[data-messages-button]')).toHaveAttribute('aria-expanded', 'true');
    await gift(page).click();
    await expect(page.locator('[data-messages-button]')).toHaveAttribute('aria-expanded', 'false');
    await chipToggle(page).click();
    await expect(card(page)).toHaveCount(0);
    await gift(page).click();
    await expect(chipToggle(page)).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('corner-chip').getByRole('button', { name: 'Game Info', exact: true }).click();
    await expect(card(page)).toHaveCount(0);
    await gift(page).click();
    await expect(page.getByTestId('corner-chip')).toHaveAttribute('data-popover', 'daily');
    await expect(page.getByTestId('corner-chip').getByRole('button', { name: 'Game Info', exact: true })).toHaveAttribute('aria-expanded', 'false');
  });

  test('waits behind While you were away with its dot, and opens nothing by itself (daily reward)', async ({ page }) => {
    await player(page, { away: true });
    const away = page.getByRole('dialog', { name: 'While you were away' });
    await expect(away).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    // The modal makes the corner inert; its waiting dot stays in the DOM behind it.
    await expect(gift(page).getByTestId('daily-reward-dot')).toHaveCount(1);
    await away.getByRole('button', { name: 'Got it' }).click();
    await expect(away).toBeHidden();
    await expect(gift(page)).toHaveAccessibleName('Daily reward, ready to claim');
    await expect(card(page)).toHaveCount(0);
  });

  test('fits a 360 px phone: the card is the screen less 24 px and inside it, with no sideways scroll (daily reward)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await player(page);
    await gift(page).click();
    const box = (await card(page).boundingBox())!;
    expect(box.width).toBe(336);
    expect(box.x).toBeGreaterThanOrEqual(12);
    expect(box.x + box.width).toBeLessThanOrEqual(348);
    await expect(claim(page)).toBeInViewport({ ratio: 1 });
    expect(await noHorizontalScroll(page)).toBe(true);
  });
});

test.describe('Daily reward fixture preview', () => {
  test.skip(production, 'The production build refuses fixture mode.');
  test('the fixture preview shows Day 3 and says claiming is unavailable in this preview (daily reward)', async ({ page }) => {
    const commands: unknown[] = [];
    page.on('request', request => { if (request.url().endsWith('/functions/v1/game-command') && request.method() === 'POST') commands.push(request.postDataJSON()); });
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    await gift(page).click();
    await expect(card(page).getByRole('heading', { name: 'Day 3 of 7' })).toBeVisible();
    await claim(page).click();
    await expect(card(page).getByRole('alert')).toHaveText('Claiming is unavailable in this preview.');
    expect(commands).toEqual([]);
  });
});
