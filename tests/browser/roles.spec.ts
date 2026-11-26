import { randomUUID } from 'node:crypto';
import type { DungeonPartiesRead } from '@contracts/parties';
import type { PveRolesState } from '@contracts/roles';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { itemFixture, ownerFixture, worldFixture } from '../fixtures/domain';
import { STRATEGY_FIGHT } from '../fixtures/strategy';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test } from './fixtures';
import { dungeonLiveData, routeLiveReads, seedSession } from './live-routes';
import { openMenuSection } from './section-helpers';
import { openMenu, quietArrivals } from './shell-helpers';

const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const roleProgress: PveRolesState['progress'] = {
  tank: { xp: 48, level: 3 }, summoner: { xp: 6, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 },
};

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
    let value: PveRolesState = { revision: 0, level: 12, roleId: null, effectiveSlotIndex: null, presets: {}, progress: roleProgress };
    await page.route('**/functions/v1/game-command', async route => {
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
    const name = overview.getByRole('heading', { name: owner.name, exact: true });
    const classLine = overview.getByText('Guardian · Level 12 · Bronze league', { exact: true });
    const title = overview.getByRole('button', { name: /^Title:/ });
    await expect(classLine).toHaveCount(1);
    await expect(opener).toBeVisible();
    await expect(title).toBeVisible();
    if (info.project.name === 'mobile') {
      const nameBox = (await name.boundingBox())!;
      const classBox = (await classLine.boundingBox())!;
      const titleBox = (await title.boundingBox())!;
      const openerBox = (await opener.boundingBox())!;
      expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(classBox.y);
      expect(classBox.y + classBox.height).toBeLessThanOrEqual(Math.min(titleBox.y, openerBox.y));
      expect(titleBox.x + titleBox.width <= openerBox.x || titleBox.y + titleBox.height <= openerBox.y).toBe(true);
    }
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

  test('previews locked roles and their abilities below gladiator level 3', async ({ page, context }) => {
    const user = await seedSession(context);
    await routeLiveReads(context, { world: worldFixture, owner: ownerFixture, ownerAccountId: user.id, rulesVersion: 'v3' });
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (route.request().postDataJSON()?.kind !== 'read-pve-roles') return route.fallback();
      const value: PveRolesState = { revision: 0, level: 1, roleId: null, effectiveSlotIndex: null, presets: {},
        progress: { ...roleProgress, tank: { xp: 0, level: 1 } } };
      return route.fulfill({ headers, json: { ok: true, value } });
    });
    await page.goto('/game/');
    const overview = await openMenuSection(page, 'My gladiator', 'Overview');
    await overview.getByRole('button', { name: 'PvE roles', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose a role' });
    await expect(dialog.getByText('Reach gladiator level 3 to choose a role.')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Tank', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: 'Stand Firm', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('radio', { name: 'Shield Line', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Save role', exact: true })).toBeDisabled();
  });

  test('retains a draft and updates its expected revision after a competing save', async ({ page, context }) => {
    const user = await seedSession(context);
    const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 12 } };
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion: 'v3' });
    let value: PveRolesState = { revision: 0, level: 12, roleId: null, effectiveSlotIndex: null, presets: {}, progress: roleProgress };
    const writes: Record<string, unknown>[] = [];
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.kind === 'read-pve-roles') return route.fulfill({ headers, json: { ok: true, value } });
      if (body.kind !== 'save-pve-role') return route.fallback();
      writes.push(body);
      if (writes.length === 1) {
        value = { ...value, revision: 1, roleId: 'summoner', effectiveSlotIndex: worldFixture.slotIndex + 1 };
        return route.fulfill({ headers, status: 409, json: { ok: false, code: 'conflict' } });
      }
      value = { ...value, revision: 2, roleId: 'tank', presets: { tank: { abilityId: 'shield-line', gearMode: 'worn' } } };
      return route.fulfill({ headers, json: { ok: true, receiptId: randomUUID(), value } });
    });
    await page.goto('/game/');
    const overview = await openMenuSection(page, 'My gladiator', 'Overview');
    await overview.getByRole('button', { name: 'PvE roles', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose a role' });
    await dialog.getByRole('radio', { name: 'Tank', exact: true }).click();
    const ability = dialog.getByRole('radio', { name: 'Shield Line', exact: true });
    await ability.check();
    const save = dialog.getByRole('button', { name: 'Save role', exact: true });
    await save.click();
    await expect(dialog.getByRole('alert')).toHaveText('Your role changed elsewhere. Reload your role and try again.');
    await expect(ability).toBeChecked();
    await expect(save).toBeFocused();
    await save.click();
    await expect(dialog.getByRole('status')).toHaveText('Role saved for your next departure.');
    expect(writes.map(({ expectedRevision, roleId, abilityId }) => ({ expectedRevision, roleId, abilityId }))).toEqual([
      { expectedRevision: 0, roleId: 'tank', abilityId: 'shield-line' },
      { expectedRevision: 1, roleId: 'tank', abilityId: 'shield-line' },
    ]);
    expect(writes[0].operationId).not.toBe(writes[1].operationId);
  });

  for (const rulesVersion of ['v3', 'v4'] as const) test(`saves a custom PvE bow build under ${rulesVersion} and leaves worn equipment untouched`, async ({ page, context }) => {
    const user = await seedSession(context);
    const [sword, shield] = ['sword:1:common', 'round-shield:1:common'].map(key => itemFixture(CATALOG_V1.items[key]));
    const bow = rulesVersion === 'v4'
      ? { ...itemFixture(CATALOG_V2.items['reedstring-bow:15:common']), catalogVersion: 'v2', origin: 'expedition' as const }
      : itemFixture(CATALOG_V1.items['bow:1:common']);
    const level = rulesVersion === 'v4' ? 15 : 12;
    const worn = { ...ownerFixture.currentBuild.equipment, weapon: sword.id, offHand: shield.id };
    const owner = { ...ownerFixture, currentBuild: { ...ownerFixture.currentBuild, equipment: worn },
      progression: { ...ownerFixture.progression, level }, inventory: [sword, shield, bow] };
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion });
    const value: PveRolesState = { revision: 0, level, roleId: null, effectiveSlotIndex: null, presets: {}, progress: roleProgress };
    const writes: Record<string, unknown>[] = [];
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.kind === 'read-pve-roles') return route.fulfill({ headers, json: { ok: true, value } });
      // Only the role save: the camp's own presence signal also carries an operation id.
      if (body.kind === 'save-pve-role') writes.push(body);
      if (body.kind !== 'save-pve-role') return route.fallback();
      return route.fulfill({ headers, json: { ok: true, receiptId: randomUUID(), value: { ...value, revision: 1, roleId: 'ranger',
        effectiveSlotIndex: worldFixture.slotIndex + 1,
        presets: { ranger: { gearMode: body.gearMode, equipment: body.equipment, stance: body.stance, abilityId: body.abilityId } } } } });
    });
    await page.goto('/game/');
    const overview = await openMenuSection(page, 'My gladiator', 'Overview');
    await overview.getByRole('button', { name: 'PvE roles', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose a role' });
    await dialog.getByRole('radio', { name: 'Ranger', exact: true }).click();
    await expect(dialog.getByText('Equip a bow to use Ranger abilities.', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Set PvE gear', exact: true }).click();
    const weapon = dialog.getByRole('combobox', { name: 'Weapon', exact: true });
    await expect(weapon).toHaveValue(sword.id);
    await weapon.selectOption(bow.id);
    await dialog.getByRole('combobox', { name: 'Stance', exact: true }).selectOption('defensive');
    await expect(dialog.getByRole('combobox', { name: 'Off hand', exact: true })).toBeDisabled();
    await expect(dialog.getByText('Equip a bow to use Ranger abilities.', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('25% Ember damage', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Use worn gear', exact: true }).click();
    await dialog.getByRole('button', { name: 'Set PvE gear', exact: true }).click();
    await expect(weapon).toHaveValue(bow.id);
    await dialog.getByRole('button', { name: 'Save role', exact: true }).click();
    await expect(dialog.getByText('Role saved for your next departure.', { exact: true })).toBeVisible();
    expect(writes).toEqual([{ kind: 'save-pve-role', operationId: expect.any(String), expectedRevision: 0,
      roleId: 'ranger', abilityId: 'longshot', gearMode: 'custom', stance: 'defensive',
      equipment: { ...worn, weapon: bow.id, offHand: null } }]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows accepted party roles, the cutoff and the frozen departure roster', async ({ page, context }) => {
    const user = await seedSession(context);
    const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 12 } };
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion: 'v3' });
    const slotIndex = worldFixture.slotIndex + 1;
    const accepted = [
      { gladiatorId: owner.gladiatorId, name: owner.name, inviteId: randomUUID(), status: 'leader', pveRole: { id: 'tank', level: 3 } },
      { gladiatorId: randomUUID(), name: 'Varro', inviteId: randomUUID(), status: 'accepted', pveRole: { id: 'buffer', level: 2 } },
      { gladiatorId: randomUUID(), name: 'Rufus', inviteId: randomUUID(), status: 'pending', pveRole: { id: 'ranger', level: 4 } },
    ] as const;
    let value: DungeonPartiesRead = { slotIndex, invites: [], friends: [], departure: null, ownPveRole: { id: 'tank', level: 3 },
      party: { id: randomUUID(), dungeonId: 'troll-hall', version: 1, slotIndex, members: [...accepted] } };
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (route.request().postDataJSON()?.kind !== 'read-dungeon-parties') return route.fallback();
      return route.fulfill({ headers, json: { ok: true, value } });
    });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Dungeon party', exact: true }).click();
    const roster = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    await expect(roster.getByText('Buffer · Level 2', { exact: true })).toBeVisible();
    await expect(roster.getByText('Ranger · Level 4', { exact: true })).toHaveCount(0);
    await expect(roster.getByText('Roles lock at departure. Any mix of roles can enter.', { exact: true })).toBeVisible();
    await expect(roster.getByRole('button', { name: 'Change role', exact: true })).toBeVisible();
    value = { ...value, ownPveRole: { id: 'summoner', level: 1 }, party: null, departure: { dungeonId: 'troll-hall', slotIndex,
      activityId: randomUUID(), status: 'entering', members: accepted.slice(0, 2).map(({ gladiatorId, name, pveRole }) => ({ gladiatorId, name, pveRole })) } };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(roster.getByText('Roles locked for this run.', { exact: true })).toBeVisible();
    await expect(roster.getByText('Tank · Level 3', { exact: true })).toBeVisible();
    await expect(roster.getByRole('button', { name: 'Change role', exact: true })).toHaveCount(0);
    await expect(roster.getByRole('button', { name: 'Watch live', exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('lists elemental gear and the selected expedition’s enemy traits', async ({ page, context }) => {
    const user = await seedSession(context);
    const bow = itemFixture(CATALOG_V1.items['bow:1:common']);
    const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 12 }, inventory: [bow] };
    await routeLiveReads(context, { world: worldFixture, owner, ownerAccountId: user.id, rulesVersion: 'v3' });
    await page.goto('/game/');
    const inventory = await openMenu(page, 'Inventory and shops');
    await inventory.getByTestId(`tile-${bow.id}`).click();
    const card = inventory.getByTestId(`item-${bow.id}`);
    await expect(card.getByRole('region', { name: 'Elements', exact: true })).toContainText('25% Ember damage');
    await expect(card.getByText('PvE only', { exact: true })).toBeVisible();
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByLabel('afternoon activity').selectOption('expedition:mountain');
    await schedule.locator('summary').filter({ hasText: 'Enemy elements' }).click();
    await expect(schedule.getByText('Frost troll', { exact: true })).toBeVisible();
    await expect(schedule.getByText('15% Frost damage', { exact: true })).toBeVisible();
    await expect(schedule.getByText('Weak to Ember', { exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows settled role progress only in the owner’s rewards', async ({ page, context }) => {
    const user = await seedSession(context);
    const dungeon = dungeonLiveData('member-fell-party-cleared', { owner: ownerFixture, ownerAccountId: user.id, expired: true });
    const settled = dungeon.notifications?.[0].summary;
    if (!settled) throw new Error('This dungeon fixture must include the owner’s settled summary.');
    const summary = { ...settled, roleXp: { roleId: 'summoner', amount: 2, level: 2, leveledUp: true } as const };
    await routeLiveReads(context, { ...dungeon, rulesVersion: 'v3', notifications: [{ summary }] });
    await page.goto('/game/');
    const results = await openMenu(page, 'Results');
    await results.getByRole('tab', { name: 'Everyone', exact: true }).click();
    await expect(results.getByText(/Wolf Den/).first()).toBeVisible();
    await expect(results.getByText('+2 Summoner XP', { exact: true })).toHaveCount(0);
    await results.getByRole('tab', { name: 'Your rewards', exact: true }).click();
    await expect(results.getByText('+2 Summoner XP', { exact: true })).toBeVisible();
    await expect(results.getByText('Summoner reached level 2.', { exact: true })).toBeVisible();
  });

  test('reveals a role ability only at its timestamp and filters conventional hits', async ({ page, context }, info) => {
    const data = dungeonLiveData('room-lost');
    const fight = STRATEGY_FIGHT;
    const cast = { kind: 'ability', sequence: 0, elapsedMs: fight.log.events[0].elapsedMs,
      casterId: fight.log.participants.find(unit => unit.side === 0)!.id, ability: 'rally' } as const;
    const roleFight = { ...fight, log: { ...fight.log, pveVersion: 'pve-v1' as const,
      participants: fight.log.participants.map(unit => unit.id === cast.casterId
        ? { ...unit, pveRole: { id: 'buffer', level: 1, ability: 'rally' } as const } : unit),
      events: [cast, ...fight.log.events.map(event => ({ ...event, sequence: event.sequence + 1 }))] } };
    await routeLiveReads(context, { ...data, rulesVersion: 'v3', dungeonFights: [roleFight] });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/replay/?run=${encodeURIComponent(fight.run_id)}&fight=${fight.ordinal}`);
    const controls = page.getByRole('group', { name: 'Party replay controls' });
    const line = page.getByRole('list', { name: 'Fight log', exact: true }).getByRole('listitem').filter({ hasText: 'Varro uses Rally.' });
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
