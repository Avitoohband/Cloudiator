import { mkdirSync, readFileSync } from 'node:fs';
import type { ReportedPet } from '../../supabase/functions/_shared/contracts/owner-pets';
import type { OwnerFeedbackItem } from '../../supabase/functions/_shared/contracts/reads';
import { PATCH } from '../../src/lib/patch';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { contrastIssues, noHorizontalScroll } from './a11y-helpers';
import { expect, test, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';
import { cornerChip, expectOwnerShown, pageTo, quietArrivals } from './shell-helpers';

test('visitors can read Game Info and switch tabs with the keyboard', async ({ page }) => {
  await page.goto('/game/');
  const trigger = cornerChip(page).getByRole('button', { name: 'Game Info', exact: true });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const panel = page.getByRole('dialog', { name: 'Game Info' });
  const wiki = panel.getByRole('tab', { name: 'Wiki' });
  const future = panel.getByRole('tab', { name: 'Future Updates' });
  await expect(wiki).toBeFocused();
  const article = panel.getByRole('article', { name: 'Combat' });
  await expect(article).toContainText('Precision');
  await expect(panel.getByText('Video guide coming soon')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'YouTube guides' })).toHaveCount(0);
  await expect(panel.getByText('In planning')).toHaveCount(0);

  const copy = (element: Element) => element.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }));
  await expect(article).toHaveCSS('user-select', 'none');
  expect(await article.evaluate(copy)).toBe(false);
  expect(await wiki.evaluate(copy)).toBe(true);

  await wiki.press('ArrowRight');
  await expect(future).toBeFocused();
  await expect(future).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('tabpanel', { name: 'Future Updates' })).toContainText('Dungeon party invitations');
  await expect(article).toBeHidden();

  await future.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('both Game Info tabs show the Camp Life playlist link', async ({ page, isMobile }) => {
  // The anonymous route works in development and in the production export.
  if (isMobile) await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/game/');
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();

  const panel = page.getByRole('dialog', { name: 'Game Info' });
  const link = panel.getByRole('link', { name: 'Watch Camp Life on YouTube', exact: true });

  for (const name of ['Wiki', 'Future Updates']) {
    const tab = panel.getByRole('tab', { name });
    const content = panel.getByRole('tabpanel', { name });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(link).toHaveCount(1);
    await expect(link).toBeInViewport({ ratio: 1 });
    await expect(link).toHaveAttribute('href', 'https://www.youtube.com/playlist?list=PLZ7qxLlpXTaY');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    await expect(link).toHaveCSS('outline-style', 'solid');
    await expect(link).not.toHaveCSS('outline-width', '0px');

    const [linkBox, contentBox] = await Promise.all([link.boundingBox(), content.boundingBox()]);
    expect(linkBox!.y + linkBox!.height).toBeLessThanOrEqual(contentBox!.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

    if (name === 'Wiki') {
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('ArrowRight');
    }
  }
});

test('signed-in fixture players can open Game Info beside their account controls', async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The signed-in fixture is only used for this development check.');
  await page.goto('/game/?mode=fixture');
  const chip = cornerChip(page);
  await expect(chip.getByTestId('chip-name')).toBeVisible();
  await chip.getByRole('button', { name: 'Game Info', exact: true }).click();

  const panel = page.getByRole('dialog', { name: 'Game Info' });
  const dungeons = panel.getByRole('option', { name: 'Dungeons', exact: true });
  await pageTo(panel, dungeons);
  await dungeons.click();
  await expect(panel.getByRole('article', { name: 'Dungeons' })).toContainText('Wolf Den');
  await panel.getByRole('button', { name: 'Close Game Info' }).click();
  await expect(chip.getByRole('button', { name: 'Game Info', exact: true })).toBeFocused();
});

test('a newer patch still offers Reload to visitors with Game Info open', async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The patch change uses the development-only intercepted transport.');
  await quietArrivals(page.context());
  const live = await routeLiveReads(page.context(), { world: worldFixture, latestPatch: PATCH });
  await page.goto('/game/');
  await page.waitForFunction(revision => window.__cloudiatorCamp?.world()?.revision === revision, worldFixture.revision);
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Game Info' });
  await expect(panel.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(0);

  const newerPatch = `${Number(PATCH.split('.')[0]) + 1}.0`;
  live.setLatestPatch(newerPatch);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(panel.getByRole('status').filter({ hasText: 'is out' })).toContainText(`Patch ${newerPatch} is out`);
  await expect(panel.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(1);
});

test('a short phone can scroll the full reader below wrapped signed-in controls', async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The long signed-in name uses the development-only intercepted transport.');
  await page.setViewportSize({ width: 360, height: 300 });
  await seedSession(page.context());
  await quietArrivals(page.context());
  const name = 'WWWWWWWWWWWWWWWWWWWW';
  const newerPatch = `${Number(PATCH.split('.')[0]) + 1}.0`;
  await routeLiveReads(page.context(), { world: worldFixture, owner: { ...ownerFixture, name }, latestPatch: newerPatch });
  await page.goto('/game/');
  await expectOwnerShown(page, name);
  const chip = cornerChip(page);
  const trigger = chip.getByRole('button', { name: 'Game Info', exact: true });
  const nameBox = (await chip.getByTestId('chip-name').boundingBox())!;
  expect((await trigger.boundingBox())!.y).toBeGreaterThan(nameBox.y + nameBox.height);
  const notice = page.locator('[data-patch-notice]');
  await expect(notice).toContainText(`Patch ${newerPatch} is out`);
  await expect.poll(async () => {
    const [noticeBox, chipBox] = await Promise.all([notice.boundingBox(), chip.boundingBox()]);
    return noticeBox!.y - (chipBox!.y + chipBox!.height);
  }).toBeGreaterThanOrEqual(0);
  await trigger.click();

  const panel = page.getByRole('dialog', { name: 'Game Info' });
  await panel.getByRole('tab', { name: 'Future Updates' }).click();
  await expect.poll(async () => {
    const box = (await panel.boundingBox())!;
    return box.y + box.height;
  }).toBeLessThanOrEqual(288);
  const lastEntry = panel.getByRole('heading', { name: 'Seasonal camp themes' });
  // Patch 1.9 Task 31: the entries are paged (8 a page); the last one is on the last page, and that page still scrolls under the controls.
  await pageTo(panel, lastEntry);
  await lastEntry.scrollIntoViewIfNeeded();
  await expect(lastEntry).toBeInViewport();
});

