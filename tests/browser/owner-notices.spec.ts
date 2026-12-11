import type { OwnerNotice } from '../../supabase/functions/_shared/contracts/owner-notices';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { contrastIssues, noHorizontalScroll } from './a11y-helpers';
import { expect, test, type Page } from './fixtures';
import { routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';
import { cornerChip, expectOwnerShown, quietArrivals } from './shell-helpers';

// Patch 2.0.3 (SQL66, M58, idea 145): a Game Info editor posts a "Known bug" or "Fixed" line for 1 to 48 hours in a Notices tab after
// Codes, sees the live ones with End now and the 10 last ended, and how many were posted today out of 20. Live mode: the
// development-only intercepted transport stands in for the `game-info` function (Task 3's notices actions).
test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The Notices tab uses the development-only intercepted live transport.');

const MIN = 60_000, HOUR = 60 * MIN;
type Refusal = { status: number; json: Record<string, unknown> };
type Server = { live: OwnerNotice[]; ended: OwnerNotice[]; postedToday: number; lists: number; posts: Record<string, unknown>[];
  ends: string[]; refusePost: Refusal | null; losePostAnswer: boolean; failLists: boolean };

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const live = (n: number, over: Partial<OwnerNotice> = {}): OwnerNotice => ({ id: uuid(n), kind: 'fixed', text: `Fixed thing ${n}.`,
  createdAtMs: Date.now() - HOUR, endsAtMs: Date.now() + 3 * HOUR, endedAtMs: null, ...over });

/** An editor (or not) with Game Info open; the notices server keeps what the tab posts and ends. */
async function setup(page: Page, { editor = true, notices = [] as OwnerNotice[] } = {}) {
  const context = page.context();
  await seedSession(context);
  await quietArrivals(context);
  await routeLiveReads(context, { world: worldFixture, owner: ownerFixture });
  const server: Server = { live: [...notices], ended: [], postedToday: 0, lists: 0, posts: [], ends: [], refusePost: null, losePostAnswer: false, failLists: false };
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
    if (body.tab === 'codes') return answer(200, { ok: true, items: [], codes: [], madeToday: 0 });
    if (body.tab === 'wiki' || body.tab === 'future') return answer(200, { ok: true, ...published[body.tab] });
    if (body.tab !== 'notices') return answer(400, { ok: false, code: 'invalid' });
    if (body.action === 'list') {
      server.lists++;
      if (server.failLists) return answer(503, { ok: false, code: 'unavailable' });
      return answer(200, { ok: true, live: server.live, ended: server.ended, postedToday: server.postedToday });
    }
    if (body.action === 'post') {
      server.posts.push(body);
      if (server.refusePost) return answer(server.refusePost.status, server.refusePost.json);
      const now = Date.now();
      const notice: OwnerNotice = { id: uuid(100 + server.posts.length), kind: body.kind as OwnerNotice['kind'], text: String(body.text),
        createdAtMs: now, endsAtMs: now + Number(body.hours) * HOUR, endedAtMs: null };
      server.live.unshift(notice);
      server.postedToday++;
      // The notice is posted, but its answer never arrives (a dropped connection during an incident).
      if (server.losePostAnswer) { server.losePostAnswer = false; return route.abort('failed'); }
      return answer(200, { ok: true, notice });
    }
    if (body.action === 'end') {
      server.ends.push(String(body.id));
      const index = server.live.findIndex(notice => notice.id === body.id);
      if (index < 0) return answer(409, { ok: false, code: 'conflict' });
      const [ended] = server.live.splice(index, 1);
      const notice = { ...ended, endedAtMs: Date.now() };
      server.ended.unshift(notice);
      return answer(200, { ok: true, notice });
    }
    return answer(400, { ok: false, code: 'invalid' });
  });
  page.on('dialog', dialog => { throw new Error(`A browser dialog opened: ${dialog.message()}`); });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  const denied = editor ? null : page.waitForResponse(response => response.url().endsWith('/functions/v1/game-info') && response.status() === 403);
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
  if (denied) await denied;
  return { panel: page.getByRole('dialog', { name: 'Game Info' }), server };
}
const openNotices = async (panel: ReturnType<Page['locator']>) => panel.getByRole('tab', { name: 'Notices', exact: true }).click();
const liveList = (panel: ReturnType<Page['locator']>) => panel.getByRole('list', { name: 'Live notices' });
const endedList = (panel: ReturnType<Page['locator']>) => panel.getByRole('list', { name: 'Ended notices' });

