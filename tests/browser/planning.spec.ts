import { test, expect, type BrowserContext, type Locator, type Page } from './fixtures';
import { randomUUID } from 'node:crypto';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2';
import { trainingHint, trainingRoom } from '../../src/features/schedule/training-cap';
import { itemFixture, ownerFixture } from '../fixtures/domain';
import type { GameCommand, Phase } from '../../supabase/functions/_shared/contracts/commands';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { SLOT_MS, emptyWorld, isPresence, routeLiveReads } from './live-routes';
import { reviewShot, reviewShot360 } from './review-shots';
import { captureTaskShot } from './task-shots';
import { openMenu } from './shell-helpers';
// Patch 1.9 Task 33: the build planner is in My gladiator's Worn equipment section, under the slots. 2.0.4 part 3: in its own Plan a build
// section, whose strip heading reads "Plan a build"; the planner's own heading (Current build, or Revise pending build while one is pending,
// Task 12) is found by `[data-plan-heading]`.
import { openSection, shownSection } from './section-helpers';
import { expectTimeOnOneLine, slotTime, storeClock } from './slot-time';
import { contrastIssues, expectPointsFit, focusDrops, focusedElement, noHorizontalScroll, watchFocus } from './a11y-helpers';

/** `rulesVersion`: the active rules version the revision read names (Patch 1.6; the live transport's 'v1' when left out). */
async function planningFlow(context: BrowserContext, setup?: (state: OwnerState) => void, options: { rulesVersion?: string | null } = {}) {
  let state = structuredClone(ownerFixture);
  state.wallets.money = 300;
  setup?.(state);
  state.processedSlotIndex = Math.floor(Date.now() / 4_800_000);
  const commands: GameCommand[] = [];
  let lose = false, processing = false, conflict = false, scheduleConflict = false;
  /** The server time the day command is received at (the part running then is the one a change to waits out); null is the real time. */
  let receivedAt: number | null = null;
  const receipts = new Map<string, unknown>();
  const user = { id: randomUUID(), aud: 'authenticated', role: 'authenticated', email: 'planning@example.invalid',
    app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, identities: [], created_at: new Date().toISOString() };
  await context.addInitScript(({ user }) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `${btoa(JSON.stringify({ alg: 'HS256' }))}.${btoa(JSON.stringify({ sub: user.id, exp }))}.test-only`;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-only', token_type: 'bearer', expires_at: exp, expires_in: 3600, user }));
  }, { user });
  // The live camp's public reads; this spec's own handler (registered next, so it runs first) hands it everything else.
  const publicReads = await routeLiveReads(context, { world: emptyWorld(), rulesVersion: options.rulesVersion });
  await context.route('http://127.0.0.1:54321/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/auth/v1/user') return json(user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers });
    if (path === '/rest/v1/owner_state') return json([{ state }]);
    // The player's presence (Task 23.9) is the live transport's.
    if (path === '/functions/v1/game-command' && isPresence(request)) return route.fallback();
    if (path === '/functions/v1/game-command') {
      const command = request.postDataJSON() as GameCommand; commands.push(command);
      expect(request.headers().authorization).toMatch(/^Bearer /);
      expect(command).not.toHaveProperty('ownerId');
      if (processing) return json({ ok: false, code: 'processing', retryAfterMs: 1000 }, 409);
      if (conflict) { conflict = false; state.buildVersion++; return json({ ok: false, code: 'conflict' }, 409); }
      // Another session changed the afternoon first: the saved schedule is a new version the command's expected version does not match.
      if (scheduleConflict && command.kind === 'edit-day-schedule') { scheduleConflict = false; state.scheduleVersion++; state.schedule.afternoon = { kind: 'rest' }; return json({ ok: false, code: 'conflict' }, 409); }
      let result = receipts.get(command.operationId);
      if (!result) {
        if (command.kind === 'queue-build') {
          // As the server does since the fixed class and points release: the class and every attribute are fixed at the current
          // build's (a pending build may be revised down to it, not below), and every allowed change is free. 2.0: with the free reset
          // (while it is available, or pending in the build it revises) an attribute may go down; the pending build says so.
          const current = state.currentBuild, reset = command.freeReset === true;
          if ((reset && state.attributeReset !== 'available' && state.attributeReset !== 'pending') || command.classId !== current.classId
            || (!reset && (Object.keys(current.allocations) as (keyof typeof current.allocations)[]).some(key => command.allocation[key] < current.allocations[key]))) {
            return json({ ok: false, code: 'invalid' }, 409);
          }
          state.buildVersion++;
          state.pendingBuild = { build: { version: state.buildVersion, classId: command.classId, stance: command.stance, allocations: command.allocation, equipment: command.equipment,
            healthPotionBelow: command.healthPotionBelow ?? current.healthPotionBelow ?? 40 },
            effectiveSlotIndex: state.processedSlotIndex + 1, reservedMoney: 0, reservedItemIds: [], operationId: command.operationId, ...(reset ? { freeReset: true as const } : {}) };
          if (state.attributeReset === 'available' || state.attributeReset === 'pending') state.attributeReset = reset ? 'pending' : 'available';
          result = { ok: true, receiptId: randomUUID(), value: state.pendingBuild };
        } else if (command.kind === 'cancel-build') {
          state.buildVersion++; state.pendingBuild = null;
          if (state.attributeReset === 'pending') state.attributeReset = 'available';
          result = { ok: true, receiptId: randomUUID(), value: { buildVersion: state.buildVersion } };
        } else if (command.kind === 'edit-day-schedule') {
          if (command.expectedVersion !== state.scheduleVersion) return json({ ok: false, code: 'conflict' }, 409);
          const at = receivedAt ?? Date.now(), current = Math.floor(at / SLOT_MS);
          const parts: Record<Phase, { effectiveSlotIndex: number; effectiveAtMs: number } | null> = { morning: null, afternoon: null, evening: null };
          (['morning', 'afternoon', 'evening'] as const).forEach((phase, index) => {
            if (JSON.stringify(state.schedule[phase]) === JSON.stringify(command.day[phase])) return;
            // Written apart from the panel: slot n is phase n mod 3, and a change starts with the part's next occurrence (three slots on for the running part).
            const effectiveSlotIndex = current + (((index - (current % 3) + 3) % 3) || 3);
            parts[phase] = { effectiveSlotIndex, effectiveAtMs: effectiveSlotIndex * SLOT_MS };
            state.schedule[phase] = command.day[phase];
          });
          state.scheduleVersion++;
          result = { ok: true, receiptId: randomUUID(), value: { version: state.scheduleVersion, receivedAtMs: at, parts } };
        } else throw new Error('Unexpected planning command');
        receipts.set(command.operationId, result);
      }
      if (lose) { lose = false; return route.abort('failed'); }
      return json(result);
    }
    return route.fallback();
  });
  return { commands, processedSlotIndex: state.processedSlotIndex, loseNext: () => { lose = true; }, processing: (value: boolean) => { processing = value; }, conflictNext: () => { conflict = true; },
    scheduleConflictNext: () => { scheduleConflict = true; }, receivedAt: (ms: number | null) => { receivedAt = ms; }, state: () => state,
    publish: () => publicReads.setWorld({ ...emptyWorld(), revision: randomUUID() }), publicReads };
}

test.beforeEach(() => { test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Live UI uses development-only intercepted identity transport.'); });

/** The shared display clock's time in the page. */
const clockNow = (page: Page) => page.evaluate(() => window.__cloudiatorShell!.clock.now());

test('saves the health-potion share with the build and shows it in the current build line (battle plan)', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const select = page.getByRole('combobox', { name: 'Health potion', exact: true });
  await expect(select).toHaveAttribute('id', 'build-potion');
  await expect(select).toHaveValue('40');
  await expect(select.locator('option')).toHaveText(['Never drink one', 'Below 25% health', 'Below 40% health', 'Below 60% health']);
  await expect(page.getByTestId('current-build')).toContainText('guardian · balanced · health potion below 40%');
  await select.selectOption('60');
  await page.getByRole('button', { name: 'Queue build', exact: true }).click();
  await expect(page.getByTestId('pending-build')).toContainText('guardian · balanced · health potion below 60%');
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', healthPotionBelow: 60 });
  await expect(page.getByTestId('current-build')).toContainText('health potion below 40%');
  // The next slot applies the queued build; no optimistic replacement before that boundary.
  const state = flow.state();
  state.currentBuild = structuredClone(state.pendingBuild!.build); state.pendingBuild = null; state.buildVersion++;
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('current-build')).toContainText('guardian · balanced · health potion below 60%');
  await expect(select).toHaveValue('60');
});

