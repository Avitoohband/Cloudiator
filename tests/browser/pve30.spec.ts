import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import type { ActivitySummary, RevealedTimeline } from '@contracts/events';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { EXPEDITION_FIXTURE_TIMELINES } from '../fixtures/expeditions';
import { focusDrops, noHorizontalScroll, watchFocus } from './a11y-helpers';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import { openCard, pageToTile, pickerBar, showAllTiles } from './schedule-helpers';
import { openItemCard, openMenuSection } from './section-helpers';

const slot = 373_249;
const now = slot * 4_800_000 - 10_000;
const passage = { kind: 'expedition', expeditionId: 'slatewater-ford' } as const;
const sampleItem = {
  id: '49540a3d-7f32-49a1-aa10-1200d1ed4901', catalogId: 'siltgate-blade:17:uncommon', catalogVersion: 'v2',
  ownerId: ownerFixture.gladiatorId, tier: 17, rarity: 'uncommon', quantity: 1, origin: 'expedition', binding: 'bound', reservation: null,
  stats: { damage: 20.7, intervalMs: 1000, armor: 0, weight: 4, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } },
} as ItemInstance;

async function player(context: BrowserContext, page: Page, level: number, earned = 10, spent = earned, inventory: ItemInstance[] = []) {
  const user = await seedSession(context);
  await quietArrivals(context);
  let owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: slot - 1,
    progression: { ...ownerFixture.progression, level, xp: level === 29 ? 2820 : 0, earnedAttributePoints: earned, unspentAttributePoints: earned - spent },
    currentBuild: { ...ownerFixture.currentBuild, allocations: { strength: spent - 8, agility: 2, vitality: 2, endurance: 2, precision: 2 } },
    inventory };
  const live = await routeLiveReads(context, { owner, ownerAccountId: user.id, world: { ...worldFixture, serverNowMs: now, slotIndex: slot - 1 },
    rulesVersion: 'v4', serverNowMs: () => now });
  const sent: Record<string, unknown>[] = [];
  let planned: { depth: number; slotIndex: number; version: number; status: 'planned' | 'rested' } | null = null;
  let attemptUsed = false, conflict = false;
  let bookingVersion = 0, failDeepRead = false, interruptAfterCommand = false;
  let holdDeep: Promise<void> | null = null;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
    } });
    const deepRead = () => ({ slotIndex: slot, weekStartMs: Date.UTC(2026, 9, 5), attemptUsed, booking: planned });
    if (command.kind === 'read-deep') {
      if (holdDeep) await holdDeep;
      if (failDeepRead) { failDeepRead = false; return reply({ ok: false, code: 'unavailable' }, 503); }
      return reply({ ok: true, value: deepRead() });
    }
    if (command.kind === 'read-dungeon-parties') return reply({ ok: true, value: {
      slotIndex: slot, party: conflict ? {
        id: '49540a3d-7f32-49a1-aa10-1200d1ed4902', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', slotIndex: slot, version: 1, members: [],
      } : null, departure: null, friends: [], invites: [],
    } });
    if (command.kind === 'plan-deep' || command.kind === 'cancel-deep') {
      sent.push(command);
      if (conflict) return reply({ ok: false, code: 'already-in-party' }, 409);
      if (attemptUsed) return reply({ ok: false, code: 'daily-limit' }, 429);
      const result = { depth: command.kind === 'plan-deep' ? Number(command.depth) : planned!.depth, slotIndex: slot,
        version: ++bookingVersion, status: command.kind === 'plan-deep' ? 'planned' : 'cancelled' } as const;
      planned = result.status === 'planned' ? { ...result, status: 'planned' } : null;
      failDeepRead = interruptAfterCommand;
      return reply({ ok: true, receiptId: 'deep-receipt', value: result });
    }
    if (command.kind === 'edit-day-schedule') {
      sent.push(command);
      owner = { ...owner, schedule: command.day as OwnerState['schedule'], scheduleVersion: owner.scheduleVersion + 1 };
      live.setOwner(owner);
      return reply({ ok: true, receiptId: 'schedule-receipt', value: { version: owner.scheduleVersion, receivedAtMs: now, parts: {
        morning: null, afternoon: { effectiveSlotIndex: slot, effectiveAtMs: slot * 4_800_000 }, evening: null,
      } } });
    }
    if (command.kind === 'queue-build') {
      sent.push(command);
      return reply({ ok: false, code: 'processing' }, 409);
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { sent, live, putOwner: (next: OwnerState) => { owner = next; live.setOwner(next); }, owner: () => owner,
    setUsed: () => { attemptUsed = true; planned = null; },
    /** Holds the Deep's read until the returned function is called, which also marks the attempt used. */
    holdDeepRead: () => { let release = () => {}; holdDeep = new Promise<void>(resolve => { release = resolve; }); return () => { attemptUsed = true; planned = null; release(); }; }, setConflict: () => { conflict = true; },
    interruptBookingRead: () => { interruptAfterCommand = true; },
    setRested: () => { planned = { depth: 15, slotIndex: slot, version: 1, status: 'rested' }; } };
}