test('shows Notices only to a Game Info editor', async ({ page }) => {
  const { panel, server } = await setup(page, { editor: false });
  await expect(panel.getByRole('tab', { name: 'Wiki' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Notices' })).toHaveCount(0);
  expect(server.lists).toBe(0);
});

test('posts a Known bug for 6 hours; it is listed live with End now, and End now moves it to Ended', async ({ page }) => {
  const { panel, server } = await setup(page);
  await expect(panel.getByRole('tab', { name: 'Notices' })).toBeVisible();
  expect(server.lists).toBe(0);
  await openNotices(panel);
  await expect(panel.getByText('No live notices. Players see none.')).toBeVisible();
  await expect(panel.getByText('0 of 20 posted today')).toBeVisible();
  await expect(panel.getByRole('radio', { name: 'Known bug' })).toBeChecked();
  await expect(panel.getByLabel('Show for (hours, 1 to 48)')).toHaveValue('6');
  await panel.getByLabel('Text', { exact: true }).fill('  A Deep trip is holding changes. We\'re on it.  ');
  await expect(panel.getByText('44/140')).toBeVisible();
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Posted.' })).toHaveText('Posted. Players see it within 30 seconds.');
  expect(server.posts).toEqual([{ tab: 'notices', action: 'post', kind: 'bug', text: 'A Deep trip is holding changes. We\'re on it.', hours: 6 }]);
  const row = liveList(panel).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Known bug');
  await expect(row).toContainText(/ends in (5 h 59 min|6 h)/);
  await expect(row).toContainText('A Deep trip is holding changes. We\'re on it.');
  await expect(panel.getByText('1 of 20 posted today')).toBeVisible();
  await expect(panel.getByLabel('Text', { exact: true })).toHaveValue('');
  await row.getByRole('button', { name: 'End now', exact: true }).click();
  await expect(liveList(panel)).toHaveCount(0);
  await expect(endedList(panel).getByRole('listitem')).toHaveCount(1);
  await expect(endedList(panel).getByRole('listitem')).toContainText(/Known bug · ended [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{1,2}:\d{2}/);
  expect(server.ends).toEqual([uuid(101)]);
});

test('refuses a 141-character text in the form, without asking the server', async ({ page }) => {
  const { panel, server } = await setup(page);
  await openNotices(panel);
  await panel.getByLabel('Text', { exact: true }).fill('x'.repeat(141));
  await expect(panel.getByText('141/140')).toBeVisible();
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('Write 1 to 140 characters on one line.');
  await panel.getByLabel('Show for (hours, 1 to 48)').fill('49');
  await panel.getByLabel('Text', { exact: true }).fill('Fine text.');
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('Choose 1 to 48 hours.');
  expect(server.posts).toEqual([]);
});

test('shows a server refusal in words and keeps what was typed', async ({ page }) => {
  const { panel, server } = await setup(page, { notices: [live(3), live(2), live(1)] });
  server.refusePost = { status: 409, json: { ok: false, code: 'conflict', reason: 'live-cap' } };
  await openNotices(panel);
  await expect(liveList(panel).getByRole('listitem')).toHaveCount(3);
  await panel.getByRole('radio', { name: 'Fixed' }).check();
  await panel.getByLabel('Text', { exact: true }).fill('Schedule changes work again.');
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveText('3 notices are live. End one first.');
  await expect(panel.getByLabel('Text', { exact: true })).toHaveValue('Schedule changes work again.');
  expect(server.posts).toEqual([{ tab: 'notices', action: 'post', kind: 'fixed', text: 'Schedule changes work again.', hours: 6 }]);
});

test('posts with the keyboard only, and fits 360 px with no horizontal scroll and good contrast', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { panel, server } = await setup(page, { notices: [live(1, { text: 'A long fixed line that goes on and on so it has to wrap on a phone screen, as long as allowed.' })] });
  server.ended = [live(5, { kind: 'bug', endedAtMs: Date.now() - HOUR })];
  await openNotices(panel);
  await expect(liveList(panel).getByRole('listitem')).toHaveCount(1);
  await panel.getByRole('radio', { name: 'Known bug' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('radio', { name: 'Fixed' })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(panel.getByLabel('Text', { exact: true })).toBeFocused();
  await page.keyboard.type('Raids book again.');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await expect(liveList(panel).getByRole('listitem')).toHaveCount(2);
  expect(server.posts).toEqual([{ tab: 'notices', action: 'post', kind: 'fixed', text: 'Raids book again.', hours: 2 }]);
  expect(await noHorizontalScroll(page)).toBe(true);
  // Five owner tabs are wider than a phone: the tab row scrolls on its own, and the panel never shifts sideways under it.
  expect(await panel.evaluate(element => element.scrollLeft)).toBe(0);
  const [box, title] = [await panel.boundingBox(), await panel.getByRole('heading', { name: 'Game Info', exact: true }).boundingBox()];
  expect(title!.x).toBeGreaterThanOrEqual(box!.x);
  await expect(panel.getByRole('tab', { name: 'Notices', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await contrastIssues(panel)).toEqual([]);
  if (process.env.TASK_SHOTS) await page.screenshot({ path: `${process.env.TASK_SHOTS}/owner-notices-360.png` });
});

test('a post whose answer is lost but which reached the server reads as posted, so it is not posted twice', async ({ page }) => {
  const { panel, server } = await setup(page);
  await openNotices(panel);
  await expect(panel.getByText('No live notices. Players see none.', { exact: true })).toBeVisible();
  server.losePostAnswer = true;
  await panel.getByLabel('Text', { exact: true }).fill('Raids are slow to start.');
  await panel.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Posted.' })).toHaveText('Posted. Players see it within 30 seconds.');
  await expect(panel.getByLabel('Text', { exact: true })).toHaveValue('');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(liveList(panel).getByRole('listitem')).toHaveCount(1);
  expect(server.posts).toHaveLength(1);
});

test('a lost post answer that is not in Live now keeps the text; when even the list is out of reach it says to check first', async ({ page }) => {
  const { panel, server } = await setup(page);
  await openNotices(panel);
  await expect(panel.getByText('No live notices. Players see none.', { exact: true })).toBeVisible();
  const field = panel.getByLabel('Text', { exact: true });
  const post = panel.getByRole('button', { name: 'Post', exact: true });
  server.refusePost = { status: 503, json: { ok: false, code: 'unavailable' } };
  await field.fill('Raids are slow to start.');
  await post.click();
  await expect(panel.getByRole('alert').filter({ hasText: 'Try again' })).toHaveText('Notices are unavailable right now. Try again.');
  await expect(field).toHaveValue('Raids are slow to start.');
  server.failLists = true;
  await post.click();
  await expect(panel.getByRole('alert').filter({ hasText: 'No answer came' }))
    .toHaveText('No answer came. Check Live now before you post again.');
  await expect(field).toHaveValue('Raids are slow to start.');
  expect(server.posts).toHaveLength(2);
});

test('on a phone, every owner tab is in view before choosing one: the tab row wraps instead of hiding tabs', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { panel } = await setup(page);
  const tabs = panel.getByRole('tablist', { name: 'Game information' });
  await expect(tabs.getByRole('tab')).toHaveCount(5);
  for (const name of ['Wiki', 'Future Updates', 'Feedback', 'Codes', 'Notices']) {
    await expect(tabs.getByRole('tab', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  expect(await tabs.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  expect(await noHorizontalScroll(page)).toBe(true);
});