test('queues, confirms and cancels pending builds without optimistic current replacement', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  await expect(page.getByRole('heading', { name: 'Current build', exact: true })).toBeVisible();
  // Task 7b: the currency is said as gold, and the data's 300 `money` is that amount.
  await expect(page.getByText('Available gold: 300. Reserved fees remain in your wallet until activation.')).toBeVisible();
  // The class is fixed, so the change to queue is the stance, and every build change is free: no reservation is estimated.
  await page.getByLabel('Stance', { exact: true }).selectOption('offensive');
  await expect(page.getByText(/^Estimated reservation/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  await expect(page.getByTestId('current-build')).toContainText('balanced');
  await expect(page.getByTestId('pending-build')).toContainText('offensive');
  await expect(page.getByTestId('pending-build')).toContainText('Reserved: 0 gold');
  // The effective time is the next boundary, as a short local time (Task 23.10), shown against the display clock.
  const effective = page.getByTestId('pending-build').getByText(/^Effective /);
  await expect(effective).toHaveText(`Effective ${await slotTime(page, (flow.processedSlotIndex + 1) * SLOT_MS, await clockNow(page))}`);
  await expect(effective).not.toContainText(/\d:\d\d:\d\d|\d\/\d/);
  await expectTimeOnOneLine(page, effective, 'the pending build\'s effective time');
  await reviewShot360(page, testInfo, 'planning-build-effective', effective);
  await page.locator('.planning-form').screenshot({ path: testInfo.outputPath('planning.png') });
  await page.getByRole('button', { name: 'Cancel pending build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).not.toBeVisible();
  expect(flow.commands.map(c => c.kind)).toEqual(['queue-build', 'cancel-build']);
  expect(flow.commands[1]).toHaveProperty('expectedVersion', 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('reuses immutable operation after unknown outcome and reloads a version conflict', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  await page.getByLabel('Stance', { exact: true }).selectOption('offensive');
  flow.loseNext();
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.locator('.planning-form [role="alert"]')).toContainText('could not be confirmed');
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands[0]).toEqual(flow.commands[1]);
  flow.conflictNext();
  await page.getByRole('button', { name: 'Cancel pending build' }).click();
  await expect(page.locator('.planning-form [role="alert"]')).toContainText('changed');
  await page.getByRole('button', { name: 'Cancel pending build' }).click();
  expect(flow.commands.at(-1)).toHaveProperty('expectedVersion', 3);
  expect(flow.commands.at(-1)?.operationId).not.toBe(flow.commands.at(-2)?.operationId);
});

// ---- The build step: points left, capped, class fixed (Avi, 2026-10-28) -------------------------------------------------------

/** A Berserker who levelled up: 12 points earned, 9 spent (strength 4, agility 2, and 1 in each of the others), so 3 are left. */
const levelled = (state: OwnerState) => {
  state.currentBuild = { ...state.currentBuild, classId: 'berserker', allocations: { strength: 4, agility: 2, vitality: 1, endurance: 1, precision: 1 } };
  state.progression = { ...state.progression, level: 2, earnedAttributePoints: 12, unspentAttributePoints: 3 };
};
const points = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
/**
 * 2.0.4 part 2: a phone shows one attribute at a time (a picker, then that attribute's stepper), so a test that works on another
 * attribute picks it first. A desktop shows all five and the picker is absent, so this does nothing there.
 */
const show = async (page: Page, name: string) => {
  const picker = page.getByRole('group', { name: 'Choose an attribute', exact: true });
  if (await picker.count() === 0) return;
  await picker.getByRole('button', { name: new RegExp(` · ${name[0].toUpperCase()}${name.slice(1)}$`) }).click();
};
const spentNote = "Adding points is free. Points can't be taken back once this build takes effect, and your class is fixed. Respec and class changes will come later as paid options.";

test('shows the points left, caps a typed number and never goes below the saved build', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const strength = points(page, 'strength'), agility = points(page, 'agility');
  // The class is shown, not chosen, and the old fee lines are gone: every build change is free.
  await expect(build.getByText('Class: Berserker', { exact: true })).toBeVisible();
  await expect(mine.getByLabel('Class', { exact: true })).toHaveCount(0);
  await expect(mine.getByRole('combobox', { name: /class/i })).toHaveCount(0);
  await expect(mine.getByText(/^Estimated reservation/)).toHaveCount(0);
  await expect(mine.getByText(/Decreasing any current allocation/)).toHaveCount(0);
  await expect(build.getByText(spentNote, { exact: true })).toBeVisible();
  // 12 earned, 9 spent: 3 left. Each field stops at its own value plus what is left, and at the saved build's value below.
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  await expect(strength).toHaveAttribute('min', '4');
  await expect(strength).toHaveAttribute('max', '7');
  await show(page, 'agility');
  await expect(agility).toHaveAttribute('min', '2');
  await expect(agility).toHaveAttribute('max', '5');
  await show(page, 'strength');
  // Typing below the saved value raises it back when the field is left (Tab), with the line that says why.
  await strength.fill('0');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('4');
  await expect(build.getByText("Strength can't go below 4: added points are permanent.", { exact: true })).toBeVisible();
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  // Typing more than is left is capped at the field's value plus what is left, with the creation dialog's line.
  await strength.fill('99');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('7');
  await expect(build.getByText('Strength can take at most 7, so it was set to 7.', { exact: true })).toBeVisible();
  await expect(build.getByText("Strength can't go below 4", { exact: false })).toHaveCount(0);
  await expect(build.getByText('All 12 spent', { exact: true })).toBeVisible();
  await expect(build.getByText(/of 12 left/)).toHaveCount(0);
  await expect(strength).toHaveAttribute('max', '7');
  await show(page, 'agility');
  await expect(agility).toHaveAttribute('max', '2');
  // Nothing is left to add.
  await agility.fill('9');
  await page.keyboard.press('Tab');
  await expect(agility).toHaveValue('2');
  await expect(build.getByText('No points left to add, so Agility stays at 2.', { exact: true })).toBeVisible();
  await show(page, 'strength');
  // For Avi's visual review (the panel scrolls, so viewport shots): the class, the counter and the points; then the status line and the note.
  await build.getByText('Class: Berserker', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('build-points-top.png') });
  await build.getByText(spentNote, { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('build-points-note.png') });
  // Giving back points added in this draft is free, down to the saved value; the points come back to the counter.
  await strength.fill('5');
  await expect(build.getByText('2 of 12 left', { exact: true })).toBeVisible();
  await expect(build.getByText(/can take at most|can't go below|No points left/)).toHaveCount(0);
  await strength.fill('7');
  await mine.getByLabel('Stance', { exact: true }).selectOption('defensive');
  // Queue build sends the current class, the typed points and the stance, and the server (as faked) takes it.
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'berserker', stance: 'defensive',
    allocation: { strength: 7, agility: 2, vitality: 1, endurance: 1, precision: 1 } });
  await expect(build.getByText('All 12 spent', { exact: true })).toBeVisible();
  // The floor is the CURRENT build's: the pending build can be revised down to it, and no lower.
  await strength.fill('1');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('4');
  await expect(build.getByText("Strength can't go below 4: added points are permanent.", { exact: true })).toBeVisible();
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// ---- Points on a phone (Avi, 2026-10-29, production hotfix) ----------------------------------------------------------------------
// "People can't add points. When they write any number, it automatically reset to max." Every keystroke was applied at once, so a
// phone's caret after the 4 made 45 (capped to 7), and Backspace was raised straight back to the floor. Now a tap or click selects
// the whole value, an empty or out-of-range field waits for Tab or Enter, and −, +1 and +5 sit beside every field.

/** Puts the focus in a field the way the project's player does: a tap on the phone, a click on the desktop. */
const press = (testInfo: { project: { name: string } }, field: ReturnType<typeof points>) => testInfo.project.name === 'mobile' ? field.tap() : field.click();

test('types over a build point after a tap or click, waits for Tab out of range, and steps by 1 and 5', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const strength = points(page, 'strength');
  const counter = build.getByRole('status').filter({ hasText: /of 12 left|All 12 spent/ });
  const lines = build.getByText(/can take at most|can't go below|No points left/);
  const add = build.getByRole('button', { name: 'Add a point to Strength', exact: true });
  const addFive = build.getByRole('button', { name: 'Add 5 points to Strength', exact: true });
  await expect(counter).toHaveText('3 of 12 left');
  // 1. The tap (or click) selects the 4, so the 5 replaces it and is applied at once.
  await press(testInfo, strength);
  await page.keyboard.type('5');
  await expect(strength).toHaveValue('5');
  await expect(counter).toHaveText('2 of 12 left');
  // 2. An emptied field stays empty and changes nothing; the next digit is applied.
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(strength).toHaveValue('');
  await expect(counter).toHaveText('2 of 12 left');
  await page.keyboard.type('6');
  await expect(strength).toHaveValue('6');
  await expect(counter).toHaveText('1 of 12 left');
  // 3. Above the cap it stays as typed until Tab, then takes the cap with the capped line.
  await page.keyboard.press('Backspace');
  await page.keyboard.type('9');
  await expect(strength).toHaveValue('9');
  await expect(counter).toHaveText('1 of 12 left');
  await expect(lines).toHaveCount(0);
  await reviewShot(page, testInfo, 'points-build-typing');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('7');
  await expect(build.getByText('Strength can take at most 7, so it was set to 7.', { exact: true })).toBeVisible();
  await expect(counter).toHaveText('All 12 spent');
  // 4. Below the floor it waits too, then is raised with its line.
  await strength.fill('1');
  await expect(strength).toHaveValue('1');
  await expect(counter).toHaveText('All 12 spent');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('4');
  await expect(build.getByText("Strength can't go below 4: added points are permanent.", { exact: true })).toBeVisible();
  await expect(counter).toHaveText('3 of 12 left');
  // An emptied field shows its value again on Tab, with no change and no line.
  await strength.fill('');
  await expect(strength).toHaveValue('');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('4');
  await expect(counter).toHaveText('3 of 12 left');
  // 5. +1 adds one; +5 with 2 left stops at the cap with no capped line (the counter says it), and both then stop.
  await add.click();
  await expect(strength).toHaveValue('5');
  await expect(counter).toHaveText('2 of 12 left');
  await addFive.click();
  await expect(strength).toHaveValue('7');
  await expect(counter).toHaveText('All 12 spent');
  await expect(lines).toHaveCount(0);
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await expect(addFive).toHaveAttribute('aria-disabled', 'true');
  await show(page, 'agility');
  await expect(build.getByRole('button', { name: 'Add 5 points to Agility', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await show(page, 'strength');
  await addFive.click({ force: true });
  await expect(strength).toHaveValue('7');
  await expect(lines).toHaveCount(0);
  // 6. No − in the build step: points can't be taken back, respec comes later as a paid option (Avi, change round 1). Typing still
  // fixes an unqueued +5, down to the saved 4.
  await expect(build.getByRole('button', { name: /^Remove a point from/ })).toHaveCount(0);
  await strength.fill('4');
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('4');
  await expect(counter).toHaveText('3 of 12 left');
  await expect(lines).toHaveCount(0);
  await expect(add).not.toHaveAttribute('aria-disabled', 'true');
  // Enter commits a waiting number and does not queue the build; ArrowUp still steps.
  await strength.fill('99');
  await page.keyboard.press('Enter');
  await expect(strength).toHaveValue('7');
  await expect(build.getByText('Strength can take at most 7, so it was set to 7.', { exact: true })).toBeVisible();
  await expect(strength).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(strength).toHaveValue('6');
  await expect(counter).toHaveText('1 of 12 left');
  await page.keyboard.press('ArrowUp');
  await expect(strength).toHaveValue('7');
  expect(flow.commands).toHaveLength(0);
});

// Fix round 2 (review Minor 1): a waiting number is corrected when the field loses the focus. The press that took the focus away is
// skipped once, so one tap never both corrects the number and queues the build or adds a point: the player reads the line first.
test('skips the Queue build press that corrected a waiting number, so its line is read first', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const strength = points(page, 'strength');
  const queue = page.getByRole('button', { name: 'Queue build', exact: true });
  await press(testInfo, strength);
  await page.keyboard.type('9');
  await expect(strength).toHaveValue('9');
  await (testInfo.project.name === 'mobile' ? queue.tap() : queue.click());
  await expect(strength).toHaveValue('7');
  await expect(build.getByText('Strength can take at most 7, so it was set to 7.', { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(flow.commands).toHaveLength(0);
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toHaveCount(0);
  // The next press acts.
  await (testInfo.project.name === 'mobile' ? queue.tap() : queue.click());
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', allocation: { strength: 7 } });
});

test('skips the +1 press that corrected a waiting number; the next press acts', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const strength = points(page, 'strength');
  const add = build.getByRole('button', { name: 'Add a point to Strength', exact: true });
  const tap = (locator: typeof add) => testInfo.project.name === 'mobile' ? locator.tap() : locator.click();
  const raised = build.getByText("Strength can't go below 4: added points are permanent.", { exact: true });
  // Below the floor: the +1 press raises the 1 to 4 and is skipped, so the raised line stays; the next +1 adds one.
  await press(testInfo, strength);
  await page.keyboard.type('1');
  await tap(add);
  await expect(strength).toHaveValue('4');
  await expect(raised).toBeVisible();
  await page.waitForTimeout(300);
  await expect(strength).toHaveValue('4');
  await expect(raised).toBeVisible();
  await tap(add);
  await expect(strength).toHaveValue('5');
  await expect(raised).toHaveCount(0);
  // Over the cap: the +1 press caps the 9 at 7 with its line; another +1 does nothing at the cap and adds no line of its own.
  await press(testInfo, strength);
  await page.keyboard.type('9');
  await tap(add);
  await expect(strength).toHaveValue('7');
  const capped = build.getByText(/can take at most|can't go below|No points left/);
  await expect(capped).toHaveText('Strength can take at most 7, so it was set to 7.');
  await add.click({ force: true });
  await expect(strength).toHaveValue('7');
  await expect(capped).toHaveText('Strength can take at most 7, so it was set to 7.');
  expect(flow.commands).toHaveLength(0);
});

test('Enter with an applied number still queues the build', async ({ page, context }, testInfo) => {
  // The other half of the Enter rule: Enter takes only a waiting number; an applied one sends the form as before.
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const strength = points(page, 'strength');
  await press(testInfo, strength);
  await page.keyboard.type('5');
  await expect(strength).toHaveValue('5');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', allocation: { strength: 5 } });
});

test('a press dragged out of a points field leaves no stale selection for the next click', async ({ page, context }, testInfo) => {
  // Fix round 2 (review Minor 3): the press that focuses a field selects its value on release. Released outside the field, it must
  // not select the value at the next click inside the still focused field: that click places the caret.
  test.skip(testInfo.project.name !== 'desktop', 'A mouse drag.');
  await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const strength = points(page, 'strength');
  await strength.scrollIntoViewIfNeeded();
  const box = (await strength.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 60, { steps: 4 });
  await page.mouse.up();
  await expect(strength).toBeFocused();
  // A click at the field's right end puts the caret after the 4, so a typed 5 makes 45 (which waits, over the cap of 7).
  await strength.click({ position: { x: box.width - 4, y: box.height / 2 } });
  await page.keyboard.type('5');
  await expect(strength).toHaveValue('45');
  await expect(mine.locator('.planning-form').getByText('3 of 12 left', { exact: true })).toBeVisible();
});

test('commits a waiting number against the floor of a pending build that took effect while the field had the focus', async ({ page, context }) => {
  // The React async-state rule: a background owner read moves the floor under typed text; the commit uses the new floor.
  const flow = await planningFlow(context, state => {
    levelled(state);
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, allocations: { strength: 6, agility: 2, vitality: 1, endurance: 1, precision: 1 } },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const strength = points(page, 'strength');
  await expect(strength).toHaveValue('6');
  await strength.fill('2');
  await expect(strength).toHaveValue('2');
  await takeEffect(page, flow);
  await expect(strength).toHaveAttribute('min', '6');
  await expect(strength).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(strength).toHaveValue('6');
  await expect(build.getByText("Strength can't go below 6: added points are permanent.", { exact: true })).toBeVisible();
  await expect(build.getByText('1 of 12 left', { exact: true })).toBeVisible();
});

test('fits the build points on a 360 x 740 phone: no sideways scroll, 44 px controls, the picker and one whole row for each attribute', async ({ page, context }, testInfo) => {
  await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const group = mine.locator('.planning-form').getByRole('group', { name: /^Attribute points/ });
  await group.scrollIntoViewIfNeeded();
  await reviewShot(page, testInfo, 'points-build-wide');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(500);
  // 2.0.4 part 2: a phone shows the picker (five 44 px buttons in one row) and the picked attribute's row; each attribute's row fits in turn.
  const picker = group.getByRole('group', { name: 'Choose an attribute', exact: true });
  await expect(picker).toBeVisible();
  const pickerBox = (await picker.boundingBox())!, area0 = (await group.boundingBox())!;
  expect(pickerBox.x >= area0.x - 0.5 && pickerBox.x + pickerBox.width <= area0.x + area0.width + 0.5, 'the picker is inside the points').toBe(true);
  const tops = new Set<number>();
  for (const button of await picker.getByRole('button').all()) {
    const box = (await button.boundingBox())!;
    expect(box.height, 'a picker button is 44 px tall').toBeGreaterThanOrEqual(43.5);
    expect(box.x >= pickerBox.x - 0.5 && box.x + box.width <= pickerBox.x + pickerBox.width + 0.5, 'a picker button is inside the picker').toBe(true);
    tops.add(Math.round(box.y));
  }
  expect(tops.size, 'the five picker buttons share one row').toBe(1);
  for (const [field, name] of [['strength', 'Strength'], ['agility', 'Agility'], ['vitality', 'Vitality'], ['endurance', 'Endurance'], ['precision', 'Precision']] as const) {
    await show(page, field);
    await expectPointsFit(page, group, [field], [name], { minus: false });
  }
  // The picker's five buttons, one field with +1 and +5, Try other points (2.0.4 part 3 Task 12), then Respec; they too fit the phone and are
  // 44 px targets. With 3 points left the counter row also offers "Suggested for Berserker" (Patch A Task 5).
  // 2.0.9: and the shown attribute's name, which is its help button (the live stats' own, in the table below, are not counted).
  expect(await group.locator('button:not([data-live-stats] button), input').count()).toBe(5 + 3 + 1 + 1 + 1 + 1);
  const area = (await group.boundingBox())!;
  for (const name of ['Respec', 'Try other points']) {
    const box = (await group.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(box.x >= area.x && box.x + box.width <= area.x + area.width && box.height >= 44 && box.width >= 44, `${name} ${JSON.stringify(box)}`).toBe(true);
  }
  await group.scrollIntoViewIfNeeded();
  await reviewShot(page, testInfo, 'points-build-360');
  await group.getByRole('button', { name: 'Respec', exact: true }).scrollIntoViewIfNeeded();
  await reviewShot(page, testInfo, 'points-build-360-respec');
});

test('shows Respec as a paid option to come: gray, aria-disabled, described, and pressing it does nothing', async ({ page, context }) => {
  // Avi, change round 1 (2026-10-29): "No option for take back points for now, only respec the future with real money. So you can add
  // a respec button in gray or something, like it's disabled, so people will know that it is a feature that should come in the future."
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const group = build.getByRole('group', { name: /^Attribute points/ });
  const respec = group.getByRole('button', { name: 'Respec', exact: true });
  await expect(respec).toBeVisible();
  await expect(respec).toHaveText('Respec');
  await expect(respec).toHaveAttribute('aria-disabled', 'true');
  expect(await respec.evaluate(el => (el as HTMLButtonElement).disabled), 'focusable, not disabled').toBe(false);
  await expect(respec).toHaveAccessibleDescription('Coming later as a paid option');
  await expect(group.getByText('Coming later as a paid option', { exact: true })).toBeVisible();
  expect(await respec.evaluate(el => getComputedStyle(el).cursor)).toBe('not-allowed');
  const box = (await respec.boundingBox())!;
  expect(box.width >= 44 && box.height >= 44, JSON.stringify(box)).toBe(true);
  // Pressing it, by pointer or by keyboard, sends nothing and changes nothing on the form.
  const form = () => build.evaluate(el => `${(el as HTMLElement).innerText}|${[...el.querySelectorAll('input, select')].map(field => (field as HTMLInputElement).value).join(',')}`);
  const before = await form();
  await respec.click({ force: true });
  await respec.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await expect(respec).toBeFocused();
  expect(await form()).toBe(before);
  await expect(build.getByRole('status').filter({ hasText: /can take at most|can't go below|No points left|Build queued/ })).toHaveCount(0);
  await expect(build.getByRole('alert')).toHaveCount(0);
  expect(flow.commands).toHaveLength(0);
});

test('counts the pending build against the points earned, and can still cancel it', async ({ page, context }) => {
  const flow = await planningFlow(context, state => {
    levelled(state);
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, allocations: { strength: 6, agility: 2, vitality: 1, endurance: 1, precision: 1 } },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  // The form opens on the pending build (11 spent, 1 left), but its floor is the current build (strength 4).
  await expect(build.getByRole('heading', { name: 'Revise pending build', exact: true })).toBeVisible();
  await expect(build.getByText('1 of 12 left', { exact: true })).toBeVisible();
  await expect(points(page, 'strength')).toHaveValue('6');
  await expect(points(page, 'strength')).toHaveAttribute('min', '4');
  await expect(points(page, 'strength')).toHaveAttribute('max', '7');
  await points(page, 'strength').fill('4');
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByTestId('pending-build')).toContainText('4');
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', expectedVersion: 2, classId: 'berserker', allocation: { strength: 4 } });
  await page.getByRole('button', { name: 'Cancel pending build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).not.toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['queue-build', 'cancel-build']);
});

test('keeps the current class when a build queued before the release holds another one', async ({ page, context }) => {
  // A class change queued before the release stays pending with its fee, but the form never offers or sends a class change.
  const flow = await planningFlow(context, state => {
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, classId: 'berserker' },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 100, reservedItemIds: [], operationId: randomUUID() };
    state.reservedFees.money = 100;
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  await expect(mine.getByTestId('pending-build')).toContainText('berserker');
  await expect(mine.locator('.planning-form').getByText('Class: Guardian', { exact: true })).toBeVisible();
  await expect(mine.getByLabel('Class', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.locator('.planning-form [role="status"]').filter({ hasText: 'Build queued.' })).toBeVisible();
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'guardian' });
  expect(flow.state().pendingBuild?.build.classId).toBe('guardian');
});

test('clears a points line when the build is reloaded after a conflict', async ({ page, context }) => {
  const flow = await planningFlow(context, levelled);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  await points(page, 'strength').fill('99');
  await page.keyboard.press('Tab');
  await expect(build.getByText('Strength can take at most 7, so it was set to 7.', { exact: true })).toBeVisible();
  // Another session changed the build: the refusal reloads it, and the line about the old draft goes with the draft.
  flow.conflictNext();
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.locator('.planning-form [role="alert"]')).toContainText('changed');
  await expect(points(page, 'strength')).toHaveValue('4');
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  await expect(build.getByText(/can take at most/)).toHaveCount(0);
});

/**
 * The boundary applies the pending build with the panel open: the server's current build becomes it and the pending build goes, while the
 * build version the commands carry stays (`apply_pending_build` does not bump it). The page learns on its next owner read.
 */
async function takeEffect(page: Page, flow: Awaited<ReturnType<typeof planningFlow>>) {
  const state = flow.state();
  state.currentBuild = structuredClone(state.pendingBuild!.build);
  state.pendingBuild = null;
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('raises an unsent lower edit to the new floor when a pending build takes effect under the open panel', async ({ page, context }) => {
  const flow = await planningFlow(context, state => {
    levelled(state);
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, allocations: { strength: 6, agility: 2, vitality: 1, endurance: 1, precision: 1 } },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  await expect(points(page, 'strength')).toHaveValue('6');
  // An unsent edit back down to the current 4 (allowed while the pending build is not the current one).
  await points(page, 'strength').fill('4');
  await expect(points(page, 'strength')).toHaveValue('4');
  await expect(build.getByText('3 of 12 left', { exact: true })).toBeVisible();
  // The pending build takes effect: 6 is now the current build, so the floor is 6 and the draft cannot stay at 4.
  await takeEffect(page, flow);
  await expect(points(page, 'strength')).toHaveAttribute('min', '6');
  await expect(points(page, 'strength')).toHaveValue('6');
  await expect(build.getByText('1 of 12 left', { exact: true })).toBeVisible();
  // The form plans a new build again: no Revise heading; 2.0.4 part 3 Task 12: under the section's one "Plan a build" title, the planner's
  // heading is the current build's.
  await expect(build.getByRole('heading', { name: 'Revise pending build', exact: true })).toHaveCount(0);
  await expect(shownSection(mine)).toHaveText('Plan a build');
  await expect(build.locator('[data-plan-heading]')).toHaveText('Current build');
  // Queue build is accepted at once: the draft holds the new floor, and nothing says the build was reloaded.
  await mine.getByLabel('Stance', { exact: true }).selectOption('defensive');
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  await expect(page.locator('.planning-form [role="alert"]')).toHaveCount(0);
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'berserker', stance: 'defensive',
    allocation: { strength: 6, agility: 2, vitality: 1, endurance: 1, precision: 1 } });
});

test('takes the new class when a pending class change from before the release takes effect under the open panel', async ({ page, context }) => {
  const flow = await planningFlow(context, state => {
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, classId: 'berserker' },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 100, reservedItemIds: [], operationId: randomUUID() };
    state.reservedFees.money = 100;
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  // The form shows the current class (Guardian), never the pending one.
  await expect(build.getByText('Class: Guardian', { exact: true })).toBeVisible();
  await takeEffect(page, flow);
  await expect(build.getByText('Class: Berserker', { exact: true })).toBeVisible();
  await mine.getByLabel('Stance', { exact: true }).selectOption('offensive');
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  await expect(page.locator('.planning-form [role="alert"]')).toHaveCount(0);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'berserker', stance: 'offensive' });
});

// ---- Class bonuses and the suggested split (Patch A item 4) ---------------------------------------------------------------------

/** A Guardian with 13 points earned and 10 spent the class's way (2/0/5/2/1): 3 are left. */
const guardianWithThreeLeft = (state: OwnerState) => {
  state.currentBuild = { ...state.currentBuild, classId: 'guardian', allocations: { strength: 2, agility: 0, vitality: 5, endurance: 2, precision: 1 } };
  state.progression = { ...state.progression, level: 2, earnedAttributePoints: 13, unspentAttributePoints: 3 };
};
const fieldValues = async (page: Page) => {
  const values: string[] = [];
  for (const name of ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const) { await show(page, name); values.push(await points(page, name).inputValue()); }
  return values;
};
const suggestButton = (build: Locator) => build.getByRole('button', { name: /^Suggested for /});
const undoSplit = (build: Locator) => build.getByRole('button', { name: 'Undo', exact: true });
const splitSentence = '+1 Strength, +1 Vitality, +1 Endurance: the Guardian split.';

test('spends the points left the class way with Suggested, and Undo puts them back', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context, guardianWithThreeLeft);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  // The class's bonuses sit beside "Class: Guardian" in Plan a build.
  const classLine = build.getByText('Class: Guardian', { exact: true });
  const vitality = build.getByText('Vitality +5%', { exact: true }), endurance = build.getByText('Endurance +5%', { exact: true });
  await expect(vitality).toBeVisible();
  await expect(endurance).toBeVisible();
  const inRow = async (chip: Locator) => {
    const [text, box] = await Promise.all([classLine.boundingBox(), chip.boundingBox()]);
    return text!.y < box!.y + box!.height && box!.y < text!.y + text!.height;
  };
  if (testInfo.project.name === 'desktop') expect(await inRow(vitality), 'Vitality +5% is on the class line').toBe(true);
  await expect(build.locator('.build-class')).toContainText(/^Class: GuardianVitality \+5%Endurance \+5%$/);
  // 3 of 13 are left, and the button is beside the counter.
  await expect(build.getByText('3 of 13 left', { exact: true })).toBeVisible();
  expect(await fieldValues(page)).toEqual(['2', '0', '5', '2', '1']);
  await expect(suggestButton(build)).toHaveText('Suggested for Guardian');
  await expect(suggestButton(build)).toBeVisible();
  await expect(undoSplit(build)).toHaveCount(0);
  await suggestButton(build).scrollIntoViewIfNeeded();
  await reviewShot(page, testInfo, 'split-plan-before');
  // Suggested: +1 Strength, +1 Vitality, +1 Endurance (the largest remainders), all 13 spent, a line that says so, and Undo.
  await suggestButton(build).click();
  expect(await fieldValues(page)).toEqual(['3', '0', '6', '3', '1']);
  await expect(build.getByText('All 13 spent', { exact: true })).toBeVisible();
  await expect(build.getByText(splitSentence, { exact: true })).toBeVisible();
  await expect(build.getByRole('status').filter({ hasText: splitSentence })).toHaveCount(1);
  await expect(suggestButton(build)).toHaveCount(0);
  await expect(undoSplit(build)).toBeVisible();
  await undoSplit(build).scrollIntoViewIfNeeded();
  await reviewShot(page, testInfo, 'split-plan-after');
  // Nothing is saved: no command goes out before Queue build.
  expect(flow.commands).toEqual([]);
  // Undo puts the fields back, and the counter, and takes the line and itself away.
  await undoSplit(build).click();
  expect(await fieldValues(page)).toEqual(['2', '0', '5', '2', '1']);
  await expect(build.getByText('3 of 13 left', { exact: true })).toBeVisible();
  await expect(build.getByText(splitSentence, { exact: true })).toHaveCount(0);
  await expect(undoSplit(build)).toHaveCount(0);
  await expect(suggestButton(build)).toBeVisible();
  expect(flow.commands).toEqual([]);
  // Any other edit takes the line and Undo away too: the fields are then what the player typed, not a suggestion to undo.
  await suggestButton(build).click();
  await expect(undoSplit(build)).toBeVisible();
  await show(page, 'strength');
  await points(page, 'strength').fill('2');
  await expect(undoSplit(build)).toHaveCount(0);
  await expect(build.getByText(splitSentence, { exact: true })).toHaveCount(0);
  expect(await fieldValues(page)).toEqual(['2', '0', '6', '3', '1']);
  // A point given back brings the button back (with nothing left it is absent). One left goes to the biggest share, Vitality: it adds to what is there.
  await expect(build.getByText('1 of 13 left', { exact: true })).toBeVisible();
  await suggestButton(build).click();
  expect(await fieldValues(page)).toEqual(['2', '0', '7', '3', '1']);
  await expect(build.getByText('+1 Vitality: the Guardian split.', { exact: true })).toBeVisible();
  await undoSplit(build).click();
  expect(await fieldValues(page)).toEqual(['2', '0', '6', '3', '1']);
  // Queue build sends what the fields hold, as always, after the suggestion.
  await show(page, 'vitality');
  await points(page, 'vitality').fill('5');
  await show(page, 'endurance');
  await points(page, 'endurance').fill('2');
  await expect(build.getByText('3 of 13 left', { exact: true })).toBeVisible();
  await suggestButton(build).click();
  expect(await fieldValues(page)).toEqual(['3', '0', '6', '3', '1']);
  await page.getByRole('button', { name: 'Queue build' }).click();
  await expect(page.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'guardian', allocation: { strength: 3, agility: 0, vitality: 6, endurance: 3, precision: 1 } });
  // The queued build is the new draft: the suggestion's line and its Undo went with the old one (Undo must not put back fields the server now holds).
  await expect(undoSplit(build)).toHaveCount(0);
  await expect(build.getByText(splitSentence, { exact: true })).toHaveCount(0);
  expect(await fieldValues(page)).toEqual(['3', '0', '6', '3', '1']);
  // My gladiator: the class card (bars on a desktop) and, at 390 × 844, the one-line split and no bars.
  await page.setViewportSize({ width: 390, height: 844 });
  // Task 33: the class card is on the Overview (the menu reopens on the last section seen, Plan a build).
  const phone = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
  const phoneCard = phone.getByTestId('class-card');
  await phoneCard.scrollIntoViewIfNeeded();
  await expect(phoneCard.getByText('GUARDIAN BONUSES', { exact: true })).toBeVisible();
  await expect(phoneCard.getByText('Vitality +5%', { exact: true })).toBeVisible();
  await expect(phoneCard.getByText('SUGGESTED SPLIT · OF EVERY 10', { exact: true })).toBeVisible();
  await expect(phoneCard.getByText('Vitality 5 · Strength 2 · Endurance 2 · Precision 1', { exact: true })).toBeVisible();
  await expect(phoneCard.getByTestId('split-points').first()).toBeHidden();
  await expect(phoneCard.getByText('SUGGESTED SPLIT · OF EVERY 10 POINTS', { exact: true })).toBeHidden();
  await expect(phoneCard.getByText('From points and gear alike: more health and more stamina.', { exact: true })).toBeHidden();
  expect(await noHorizontalScroll(page)).toBe(true);
});

test('shows the class card between the class line and the activity, with bars on a desktop and one line on a phone', async ({ page, context }, testInfo) => {
  await planningFlow(context, guardianWithThreeLeft);
  await page.goto('/game/');
  const mine = await openMenu(page, 'My gladiator');
  const card = mine.getByTestId('class-card');
  const phoneLayout = await page.evaluate(() => matchMedia('(hover: none), (max-width: 480px)').matches);
  // Between the class line and the activity box, in that order.
  const [classLine, cardBox, activity] = await Promise.all([mine.getByText(/^Guardian · Level 2/).boundingBox(), card.boundingBox(),
    mine.getByText(/^CURRENT ACTIVITY$/).boundingBox()]);
  expect(classLine!.y + classLine!.height).toBeLessThanOrEqual(cardBox!.y + 1);
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(activity!.y + 1);
  await expect(card.getByText('GUARDIAN BONUSES', { exact: true })).toBeVisible();
  await expect(card.getByTestId('class-bonus')).toHaveText(['Vitality +5%', 'Endurance +5%']);
  if (!phoneLayout) {
    // Desktop: the meaning line, "SUGGESTED SPLIT · OF EVERY 10 POINTS" and one bar per attribute, largest share first; no one-line form.
    await expect(card.getByText('From points and gear alike: more health and more stamina.', { exact: true })).toBeVisible();
    await expect(card.getByText('SUGGESTED SPLIT · OF EVERY 10 POINTS', { exact: true })).toBeVisible();
    await expect(card.getByTestId('split-points')).toHaveText(['5', '2', '2', '1', '0']);
    await expect(card.getByTestId('split-points').first()).toBeVisible();
    await expect(card.getByText('SUGGESTED SPLIT · OF EVERY 10', { exact: true })).toBeHidden();
    await expect(card.getByText('Vitality 5 · Strength 2 · Endurance 2 · Precision 1', { exact: true })).toBeHidden();
    expect(await card.locator('li').evaluateAll(rows => rows.filter(row => row.querySelector('i')).map(row => Math.round(parseFloat((row.querySelector('i') as HTMLElement).style.width))))).toEqual([100, 40, 40, 20, 0]);
    // The mockup's rows: a 7 px bar and a 3 px gap, so each row is about 20 px high and its bar sits level with its label and number
    // (the stamina bar's own rules once leaked onto these bars: 9 px high with margins, rows 35 px apart, bars above their labels).
    const rows = await card.locator('li').filter({ has: page.getByTestId('split-points') }).evaluateAll(items => items.map(item => {
      const row = item.getBoundingClientRect(), bar = item.querySelector('[aria-hidden="true"]')!.getBoundingClientRect();
      return { height: Math.round(row.height), barHeight: Math.round(bar.height), centre: Math.abs((bar.top + bar.bottom) / 2 - (row.top + row.bottom) / 2) };
    }));
    expect(rows).toHaveLength(5);
    for (const row of rows) { expect(row.height, `row ${JSON.stringify(rows)}`).toBeLessThan(24); expect(row.barHeight).toBe(7); expect(row.centre).toBeLessThan(2); }
    await expect(mine).toHaveCSS('opacity', '1');
    expect(await contrastIssues(mine), 'My gladiator with the class card').toEqual([]);
    await card.scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'class-card-summary');
  }
  // The stamina bar keeps its own look (square ends, 9 px, no fill of its own): the card's bars must not style it. (Task 33: it is in the
  // Level and stamina section.)
  await openSection(mine, 'Level and stamina');
  const stamina = mine.locator('progress');
  await stamina.scrollIntoViewIfNeeded();
  expect(await stamina.evaluate(bar => { const style = getComputedStyle(bar); return { radius: style.borderTopLeftRadius, height: style.height, top: style.marginTop, bottom: style.marginBottom, background: style.backgroundColor }; }))
    .toEqual({ radius: '0px', height: '9px', top: '7.2px', bottom: '16px', background: 'rgba(0, 0, 0, 0)' });
  // A phone: the chips and the one line (zeros left out), no bars, no meaning line. 390 × 844, then 360 × 740 with nothing spilling sideways.
  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(size);
    const sheet = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
    const phoneCard = sheet.getByTestId('class-card');
    await phoneCard.scrollIntoViewIfNeeded();
    await expect(phoneCard.getByText('Vitality 5 · Strength 2 · Endurance 2 · Precision 1', { exact: true })).toBeVisible();
    await expect(phoneCard.getByText('SUGGESTED SPLIT · OF EVERY 10', { exact: true })).toBeVisible();
    await expect(phoneCard.getByTestId('split-points').first()).toBeHidden();
    expect(await noHorizontalScroll(page), `no sideways scroll at ${size.width}`).toBe(true);
    expect(await phoneCard.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= window.innerWidth), `the card fits at ${size.width}`).toBe(true);
    await expect(sheet).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(sheet), `My gladiator with the class card at ${size.width}`).toEqual([]);
    await reviewShot(page, testInfo, `class-card-phone${size.width}`);
  }
});

test('keeps the keyboard focus on the split controls: Suggested hands it to Undo, and Undo hands it back', async ({ page, context }) => {
  await planningFlow(context, guardianWithThreeLeft);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  // Desktop: the Strength field's Shift+Tab walk goes back to Suggested; a phone has the picker between them, so the walk starts on its first button.
  const picker = build.getByRole('group', { name: 'Choose an attribute', exact: true });
  const desktop = !(await picker.count());
  if (desktop) await points(page, 'strength').focus(); else await picker.getByRole('button').first().focus();
  // 2.0.9: on a desktop the attribute's name, its help button, is between Suggested and the field.
  await page.keyboard.press('Shift+Tab');
  if (desktop) { await expect(build.getByRole('button', { name: 'Strength', exact: true })).toBeFocused(); await page.keyboard.press('Shift+Tab'); }
  await expect(suggestButton(build)).toBeFocused();
  await page.keyboard.press('Enter');
  // (Reading the fields on a phone picks each attribute, which moves the focus: so the values are read after the focus checks.)
  await expect(build.getByText('All 13 spent', { exact: true })).toBeVisible();
  await expect(undoSplit(build)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(build.getByText('3 of 13 left', { exact: true })).toBeVisible();
  await expect(suggestButton(build)).toBeFocused();
  expect(await fieldValues(page)).toEqual(['2', '0', '5', '2', '1']);
});

// The split's line and its Undo belong to the draft they were made on (AGENTS.md: a flag that outlives a reload is scoped to the record version that set it).
test('drops the split line and Undo when the build is reloaded in the background', async ({ page, context }) => {
  const flow = await planningFlow(context, guardianWithThreeLeft);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  await suggestButton(build).click();
  await expect(build.getByText(splitSentence, { exact: true })).toBeVisible();
  await expect(undoSplit(build)).toBeVisible();
  // Another session queued a build: the owner read brings a new build version, the draft is reloaded from it, and the line and Undo go with the old draft.
  flow.state().buildVersion += 1;
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(build.getByText('3 of 13 left', { exact: true })).toBeVisible();
  expect(await fieldValues(page)).toEqual(['2', '0', '5', '2', '1']);
  await expect(build.getByText(splitSentence, { exact: true })).toHaveCount(0);
  await expect(undoSplit(build)).toHaveCount(0);
  await expect(suggestButton(build)).toBeVisible();
  expect(flow.commands).toEqual([]);
});

test('drops the split line and Undo when a pending build takes effect under the open panel', async ({ page, context }) => {
  // A pending build holds 2/0/6/2/1 (11 of 13): the form opens on it with 2 left, and Suggested gives them to Strength and Vitality.
  const flow = await planningFlow(context, state => {
    guardianWithThreeLeft(state);
    state.buildVersion = 2;
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, allocations: { strength: 2, agility: 0, vitality: 6, endurance: 2, precision: 1 } },
      effectiveSlotIndex: Math.floor(Date.now() / SLOT_MS) + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  await expect(build.getByText('2 of 13 left', { exact: true })).toBeVisible();
  await suggestButton(build).click();
  expect(await fieldValues(page)).toEqual(['3', '0', '7', '2', '1']);
  await expect(build.getByText('+1 Strength, +1 Vitality: the Guardian split.', { exact: true })).toBeVisible();
  await expect(undoSplit(build)).toBeVisible();
  // The boundary applies the pending build: the floor moves under the draft (the build version does not), and the old line and Undo go; the fields stay as typed.
  await takeEffect(page, flow);
  await show(page, 'vitality');
  await expect(points(page, 'vitality')).toHaveAttribute('min', '6');
  await expect(undoSplit(build)).toHaveCount(0);
  await expect(build.getByText('+1 Strength, +1 Vitality: the Guardian split.', { exact: true })).toHaveCount(0);
  expect(await fieldValues(page)).toEqual(['3', '0', '7', '2', '1']);
  await expect(build.getByText('All 13 spent', { exact: true })).toBeVisible();
  expect(flow.commands).toEqual([]);
});

// Guardian has the widest chips ("Vitality +5%" and "Endurance +5%" next to "Class: Guardian"); Duelist is the other class with two.
for (const { classId, name, chips, builds, sentence } of [
  { classId: 'guardian', name: 'Guardian', chips: ['Vitality +5%', 'Endurance +5%'], builds: { strength: 2, agility: 0, vitality: 5, endurance: 2, precision: 1 }, sentence: splitSentence },
  { classId: 'duelist', name: 'Duelist', chips: ['Agility +5%', 'Precision +5%'], builds: { strength: 2, agility: 4, vitality: 0, endurance: 0, precision: 4 }, sentence: '+1 Strength, +1 Agility, +1 Precision: the Duelist split.' },
] as const) {
  test(`fits the ${name}'s Build panel at 360 × 740: the chips wrap, the Suggested and Undo buttons are 44 px high, and nothing scrolls sideways`, async ({ page, context }, testInfo) => {
    await planningFlow(context, state => { guardianWithThreeLeft(state); state.currentBuild = { ...state.currentBuild, classId, allocations: { ...builds } }; });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/game/');
    const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
    const build = mine.locator('.planning-form');
    await expect(build.getByText(`Class: ${name}`, { exact: true })).toBeVisible();
    for (const chip of chips) await expect(build.getByText(chip, { exact: true })).toBeVisible();
    await suggestButton(build).scrollIntoViewIfNeeded();
    await expect(suggestButton(build)).toHaveText(`Suggested for ${name}`);
    const inside = (locator: Locator) => locator.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.right <= window.innerWidth; });
    for (const chip of [...chips.map(chip => build.getByText(chip, { exact: true })), suggestButton(build)]) expect(await inside(chip)).toBe(true);
    expect((await suggestButton(build).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    await build.getByText(`Class: ${name}`, { exact: true }).scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, `split-plan-${classId}-360-class`);
    await suggestButton(build).scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, `split-plan-${classId}-360-before`);
    await suggestButton(build).click();
    await expect(undoSplit(build)).toBeVisible();
    await expect(build.getByText(sentence, { exact: true })).toBeVisible();
    expect((await undoSplit(build).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await inside(undoSplit(build))).toBe(true);
    expect(await inside(build.getByText(sentence, { exact: true }))).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(mine).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(mine), 'the Build panel with Suggested and Undo').toEqual([]);
    await undoSplit(build).scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, `split-plan-${classId}-360-after`);
  });
}

/** The select values a part offers (read from the page, apart from the panel's own lists). */
const optionValues = (page: Page, phase: string) => page.getByLabel(`${phase} activity`).locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
/** The line under a part's select (its choice's hint). */
const hintOf = (page: Page, phase: Phase) => page.locator('.schedule-slot').filter({ has: page.getByRole('heading', { name: phase, exact: true }) }).locator('.slot-hint');
const saveDay = (page: Page) => page.getByRole('button', { name: 'Save schedule', exact: true });
const undoDay = (page: Page) => page.getByRole('button', { name: 'Undo changes', exact: true });

test('offers Arena only in the evening and says why under the morning and the afternoon', async ({ page, context }) => {
  // The tournament hour below is written in the 24-hour form; the 12-hour form is pinned in tests/domain/schedule-text.test.ts.
  await storeClock(context, '24');
  await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  expect(await optionValues(page, 'morning')).not.toContain('arena');
  expect(await optionValues(page, 'afternoon')).not.toContain('arena');
  expect(await optionValues(page, 'evening')).toContain('arena');
  // The reason sits under the two parts that cannot hold Arena, and not under the evening.
  await expect(schedule.getByText('Arena runs in the evening only.')).toHaveCount(2);
  for (const phase of ['morning', 'afternoon']) {
    await expect(page.getByLabel(`${phase} activity`)).toHaveAccessibleDescription(/Arena runs in the evening only\./);
  }
  await expect(page.getByLabel('evening activity')).not.toHaveAccessibleDescription(/Arena runs in the evening only\./);
  // Each choice says what it costs; Arena also says when its bout is revealed and that Wednesday and Saturday evenings are the tournament.
  await expect(schedule.getByText('Practice yard: builds experience. Costs 20 stamina.')).toBeVisible();
  await expect(schedule.getByText('Gathers loot and gold over the slot. Costs 30 stamina.')).toBeVisible();
  // A Rest says what it gives back (Patch A item 6): the number depends on the part running now and is pinned below, with the clock held.
  await expect(hintOf(page, 'evening')).toHaveText(/^(Refills stamina to full: \+\d+ \(\d+ → 104\)|Stamina will already be full \(104\): this rest adds nothing)\. Costs nothing\.$/);
  await page.getByLabel('evening activity').selectOption('arena');
  await expect(schedule.getByText('Bout revealed at minute 60, rewards at 80. Wed and Sat 18:40 UTC: the tournament. Costs 25 stamina.')).toBeVisible();
});

// Patch A item 6: a Rest says how much stamina it gives, projected from the owner's stamina and the draft day. The shared clock is held in a
// morning (slot n is phase n mod 3; 373248 is a morning) with the owner's training running and paid; the saved day is training, training, rest.
test.describe('what a Rest gives back', () => {
  const MORNING_SLOT = 373_248, EVENING_SLOT = MORNING_SLOT + 2;
  const MORNING = MORNING_SLOT * SLOT_MS + 25 * 60_000;
  const NO_NUMBER = 'Refills stamina to full. Costs nothing.';
  /** The owner at `stamina` of 104 with the morning's training running and a Rest saved for the evening; `more` changes it further. */
  const rester = (stamina: number, more?: (state: OwnerState) => void) => (state: OwnerState) => {
    state.stamina = { current: stamina, maximum: 104 };
    state.schedule = { morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'rest' } };
    state.currentActivity = { ...state.currentActivity!, kind: 'training', startsAtMs: MORNING_SLOT * SLOT_MS, endsAtMs: (MORNING_SLOT + 1) * SLOT_MS };
    more?.(state);
  };
  /**
   * Opens the Schedule with the clock held in the morning; `processedSlotIndex` is the slot the owner read says the server has processed
   * (the held morning when left out: a clock behind the processed slot gives no number, Patch 1.6).
   */
  async function openAtMorning(page: Page, context: BrowserContext, stamina: number, more?: (state: OwnerState) => void, processedSlotIndex = MORNING_SLOT) {
    const flow = await planningFlow(context, rester(stamina, more));
    flow.state().processedSlotIndex = processedSlotIndex;
    await page.goto('/game/');
    // This live scenario already needs a synced clock; let the shell finish entry before sending its hover interaction.
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    const schedule = await openMenu(page, 'Schedule');
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), MORNING);
    return { flow, schedule };
  }
  /** The owner wearing every heavy piece of tier 1: 29 load against a capacity of 24.7, so training costs 24, an expedition 36 and Arena 30. */
  const heavy = (state: OwnerState) => {
    const worn = ['axe:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'heavy-armor:1:common', 'heavy-boots:1:common'].map(id => itemFixture(CATALOG_V1.items[id]));
    const [weapon, offHand, head, body, feet] = worn;
    state.inventory = worn;
    state.currentBuild = { ...state.currentBuild, equipment: { weapon: weapon.id, offHand: offHand.id, head: head.id, body: body.id, feet: feet.id } };
  };
  /** A build queued to take effect at slot `effectiveSlotIndex`. */
  const pending = (effectiveSlotIndex: number) => (state: OwnerState) => {
    state.pendingBuild = { build: { ...state.currentBuild, version: 2, stance: 'offensive' }, effectiveSlotIndex, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
    state.buildVersion = 2;
  };

  test('says how much stamina a Rest gives back, from the draft day', async ({ page, context }, testInfo) => {
    const { flow, schedule } = await openAtMorning(page, context, 74);
    // 74 now, the afternoon's training takes 20: the evening's Rest finds 54 and gives 50. The other choices keep their own hint.
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +50 (54 → 104). Costs nothing.');
    await expect(hintOf(page, 'morning')).toHaveText('Practice yard: builds experience. Costs 20 stamina.');
    await expect(hintOf(page, 'afternoon')).toHaveText('Practice yard: builds experience. Costs 20 stamina.');
    // The gain is the one emphasised thing in the line (the approved mockup's bold "+50").
    await expect(hintOf(page, 'evening').locator('b')).toHaveText('+50');
    await expect(schedule).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(schedule), 'the schedule with a Rest that gives stamina').toEqual([]);
    await hintOf(page, 'evening').scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'rest-stamina-evening');
    await reviewShot360(page, testInfo, 'rest-stamina-evening', hintOf(page, 'evening'));
    // The afternoon becomes a Rest in the draft: it gives what the running part left (74 -> 104), and the evening's then adds nothing.
    await page.getByLabel('afternoon activity').selectOption('rest');
    await expect(hintOf(page, 'afternoon')).toHaveText('Refills stamina to full: +30 (74 → 104). Costs nothing.');
    await expect(hintOf(page, 'evening')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
    await reviewShot(page, testInfo, 'rest-stamina-full');
    await reviewShot360(page, testInfo, 'rest-stamina-full', hintOf(page, 'evening'));
    // On a 360 px phone the longest of the lines wraps inside its card: nothing spills out of it and the page does not scroll sideways.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    await hintOf(page, 'evening').scrollIntoViewIfNeeded();
    expect(await noHorizontalScroll(page), 'no sideways scroll at 360 px').toBe(true);
    expect(await hintOf(page, 'evening').evaluate(line => line.scrollWidth <= line.clientWidth && line.getBoundingClientRect().right <= window.innerWidth), 'the line fits its card at 360 px').toBe(true);
    await page.setViewportSize(size);
    // The hint describes its select, and a change is only a draft: nothing is sent until Save.
    await expect(page.getByLabel('evening activity')).toHaveAccessibleDescription(/Stamina will already be full \(104\)/);
    expect(flow.commands).toEqual([]);
    // Undo puts back the saved day, and its number.
    await undoDay(page).click();
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +50 (54 → 104). Costs nothing.');
    // A Rest in the morning looks to the next morning, after the afternoon's training and the evening's Rest (74 - 20, then full).
    await page.getByLabel('morning activity').selectOption('rest');
    await expect(hintOf(page, 'morning')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
    // The number follows the clock: in the afternoon the evening's Rest comes straight after the running, paid, afternoon (the owner read
    // says the server has processed it).
    await undoDay(page).click();
    flow.state().processedSlotIndex = MORNING_SLOT + 1;
    flow.publish();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), (MORNING_SLOT + 1) * SLOT_MS + 25 * 60_000);
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +30 (74 → 104). Costs nothing.');
    expect(flow.commands).toEqual([]);
  });

  test('uses the costs of an overloaded build, as the boundary does', async ({ page, context }) => {
    // An expedition costs 36 here where the base is 30: 74 - 36 = 38 reaches the evening's Rest (the unloaded build would have 44).
    await openAtMorning(page, context, 74, state => { heavy(state); state.schedule.afternoon = { kind: 'expedition', expeditionId: 'woodland' }; });
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +66 (38 → 104). Costs nothing.');
    // The training of the draft's afternoon costs 24 for this build, not 20.
    await page.getByLabel('afternoon activity').selectOption('training');
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +54 (50 → 104). Costs nothing.');
  });

  test('turns a part the overloaded build cannot afford into a Rest, though the base cost is affordable', async ({ page, context }) => {
    // 34 stamina: the base expedition (30) would leave 4, but this build pays 36, cannot, and rests instead: the evening then adds nothing.
    await openAtMorning(page, context, 34, state => { heavy(state); state.schedule.afternoon = { kind: 'expedition', expeditionId: 'woodland' }; });
    await expect(hintOf(page, 'evening')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
  });

  test('gives no number while a pending build takes effect at or before the Rest', async ({ page, context }) => {
    const { schedule } = await openAtMorning(page, context, 74, pending(EVENING_SLOT));
    await expect(hintOf(page, 'evening')).toHaveText(NO_NUMBER);
    // The other parts keep their own hints.
    await expect(hintOf(page, 'morning')).toHaveText('Practice yard: builds experience. Costs 20 stamina.');
    await expect(schedule).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(schedule), 'the schedule with no number').toEqual([]);
    // A Rest that comes before the build takes effect (the afternoon's) keeps its number; the evening's still has none.
    await page.getByLabel('afternoon activity').selectOption('rest');
    await expect(hintOf(page, 'afternoon')).toHaveText('Refills stamina to full: +30 (74 → 104). Costs nothing.');
    await expect(hintOf(page, 'evening')).toHaveText(NO_NUMBER);
  });

  // The server debits a slot's activity at its boundary, in the same transaction that sets `processedSlotIndex`; the clock moves to the slot at
  // the cutoff, a minute or two earlier. Until the owner read says the slot is processed, the stamina it shows is not the paid one.
  test('gives no number while the slot the clock is in is not processed yet, and the number once the owner read says it is', async ({ page, context }) => {
    const { flow } = await openAtMorning(page, context, 74, undefined, MORNING_SLOT - 1);
    await expect(hintOf(page, 'evening')).toHaveText(NO_NUMBER);
    // The other choices keep their own hints, and a draft Rest has no number either.
    await expect(hintOf(page, 'morning')).toHaveText('Practice yard: builds experience. Costs 20 stamina.');
    await page.getByLabel('afternoon activity').selectOption('rest');
    await expect(hintOf(page, 'afternoon')).toHaveText(NO_NUMBER);
    await page.getByLabel('afternoon activity').selectOption('training');
    // The boundary is processed: the background owner read brings processedSlotIndex (and, in the real world, the paid stamina) and the number comes by itself.
    flow.state().processedSlotIndex = MORNING_SLOT;
    flow.publish();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +50 (54 → 104). Costs nothing.');
    expect(flow.commands).toEqual([]);
  });

  test('gives its number to a Rest that comes before the pending build takes effect', async ({ page, context }) => {
    await openAtMorning(page, context, 74, pending(EVENING_SLOT + 1));
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +50 (54 → 104). Costs nothing.');
  });

  test('says on My gladiator what the running Rest will give, and nothing once it is over', async ({ page, context }, testInfo) => {
    await planningFlow(context, state => {
      state.stamina = { current: 74, maximum: 104 };
      state.currentActivity = { ...state.currentActivity!, kind: 'rest', label: 'Resting in camp', startsAtMs: MORNING_SLOT * SLOT_MS, endsAtMs: (MORNING_SLOT + 1) * SLOT_MS };
    });
    await page.goto('/game/');
    const summary = await openMenu(page, 'My gladiator');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), MORNING);
    const gain = page.getByTestId('rest-gain');
    await expect(gain).toHaveText('Stamina refills to 104 when it ends: +30');
    await expect(gain.locator('b')).toHaveText('+30');
    // It sits in the activity box, under the status line.
    await expect(summary.getByRole('status').filter({ hasText: /^In progress/ })).toBeVisible();
    await expect(summary).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(summary), 'My gladiator with the running Rest').toEqual([]);
    await reviewShot(page, testInfo, 'rest-gain-mygladiator');
    await reviewShot360(page, testInfo, 'rest-gain-mygladiator', gain);
    // Past it (the afternoon, its results settled) the line is gone: past rests show no number.
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), (MORNING_SLOT + 1) * SLOT_MS + 25 * 60_000);
    await expect(page.getByTestId('rest-gain')).toHaveCount(0);
  });

  test('gives no number on My gladiator while a pending build takes effect when the Rest ends', async ({ page, context }) => {
    await planningFlow(context, state => {
      state.stamina = { current: 74, maximum: 104 };
      state.currentActivity = { ...state.currentActivity!, kind: 'rest', label: 'Resting in camp', startsAtMs: MORNING_SLOT * SLOT_MS, endsAtMs: (MORNING_SLOT + 1) * SLOT_MS };
      pending(MORNING_SLOT + 1)(state);
    });
    await page.goto('/game/');
    await openMenu(page, 'My gladiator');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), MORNING);
    await expect(page.getByTestId('rest-gain')).toHaveText('Stamina refills to full when it ends.');
  });

  test('gives no number when the current build\'s costs cannot be derived', async ({ page, context }) => {
    // The equipped weapon is not among the owner's items, so the build does not validate and its overload is not known.
    await openAtMorning(page, context, 74, state => { state.currentBuild = { ...state.currentBuild, equipment: { ...state.currentBuild.equipment, weapon: 'item-that-is-gone' } }; });
    await expect(hintOf(page, 'evening')).toHaveText(NO_NUMBER);
    await expect(hintOf(page, 'morning')).toHaveText('Practice yard: builds experience. Costs 20 stamina.');
  });
});

