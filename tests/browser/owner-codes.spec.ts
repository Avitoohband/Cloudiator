import type { OwnerCode, OwnerCodeItem } from '../../supabase/functions/_shared/contracts/owner-codes';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { contrastIssues, noHorizontalScroll } from './a11y-helpers';
import { expect, test, type Page } from './fixtures';
import { routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';
import { cornerChip, expectOwnerShown, quietArrivals } from './shell-helpers';

// Patch 2.0.3 (the owner Codes tab, M54; the approved mockup logs/mockups-20261208/codes-tab): a Game Info editor makes redeem codes
// for shop items in a Codes tab next to Feedback. The code shows once, with Copy, and lives only in the tab's state: leaving the tab or
// closing Game Info clears it, and it never reaches storage or the URL. Live mode: the development-only intercepted transport stands
// in for the `game-info` function (Task 3's codes actions).
test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The Codes tab uses the development-only intercepted live transport.');

const DAY = 86_400_000;
const MADE = 'CAMP-7K2Q-M4XD-9PRT-B3HN', NEXT = 'CAMP-W9TZ-H6JL-2FQA-C8VE';
const longDay = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(ms);

type Refusal = { status: number; json: Record<string, unknown> };
type Server = { items: OwnerCodeItem[]; codes: OwnerCode[]; madeToday: number; lists: number; creates: Record<string, unknown>[];
  cancels: string[]; refuseCreate: Refusal | null; refuseCancel: Refusal | null; nextCode: string;
  /** The code is made, but its answer never reaches the tab (a dropped connection after the commit). */
  loseCreate: boolean };

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const itemBox = (panel: ReturnType<Page['locator']>) => panel.getByRole('combobox', { name: 'Item', exact: true });
const option = (panel: ReturnType<Page['locator']>, name: string) =>
  panel.getByRole('option').filter({ has: panel.page().locator(`[data-option-name="${name}"]`) });
/** Types into the Item search and picks the suggestion with this name. */
async function pickItem(panel: ReturnType<Page['locator']>, text: string, name: string) {
  await itemBox(panel).fill(text);
  await option(panel, name).click();
  await expect(itemBox(panel)).toHaveValue(name);
}

/** An editor (or not) with Game Info open; the codes server keeps what the tab makes and cancels. */
async function setup(page: Page, { editor = true, codes = [] as OwnerCode[] } = {}) {
  const context = page.context();
  await seedSession(context);
  await quietArrivals(context);
  await routeLiveReads(context, { world: worldFixture, owner: ownerFixture });
  // Copy writes here instead of the system clipboard, so the test can read what was copied.
  await context.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  });
  const now = Date.now();
  const passEndsAtMs = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) + 55 * DAY;
  const server: Server = {
    items: [
      { sku: 'supporter-banner', onSale: true, pickable: true, passEndsAtMs: null },
      { sku: 'camp-dog', onSale: true, pickable: true, passEndsAtMs: null },
      { sku: 'season-pass-winter', onSale: true, pickable: true, passEndsAtMs },
      { sku: 'season-pass-spring', onSale: false, pickable: false, passEndsAtMs: null },
      { sku: 'skin:yule-night-watch', onSale: false, pickable: true, passEndsAtMs: null },
      { sku: 'mystery-box', onSale: true, pickable: true, passEndsAtMs: null },
      // SQL65 (idea 190): the season rewards a code can give, after the shop's items.
      ...['oak-banner', 'pine-banner', 'ember-banner', 'ember-hound', 'christmas-deer', 'winter-supporter']
        .map(sku => ({ sku, onSale: false, pickable: true, passEndsAtMs: null })),
    ],
    codes: [...codes], madeToday: 0, lists: 0, creates: [], cancels: [], refuseCreate: null, refuseCancel: null, nextCode: MADE, loseCreate: false,
  };
  const published = { wiki: { version: 0, document: { entries: [{ id: 'combat', title: 'Combat', body: 'Public combat guide.' }] } },
    future: { version: 0, document: { entries: [{ id: 'parties', title: 'Party invitations', body: 'Public plan.' }] } } };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info' };
  await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, route => route.fulfill({ json: Object.entries(published).map(([tab, value]) => ({ tab, ...value })), headers: cors }));
  await context.route(`${SUPABASE_URL}/functions/v1/game-info`, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST' } });
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const answer = (status: number, json: unknown) => route.fulfill({ status, json, headers: cors });
    if (!editor) return answer(403, { ok: false, code: 'forbidden' });
    if (body.tab === 'feedback') return answer(200, { ok: true, items: [], newCount: 0 });
    if (body.tab === 'wiki' || body.tab === 'future') return answer(200, { ok: true, ...published[body.tab] });
    if (body.tab !== 'codes') return answer(400, { ok: false, code: 'invalid' });
    if (body.action === 'list') {
      server.lists++;
      return answer(200, { ok: true, items: server.items, codes: server.codes, madeToday: server.madeToday });
    }
    if (body.action === 'create') {
      server.creates.push(body);
      if (server.refuseCreate) return answer(server.refuseCreate.status, server.refuseCreate.json);
      const createdAtMs = Date.now();
      const coupon: OwnerCode = { id: uuid(100 + server.creates.length), sku: String(body.sku), maxRedemptions: Number(body.maxRedemptions), redemptions: 0,
        expiresAtMs: createdAtMs + Number(body.validDays) * DAY, revokedAtMs: null, createdAtMs, note: String(body.note), byScript: false };
      server.codes.unshift(coupon);
      server.madeToday++;
      if (server.loseCreate) return route.abort('failed');
      return answer(200, { ok: true, code: server.nextCode, coupon });
    }
    if (body.action === 'cancel') {
      server.cancels.push(String(body.id));
      if (server.refuseCancel) return answer(server.refuseCancel.status, server.refuseCancel.json);
      const index = server.codes.findIndex(code => code.id === body.id);
      if (index < 0) return answer(404, { ok: false, code: 'not-found' });
      server.codes[index] = { ...server.codes[index], revokedAtMs: Date.now() };
      return answer(200, { ok: true, coupon: server.codes[index] });
    }
    return answer(400, { ok: false, code: 'invalid' });
  });
  page.on('dialog', dialog => { throw new Error(`A browser dialog opened: ${dialog.message()}`); });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  const denied = editor ? null : page.waitForResponse(response => response.url().endsWith('/functions/v1/game-info') && response.status() === 403);
  await openGameInfo(page);
  if (denied) await denied;
  return { panel: page.getByRole('dialog', { name: 'Game Info' }), server, passEndsAtMs };
}