test('Wiki topics are one short list a page, and the chosen topic and the keys follow it across pages', async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The published Wiki uses the development-only intercepted transport.');
  const wiki = JSON.parse(readFileSync('docs/game-info/wiki.draft.json', 'utf8')) as { entries: { id: string; title: string; body: string }[] };
  await quietArrivals(page.context());
  await routeLiveReads(page.context(), { world: worldFixture, gameInfo: [{ tab: 'wiki', version: 1, document: wiki }] });
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/game/');
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Game Info' });
  const list = panel.getByRole('listbox', { name: 'Wiki topics' });
  const options = list.getByRole('option');
  const label = panel.getByRole('navigation', { name: 'Pages' }).locator('b').first();
  // Patch 1.9 Task 31: 5 topics a page instead of a box of 4 that scrolls; the page holding the chosen topic (Combat, 6th) shows first.
  await expect(options).toHaveCount(5);
  await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
  await expect(panel.getByRole('navigation', { name: 'Wiki topics' })).toHaveCount(0);
  expect(wiki.entries.length).toBeGreaterThan(4);
  // A page does not scroll: every row of it is whole inside the list.
  expect(await list.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true);

  const inView = async (option: ReturnType<typeof options.nth>) => {
    const [o, l] = [(await option.boundingBox())!, (await list.boundingBox())!];
    return o.y >= l.y - 1 && o.y + o.height <= l.y + l.height + 1;
  };
  const chosen = list.getByRole('option', { selected: true });
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toHaveText(/✓\s*Combat, dodge, and critical hits/);
  await expect(chosen).toBeVisible();
  await expect.poll(() => inView(chosen)).toBe(true);
  await expect(panel.getByRole('article', { name: 'Combat, dodge, and critical hits' })).toBeVisible();

  const heading = (title: string) => expect(panel.getByRole('article')).toHaveAccessibleName(title);
  await list.focus();
  await expect(list).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await heading('Gear and builds');
  await expect(list.getByRole('option', { selected: true })).toHaveText(/Gear and builds/);
  await page.keyboard.press('ArrowUp');
  await heading('Combat, dodge, and critical hits');
  await page.keyboard.press('End');
  await heading(wiki.entries.at(-1)!.title);
  await expect(label).toHaveText(`Page ${Math.ceil(wiki.entries.length / 5)} of ${Math.ceil(wiki.entries.length / 5)}`);
  await expect.poll(() => inView(options.last())).toBe(true);
  await page.keyboard.press('Home');
  await heading(wiki.entries[0].title);
  await expect(label).toHaveText(`Page 1 of ${Math.ceil(wiki.entries.length / 5)}`);
  await expect.poll(() => inView(options.first())).toBe(true);

  const arena = list.getByRole('option', { name: 'Arena and renown' });
  await pageTo(panel, arena);
  await arena.click();
  await heading('Arena and renown');
  await expect(list.getByRole('option', { selected: true })).toHaveText(/✓\s*Arena and renown/);
  expect(await inView(list.getByRole('option', { selected: true }))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('the Wiki topic list leaves Alt, Ctrl and Meta with an arrow key alone, and its active descendant is the chosen topic (Task 21 item 9)', async ({ page }) => {
  await page.goto('/game/');
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Game Info' });
  const list = panel.getByRole('listbox', { name: 'Wiki topics' });
  const chosen = list.getByRole('option', { selected: true });
  await expect(chosen).toHaveCount(1);
  // The id of the chosen option, read after a frame (so a key that moved the choice has re-rendered).
  const idOf = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(null))));
    return (await chosen.getAttribute('id'))!;
  };
  await list.focus();
  const first = await idOf();
  await expect(list).toHaveAttribute('aria-activedescendant', first);
  for (const key of ['Alt+ArrowDown', 'Control+ArrowDown', 'Meta+ArrowDown', 'Alt+ArrowUp', 'Control+End', 'Meta+Home']) {
    await page.keyboard.press(key);
    expect(await idOf(), key).toBe(first);
    await expect(list, key).toHaveAttribute('aria-activedescendant', first);
  }
  await page.keyboard.press('ArrowDown');
  const second = await idOf();
  expect(second).not.toBe(first);
  await expect(list).toHaveAttribute('aria-activedescendant', second);
  for (const key of ['Alt+ArrowUp', 'Control+ArrowUp', 'Meta+ArrowUp']) {
    await page.keyboard.press(key);
    expect(await idOf(), key).toBe(second);
  }
  await page.keyboard.press('End');
  await expect(list).toHaveAttribute('aria-activedescendant', await list.getByRole('option').last().getAttribute('id') as string);
  await list.getByRole('option').nth(1).click();
  await expect(list).toHaveAttribute('aria-activedescendant', await list.getByRole('option').nth(1).getAttribute('id') as string);
});

// A 1x1 PNG, so the guide thumbnails (https://i.ytimg.com/vi/<id>/mqdefault.jpg) load offline.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
type WikiDoc = { entries: { id: string; title: string; body: string; video?: string; videoLength?: string }[] };

async function openGuides(page: Page, { length = '1:12', thumbnails = 'load' }: { length?: string | null; thumbnails?: 'load' | 'fail' } = {}) {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The published Wiki uses the development-only intercepted transport.');
  const wiki = JSON.parse(readFileSync('docs/game-info/wiki.draft.json', 'utf8')) as WikiDoc;
  const entries = wiki.entries.map(({ video, videoLength, ...entry }) => entry.id === 'combat'
    ? { ...entry, video: 'https://youtu.be/AAAAAAAAAAA', ...(length ? { videoLength: length } : {}) } : entry);
  await quietArrivals(page.context());
  await routeLiveReads(page.context(), { world: worldFixture, gameInfo: [{ tab: 'wiki', version: 1, document: { entries } }] });
  const thumbnailRequests: string[] = [];
  await page.context().route('https://i.ytimg.com/**', route => {
    thumbnailRequests.push(route.request().url());
    return thumbnails === 'fail' ? route.abort() : route.fulfill({ body: PIXEL, contentType: 'image/png' });
  });
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/game/');
  await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Game Info' });
  await expect(panel.getByRole('article', { name: 'Combat, dodge, and critical hits' })).toBeVisible();
  return { panel, entries, thumbnailRequests };
}