// Patch 1.6 (spec "Client": the Training line, the generic daily-limit warning, tournament entry and Rest projections): the Schedule words its
// choices with the active rules version that the revision read names (M27's public `rules_version`), never with numbers of its own. The
// live transport answers 'v1' (before the economy switch) unless a test sets 'v2'.
test.describe('the Schedule under the active rules', () => {
  const MORNING_SLOT = 373_248, AFTERNOON_SLOT = MORNING_SLOT + 1;
  const MORNING = MORNING_SLOT * SLOT_MS + 25 * 60_000, AFTERNOON = AFTERNOON_SLOT * SLOT_MS + 25 * 60_000;
  const NO_NUMBER = 'Refills stamina to full. Costs nothing.';
  const V1_TRAINING = 'Practice yard: builds experience. Costs 20 stamina.';
  /** The fixture owner's line (level 1, 10 points): below the cap. */
  const BELOW = trainingHint(trainingRoom(ownerFixture.progression, RULES_V2), RULES_V2.activityStamina.training);
  const FULL = 'Training is full: 94 points, and level 1 allows 14. It gives nothing until level 22. When Training runs, it costs 20 stamina.';
  const WARNING = 'Only two Training activities can run per game day (morning, afternoon and evening). After two, another Training request becomes Rest, '
    + 'costs no Training stamina and refills stamina when it ends. Training at the point cap still uses one of the two activities.';
  const ENTRY = 'Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. '
    + 'If no bracket forms, regular Arena still costs 25 stamina and needs enough stamina.';
  const warning = (page: Page) => page.locator('.planning-form [role="note"]').filter({ hasText: WARNING });
  const savedLine = (page: Page) => page.locator('.schedule-saved');
  /** Opens the Schedule with the clock held at `at`, the server having processed that slot; `before` adjusts the transport before the page loads. */
  async function openHeld(page: Page, context: BrowserContext, at: number, setup: (state: OwnerState) => void, rulesVersion: string,
    before?: (flow: Awaited<ReturnType<typeof planningFlow>>) => void) {
    const flow = await planningFlow(context, setup, { rulesVersion });
    flow.state().processedSlotIndex = Math.floor(at / SLOT_MS);
    before?.(flow);
    await page.goto('/game/');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    const schedule = await openMenu(page, 'Schedule');
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), at);
    return { flow, schedule };
  }

  test('saves Wolf Den in the v2 afternoon and keeps the other slots dungeon-free', async ({ page, context }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === 'desktop' ? { width: 1440, height: 900 } : { width: 360, height: 740 });
    const { flow, schedule } = await openHeld(page, context, MORNING, state => { state.progression.level = 3; }, 'v2');
    const morning = schedule.getByLabel('morning activity');
    const afternoon = schedule.getByLabel('afternoon activity');
    const evening = schedule.getByLabel('evening activity');
    await expect(morning.locator('option[value^="dungeon:"]')).toHaveCount(0);
    await expect(evening.locator('option[value^="dungeon:"]')).toHaveCount(0);
    expect(await schedule.getByText('Dungeons run in the afternoon only.', { exact: true }).count()).toBeGreaterThan(0);
    await afternoon.selectOption('dungeon:wolf-den');
    await expect(hintOf(page, 'afternoon')).toHaveText('3 rooms, then the boss. Players group first. Eligible bots and hired fighters fill open seats. Costs 40 base stamina.');
    expect(await noHorizontalScroll(page)).toBe(true);
    await reviewShot(page, testInfo, 'dungeon-schedule');
    await saveDay(page).click();
    await expect(savedLine(page)).toContainText('Saved.');
    const [command] = flow.commands;
    expect(command.kind).toBe('edit-day-schedule');
    if (command.kind !== 'edit-day-schedule') throw new Error('Expected a schedule command');
    expect(command.day.afternoon).toEqual({ kind: 'dungeon', dungeonId: 'wolf-den' });
    await expect(afternoon).toHaveValue('dungeon:wolf-den');
    await expect(saveDay(page)).toBeDisabled();
  });

  test('says how far the point cap lets Training go, and warns before Save without blocking it', async ({ page, context }, testInfo) => {
    const flow = await planningFlow(context, undefined, { rulesVersion: 'v2' });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    expect(BELOW).toBe('Practice yard: +1 attribute point, up to 14 at level 1 (you have 10). When Training runs, it costs 20 stamina.');
    await expect(hintOf(page, 'morning')).toHaveText(BELOW);
    // The saved day (training, expedition, rest) holds a Training: the warning shows before anything is sent, describes Save, and Save
    // stays a plain Save (no dialog, no error styling).
    await expect(warning(page)).toBeVisible();
    await expect(warning(page)).not.toHaveClass(/form-error/);
    await expect(saveDay(page)).toHaveAccessibleDescription(/^Only two Training activities can run per game day/);
    // A three-Training draft: still warned, Save is enabled and saves the whole day as one command, accepted as planned.
    await page.getByLabel('afternoon activity').selectOption('training');
    await page.getByLabel('evening activity').selectOption('training');
    await expect(warning(page)).toBeVisible();
    await expect(saveDay(page)).toBeEnabled();
    await expect(hintOf(page, 'evening')).toHaveText(BELOW);
    await expect(schedule).toHaveCSS('opacity', '1'); // a phone's sheet rises in: its contrast is read once it has
    expect(await contrastIssues(schedule), 'the schedule with the daily-limit warning').toEqual([]);
    await warning(page).scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'economy-training-warning');
    await reviewShot360(page, testInfo, 'economy-training-warning', warning(page));
    expect(flow.commands).toEqual([]);
    // The Schedule's own sheet is the one dialog open; Save opens no confirmation over it.
    const dialogs = await page.getByRole('dialog').count();
    await saveDay(page).click();
    await expect(savedLine(page)).toContainText('Saved.');
    await expect(page.getByRole('dialog')).toHaveCount(dialogs);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(flow.commands.map(command => command.kind === 'edit-day-schedule' ? command.day : null))
      .toEqual([{ morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'training' } }]);
    // A mid-day replan with one Training: the warning stays (the earlier Training of the day is not known here), and Save still saves.
    await page.getByLabel('morning activity').selectOption('rest');
    await page.getByLabel('afternoon activity').selectOption('expedition:woodland');
    await expect(warning(page)).toBeVisible();
    await expect(saveDay(page)).toHaveAccessibleDescription(/^Only two Training activities can run per game day/);
    await saveDay(page).click();
    await expect(savedLine(page)).toContainText('Saved.');
    expect(flow.commands).toHaveLength(2);
    // A day with no Training has no warning, and Save is described by its own note only.
    await page.getByLabel('evening activity').selectOption('rest');
    await expect(warning(page)).toHaveCount(0);
    await expect(saveDay(page)).toHaveAccessibleDescription('One save for the whole day: all three parts are saved together, or none is.');
  });

  test('says Training is full at the cap, and the line and the warning wrap at 360 × 740 with no sideways scroll', async ({ page, context }, testInfo) => {
    await planningFlow(context, state => { state.progression.earnedAttributePoints = 94; state.progression.unspentAttributePoints = 84; }, { rulesVersion: 'v2' });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await expect(hintOf(page, 'morning')).toHaveText(FULL);
    await hintOf(page, 'morning').scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'economy-training-full');
    await reviewShot360(page, testInfo, 'economy-training-full', hintOf(page, 'morning'));
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    for (const line of [hintOf(page, 'morning'), warning(page)]) {
      await line.scrollIntoViewIfNeeded();
      expect(await noHorizontalScroll(page), 'no sideways scroll at 360 px').toBe(true);
      expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth), 'the line fits at 360 px').toBe(true);
      // It wraps: more than two lines of text.
      expect(await line.evaluate(el => el.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(el).lineHeight)), 'the line wraps').toBe(true);
    }
    await page.setViewportSize(size);
  });

  test('keeps every v1 line on a live world still on rules v1', async ({ page, context }) => {
    await storeClock(context, '24');
    await planningFlow(context, undefined, { rulesVersion: 'v1' });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await expect(hintOf(page, 'morning')).toHaveText(V1_TRAINING);
    await expect(schedule.getByText('Only two Training activities')).toHaveCount(0);
    await expect(saveDay(page)).not.toHaveAccessibleDescription(/Only two Training/);
    await page.getByLabel('evening activity').selectOption('arena');
    await expect(hintOf(page, 'evening')).toHaveText('Bout revealed at minute 60, rewards at 80. Wed and Sat 18:40 UTC: the tournament. Costs 25 stamina.');
  });

  test('says tournament entry is free under v2, while regular Arena keeps its cost', async ({ page, context }, testInfo) => {
    await storeClock(context, '24');
    await planningFlow(context, undefined, { rulesVersion: 'v2' });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await page.getByLabel('evening activity').selectOption('arena');
    await expect(hintOf(page, 'evening')).toHaveText(`Bout revealed at minute 60, rewards at 80. Costs 25 stamina. Wed and Sat 18:40 UTC: the tournament. ${ENTRY}`);
    await expect(page.getByLabel('evening activity')).toHaveAccessibleDescription(/Tournament entry costs 0 stamina\./);
    await hintOf(page, 'evening').scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'economy-arena-entry');
    await reviewShot360(page, testInfo, 'economy-arena-entry', hintOf(page, 'evening'));
  });

  test('follows the rules version of the revision read alone: the same revision, no actor reload', async ({ page, context }) => {
    const flow = await planningFlow(context, undefined, { rulesVersion: 'v1' });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await expect(hintOf(page, 'morning')).toHaveText(V1_TRAINING);
    const actorReads = flow.publicReads.count('world_actor_reads');
    // The operator's switch: the next revision read names v2, with the world's revision unchanged.
    flow.publicReads.setRulesVersion('v2');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText(BELOW);
    await expect(warning(page)).toBeVisible();
    expect(flow.publicReads.count('world_actor_reads')).toBe(actorReads);
    // A read that names no version (a malformed row) words everything as v1 again.
    flow.publicReads.setRulesVersion(null);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText(V1_TRAINING);
    await expect(warning(page)).toHaveCount(0);
  });

  // Task 8 review minor: the switch lands while the player has an unsaved draft. The draft is the player's: nothing in it changes, it stays
  // unsaved, the v2 warning appears for its Training, and Save sends the edited day.
  test('keeps an edited draft across the rules version flip: the selects, Unsaved changes, the warning, and Save sends the edited day', async ({ page, context }) => {
    const flow = await planningFlow(context, undefined, { rulesVersion: 'v1' });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await page.getByLabel('afternoon activity').selectOption('training');
    await page.getByLabel('evening activity').selectOption('arena');
    await expect(schedule.getByText('Unsaved changes: afternoon, evening.')).toBeVisible();
    await expect(hintOf(page, 'afternoon')).toHaveText(V1_TRAINING);
    await expect(warning(page)).toHaveCount(0);
    const actorReads = flow.publicReads.count('world_actor_reads');
    flow.publicReads.setRulesVersion('v2');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(warning(page)).toBeVisible();
    await expect(hintOf(page, 'afternoon')).toHaveText(BELOW);
    await expect(hintOf(page, 'evening')).toContainText(ENTRY);
    await expect(page.getByLabel('morning activity')).toHaveValue('training');
    await expect(page.getByLabel('afternoon activity')).toHaveValue('training');
    await expect(page.getByLabel('evening activity')).toHaveValue('arena');
    await expect(schedule.getByText('Unsaved changes: afternoon, evening.')).toBeVisible();
    await expect(saveDay(page)).toBeEnabled();
    await expect(saveDay(page)).toHaveAccessibleDescription(/^Only two Training activities can run per game day/);
    expect(flow.publicReads.count('world_actor_reads')).toBe(actorReads);
    expect(flow.commands).toEqual([]);
    await saveDay(page).click();
    await expect(savedLine(page)).toContainText('Saved.');
    expect(flow.commands.map(command => command.kind === 'edit-day-schedule' ? command.day : null))
      .toEqual([{ morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'arena' } }]);
  });

  test("gives no number for a Rest that depends on the day's earlier Training, which the Schedule cannot know", async ({ page, context }, testInfo) => {
    // The afternoon's Training runs (60 of 104 left); the player plans the morning and the afternoon as Rests and the evening as Training.
    // The owner's activities read, which tells how the day's morning settled (Patch 2.0), fails, so the morning is unknown. Under v1 the
    // next morning's Rest finds 60 - 20; under v2 the evening may be the day's third Training (a Rest that refills) or not.
    const { flow } = await openHeld(page, context, AFTERNOON, state => {
      state.stamina = { current: 60, maximum: 104 };
      state.schedule = { morning: { kind: 'rest' }, afternoon: { kind: 'rest' }, evening: { kind: 'training' } };
      state.currentActivity = { ...state.currentActivity!, kind: 'training', startsAtMs: AFTERNOON_SLOT * SLOT_MS, endsAtMs: (AFTERNOON_SLOT + 1) * SLOT_MS };
    }, 'v2', flow => flow.publicReads.fail('activities'));
    await expect(hintOf(page, 'morning')).toHaveText(NO_NUMBER);
    await expect(hintOf(page, 'morning').locator('b')).toHaveCount(0);
    // The next afternoon's Rest comes after the next morning's, which refills either way: its number is known.
    await expect(hintOf(page, 'afternoon')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
    await expect(hintOf(page, 'evening')).toHaveText(BELOW);
    await hintOf(page, 'morning').scrollIntoViewIfNeeded();
    await reviewShot(page, testInfo, 'economy-rest-unknown');
    await reviewShot360(page, testInfo, 'economy-rest-unknown', hintOf(page, 'morning'));
    // On rules v1 the same day has its number.
    flow.publicReads.setRulesVersion('v1');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText('Refills stamina to full: +64 (40 → 104). Costs nothing.');
    // Back on v2 the number goes again while the morning is unknown.
    flow.publicReads.setRulesVersion('v2');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText(NO_NUMBER);
    // Once the read answers, the morning is known and the number comes back. A morning settled without Training leaves the evening the
    // day's second Training: 60 - 20 before the next morning's Rest.
    flow.publicReads.fail('activities', false);
    flow.publish();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText('Refills stamina to full: +64 (40 → 104). Costs nothing.');
    // A morning settled as Training makes the evening's the day's third, a Rest that refills: the next morning's Rest adds nothing.
    flow.publicReads.setOwner(flow.state());
    flow.publicReads.setNotifications([{ summary: { activityId: randomUUID(), resolvedKind: 'training', result: 'completed', success: true,
      rewards: { money: 0, renown: 0, xp: 0, attributePoints: 1, items: [], overflowMoney: 0 }, receiptId: randomUUID(),
      settledAtMs: AFTERNOON_SLOT * SLOT_MS, replayExpiry: { state: 'expired' } } }]);
    flow.publish();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(hintOf(page, 'morning')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
    expect(flow.commands).toEqual([]);
  });

  test("keeps the Rest number under v2 when the day's Training so far is the running morning", async ({ page, context }) => {
    // The morning's Training runs and is the day's first; the afternoon's is the second and runs: 74 - 20 before the evening's Rest.
    await openHeld(page, context, MORNING, state => {
      state.stamina = { current: 74, maximum: 104 };
      state.schedule = { morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'rest' } };
      state.currentActivity = { ...state.currentActivity!, kind: 'training', startsAtMs: MORNING_SLOT * SLOT_MS, endsAtMs: (MORNING_SLOT + 1) * SLOT_MS };
    }, 'v2');
    await expect(hintOf(page, 'evening')).toHaveText('Refills stamina to full: +50 (54 → 104). Costs nothing.');
    // A third Training in the evening would be a Rest: the next morning's Rest then adds nothing (v1 would claim +70).
    await page.getByLabel('morning activity').selectOption('rest');
    await page.getByLabel('evening activity').selectOption('training');
    await expect(hintOf(page, 'morning')).toHaveText('Stamina will already be full (104): this rest adds nothing. Costs nothing.');
  });

  test('says on My gladiator what the running Rest gives under v2, whatever the saved day holds', async ({ page, context }) => {
    await planningFlow(context, state => {
      state.stamina = { current: 74, maximum: 104 };
      state.schedule = { morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'training' } };
      state.currentActivity = { ...state.currentActivity!, kind: 'rest', label: 'Resting in camp', startsAtMs: MORNING_SLOT * SLOT_MS, endsAtMs: (MORNING_SLOT + 1) * SLOT_MS };
    }, { rulesVersion: 'v2' });
    await page.goto('/game/');
    await openMenu(page, 'My gladiator');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), MORNING);
    await expect(page.getByTestId('rest-gain')).toHaveText('Stamina refills to 104 when it ends: +30');
  });
});

