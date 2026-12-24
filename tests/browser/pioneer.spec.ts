import { randomUUID } from 'node:crypto';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import type { ProfileRead } from '../../src/lib/api/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { ASTER_TITLES, withAsterTitles } from '../fixtures/titles';
import { expect, test, type Page } from './fixtures';
import { withinPhone } from './items-flow';
import { SUPABASE_URL, emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { cornerChip, creationDialog, expectOwnerShown, openMenu, quietArrivals, spendSuggestedPoints } from './shell-helpers';

const RULE = 'Created a gladiator before Cloudiator 2.0.';
const SOURCE_KEY = 'cloudiator.signup-source.v1';
const PROMO_TAB_KEY = 'cloudiator.promo.source.v1';
const CORS = { 'access-control-allow-origin': '*' };

async function openPicker(page: Page) {
  const menu = await openMenu(page, 'My gladiator');
  await menu.getByRole('button', { name: /^Title: .*\. Choose your title$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose your title', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('2.0 Pioneer', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Pioneer cases use the development transport.');

  test.beforeEach(async ({ page, context }, testInfo) => {
    await quietArrivals(context);
    await page.setViewportSize(testInfo.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('announces the grant, spaces the Pioneer wear notice, and shows the worn title on Showoff', async ({ page, context }, testInfo) => {
    const user = await seedSession(context);
    let owner = withAsterTitles(structuredClone(ownerFixture));
    owner.titles = [...owner.titles, { id: 'pioneer', earnedAtMs: worldFixture.serverNowMs, activityId: null, source: 'release', detail: null }];
    const actor = { ...worldFixture.actors[0], title: 'founder' };
    const world = { ...worldFixture, actors: [actor, ...worldFixture.actors.slice(1)] };
    const profile: ProfileRead = { actor, combatStrength: null, rating: 0, prestige: [], banner: false,
      titlesEarned: 9, titles: owner.titles.map(title => title.id), build: null, joinedAtMs: null, arenaRecord: null, achievements: null };
    const live = await routeLiveReads(context, { world, owner, ownerAccountId: user.id, rulesVersion: 'v4', profiles: { [actor.gladiatorId]: profile } });
    await context.addInitScript(({ id, held }) => {
      localStorage.setItem('cloudiator.titles-seen.v1', JSON.stringify({ [id]: held }));
    }, { id: owner.gladiatorId, held: ASTER_TITLES.map(title => title.id) });

    const seenMarks: number[] = [];
    const worn: string[] = [];
    await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const command = route.request().postDataJSON();
      if (command.kind === 'see-notifications') {
        const seenMs = Math.max(owner.inbox!.notificationsSeenMs, Math.min(command.upToMs, live.serverNowMs()));
        owner = { ...owner, inbox: { ...owner.inbox!, notificationsSeenMs: seenMs } };
        live.setOwner(owner);
        await route.fulfill({ status: 200, headers: CORS, json: { ok: true, value: { seenMs } } });
        seenMarks.push(command.upToMs);
        return;
      }
      if (command.kind !== 'wear-title') return route.fallback();
      worn.push(command.titleId);
      actor.title = command.titleId;
      owner = { ...owner, wornTitle: command.titleId };
      live.setOwner(owner);
      live.setWorld({ ...world, revision: 'pioneer-worn' });
      return route.fulfill({ status: 200, headers: CORS, json: { ok: true, receiptId: randomUUID(),
        value: { titleId: command.titleId, receivedAtMs: live.serverNowMs() } } });
    });

    await page.goto('/game/');
    await expectOwnerShown(page, owner.name);
    await cornerChip(page).getByRole('button', { name: /^Messages(, \d+ new)?$/ }).click();
    const messages = page.getByRole('region', { name: 'Messages', exact: true });
    await messages.getByRole('tab', { name: /^Notifications/ }).click();
    const notice = messages.locator(`[data-title-notice="release:${worldFixture.serverNowMs}"]`);
    await expect(notice.locator('[data-notice-title]')).toHaveText('New title: Pioneer');
    await expect(notice.locator('[data-title-line="pioneer"]')).toContainText(RULE);
    await expect(notice.getByRole('button', { name: 'Wear Pioneer', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => seenMarks).toEqual([worldFixture.serverNowMs]);
    await messages.getByRole('button', { name: 'Close messages', exact: true }).click();
    await expect(messages).toBeHidden();

    const picker = await openPicker(page);
    const special = picker.getByRole('group', { name: 'Special', exact: true });
    await expect(special.getByRole('radio', { name: 'Founder', exact: true })).toBeChecked();
    const pioneer = special.getByRole('radio', { name: /^Pioneer, new$/i });
    await expect(pioneer).toBeVisible();
    await expect(special.getByText(RULE, { exact: true })).toBeVisible();
    await expect(picker.getByRole('button', { name: 'Earned · 9', exact: true })).toBeVisible();
    await picker.getByRole('button', { name: 'All · 37', exact: true }).click();
    await expect(pioneer).toBeVisible();
    if (testInfo.project.name === 'mobile') await withinPhone(page, picker);
    expect(worn).toEqual([]);
    await pioneer.check();
    await picker.getByRole('button', { name: 'Wear title', exact: true }).click();
    await expect(picker).toBeHidden();
    const status = page.getByTestId('title-status');
    await expect(status).toHaveText('You now wear Pioneer.');
    await expect(page.getByRole('button', { name: 'Title: Pioneer. Choose your title', exact: true })).toBeFocused();
    const gap = await status.evaluate(node => node.getBoundingClientRect().top - node.previousElementSibling!.getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(6);
    expect(worn).toEqual(['pioneer']);

    await page.reload();
    await expectOwnerShown(page, owner.name);
    const roster = await openMenu(page, 'Gladiators');
    await roster.getByRole('button', { name: `Profile: ${owner.name}`, exact: true }).first().click();
    const profileDialog = page.getByRole('dialog', { name: `Profile: ${owner.name}`, exact: true });
    await profileDialog.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const card = page.getByRole('dialog', { name: `${owner.name}, showoff card`, exact: true });
    await expect(card.getByText('Pioneer', { exact: true })).toBeVisible();
    // 41 since 2.0.8's Camp Advisor (SQL75), counted like the other hand-given titles.
    await expect(card.getByRole('heading', { name: 'Titles · 9 of 41', exact: true })).toBeVisible();
    await expect(card.getByText('★ Pioneer', { exact: true })).toBeVisible();
    await expect(card.getByText('Founder', { exact: true })).toBeVisible();
    if (testInfo.project.name === 'mobile') await withinPhone(page, card);
  });

  test('hides Pioneer in both tabs for the post-cutoff owner', async ({ page, context }) => {
    const user = await seedSession(context);
    const owner = withAsterTitles(structuredClone(ownerFixture), null);
    owner.titles = owner.titles.filter(title => title.id !== 'founder');
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion: 'v3' });
    await page.goto('/game/');
    await expectOwnerShown(page, owner.name);
    const picker = await openPicker(page);
    await expect(picker.getByRole('button', { name: 'Earned · 7', exact: true })).toBeVisible();
    await expect(picker).not.toContainText('Pioneer');
    await picker.getByRole('button', { name: 'All · 36', exact: true }).click();
    await picker.getByRole('combobox', { name: 'Rows per page' }).selectOption('50');
    await expect(picker.getByText('Founder', { exact: true })).toBeVisible();
    await expect(picker).not.toContainText('Pioneer');
  });

  test('retries with the stored 1.9.4 code and original operation before clearing it on confirmation', async ({ page, context }) => {
    const user = await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(worldFixture.serverNowMs), owner: null, ownerAccountId: user.id, rulesVersion: 'v3' });
    const source = { code: 'yt-trailer', capturedAtMs: Date.now() - 60_000 };
    await context.addInitScript(({ source, sourceKey, tabKey }) => {
      // Simulate the shipped front door once so the reload proves persistence.
      const seeded = 'pioneer-test.source-seeded';
      if (sessionStorage.getItem(seeded)) return;
      sessionStorage.setItem(seeded, '1');
      localStorage.setItem(sourceKey, JSON.stringify(source));
      sessionStorage.setItem(tabKey, JSON.stringify({ v: 1, ...source }));
    }, { source, sourceKey: SOURCE_KEY, tabKey: PROMO_TAB_KEY });
    const creates: unknown[] = [];
    await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const command = route.request().postDataJSON();
      if (command.kind !== 'create-character') return route.fallback();
      creates.push(command);
      if (creates.length === 1) {
        return route.fulfill({ status: 503, headers: CORS, json: { ok: false, code: 'unavailable' } });
      }
      const owner: OwnerState = { ...ownerFixture, name: command.name, currentBuild: { ...ownerFixture.currentBuild,
        classId: command.classId, allocations: command.allocation } };
      live.setOwner(owner);
      return route.fulfill({ status: 200, headers: CORS, json: { ok: true, receiptId: randomUUID(), value: { gladiatorId: owner.gladiatorId } } });
    });

    await page.goto('/game/');
    const dialog = creationDialog(page);
    await dialog.getByLabel('Gladiator name').fill('Later Fighter');
    await dialog.getByLabel('Duelist', { exact: true }).check();
    await spendSuggestedPoints(page);
    await dialog.getByRole('button', { name: 'Create gladiator', exact: true }).click();
    await expect.poll(() => creates.length).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Create gladiator', exact: true })).toBeEnabled();
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null'), SOURCE_KEY)).toEqual(source);
    await page.reload();
    await creationDialog(page).getByRole('button', { name: 'Create gladiator', exact: true }).click();
    await expectOwnerShown(page, 'Later Fighter');
    expect(creates).toHaveLength(2);
    expect(creates[0]).toMatchObject({ kind: 'create-character', name: 'Later Fighter', sourceCode: 'yt-trailer' });
    expect(creates[1]).toEqual(creates[0]);
    await expect.poll(() => page.evaluate(({ sourceKey, tabKey }) => [localStorage.getItem(sourceKey), sessionStorage.getItem(tabKey)],
      { sourceKey: SOURCE_KEY, tabKey: PROMO_TAB_KEY })).toEqual([null, null]);
  });
});