test.describe('Wiki guide cards', () => {
  test('a topic with a guide shows a card between its heading and its text, with the length', async ({ page }) => {
    const { panel, thumbnailRequests } = await openGuides(page);
    const article = panel.getByRole('article', { name: 'Combat, dodge, and critical hits' });
    const card = article.getByRole('link', { name: 'Watch the guide, 1:12, on YouTube (opens in a new tab)' });
    await expect(card).toHaveAttribute('href', 'https://youtu.be/AAAAAAAAAAA');
    await expect(card).toHaveAttribute('target', '_blank');
    await expect(card).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(card).toContainText('Watch the guide · 1:12');
    await expect(card).toContainText('Combat, dodge, and critical hits');
    await expect(card).toContainText('YouTube ↗');
    await expect(card).toContainText('▶');
    const image = card.locator('img');
    await expect(image).toHaveAttribute('src', 'https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg');
    await expect(image).toHaveAttribute('alt', '');
    await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(image).toHaveAttribute('loading', 'lazy');
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(1);
    expect(thumbnailRequests).toEqual(['https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg']);
    expect(await article.evaluate(element => Array.from(element.children).map(child => child.tagName))).toEqual(['H3', 'A', 'P']);
    await expect(panel.getByText('Video guide coming soon')).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'YouTube guides' })).toHaveCount(0);
  });

  test('a guide without a length reads Watch the guide', async ({ page }) => {
    const { panel } = await openGuides(page, { length: null });
    const card = panel.getByRole('article').getByRole('link', { name: 'Watch the guide on YouTube (opens in a new tab)' });
    await expect(card).toContainText('Watch the guide');
    await expect(card).not.toContainText('·');
  });

  test('a topic without a guide says the video is coming soon, and the old two slots are gone', async ({ page }) => {
    const { panel } = await openGuides(page);
    const start = panel.getByRole('option', { name: 'Start in camp' });
    await pageTo(panel, start);
    await start.click();
    const article = panel.getByRole('article', { name: 'Start in camp' });
    await expect(article.getByText('Video guide coming soon')).toBeVisible();
    await expect(article.getByRole('link')).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'YouTube guides' })).toHaveCount(0);
    await expect(panel.getByText(/Video [12]$/)).toHaveCount(0);
  });

  test('only topics with a guide carry a play marker hidden from readers and end their name with video guide', async ({ page }) => {
    const { panel, entries } = await openGuides(page);
    const list = panel.getByRole('listbox', { name: 'Wiki topics' });
    const combat = list.getByRole('option', { name: 'Combat, dodge, and critical hits' });
    await expect(combat).toHaveAccessibleName('Combat, dodge, and critical hits, video guide');
    const marker = combat.locator('[aria-hidden="true"]', { hasText: '▶' });
    await expect(marker).toHaveCount(1);
    await expect(marker).toBeVisible();
    // Task 31: the topics are paged. Show 25 puts the first 25 on one page (Start in camp and Combat among them; this fixture
    // gives only Combat a video), where exactly one carries the marker and Start in camp has none. Since the pets topic the
    // Wiki has more than 25 topics, so the page holds 25, not all of them.
    await panel.getByRole('combobox', { name: 'Rows per page' }).selectOption('25');
    await expect(list.getByRole('option')).toHaveCount(Math.min(entries.length, 25));
    await expect(list.getByText('▶')).toHaveCount(1);
    const start = list.getByRole('option', { name: 'Start in camp' });
    await expect(start).toHaveAccessibleName('Start in camp');
    await expect(start).not.toContainText('▶');
  });

  test('a thumbnail that fails to load leaves the dark frame and the play mark, without a broken image', async ({ page }) => {
    const { panel } = await openGuides(page, { thumbnails: 'fail' });
    const card = panel.getByRole('article').getByRole('link', { name: /Watch the guide, 1:12/ });
    await expect(card).toContainText('▶');
    await expect(card.locator('img')).toBeHidden();
    const frame = card.locator('span').first();
    const box = (await frame.boundingBox())!;
    expect(box.width).toBeGreaterThan(80);
    expect(box.height).toBeGreaterThan(40);
    await expect(frame).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(card).toContainText('YouTube ↗');
  });

  // 2.0.6 Task 11: the 96 px picture is at the Medium text size (Large scales the panel's content 1.125 times).
  test.describe('at Medium', () => {
  test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });
  test('on a 360 px phone the card fits with a 96 px picture and the rows stay 44 px', async ({ page }) => {
    const { panel } = await openGuides(page);
    const card = panel.getByRole('article').getByRole('link', { name: /Watch the guide, 1:12/ });
    await expect(card).toBeVisible();
    const thumb = await card.locator('img').evaluate(element => element.parentElement!.getBoundingClientRect().width);
    expect(Math.round(thumb)).toBe(96);
    const [cardBox, panelBox] = await Promise.all([card.boundingBox(), panel.boundingBox()]);
    expect(cardBox!.x).toBeGreaterThanOrEqual(panelBox!.x);
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width);
    const rows = panel.getByRole('listbox', { name: 'Wiki topics' }).getByRole('option');
    expect(await rows.evaluateAll(all => all.every(row => Math.abs(row.getBoundingClientRect().height - 44) < 1.5))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
  });
});

