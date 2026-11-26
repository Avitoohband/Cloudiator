import { test, expect, type BrowserContext } from './fixtures';
import { randomUUID } from 'node:crypto';
import type { BattleLog, RevealedStage, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { PublicActor, PublicProfile, StandingsPage } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture } from '../fixtures/domain';
import { emptyWorld, routeLiveReads, seedSession, testUser } from './live-routes';
import { openMenu } from './shell-helpers';
import arenaWin from '../fixtures/arena/ownerHumanWin.json' with { type: 'json' };
import { reviewShot } from './review-shots';

// Live mode (Task 16 phase 2b): the Arena card and the Standings panel receive the live gateway, so they read the
// protected Data API (intercepted here with development-only identity transport) instead of saying "not available".
const SLOT = 4_800_000, MINUTE = 60_000;

async function liveArena(context: BrowserContext) {
  const start = Math.floor(Date.now() / SLOT) * SLOT, activity = randomUUID();
  const state = structuredClone(ownerFixture);
  state.processedSlotIndex = start / SLOT;
  state.currentActivity = { id: activity, kind: 'arena', status: 'active', startsAtMs: start, endsAtMs: start + 80 * MINUTE, label: 'Arena' };
  const staging: RevealedStage = { id: `${activity}:0`, kind: 'staging', revealedAtMs: start, startedAtMs: start, endsAtMs: start + 60 * MINUTE, label: 'Warming up' };
  const timeline: RevealedTimeline = { activityId: activity, serverNowMs: start + 10 * MINUTE, visibleThroughMs: start + 10 * MINUTE, stages: [staging] };
  const standings: StandingsPage = { league: 'bronze', seasonId: '3', archived: false, nextCursor: null, rows: [
    { rank: 1, gladiatorId: state.gladiatorId, name: 'Aster', rating: 1012, humanWins: 1, humanLosses: 0, promoted: false, inactive: false, rewardEligible: false, awardPlace: null },
    { rank: 2, gladiatorId: randomUUID(), name: 'Varro', rating: 988, humanWins: 0, humanLosses: 1, promoted: false, inactive: false, rewardEligible: false, awardPlace: null },
  ] };
  const profile = { actor: {}, combatStrength: 931.75, rating: 1012, prestige: [] } as unknown as PublicProfile;
  const user = await seedSession(context, testUser('arena-live@example.invalid'));
  const live = await routeLiveReads(context, { world: emptyWorld(start + 10 * MINUTE), owner: state, timelines: { [activity]: timeline },
    standings: [standings], profiles: { [state.gladiatorId]: profile } });
  return { live, user };
}

