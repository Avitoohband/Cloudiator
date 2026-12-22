import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import ironwakeMap from '../../public/assets/raids/ironwake-redoubt-map.json' with { type: 'json' };
import aerieMap from '../../public/assets/raids/cinder-aerie-map.json' with { type: 'json' };
import { screenToWorld, worldToScreen } from '../../src/game/iso';
import { mapBackdrop } from '../../src/game/map-backdrops';
import { cssRgb } from './backdrop-pixels';
import type { RaidCue, RaidOwnerRead, RaidRunRead } from '@contracts/raids';
import { noHorizontalScroll } from './a11y-helpers';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import { openCard, pageToTile, pickerBar, pickerRoot, showAllTiles } from './schedule-helpers';

const slotIndex = 373249;
const nowMs = slotIndex * 4_800_000 - 10_000;
const weekStartMs = Date.UTC(2026, 9, 5);
const nextWeekMs = weekStartMs + 604_800_000;
const runId = '49540a3d-7f32-49a1-aa10-1200d1ed4911';
const heroId = '49540a3d-7f32-49a1-aa10-1200d1ed4912';

async function player(context: BrowserContext, page: Page, locked = false, questStep: number = 0,
  scenario?: { run?: RaidRunRead; liveNow?: number; scene?: 'live' | 'replay'; abandon?: boolean;
    nextWeek?: boolean; ownerRaid?: Partial<Pick<RaidOwnerRead, 'activeActivityId' | 'results'>> }) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const serverNow = scenario?.liveNow ?? nowMs;
  await routeLiveReads(context, { owner: { ...ownerFixture, currentActivity: null, processedSlotIndex: slotIndex - 1,
    progression: { ...ownerFixture.progression, level: 30 } }, ownerAccountId: user.id,
    world: { ...worldFixture, serverNowMs: serverNow, slotIndex: Math.floor(serverNow / 4_800_000) }, rulesVersion: 'v4', serverNowMs: () => serverNow });
  const commands: Record<string, unknown>[] = [];
  let booking: { content: string; mode: string; slotIndex: number; version: number } | null = null;
  let party: { id: string; dungeonId: string; dungeonMode?: string; slotIndex: number; version: number; members: unknown[] } | null = null;
  const friend = { gladiatorId: heroId, name: 'Varro', level: 30 };
  const targetSlot = scenario?.nextWeek ? nextWeekMs / 4_800_000 + 1 : slotIndex;
  const targetWeek = scenario?.nextWeek ? nextWeekMs : weekStartMs;
  const raid = () => ({ slotIndex: targetSlot, weekStartMs: targetWeek, resetAtMs: targetWeek + 604_800_000,
    raid: { startsUsed: locked ? 2 : 0, cleared: false }, aerie: { chestTaken: questStep > 1 }, booking,
    questStep, activeActivityId: null, results: [], ...scenario?.ownerRaid, ...(scenario?.abandon ? { rested: 'raid' } : {}) });
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown) => route.fulfill({ json: { ok: true, receiptId: 'raid-receipt', value }, headers: {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
    } });
    switch (command.kind) {
      case 'read-raids': return reply(raid());
      case 'read-raid-run':
        if (scenario?.run && scenario.run.activityId === command.activityId) return reply(scenario.run);
        return route.fallback();
      case 'read-dungeon-parties': return reply({ slotIndex: targetSlot, party, friends: [friend], invites: [], departure: null });
      case 'plan-solo-raid':
        commands.push(command); booking = { content: 'ironwake-redoubt', mode: 'solo', slotIndex: targetSlot, version: 1 }; return reply(booking);
      case 'cancel-raid': commands.push(command); booking = null; return reply(null);
      case 'create-dungeon-party':
        commands.push(command);
        party = { id: runId, dungeonId: String(command.dungeonId), slotIndex: targetSlot, version: 1, members: [
          { inviteId: runId, gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name, status: 'leader' },
          { inviteId: heroId, gladiatorId: heroId, name: friend.name, status: 'pending' },
        ], ...(command.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}) };
        booking = { content: String(command.dungeonId), mode: command.dungeonMode === 'challenge' ? 'challenge' : 'standard', slotIndex: targetSlot, version: 1 };
        return reply({ id: runId, status: 'pending' });
      case 'accept-quest': commands.push(command); questStep = 2; return reply({ questStep });
      case 'finish-quest': commands.push(command); questStep = 4; return reply({ questStep });
      default: return route.fallback();
    }
  });
  await page.goto(scenario?.run && scenario.scene ? `/game/?view=raid&activity=${scenario.run.activityId}${scenario.scene === 'replay' ? '&play=trip' : ''}` : '/game/');
  await expectOwnerShown(page, ownerFixture.name);
  return commands;
}

