import { randomUUID } from 'node:crypto';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import type { TargetPriority } from '../../supabase/functions/_shared/domain/strategy';
import { ownerFixture } from '../fixtures/domain';
import { STRATEGY_FIGHT } from '../fixtures/strategy';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { dungeonLiveData, emptyWorld, isPresence, routeLiveReads, seedSession } from './live-routes';
import { reviewShot } from './review-shots';
import { openMenuSection } from './section-helpers';
import { quietArrivals } from './shell-helpers';

const pendingPlan = (page: Page) => page.getByTestId('pending-build');
const targetChoices = (page: Page) => page.getByRole('group', { name: 'Target priority', exact: true });
const queue = (page: Page) => page.getByRole('button', { name: 'Queue build', exact: true });

async function planner(context: BrowserContext) {
  const user = await seedSession(context);
  const owner = structuredClone(ownerFixture);
  const world = emptyWorld();
  owner.processedSlotIndex = world.slotIndex;
  owner.dungeonTargetingAvailable = true;
  owner.pendingBuild = null;
  const reads = await routeLiveReads(context, { world, rulesVersion: 'v3', owner, ownerAccountId: user.id });
  const commands: GameCommand[] = [];
  let conflict: TargetPriority | undefined;
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    const request = route.request();
    if (request.method() !== 'POST' || isPresence(request)) return route.fallback();
    const command = request.postDataJSON() as GameCommand;
    if (command.kind !== 'queue-build' && command.kind !== 'cancel-build') return route.fallback();
    commands.push(command);
    expect(command.expectedVersion).toBe(owner.buildVersion);
    owner.buildVersion++;
    const refused = conflict !== undefined;
    if (command.kind === 'queue-build') {
      owner.pendingBuild = { build: { ...owner.currentBuild, version: owner.buildVersion, stance: command.stance,
        healthPotionBelow: command.healthPotionBelow, targetPriority: conflict ?? command.targetPriority,
        allocations: command.allocation, equipment: command.equipment }, effectiveSlotIndex: owner.processedSlotIndex + 1,
        reservedMoney: 0, reservedItemIds: [], operationId: command.operationId };
    } else owner.pendingBuild = null;
    conflict = undefined;
    reads.setOwner(owner);
    return route.fulfill({ status: refused ? 409 : 200,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' },
      json: refused ? { ok: false, code: 'conflict' } : { ok: true, receiptId: randomUUID(), value: owner.pendingBuild ?? { buildVersion: owner.buildVersion } } });
  });
  return { commands, conflictWith: (priority: TargetPriority) => { conflict = priority; } };
}

test.beforeEach(async ({ page, context }, info) => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Battle plan uses development-only intercepted fixture transport.');
  await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 });
  await quietArrivals(context);
});

test('queues a keyboard-selected target and keeps the current build until the next slot', async ({ page, context }, info) => {
  const flow = await planner(context);
  await page.goto('/game/');
  const menu = await openMenuSection(page, 'My gladiator', 'Worn equipment');
  const group = targetChoices(page);
  await expect(menu.getByText('Default plan', { exact: true })).toBeVisible();
  await expect(group).toHaveAccessibleDescription('Used in dungeon fights with more than one enemy.');
  const lowest = group.getByRole('radio', { name: 'Lowest health', exact: true });
  const hardest = group.getByRole('radio', { name: 'Hardest hitter', exact: true });
  const fastest = group.getByRole('radio', { name: 'Fastest attacker', exact: true });
  await expect(lowest).toBeChecked();
  await expect(fastest).toHaveAccessibleDescription('Go after the enemy that attacks most often.');
  await lowest.focus();
  await page.keyboard.press('ArrowRight');
  await expect(hardest).toBeChecked();
  await expect(menu.getByText('Default plan', { exact: true })).toHaveCount(0);
  await expect(menu.getByText('A fight already under way keeps its plan.', { exact: true })).toBeVisible();
  await queue(page).click();
  await expect(pendingPlan(page)).toContainText('Hardest hitter');
  await expect(pendingPlan(page)).toContainText('Effective ');
  await expect(page.getByTestId('current-build')).toContainText('Lowest health');
  expect(flow.commands).toEqual([expect.objectContaining({ kind: 'queue-build', targetPriority: 'hardest-hitter' })]);
  expect(await noHorizontalScroll(page)).toBe(true);
  await reviewShot(page, info, 'battle-plan-queued');
  await pendingPlan(page).getByRole('button', { name: 'Cancel pending build' }).click();
  await expect(pendingPlan(page)).toHaveCount(0);
  await expect(lowest).toBeChecked();
  expect(flow.commands.map(command => command.kind)).toEqual(['queue-build', 'cancel-build']);
});

test('reloads another saved plan after a stale queue', async ({ page, context }) => {
  const flow = await planner(context);
  await page.goto('/game/');
  const menu = await openMenuSection(page, 'My gladiator', 'Worn equipment');
  await targetChoices(page).getByRole('radio', { name: 'Hardest hitter' }).check();
  flow.conflictWith('fastest-attacker');
  await queue(page).click();
  await expect(menu.getByRole('alert')).toHaveText('Your build changed. The latest state has been loaded; review and try again.');
  await expect(pendingPlan(page)).toContainText('Fastest attacker');
  await expect(targetChoices(page).getByRole('radio', { name: 'Fastest attacker' })).toBeChecked();
});

test('shows only reached target markers and folds the log at 360 px', async ({ page, context }, info) => {
  const data = dungeonLiveData('room-lost');
  await routeLiveReads(context, { ...data, rulesVersion: 'v3', dungeonFights: [STRATEGY_FIGHT] });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/replay/?run=${encodeURIComponent(STRATEGY_FIGHT.run_id)}&fight=${STRATEGY_FIGHT.ordinal}`);
  const controls = page.getByRole('group', { name: 'Party replay controls' });
  const playhead = controls.getByRole('slider', { name: 'Replay position' });
  const line = page.getByText('Varro targets Troll shaman (fastest attacker).', { exact: true });
  await expect(playhead).toBeVisible();
  await expect(line).toHaveCount(0);
  await controls.getByRole('button', { name: 'Skip to the result' }).click();
  if (info.project.name === 'mobile') {
    const disclosure = page.locator('summary').filter({ hasText: 'Combat log' });
    await expect(disclosure).toBeVisible();
    expect((await disclosure.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(line).not.toBeVisible();
    const position = await playhead.inputValue();
    await disclosure.focus();
    await page.keyboard.press('Enter');
    await expect(playhead).toHaveValue(position);
  } else await expect(page.getByRole('heading', { name: 'Combat log' })).toBeVisible();
  await expect(line).toBeVisible();
  expect(await noHorizontalScroll(page)).toBe(true);
  await reviewShot(page, info, 'battle-plan-combat-log');
  await playhead.focus();
  await page.keyboard.press('Home');
  await expect(playhead).toHaveValue('0');
  await expect(line).toHaveCount(0);
});