test('saves the whole day with one button as one command, and Undo restores the saved day', async ({ page, context }, testInfo) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  // One Save for the day: no per-part buttons, and nothing to save or undo yet.
  await expect(schedule.getByRole('button', { name: /^Save (morning|afternoon|evening)$/ })).toHaveCount(0);
  await expect(saveDay(page)).toBeDisabled();
  await expect(undoDay(page)).toBeDisabled();
  await expect(schedule.getByText(/^Unsaved changes/)).toHaveCount(0);
  // Edits are a draft: nothing is sent, and the parts that differ are named.
  await page.getByLabel('morning activity').selectOption('rest');
  await page.getByLabel('evening activity').selectOption('arena');
  await expect(schedule.getByText('Unsaved changes: morning, evening.')).toBeVisible();
  await expect(saveDay(page)).toBeEnabled();
  await expect(undoDay(page)).toBeEnabled();
  // The running notice, the badge, the unsaved line and the enabled buttons all meet the contrast minimums.
  // Measure the settled panel, as the other contrast cases do; entry animates its opacity for 160 ms.
  await expect(schedule).toHaveCSS('opacity', '1');
  expect(await contrastIssues(schedule), 'the schedule with unsaved changes').toEqual([]);
  expect(flow.commands).toEqual([]);
  // Undo puts back the saved day.
  await undoDay(page).click();
  await expect(page.getByLabel('morning activity')).toHaveValue('training');
  await expect(page.getByLabel('afternoon activity')).toHaveValue('expedition:woodland');
  await expect(page.getByLabel('evening activity')).toHaveValue('rest');
  await expect(saveDay(page)).toBeDisabled();
  await expect(undoDay(page)).toBeDisabled();
  await expect(schedule.getByText(/^Unsaved changes/)).toHaveCount(0);
  // Edit again and save once: one command carries the whole day (the unchanged afternoon too).
  await page.getByLabel('morning activity').selectOption('rest');
  await page.getByLabel('evening activity').selectOption('arena');
  await saveDay(page).click();
  const saved = page.getByRole('status').filter({ hasText: /^Saved\./ });
  await expect(saved).toHaveText(/^Saved\. Morning: Rest from .+\. Evening: Arena from .+\.$/);
  // The part that did not change is not named.
  await expect(saved).not.toContainText('Afternoon');
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'edit-day-schedule', expectedVersion: 1,
    day: { morning: { kind: 'rest' }, afternoon: { kind: 'expedition', expeditionId: 'woodland' }, evening: { kind: 'arena' } } });
  expect(flow.commands[0]).not.toHaveProperty('phase');
  // The saved day is now the saved plan: nothing left to save.
  await expect(saveDay(page)).toBeDisabled();
  await expect(undoDay(page)).toBeDisabled();
  expect(await contrastIssues(schedule), 'the schedule with the saved line').toEqual([]);
  await expect(page.getByLabel('morning activity')).toHaveValue('rest');
  await expect(page.getByLabel('afternoon activity').locator('option[value="expedition:mountain"]')).toBeDisabled();
  await reviewShot360(page, testInfo, 'planning-schedule-saved', saved);
});