test('The Deep fixed address rejects a malformed activity on direct load and reload', async ({ page }) => {
  await page.goto('/deep/?activity=unknown');
  await expect(page.getByRole('heading', { name: 'The Deep' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Deep' })).toBeVisible();
});

/** 2.0.4 part 3: The Deep is a booking card in the afternoon's picker; its Plan The Deep opens the Deep's own schedule. */
async function openDeep(schedule: Locator) {
  await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
  await openCard(schedule, 'The Deep');
  await pickerBar(schedule).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
  await expect(schedule.getByRole('region', { name: 'The Deep' })).toBeVisible();
}

test.describe('PvE to level 30', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in PvE uses development-only routed data.');
  test.beforeEach(async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('reads locked expedition levels and returns focus on Escape', async ({ context, page }) => {
    await player(context, page, 14);
    const schedule = await openMenu(page, 'Schedule');
    const opener = schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    await opener.focus();
    await opener.press('Enter');
    // 2.0.4 part 3: a locked tile says the level it needs; locked cards stay browsable, and their big card's button is locked.
    await showAllTiles(schedule);
    await expect(await pageToTile(schedule, 'Slatewater Ford')).toContainText('🔒 Level 15 needed');
    for (const name of ['Sunbreak Summit', 'Skychain Bastion']) await expect(await pageToTile(schedule, name)).toContainText(/🔒 Level \d+ needed/);
    await (await pageToTile(schedule, 'Slatewater Ford')).click();
    await expect(pickerBar(schedule).getByRole('status')).toHaveText('Level 15 needed. You’re level 14.');
    await expect(pickerBar(schedule).getByRole('button', { name: 'Locked', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('saves the selected expedition and then distinguishes the same dungeon in Challenge', async ({ context, page }) => {
    const flow = await player(context, page, 30);
    const schedule = await openMenu(page, 'Schedule');
    const opener = schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    await opener.click();
    await openCard(schedule, 'Slatewater Ford');
    await pickerBar(schedule).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(schedule.getByText('Up to 300 XP', { exact: true })).toBeVisible();
    await schedule.getByRole('button', { name: 'Save schedule' }).click();
    await expect(schedule.getByRole('status').filter({ hasText: /^Saved\./ })).toBeVisible();
    await expect.poll(() => flow.sent.length).toBe(1);
    expect(flow.sent[0]).toMatchObject({ kind: 'edit-day-schedule', day: { afternoon: passage } });
    await opener.click();
    await openCard(schedule, 'Siltgate Cistern');
    await schedule.getByRole('checkbox', { name: 'Party challenge' }).check();
    await expect(schedule.getByText('Needs 2 players. Falls back to the standard run.')).toBeVisible();
    await pickerBar(schedule).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(schedule.getByRole('checkbox', { name: 'Party challenge' })).toBeChecked();
    await schedule.getByRole('button', { name: 'Save schedule' }).click();
    await expect.poll(() => flow.sent.length).toBe(2);
    expect(flow.sent[1]).toMatchObject({ kind: 'edit-day-schedule', day: { afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge' } } });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('fits the Party challenge checkbox and label inside the Schedule panel', async ({ context, page }) => {
    await player(context, page, 30);
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await openCard(schedule, 'Siltgate Cistern');
    const checkbox = schedule.getByRole('checkbox', { name: 'Party challenge', exact: true });
    await expect(checkbox).toBeVisible();
    const layout = await checkbox.evaluate(input => {
      const label = input.closest('label')!;
      const panel = input.closest('[role="dialog"], dialog')!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(label.lastChild!);
      const bounds = text.getBoundingClientRect();
      const control = input.getBoundingClientRect();
      return { width: control.width, height: control.height,
        fits: bounds.width > 0 && bounds.left >= panel.left && bounds.right <= panel.right,
        labelHeight: label.getBoundingClientRect().height };
    });
    expect(layout.fits).toBe(true);
    expect(layout.width).toBeLessThanOrEqual(24);
    expect(layout.height).toBeLessThanOrEqual(24);
    expect(layout.labelHeight).toBeGreaterThanOrEqual(44);
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeFocused();
  });

  test('plans and cancels one afternoon in The Deep without saving the Regular schedule', async ({ context, page }) => {
    const flow = await player(context, page, 17);
    flow.interruptBookingRead();
    const schedule = await openMenu(page, 'Schedule');
    await openDeep(schedule);
    await expect(schedule.getByText('1 attempt each week. Resets Monday at 00:00 UTC.')).toBeVisible();
    await expect(schedule.getByText('For this afternoon only. Your Regular schedule stays the same.', { exact: true })).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Depth 20' })).toBeDisabled();
    await schedule.getByRole('button', { name: 'Plan The Deep' }).click();
    // The booked afternoon card (2.0.6 Task 22) offers Cancel delve too: this case cancels from The Deep page itself.
    const deepPage = schedule.getByRole('region', { name: 'The Deep' });
    await expect(deepPage.getByRole('button', { name: 'Cancel delve' })).toBeVisible();
    await deepPage.getByRole('button', { name: 'Cancel delve' }).click();
    // 2.0.6 Task 23: Cancel delve asks first; the question's red button sends.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect(schedule.getByRole('button', { name: 'Plan The Deep' })).toBeVisible();
    expect(flow.sent).toEqual([
      { kind: 'plan-deep', operationId: expect.any(String), depth: 15, slotIndex: slot },
      { kind: 'cancel-deep', operationId: expect.any(String), slotIndex: slot, expectedVersion: 1 },
    ]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.4 part 3 (Task 6, design Decision 8): the afternoon picker's Deep card says the used attempt itself, from the Deep read, with its
  // Monday reset and a disabled Attempt used; the card stays browsable.
  test('shows the used weekly attempt and its Monday reset', async ({ context, page }) => {
    const flow = await player(context, page, 30);
    flow.setUsed();
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await openCard(schedule, 'The Deep');
    await expect(pickerBar(schedule).getByRole('status')).toHaveText('Attempt used. Next attempt Monday at 00:00 UTC.');
    await expect(pickerBar(schedule).getByRole('button', { name: 'Attempt used', exact: true })).toBeDisabled();
    expect(flow.sent).toEqual([]);
  });

  // Final review (Minor 1): the Deep read answering "attempt used" turns the focused Plan The Deep into Attempt used. The button is
  // aria-disabled, so a keyboard player stays on it; the focus never falls to <body>.
  test('deep_read_answering_keeps_keyboard_focus_on_the_card_button', async ({ context, page }) => {
    await watchFocus(page);
    const flow = await player(context, page, 30);
    const release = flow.holdDeepRead();
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await openCard(schedule, 'The Deep');
    const primary = pickerBar(schedule).getByRole('button', { name: 'Plan The Deep', exact: true });
    await primary.focus();
    await expect(primary).toBeFocused();
    release();
    const used = pickerBar(schedule).getByRole('button', { name: 'Attempt used', exact: true });
    await expect(used).toBeDisabled();
    await page.waitForTimeout(300);
    await expect(used).toBeFocused();
    expect(await focusDrops(page), 'the focus never fell to <body>').toEqual([]);
    await used.press('Enter');
    expect(flow.sent).toEqual([]);
  });

  // Final review (Minor 7, Review Focus 4): each layer closes only itself. No component inside The Deep's schedule handles Escape today
  // (HardDifficulty, PvePreparation and the buttons have no Escape handler), so a stand-in inner layer handles it natively here and calls
  // preventDefault, as MenuSurface and Inventory's Select mode do; The Deep must not also go back.
  test('deep_escape_respects_an_inner_layer_that_handled_it', async ({ context, page }) => {
    await player(context, page, 17);
    const schedule = await openMenu(page, 'Schedule');
    await openDeep(schedule);
    const deep = schedule.getByRole('region', { name: 'The Deep' });
    const back = deep.getByRole('button', { name: 'Back', exact: true });
    await back.evaluate(el => el.addEventListener('keydown', event => { if ((event as KeyboardEvent).key === 'Escape') event.preventDefault(); }));
    await back.focus();
    await page.keyboard.press('Escape');
    await expect(deep).toBeVisible();
    // An Escape nobody handled still goes back to the schedule.
    await deep.getByRole('heading', { name: 'The Deep' }).evaluate(el => el.setAttribute('tabindex', '-1'));
    await deep.getByRole('heading', { name: 'The Deep' }).focus();
    await page.keyboard.press('Escape');
    await expect(deep).toHaveCount(0);
  });

  test('keeps the Deep attempt when a party blocks it or the start resolves to Rest', async ({ context, page }) => {
    const flow = await player(context, page, 17);
    flow.setRested();
    const schedule = await openMenu(page, 'Schedule');
    await openDeep(schedule);
    await expect(schedule.getByText('You rested instead. Your attempt is still available.')).toBeVisible();
    await expect(schedule.getByRole('button', { name: 'Plan The Deep' })).toBeEnabled();
    flow.setConflict();
    await schedule.getByRole('button', { name: 'Plan The Deep' }).click();
    await expect(schedule.getByText('Leave your dungeon party first.')).toBeVisible();
    await expect(schedule.getByText('Attempt used', { exact: true })).toHaveCount(0);
  });

  test('shows a capped experience meter separately from spendable base points', async ({ context, page }) => {
    await player(context, page, 30, 140, 126);
    const character = await openMenuSection(page, 'My gladiator', 'Level and stamina');
    await expect(character.getByRole('progressbar', { name: 'Experience' })).toHaveAttribute('aria-valuetext', 'Max level');
    await expect(character.getByText('Base points: 126 / 140')).toBeVisible();
    await expect(character.getByText('Training gives no more attribute points.')).toBeVisible();
    await expect(character.getByTestId('xp-ghost')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows drop-only gear source, real stats and its level-gated Wear action', async ({ context, page }) => {
    await player(context, page, 16, 10, 10, [sampleItem]);
    const inventory = await openMenuSection(page, 'Inventory and shops', 'Inventory');
    await openItemCard(inventory);
    const card = inventory.getByRole('region', { name: 'Item details' });
    await expect(card.getByText('Drop-only', { exact: true })).toBeVisible();
    await expect(card.getByText('Drops in Siltgate Cistern.')).toBeVisible();
    await expect(card.getByText('Requires level 17', { exact: true }).first()).toBeVisible();
    await expect(card.getByText('20.7', { exact: true })).toBeVisible();
    await expect(card.getByText('Uses tier 10 stats in Arena and tournaments.')).toBeVisible();
    await expect(card.getByRole('button', { name: /^Wear Siltgate Blade, level 17 uncommon/i })).toBeDisabled();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('queues a build with a worn level-17 drop-only weapon', async ({ context, page }) => {
    const flow = await player(context, page, 17, 10, 10, [sampleItem]);
    const owner = flow.owner();
    flow.putOwner({ ...owner, currentBuild: { ...owner.currentBuild,
      equipment: { ...owner.currentBuild.equipment, weapon: sampleItem.id } } });
    await page.reload();
    await expectOwnerShown(page, owner.name);
    const plan = await openMenuSection(page, 'My gladiator', 'Plan a build');
    const queue = plan.getByRole('button', { name: 'Queue build', exact: true });
    await expect(queue).toBeEnabled();
    await expect(plan.getByText('Review your build: item.', { exact: true })).toHaveCount(0);
    await plan.getByRole('combobox', { name: 'Stance', exact: true }).selectOption('defensive');
    await queue.click();
    await expect.poll(() => flow.sent).toEqual([
      expect.objectContaining({ kind: 'queue-build', stance: 'defensive', equipment: { weapon: sampleItem.id,
        offHand: null, head: null, body: null, feet: null } }),
    ]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('wears the reviewed instance when two items share the same name', async ({ context, page }) => {
    const second = { ...sampleItem, id: '49540a3d-7f32-49a1-aa10-1200d1ed4903', stats: { ...sampleItem.stats, damage: 21.1 } };
    const flow = await player(context, page, 17, 10, 10, [sampleItem, second]);
    const inventory = await openMenuSection(page, 'Inventory and shops', 'Inventory');
    const bladeTiles = inventory.getByRole('button', { name: /^Siltgate Blade, level 17 uncommon/i });
    await expect(bladeTiles).toHaveCount(2);
    const card = inventory.getByRole('region', { name: 'Item details' });
    await inventory.getByTestId(`tile-${second.id}`).click();
    await expect(card.getByText('21.1', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: /^Wear Siltgate Blade, level 17 uncommon/i }).click();
    await expect.poll(() => flow.sent.length).toBe(1);
    expect(flow.sent[0]).toMatchObject({ kind: 'queue-build', equipment: { weapon: second.id } });
  });

  test('shows what came from rooms even when the new boss wins', async ({ context, page }) => {
    const fixture = DUNGEON_FIXTURES['solo-major-lost'];
    const user = await seedSession(context);
    const runId = 'dungeon:373240:siltgate-cistern:1';
    const replayExpiry = fixture.timeline.summary.replayExpiry;
    const at = fixture.timeline.summary.settledAtMs + 10_000;
    const summary: ActivitySummary = { ...fixture.timeline.summary, dungeon: {
      id: 'siltgate-cistern', terminalFight: 4, partyWon: false, dungeonMode: 'standard', challengeFallback: true,
    }, rewards: { ...fixture.timeline.summary.rewards, xp: 765, money: 15 } };
    const roomNames = ['Inlet stairs', 'Flood chamber', 'Sluice bridge'];
    const timeline: RevealedTimeline = { ...fixture.timeline, summary, completion: {
      activityId: fixture.activityId, resolvedKind: 'dungeon', result: 'defeat', success: false,
      settledAtMs: summary.settledAtMs, replayExpiry, dungeon: summary.dungeon,
    }, stages: fixture.timeline.stages.map(stage => ({
      ...stage,
      label: stage.kind === 'depart' ? stage.label.replace('Raider Stronghold', 'Siltgate Cistern')
        : stage.kind === 'major' ? 'The Sluicekeeper: defeat'
          : stage.kind === 'room' ? `${roomNames[(stage.fight?.ordinal ?? 1) - 1]}: victory` : stage.label,
      ...(stage.fight ? { fight: { ...stage.fight, runId } } : {}),
    })) };
    const owner = { ...ownerFixture, gladiatorId: fixture.gladiatorId, currentActivity: null, progression: { ...ownerFixture.progression, level: 17 } };
    const transport = await routeLiveReads(context, { owner, ownerAccountId: user.id, world: worldFixture, rulesVersion: 'v4', serverNowMs: () => at,
      timelines: { [fixture.activityId]: timeline }, notifications: [{ summary }],
      recent: [{ summary: timeline.completion!, gladiatorId: fixture.gladiatorId, name: 'Aster' }],
      dungeonFights: fixture.fights.map(fight => ({ ...fight, run_id: runId, log: { ...fight.log, battleId: `${runId}:fight:${fight.ordinal}` } })),
    });
    await page.goto(`/dungeon/?activity=${fixture.activityId}`);
    await expect(page.getByRole('heading', { name: 'Siltgate Cistern' })).toBeVisible();
    await expect(page.getByText('Too few players for the challenge. You entered the standard run.')).toBeVisible();
    await expect(page.getByText('You kept the rewards from rooms you fought in and won.')).toBeVisible();
    await expect(page.getByText('+765 XP', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Watch Inlet stairs' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Watch The Sluicekeeper' })).toBeVisible();
    await expect.poll(() => transport.count('dungeon_fights')).toBe(4);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('opens a Deep run from its fixed address and shows the earned results on reload', async ({ context, page }) => {
    const original = EXPEDITION_FIXTURE_TIMELINES.woodland;
    const depart = original.stages[0].startedAtMs;
    const user = await seedSession(context);
    const summary: ActivitySummary = { ...original.summary!, resolvedKind: 'deep', deep: { depth: 15 },
      rewards: { ...original.summary!.rewards, xp: 625 } };
    const fights = original.stages.filter(stage => stage.kind === 'encounter');
    const names = ['Flooded steps', 'Silt Guard', 'Stillwater gallery', 'The Undertow'];
    const timeline: RevealedTimeline = { ...original, summary,
      completion: { activityId: original.activityId, resolvedKind: 'deep', deep: { depth: 15 }, result: 'victory',
        success: true, settledAtMs: summary.settledAtMs, replayExpiry: summary.replayExpiry },
      stages: [{ ...original.stages[0], label: 'The Deep' },
        ...names.map((name, i) => {
          const fight = fights[i] ?? fights[2];
          const startedAtMs = depart + (i + 1) * 16 * 60_000;
          return { ...fight, id: `${original.activityId}:encounter:${i + 1}`, label: `${name}: victory`, startedAtMs, revealedAtMs: startedAtMs,
            endsAtMs: startedAtMs + (fight.endsAtMs - fight.startedAtMs) };
        }), ...original.stages.filter(stage => stage.kind === 'return')],
    };
    const owner = { ...ownerFixture, currentActivity: null, progression: { ...ownerFixture.progression, level: 15 } };
    await routeLiveReads(context, { owner, ownerAccountId: user.id, world: worldFixture, rulesVersion: 'v4', serverNowMs: () => summary.settledAtMs + 1000,
      timelines: { [original.activityId]: timeline }, notifications: [{ summary }],
    });
    await page.goto(`/expedition/?activity=${original.activityId}`);
    await expect(page.getByText('No expedition matches this link.')).toBeVisible();
    await page.goto(`/deep/?activity=${original.activityId}`);
    await expect(page.getByRole('heading', { name: 'The Deep', exact: true })).toBeVisible();
    await expect(page.getByText('Delve cleared', { exact: true })).toBeVisible();
    await expect(page.getByText('You kept the rewards from cleared encounters.')).toBeVisible();
    await expect(page.getByText('+625 XP', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to The Deep' })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Delve cleared', { exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });
});
