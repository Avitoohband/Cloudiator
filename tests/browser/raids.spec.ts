import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import ironwakeMap from '../../public/assets/raids/ironwake-redoubt-map.json' with { type: 'json' };
import aerieMap from '../../public/assets/raids/cinder-aerie-map.json' with { type: 'json' };
import { screenToWorld, worldToScreen } from '../../src/game/iso';
import { mapBackdrop } from '../../src/game/map-backdrops';
import { cssRgb, lit } from './backdrop-pixels';
import { decodePng } from '../../assets/source/tools/png.mjs';
import type { RaidCue, RaidOwnerRead, RaidRunRead } from '@contracts/raids';
import { noHorizontalScroll } from './a11y-helpers';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import { openCard, pageToTile, pickerBar, pickerRoot, showAllTiles } from './schedule-helpers';
import { RAID_LIVE_DELAY_MS } from '../../src/features/raids/raid-state';
import { raidReadAt } from '../fixtures/raid-live';

const slotIndex = 373249;
const nowMs = slotIndex * 4_800_000 - 10_000;
const weekStartMs = Date.UTC(2026, 9, 5);
const nextWeekMs = weekStartMs + 604_800_000;
const runId = '49540a3d-7f32-49a1-aa10-1200d1ed4911';
const heroId = '49540a3d-7f32-49a1-aa10-1200d1ed4912';

async function player(context: BrowserContext, page: Page, locked = false, questStep: number = 0,
  scenario?: { run?: RaidRunRead | ((nowMs: number) => RaidRunRead); liveNow?: number; scene?: 'live' | 'replay'; abandon?: boolean;
    nextWeek?: boolean; ownerRaid?: Partial<Pick<RaidOwnerRead, 'activeActivityId' | 'results'>> }) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const serverNow = scenario?.liveNow ?? nowMs;
  // The page's clock runs on from the first world read, and the server's runs with it: a raid still going is answered by the time it is asked,
  // cut as the server cuts it. A run given as a function answers for itself.
  let clockStart: number | undefined;
  const serverTime = () => serverNow + (clockStart === undefined ? 0 : Date.now() - clockStart);
  const runNow = () => {
    const whole = scenario?.run;
    if (typeof whole === 'function') return whole(serverTime());
    return whole && (whole.stage === 'active' || scenario?.scene === 'live') ? raidReadAt(whole, serverTime()) : whole;
  };
  await routeLiveReads(context, { owner: { ...ownerFixture, currentActivity: null, processedSlotIndex: slotIndex - 1,
    progression: { ...ownerFixture.progression, level: 30 } }, ownerAccountId: user.id,
    world: { ...worldFixture, serverNowMs: serverNow, slotIndex: Math.floor(serverNow / 4_800_000) }, rulesVersion: 'v4', serverNowMs: () => { clockStart ??= Date.now(); return serverNow; } });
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
      case 'read-raid-run': {
        const current = runNow();
        if (current && current.activityId === command.activityId) return reply(current);
        return route.fallback();
      }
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
  const first = runNow();
  await page.goto(first && scenario?.scene ? `/game/?view=raid&activity=${first.activityId}${scenario.scene === 'replay' ? '&play=trip' : ''}` : '/game/');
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

const fixtureLog = DUNGEON_FIXTURES['full-victory'].fights[3].log;
/** The fixture's fight, with the own gladiator sturdy enough to survive it: it walks on after the fight (a fallen one stays behind). */
const sturdyId = fixtureLog.participants.find(unit => unit.gladiatorId === ownerFixture.gladiatorId)?.id;
const fightLog = { ...fixtureLog, finalHp: fixtureLog.finalHp.map((value, index) => fixtureLog.participants[index].id === sturdyId ? 4000 : value), participants: fixtureLog.participants.map(unit => unit.id === sturdyId ? { ...unit, initialHealth: 5000, maxHealth: 5000 } : unit),
  events: fixtureLog.events.map(event => event.kind === 'attack' && event.defenderId === sturdyId ? { ...event, healthAfter: 4000 + event.healthAfter } : event.kind === 'potion' && event.drinkerId === sturdyId ? { ...event, healthAfter: 4000 + event.healthAfter } : event) };
const run = (content: RaidRunRead['content'], stage: RaidRunRead['stage'], reached: number, cues: RaidCue[] = []): RaidRunRead => {
  const isRaid = content === 'ironwake-redoubt';
  const minutes = isRaid ? [16, 40, 64, 104, 144] : [16, 32, 48, 64];
  return { activityId: runId, runId, content, mode: isRaid ? 'party' : 'challenge', startSlotIndex: slotIndex,
    endAtMs: (slotIndex + (isRaid ? 2 : 1)) * 4_800_000, stage,
    stages: minutes.slice(0, reached).map((minute, index) => ({ ordinal: index + 1, offsetMs: 60_000 * minute,
      won: stage !== 'defeat' || index + 1 !== reached, log: fightLog, cues: index === minutes.length - 1 ? cues : [] })) };
};