test('retries processing with the same operation id', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('morning activity').selectOption('rest');
  flow.processing(true);
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('processing');
  // The draft stays as it was, ready to save again; nothing is marked as the player's mistake.
  await expect(page.getByLabel('morning activity')).toHaveValue('rest');
  await expect(page.getByLabel('morning activity')).not.toHaveAttribute('aria-invalid', 'true');
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('processing');
  flow.processing(false);
  await saveDay(page).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved\. Morning: Rest from / })).toBeVisible();
  expect(flow.commands).toHaveLength(3);
  expect(flow.commands[0]).toEqual(flow.commands[1]);
  expect(flow.commands[0]).toEqual(flow.commands[2]);
});

test('an edit after a refused save sends a new operation, not the refused one', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('evening activity').selectOption('arena');
  flow.processing(true);
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('processing');
  await page.getByLabel('evening activity').selectOption('training');
  // Editing clears the refusal and starts a new request.
  await expect(schedule.getByRole('alert')).toHaveCount(0);
  flow.processing(false);
  await saveDay(page).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved\. Evening: Training from / })).toBeVisible();
  expect(flow.commands).toHaveLength(2);
  expect(flow.commands[0].operationId).not.toBe(flow.commands[1].operationId);
  expect(flow.commands[0]).toMatchObject({ kind: 'edit-day-schedule', day: { evening: { kind: 'arena' } } });
  expect(flow.commands[1]).toMatchObject({ kind: 'edit-day-schedule', expectedVersion: 1, day: { evening: { kind: 'training' } } });
});

