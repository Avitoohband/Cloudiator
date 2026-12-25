import { openCosmetics, openSection } from './section-helpers';
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import type { ProfileRead } from '../../src/lib/api/reads';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { routeLiveReads, seedSession } from './live-routes';
import { openMenu, quietArrivals } from './shell-helpers';
import { withinPhone } from './items-flow';

async function showoffFlow(context: BrowserContext) {
  const user = await seedSession(context);
  const actor: PublicActor = { ...worldFixture.actors[0], gladiatorId: randomUUID(), name: 'Atticus', classId: 'duelist', league: 'silver',
    level: 2, title: 'pathfinder', location: 'camp', activityId: null, activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null, visibleStage: null,
    equipmentSilhouettes: ['weapon-sword', 'offhand-shield', 'head-helmet', 'armor-heavy'] };
  const gear = (catalogId: string) => {
    const entry = CATALOG_V1.items[catalogId];
    return { catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) };
  };
  const profile: ProfileRead = { actor, rating: 1001, combatStrength: null, prestige: [], banner: true, titlesEarned: 6, joinedAtMs: null, arenaRecord: null,
    titles: ['wanderer', 'pathfinder', 'bloodied', 'crowd-pleaser', 'finalist', 'collector'], achievements: { arenaWins: 31, bestTournament: 2, dungeonClears: 2, expeditionsWon: 58 },
    build: { stance: 'balanced', allocations: structuredClone(ownerFixture.currentBuild.allocations),
      equipment: { weapon: { ...gear('sword:1:common'), upgrade: 2 }, offHand: gear('round-shield:1:common'), head: gear('iron-helmet:1:common'), body: gear('heavy-armor:1:common'), feet: null } } };
  const own: ProfileRead = { ...profile, actor: worldFixture.actors[0], banner: false, titles: [], titlesEarned: 0, achievements: null };
  await routeLiveReads(context, { world: { ...structuredClone(worldFixture), actors: [...worldFixture.actors, actor] }, owner: structuredClone(ownerFixture), ownerAccountId: user.id,
    profiles: { [actor.gladiatorId]: profile, [own.actor.gladiatorId]: own } });
}
async function openProfile(page: Page, name: string) {
  const roster = await openMenu(page, 'Gladiators');
  await roster.getByRole('button', { name: `Profile: ${name}`, exact: true }).first().click();
  const card = page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
  await expect(card).toBeVisible();
  return card;
}
test.describe('Showoff cards through the live client transport', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Routed public profiles need development transport.');

  test("opens the Showoff card from another gladiator's card and closes with × and Escape, returning the focus (showoff)", async ({ page, context }) => {
    await showoffFlow(context); await page.goto('/game/');
    const profile = await openProfile(page, 'Atticus'), button = profile.getByRole('button', { name: '✦ Showoff card', exact: true });
    // Wait for the one public profile read, so the earned titles and worn upgrade are ready.
    await expect(profile.getByText('Arena banner', { exact: false })).toBeVisible();
    await button.click();
    const card = page.getByRole('dialog', { name: 'Atticus, showoff card', exact: true });
    await expect(card).toBeVisible(); await expect(card.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    for (const text of ['Sword +2', '★ Pathfinder', 'Titles · 6 of', '31', '2nd', '58']) await expect(card).toContainText(text);
    await expect(card).not.toContainText(/rating|stamina|renown|schedule/i);
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(card).toHaveCount(0); await expect(button).toBeFocused();
    await button.press('Enter'); await expect(card).toBeVisible(); await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0); await expect(button).toBeFocused(); await expect(profile).toBeVisible();
  });

  test('opens it from your own card (showoff)', async ({ page, context }) => {
    await showoffFlow(context); await page.goto('/game/');
    const profile = await openProfile(page, 'Aster');
    await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
    await expect(card).toBeVisible(); await expect(card).toContainText('Aster');
    await expect(card).not.toContainText(/rating|stamina|renown|schedule/i);
  });

  test('fits a 360 px phone: the card inside the screen, no sideways scroll (showoff)', async ({ page, context }) => {
    await showoffFlow(context); await page.setViewportSize({ width: 360, height: 780 }); await page.goto('/game/');
    const profile = await openProfile(page, 'Atticus');
    const button = profile.getByRole('button', { name: '✦ Showoff card', exact: true });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44); await button.click();
    const card = page.getByRole('dialog', { name: 'Atticus, showoff card', exact: true });
    await withinPhone(page, card);
    const box = (await card.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(781);
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(card.locator('[data-showoff-slot]')).toHaveCount(5);
  });
});