test.beforeEach(() => { test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Live UI uses development-only intercepted identity transport.'); });

test('gives the live Arena card and Standings panel the live gateway reads', async ({ page, context }) => {
  const { live, user } = await liveArena(context);
  await page.goto('/game/');
  // The Arena menu holds the Arena card and the league standings (Task 13.5).
  await openMenu(page, 'Arena');
  const arena = page.getByRole('region', { name: 'Arena bouts' });
  await arena.getByRole('button', { name: 'Your arena bout' }).click();
  await expect(arena.getByText('Warming up', { exact: true })).toBeVisible();
  await expect(arena).not.toContainText('not available in this build');
  await openMenu(page, 'Arena');
  const table = page.getByRole('table', { name: 'Bronze league standings' });
  await expect(table.getByRole('row', { name: /Aster/ })).toContainText('1012');
  await expect(table.getByRole('row', { name: /Varro/ })).toContainText('0–1');
  await expect(page.getByText('Standings are not available in this build yet.')).toHaveCount(0);
  // "Your standing" shows the current combat strength from the live public profile read.
  await expect(page.getByRole('region', { name: 'Your standing' })).toContainText('931.75');
  expect(live.requests.map(r => r.table)).toEqual(expect.arrayContaining(['visible_events', 'seasons', 'arena_standing_reads', 'public_profile_reads']));
  // Every read carried the signed-in session.
  expect(live.requests.every(r => r.reader === user.id)).toBe(true);
});

test('discloses an unranked Ludus Nimbus bout in Arena and its recorded replay', async ({ page, context }, testInfo) => {
  const activityId = 'd0700000-0000-4000-8000-000000000061';
  const start = Math.floor(Date.now() / SLOT) * SLOT;
  const foughtAt = start + 60 * MINUTE;
  const settledAtMs = start + SLOT;
  const now = settledAtMs + 1_000;
  const recorded = arenaWin as unknown as BattleLog;
  const battleLog: BattleLog = { ...recorded, participants: [recorded.participants[0], {
    ...recorded.participants[1], name: 'Grit', botTeam: 'ludus-nimbus',
  }] };
  const owner = structuredClone(ownerFixture);
  owner.currentActivity = { id: activityId, kind: 'arena', status: 'completed', startsAtMs: start, endsAtMs: settledAtMs, label: 'Arena' };
  owner.processedSlotIndex = Math.floor(now / SLOT);
  const timeline: RevealedTimeline = { activityId, serverNowMs: now, visibleThroughMs: now, stages: [
    { id: `${activityId}:0`, kind: 'staging', revealedAtMs: start, startedAtMs: start, endsAtMs: foughtAt, label: 'Warming up' },
    { id: `${activityId}:1`, kind: 'bout', revealedAtMs: foughtAt, startedAtMs: foughtAt, endsAtMs: foughtAt + battleLog.durationMs,
      label: 'Bout: victory', battleLog, arenaMode: 'unranked' },
  ], summary: { activityId, resolvedKind: 'arena', result: 'victory', success: true, settledAtMs, receiptId: 'unranked-demo',
    arenaMode: 'unranked', ratingDelta: 0, replayExpiry: { state: 'available', expiresAtMs: now + 60 * MINUTE },
    rewards: { renown: 2, money: 0, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 } } };
  const user = await seedSession(context);
  await routeLiveReads(context, { world: emptyWorld(now), owner, ownerAccountId: user.id, serverNowMs: () => now,
    rulesVersion: 'v2', timelines: { [activityId]: timeline } });
  await page.goto('/game/');
  await openMenu(page, 'Arena');
  const arena = page.getByRole('region', { name: 'Arena bouts' });
  await arena.getByRole('button', { name: 'Your arena bout' }).click();
  const card = arena.getByRole('article', { name: 'Aster' });
  await expect(card.getByText(/Unranked Arena.*Ludus Nimbus/)).toBeVisible();
  await expect(card.getByText('BOT', { exact: true })).toBeVisible();
  await expect(card.getByText('+2 renown', { exact: true })).toBeVisible();
  await expect(card.getByText('Rating unchanged', { exact: true })).toBeVisible();
  await reviewShot(page, testInfo, 'dungeon-unranked-arena');
  await card.getByRole('button', { name: 'Watch replay' }).click();
  const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
  await expect(replay.getByText(/ARENA · UNRANKED/)).toBeVisible();
  await expect(replay.getByRole('heading', { name: /Aster vs Grit/ }).getByText('BOT', { exact: true })).toBeVisible();
});

test('stages the public human-versus-bot Arena bout with a keyboard action and skin for the human', { tag: '@render' }, async ({ page, context }, testInfo) => {
  const activityId = 'd0700000-0000-4000-8000-000000000062';
  const start = Math.floor(Date.now() / SLOT) * SLOT;
  const foughtAt = start + 60 * MINUTE;
  const now = foughtAt + 5_000;
  const recorded = arenaWin as unknown as BattleLog;
  const [human, bot] = [recorded.participants[0], { ...recorded.participants[1], name: 'Grit', botTeam: 'ludus-nimbus' as const }];
  const battleLog: BattleLog = { ...recorded, participants: [human, bot] };
  const timeline: RevealedTimeline = { activityId, serverNowMs: now, visibleThroughMs: now, stages: [
    { id: `${activityId}:0`, kind: 'staging', revealedAtMs: start, startedAtMs: start, endsAtMs: foughtAt, label: 'Warming up' },
    { id: `${activityId}:1`, kind: 'bout', revealedAtMs: foughtAt, startedAtMs: foughtAt, endsAtMs: foughtAt + battleLog.durationMs,
      label: 'Bout: victory', battleLog, arenaMode: 'unranked' },
  ] };
  const entrant: PublicActor = {
    gladiatorId: human.gladiatorId!, name: human.name, classId: 'guardian', equipmentSilhouettes: ['weapon-sword', 'offhand-shield'],
    looks: { banner: null, pet: null, skin: 'bellgrove-guardian' },
    appearance: null, league: 'bronze', level: 1, phase: 'morning', location: 'arena', activityId, activityStatus: 'active',
    startsAtMs: start, endsAtMs: start + SLOT, visibleStage: null, resting: false,
  };
  const opponent: PublicActor = {
    ...entrant, gladiatorId: bot.gladiatorId!, name: bot.name, classId: 'berserker', equipmentSilhouettes: ['weapon-axe'],
    looks: { banner: null, pet: null, skin: null },
    activityId: null, botTeam: bot.botTeam, botDuty: 'on-duty', botReturnsAtMs: null,
  };
  const practice: PublicActor = { ...opponent, gladiatorId: 'd0700000-0000-4000-8000-000000000063', name: 'Mica' };
  const world = { ...emptyWorld(now), actors: [entrant, opponent, practice] };
  const live = await routeLiveReads(context, { world, serverNowMs: () => now, rulesVersion: 'v2', timelines: { [activityId]: timeline } });

  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/game/');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now);
  const menu = await openMenu(page, 'Arena');
  const group = menu.getByRole('group', { name: 'Arena bouts in the rings' });
  const button = group.getByRole('button', { name: 'Aster vs Grit (BOT)', exact: true });
  await expect(button).toBeVisible({ timeout: 15_000 });
  await expect(group.getByRole('button')).toHaveCount(1);
  const scene = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
  expect(scene.arena.fights).toMatchObject([{ fighters: [entrant.gladiatorId, opponent.gladiatorId], npc: null, status: 'fighting' }]);
  const layers = scene.actors.find(actor => actor.id === entrant.gladiatorId)?.layers;
  expect(layers).toContain('skin-bellgrove-guardian');
  expect(layers).not.toContain('weapon-sword');
  expect(scene.actors.find(actor => actor.id === opponent.gladiatorId)?.marker).toBe('BOT');

  await button.focus();
  await button.press('Enter');
  const card = menu.getByRole('article', { name: 'Aster' });
  await expect(card.getByRole('heading', { name: 'Aster' })).toBeFocused();
  await expect(card.getByText('BOT', { exact: true })).toBeVisible();
  const timelineReads = live.requests.filter(request => request.table === 'visible_events');
  expect([...new Set(timelineReads.map(request => request.query.get('activity_id')))]).toEqual([`eq.${activityId}`]);
});