// Patch 1.9 Task 31 (menus with Back and Next): Wiki topics 5 a page, Future Updates entries 8 a page; the article keeps its scroll.
test.describe('Game Info by the page', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The drafts and the intercepted transport are development-only.');
  test.beforeEach(async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 740 });
  });
  const draft = (name: string) => JSON.parse(readFileSync(`docs/game-info/${name}.draft.json`, 'utf8')) as { entries: { id: string; title: string }[] };
  const pagesBar = (panel: Locator) => panel.getByRole('navigation', { name: 'Pages' });

  test('the Wiki lists 5 topics a page, the arrow keys follow the chosen topic across pages, and a tab change goes back to page 1', async ({ page }) => {
    const wiki = draft('wiki'), future = draft('future-updates');
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const options = panel.getByRole('listbox', { name: 'Wiki topics' }).getByRole('option');
    await expect(options).toHaveCount(5);
    // Combat, the chosen topic, is the 6th: its page (2) shows first.
    await expect(pagesBar(panel).locator('b').first()).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    await expect(options.nth(0)).toHaveAccessibleName(new RegExp(`^${wiki.entries[5].title}`));
    // The article keeps its own text; Back turns the topics and keeps the article.
    await pagesBar(panel).getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(options).toHaveCount(5);
    await expect(options.nth(0)).toHaveAccessibleName(new RegExp(`^${wiki.entries[0].title}`));
    await expect(panel.getByRole('article', { name: wiki.entries[5].title })).toBeVisible();
    await expect(panel.getByRole('article')).toHaveCount(1);
    // ArrowDown from the last topic of page 1 chooses the first topic of page 2 and shows its page.
    await pagesBar(panel).getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await options.first().click();
    await panel.getByRole('listbox', { name: 'Wiki topics' }).focus();
    for (let n = 0; n < 5; n++) await page.keyboard.press('ArrowDown');
    await expect(panel.getByRole('article', { name: wiki.entries[5].title })).toBeVisible();
    await expect(pagesBar(panel).locator('b').first()).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    // Future Updates: 8 entries a page, from page 1, and the tab's own list.
    await panel.getByRole('tab', { name: 'Future Updates' }).click();
    const entries = panel.getByRole('tabpanel', { name: 'Future Updates' }).getByRole('listitem');
    await expect(entries).toHaveCount(8);
    await expect(pagesBar(panel).locator('b').first()).toHaveText(`Page 1 of ${Math.ceil(future.entries.length / 8)}`);
    await pagesBar(panel).getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(entries.first()).toContainText(future.entries[8].title);
    // Back on the Wiki, the chosen topic's page shows.
    await panel.getByRole('tab', { name: 'Wiki' }).click();
    await expect(panel.getByRole('article', { name: wiki.entries[5].title })).toBeVisible();
    await expect(pagesBar(panel).locator('b').first()).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
  });

  test('after a page turn the active topic is the first of the new page, and the arrow keys step from it', async ({ page }) => {
    const wiki = draft('wiki');
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const list = panel.getByRole('listbox', { name: 'Wiki topics' });
    const bar = pagesBar(panel);
    const label = bar.locator('b').first();
    // Combat (the 6th) is chosen, on page 2: the active option is Combat. PageDown turns to page 3 (topics 11-15): the active option is its first.
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    await expect(list).toHaveAttribute('aria-activedescendant', await list.getByRole('option', { selected: true }).getAttribute('id') as string);
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText(`Page 3 of ${Math.ceil(wiki.entries.length / 5)}`);
    const first = list.getByRole('option').first();
    await expect(list).toHaveAttribute('aria-activedescendant', await first.getAttribute('id') as string);
    await expect(first).toContainText(wiki.entries[10].title);
    await expect(panel.getByRole('article', { name: wiki.entries[5].title })).toBeVisible();
    // ArrowDown steps from the active option: the second topic of the page is chosen, the page stays, and the active option is on it.
    await list.focus();
    await page.keyboard.press('ArrowDown');
    await expect(label).toHaveText(`Page 3 of ${Math.ceil(wiki.entries.length / 5)}`);
    await expect(panel.getByRole('article', { name: wiki.entries[11].title })).toBeVisible();
    const second = list.getByRole('option').nth(1);
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(list).toHaveAttribute('aria-activedescendant', await second.getAttribute('id') as string);
  });

  test('page turns keep the focus on the listbox, including End across a page boundary', async ({ page }) => {
    const wiki = draft('wiki');
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const list = panel.getByRole('listbox', { name: 'Wiki topics' });
    const bar = pagesBar(panel);
    const label = bar.locator('b').first();
    const activeOnPage = async (title?: string) => {
      await expect(list).toBeFocused();
      const id = await list.getAttribute('aria-activedescendant');
      expect(id, 'an active descendant').toBeTruthy();
      const active = list.locator(`[id="${id}"]`);
      await expect(active).toHaveCount(1);
      if (title !== undefined) {
        await expect(active).toContainText(title);
        await expect(active).toHaveAttribute('aria-selected', 'true');
        await expect(panel.getByRole('article', { name: title, exact: true })).toBeVisible();
      }
    };
    await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await activeOnPage();
    const size = await list.getByRole('option').count();
    expect(size).toBeGreaterThan(0);
    const pages = Math.ceil(wiki.entries.length / size);
    const pageLabel = (number: number) => `Page ${number} of ${pages}`;
    expect(pages, 'End jumps beyond page 2').toBeGreaterThan(2);
    await expect(label).toHaveText(pageLabel(1));
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText(pageLabel(2));
    await activeOnPage();
    // End jumps to the last topic, keeping focus on the listbox.
    await page.keyboard.press('End');
    await expect(label).toHaveText(pageLabel(pages));
    await activeOnPage(wiki.entries.at(-1)!.title);
    // Walk through the final page and across its upper boundary. The number of topics on the last page can change.
    const previousPageEnd = (pages - 1) * size - 1;
    for (let index = wiki.entries.length - 2; index >= previousPageEnd; index--) {
      await page.keyboard.press('ArrowUp');
      await expect(label).toHaveText(pageLabel(Math.floor(index / size) + 1));
      await activeOnPage(wiki.entries[index].title);
    }
    // PageUp moves back once more and keeps focus and the active option in the listbox.
    await page.keyboard.press('PageUp');
    await expect(label).toHaveText(pageLabel(pages - 2));
    await activeOnPage();
  });

  // Final review M6: after a page turn the active topic is the new page's first, not chosen; Enter or Space chooses it.
  test('Enter and Space choose the active topic', async ({ page }) => {
    const wiki = draft('wiki');
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const list = panel.getByRole('listbox', { name: 'Wiki topics' });
    const bar = pagesBar(panel), label = bar.locator('b').first();
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText(`Page 3 of ${Math.ceil(wiki.entries.length / 5)}`);
    await expect(list).toBeFocused();
    const first = list.getByRole('option').first();
    await expect(first).toHaveAttribute('aria-selected', 'false');
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('article', { name: wiki.entries[10].title })).toBeVisible();
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(list).toBeFocused();
    // Space does the same on page 1, whose first topic is active after the turn.
    await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(label).toHaveText(`Page 1 of ${Math.ceil(wiki.entries.length / 5)}`);
    await expect(list).toBeFocused();
    await page.keyboard.press('Space');
    await expect(panel.getByRole('article', { name: wiki.entries[0].title })).toBeVisible();
    await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    await expect(label).toHaveText(`Page 1 of ${Math.ceil(wiki.entries.length / 5)}`);
  });

  // Final review M7 (ruled): reading text keeps its scroll. With the focus in the Wiki's text (its tab panel, the article), PageDown scrolls it;
  // the page keys turn the topics only from the topic list or its bar.
  test('PageDown scrolls the Wiki article from its text, and turns the topics from the list and its bar', async ({ page }) => {
    const wiki = draft('wiki');
    await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const text = panel.getByRole('tabpanel', { name: 'Wiki' });
    const bar = pagesBar(panel), label = bar.locator('b').first();
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    const scroll = () => text.evaluate(element => ({ top: element.scrollTop, room: element.scrollHeight - element.clientHeight }));
    expect((await scroll()).room, 'the article is taller than its panel').toBeGreaterThan(40);
    await text.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(async () => (await scroll()).top).toBeGreaterThan(0);
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    await page.keyboard.press('PageUp');
    await expect.poll(async () => (await scroll()).top).toBe(0);
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    // The topic list and its bar turn the topics.
    await panel.getByRole('listbox', { name: 'Wiki topics' }).focus();
    await page.keyboard.press('PageDown');
    await expect(label).toHaveText(`Page 3 of ${Math.ceil(wiki.entries.length / 5)}`);
    await bar.getByRole('button', { name: 'Previous page', exact: true }).focus();
    await page.keyboard.press('PageUp');
    await expect(label).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
  });

  test('Future Updates keeps repeated PageDown and PageUp on its bar and leaves entry text scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await panel.getByRole('tab', { name: 'Future Updates' }).click();
    const bar = pagesBar(panel), label = bar.locator('b').first();
    const pages = Math.ceil(draft('future-updates').entries.length / 8);
    const next = bar.getByRole('button', { name: 'Next page', exact: true });
    await next.focus();
    for (const [key, number] of [['PageDown', 2], ['PageDown', 3], ['PageUp', 2], ['PageUp', 1]] as const) {
      await page.keyboard.press(key);
      await expect(label).toHaveText(`Page ${number} of ${pages}`);
      await expect(next).toBeFocused();
    }
    const text = panel.getByRole('tabpanel', { name: 'Future Updates' });
    await text.locator('[data-page-row]').first().focus();
    await text.evaluate(element => { element.scrollTop = 0; });
    expect(await text.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(40);
    await page.keyboard.press('PageDown');
    await expect.poll(() => text.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(label).toHaveText(`Page 1 of ${pages}`);
    // A pointer turn retains the usual first-entry landing.
    await next.click();
    await expect(label).toHaveText(`Page 2 of ${pages}`);
    await expect(text.locator('[data-page-row]').first()).toBeFocused();
  });

  test('a Future Updates page dot lands on the first entry when the tapped dot leaves focus on the bar', async ({ page }) => {
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await panel.getByRole('tab', { name: 'Future Updates' }).click();
    const bar = pagesBar(panel), label = bar.locator('b').first();
    const pages = Math.ceil(draft('future-updates').entries.length / 8);
    const next = bar.getByRole('button', { name: 'Next page', exact: true });
    await next.focus();
    await page.keyboard.press('PageDown');
    await expect(label).toHaveText(`Page 2 of ${pages}`);
    await expect(next).toBeFocused();
    // Safari does not focus a tapped button. Dispatch just the click to preserve that starting focus on every browser.
    await bar.getByRole('button', { name: `Go to page ${pages}`, exact: true }).dispatchEvent('click');
    await expect(label).toHaveText(`Page ${pages} of ${pages}`);
    await expect(panel.getByRole('tabpanel', { name: 'Future Updates' }).locator('[data-page-row]').first()).toBeFocused();
  });

  test('changing the Show size on page 2 keeps the focus on the select and the topic unchanged', async ({ page }) => {
    const wiki = draft('wiki');
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await expect(pagesBar(panel).locator('b').first()).toHaveText(`Page 2 of ${Math.ceil(wiki.entries.length / 5)}`);
    const show = panel.getByRole('combobox', { name: 'Rows per page' });
    await show.focus();
    await page.keyboard.press('ArrowDown');
    await expect(show).toHaveValue('10');
    await expect(show).toBeFocused();
    await expect(panel.getByRole('article', { name: wiki.entries[5].title })).toBeVisible();
  });

  test('the Wiki bar sits directly under the topic box and above the article', async ({ page }) => {
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const box = (await panel.getByRole('listbox', { name: 'Wiki topics' }).boundingBox())!;
    const bar = (await pagesBar(panel).boundingBox())!;
    const article = (await panel.getByRole('article').boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    expect(bar.y + bar.height).toBeLessThanOrEqual(article.y + 1);
  });

  test('Future Updates: Back, a circle jump, and a tab change that goes back to page 1', async ({ page }) => {
    await page.goto('/game/?mode=fixture&info=draft');
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await panel.getByRole('tab', { name: 'Future Updates' }).click();
    const bar = pagesBar(panel), label = bar.locator('b').first();
    const pages = Math.ceil(draft('future-updates').entries.length / 8);
    await bar.getByRole('button', { name: `Go to page ${pages}`, exact: true }).click();
    await expect(label).toHaveText(`Page ${pages} of ${pages}`);
    await bar.getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(label).toHaveText(`Page ${pages - 1} of ${pages}`);
    await panel.getByRole('tab', { name: 'Wiki' }).click();
    await panel.getByRole('tab', { name: 'Future Updates' }).click();
    await expect(label).toHaveText(`Page 1 of ${pages}`);
  });

  test('a stalled read shows the built-in text after 4 s, and a published read that lands later replaces it', async ({ page, context }) => {
    await quietArrivals(context);
    const published = (title: string) => ({ version: 3, document: { entries: [{ id: 'zeta', title, body: 'Published text.' }] } });
    await routeLiveReads(context, { world: worldFixture, gameInfo: [{ tab: 'wiki', ...published('Zeta guide') }, { tab: 'future', ...published('Zeta plan') }] });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, async route => { await gate; await route.fallback(); });
    await page.goto('/game/');
    await page.waitForFunction(revision => window.__cloudiatorCamp?.world()?.revision === revision, worldFixture.revision);
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await expect(panel.getByText('Loading Game Info…')).toBeVisible();
    await expect(panel.getByRole('article', { name: 'Combat' })).toBeVisible({ timeout: 8_000 });
    await expect(panel.getByText('Loading Game Info…')).toHaveCount(0);
    release();
    await expect(panel.getByRole('option', { name: 'Zeta guide' })).toBeVisible();
    await expect(panel.getByRole('option', { name: 'Combat' })).toHaveCount(0);
  });

  test('opens on a steady loading line, never the built-in Wiki before the published one', async ({ page, context }) => {
    await quietArrivals(context);
    const published = (title: string) => ({ version: 3, document: { entries: [{ id: 'zeta', title, body: 'Published text.' }] } });
    await routeLiveReads(context, { world: worldFixture, gameInfo: [{ tab: 'wiki', ...published('Zeta guide') }, { tab: 'future', ...published('Zeta plan') }] });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, async route => { await gate; await route.fallback(); });
    await page.goto('/game/');
    await page.waitForFunction(revision => window.__cloudiatorCamp?.world()?.revision === revision, worldFixture.revision);
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await expect(panel.getByText('Loading Game Info…')).toBeVisible();
    // While the read is held no built-in topic shows (the built-in Wiki's first topic is Combat).
    await page.waitForTimeout(400);
    await expect(panel.getByRole('option')).toHaveCount(0);
    await expect(panel.getByText('Precision')).toHaveCount(0);
    release();
    await expect(panel.getByRole('option', { name: 'Zeta guide' })).toBeVisible();
    await expect(panel.getByText('Loading Game Info…')).toHaveCount(0);
    await expect(panel.getByRole('option', { name: 'Combat' })).toHaveCount(0);
  });

  test('a read that fails falls back to the built-in text, after the loading line', async ({ page, context }) => {
    await quietArrivals(context);
    await routeLiveReads(context, { world: worldFixture });
    await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, route => route.fulfill({ status: 500, body: '{}', headers: { 'access-control-allow-origin': '*' } }));
    await page.goto('/game/');
    await page.waitForFunction(revision => window.__cloudiatorCamp?.world()?.revision === revision, worldFixture.revision);
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await expect(panel.getByRole('article', { name: 'Combat' })).toContainText('Precision');
    await expect(panel.getByText('Loading Game Info…')).toHaveCount(0);
  });
});