// ---- 2.0.6 Task 20: the raid's moving scene. Its test hook (fixture builds only) gives the picture it draws, the names over heads, the camera. ----
const debug = (page: Page) => page.evaluate(() => window.__cloudiatorRaidScene!.debug()!);
const sceneReady = (page: Page) => expect.poll(() => page.evaluate(() => window.__cloudiatorRaidScene?.debug()?.ready ?? false), { timeout: 45_000 }).toBe(true);
const partyOf = (d: { picture: { units: { foe: string | null; boss: boolean }[] } | null }) => d.picture!.units.filter(u => u.foe === null && !u.boss);
const foesOf = (d: { picture: { units: { foe: string | null; boss: boolean }[] } | null }) => d.picture!.units.filter(u => u.foe !== null || u.boss);
const bossPose = async (page: Page) => (await debug(page)).picture!.units.find(u => u.boss)?.pose ?? null;
const inScene = (scene: Locator) => scene.locator('[data-raid-viewport]');
/** The own gladiator is the one marked: a gold ring and "You" instead of its name, on screen. */
async function expectYouMark(page: Page) {
  const d = await debug(page);
  const own = d.picture!.units.filter(u => u.own);
  expect(own, JSON.stringify(d.picture!.units.map(u => [u.id, u.gladiatorId, u.name, u.own, u.action, u.hp]))).toHaveLength(1);
  expect(d.labels.filter(label => label.own)).toEqual([expect.objectContaining({ id: own[0].id, text: 'You', ring: true })]);
  expect(d.labels.filter(label => label.text === ownerFixture.name)).toHaveLength(0);
  expect(Math.abs(own[0].feet.x - d.camera.centerX)).toBeLessThan(d.camera.viewWidth / 2 / d.camera.zoom);
  expect(Math.abs(own[0].feet.y - d.camera.centerY)).toBeLessThan(d.camera.viewHeight / 2 / d.camera.zoom);
}
const noWebGL = () => {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
    return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
  } as typeof original;
};
/** A fight of three against three: the fixture's three fighters (the third a bot) against three Gate sentries. */
function threeAgainstThree(): typeof fightLog {
  const wolf = fightLog.participants.find(unit => unit.side === 1)!;
  const foes = [0, 1, 2].map(i => ({ ...wolf, id: `enemy:0:${i}`, name: 'Gate sentry', role: 'monster' as const, maxHealth: 400, initialHealth: 400 }));
  const swap = (id: string) => id === wolf.id ? foes[0].id : id;
  return { ...fightLog, participants: [...fightLog.participants.filter(unit => unit.side === 0).map(unit => unit.seat === 2 ? { ...unit, role: 'bot' as const, gladiatorId: null } : unit), ...foes],
    events: fightLog.events.map(event => event.kind === 'attack' ? { ...event, attackerId: swap(event.attackerId), defenderId: swap(event.defenderId) } : event) };
}
const startOf = slotIndex * 4_800_000;
/** The clock when a live raid shows `elapsedMs` of its own time (final wave: it is shown a constant 4 s late). */
const whenShown = (elapsedMs: number) => startOf + elapsedMs + RAID_LIVE_DELAY_MS;
/**
 * A crowded fight, three against three for 60 s: a hit every 200 ms, each for another amount, two in a row on each
 * of the six fighters in turn.
 */
function crowdedFight(): typeof fightLog {
  const base = threeAgainstThree(), participants = base.participants.map(unit => ({ ...unit, initialHealth: 90_000, maxHealth: 90_000 }));
  const hp = new Map(participants.map(unit => [unit.id, unit.initialHealth])), attack = base.events.find(event => event.kind === 'attack')!;
  const events = Array.from({ length: 300 }, (_, i) => {
    const [own, other] = [0, 1].map(side => participants.filter(unit => unit.side === side)), [from, to] = i % 2 ? [other, own] : [own, other];
    const defender = to[Math.floor(i / 4) % 3], damage = 10 + (i * 37) % 190, healthBefore = hp.get(defender.id)!;
    hp.set(defender.id, healthBefore - damage);
    return { ...attack, sequence: i, elapsedMs: (i + 1) * 200, attackerId: from[Math.floor(i / 2) % 3].id, defenderId: defender.id, hit: true, critical: i % 7 === 0, defend: false, evade: false,
      damage, healthBefore, healthAfter: healthBefore - damage };
  });
  const end = base.events.at(-1)!, durationMs = 60_400;
  return { ...base, participants, durationMs, events: [...events, { ...end, sequence: 300, elapsedMs: durationMs }], finalHp: participants.map(unit => hp.get(unit.id)!) } as typeof fightLog;
}
/** A whole raid whose first fight is `log`. */
const withFirstFight = (log: typeof fightLog): RaidRunRead => {
  const whole = run('ironwake-redoubt', 'victory', 5);
  return { ...whole, stages: whole.stages.map((stage, index) => index === 0 ? { ...stage, log } : stage) };
};

