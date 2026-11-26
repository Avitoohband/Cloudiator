import { randomUUID } from 'node:crypto';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { STRATEGY_FIGHT } from '../fixtures/strategy';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test } from './fixtures';
import { dungeonLiveData, routeLiveReads, seedSession } from './live-routes';
import { openMenuSection } from './section-helpers';
import { quietArrivals } from './shell-helpers';

const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

test.describe('Scheduled PvE roles', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Roles use the development routed transport.');

  test.beforeEach(async ({ page, context }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await quietArrivals(context);
  });

  test('shows earned ability choices, saves a role for departure and returns focus', async ({ page, context }, info) => {
    const user = await seedSession(context);
    const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 12 } };
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion: 'v3' });
    const writes: unknown[] = [];
    let reads = 0;
    let value = {
      revision: 0, level: 12, roleId: null as string | null, effectiveSlotIndex: null as number | null, presets: {},
      progress: { tank: { xp: 48, level: 3 }, summoner: { xp: 6, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 } },
    };
    await context.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.kind === 'read-pve-roles') {
        reads++;
        return route.fulfill({ headers, json: { ok: true, value } });
      }
      if (body.kind !== 'save-pve-role') return route.fallback();
      writes.push(body);
      value = { ...value, revision: 1, roleId: 'tank', effectiveSlotIndex: worldFixture.slotIndex + 1,
        presets: { tank: { abilityId: 'shield-line', gearMode: 'worn' } } };
      return route.fulfill({ headers, json: { ok: true, receiptId: randomUUID(), value } });
    });
    await page.goto('/game/');
    const overview = await openMenuSection(page, 'My gladiator', 'Overview');
    const opener = overview.getByRole('button', { name: 'PvE roles', exact: true });
    expect(reads).toBe(0);
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Choose a role' });
    await expect(dialog.getByRole('radio', { name: 'No role', exact: true })).toBeChecked();
    await dialog.getByRole('radio', { name: /^Tank/ }).click();
    await expect(dialog.getByText('18 / 30 role XP', { exact: true })).toBeVisible();
    await dialog.getByRole('radio', { name: /^Shield Line/ }).check();
    const save = dialog.getByRole('button', { name: 'Save role', exact: true });
    if (info.project.name === 'mobile') expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await save.click();
    await expect(dialog.getByRole('status')).toContainText('Role saved for your next departure.');
    expect(writes).toEqual([expect.objectContaining({ kind: 'save-pve-role', expectedRevision: 0, roleId: 'tank', abilityId: 'shield-line', gearMode: 'worn' })]);
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  });

  test('reveals a role ability only at its timestamp and filters conventional hits', async ({ page, context }, info) => {
    const data = dungeonLiveData('room-lost');
    const fight = STRATEGY_FIGHT;
    const cast = { kind: 'ability', sequence: 0, elapsedMs: fight.log.events[0].elapsedMs,
      casterId: fight.log.participants.find(unit => unit.side === 0)!.id, ability: 'rally' } as const;
    const roleFight = { ...fight, log: { ...fight.log, pveVersion: 'pve-v1' as const,
      events: [cast, ...fight.log.events.map(event => ({ ...event, sequence: event.sequence + 1 }))] } };
    await routeLiveReads(context, { ...data, rulesVersion: 'v3', dungeonFights: [roleFight] });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/replay/?run=${encodeURIComponent(fight.run_id)}&fight=${fight.ordinal}`);
    const controls = page.getByRole('group', { name: 'Party replay controls' });
    const line = page.getByText('Varro uses Rally.', { exact: true });
    await expect(controls.getByRole('slider', { name: 'Replay position' })).toBeVisible();
    await expect(line).toHaveCount(0);
    await controls.getByRole('button', { name: 'Skip to the result' }).click();
    if (info.project.name === 'mobile') await page.locator('summary').filter({ hasText: 'Fight log' }).click();
    await expect(line).toBeVisible();
    await expect(page.getByText(/targets Troll shaman/)).toBeVisible();
    await page.getByText('Role abilities only', { exact: true }).click();
    await expect(line).toBeVisible();
    await expect(page.getByText(/targets Troll shaman/)).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });
});