const openGameInfo = (page: Page) => cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
const active = (n: number, over: Partial<OwnerCode> = {}): OwnerCode => ({ id: uuid(n), sku: 'camp-dog', maxRedemptions: 3, redemptions: 0,
  expiresAtMs: Date.now() + 7 * DAY, revokedAtMs: null, createdAtMs: Date.now() - DAY, note: 'Chuchi draw', byScript: false, ...over });
/** Whether the code text is anywhere the browser keeps or shows state: storage, the URL or the page. */
const codeKept = (page: Page, code: string) => page.evaluate(text => {
  const stores = [localStorage, sessionStorage].flatMap(store => Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i) ?? '')}`));
  return { storage: stores.some(entry => entry.includes(text)), url: location.href.includes(text), page: document.body.innerHTML.includes(text) };
}, code);

test('shows Codes only to a Game Info editor', async ({ page }) => {
  const { panel, server } = await setup(page, { editor: false });
  await expect(panel.getByRole('tab', { name: 'Wiki' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Codes' })).toHaveCount(0);
  expect(server.lists).toBe(0);
});

test('reads the codes only when the editor opens the tab, newest first with each state', async ({ page }) => {
  const { panel, server } = await setup(page, { codes: [
    active(4),
    active(3, { sku: 'supporter-banner', maxRedemptions: 1, redemptions: 1, note: 'Test code', byScript: true }),
    active(2, { sku: 'mystery-box', expiresAtMs: Date.now() - DAY, note: 'Old test' }),
    active(1, { revokedAtMs: Date.now() - DAY, note: 'Wrong item' }),
  ] });
  await expect(panel.getByRole('tab', { name: 'Codes' })).toBeVisible();
  expect(server.lists).toBe(0);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const rows = panel.getByRole('listitem');
  await expect(rows).toHaveCount(4);
  // Read on opening (twice in development, where React's strict mode mounts the tab twice).
  expect(server.lists).toBeGreaterThan(0);
  await expect(rows.nth(0)).toContainText('Camp dog');
  await expect(rows.nth(0)).toContainText('0 of 3 used');
  await expect(rows.nth(0)).toContainText('Active');
  await expect(rows.nth(0).getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(rows.nth(1)).toContainText('Used up');
  await expect(rows.nth(1)).toContainText('made by script');
  await expect(rows.nth(2)).toContainText('mystery-box');
  await expect(rows.nth(2)).toContainText('Ended');
  await expect(rows.nth(3)).toContainText('Cancelled');
  for (const index of [1, 2, 3]) await expect(rows.nth(index).getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  await itemBox(panel).fill('cosmetic');
  await expect(option(panel, 'Cosmetic track')).toContainText('No pass running');
  await expect(option(panel, 'Cosmetic track')).toHaveAttribute('aria-disabled', 'true');
  await itemBox(panel).fill('yule');
  await expect(option(panel, 'Yule Night Watch')).toContainText('Not on sale');
  await expect(option(panel, 'Yule Night Watch')).not.toHaveAttribute('aria-disabled', 'true');
});

test('makes a Winter pass code shown once with Copy, then lists it Active', async ({ page }) => {
  const { panel, server, passEndsAtMs } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await pickItem(panel, 'winter pass', 'Winter pass cosmetic track');
  await expect(panel.getByText(`The pass ends ${longDay(passEndsAtMs)}, so a code for it can last`)).toBeVisible();
  await panel.getByLabel('Uses (1 to 1,000)').fill('1');
  await panel.getByLabel('Days valid (1 to 90)').fill('3');
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  const made = panel.getByRole('status').filter({ hasText: 'Copy it now: it is shown only once.' });
  await expect(made).toContainText(MADE);
  expect(server.creates).toEqual([{ tab: 'codes', action: 'create', sku: 'season-pass-winter', maxRedemptions: 1, validDays: 3, note: 'Gift for Indigo' }]);
  await made.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(made.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([MADE]);
  const row = panel.getByRole('listitem').first();
  await expect(row).toContainText('Winter pass cosmetic track');
  await expect(row).toContainText('0 of 1 used');
  await expect(row).toContainText('Gift for Indigo');
  await expect(row).toContainText('Active');
  await expect(row).not.toContainText(MADE);
  expect(await codeKept(page, MADE)).toEqual({ storage: false, url: false, page: true });
});

test('clears the code when the owner leaves the tab or closes Game Info', async ({ page }) => {
  const { panel } = await setup(page);
  const make = async () => {
    await panel.getByRole('tab', { name: 'Codes' }).click();
    await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
    await panel.getByRole('button', { name: 'Make code', exact: true }).click();
    await expect(panel.getByText(MADE)).toBeVisible();
  };
  await make();
  await panel.getByRole('tab', { name: 'Wiki' }).click();
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  expect(await codeKept(page, MADE)).toEqual({ storage: false, url: false, page: false });
  await make();
  await panel.getByRole('button', { name: 'Close Game Info', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(await codeKept(page, MADE)).toEqual({ storage: false, url: false, page: false });
  await openGameInfo(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  expect(await codeKept(page, MADE)).toEqual({ storage: false, url: false, page: false });
});

test('refuses 60 days for the Winter pass with the pass end date in words', async ({ page }) => {
  const { panel, server, passEndsAtMs } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await pickItem(panel, 'winter pass', 'Winter pass cosmetic track');
  await panel.getByLabel('Days valid (1 to 90)').fill('60');
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText(`The pass ends ${longDay(passEndsAtMs)}, so this code must end by then.`);
  expect(server.creates).toEqual([]);
  // The server's own refusal (its clock is the authority) reads the same.
  server.refuseCreate = { status: 400, json: { ok: false, code: 'invalid', reason: 'after-pass-end' } };
  await panel.getByLabel('Days valid (1 to 90)').fill('54');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText(`The pass ends ${longDay(passEndsAtMs)}, so this code must end by then.`);
  expect(server.creates).toHaveLength(1);
});

test('cancels a code with the inline Cancel code / Keep and shows Cancelled', async ({ page }) => {
  const { panel, server } = await setup(page, { codes: [active(1)] });
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const row = panel.getByRole('listitem').first();
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  const confirm = row.getByRole('group', { name: 'Cancel this code' });
  await expect(confirm).toContainText('Cancel this code? Players can no longer redeem it.');
  await confirm.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  expect(server.cancels).toEqual([]);
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  await row.getByRole('button', { name: 'Cancel code', exact: true }).click();
  await expect(row).toContainText('Cancelled');
  await expect(row.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  expect(server.cancels).toEqual([uuid(1)]);
});

test('puts focus back on Cancel after Keep even when Keep lands while a background update is still settling', async ({ page }) => {
  // Would catch: the focus step running for the update before Keep's (seen once in the 2026-12-09 gate on a loaded host),
  // which found the confirm still open and left focus on the row. A slow device: the update after a code is made outlasts
  // React's time slice, so its effects run a task later, and Keep is pressed in between.
  const { panel, server } = await setup(page, { codes: [active(1)] });
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const row = panel.locator(`li[id$="-code-${uuid(1)}"]`);
  await expect(row).toHaveCount(1);
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  const confirm = panel.getByRole('group', { name: 'Cancel this code' });
  await expect(confirm).toBeVisible();
  await page.evaluate(() => {
    const keep = [...document.querySelectorAll<HTMLButtonElement>('[role=group] button')].find(button => button.textContent === 'Keep')!;
    const count = [...document.querySelectorAll('p')].find(p => / of 50 made today$/.test(p.textContent ?? ''))!;
    const realNow = Date.now;
    Date.now = () => { const end = performance.now() + 12; while (performance.now() < end); return realNow(); };
    new MutationObserver((_, observer) => { observer.disconnect(); Date.now = realNow; keep.click(); })
      .observe(count, { subtree: true, childList: true, characterData: true });
  });
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(panel.getByText('1 of 50 made today')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  expect(server.cancels).toEqual([]);
});

test('keeps a shown code when a later attempt is refused, until the next code made replaces it', async ({ page }) => {
  const { panel, server } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  // A field the tab refuses itself: the code not yet copied stays.
  await panel.getByLabel('Uses (1 to 1,000)').fill('0');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('Uses must be a whole number from 1 to 1,000.');
  await expect(panel.getByText(MADE)).toBeVisible();
  // A refusal from the server: it stays too.
  await panel.getByLabel('Uses (1 to 1,000)').fill('1');
  server.refuseCreate = { status: 429, json: { ok: false, code: 'rate-limited', reason: 'daily-cap' } };
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('You made 50 codes today. Try again tomorrow.');
  await expect(panel.getByText(MADE)).toBeVisible();
  // The next code made takes its place.
  server.refuseCreate = null;
  server.nextCode = NEXT;
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(NEXT)).toBeVisible();
  await expect(panel.getByText(MADE)).toHaveCount(0);
  expect(server.creates).toHaveLength(3);
});

test('lists a code whose answer was lost, so the owner sees it and can cancel it', async ({ page }) => {
  const { panel, server } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await expect(panel.getByText('No codes yet. The codes you make show up here.')).toBeVisible();
  server.loseCreate = true;
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('Codes are unavailable right now. Try again.');
  const row = panel.getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Gift for Indigo');
  await expect(row).toContainText('Active');
  await expect(row.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  expect(await codeKept(page, MADE)).toEqual({ storage: false, url: false, page: false });
});

test('makes a code for an item the game has no name for, under its id', async ({ page }) => {
  const { panel, server } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await pickItem(panel, 'mystery', 'mystery-box');
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  expect(server.creates).toEqual([{ tab: 'codes', action: 'create', sku: 'mystery-box', maxRedemptions: 1, validDays: 7, note: 'Gift for Indigo' }]);
  await expect(panel.getByRole('listitem').first()).toContainText('mystery-box');
});

test('shows how many codes were made today, out of 50', async ({ page }) => {
  const { panel, server } = await setup(page);
  server.madeToday = 12;
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await expect(panel.getByText('12 of 50 made today', { exact: true })).toBeVisible();
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  await expect(panel.getByText('13 of 50 made today', { exact: true })).toBeVisible();
});

test('shows a server refusal in words', async ({ page }) => {
  const { panel, server } = await setup(page, { codes: [active(1)] });
  await panel.getByRole('tab', { name: 'Codes' }).click();
  server.refuseCreate = { status: 429, json: { ok: false, code: 'rate-limited', reason: 'daily-cap' } };
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('You made 50 codes today. Try again tomorrow.');
  await expect(panel.getByText('Copy it now: it is shown only once.')).toHaveCount(0);
  server.refuseCancel = { status: 409, json: { ok: false, code: 'conflict' } };
  const row = panel.getByRole('listitem').first();
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  await row.getByRole('button', { name: 'Cancel code', exact: true }).click();
  await expect(row.getByRole('alert')).toHaveText('This code is no longer active.');
});

test('fits 360 px with no horizontal scroll and passes the contrast check', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { panel } = await setup(page, { codes: [
    active(2, { note: 'A long note for a long draw: Chuchi and the whole camp, 8 December, winners announced in the WhatsApp group' }),
    active(1, { sku: 'supporter-banner', maxRedemptions: 1, redemptions: 1, byScript: true }),
  ] });
  await panel.getByRole('tab', { name: 'Codes' }).click();
  await panel.getByLabel('Note (only you see it)').fill('Gift for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  await panel.getByRole('listitem').nth(1).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(panel.getByRole('group', { name: 'Cancel this code' })).toBeVisible();
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await contrastIssues(panel)).toEqual([]);
});

// 2.0.3 (idea 190, the approved mockup https://claude.ai/artifact/PvzQg7VFW59T6P3PdLhduF): the Item field is a search with suggestions
// and kind chips, and the season rewards can be given by code.
test('finds the Christmas deer by typing, picks it with the keys and makes its code (idea 190)', async ({ page }) => {
  const { panel, server } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const box = itemBox(panel);
  await box.fill('DEER');
  await expect(panel.getByRole('option')).toHaveCount(1);
  await expect(option(panel, 'Christmas deer')).toContainText('Season reward');
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(box).toHaveValue('Christmas deer');
  await expect(panel.getByText('Season reward: the code gives it as owned, no days to claim.')).toBeVisible();
  await panel.getByLabel('Note (only you see it)').fill('Deer for Indigo');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  expect(server.creates).toEqual([{ tab: 'codes', action: 'create', sku: 'christmas-deer', maxRedemptions: 1, validDays: 7, note: 'Deer for Indigo' }]);
  // Final review, Important 2: Your codes names a season reward as the picker does, not by its id.
  const made = panel.getByRole('list', { name: 'Your codes', exact: true }).getByRole('listitem').first();
  await expect(made).toContainText('Christmas deer');
  await expect(made).not.toContainText('christmas-deer');
});

// Final review minors (Avi: "Fix the 3 quick ones"): a chip narrows what was typed instead of clearing it, and a kind with no item says so.
test('a chip keeps the typed text, and a kind with no item says so (idea 190)', async ({ page }) => {
  const { panel } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const box = itemBox(panel), chips = panel.getByRole('group', { name: 'Kind', exact: true });
  await box.fill('ho');
  await chips.getByRole('button', { name: /^Pets/ }).click();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('ho');
  await expect(panel.getByRole('option')).toHaveText([/^Ember hound/]);
  await box.fill('');
  await chips.getByRole('button', { name: /^Bag slots/ }).click();
  await expect(panel.getByRole('listbox')).toHaveText('No item of this kind.');
});

// Final review, Important 1: the arrow keys never highlight an option out of sight, and Tab leaves the list (the list itself is no stop).
test('the highlighted suggestion stays in view, and Tab leaves and closes the list (idea 190)', async ({ page }) => {
  const { panel } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const box = itemBox(panel);
  await box.focus();
  await expect(panel.getByRole('option')).toHaveCount(8);
  const inView = () => panel.getByRole('listbox').evaluate(list => {
    const chosen = list.querySelector('[aria-selected="true"]');
    if (!chosen) return false;
    const outer = list.getBoundingClientRect(), inner = chosen.getBoundingClientRect();
    return inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
  });
  await box.press('ArrowUp');
  await expect(panel.getByRole('option').nth(7)).toHaveAttribute('aria-selected', 'true');
  expect(await inView(), 'the last suggestion scrolls into view').toBe(true);
  await box.press('ArrowDown');
  await expect(panel.getByRole('option').nth(0)).toHaveAttribute('aria-selected', 'true');
  expect(await inView(), 'the first suggestion scrolls back into view').toBe(true);
  await box.press('Tab');
  await expect(box).not.toBeFocused();
  await expect(panel.getByRole('listbox')).toHaveCount(0);
  await expect(box).toHaveAttribute('aria-expanded', 'false');
});

test('the kind chips narrow the suggestions with their counts; Escape and a press outside keep the pick (idea 190)', async ({ page }) => {
  const { panel, server } = await setup(page);
  await panel.getByRole('tab', { name: 'Codes' }).click();
  const chips = panel.getByRole('group', { name: 'Kind', exact: true });
  await expect(chips.getByRole('button')).toHaveText(['All12', 'Pets3', 'Banners4', 'Skins1', 'Titles1', 'Passes2', 'Bag slots0', 'Weapon skins0', 'Dyes0', 'Dye packs0', 'Coats0']);
  await chips.getByRole('button', { name: /^Pets/ }).click();
  await expect(chips.getByRole('button', { name: /^Pets/ })).toHaveAttribute('aria-pressed', 'true');
  const box = itemBox(panel);
  await expect(box).toBeFocused();
  await expect(panel.getByRole('option')).toHaveText([/^Camp dog/, /^Ember hound/, /^Christmas deer/]);
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(box).toHaveValue('Ember hound');
  await box.fill('dragon');
  await expect(panel.getByRole('listbox')).toContainText('No item matches “dragon”.');
  expect(await contrastIssues(panel), 'the no-match line is readable (final review)').toEqual([]);
  await box.press('Escape');
  await expect(panel).toBeVisible();
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(box).toHaveValue('Ember hound');
  await box.fill('oak');
  await panel.getByRole('heading', { name: 'Make a code', exact: true }).click();
  await expect(panel.getByRole('listbox')).toHaveCount(0);
  await expect(box).toHaveValue('Ember hound');
  await panel.getByLabel('Note (only you see it)').fill('Hound for Chuchi');
  await panel.getByRole('button', { name: 'Make code', exact: true }).click();
  await expect(panel.getByText(MADE)).toBeVisible();
  expect(server.creates.at(-1)).toMatchObject({ sku: 'ember-hound' });
  expect(await noHorizontalScroll(page), "the page does not scroll sideways").toBe(true);
});