async function openRaids(page: Page) {
  const schedule = await openMenu(page, 'Schedule');
  // 2.0.4 part 3: the raids are a booking card in the afternoon's picker. Choose solo opens their schedule on Raids at the solo panel
  // (Task 6, design Decision 7); these cases start from the Raids list, one Back away.
  await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
  await openCard(schedule, 'Ironwake Redoubt');
  await pickerBar(schedule).getByRole('button', { name: 'Choose solo', exact: true }).click();
  await schedule.getByRole('button', { name: 'Back to Raids', exact: true }).click();
  return schedule;
}

const fightLog = DUNGEON_FIXTURES['full-victory'].fights[3].log;
const run = (content: RaidRunRead['content'], stage: RaidRunRead['stage'], reached: number, veyr: RaidCue[] = []): RaidRunRead => {
  const isRaid = content === 'ironwake-redoubt';
  const minutes = isRaid ? [16, 40, 64, 104, 144] : [16, 32, 48, 64];
  return { activityId: runId, runId, content, mode: isRaid ? 'party' : 'challenge', startSlotIndex: slotIndex,
    endAtMs: (slotIndex + (isRaid ? 2 : 1)) * 4_800_000, stage,
    stages: minutes.slice(0, reached).map((minute, index) => ({ ordinal: index + 1, offsetMs: 60_000 * minute,
      won: stage !== 'defeat' || index + 1 !== reached, log: fightLog, cues: !isRaid && index === 3 ? veyr : [] })) };
};