test.describe('Showoff fixture preview', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Fixture preview is unavailable in the production build.');
  test("the fixture preview's sample card opens its Showoff card (showoff)", async ({ page, context }) => {
    await quietArrivals(context); await page.goto('/game/?mode=fixture');
    const profile = await openProfile(page, 'Aster');
    await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
    await expect(card).toBeVisible(); await expect(card.locator('[data-showoff-slot]')).toHaveCount(5);
  });

  for (const as of ['player', 'visitor']) {
    test(`Supporter Banner choice replaces the earned Arena banner (${as}, fixture Showoff)`, async ({ page, context }) => {
      await quietArrivals(context); await page.setViewportSize({ width: 360, height: 780 });
      await page.goto(`/game/?mode=fixture&looks=supporter&as=${as}`);
      const profile = await openProfile(page, 'Aster');
      await expect(profile.getByText('Supporter', { exact: true })).toBeVisible();
      await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
      await expect(card.locator('[data-showoff-banner="supporter-banner"]')).toBeVisible();
      await expect(card.locator('[data-item-icon="supporter-banner"]')).toBeVisible();
      await expect(card.locator('[data-item-icon="banner"]')).toHaveCount(0);
      await expect(card.locator('[data-showoff-pet="camp-dog"]')).toBeVisible();
      await withinPhone(page, card); expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      const close = (await card.getByRole('button', { name: 'Close', exact: true }).boundingBox())!;
      expect(close.width).toBeGreaterThanOrEqual(44); expect(close.height).toBeGreaterThanOrEqual(44);
    });

    test(`None choice hides an earned Arena banner (${as}, fixture Showoff)`, async ({ page, context }) => {
      await quietArrivals(context); await page.goto(`/game/?mode=fixture&looks=none&as=${as}`);
      const profile = await openProfile(page, 'Aster');
      await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
      await expect(card).toBeVisible();
      await expect(card.locator('[data-showoff-banner]')).toHaveCount(0);
      await expect(card.locator('[data-showoff-pet]')).toHaveCount(0); await expect(card).not.toContainText('Looks:');
    });

    test(`camp dog choice sits beside the portrait without a banner (${as}, fixture Showoff)`, async ({ page, context }) => {
      await quietArrivals(context); await page.goto(`/game/?mode=fixture&looks=camp-dog&as=${as}`);
      const profile = await openProfile(page, 'Aster');
      await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
      await expect(card.locator('[data-showoff-pet="camp-dog"][data-pet-frame="pet-camp-dog/sit/se/0"]')).toBeVisible();
      await expect(card.locator('[data-showoff-banner]')).toHaveCount(0);
      await expect(card).toContainText('Looks: Camp dog.');
    });
  }

  async function dogCard(page: Page) {
    const profile = await openProfile(page, 'Aster');
    await profile.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
    await expect(card.locator('[data-showoff-pet="camp-dog"]')).toBeVisible();
    return card;
  }

  test('the pet is 3x its frame on desktop and 2x at 360 px', async ({ page, context }) => {
    await quietArrivals(context); await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/game/?mode=fixture&looks=camp-dog');
    const pet = (await dogCard(page)).locator('[data-showoff-pet]');
    for (const [viewport, scale] of [[{ width: 1280, height: 900 }, 3], [{ width: 360, height: 780 }, 2]] as const) {
      await page.setViewportSize(viewport);
      // offsetWidth and offsetHeight are the layout size, before the CSS transform.
      const frame = await pet.evaluate(element => ({ width: (element as HTMLElement).offsetWidth, height: (element as HTMLElement).offsetHeight }));
      const box = (await pet.boundingBox())!;
      expect(Math.abs(box.width - scale * frame.width), `width at ${viewport.width} px`).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - scale * frame.height), `height at ${viewport.width} px`).toBeLessThanOrEqual(1);
    }
  });

  test('the pet covers neither the name nor the buttons', async ({ page, context }) => {
    await quietArrivals(context); await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/game/?mode=fixture&looks=camp-dog');
    const card = await dogCard(page);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 360, height: 780 }]) {
      await page.setViewportSize(viewport);
      const pet = (await card.locator('[data-showoff-pet]').boundingBox())!;
      const covered = [card.getByRole('heading', { name: 'Aster', exact: true }), ...await card.getByRole('button').all()];
      expect(covered.length).toBeGreaterThanOrEqual(2);
      for (const target of covered) {
        const box = (await target.boundingBox())!;
        const apart = pet.x + pet.width <= box.x || box.x + box.width <= pet.x || pet.y + pet.height <= box.y || box.y + box.height <= pet.y;
        expect(apart, `${await target.textContent()} at ${viewport.width} px`).toBe(true);
      }
    }
  });

  test('Looks opens the owner Showoff card and returns focus after Close and Escape (fixture Showoff)', async ({ page, context }) => {
    await quietArrivals(context); await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/?mode=fixture&looks=supporter');
    const menu = await openMenu(page, 'My gladiator');
    const button = (await openCosmetics(menu)).getByRole('button', { name: '✦ Open my Showoff card', exact: true });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44);
    await button.click();
    const card = page.getByRole('dialog', { name: 'Aster, showoff card', exact: true });
    await expect(card).toBeVisible(); await expect(card.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect(card.locator('[data-showoff-banner="supporter-banner"]')).toBeVisible();
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(card).toHaveCount(0); await expect(button).toBeFocused();
    await button.press('Enter'); await expect(card).toBeVisible(); await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0); await expect(button).toBeFocused(); await expect(menu).toBeVisible();
  });
});