/** A picture for the task report, only when TASK_SHOTS names a folder. */
async function capture(page: Page, file: string) {
  const shots = process.env.TASK_SHOTS;
  if (!shots) return;
  mkdirSync(join(shots, file, '..'), { recursive: true });
  await page.screenshot({ path: join(shots, file), animations: 'disabled' });
}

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
    // 2.0.6 Task 23: Cancel raid asks first; the question's red button sends.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel raid', exact: true }).press('Enter');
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
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel raid', exact: true }).press('Enter');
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
    // 2.0.6 Task 22: the booked afternoon is a locked card. The green box names the trip and its time, the party and the way to
    // see it, and the gray row names the usual plan that comes back after the trip.
    await expect(booked).toContainText('The Cinder Aerie');
    await expect(booked).toContainText(/^Next afternoon · .+The Cinder Aerie.*Varro invited/);
    await expect(booked.getByRole('button', { name: 'View party' })).toBeVisible();
    await expect(schedule.locator('[data-slot="afternoon"]')).toHaveAttribute('data-locked-slot', '');
    await expect(schedule.getByTestId('usual-afternoon')).toContainText('Expedition: Woodland Path');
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
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'active', 4), scene: 'live', liveNow: whenShown(104 * 60_000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    await expect(scene.getByText('Evening continuation')).toBeVisible();
    await expect(scene.getByRole('heading', { name: 'Minute 104 of 160' })).toBeVisible();
    await expect(scene.locator('[aria-current="step"]')).toContainText('Command yard');
    await sceneReady(page);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene!.map())).toBe('ironwake-redoubt');
    await expect(inScene(scene)).toHaveAttribute('data-raid-viewport', 'ironwake-redoubt');
    await expect(scene.getByText('The keeper sweeps with its chain.')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.6: the raid's own canvas, its corner still outside the map: the map's backdrop around it, in the frame first and then drawn.
  test('shows each raid its own backdrop around the map', async ({ context, page }) => {
    for (const map of [ironwakeMap, aerieMap]) {
      const site = map.id as RaidRunRead['content'];
      await player(context, page, false, 0, { run: run(site, 'victory', 4), scene: 'replay' });
      const scene = page.getByRole('dialog', { name: 'Raid' });
      await sceneReady(page);
      // The frame around the canvas is there first.
      await expect(inScene(scene)).toHaveCSS('background-color', cssRgb(mapBackdrop(site)));
      await scene.getByRole('application').focus();
      for (let i = 0; i < 6; i++) for (const key of ['ArrowLeft', 'ArrowUp']) for (let press = 0; press < 12; press++) await page.keyboard.press(key);
      await expect(async () => {
        const shot = decodePng(await scene.locator('canvas').screenshot()) as { width: number; rgba: Uint8Array };
        const ratio = shot.width / (await scene.locator('canvas').boundingBox())!.width;
        const at = (Math.floor(20 * ratio) * shot.width + Math.floor(12 * ratio)) * 4;
        const wanted = [16, 8, 0].map(shift => (lit(mapBackdrop(site), startOf) >> shift) & 255);
        expect(Math.max(...[...shot.rgba.slice(at, at + 3)].map((value, i) => Math.abs(value - wanted[i])))).toBeLessThanOrEqual(2);
      }, site).toPass({ timeout: 10_000 });
    }
  });

  test('watching a live raid shows your gladiator walking, marked You', async ({ context, page }) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'active', 0), scene: 'live', liveNow: whenShown(2000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    await expect(scene.getByText('Moving to Gate watch', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.__cloudiatorRaidScene!.canvases())).toBe(1);
    const first = await debug(page);
    expect(first.picture!.phase).toBe('way');
    const own = first.picture!.units.find(u => u.own)!;
    expect(own.action).toBe('walk');
    await expectYouMark(page);
    // It moves every frame from the display clock, not in 400 ms steps.
    const feet = await page.evaluate(() => new Promise<{ x: number; y: number }[]>(done => {
      const seen: { x: number; y: number }[] = [], begin = performance.now();
      const tick = () => {
        const own = window.__cloudiatorRaidScene!.debug()!.picture!.units.find(u => u.own);
        if (own) seen.push({ ...own.feet });
        if (performance.now() - begin < 700) requestAnimationFrame(tick); else done(seen);
      };
      tick();
    }));
    const distinct = new Set(feet.map(f => `${f.x.toFixed(2)},${f.y.toFixed(2)}`));
    expect(distinct.size).toBeGreaterThanOrEqual(12);
    expect(Math.hypot(feet.at(-1)!.x - feet[0].x, feet.at(-1)!.y - feet[0].y)).toBeGreaterThan(5);
    await expectYouMark(page);
    expect((await debug(page)).following).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('between fights it stands in the next room and says when the fight starts', async ({ context, page }) => {
    const live = run('ironwake-redoubt', 'active', 1);
    await player(context, page, false, 0, { run: live, scene: 'live', liveNow: whenShown(39 * 60_000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    await expect(scene.getByText('Looking around. The next fight starts at minute 40.', { exact: true })).toBeVisible();
    await expect(scene.locator('[class*="callout"]').getByText('Winch room', { exact: true })).toBeVisible();
    await expect(scene.getByText(/^Moving to/)).toHaveCount(0);
    const d = await debug(page);
    expect(d.picture!.phase).toBe('room');
    expect(foesOf(d)).toHaveLength(0);
    expect(partyOf(d).length).toBeGreaterThanOrEqual(1);
    await expectYouMark(page);
  });

  test('a live fight shows both sides and their health', async ({ context, page }) => {
    const live = withFirstFight(threeAgainstThree());
    await player(context, page, false, 0, { run: live, scene: 'live', liveNow: whenShown(live.stages[0].offsetMs + 10_000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    const d = await debug(page);
    expect(d.picture!.phase).toBe('fight');
    expect(partyOf(d)).toHaveLength(3);
    expect(foesOf(d)).toHaveLength(3);
    await expectYouMark(page);
    // Everyone has a name (or You) and a health bar over the head; a bot reads "· BOT" as elsewhere.
    expect(d.labels.map(label => label.text).sort()).toEqual(['Cassia · BOT', 'Gate sentry', 'Gate sentry', 'Gate sentry', 'Varro', 'You']);
    for (const label of d.labels) expect(label.fill, label.text).not.toBeNull();
    const own = d.picture!.units.find(u => u.own)!;
    expect(d.labels.find(label => label.own)!.fill).toBeCloseTo(own.hp! / own.max!, 2);
    expect(own.hp).toBeLessThan(own.max!);
    for (const foe of d.picture!.units.filter(u => u.foe !== null || u.boss)) expect(foe.alpha).toBe(1);
    await expect(scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem')).toHaveCount(6);
  });

  // Final wave: the reads come every 2.5 s with the blows up to the read. Shown at the moment of the clock, almost none was drawn.
  test('a live fight draws nearly every attack and the number of every hit', async ({ context, page }) => {
    test.setTimeout(120_000);
    const live = withFirstFight(threeAgainstThree()), { offsetMs, log } = live.stages[0];
    await player(context, page, false, 0, { run: live, scene: 'live', liveNow: whenShown(offsetMs) });
    await sceneReady(page);
    const seen = await page.evaluate(end => new Promise<{ from: number; poses: string[]; numbers: string[] }>(done => {
      const poses = new Set<string>(), numbers = new Set<string>(), hook = window.__cloudiatorRaidScene!, from = hook.debug()!.elapsedMs;
      const tick = () => {
        const d = hook.debug()!;
        for (const unit of d.picture!.units) if (unit.action === 'attack') poses.add(`${unit.id}@${Math.round(d.elapsedMs - unit.animationMs)}`);
        for (const number of d.numbers) numbers.add(number.hit);
        if (d.elapsedMs < end) requestAnimationFrame(tick); else done({ from, poses: [...poses], numbers: [...numbers] });
      };
      tick();
    }), offsetMs + log.durationMs - 100);
    // The blows since the scene was ready, nearly the whole fight.
    const blows = log.events.filter(event => event.kind === 'attack').filter(event => offsetMs + event.elapsedMs > seen.from && event.elapsedMs < log.durationMs - 300);
    const hits = blows.filter(event => event.hit);
    expect(blows.length).toBeGreaterThan(20);
    const posed = blows.filter(event => seen.poses.includes(`${event.attackerId}@${offsetMs + event.elapsedMs}`));
    const numbered = hits.filter(event => seen.numbers.includes(`1:${event.sequence}`));
    expect(posed.length / blows.length, 'attacks with their pose drawn').toBeGreaterThan(0.9);
    expect(numbered.length, 'hits with their number drawn').toBe(hits.length);
  });

  test('a live raid says nothing the shown time has not reached', async ({ context, page }) => {
    const holdClock = async (ms: number) => { await page.evaluate(value => window.__cloudiatorCamp!.freezeClock(value), ms); };
    const scene = page.getByRole('dialog', { name: 'Raid' });
    // The fight with Veyr is won and the page has read it, but the view is still in its last seconds.
    const aerie = run('cinder-aerie', 'victory', 4), last = aerie.stages[3], over = last.offsetMs + fightLog.durationMs;
    await player(context, page, false, 0, { run: () => raidReadAt(aerie, startOf + over + 500), scene: 'live', liveNow: startOf + over + 500 });
    await sceneReady(page);
    await holdClock(whenShown(over - 1500));
    await expect(scene.getByText('Fights play automatically.', { exact: true })).toBeVisible();
    await expect.poll(() => bossPose(page)).not.toBe('veyr/defeat');
    await expect(scene.getByText('Veyr falls.', { exact: true })).toHaveCount(0);
    const veyr = scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem').filter({ hasText: 'Alpha of the Den' });
    await expect(veyr.getByRole('progressbar')).not.toHaveAttribute('value', '0');
    await holdClock(whenShown(over + 100));
    await expect(scene.getByText('Veyr falls.', { exact: true })).toBeVisible();
    await expect.poll(() => bossPose(page)).toBe('veyr/defeat');

    // A lost fight, the own gladiator down and the others still standing: the line about it does not wait for, or give away, the result.
    const lostLog = { ...fightLog, winnerSide: 1 as const, participants: fightLog.participants.map(unit => unit.id === sturdyId ? { ...unit, initialHealth: 0 } : unit),
      events: fightLog.events.filter(event => event.kind !== 'attack' || event.defenderId !== sturdyId) };
    const base = run('ironwake-redoubt', 'defeat', 1), lost = { ...base, stages: [{ ...base.stages[0], log: lostLog }] };
    const end = lost.stages[0].offsetMs + lostLog.durationMs;
    await player(context, page, false, 0, { run: () => raidReadAt(lost, startOf + end + 500), scene: 'live', liveNow: startOf + end + 500 });
    await sceneReady(page);
    await holdClock(whenShown(end - 1500));
    await expect(scene.getByText('You have fallen. Your party goes on.', { exact: true })).toBeVisible();
    await expect(scene.getByText('You returned to the safe point. Your evening is still reserved.', { exact: true })).toHaveCount(0);
    await holdClock(whenShown(end + 100));
    await expect(scene.getByText('You returned to the safe point. Your evening is still reserved.', { exact: true })).toBeVisible();
    await expect(scene.getByText('You have fallen. Your party goes on.', { exact: true })).toHaveCount(0);
  });

  test('the replay walks from room to room and the Keeper sweeps on its cue', async ({ context, page }) => {
    const keeper = run('ironwake-redoubt', 'victory', 5, [{ elapsedMs: 4000, cue: 'chain-warning' }, { elapsedMs: 6000, cue: 'chain-sweep' }]);
    await player(context, page, false, 0, { run: keeper, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    expect((await debug(page)).picture!.phase).toBe('way');
    // Playing: the walk between the bar's own steps moves smoothly (at least 30 pictures a second of raid time on the bar's 120 ms steps).
    await scene.getByRole('button', { name: 'Play' }).click();
    const run1 = await page.evaluate(() => new Promise<{ feet: string[]; times: number[]; phases: string[] }>(done => {
      const feet: string[] = [], times: number[] = [], phases: string[] = [], begin = performance.now();
      const tick = () => {
        const d = window.__cloudiatorRaidScene!.debug()!, own = d.picture?.units.find(u => u.own);
        if (own) { feet.push(`${own.feet.x.toFixed(2)},${own.feet.y.toFixed(2)}`); times.push(d.elapsedMs); phases.push(d.picture!.phase); }
        if (performance.now() - begin < 1000) requestAnimationFrame(tick); else done({ feet, times, phases });
      };
      tick();
    }));
    expect(new Set(run1.times).size).toBeGreaterThanOrEqual(30);
    expect(new Set(run1.feet).size).toBeGreaterThanOrEqual(25);
    expect(new Set(run1.phases)).toEqual(new Set(['way']));
    await scene.getByRole('button', { name: 'Pause' }).click();
    // Next fight shows the fight picture at once, and the pose follows the Keeper's cues.
    for (let i = 0; i < 5; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const offset = keeper.stages[4].offsetMs;
    await slider.fill(String(offset + 100));
    expect((await debug(page)).picture!.phase).toBe('fight');
    expect(await bossPose(page)).toBe('keeper/idle');
    await slider.fill(String(offset + 4100));
    await expect.poll(() => bossPose(page)).toBe('keeper/chain-warning');
    await slider.fill(String(offset + 6100));
    await expect.poll(() => bossPose(page)).toBe('keeper/chain-sweep');
    await expect(scene.getByText('The keeper sweeps with its chain.', { exact: true }).first()).toBeVisible();
    await slider.fill(String(offset + 3000));
    await expect.poll(() => bossPose(page)).toBe('keeper/idle');
    // Walking on after the fight: from the room to the next one, in the replay too.
    await slider.fill(String(keeper.stages[0].offsetMs + fightLog.durationMs + 20_000));
    await expect.poll(async () => (await debug(page)).picture!.phase).toBe('way');
    await expect(scene.getByText('Moving to Winch room', { exact: true })).toBeVisible();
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
    const texts = ['Veyr draws a breath.', 'Veyr breathes across the party.', 'Veyr’s chest is exposed.',
      'Veyr closes its guard.', 'Veyr spreads its wings.', 'Veyr sweeps the ledge.'];
    const poses = ['veyr/inhale', 'veyr/breath', 'veyr/open', 'veyr/idle', 'veyr/wing', 'veyr/wing'];
    await expect(scene.getByText(texts[0], { exact: true })).toHaveCount(0);
    for (const [index, text] of texts.entries()) {
      await range.press('ArrowRight');
      await expect(scene.getByText(text, { exact: true }).first()).toBeVisible();
      await expect.poll(() => bossPose(page)).toBe(poses[index]);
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
    const breath = scene.getByText('Veyr breathes across the party.', { exact: true });
    const guard = scene.getByText('Veyr’s chest is exposed.', { exact: true });
    await seek(breathAt - 1);
    await expect(breath).toHaveCount(0);
    await seek(breathAt + 120);
    await expect.poll(() => bossPose(page)).toBe('veyr/breath');
    await expect(breath).toHaveCount(2);
    await expect(guard).toHaveCount(1);
    await seek(breathAt + 1000);
    await expect.poll(() => bossPose(page)).toBe('veyr/open');
    await expect(guard).toHaveCount(2);
    await seek(breathAt - 1);
    await expect.poll(() => bossPose(page)).toBe('veyr/idle');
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
    await expect.poll(() => bossPose(page)).toBe('veyr/defeat');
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
    await sceneReady(page);
    await expectYouMark(page);
    expect(partyOf(await debug(page))).toHaveLength(3);
    expect(foesOf(await debug(page))).toHaveLength(1);

    // The fight is over: the party moves on to the next room, and the foe is gone.
    await slider.fill(String(offset + fightLog.durationMs + 5000));
    await expect(scene.getByText('Moving to Winch room', { exact: true })).toBeVisible();
    await expect(scene.getByText('Fights play automatically.', { exact: true })).toHaveCount(0);
    await expect(scene.getByText(/^Your target:/)).toHaveCount(0);
    await slider.fill(String(offset + fightLog.durationMs + 5000));
    await expect.poll(async () => foesOf(await debug(page)).length).toBe(0);
    await expectYouMark(page);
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
      liveNow: whenShown(live.stages[1].offsetMs + fightLog.durationMs + 60_000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByText('Watch live', { exact: true })).toBeVisible();
    await expect(scene.getByText('Moving to Floodwall', { exact: true })).toBeVisible();
    await expect(scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem').first()).toContainText('You');
    await sceneReady(page);
    await expectYouMark(page);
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
    await expect(scene.locator('li[data-own]')).toHaveCount(0);
    await expect(scene.getByText(/^Your target:/)).toHaveCount(0);
    await sceneReady(page);
    const seen = await debug(page);
    expect(partyOf(seen)).toHaveLength(3);
    expect(seen.picture!.units.some(u => u.own)).toBe(false);
    expect(seen.labels.some(label => label.own || label.text === 'You' || label.ring)).toBe(false);
    expect(seen.labels.map(label => label.text)).toContain('Aster');
    await expect(inScene(scene).getByText('You', { exact: true })).toHaveCount(0);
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
    await sceneReady(page);
    expect(partyOf(await debug(page))).toHaveLength(3);
    expect(foesOf(await debug(page))).toHaveLength(0);
    await expectYouMark(page);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('before the first fight of a live raid shows you at the entrance on the way to the first room (fix E round 1)', async ({ context, page }) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'active', 0), scene: 'live', liveNow: whenShown(5 * 60_000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByText('Watch live', { exact: true })).toBeVisible();
    await expect(scene.getByText('Moving to Gate watch', { exact: true })).toBeVisible();
    const fighters = scene.getByRole('list', { name: 'Fighters' }).getByRole('listitem');
    await expect(fighters).toHaveCount(1);
    await expect(fighters.first()).toContainText('Aster');
    await expect(fighters.first().getByText('You', { exact: true })).toBeVisible();
    await sceneReady(page);
    expect(partyOf(await debug(page))).toHaveLength(1);
    await expectYouMark(page);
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

  // ---- 2.0.6 Task 20: the rest of the moving scene --------------------------------------------------------------------------------
  test('Veyr’s breath, wing sweep and open guard show at their time', async ({ context, page }) => {
    const veyr: RaidCue[] = [{ elapsedMs: 3000, cue: 'breath-warning' }, { elapsedMs: 4000, cue: 'breath' }, { elapsedMs: 4000, cue: 'guard-open' },
      { elapsedMs: 7000, cue: 'guard-close' }, { elapsedMs: 9000, cue: 'wing-warning' }, { elapsedMs: 10_000, cue: 'wing-sweep' }];
    const aerie = run('cinder-aerie', 'victory', 4, veyr);
    await player(context, page, false, 0, { run: aerie, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    for (let i = 0; i < 4; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' }), offset = aerie.stages[3].offsetMs;
    for (const [at, pose] of [[2900, 'veyr/idle'], [3100, 'veyr/inhale'], [4200, 'veyr/breath'], [5200, 'veyr/open'], [7200, 'veyr/idle'],
      [9200, 'veyr/wing'], [10_200, 'veyr/wing'], [2900, 'veyr/idle']] as const) {
      await slider.fill(String(offset + at));
      await expect.poll(() => bossPose(page), `${at} ms`).toBe(pose);
    }
    // The boss is drawn with its picture's own size: one of the raid art atlas's pose frames, never a creature or a gladiator.
    const boss = (await debug(page)).picture!.units.find(u => u.boss)!;
    expect(boss.pose).toMatch(/^veyr\//);
    expect(boss.foe).toBeNull();
  });

  test('says when your gladiator has fallen and the party goes on', async ({ context, page }) => {
    const base = run('ironwake-redoubt', 'victory', 5);
    const log = { ...fightLog, participants: fightLog.participants.map(unit => unit.gladiatorId === ownerFixture.gladiatorId ? { ...unit, initialHealth: 0 } : unit) };
    const fallen = { ...base, stages: base.stages.map(stage => ({ ...stage, log })) };
    await player(context, page, false, 0, { run: fallen, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await scene.getByRole('button', { name: 'Next fight' }).click();
    await expect(scene.getByText('You have fallen. Your party goes on.', { exact: true })).toBeVisible();
    await sceneReady(page);
    expect((await debug(page)).picture!.units.find(u => u.own)!.hp).toBe(0);
  });

  test('without WebGL the still map and its dots are there', async ({ context, page }) => {
    await page.addInitScript(noWebGL);
    const veyr: RaidCue[] = [{ elapsedMs: 1, cue: 'breath-warning' }, { elapsedMs: 2, cue: 'breath' }, { elapsedMs: 3, cue: 'guard-open' }];
    await player(context, page, false, 0, { run: run('cinder-aerie', 'victory', 4, veyr), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.locator('[data-raid-map="cinder-aerie"]')).toHaveAttribute('data-ready', 'true');
    expect(await page.evaluate(() => window.__cloudiatorRaidScene === undefined)).toBe(true);
    await expect(scene.locator('canvas')).toHaveCount(1);
    // The map keeps the raid's own backdrop, drawn into the canvas, and the frame around it.
    const [red, green, blue, alpha] = await scene.locator('[data-raid-map]').evaluate((node: HTMLCanvasElement) => [...node.getContext('2d')!.getImageData(4, 4, 1, 1).data]);
    expect([`rgb(${red}, ${green}, ${blue})`, alpha]).toEqual([cssRgb(mapBackdrop('cinder-aerie')), 255]);
    await expect(scene.locator('[data-raid-map]').locator('..')).toHaveCSS('background-color', cssRgb(mapBackdrop('cinder-aerie')));
    // The dots: the party at the entrance with you first, the foes only in a fight; the old dragon overlay only here.
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(3);
    await expect(scene.locator('[data-raid-dot="foe"]')).toHaveCount(0);
    await expectYouDot(scene);
    for (let i = 0; i < 4; i++) await scene.getByRole('button', { name: 'Next fight' }).click();
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const offset = 64 * 60_000;
    await slider.fill(String(offset + 1));
    await expect(scene.locator('[data-dragon-pose]')).toHaveAttribute('data-dragon-pose', 'inhale');
    await slider.fill(String(offset + 2));
    await expect(scene.locator('[data-dragon-pose]')).toHaveAttribute('data-dragon-pose', 'breath');
    await slider.fill(String(offset + 1000));
    await expect(scene.locator('[data-dragon-pose]')).toHaveAttribute('data-dragon-pose', 'open');
    await expect(scene.locator('[data-raid-dot="foe"]')).toHaveCount(1);
    await expectYouDot(scene);
    await expect(scene.getByRole('list', { name: 'Fighters' })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('the still map and its dots are there when the raid art cannot load', async ({ context, page }) => {
    await page.route('**/assets/raids/actors.*.png', route => route.abort());
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.locator('[data-raid-map="ironwake-redoubt"]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    await expect(scene.locator('[data-raid-dot="party"]')).toHaveCount(3);
    await expectYouDot(scene);
    await expect(scene.locator('[data-raid-viewport]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene === undefined)).toBe(true);
    await expect(scene.getByText('Moving to Gate watch', { exact: true })).toBeVisible();
    await expect(scene.locator('[class*="mapCaption"]')).toBeVisible();
  });

  test('keeps one canvas from live to replay and back, and when a stage arrives with the next read', async ({ context, page }) => {
    let reached = 1;
    // The second fight is on, but the read holds it only once `reached` says so.
    const read = (nowMs: number) => raidReadAt(run('ironwake-redoubt', 'active', reached), nowMs);
    await player(context, page, false, 0, { run: read, scene: 'replay', liveNow: whenShown(run('ironwake-redoubt', 'active', 2).stages[1].offsetMs + 2000) });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene!.canvases())).toBe(1);
    expect(await scene.locator('canvas').count()).toBe(1);
    await scene.getByRole('button', { name: 'Back to live' }).click();
    await expect(scene.getByText('Watch live', { exact: true })).toBeVisible();
    await sceneReady(page);
    expect(await scene.locator('canvas').count()).toBe(1);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene!.canvases())).toBe(1);
    const before = (await debug(page)).elapsedMs;
    reached = 2;
    await expect.poll(async () => (await debug(page)).picture?.units.length ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(3000);
    expect(await scene.locator('canvas').count()).toBe(1);
    const after = await debug(page);
    expect(after.ready).toBe(true);
    expect(after.elapsedMs).toBeGreaterThan(before);
    // Closing the raid takes its canvas and its hook away.
    await scene.locator('[data-scene-back]').click();
    await expect(page.getByRole('dialog', { name: 'Raid' })).toHaveCount(0);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene === undefined)).toBe(true);
  });

  test('leaving a raid while it is still opening leaves no canvas and no error', async ({ context, page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    await scene.locator('[data-scene-back]').click();
    await expect(page.getByRole('dialog', { name: 'Raid' })).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__cloudiatorRaidScene === undefined)).toBe(true);
    expect(await page.locator('[data-raid-viewport]').count()).toBe(0);
    expect(errors.filter(message => !/WebSocket|ERR_|favicon|net::|Failed to load resource/.test(message))).toEqual([]);
  });

  test('with reduced motion nothing walks, shakes or rises', async ({ context, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const live = withFirstFight(threeAgainstThree());
    await player(context, page, false, 0, { run: live, scene: 'live', liveNow: whenShown(live.stages[0].offsetMs + 3000) });
    await sceneReady(page);
    const a = await debug(page);
    await page.waitForTimeout(1500);
    const b = await debug(page);
    expect(b.elapsedMs).toBeGreaterThan(a.elapsedMs);
    for (const unit of b.picture!.units) {
      const before = a.picture!.units.find(u => u.id === unit.id)!;
      expect(unit.action).not.toBe('walk');
      expect(unit.action).not.toBe('search');
      if (before.action === 'idle' && unit.action === 'idle') expect(unit.feet).toEqual(before.feet);
    }
    for (const number of b.numbers) expect(number.rise, `${number.text}`).toBe(0);
  });

  test('works with the camera controls, the keys, the wheel and a drag as the dungeon view does', async ({ context, page }, info) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    const view = async () => (await debug(page)).camera;
    const start = await view();
    const own = (await debug(page)).picture!.units.find(u => u.own)!;
    // It opens on the own gladiator and follows it.
    expect(Math.abs(own.feet.x - start.centerX)).toBeLessThan(start.viewWidth / 2 / start.zoom);
    expect((await debug(page)).following).toBe(true);
    const controls = scene.getByRole('group', { name: 'Camera controls' });
    for (const name of ['Zoom in', 'Zoom out', 'Reset zoom', 'Follow the party']) {
      const box = (await controls.getByRole('button', { name }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }
    await controls.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(async () => (await view()).zoom).toBeGreaterThan(start.zoom);
    await controls.getByRole('button', { name: 'Reset zoom' }).click();
    await expect.poll(async () => (await view()).zoom).toBe(start.zoom);
    await controls.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(async () => (await view()).zoom).toBeLessThan(start.zoom);
    await controls.getByRole('button', { name: 'Reset zoom' }).click();
    // A key pans and frees the camera; Follow puts it back on the party.
    await scene.getByRole('application').focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await debug(page)).following).toBe(false);
    await expect(controls.getByRole('button', { name: 'Follow the party' })).toHaveAttribute('aria-pressed', 'false');
    await controls.getByRole('button', { name: 'Follow the party' }).click();
    await expect.poll(async () => (await debug(page)).following).toBe(true);
    // The wheel zooms; a drag pans and frees the camera.
    const box = (await scene.locator('[data-raid-viewport]').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => (await view()).zoom).toBeGreaterThan(start.zoom);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await debug(page)).following).toBe(false);
    // The view's proportion: 560 x 300 on a desktop, at least 250 px high at a phone's width.
    const shown = (await scene.locator('[data-raid-viewport]').boundingBox())!;
    if (info.project.name === 'mobile') {
      expect(shown.width).toBeLessThanOrEqual(360);
      expect(shown.height).toBeGreaterThanOrEqual(250);
    } else {
      expect(shown.width / shown.height).toBeCloseTo(560 / 300, 1);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // Fix round 1, finding A: after the first fight the replay went on at real time for ever (the "in a fight" test used the clamped time).
  test('a playing replay goes on by itself from one fight to the next and to the raid’s end', async ({ context, page }) => {
    const keeper = run('ironwake-redoubt', 'victory', 5);
    await player(context, page, false, 0, { run: keeper, scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const holdEnd = fightLog.durationMs + 2000 + 1500;
    // Just after the first fight's outro and fade, press Play and do nothing else: 150x to the second fight (about 9 s), not 24 minutes.
    await slider.fill(String(keeper.stages[0].offsetMs + holdEnd - 1000));
    await scene.getByRole('button', { name: 'Play' }).click();
    const second = keeper.stages[1].offsetMs;
    await expect.poll(async () => Number(await slider.inputValue()), { timeout: 20_000, intervals: [250] }).toBeGreaterThanOrEqual(second);
    await expect.poll(async () => (await debug(page)).picture!.phase, { timeout: 5000 }).toBe('fight');
    const roomTwo = (await debug(page)).picture!.units.find(u => u.own)!.feet;
    // The party stands in the second room: not where the first fight was.
    await slider.fill(String(keeper.stages[0].offsetMs + 100));
    const roomOne = (await debug(page)).picture!.units.find(u => u.own)!.feet;
    expect(Math.hypot(roomTwo.x - roomOne.x, roomTwo.y - roomOne.y)).toBeGreaterThan(40);
    // After the last fight the bar reaches the raid's end by itself.
    const last = keeper.stages[4];
    await slider.fill(String(last.offsetMs + holdEnd - 1000));
    await scene.getByRole('button', { name: 'Play' }).click();
    const end = Number(await slider.getAttribute('max'));
    await expect.poll(async () => Number(await slider.inputValue()), { timeout: 20_000, intervals: [250] }).toBe(end);
  });

  // Fix round 1, finding B: every fighter is seen in every fight, in every room of both raids (the Command yard's captain stood behind the wall).
  for (const [site, rooms] of [['ironwake-redoubt', 5], ['cinder-aerie', 4]] as const) {
    test(`nobody in a fight is hidden behind a prop in any room of ${site}`, async ({ context, page }) => {
      const base = run(site, 'victory', rooms);
      const stages = base.stages.map((stage, index) => ({ ...stage, log: index === rooms - 1 ? fightLog : threeAgainstThree() }));
      await player(context, page, false, 0, { run: { ...base, stages }, scene: 'replay' });
      const scene = page.getByRole('dialog', { name: 'Raid' });
      await sceneReady(page);
      const slider = scene.getByRole('slider', { name: 'Replay' });
      const hidden: string[] = [];
      for (const [index, stage] of stages.entries()) for (const at of [8000, 20_000]) {
        await slider.fill(String(stage.offsetMs + at));
        await expect.poll(async () => (await debug(page)).picture!.phase).toBe('fight');
        await page.waitForTimeout(150);
        const d = await debug(page);
        expect(d.picture!.units.length, `room ${index + 1}`).toBe(index === rooms - 1 ? 4 : 6);
        for (const id of d.covered) hidden.push(`room ${index + 1} at ${at}: ${d.picture!.units.find(u => u.id === id)!.name}`);
      }
      expect(hidden).toEqual([]);
    });
  }

  // Fix round 1, finding E: a re-render of the overlay during the first look read must not send the read again.
  test('asks for the party’s looks once even when the overlay re-renders during the read', async ({ context, page }) => {
    const wanted: string[] = [];
    await page.route('**/world_actor_reads*', async route => {
      if (decodeURIComponent(route.request().url()).includes('5b0c3f8e-2d4a-4e61-9a7b-6c5d4e3f2a10')) {
        wanted.push(route.request().url());
        await new Promise(done => setTimeout(done, 3000));
      }
      return route.fallback();
    });
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await expect(scene.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    // The overlay re-renders while the read is in flight: a change of the world's revision does it.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => wanted.length, { timeout: 10_000 }).toBeGreaterThan(0);
    await sceneReady(page);
    await page.waitForTimeout(1500);
    expect(wanted).toHaveLength(1);
  });

  // Fix round 1, finding C: tags, bars and numbers stay apart; on a phone no caption and the buttons at the bottom right.
  const overlap = (a: { left: number; right: number; top: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  async function threeAgainstThreeReplay(context: BrowserContext, page: Page, log = threeAgainstThree()) {
    const { stages, ...whole } = withFirstFight(log);
    await player(context, page, false, 0, { run: { ...whole, stages }, scene: 'replay' });
    await sceneReady(page);
    return { scene: page.getByRole('dialog', { name: 'Raid' }), offset: stages[0].offsetMs, length: stages[0].log.durationMs };
  }

  test('name tags and their health bars never lie over each other', async ({ context, page }) => {
    const { scene, offset, length } = await threeAgainstThreeReplay(context, page);
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const crowded: string[] = [];
    for (let at = 400; at < length; at += 1500) {
      await slider.fill(String(offset + at));
      await page.waitForTimeout(120);
      const shown = (await debug(page)).labels.filter(label => label.visible);
      for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) if (overlap(a.box, b.box)) crowded.push(`${at} ms: ${a.text} / ${b.text}`);
    }
    expect(crowded).toEqual([]);
  });

  for (const crowd of [false, true]) test(`numbers of one target stand apart and clear of its name${crowd ? ', in a crowd' : ''}`, async ({ context, page }) => {
    const { scene, offset, length } = await threeAgainstThreeReplay(context, page, crowd ? crowdedFight() : undefined);
    const slider = scene.getByRole('slider', { name: 'Replay' });
    const problems: string[] = [];
    let together = 0, redrawsEnd = 0;
    for (let at = 800; at < Math.min(length, crowd ? 16_000 : length); at += 130) {
      await slider.fill(String(offset + at));
      await page.waitForTimeout(70);
      const d = await debug(page);
      redrawsEnd = d.numberRedraws;
      const box = (n: { x: number; y: number; width: number; height: number }) => ({ left: n.x - n.width / 2, right: n.x + n.width / 2, top: n.y - n.height, bottom: n.y });
      for (const [i, a] of d.numbers.entries()) {
        // Final wave: clear of every name tag (and its bar) on screen, not only the target's own, and of every other number.
        for (const name of d.labels) if (name.visible && overlap(box(a), name.box)) problems.push(`${at} ms: ${a.text} over the name ${name.text}`);
        for (const b of d.numbers.slice(i + 1)) {
          if (a.target === b.target) together++;
          if (overlap(box(a), box(b))) problems.push(`${at} ms: ${a.text} over ${b.text}`);
        }
      }
    }
    expect(together, 'the fight has hits that land together').toBeGreaterThan(0);
    expect(problems).toEqual([]);
    expect(redrawsEnd).toBeGreaterThan(0);
  });

  test('a number is drawn again only when it changes, not on every frame', async ({ context, page }) => {
    const live = withFirstFight(crowdedFight());
    await player(context, page, false, 0, { run: live, scene: 'live', liveNow: whenShown(live.stages[0].offsetMs + 2000) });
    await sceneReady(page);
    await expect.poll(async () => (await debug(page)).numbers.length).toBeGreaterThan(0);
    const seen = await page.evaluate(() => new Promise<{ frames: number; redraws: number; hits: number; together: number }>(done => {
      const hook = window.__cloudiatorRaidScene!, first = hook.debug()!, before = new Set(first.numbers.map(number => number.hit)), hits = new Set<string>(), begin = performance.now();
      let together = 0;
      const tick = () => {
        const d = hook.debug()!;
        for (const number of d.numbers) if (!before.has(number.hit)) hits.add(number.hit);
        together = Math.max(together, d.numbers.length);
        if (performance.now() - begin < 3000) requestAnimationFrame(tick); else done({ frames: d.frames - first.frames, redraws: d.numberRedraws - first.numberRedraws, hits: hits.size, together });
      };
      tick();
    }));
    expect(seen.frames).toBeGreaterThan(60);
    expect(seen.hits, 'hits that began in the window').toBeGreaterThan(8);
    expect(seen.together, 'numbers on screen together').toBeGreaterThan(2);
    // Each hit's number is drawn when it appears, with three changes at most (style, text, colour), and never again: not on every frame, and not
    // when an older hit ends.
    expect(seen.redraws).toBeLessThanOrEqual(3 * seen.hits);
  });

  test('on a phone the view has no caption and its buttons stand at the bottom right', async ({ context, page }, info) => {
    await player(context, page, false, 0, { run: run('ironwake-redoubt', 'victory', 5), scene: 'replay' });
    const scene = page.getByRole('dialog', { name: 'Raid' });
    await sceneReady(page);
    const view = (await scene.locator('[data-raid-viewport]').boundingBox())!;
    const buttons = (await scene.getByRole('group', { name: 'Camera controls' }).boundingBox())!;
    const caption = scene.locator('[class*="mapCaption"]');
    if (info.project.name === 'mobile') {
      await expect(caption).toBeHidden();
      expect(buttons.y).toBeGreaterThan(view.y + view.height / 2);
      expect(buttons.y + buttons.height).toBeLessThanOrEqual(view.y + view.height);
      expect(buttons.x + buttons.width).toBeGreaterThan(view.x + view.width - 20);
    } else {
      await expect(caption).toBeVisible();
      expect(buttons.y).toBeLessThan(view.y + 20);
    }
  });

  // Pictures for the task report, from real raids made by planRaidSegment (the coordinator's checks folder): only when TASK_SHOTS names a folder.
  test('writes the raid pictures for the report', async ({ context, page }, info) => {
    test.skip(!process.env.TASK_SHOTS, 'pictures only on request');
    test.setTimeout(300_000);
    const phone = info.project.name === 'mobile', tag = phone ? '-360' : '';
    await page.setViewportSize(phone ? { width: 360, height: 640 } : { width: 1280, height: 800 });
    const real = JSON.parse(readFileSync('C:/Avi/Studies/Projects/Cloudiator/logs/raid-live-20261222/checks/real.json', 'utf8'));
    const names: Record<string, string> = { guardian: ownerFixture.name, berserker: 'Varro', duelist: 'Cassia' };
    const realRun = (code: string, content: RaidRunRead['content']): RaidRunRead => {
      const stages = real[code].stages.map((stage: { log: { participants: { side: number; gladiatorId: string; name: string }[] } }) => ({ ...stage, log: { ...stage.log,
        participants: stage.log.participants.map(unit => unit.side !== 0 ? unit : { ...unit, name: names[unit.gladiatorId] ?? unit.name,
          gladiatorId: unit.gladiatorId === 'guardian' ? ownerFixture.gladiatorId : unit.gladiatorId }) } }));
      return { activityId: runId, runId, content, mode: content === 'ironwake-redoubt' ? 'party' : 'challenge', startSlotIndex: slotIndex,
        endAtMs: (slotIndex + (content === 'ironwake-redoubt' ? 2 : 1)) * 4_800_000, stage: 'victory', stages } as RaidRunRead;
    };
    const party = realRun('ironwake-party-progressed', 'ironwake-redoubt'), aerie = realRun('aerie-challenge-progressed', 'cinder-aerie');
    const scenes: [string, RaidRunRead, number][] = [
      ['gate-watch', party, party.stages[0].offsetMs + 2600],
      ['command-yard', party, party.stages[3].offsetMs + 3000],
      ['veyr', aerie, aerie.stages[3].offsetMs + 5400],
      ['numbers', party, party.stages[3].offsetMs + 2620],
    ];
    for (const [name, scenario, at] of scenes) {
      await player(context, page, false, 0, { run: scenario, scene: 'replay' });
      await sceneReady(page);
      const dialog = page.getByRole('dialog', { name: 'Raid' });
      await dialog.getByRole('slider', { name: 'Replay' }).fill(String(at));
      await page.waitForTimeout(500);
      await page.evaluate(() => { scrollTo(0, 0); for (const node of document.querySelectorAll('*')) if (node.scrollTop) node.scrollTop = 0; });
      await page.waitForTimeout(300);
      await capture(page, `raid-live-${name}${tag}.png`);
    }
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