test('retries an unknown outcome as the same request and gets the stored answer', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('evening activity').selectOption('arena');
  // The server applied the day, but the answer was lost: the panel does not know, and says so.
  flow.loseNext();
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('could not be confirmed');
  await expect(page.getByLabel('evening activity')).toHaveValue('arena');
  await saveDay(page).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved\. Evening: Arena from / })).toBeVisible();
  expect(flow.commands).toHaveLength(2);
  expect(flow.commands[0]).toEqual(flow.commands[1]);
});

test('clears an unknown-outcome alert when the saved schedule arrives in the background', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('evening activity').selectOption('arena');
  flow.loseNext();
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('could not be confirmed');
  await expect(saveDay(page)).toBeEnabled();
  // The accepted day is found by the background revision/owner read, not by resending the command.
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(saveDay(page)).toBeDisabled();
  await expect(undoDay(page)).toBeDisabled();
  await expect(page.getByLabel('evening activity')).toHaveValue('arena');
  await expect(schedule.getByRole('alert')).toHaveCount(0);
  expect(flow.commands).toHaveLength(1);
});

test('keeps a new success line but clears it when another schedule version arrives', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('morning activity').selectOption('rest');
  await saveDay(page).click();
  await expect(schedule.getByRole('status').filter({ hasText: /^Saved\. Morning: Rest from / })).toBeVisible();
  flow.state().scheduleVersion++;
  flow.state().schedule.morning = { kind: 'training' };
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByLabel('morning activity')).toHaveValue('training');
  await expect(saveDay(page)).toBeDisabled();
  await expect(undoDay(page)).toBeDisabled();
  await expect(schedule.locator('.schedule-saved')).toHaveCount(0);
});

test('loads the latest schedule after a conflict and saves nothing over it', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('morning activity').selectOption('rest');
  flow.scheduleConflictNext();
  await saveDay(page).click();
  await expect(schedule.getByRole('alert')).toContainText('Your schedule changed');
  // The latest saved plan is loaded: the draft is replaced (the afternoon is what the other session saved), and nothing is left to save.
  await expect(page.getByLabel('morning activity')).toHaveValue('training');
  await expect(page.getByLabel('afternoon activity')).toHaveValue('rest');
  await expect(saveDay(page)).toBeDisabled();
  await expect(schedule.getByRole('alert')).toContainText('Your schedule changed');
  await page.getByLabel('morning activity').selectOption('rest');
  await saveDay(page).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved\. Morning: Rest from / })).toBeVisible();
  expect(flow.commands).toHaveLength(2);
  expect(flow.commands[1]).toMatchObject({ kind: 'edit-day-schedule', expectedVersion: 2, day: { morning: { kind: 'rest' }, afternoon: { kind: 'rest' } } });
  expect(flow.commands[1].operationId).not.toBe(flow.commands[0].operationId);
});

test('clears a previous conflict explanation on a later background schedule refresh', async ({ page, context }) => {
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('morning activity').selectOption('rest');
  flow.scheduleConflictNext();
  await saveDay(page).click();
  await expect(saveDay(page)).toBeDisabled();
  await expect(schedule.getByRole('alert')).toContainText('Your schedule changed');
  flow.state().scheduleVersion++;
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(schedule.getByRole('alert')).toHaveCount(0);
});

test('clears a conflict after its reload returns a version already loaded in the background', async ({ page, context }) => {
  const flow = await planningFlow(context);
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'edit-day-schedule') return route.fallback();
    await reply;
    return route.fulfill({ status: 409, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'conflict' }) });
  });
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  await page.getByLabel('morning activity').selectOption('rest');
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/game-command') && request.postDataJSON().kind === 'edit-day-schedule');
  await saveDay(page).click();
  await sent;
  try {
    // Another session's v2 arrives while the v1 command is still awaiting its conflict response.
    flow.state().scheduleVersion++;
    flow.state().schedule.afternoon = { kind: 'rest' };
    flow.publish();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByLabel('afternoon activity')).toHaveValue('rest');
    await expect(page.getByLabel('morning activity')).toHaveValue('training');
  } finally { release(); }
  await expect(schedule.getByRole('alert')).toContainText('Your schedule changed');
  await expect(saveDay(page)).toBeDisabled();
  // The conflict refresh returned that same v2; v3 must still clear its old explanation.
  flow.state().scheduleVersion++;
  flow.publish();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(schedule.getByRole('alert')).toHaveCount(0);
});

test('keeps the keyboard focus on the page after Save and after Undo', async ({ page, context }) => {
  await watchFocus(page);
  await planningFlow(context);
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  // By keyboard: change the morning (Down on the closed select), Tab through the other two selects to Save, and press it.
  const morning = page.getByLabel('morning activity');
  await morning.focus();
  await page.keyboard.press('ArrowDown');
  await expect(morning).toHaveValue('rest');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(saveDay(page)).toBeFocused();
  await page.keyboard.press('Enter');
  // The saved line takes the focus the disabled Save button loses.
  const saved = page.getByRole('status').filter({ hasText: /^Saved\./ });
  await expect(saved).toBeFocused();
  // Undo by keyboard: the button disables itself, and the focus must not be left on <body>.
  await morning.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(undoDay(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(undoDay(page)).toBeDisabled();
  // The first changed part (the morning) takes the focus the disabled Undo button loses.
  await expect(morning).toBeFocused();
  expect(await focusedElement(page)).not.toBe('body');
  expect(await focusDrops(page)).toEqual([]);
});

// Chrome drops the focus of a control that has become disabled at its next frame, after the page's DOM-change checks have
// run, so nothing put it back until the save settled: a keyboard player was on <body> for the whole save (the release
// gate's flake, seen when a check landed in that window). Here the reply waits, and a long task holds the page as the
// saved line appears, so a frame is drawn before any later work.
test('keeps the keyboard focus on Save while the day is sent, and hands it straight to the saved line', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await planningFlow(context);
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'edit-day-schedule') return route.fallback();
    await reply;
    return route.fallback();
  });
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  const morning = page.getByLabel('morning activity');
  await morning.focus();
  await page.keyboard.press('ArrowDown');
  await expect(morning).toHaveValue('rest');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab');
  await expect(saveDay(page)).toBeFocused();
  // Every moment the focus falls to <body> from here, even one the page moves on from, and the long task.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __toBody: string[] }).__toBody = seen;
    document.addEventListener('focusout', event => {
      if (!event.relatedTarget && document.hasFocus()) seen.push((event.target as Element).textContent?.trim().slice(0, 40) ?? '');
    }, true);
    new MutationObserver(records => {
      if (!records.some(r => [...r.addedNodes].some(n => n instanceof Element && n.matches('[role="status"]') && !!n.closest('.planning-form')))) return;
      const until = performance.now() + 150;
      while (performance.now() < until) { /* a loaded host */ }
    }).observe(document.body, { subtree: true, childList: true });
  });
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/game-command') && request.postDataJSON().kind === 'edit-day-schedule');
  await page.keyboard.press('Enter');
  await sent;
  try {
    // Frames later, Save still has the focus, unavailable while it is sent; pressing it again sends nothing, and a change
    // elsewhere on the page (a script added to <head>) finds the focus in place.
    await frames();
    await expect(saveDay(page)).toBeFocused();
    await expect(saveDay(page)).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await page.evaluate(() => { document.head.append(document.createElement('script')); });
    await frames();
    await expect(saveDay(page)).toBeFocused();
  } finally { release(); }
  await expect(page.getByRole('status').filter({ hasText: /^Saved\./ })).toBeFocused();
  await expect(saveDay(page)).toBeDisabled();
  expect(flow.commands.filter(command => command.kind === 'edit-day-schedule')).toHaveLength(1);
  expect(await page.evaluate(() => (window as unknown as { __toBody: string[] }).__toBody)).toEqual([]);
  expect(await focusDrops(page)).toEqual([]);
});

test('keeps the keyboard focus on Save after a refused save, with the reason marked as where it goes next', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await planningFlow(context);
  await page.goto('/game/');
  const schedule = await openMenu(page, 'Schedule');
  const morning = page.getByLabel('morning activity');
  await morning.focus();
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab');
  await expect(saveDay(page)).toBeFocused();
  flow.processing(true);
  await page.keyboard.press('Enter');
  const reason = schedule.getByRole('alert');
  await expect(reason).toContainText('processing');
  // The draft is still unsaved, so Save is usable again and keeps the focus; the reason is where a later loss would go.
  await expect(saveDay(page)).toBeEnabled();
  await expect(saveDay(page)).toBeFocused();
  await expect(reason).toHaveAttribute('data-focus-target', '');
  expect(await focusDrops(page)).toEqual([]);
});

test('does not move focus to the first changed select after pointer Undo', async ({ page, context }) => {
  await planningFlow(context);
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  const morning = page.getByLabel('morning activity');
  await morning.selectOption('rest');
  await undoDay(page).click();
  await expect(morning).toHaveValue('training');
  await expect(undoDay(page)).toBeDisabled();
  await expect(saveDay(page)).toBeDisabled();
  await expect(morning).not.toBeFocused();
});

test('re-estimates the next start after a boundary passes while the panel stays open', async ({ page, context }) => {
  await planningFlow(context);
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  const starts = page.locator('.planning-form p').filter({ hasText: /^Estimated next start:/ });
  await expect(starts).toHaveCount(3);
  // The shared clock has its server time from the first revision read.
  await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
  const before = await starts.allTextContents();
  // One slot (80 minutes) later, with the panel still open: the phase that has just started moves to its next
  // occurrence, and no estimate is in the past. Written apart from the panel: slot n is phase n mod 3.
  const later = await page.evaluate(() => { const clock = window.__cloudiatorShell!.clock; const t = clock.now() + 80 * 60_000; clock.freeze(t); return t; });
  const slot = Math.floor(later / 4_800_000);
  const next = [0, 1, 2].map(phase => (slot + ((phase - (slot % 3) + 3) % 3 || 3)) * 4_800_000);
  for (const ms of next) expect(ms).toBeGreaterThan(later);
  const expected = await Promise.all(next.map(async ms => `Estimated next start: ${await slotTime(page, ms, later)}`));
  await expect(starts).toHaveText(expected);
  expect(expected).not.toEqual(before);
});

// Task 23.10: the wording follows the display clock past midnight. The zone is held, so the expected texts are written out.
test.describe('estimated starts around local midnight', () => {
  test.use({ timezoneId: 'America/New_York', locale: 'en-US' });

  test('says tomorrow for a start after midnight, and the time alone once the clock is past it', async ({ page, context }, testInfo) => {
    await planningFlow(context);
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    const starts = page.locator('.planning-form p').filter({ hasText: /^Estimated next start:/ });
    await expect(starts).toHaveCount(3);
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    // (The time's own spaces are no-break spaces; the expected texts below are written with ordinary ones.)
    const times = async () => (await starts.allTextContents()).map(text => text.replace('Estimated next start: ', '').replace(/\xA0/g, ' ')).sort();
    // 22:00 on 14 July 2026 in New York (02:00 UTC): the next three boundaries (80 minutes apart) are 22:40, midnight and 01:20.
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), Date.UTC(2026, 6, 15, 2, 0));
    await expect.poll(times).toEqual(['10:40 PM', 'tomorrow 12:00 AM', 'tomorrow 1:20 AM'].sort());
    for (const index of [0, 1, 2]) await expectTimeOnOneLine(page, starts.nth(index), `estimated start ${index + 1}`);
    await reviewShot360(page, testInfo, 'planning-schedule-tomorrow', starts.first());
    // Half past midnight: all three are on the same local day as the clock now, so the time alone.
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), Date.UTC(2026, 6, 15, 4, 30));
    await expect.poll(times).toEqual(['1:20 AM', '2:40 AM', '4:00 AM']);
  });
});