test.describe('Raids and the dragon', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in raids use development-only routed reads.');
  test.beforeEach(async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('the weekly Ironwake lock applies to both buttons but leaves the Aerie open', async ({ context, page }) => {
    await player(context, page, true);
    const schedule = await openRaids(page);
    await expect(schedule.getByText('No attempts left this week')).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Choose solo' })).toBeDisabled();
    await expect(schedule.getByRole('button', { name: 'Choose party' })).toBeDisabled();
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await expect(schedule.getByRole('heading', { name: 'The Cinder Aerie' })).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Choose party' })).toBeEnabled();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // The 2.0.2 film (5 Dec 2026): the camp showed the Save Prince Tavin bar to every level-27+ gladiator until Schedule or
  // Results was opened, even after the quest was done, because the quest step was read only while those menus were open.
  test('the camp offers Save Prince Tavin only while the quest is unfinished', async ({ context, page }) => {
    let reads = 0;
    page.on('request', request => {
      if (!request.url().includes('/functions/v1/game-command') || request.method() !== 'POST') return;
      try { if ((request.postDataJSON() as { kind?: string } | null)?.kind === 'read-raids') reads++; } catch { /* not JSON */ }
    });
    await player(context, page, false, 4);
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Save Prince Tavin', exact: true })).toHaveCount(0);
  });

  test('the camp still offers Save Prince Tavin before the quest is done', async ({ context, page }) => {
    await player(context, page, false, 0);
    await expect(page.getByRole('button', { name: 'Save Prince Tavin', exact: true })).toBeVisible();
  });

  test('books and cancels the two-slot Ironwake run without submitting a Regular schedule edit', async ({ context, page }) => {
    const commands = await player(context, page);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Choose solo' }).click();
    await expect(schedule.getByText('This replaces two slots.')).toBeVisible();
    await schedule.getByRole('button', { name: 'Plan solo raid' }).click();
    await expect(schedule.getByText('Raid planned')).toBeVisible();
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await schedule.getByRole('button', { name: 'View schedule' }).click();
    await expect(schedule.getByText('Raid planned')).toBeVisible();
    await schedule.getByRole('button', { name: 'Cancel raid' }).press('Enter');
    await expect(schedule.getByRole('button', { name: 'Choose solo' })).toBeEnabled();
    await expect(schedule.getByText('Raid cancelled. Your usual schedule applies.')).toBeFocused();
    expect(commands).toEqual([{ kind: 'plan-solo-raid', operationId: expect.any(String), slotIndex },
      { kind: 'cancel-raid', operationId: expect.any(String), slotIndex, expectedVersion: 1 }]);
  });

  // 2.0.6: the raids' maps were redrawn, and their old atlases are gone. The cards keep the approved scenery, which is baked in the card sheet.
  test('shows both raid cards with their scenery and asks for no missing art', async ({ context, page }) => {
    const asked = new Map<string, number | string>();
    const art = (url: string) => new URL(url).pathname.startsWith('/assets/') ? new URL(url).pathname : null;
    page.on('response', response => { const path = art(response.url()); if (path) asked.set(path, response.status()); });
    page.on('requestfailed', request => { const path = art(request.url()); if (path) asked.set(path, request.failure()?.errorText ?? 'failed'); });
    await player(context, page);
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    for (const [name, site] of [['The Cinder Aerie', 'cinder-aerie'], ['Ironwake Redoubt', 'ironwake-redoubt']] as const) {
      const picture = `[data-card-picture="${site}"]`;
      await showAllTiles(schedule);
      const small = (await pageToTile(schedule, name)).locator(picture);
      await expect(small).toBeVisible();
      await expect(small).not.toHaveAttribute('data-missing', '');
      await openCard(schedule, name);
      await expect(pickerRoot(schedule).locator(picture)).toBeVisible();
    }
    // On to the raid's own page, with the new map.
    await pickerBar(schedule).getByRole('button', { name: 'Choose solo', exact: true }).click();
    await schedule.getByRole('button', { name: 'Back to Raids', exact: true }).click();
    await expect(schedule.locator('[data-raid-map="ironwake-redoubt"]')).toHaveAttribute('data-ready', 'true');
    expect([...asked].filter(([, status]) => status !== 200 && status !== 304), 'art that did not load').toEqual([]);
    expect([...asked.keys()].some(path => /\/schedule-cards\.[0-9a-f]+\.png$/.test(path)), 'the card sheet was asked for').toBe(true);
  });

  // 8 Dec 2026 (release gate): the focus check ran on the next animation frame, which can come before React has drawn
  // the list. It then still saw the removed Cancel raid button focused and left the focus to fall away. Here the raid
  // schedule's own frames after the cancel run at once (the camp's frames are untouched), the slow case made certain.
  // The development build keeps the component's name in the stack; this spec runs only there.
  test('moves the focus to "Raid cancelled" even when a frame comes before the screen updates', async ({ context, page }) => {
    await page.addInitScript(() => {
      const frame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => {
        if (!(window as { __framesAtOnce?: boolean }).__framesAtOnce || !new Error().stack?.includes('RaidSchedule')) return frame(callback);
        queueMicrotask(() => callback(performance.now()));
        return 0;
      };
    });
    await player(context, page);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Choose solo' }).click();
    await schedule.getByRole('button', { name: 'Plan solo raid' }).click();
    await expect(schedule.getByText('Raid planned')).toBeVisible();
    await page.evaluate(() => { (window as { __framesAtOnce?: boolean }).__framesAtOnce = true; });
    await schedule.getByRole('button', { name: 'Cancel raid' }).press('Enter');
    await expect(schedule.getByRole('button', { name: 'Choose solo' })).toBeEnabled();
    await expect(schedule.getByText('Raid cancelled. Your usual schedule applies.')).toBeFocused();
  });

  test('books the next week while watching the previous week remains available', async ({ context, page }) => {
    const commands = await player(context, page, false, 0, { nextWeek: true, liveNow: nextWeekMs - 3_600_000,
      ownerRaid: { activeActivityId: runId } });
    const schedule = await openRaids(page);
    await expect(schedule.getByRole('button', { name: 'Watch live' })).toBeVisible();
    await schedule.getByRole('button', { name: 'Choose solo' }).click();
    await schedule.getByRole('button', { name: 'Plan solo raid' }).click();
    await expect(schedule.getByText('Raid planned')).toBeVisible();
    await schedule.getByRole('button', { name: 'Back to Raids' }).click();
    await expect(schedule.getByRole('button', { name: 'Watch live' })).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'View schedule' })).toBeVisible();
    expect(commands).toEqual([{ kind: 'plan-solo-raid', operationId: expect.any(String), slotIndex: nextWeekMs / 4_800_000 + 1 }]);
  });

  test('an Aerie booking keeps its difficulty and the completed quest still grants its trophy after a spent chest', async ({ context, page }) => {
    const commands = await player(context, page, false, 3);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await expect(schedule.getByText('Chest already opened')).toBeVisible();
    await schedule.getByRole('button', { name: 'Party challenge', exact: true }).click();
    await schedule.getByRole('button', { name: 'Choose party' }).click();
    await page.getByRole('button', { name: 'Add Varro' }).click();
    await page.getByRole('button', { name: 'Confirm trip' }).click();
    await expect(page.getByText('Invite sent', { exact: true })).toBeVisible();
    await page.locator('[data-dungeon-party]').getByRole('button', { name: 'Back to Schedule' }).first().click();
    await expect(schedule.getByRole('button', { name: 'Party challenge', exact: true })).toBeDisabled();
    await schedule.getByRole('button', { name: 'Save Prince Tavin', exact: true }).click();
    await schedule.getByRole('button', { name: 'Meet Tavin at camp', exact: true }).click();
    await expect(schedule.getByText('Tavin’s signal lantern')).toBeVisible();
    expect(commands).toContainEqual(expect.objectContaining({ kind: 'create-dungeon-party', dungeonId: 'cinder-aerie', dungeonMode: 'challenge' }));
    expect(commands).toContainEqual(expect.objectContaining({ kind: 'finish-quest', questId: 'save-prince-tavin' }));
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // Avi, 10 Dec 2026: "after choosing a party there is not confirmation button and in the schedule it shows the previous pick".
  // Approved mockup (logs/mockups-20261210/aerie-confirm): Add only marks a friend, Confirm trip books, and the party window,
  // the Aerie page and Schedule's afternoon card all say Booked.
  test('books the Aerie only on Confirm trip and shows it as booked on the Aerie page and Schedule', async ({ context, page }) => {
    const commands = await player(context, page);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await schedule.getByRole('button', { name: 'Choose party' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose party' });
    const confirm = picker.getByRole('button', { name: 'Confirm trip' });
    await expect(confirm).toBeDisabled();
    await expect(picker.getByText('Add at least 1 friend.')).toBeVisible();
    const add = picker.getByRole('button', { name: 'Add Varro' });
    await add.click();
    await expect(add).toHaveAttribute('aria-pressed', 'true');
    await expect(picker.getByText('Party: Aster + Varro')).toBeVisible();
    expect(commands).toEqual([]);
    await add.click();
    await expect(add).toHaveAttribute('aria-pressed', 'false');
    await expect(confirm).toBeDisabled();
    await add.click();
    await confirm.click();
    const roster = page.getByRole('dialog', { name: 'Dungeon party' });
    await expect(roster.getByText('✓ Booked: The Cinder Aerie')).toBeVisible();
    await expect(roster.getByText(/^Varro has until .+ to accept\. If no friend has accepted by then, you rest instead and no stamina is used\.$/)).toBeVisible();
    expect(commands).toEqual([{ kind: 'create-dungeon-party', operationId: expect.any(String), slotIndex, dungeonId: 'cinder-aerie', targetGladiatorId: heroId,
      dungeonMode: 'challenge' }]);
    await roster.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(schedule.getByText(/^✓ Booked · Next afternoon · /)).toBeVisible();
    await schedule.getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    const booked = schedule.getByTestId('afternoon-booked');
    await expect(booked).toContainText('The Cinder Aerie · Booked');
    await expect(booked).toContainText(/Next afternoon · .+ · replaces Expedition: Woodland Path once$/);
    await expect(booked.getByRole('button', { name: 'View party' })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // Avi, 11 Dec 2026: "when going to cinder aerie with party, it must tick the party challenge. because now I booked a party but
  // the tick was off". An Aerie party starts on Party challenge; Standard is still one press away before booking.
  test('starts an Aerie party on Party challenge, and Standard can still be chosen before booking', async ({ context, page }) => {
    const commands = await player(context, page);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await expect(schedule.getByRole('button', { name: 'Party challenge', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(schedule.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await schedule.getByRole('button', { name: 'Choose party' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose party' });
    await picker.getByRole('button', { name: 'Add Varro' }).click();
    await picker.getByRole('button', { name: 'Confirm trip' }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon party' }).getByText('✓ Booked: The Cinder Aerie')).toBeVisible();
    expect(commands).toEqual([{ kind: 'create-dungeon-party', operationId: expect.any(String), slotIndex, dungeonId: 'cinder-aerie',
      targetGladiatorId: heroId, dungeonMode: 'challenge' }]);
  });

  test('books a Standard Aerie party when Standard is chosen', async ({ context, page }) => {
    const commands = await player(context, page);
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Dungeon', exact: true }).click();
    await schedule.getByRole('button', { name: 'Standard', exact: true }).click();
    await expect(schedule.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await schedule.getByRole('button', { name: 'Choose party' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose party' });
    await picker.getByRole('button', { name: 'Add Varro' }).click();
    await picker.getByRole('button', { name: 'Confirm trip' }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon party' }).getByText('✓ Booked: The Cinder Aerie')).toBeVisible();
    expect(commands).toEqual([{ kind: 'create-dungeon-party', operationId: expect.any(String), slotIndex, dungeonId: 'cinder-aerie',
      targetGladiatorId: heroId }]);
  });

  test('a short party preserves both the attempt and evening', async ({ context, page }) => {
    await player(context, page, false, 0, { abandon: true });
    const schedule = await openRaids(page);
    await expect(schedule.getByText('2 of 2 attempts left this week')).toBeVisible();
    await expect(schedule.getByText(/Your attempt is still available. Your evening is free./)).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Choose party' })).toBeEnabled();
  });

  test('opens the second segment on its real map without revealing the final fight', async ({ context, page }) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'active', 4), scene: 'live', liveNow: slotIndex * 4_800_000 + 104 * 60_000 });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    await expect(scene.getByText('Evening continuation')).toBeVisible();
    await expect(scene.getByRole('heading', { name: 'Minute 104 of 160' })).toBeVisible();
    await expect(scene.locator('[aria-current="step"]')).toContainText('Command yard');
    await expect(scene.locator('[data-raid-map="ironwake-redoubt"]')).toHaveAttribute('data-ready', 'true');
    await expect(scene.getByText('The keeper sweeps with its chain.')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.6: the raid's own canvas, its corner still outside the map at the entrance, where a replay starts.
  test('shows each raid its own backdrop around the map', async ({ context, page }) => {
    for (const map of [ironwakeMap, aerieMap]) {
      const site = map.id as RaidRunRead['content'];
      const centre = worldToScreen(map.spawn.x, map.spawn.y);
      const tile = screenToWorld(centre.x - 280 + 4, centre.y - 129 + 12 + 4);
      expect(tile.x < 0 || tile.y < 0 || tile.x >= map.width || tile.y >= map.height, `${site}: the corner is outside`).toBe(true);
      await player(context, page, false, 0, { run: run(site, 'victory', 4), scene: 'replay' });
      const canvas = page.getByRole('dialog', { name: 'Raid' }).locator(`[data-raid-map="${site}"]`);
      await expect(canvas).toHaveAttribute('data-ready', 'true');
      const [red, green, blue, alpha] = await canvas.evaluate((node: HTMLCanvasElement) => [...node.getContext('2d')!.getImageData(4, 4, 1, 1).data]);
      expect([`rgb(${red}, ${green}, ${blue})`, alpha], site).toEqual([cssRgb(mapBackdrop(site)), 255]);
      // The frame around the canvas is there first, and is taller than it on a narrow phone.
      await expect(canvas.locator('..')).toHaveCSS('background-color', cssRgb(mapBackdrop(site)));
    }
  });

  test('reveals each Veyr cue at its replay point and removes it on rewind', async ({ context, page }) => {
    const veyr: RaidCue[] = [
      { elapsedMs: 1, cue: 'breath-warning' }, { elapsedMs: 2, cue: 'breath' }, { elapsedMs: 3, cue: 'guard-open' },
      { elapsedMs: 4, cue: 'guard-close' }, { elapsedMs: 5, cue: 'wing-warning' }, { elapsedMs: 6, cue: 'wing-sweep' },
    ];
    await player(context, page, false, 0, { run: run('cinder-aerie', 'victory', 4, veyr), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    for (let i = 0; i < 4; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const range = scene.getByRole('slider', { name: 'Replay' });
    const dragon = scene.locator('[data-dragon-pose]');
    const texts = ['Veyr draws a breath.', 'Veyr breathes across the party.', 'Veyr’s chest is exposed.',
      'Veyr closes its guard.', 'Veyr spreads its wings.', 'Veyr sweeps the ledge.'];
    const poses = ['inhale', 'breath', 'open', 'idle', 'wing', 'wing'];
    await expect(scene.getByText(texts[0], { exact: true })).toHaveCount(0);
    for (const [index, text] of texts.entries()) {
      await range.press('ArrowRight');
      await expect(scene.getByText(text, { exact: true }).first()).toBeVisible();
      await expect(dragon).toHaveAttribute('data-dragon-pose', poses[index]);
    }
    await scene.getByRole('button', { name: 'Watch from the start' }).click();
    await expect(scene.getByText('Veyr draws a breath.', { exact: true })).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('plays Veyr’s breath pose and callout before the simultaneous open guard', async ({ context, page }) => {
    const breathAt = 5000;
    await player(context, page, false, 0, { run: run('cinder-aerie', 'victory', 4, [
      { elapsedMs: breathAt, cue: 'breath' }, { elapsedMs: breathAt, cue: 'guard-open' },
    ]), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    for (let i = 0; i < 4; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const seek = (ms: number) => slider.fill(String(64 * 60_000 + ms));
    const dragon = scene.locator('[data-dragon-pose]');
    const breath = scene.getByText('Veyr breathes across the party.', { exact: true });
    const guard = scene.getByText('Veyr’s chest is exposed.', { exact: true });
    await seek(breathAt - 1);
    await expect(breath).toHaveCount(0);
    await seek(breathAt + 120);
    await expect(dragon).toHaveAttribute('data-dragon-pose', 'breath');
    await expect(breath).toHaveCount(2);
    await expect(guard).toHaveCount(1);
    await seek(breathAt + 1000);
    await expect(dragon).toHaveAttribute('data-dragon-pose', 'open');
    await expect(guard).toHaveCount(2);
    await seek(breathAt - 1);
    await expect(dragon).toHaveAttribute('data-dragon-pose', 'idle');
    await expect(guard).toHaveCount(0);
  });

  test('clears Veyr’s wing warning from the callout after the boss falls', async ({ context, page }) => {
    const aerie = run('cinder-aerie', 'victory', 4, [{ elapsedMs: 1, cue: 'wing-warning' }]);
    await player(context, page, false, 0, { run: aerie, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    for (let i = 0; i < 4; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const warning = scene.getByText('Veyr spreads its wings.', { exact: true });
    await slider.press('ArrowRight');
    await expect(warning).toHaveCount(2);
    await slider.fill(String(aerie.stages[3].offsetMs + fightLog.durationMs));
    await expect(scene.locator('[data-dragon-pose]')).toHaveAttribute('data-dragon-pose', 'defeat');
    await expect(warning).toHaveCount(1);
    await expect(scene.getByText('Veyr falls.', { exact: true })).toBeVisible();
    await expect(slider).toBeFocused();
  });

  test('keeps the weekly chest private and opens its replay from Your rewards', async ({ context, page }) => {
    const aerie = run('cinder-aerie', 'victory', 4);
    await player(context, page, false, 0, { run: aerie, liveNow: aerie.endAtMs + 1000,
      ownerRaid: { results: [{ activityId: runId, content: 'cinder-aerie', mode: 'challenge', startSlotIndex: slotIndex,
        result: 'victory', chestStatus: 'opened', replayExpiresAtMs: aerie.endAtMs + 604_800_000,
        rewards: { xp: 0, money: 60, loot: [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 10 }],
          boundOverflow: [{ catalogId: 'siltgate-blade:17:uncommon', catalogVersion: 'v2', salvage: 2 }] } }] } });
    const results = await openMenu(page, 'Results');
    await results.getByRole('tab', { name: 'Everyone' }).click();
    await expect(results.getByText('Weekly chest opened.')).toHaveCount(0);
    await results.getByRole('tab', { name: 'Your rewards' }).click();
    await expect(results.getByRole('heading', { name: 'The Cinder Aerie' })).toBeVisible();
    await expect(results.getByText('Weekly chest opened.')).toBeVisible();
    await expect(results.getByText('Max level')).toBeVisible();
    await expect(results.getByText('+60 gold', { exact: true })).toBeVisible();
    await expect(results.getByText('+10 Salvage', { exact: true })).toBeVisible();
    await expect(results.getByText('Bag full. Siltgate Blade became 2 Salvage.')).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await results.getByRole('button', { name: 'Replay', exact: true }).click();
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'The Cinder Aerie' })).toBeVisible();
    await expect(scene.getByRole('slider', { name: 'Replay' })).toBeVisible();
  });

  // ---- 2.0.4 fix E (Avi, 19 Dec: "I cound't see what my champ does and where is he"): you, your actions, map dots --------------
  // The fixture fight's first fighter is the signed-in owner (Aster); her first hit lands at 905 ms.
  const firstHit = 'Aster hits Alpha of the Den for 9 damage.';

  async function expectYouDot(scene: Locator) {
    const you = scene.locator('[data-raid-you]');
    await expect(you).toHaveCount(1);
    await expect(you).toHaveText('You');
    const dot = (await you.boundingBox())!, label = (await you.getByText('You', { exact: true }).boundingBox())!;
    const map = (await scene.locator('[data-raid-dots]').boundingBox())!;
    expect(dot.width).toBeGreaterThanOrEqual(12);
    expect(dot.height).toBeGreaterThanOrEqual(12);
    // The label sits inside the map, not clipped by its edges.
    expect(label.x).toBeGreaterThanOrEqual(map.x);
    expect(label.y).toBeGreaterThanOrEqual(map.y);
    expect(label.x + label.width).toBeLessThanOrEqual(map.x + map.width);
    expect(label.y + label.height).toBeLessThanOrEqual(map.y + map.height);
  }

  test('lists you first, shows your hits as the replay passes them, your target, the travel gap and your dot (fix E)', async ({ context, page }, info) => {
    const ironwake = run('ironwake-redoubt', 'victory', 5);
    await player(context, page, false, 0, { run: ironwake, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await scene.getByRole('button', { name: 'Next fight' }).click();
    const fighters = scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem');
    await expect(fighters).toHaveCount(4);
    await expect(fighters.first()).toContainText('Aster');
    await expect(fighters.first().getByText('You', { exact: true })).toBeVisible();
    await expect(fighters.filter({ has: page.getByText('You', { exact: true }) })).toHaveCount(1);

    const slider = scene.getByRole('slider', { name: 'Replay' });
    const offset = ironwake.stages[0].offsetMs;
    const hit = scene.getByText(firstHit, { exact: true });
    await slider.fill(String(offset + 904));
    await expect(hit).toHaveCount(0);
    await expect(scene.getByText(/^Your target:/)).toHaveCount(0);
    await slider.fill(String(offset + 905));
    await expect(hit).toHaveCount(1);
    await expect(scene.locator('li[data-own]').filter({ hasText: firstHit })).toHaveCount(1);
    await expect(scene.getByText('Your target: Alpha of the Den', { exact: true })).toBeVisible();
    await expect(scene.getByText('Fights play automatically.', { exact: true })).toBeVisible();
    await expectYouDot(scene);
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(3);
    await expect(scene.locator('[data-raid-dot="foe"]')).toHaveCount(1);

    // The fight is over: the party moves on to the next room, and the foe's dot is gone.
    await slider.fill(String(offset + fightLog.durationMs));
    await expect(scene.getByText('Moving to Winch room', { exact: true })).toBeVisible();
    await expect(scene.getByText('Fights play automatically.', { exact: true })).toHaveCount(0);
    await expect(scene.locator('[data-raid-dot="foe"]')).toHaveCount(0);
    await expect(scene.getByText(/^Your target:/)).toHaveCount(0);
    await expectYouDot(scene);
    // The phone layout's controls are 44 px touch targets (desktop keeps the shared bar's smaller icons).
    if (info.project.name === 'mobile') for (const name of ['Watch from the start', 'Next fight']) {
      const box = (await scene.getByRole('button', { name }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('in a live raid between fights says where the party is going and keeps your dot labelled (fix E)', async ({ context, page }) => {
    const live = run('ironwake-redoubt', 'active', 2);
    await player(context, page, false, 0, { run: live, scene: 'live',
      liveNow: slotIndex * 4_800_000 + live.stages[1].offsetMs + fightLog.durationMs + 60_000 });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByText('Watch live', { exact: true })).toBeVisible();
    await expect(scene.getByText('Moving to Floodwall', { exact: true })).toBeVisible();
    await expect(scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem').first()).toContainText('You');
    await expectYouDot(scene);
    await expect(scene.locator('li[data-own]').first()).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows a visitor no "You" in someone else’s raid (fix E)', async ({ context, page }) => {
    const stranger = { ...fightLog, participants: fightLog.participants.map((unit, index) =>
      index === 0 ? { ...unit, gladiatorId: '49540a3d-7f32-49a1-aa10-1200d1ed4999' } : unit) };
    const base = run('ironwake-redoubt', 'victory', 5);
    const visited = { ...base, stages: base.stages.map(stage => ({ ...stage, log: stranger })) };
    await player(context, page, false, 0, { run: visited, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await scene.getByRole('button', { name: 'Next fight' }).click();
    await scene.getByRole('slider', { name: 'Replay' }).fill(String(base.stages[0].offsetMs + 905));
    await expect(scene.getByText(firstHit, { exact: true })).toHaveCount(1);
    await expect(scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem')).toHaveCount(4);
    await expect(scene.getByText('You', { exact: true })).toHaveCount(0);
    await expect(scene.locator('[data-raid-you]')).toHaveCount(0);
    await expect(scene.locator('li[data-own]')).toHaveCount(0);
    await expect(scene.getByText(/^Your target:/)).toHaveCount(0);
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(3);
  });

  // Fix round 1 (controller, 19 Dec): opened early, the view still shows where your gladiator is.
  test('before the first fight of a replay shows the party at the entrance, you first, and where it is going (fix E round 1)', async ({ context, page }) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'Minute 0 of 160' })).toBeVisible();
    await expect(scene.getByText('Moving to Gate watch', { exact: true })).toBeVisible();
    const fighters = scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem');
    await expect(fighters).toHaveCount(3);
    await expect(fighters.first()).toContainText('Aster');
    await expect(fighters.first().getByText('You', { exact: true })).toBeVisible();
    await expect(scene.getByRole('list', { name: 'Fighters' }).getByText('Alpha of the Den')).toHaveCount(0);
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(3);
    await expect(scene.locator('[data-raid-dot="foe"]')).toHaveCount(0);
    await expectYouDot(scene);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('before the first fight of a live raid shows you at the entrance on the way to the first room (fix E round 1)', async ({ context, page }) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'active', 0), scene: 'live', liveNow: slotIndex * 4_800_000 + 5 * 60_000 });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByText('Watch live', { exact: true })).toBeVisible();
    await expect(scene.getByText('Moving to Gate watch', { exact: true })).toBeVisible();
    const fighters = scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem');
    await expect(fighters).toHaveCount(1);
    await expect(fighters.first()).toContainText('Aster');
    await expect(fighters.first().getByText('You', { exact: true })).toBeVisible();
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(1);
    await expectYouDot(scene);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('keeps the next fight’s combat log on its newest line after the reader scrolled back in the last one (fix E round 1)', async ({ context, page }) => {
    const ironwake = run('ironwake-redoubt', 'victory', 5);
    await player(context, page, false, 0, { run: ironwake, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' });
    await slider.fill(String(ironwake.stages[0].offsetMs + fightLog.durationMs));
    const box = scene.getByRole('list', { name: 'Combat log' });
    await expect(box.getByText('Alpha of the Den falls.', { exact: true })).toHaveCount(1);
    await box.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
    await scene.getByRole('button', { name: 'Next fight' }).click();
    await slider.fill(String(ironwake.stages[1].offsetMs + 20_000));
    await expect(box.locator('li').first()).toBeVisible();
    await expect.poll(() => box.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThan(8);
  });

  // ---- 2.0.3 Quicker buttons (Avi, 2026-12-04, idea 154; approved mockup 2026-12-11): Read the story again, part by part -------------
  async function questTab(page: Page) {
    const schedule = await openRaids(page);
    await schedule.getByRole('button', { name: 'Save Prince Tavin', exact: true }).click();
    return schedule;
  }

  test('reads the story again, part by part, from the meeting step (2.0.3)', async ({ context, page }) => {
    await player(context, page, false, 3);
    const schedule = await questTab(page);
    const again = schedule.getByRole('button', { name: 'Read the story again', exact: true });
    await expect(again).toHaveText('Read the story again ›');
    await again.click();
    await expect(schedule.getByText('The story so far · Part 1 of 3')).toBeFocused();
    await expect(schedule.getByText('The survey crew made it down.', { exact: false })).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Meet Tavin at camp', exact: true })).toHaveCount(0);
    const back = schedule.getByRole('button', { name: '‹ Back', exact: true }), next = schedule.getByRole('button', { name: 'Next ›', exact: true });
    await expect(back).toHaveAttribute('aria-disabled', 'true');
    await next.focus();
    await page.keyboard.press('Enter');
    await expect(schedule.getByText('The story so far · Part 2 of 3')).toBeVisible();
    await expect(schedule.getByText('I’ve knotted a rope through the hatch.', { exact: false })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(schedule.getByText('The story so far · Part 3 of 3')).toBeVisible();
    await expect(schedule.getByText('You found the hatch. I’ll light the upper road again.')).toBeVisible();
    // At the last part Next is held, and the keyboard stays on it.
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(schedule.getByText('The story so far · Part 3 of 3')).toBeVisible();
    await back.click();
    await expect(schedule.getByText('The story so far · Part 2 of 3')).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await schedule.getByRole('button', { name: 'Close the story', exact: true }).click();
    await expect(schedule.getByRole('button', { name: 'Meet Tavin at camp', exact: true })).toBeVisible();
    await expect(again).toBeFocused();
  });

  test('shows only the parts reached, and no button before a part has left the card (2.0.3)', async ({ context, page }) => {
    await player(context, page, false, 2);
    const schedule = await questTab(page);
    await schedule.getByRole('button', { name: 'Read the story again', exact: true }).click();
    await expect(schedule.getByText('The story so far · Part 1 of 2')).toBeVisible();
    await schedule.getByRole('button', { name: 'Next ›', exact: true }).click();
    await expect(schedule.getByText('The story so far · Part 2 of 2')).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Next ›', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await expect(schedule.getByText('You found the hatch', { exact: false })).toHaveCount(0);
  });

  test('offers no Read the story again while the watchkeeper’s note is still on the card (2.0.3)', async ({ context, page }) => {
    await player(context, page, false, 1);
    const schedule = await questTab(page);
    await expect(schedule.getByRole('heading', { name: 'Save Prince Tavin' })).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Read the story again', exact: true })).toHaveCount(0);
  });

  test('keeps Read the story again once Tavin is safe (2.0.3)', async ({ context, page }) => {
    await player(context, page, false, 4);
    const schedule = await questTab(page);
    await expect(schedule.getByText('Tavin’s signal lantern')).toBeVisible();
    await schedule.getByRole('button', { name: 'Read the story again', exact: true }).click();
    await expect(schedule.getByText('The story so far · Part 1 of 3')).toBeVisible();
  });
});