// Patch 2.0.7 (SQL74 C, M64; spec "Keeping pet words clean"): a Game Info editor sees Reported pets at the top of the Feedback tab: the
// words, whose pet and how many players reported it, most reports first, with Clear words (empties the name and lines and tells the
// owner) and Keep (closes the reports). One press each: the row leaves on success and stays with a reason on a refusal. Nothing shows when
// nothing is reported, the read fails or is refused. Live mode: the development-only intercepted transport stands in for `game-info`.
test.describe('Reported pets', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The game-info function is the development-only intercepted transport.');
  test.beforeEach(async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 740 });
  });

  type Refusal = { status: number; json: Record<string, unknown> };
  type Stored = ReportedPet & { firstReport: number };
  type Server = { pets: Stored[]; posts: Record<string, unknown>[]; presses: Record<string, unknown>[];
    list: 'ok' | 'fail' | 'forbidden'; refuse: Refusal | null; hold: Promise<void> | null;
    /** How long the pets list takes to answer (ms; the feedback list answers at once). */
    listDelayMs: number };
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const version = (digit: string) => digit.repeat(64);
  const WIDE = '\uFF37'.repeat(60);
  const XSS = '<img src=x onerror="window.__petWords=1">';
  /** Stored in the order of their first report; the server lists them by most reports, then by first report. */
  const REPORTED: Stored[] = [
    { gladiatorId: uuid(1), pet: 'camp-dog', ownerName: 'Varro', name: 'Biscuit', lines: ['Woof.', 'שלום לכולם'], version: version('1'), reports: 1, firstReport: 1 },
    { gladiatorId: uuid(2), pet: 'winged-cat', ownerName: 'Talia', name: 'Mochi', lines: ['Mrrow.', XSS, WIDE], version: version('2'), reports: 3, firstReport: 2 },
    { gladiatorId: uuid(3), pet: 'owl', ownerName: 'Cassia', name: null, lines: [], version: version('3'), reports: 2, firstReport: 3 },
  ];
  const FEEDBACK: OwnerFeedbackItem = { id: 1, category: 'idea', text: 'More pets in the camp, please.', details: null, status: 'new',
    createdAtMs: Date.now() - 5 * 60_000, gladiatorName: 'Varro', answer: null, answeredAtMs: null, answeredVia: null, suggestion: null, suggestedAtMs: null,
    followUps: [], latestAtMs: Date.now() - 5 * 60_000 };

  /** A signed-in account (an editor or not) with Game Info open; the server keeps the reported pets and every game-info post. */
  async function owner(page: Page, { editor = true } = {}) {
    const context = page.context();
    await seedSession(context);
    await quietArrivals(context);
    await routeLiveReads(context, { world: worldFixture, owner: ownerFixture });
    const server: Server = { pets: REPORTED.map(pet => ({ ...pet, lines: [...pet.lines] })), posts: [], presses: [], list: 'ok', refuse: null, hold: null,
      listDelayMs: 0 };
    const published = { version: 0, document: { entries: [{ id: 'combat', title: 'Combat', body: 'Public combat guide.' }] } };
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info' };
    await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, route => route.fulfill({ json: [{ tab: 'wiki', ...published }], headers: cors }));
    await context.route(`${SUPABASE_URL}/functions/v1/game-info`, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST' } });
      const body = route.request().postDataJSON() as Record<string, unknown>;
      server.posts.push(body);
      const answer = (status: number, json: unknown) => route.fulfill({ status, json, headers: cors });
      if (!editor) return answer(403, { ok: false, code: 'forbidden' });
      if (body.tab === 'feedback') return answer(200, { ok: true, items: body.filter === 'answered' ? [] : [FEEDBACK], newCount: 1 });
      if (body.tab !== 'pets') return answer(200, { ok: true, ...published });
      if (body.action === 'list') {
        if (server.listDelayMs) await new Promise(resolve => setTimeout(resolve, server.listDelayMs));
        if (server.list === 'fail') return answer(503, { ok: false, code: 'unavailable' });
        if (server.list === 'forbidden') return answer(403, { ok: false, code: 'forbidden' });
        const listed = [...server.pets].sort((a, b) => b.reports - a.reports || a.firstReport - b.firstReport);
        return answer(200, { ok: true, pets: listed.map(({ firstReport: _first, ...pet }) => pet) });
      }
      server.presses.push(body);
      if (server.hold) await server.hold;
      if (server.refuse) { const { status, json } = server.refuse; server.refuse = null; return answer(status, json); }
      const index = server.pets.findIndex(pet => pet.gladiatorId === body.gladiatorId && pet.pet === body.pet);
      // Already closed, or the words changed since the list: a conflict, with no reason (SQL74 C5).
      if (index < 0 || server.pets[index].version !== body.version) return answer(409, { ok: false, code: 'conflict' });
      const [closed] = server.pets.splice(index, 1);
      return answer(200, { ok: true, outcome: body.action === 'clear' ? 'cleared' : 'kept', reports: closed.reports });
    });
    await page.goto('/game/');
    await expectOwnerShown(page, ownerFixture.name);
    await cornerChip(page).getByRole('button', { name: /^Game Info/ }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    await expect(panel.getByRole('tab', { name: 'Wiki' })).toBeVisible();
    return { panel, server };
  }
  async function openFeedback(panel: Locator) {
    await panel.getByRole('tab', { name: /^Feedback/ }).click();
    await expect(panel.locator('[data-feedback-item]')).toHaveCount(1);
  }
  const reported = (panel: Locator) => panel.getByRole('region', { name: 'Reported pets' });
  const rowOf = (panel: Locator, text: string) => reported(panel).getByRole('listitem').filter({ hasText: text });
  const petLists = (server: Server) => server.posts.filter(post => post.tab === 'pets' && post.action === 'list').length;

  test('lists the words, whose pet and how many reported it, most reports first, above the feedback', async ({ page }, info) => {
    const { panel, server } = await owner(page);
    await openFeedback(panel);
    const section = reported(panel);
    await expect(section.getByRole('heading', { name: 'Reported pets' })).toBeVisible();
    const rows = section.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(/Winged cat\s*gladiator Talia\s*Reported by 3 players/);
    await expect(rows.nth(0)).toContainText('Mochi');
    await expect(rows.nth(0)).toContainText('Mrrow.');
    await expect(rows.nth(1)).toContainText(/Owl\s*gladiator Cassia\s*Reported by 2 players/);
    await expect(rows.nth(2)).toContainText(/Camp dog\s*gladiator Varro\s*Reported by 1 player(?!s)/);
    await expect(rows.nth(2)).toContainText('Biscuit');
    await expect(rows.nth(2).getByText('שלום לכולם')).toHaveAttribute('dir', 'auto');
    // Words emptied since the reports: a plain line, never an empty row. A name with no lines says so.
    await expect(rows.nth(1)).toContainText('No name or lines now.');
    for (let i = 0; i < 3; i++) {
      await expect(rows.nth(i).getByRole('button', { name: 'Clear words', exact: true })).toBeVisible();
      await expect(rows.nth(i).getByRole('button', { name: 'Keep', exact: true })).toBeVisible();
    }
    // Player words are text only: markup shows as written and is never run.
    await expect(rows.nth(0)).toContainText(XSS);
    await expect(rows.nth(0).locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as { __petWords?: number }).__petWords)).toBeUndefined();
    // Above the feedback, which works as before.
    const top = await section.boundingBox(), bar = await panel.getByRole('group', { name: 'Show' }).boundingBox();
    expect(top!.y + top!.height).toBeLessThanOrEqual(bar!.y);
    await expect(panel.locator('[data-feedback-item]')).toContainText('More pets in the camp, please.');
    // 60 wide characters wrap inside the panel, also on a 360 px phone.
    expect(await noHorizontalScroll(page)).toBe(true);
    const row = await rows.nth(0).boundingBox(), dialog = await panel.boundingBox();
    expect(row!.x + row!.width).toBeLessThanOrEqual(dialog!.x + dialog!.width + 0.5);
    expect(await rows.nth(0).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await contrastIssues(section)).toEqual([]);
    await expect(page.getByText('Opening the camp…')).toHaveCount(0, { timeout: 45_000 });
    if (process.env.TASK_SHOTS) {
      mkdirSync(process.env.TASK_SHOTS, { recursive: true });
      await page.screenshot({ path: `${process.env.TASK_SHOTS}/reported-pets-${info.project.name === 'mobile' ? 'phone' : 'desktop'}.png` });
    }
  });

  // 2.0.7 final review (issue 1): the list landing after the feedback had drawn pushed the Show bar and the feedback down, so a click aimed
  // at them could land on Clear words (one press, cannot be undone, messages the player). The tab now draws its controls once both lists
  // have answered: whatever the owner aims at stays where it was seen.
  test('a pets list that answers after the feedback list moves nothing: a click aimed at the Show bar lands there and clears no pet', async ({ page }, info) => {
    const { panel, server } = await owner(page);
    server.listDelayMs = 1_500;
    await panel.getByRole('tab', { name: /^Feedback/ }).click();
    await expect.poll(() => server.posts.some(post => post.tab === 'feedback')).toBe(true);
    // The owner aims at the Show bar's All the moment it shows, and at the feedback below it.
    const all = panel.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'All', exact: true });
    await expect(all).toBeVisible();
    await all.scrollIntoViewIfNeeded();
    const aimed = (await all.boundingBox())!, item = (await panel.locator('[data-feedback-item]').boundingBox())!;
    // Then the pets list lands.
    await expect(reported(panel).getByRole('listitem')).toHaveCount(3);
    if (process.env.TASK_SHOTS) {
      mkdirSync(process.env.TASK_SHOTS, { recursive: true });
      await page.screenshot({ path: `${process.env.TASK_SHOTS}/item1-late-pets-list-${info.project.name === 'mobile' ? 'phone' : 'desktop'}.png` });
    }
    expect(await all.boundingBox()).toEqual(aimed);
    expect(await panel.locator('[data-feedback-item]').boundingBox()).toEqual(item);
    await page.mouse.click(aimed.x + aimed.width / 2, aimed.y + aimed.height / 2);
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(server.presses).toEqual([]);
    expect(server.posts.filter(post => post.tab === 'pets' && post.action === 'clear')).toEqual([]);
    await expect(reported(panel).getByRole('listitem')).toHaveCount(3);
  });

  test('Clear words sends the listed words once, both buttons wait, and the row leaves', async ({ page }) => {
    const { panel, server } = await owner(page);
    let release!: () => void;
    server.hold = new Promise(resolve => { release = resolve; });
    await openFeedback(panel);
    const mochi = rowOf(panel, 'Mochi');
    const clear = mochi.getByRole('button', { name: 'Clear words', exact: true }), keep = mochi.getByRole('button', { name: 'Keep', exact: true });
    await clear.click();
    await expect(clear).toHaveAttribute('aria-disabled', 'true');
    await expect(keep).toHaveAttribute('aria-disabled', 'true');
    // One press each: more presses while it is sent send nothing. The other rows stay free.
    await clear.click({ force: true });
    await keep.click({ force: true });
    await expect(rowOf(panel, 'Biscuit').getByRole('button', { name: 'Keep', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
    release();
    await expect(mochi).toHaveCount(0);
    await expect(reported(panel).getByRole('listitem')).toHaveCount(2);
    expect(server.presses).toEqual([{ tab: 'pets', action: 'clear', gladiatorId: uuid(2), pet: 'winged-cat', version: version('2') }]);
    await expect(reported(panel).getByRole('heading', { name: 'Reported pets' })).toBeFocused();
    await expect(panel.locator('[data-feedback-item]')).toHaveCount(1);
  });

  test('Keep closes the reports and the row leaves; after the last one the list is gone and Feedback goes on', async ({ page }) => {
    const { panel, server } = await owner(page);
    await openFeedback(panel);
    await rowOf(panel, 'No name or lines now.').getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(reported(panel).getByRole('listitem')).toHaveCount(2);
    await expect(rowOf(panel, 'No name or lines now.')).toHaveCount(0);
    await rowOf(panel, 'Mochi').getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(reported(panel).getByRole('listitem')).toHaveCount(1);
    await rowOf(panel, 'Biscuit').getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(reported(panel)).toHaveCount(0);
    expect(server.presses).toEqual([
      { tab: 'pets', action: 'keep', gladiatorId: uuid(3), pet: 'owl', version: version('3') },
      { tab: 'pets', action: 'keep', gladiatorId: uuid(2), pet: 'winged-cat', version: version('2') },
      { tab: 'pets', action: 'keep', gladiatorId: uuid(1), pet: 'camp-dog', version: version('1') },
    ]);
    // The focus goes on to the feedback below rather than falling to the page.
    await expect(panel.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'New', exact: true })).toBeFocused();
    await expect(panel.locator('[data-feedback-item]')).toContainText('More pets in the camp, please.');
  });

  test('a refused press keeps the row with a reason; after a conflict Reload shows the words now and the next press sends them', async ({ page }) => {
    const { panel, server } = await owner(page);
    await openFeedback(panel);
    const mochi = rowOf(panel, 'Mochi');
    const clear = mochi.getByRole('button', { name: 'Clear words', exact: true }), keep = mochi.getByRole('button', { name: 'Keep', exact: true });
    server.refuse = { status: 503, json: { ok: false, code: 'unavailable' } };
    await clear.click();
    await expect(mochi.getByRole('alert')).toHaveText('The words could not be cleared. Try again.');
    await expect(clear).not.toHaveAttribute('aria-disabled', 'true');
    await expect(keep).not.toHaveAttribute('aria-disabled', 'true');
    server.refuse = { status: 429, json: { ok: false, code: 'rate-limited', retryAfterMs: 30_000 } };
    await keep.click();
    await expect(mochi.getByRole('alert')).toHaveText('Too many requests. Wait a minute, then try again.');
    // Its owner wrote new words since the list: the server refuses the old ones.
    const stored = server.pets.find(pet => pet.name === 'Mochi')!;
    Object.assign(stored, { lines: ['Purr.'], version: version('4') });
    await clear.click();
    await expect(mochi.getByRole('alert')).toContainText('The words changed or the reports were already closed.');
    await expect(reported(panel).getByRole('listitem')).toHaveCount(3);
    await expect(mochi).toContainText('Mrrow.');
    const reads = petLists(server);
    await mochi.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(mochi).toContainText('Purr.');
    await expect(mochi).not.toContainText('Mrrow.');
    await expect(mochi.getByRole('alert')).toHaveCount(0);
    await clear.click();
    await expect(mochi).toHaveCount(0);
    expect(server.presses.map(press => [press.action, press.version])).toEqual([['clear', version('2')], ['keep', version('2')],
      ['clear', version('2')], ['clear', version('4')]]);
    // Reload read the list once more (in development React mounts the tab twice, so the reads at opening are not counted).
    expect(petLists(server)).toBe(reads + 1);
  });

  test('a player without the editor right sees no Feedback tab and no Reported pets, and nothing is asked for', async ({ page }) => {
    const { panel, server } = await owner(page, { editor: false });
    await expect(panel.getByRole('tab')).toHaveCount(2);
    await expect(panel.getByRole('tab', { name: /^Feedback/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Reported pets' })).toHaveCount(0);
    expect(server.posts.filter(post => post.tab === 'pets')).toEqual([]);
  });

  test('nothing reported, a failed read or a refused read shows no list, and the feedback works as before', async ({ page }) => {
    const { panel, server } = await owner(page);
    const feedbackTab = panel.getByRole('tab', { name: /^Feedback/ }), wiki = panel.getByRole('tab', { name: 'Wiki', exact: true });
    const kept = server.pets;
    for (const [list, pets] of [['ok', []], ['fail', kept], ['forbidden', kept]] as const) {
      server.list = list;
      server.pets = [...pets];
      const before = petLists(server);
      await feedbackTab.click();
      await expect(panel.locator('[data-feedback-item]')).toContainText('More pets in the camp, please.');
      await expect.poll(() => petLists(server)).toBeGreaterThan(before);
      await expect(reported(panel)).toHaveCount(0);
      await expect(panel.getByText('Reported pets')).toHaveCount(0);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      await wiki.click();
    }
    // Each opening of the tab reads again: with reports, the list shows.
    server.list = 'ok';
    server.pets = kept;
    await feedbackTab.click();
    await expect(reported(panel).getByRole('listitem')).toHaveCount(3);
  });
});

// Patch 2.0.9 (Escalate, SQL76): a report the player wrote back on is under New again, Escalated, with its follow-up number and the thread;
// "Answer again" answers the follow-up and the item is Answered. Live mode: the development-only intercepted `game-info`.
test.describe('Escalated feedback', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The game-info function is the development-only intercepted transport.');
  test.beforeEach(async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 740 });
  });

  test('the team answers a follow-up and the item goes back to Answered', async ({ page }, info) => {
    const context = page.context();
    await seedSession(context);
    await quietArrivals(context);
    await routeLiveReads(context, { world: worldFixture, owner: ownerFixture });
    const now = Date.now();
    const item: OwnerFeedbackItem = { id: 7, category: 'bug', text: 'The gold in the top bar stays old after a sale.', details: null, status: 'escalated',
      createdAtMs: now - 26 * 60 * 60_000, gladiatorName: 'Aster', answer: 'Thank you, found it.', answeredAtMs: now - 20 * 60 * 60_000, answeredVia: 'owner',
      suggestion: null, suggestedAtMs: null, latestAtMs: now - 5 * 60_000,
      followUps: [{ n: 1, text: 'It still happens after the patch.', createdAtMs: now - 5 * 60_000, answer: null, answeredAtMs: null, answeredVia: null }] };
    const actions: Record<string, unknown>[] = [];
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info' };
    await context.route(`${SUPABASE_URL}/rest/v1/game_info_reads?**`, route => route.fulfill({ json: [], headers: cors }));
    await context.route(`${SUPABASE_URL}/functions/v1/game-info`, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST' } });
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const answer = (status: number, json: unknown) => route.fulfill({ status, json, headers: cors });
      if (body.tab === 'pets') return answer(200, { ok: true, pets: [] });
      if (body.tab !== 'feedback') return answer(200, { ok: true, version: 0, document: { entries: [{ id: 'combat', title: 'Combat', body: 'Public combat guide.' }] } });
      actions.push(body);
      const waiting = item.status === 'escalated';
      if (body.action === 'list') {
        const listed = body.filter === 'all' || (body.filter === 'new' && waiting) || body.filter === item.status;
        return answer(200, { ok: true, items: listed ? [item] : [], newCount: waiting ? 1 : 0 });
      }
      if (body.action !== 'answer' || !waiting) return answer(409, { ok: false, code: 'conflict' });
      item.status = 'answered';
      Object.assign(item.followUps[0], { answer: String(body.text), answeredAtMs: Date.now(), answeredVia: 'owner' });
      return answer(200, { ok: true, id: item.id, status: 'answered', messageId: 77 });
    });
    await page.goto('/game/');
    await expectOwnerShown(page, ownerFixture.name);
    await cornerChip(page).getByRole('button', { name: /^Game Info/ }).click();
    const panel = page.getByRole('dialog', { name: 'Game Info' });
    const tab = panel.getByRole('tab', { name: /^Feedback/ });
    await expect(tab).toHaveAccessibleName('Feedback, 1 new');
    await tab.click();
    const card = panel.locator('[data-feedback-item]');
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('data-new', '');
    await expect(card).toContainText(/Bug\s*Escalated\s*gladiator Aster · follow-up 1 of 3/);
    await expect(card.locator('[data-feedback-answer]')).toContainText(/Your answer · .+Thank you, found it\./);
    await expect(card.locator('[data-feedback-follow-up]')).toContainText(/Aster wrote back · Today .+It still happens after the patch\./);
    await expect(card.getByRole('button', { name: 'Mark read', exact: true })).toHaveCount(0);

    await card.getByRole('button', { name: 'Answer', exact: true }).click();
    const box = card.getByRole('textbox', { name: 'Answer again to gladiator Aster (they get a message)' });
    await expect(box).toBeFocused();
    await expect(card).toContainText('Sends a message and marks it Answered. Aster can write back 2 more times.');
    const reply = 'Thanks, that helped. Both are fixed in the next patch.';
    await box.fill(reply);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await contrastIssues(panel)).toEqual([]);
    await card.screenshot({ path: info.outputPath(`task-3-owner-escalated-${info.project.name}.png`) });
    await card.getByRole('button', { name: 'Send answer', exact: true }).click();
    await expect(card).toHaveCount(0);
    await expect(tab).toHaveAccessibleName('Feedback');

    await panel.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Answered', exact: true }).click();
    await expect(card).toContainText(/Bug\s*Answered\s*gladiator Aster/);
    await expect(card).not.toContainText('follow-up 1 of 3');
    await expect(card.locator('[data-feedback-answer]')).toHaveCount(2);
    expect(actions).toContainEqual({ tab: 'feedback', action: 'answer', id: 7, text: reply });
    expect(actions.filter(action => action.action === 'mark-read')).toEqual([]);
  });
});