// Launch feedback: the part running now says so, when it ends and that a change to it waits for its next occurrence. The zone is held, so
// the expected texts are written out. Slot n is phase n mod 3 and UTC midnight is a slot boundary: 01:20 UTC is an afternoon's start.
test.describe('the running part of the day', () => {
  test.use({ timezoneId: 'America/New_York', locale: 'en-US' });
  /** 10:00 PM on 14 July in New York (02:00 UTC on the 15th): the afternoon (01:20-02:40 UTC) is running. */
  const AFTERNOON_RUNNING = Date.UTC(2026, 6, 15, 2, 0);
  const card = (page: Page, phase: string) => page.locator('.schedule-slot').filter({ has: page.getByRole('heading', { name: phase, exact: true }) });

  test('shows the running part, when it ends and when a change starts, and follows the clock to the next part', async ({ page, context }, testInfo) => {
    await planningFlow(context);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), AFTERNOON_RUNNING);
    const notice = schedule.getByRole('note');
    await expect(notice).toHaveText('Afternoon is running now (ends 10:40 PM). A change to the afternoon starts with the next afternoon, tomorrow 1:20 AM.');
    await expectTimeOnOneLine(page, notice, 'the running part\'s notice');
    // Only the running part wears the badge.
    await expect(schedule.getByText('Running now', { exact: true })).toHaveCount(1);
    await expect(card(page, 'afternoon').getByText('Running now', { exact: true })).toBeVisible();
    await expect(card(page, 'morning').getByText('Running now')).toHaveCount(0);
    await reviewShot360(page, testInfo, 'planning-schedule-running', notice);
    // 80 minutes on, the evening is running: the notice and the badge follow the clock.
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), AFTERNOON_RUNNING + SLOT_MS);
    await expect(notice).toHaveText('Evening is running now (ends tomorrow 12:00 AM). A change to the evening starts with the next evening, tomorrow 2:40 AM.');
    await expect(schedule.getByText('Running now', { exact: true })).toHaveCount(1);
    await expect(card(page, 'evening').getByText('Running now', { exact: true })).toBeVisible();
    await expect(card(page, 'afternoon').getByText('Running now')).toHaveCount(0);
  });

  test('names a change to the running part in the saved line, after the running part', async ({ page, context }, testInfo) => {
    const flow = await planningFlow(context);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), AFTERNOON_RUNNING);
    flow.receivedAt(AFTERNOON_RUNNING);
    await page.getByLabel('morning activity').selectOption('rest');
    await page.getByLabel('afternoon activity').selectOption('training');
    await saveDay(page).click();
    // The morning starts with the next morning (04:00 UTC, midnight in New York); the running afternoon's change starts with the one after it (05:20 UTC).
    const saved = schedule.getByRole('status').filter({ hasText: /^Saved\./ });
    await expect(saved).toHaveText('Saved. Morning: Rest from tomorrow 12:00 AM. Afternoon: Training from tomorrow 1:20 AM, after the running afternoon.');
    await expectTimeOnOneLine(page, saved, 'the saved line\'s first time');
    await reviewShot360(page, testInfo, 'planning-schedule-saved-running', saved);
    expect(flow.commands).toHaveLength(1);
  });
});

// ---- Patch 1.9.2: Spend points (Avi, 2026-11-20, "Hotfix 1.9.2 + shortcut") -------------------------------------------------------
// Points are spent in Plan a build, at the foot of Worn equipment, and Attributes and stats said nothing of them (logs/p191-attr-check-20261120).
// Now it says how many wait, with Spend points ›, which opens Plan a build (its own section since 2.0.4 part 3): the heading at the top of the
// menu, with the focus.

/** A level-12 Berserker as production has them: 58 points earned, 10 spent, 48 waiting. */
const waiting = (state: OwnerState) => {
  state.currentBuild = { ...state.currentBuild, classId: 'berserker', allocations: { strength: 5, agility: 1, vitality: 2, endurance: 1, precision: 1 } };
  state.progression = { ...state.progression, level: 12, earnedAttributePoints: 58, unspentAttributePoints: 48 };
};
const hotfixShots = process.env.TASK_SHOTS;

test('Attributes and stats says the points waiting; Spend points › opens Plan a build, whose heading takes the focus (1.9.2)', async ({ page, context }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  await page.setViewportSize(phone ? { width: 360, height: 780 } : { width: 1280, height: 720 });
  const flow = await planningFlow(context, waiting);
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'My gladiator'), 'Attributes and stats');
  const spend = menu.getByRole('button', { name: 'Spend points', exact: true });
  await expect(menu.getByTestId('points-to-spend')).toHaveText('48 points to spend');
  await expect(spend).toHaveText('Spend points ›');
  await expect(spend).toHaveAccessibleDescription('48 points to spend');
  await expect(spend).toBeInViewport();
  // A phone's 44 px target; nothing clipped or sideways at 360 px.
  if (phone) expect((await spend.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await contrastIssues(menu.getByTestId('points-to-spend').locator('..'))).toEqual([]);
  if (hotfixShots) await page.screenshot({ path: `${hotfixShots}/${phone ? 'phone-360x780' : 'desktop-1280x720'}-attributes-points-to-spend.png` });
  await spend.click();
  await expect(shownSection(menu)).toHaveText('Plan a build');
  const heading = menu.locator('[data-plan-heading]');
  await expect(heading).toBeFocused();
  // The heading sits at the top of the part of the menu that scrolls, in view; the points under it.
  const body = (await menu.getByTestId('menu-body').boundingBox())!, top = (await heading.boundingBox())!;
  expect(top.y).toBeGreaterThanOrEqual(body.y - 1);
  expect(top.y).toBeLessThan(body.y + 40);
  await expect(menu.locator('.build-counter')).toHaveText('48 of 58 left');
  if (hotfixShots) await page.screenshot({ path: `${hotfixShots}/${phone ? 'phone-360x780' : 'desktop-1280x720'}-spend-points-plan-a-build.png` });
  // Tab goes on into the form (the stance), as from any heading.
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Stance', { exact: true })).toBeFocused();
  // Spending them all (Suggested, Queue build) leaves none to spend: the line goes, though the server's count waits for the boundary.
  await menu.getByRole('button', { name: 'Suggested for Berserker', exact: true }).click();
  await menu.getByRole('button', { name: 'Queue build', exact: true }).click();
  await expect(menu.getByRole('heading', { name: 'Pending build', exact: true })).toBeVisible();
  expect(flow.commands).toEqual([expect.objectContaining({ kind: 'queue-build' })]);
  await openSection(menu, 'Attributes and stats');
  await expect(menu.getByTestId('points-to-spend')).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Spend points', exact: true })).toHaveCount(0);
  // 2.0.3: the row stays, as Plan a build ›.
  await expect(menu.getByRole('button', { name: 'Plan a build', exact: true })).toBeVisible();
});

// 2.0.3 Quicker buttons (Avi, 2026-12-04, idea 153; approved mockup 2026-12-11): Attributes and stats always has a button to the planner.
test('Attributes and stats always offers Plan a build ›, which opens Plan a build with the focus (2.0.3)', async ({ page, context }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  await page.setViewportSize(phone ? { width: 360, height: 780 } : { width: 1280, height: 720 });
  await planningFlow(context);
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'My gladiator'), 'Attributes and stats');
  await expect(menu.getByTestId('change-points')).toHaveText('Change where your points go');
  await expect(menu.getByTestId('points-to-spend')).toHaveCount(0);
  const plan = menu.getByRole('button', { name: 'Plan a build', exact: true });
  await expect(plan).toHaveText('Plan a build ›');
  await expect(plan).toHaveAccessibleDescription('Change where your points go');
  if (phone) expect((await plan.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await contrastIssues(menu.getByTestId('change-points').locator('..'))).toEqual([]);
  await plan.click();
  await expect(shownSection(menu)).toHaveText('Plan a build');
  await expect(menu.locator('[data-plan-heading]')).toBeFocused();
});

test('Spend points by keyboard: Enter opens Plan a build and its heading shows the keyboard focus (1.9.2)', async ({ page, context }) => {
  await planningFlow(context, state => { waiting(state); state.progression.earnedAttributePoints = 11; state.progression.unspentAttributePoints = 1; });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'My gladiator'), 'Attributes and stats');
  await expect(menu.getByTestId('points-to-spend')).toHaveText('1 point to spend');
  const spend = menu.getByRole('button', { name: 'Spend points', exact: true });
  // The keyboard's own focus on it (away and back by keyboard), then Enter.
  await spend.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(spend).toBeFocused();
  await page.keyboard.press('Enter');
  const heading = menu.locator('[data-plan-heading]');
  await expect(heading).toBeFocused();
  expect(await heading.evaluate(element => element.matches(':focus-visible'))).toBe(true);
  await expect(menu.locator('.build-counter')).toHaveText('1 of 11 left');
});

// ---- 2.0 balance Task 15: the free attribute reset (the approved mockup, balance Task 9; plan decision D7) -----------------------------
// Every gladiator in camp at the 2.0 rules switch gets one free, optional attribute reset. Plan a build offers it in place of Respec while it
// can be used: Use free reset (once) gives every attribute a − (down to 0; the class stays), Queue build sends it with the build, and the
// pending build says it is spent when that build takes effect (cancelling or changing the build before then keeps it). Once spent, Respec
// again, with the day it was used. My gladiator's Overview offers it until it is used. These run on the live, intercepted transport only
// (the beforeEach above skips the production run).

const resetAvailable = (state: OwnerState) => { state.attributeReset = 'available'; state.attributeResetUsedAtMs = null; };
const removeButton = (page: Page, name: string) => page.getByRole('button', { name: `Remove a point from ${name}`, exact: true });
const addButton = (page: Page, name: string) => page.getByRole('button', { name: `Add a point to ${name}`, exact: true });

test('offers the free reset in Plan a build, lowers points with it, and queues it as the pending build that uses it (2.0)', async ({ page, context }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  if (phone) await page.setViewportSize({ width: 360, height: 780 });
  const flow = await planningFlow(context, resetAvailable);
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const group = build.getByRole('group', { name: /^Attribute points/ });
  // Offered in place of Respec, with no − yet: the floor is the current build.
  const use = group.getByRole('button', { name: 'Use free reset (once)', exact: true });
  await expect(use).toBeVisible();
  await expect(use).toHaveAccessibleDescription('Free with 2.0, once: points can go down. Your class stays.');
  await expect(group.getByRole('button', { name: 'Respec', exact: true })).toHaveCount(0);
  await show(page, 'agility');
  await expect(removeButton(page, 'Agility')).toHaveCount(0);
  await expect(points(page, 'agility')).toHaveAttribute('min', '2');
  await use.click();
  // On: Cancel free reset in its place (the same button), the reset's note, and a − on every attribute, down to 0.
  const cancel = group.getByRole('button', { name: 'Cancel free reset', exact: true });
  await expect(cancel).toBeVisible();
  await expect(cancel).toHaveAccessibleDescription('Free reset on: points can go down. Spent when this build takes effect.');
  await expect(group.getByText('Free reset: take points from any attribute and place them again. Your class is fixed. The reset is spent when this build takes effect; until then you can change or cancel it.', { exact: true })).toBeVisible();
  await expect(points(page, 'agility')).toHaveAttribute('min', '0');
  for (const name of ['Strength', 'Agility', 'Vitality', 'Endurance', 'Precision']) { await show(page, name); await expect(removeButton(page, name)).toBeVisible(); }
  // The mockup's reset: 2 back from Agility and 2 from Precision, then 2 on Strength and 1 on Vitality.
  for (const name of ['Agility', 'Agility', 'Precision', 'Precision']) { await show(page, name); await removeButton(page, name).click(); }
  await show(page, 'agility');
  await expect(removeButton(page, 'Agility')).toHaveAttribute('aria-disabled', 'true');
  await expect(build.locator('.build-counter')).toHaveText('4 of 10 left');
  for (const name of ['Strength', 'Strength', 'Vitality']) { await show(page, name); await addButton(page, name).click(); }
  await expect(build.locator('.build-counter')).toHaveText('1 of 10 left');
  await expect(build.locator('.build-points-note')).toHaveText('4 points taken back: 2 from Agility, 2 from Precision.');
  await expect(build.getByText('Class: Guardian', { exact: true })).toBeVisible();
  if (phone) {
    expect(await noHorizontalScroll(page)).toBe(true);
    await show(page, 'strength');
    expect((await removeButton(page, 'Strength').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect(await contrastIssues(group.locator('.build-respec'))).toEqual([]);
  await page.getByRole('button', { name: 'Queue build', exact: true }).click();
  // Sent with the reset, the current class and the base build's share.
  expect(flow.commands).toEqual([expect.objectContaining({ kind: 'queue-build', freeReset: true, classId: 'guardian', healthPotionBelow: 40,
    allocation: { strength: 4, agility: 0, vitality: 3, endurance: 2, precision: 0 } })]);
  // Pending: it says it uses the free reset and when it is spent; the revise form keeps the reset on.
  const pending = page.getByTestId('pending-build');
  await expect(pending).toContainText('guardian · balanced · health potion below 40% · free reset');
  await expect(pending.locator('.build-reset-spent')).toHaveText(/^The free reset is spent (at )?.+, when this build takes effect\. Change or cancel the build before then and you keep it\.$/);
  await expect(build.getByRole('heading', { name: 'Revise pending build', exact: true })).toBeVisible();
  await expect(page.getByTestId('reset-pending')).toHaveText('This pending build uses your free reset: points can go down until it takes effect.');
  await show(page, 'strength');
  await expect(points(page, 'strength')).toHaveValue('4');
  await show(page, 'agility');
  await expect(points(page, 'agility')).toHaveValue('0');
  await show(page, 'strength');
  await expect(removeButton(page, 'Strength')).toBeVisible();
  await expect(group.getByRole('button', { name: /free reset/ })).toHaveCount(0);
  // Attributes and stats counts the point the reset build leaves (Patch 1.9.2's line).
  await openSection(mine, 'Attributes and stats');
  await expect(mine.getByTestId('points-to-spend')).toHaveText('1 point to spend');
  // Cancelled before it takes effect: the reset is kept, offered again.
  await openSection(mine, 'Plan a build');
  await page.getByRole('button', { name: 'Cancel pending build', exact: true }).click();
  await expect(page.getByTestId('pending-build')).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Use free reset (once)', exact: true })).toBeVisible();
  await show(page, 'agility');
  await expect(removeButton(page, 'Agility')).toHaveCount(0);
  await expect(points(page, 'agility')).toHaveValue('2');
  expect(flow.commands.map(command => command.kind)).toEqual(['queue-build', 'cancel-build']);
});

test('Cancel free reset puts the points back by keyboard on the same button, and a build that only adds keeps the reset (2.0)', async ({ page, context }) => {
  const flow = await planningFlow(context, state => { levelled(state); resetAvailable(state); });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form');
  const use = build.getByRole('button', { name: 'Use free reset (once)', exact: true });
  await use.focus();
  await page.keyboard.press('Enter');
  const cancel = build.getByRole('button', { name: 'Cancel free reset', exact: true });
  await expect(cancel).toBeFocused();
  await show(page, 'agility');
  await removeButton(page, 'Agility').click();
  await expect(build.locator('.build-points-note')).toHaveText('1 point taken back: 1 from Agility.');
  await cancel.focus();
  await page.keyboard.press('Enter');
  // Back where the build started: no −, the floor again, no line; the focus stays on the button, now Use free reset (once).
  await expect(build.getByRole('button', { name: 'Use free reset (once)', exact: true })).toBeFocused();
  await expect(removeButton(page, 'Agility')).toHaveCount(0);
  await expect(build.locator('.build-points-note')).toHaveText('');
  const levelledPoints = flow.state().currentBuild.allocations;
  await expect(points(page, 'agility')).toHaveValue(String(levelledPoints.agility));
  // On again, a point added and none taken back: the build goes without the reset, which stays available.
  await build.getByRole('button', { name: 'Use free reset (once)', exact: true }).click();
  await show(page, 'strength');
  await addButton(page, 'Strength').click();
  await page.getByRole('button', { name: 'Queue build', exact: true }).click();
  await expect(page.getByTestId('pending-build')).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).not.toHaveProperty('freeReset');
  await expect(page.getByTestId('pending-build')).not.toContainText('free reset');
  await expect(build.getByRole('button', { name: 'Use free reset (once)', exact: true })).toBeVisible();
});

test('shows a used free reset beside Respec with the day it was used (2.0)', async ({ page, context }) => {
  const flow = await planningFlow(context, state => {
    state.attributeReset = 'used';
    state.attributeResetUsedAtMs = Date.UTC(2026, 9, 10, 12);
    state.currentBuild = { ...state.currentBuild, allocations: { strength: 4, agility: 0, vitality: 4, endurance: 2, precision: 0 } };
  });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const group = mine.locator('.planning-form').getByRole('group', { name: /^Attribute points/ });
  const respec = group.getByRole('button', { name: 'Respec', exact: true });
  await expect(respec).toHaveAttribute('aria-disabled', 'true');
  await expect(respec).toHaveAccessibleDescription('Free reset used on Sat 10 Oct. Respec comes later as a paid option.');
  await expect(group.getByRole('button', { name: /free reset/ })).toHaveCount(0);
  await expect(removeButton(page, 'Strength')).toHaveCount(0);
  await expect(points(page, 'strength')).toHaveAttribute('min', '4');
  await expect(group.getByText("Adding points is free. Points can't be taken back once this build takes effect, and your class is fixed. Respec and class changes will come later as paid options.", { exact: true })).toBeVisible();
  await openSection(mine, 'Overview');
  await expect(mine.getByTestId('reset-offer')).toHaveCount(0);
  expect(flow.commands).toHaveLength(0);
});

test('offers the free reset on Overview until it is used; Plan a build with it › opens Plan a build (2.0)', async ({ page, context }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  await page.setViewportSize(phone ? { width: 360, height: 780 } : { width: 1280, height: 720 });
  const flow = await planningFlow(context, resetAvailable);
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
  const offer = menu.getByTestId('reset-offer');
  await expect(offer).toBeVisible();
  await expect(offer.locator('p').nth(0)).toHaveText('NEW WITH 2.0 · ONCE');
  await expect(offer.locator('p').nth(1)).toHaveText('One free attribute reset. Place all your points again, for free. It is optional and your class stays.');
  const link = offer.getByRole('button', { name: 'Plan a build with it', exact: true });
  await expect(link).toHaveText('Plan a build with it ›');
  expect(await noHorizontalScroll(page)).toBe(true);
  expect(await contrastIssues(offer)).toEqual([]);
  if (phone) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(shownSection(menu)).toHaveText('Plan a build');
  await expect(menu.locator('[data-plan-heading]')).toBeFocused();
  await expect(menu.getByRole('button', { name: 'Use free reset (once)', exact: true })).toBeVisible();
  // Pending, it is still offered (it is not used until the build takes effect); used, it is gone.
  flow.state().attributeReset = 'pending';
  flow.state().pendingBuild = { build: { ...flow.state().currentBuild, version: 2, allocations: { strength: 6, agility: 0, vitality: 2, endurance: 2, precision: 0 } },
    effectiveSlotIndex: flow.processedSlotIndex + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID(), freeReset: true };
  flow.state().buildVersion = 2;
  await page.reload();
  const reopened = await openMenu(page, 'My gladiator');
  await openSection(reopened, 'Overview');
  await expect(reopened.getByTestId('reset-offer')).toBeVisible();
  flow.state().attributeReset = 'used';
  flow.state().pendingBuild = null;
  await page.reload();
  const used = await openMenu(page, 'My gladiator');
  await openSection(used, 'Overview');
  await expect(used.getByTestId('reset-offer')).toHaveCount(0);
  expect(flow.commands).toHaveLength(0);
});

// ---- 2.0.4 part 3 Task 12 (Avi, 2026-12-19, after a player report): Plan a build says when every point is placed, and Try other points ------
// A level 30 gladiator with all 140 points placed and the free reset used thought the planner was broken: every change was raised back by the
// permanent-points rule. The planner now says so, and Try other points lets the player try another spread of the points earned (down to 0)
// and see the live stats, saving nothing: Back to my build leaves the draft as it was, and nothing is sent at any point.

const ALL_PLACED = 'Every point is placed, and placed points stay. New points come from Training and new levels; Respec comes later as a paid option.';
const TRY_NOTE = 'Trying other points: nothing is saved, and your build stays as it is.';
const ALL_PLACED_RESET = 'Every point is placed. Your free reset can move them once.';
/** The player report: a level 30 gladiator under rules v4, 140 of 140 points placed, the free reset used. */
const allPlaced = (state: OwnerState) => {
  state.currentBuild = { ...state.currentBuild, allocations: { strength: 40, agility: 20, vitality: 40, endurance: 20, precision: 20 } };
  state.progression = { ...state.progression, level: 30, earnedAttributePoints: 140, unspentAttributePoints: 0 };
  state.attributeReset = 'used';
  state.attributeResetUsedAtMs = Date.UTC(2026, 11, 2, 12);
};
const attributeGroup = (build: Locator) => build.getByRole('group', { name: /^Attribute points/ });
/** The live stats table's Before (1) or After (2) column, row by row. */
const liveColumn = (build: Locator, column: 1 | 2) => build.getByRole('table', { name: 'Live stats', exact: true }).locator(`tbody tr td:nth-of-type(${column})`).allTextContents();

test('all_points_placed_says_so: 140 of 140 placed with the reset used, the planner says so; a typed lower number is still raised back (2.0.4 part 3)', async ({ page, context }) => {
  const flow = await planningFlow(context, allPlaced, { rulesVersion: 'v4' });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form'), group = attributeGroup(build);
  const counter = build.locator('.build-counter');
  await expect(counter).toHaveText('All 140 spent');
  // The note under the counter, read out as a status.
  const note = group.getByRole('status').filter({ hasText: ALL_PLACED });
  await expect(note).toHaveText(ALL_PLACED);
  expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual((await counter.boundingBox())!.y + (await counter.boundingBox())!.height - 1);
  // The permanent-points rule is unchanged: a typed lower number is raised back with its line, and the note stays.
  await show(page, 'strength');
  await points(page, 'strength').fill('5');
  await page.keyboard.press('Tab');
  await expect(points(page, 'strength')).toHaveValue('40');
  await expect(build.locator('.build-points-note')).toHaveText("Strength can't go below 40: added points are permanent.");
  await expect(note).toBeVisible();
  // Try other points sits under the rows; the section has one "Plan a build" heading, its own title (Task 7 carry-over).
  const tryButton = group.getByRole('button', { name: 'Try other points', exact: true });
  await expect(tryButton).toBeVisible();
  await expect(tryButton).toHaveClass(/outline-button/);
  const rows = (await build.locator('.build-points').boundingBox())!;
  expect((await tryButton.boundingBox())!.y).toBeGreaterThanOrEqual(rows.y + rows.height - 1);
  await expect(mine.getByRole('heading', { name: 'Plan a build', exact: true })).toHaveCount(1);
  await expect(shownSection(mine)).toHaveText('Plan a build');
  expect(flow.commands).toHaveLength(0);
});

// Fix round 1 (the controller's ruling on review Minor 1): beside an unused free reset, the note never says placed points stay; it names the
// reset instead. With the reset on, no note (points can go down); cancelled, the note is back.
test('all_points_placed_with_an_unused_free_reset_names_the_reset: no "placed points stay" beside the offer (2.0.4 part 3)', async ({ page, context }) => {
  const flow = await planningFlow(context, state => { allPlaced(state); resetAvailable(state); }, { rulesVersion: 'v4' });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form'), group = attributeGroup(build);
  const counter = build.locator('.build-counter');
  await expect(counter).toHaveText('All 140 spent');
  const note = group.getByRole('status').filter({ hasText: ALL_PLACED_RESET });
  await expect(note).toHaveText(ALL_PLACED_RESET);
  expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual((await counter.boundingBox())!.y + (await counter.boundingBox())!.height - 1);
  await expect(group.getByText(ALL_PLACED, { exact: true })).toHaveCount(0);
  await expect(group.getByText(/placed points stay/)).toHaveCount(0);
  const useReset = group.getByRole('button', { name: 'Use free reset (once)', exact: true });
  await expect(useReset).toBeVisible();
  await expect(group.getByRole('button', { name: 'Try other points', exact: true })).toBeVisible();
  // The reset on: points can go down, so neither note, and no Try other points.
  await useReset.click();
  await expect(group.getByRole('button', { name: 'Cancel free reset', exact: true })).toBeVisible();
  await expect(group.getByText(ALL_PLACED_RESET, { exact: true })).toHaveCount(0);
  await expect(group.getByText(ALL_PLACED, { exact: true })).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Try other points', exact: true })).toHaveCount(0);
  // Cancelled: the reset note is back.
  await group.getByRole('button', { name: 'Cancel free reset', exact: true }).click();
  await expect(group.getByText(ALL_PLACED_RESET, { exact: true })).toBeVisible();
  await expect(group.getByText(ALL_PLACED, { exact: true })).toHaveCount(0);
  expect(flow.commands).toHaveLength(0);
});

test('try_other_points: − and +1 change After and not Before, no Queue build, Back to my build shows the earlier points, nothing is sent (2.0.4 part 3)', async ({ page, context }, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  if (phone) await page.setViewportSize({ width: 360, height: 780 });
  const flow = await planningFlow(context, allPlaced, { rulesVersion: 'v4' });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form'), group = attributeGroup(build);
  const before = await liveColumn(build, 1), after = await liveColumn(build, 2);
  expect(after).toEqual(before);
  // Started by keyboard: the same button becomes Back to my build and keeps the focus.
  const tryButton = group.getByRole('button', { name: 'Try other points', exact: true });
  await tryButton.focus();
  await page.keyboard.press('Enter');
  const back = group.getByRole('button', { name: 'Back to my build', exact: true });
  await expect(back).toBeFocused();
  await expect(group.getByText(TRY_NOTE, { exact: true })).toBeVisible();
  // The note sits at the top of the attribute fieldset, above the counter.
  expect((await group.getByText(TRY_NOTE, { exact: true }).boundingBox())!.y).toBeLessThan((await build.locator('.build-counter').boundingBox())!.y);
  await expect(group.getByText(ALL_PLACED, { exact: true })).toHaveCount(0);
  await expect(build.getByRole('button', { name: 'Queue build', exact: true })).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Respec', exact: true })).toHaveCount(0);
  await expect(group.getByRole('button', { name: 'Fight the dummy with these points', exact: true })).toBeVisible();
  // − (down to 0 now) on Strength, then +5 on Agility with one point left: it lands on the most it can take, +1.
  await show(page, 'strength');
  await expect(points(page, 'strength')).toHaveAttribute('min', '0');
  await removeButton(page, 'Strength').click();
  await expect(points(page, 'strength')).toHaveValue('39');
  await expect(build.locator('.build-counter')).toHaveText('1 of 140 left');
  // One point left, no Suggested in the try mode.
  await expect(build.getByRole('button', { name: /^Suggested for / })).toHaveCount(0);
  await show(page, 'agility');
  await page.getByRole('button', { name: 'Add 5 points to Agility', exact: true }).click();
  await expect(points(page, 'agility')).toHaveValue('21');
  await expect(build.locator('.build-counter')).toHaveText('All 140 spent');
  await expect(points(page, 'agility')).toHaveAttribute('max', '21');
  // The phone's one-attribute picker reads the tried points.
  if (phone) await expect(page.getByRole('group', { name: 'Choose an attribute', exact: true }).getByRole('button')).toHaveText(['Str 39', 'Agi 21', 'Vit 40', 'End 20', 'Pre 20']);
  // Before is the active build still; After is the tried points.
  await expect.poll(() => liveColumn(build, 1)).toEqual(before);
  await expect.poll(() => liveColumn(build, 2)).not.toEqual(after);
  expect(await noHorizontalScroll(page)).toBe(true);
  if (phone) expect((await removeButton(page, 'Agility').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The shot: the note, the rows and Back to my build with the dummy fight (a phone's live stats under them).
  await back.evaluate((element, block) => element.scrollIntoView({ block }), phone ? 'center' as const : 'end' as const);
  await captureTaskShot(page, phone ? 'try-points-phone-360.png' : 'try-points-desktop.png');
  // Stance stays the real draft's and keeps working in the try mode.
  await mine.getByLabel('Stance', { exact: true }).selectOption('offensive');
  await expect(group.getByText(TRY_NOTE, { exact: true })).toBeVisible();
  // Back to my build: the draft's points as they were, the permanent floor again, Queue build back, and the stance edit kept.
  await back.click();
  await expect(tryButton).toBeVisible();
  await expect(group.getByText(TRY_NOTE, { exact: true })).toHaveCount(0);
  await show(page, 'strength');
  await expect(points(page, 'strength')).toHaveValue('40');
  await expect(points(page, 'strength')).toHaveAttribute('min', '40');
  await expect(removeButton(page, 'Strength')).toHaveCount(0);
  await show(page, 'agility');
  await expect(points(page, 'agility')).toHaveValue('20');
  await expect(build.locator('.build-counter')).toHaveText('All 140 spent');
  await expect(group.getByText(ALL_PLACED, { exact: true })).toBeVisible();
  await expect(build.getByRole('button', { name: 'Queue build', exact: true })).toBeVisible();
  await expect(mine.getByLabel('Stance', { exact: true })).toHaveValue('offensive');
  expect(flow.commands).toHaveLength(0);
});

test('try_mode_survives_a_refresh_not_a_new_build: a same-version read keeps the tried points; a new build version ends it, the focus on Try other points (2.0.4 part 3)', async ({ page, context }) => {
  const flow = await planningFlow(context, allPlaced, { rulesVersion: 'v4' });
  await page.goto('/game/');
  const mine = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const build = mine.locator('.planning-form'), group = attributeGroup(build);
  const tryButton = group.getByRole('button', { name: 'Try other points', exact: true });
  await tryButton.click();
  await show(page, 'strength');
  await removeButton(page, 'Strength').click();
  await removeButton(page, 'Strength').click();
  await expect(points(page, 'strength')).toHaveValue('38');
  const readAgain = () => { flow.publish(); return page.evaluate(() => window.dispatchEvent(new Event('focus'))); };
  // A refresh with the same build version (the gold moved): the tried points stay.
  flow.state().wallets.money = 250;
  await readAgain();
  await expect(mine.getByText(/^Available gold: 250\./)).toBeVisible();
  await expect(points(page, 'strength')).toHaveValue('38');
  await expect(group.getByText(TRY_NOTE, { exact: true })).toBeVisible();
  // A new build version (a build queued in another tab) under the − a keyboard user is on (Shift+Tab from the Strength field): the try mode
  // ends, the draft reloads, and the focus goes to Try other points, never to the page.
  await points(page, 'strength').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(removeButton(page, 'Strength')).toBeFocused();
  const state = flow.state();
  state.buildVersion++;
  state.pendingBuild = { build: { ...state.currentBuild, version: state.buildVersion, stance: 'defensive' }, effectiveSlotIndex: flow.processedSlotIndex + 1,
    reservedMoney: 0, reservedItemIds: [], operationId: randomUUID() };
  await readAgain();
  await expect(page.getByTestId('pending-build')).toBeVisible();
  await expect(group.getByText(TRY_NOTE, { exact: true })).toHaveCount(0);
  await expect(points(page, 'strength')).toHaveValue('40');
  await expect(tryButton).toBeFocused();
  // The same from Fight the dummy with these points (Tab from Back to my build).
  await page.keyboard.press('Enter');
  const fight = group.getByRole('button', { name: 'Fight the dummy with these points', exact: true });
  await expect(group.getByRole('button', { name: 'Back to my build', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(fight).toBeFocused();
  state.buildVersion++;
  state.pendingBuild = null;
  await readAgain();
  await expect(page.getByTestId('pending-build')).toHaveCount(0);
  await expect(group.getByText(TRY_NOTE, { exact: true })).toHaveCount(0);
  await expect(tryButton).toBeFocused();
  expect(flow.commands).toHaveLength(0);
});

// 2.0 balance Task 16 (the approved mockup, "2. Arena evenings" and "5. Troll Hall"): under rules v3 the evening's Arena says 3 bouts against 3
// different opponents for the evening's stamina, and an afternoon set to Troll Hall says to bring medium or heavy armor, with the heavy-armor icon.
test('words the Arena evening and Troll Hall\'s advice under rules v3', async ({ page, context }, testInfo) => {
  await storeClock(context, '24');
  await planningFlow(context, state => { state.progression.level = 12; }, { rulesVersion: 'v3' });
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  await page.getByLabel('evening activity').selectOption('arena');
  await expect(hintOf(page, 'evening')).toHaveText('3 bouts against 3 different opponents, all revealed at minute 60, rewards at 80. Costs 25 stamina for the evening. '
    + 'Wed and Sat 18:40 UTC: the tournament. Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. '
    + 'If no bracket forms, the Arena evening still costs 25 stamina and needs enough stamina.');
  await expect(page.getByTestId('dungeon-advice-afternoon')).toHaveCount(0);
  await page.getByLabel('afternoon activity').selectOption('dungeon:troll-hall');
  const advice = page.getByTestId('dungeon-advice-afternoon');
  await expect(advice).toHaveText('Troll Hall hits hard: bring medium or heavy armor.');
  await expect(advice.locator('span[aria-hidden="true"]')).toHaveCount(1);
  await expect(page.getByLabel('afternoon activity')).toHaveAccessibleDescription(/Troll Hall hits hard: bring medium or heavy armor\./);
  await page.getByLabel('afternoon activity').selectOption('dungeon:wolf-den');
  await expect(advice).toHaveCount(0);
  await page.getByLabel('afternoon activity').selectOption('dungeon:troll-hall');
  await advice.scrollIntoViewIfNeeded();
  expect(await noHorizontalScroll(page)).toBe(true);
  await reviewShot(page, testInfo, 'troll-schedule');
});

test('gives no Troll Hall advice under rules v2', async ({ page, context }) => {
  await planningFlow(context, state => { state.progression.level = 12; }, { rulesVersion: 'v2' });
  await page.goto('/game/');
  await openMenu(page, 'Schedule');
  await page.getByLabel('afternoon activity').selectOption('dungeon:troll-hall');
  await expect(hintOf(page, 'afternoon')).toContainText('3 rooms, then the boss.');
  await expect(page.getByTestId('dungeon-advice-afternoon')).toHaveCount(0);
});
