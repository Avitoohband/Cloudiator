import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import type { BattleAction, BattleLog, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { CLOTH_COLOURS, HAIR_COLOURS, SKIN_TONES, type Appearance } from '../../supabase/functions/_shared/domain/appearance';
import { tintFor } from '../../src/game/actors';
import { LOOKS_TIMEOUT_MS } from '../../src/game/replay-looks';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { worldFixture } from '../fixtures/domain';
import { SUPABASE_URL, emptyWorld, routeLiveReads, type LiveTransport } from './live-routes';
import { openMenu, touchLayout } from './shell-helpers';
import { captureTaskShot } from './task-shots';
import { POTION_REPLAY } from '../fixtures/potion-replay';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
test.describe('health potion replay', () => {
  test.skip(production, 'The routed replay uses development-only intercepted transport.');
  test('shows the drink in the scene, under the health bar, on the track and in the log (health potion)', async ({ page, context }) => {
    const at = Date.now(), activityId = REPLAY_FIXTURES.pvp.activityId;
    const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [{
      id: 'health-potion-stage', kind: 'bout', label: 'Arena bout', revealedAtMs: at - 60_000,
      startedAtMs: at - 60_000, endsAtMs: at - 60_000 + POTION_REPLAY.durationMs, battleLog: POTION_REPLAY,
    }] };
    await routeLiveReads(context, { world: emptyWorld(at), timelines: { [activityId]: timeline }, serverNowMs: () => at });
    await page.goto(`/replay/?activity=${activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorReplay);
    await sceneReady(page);
    if (await touchLayout(page)) await page.getByRole('group', { name: 'Combat log', exact: true }).locator('summary').click();
    const chip = page.locator('[data-potion-drinker="aster"]');
    const mark = page.getByTitle('Health potion', { exact: true });
    await expect(mark).toHaveCount(1);
    await expect(mark.locator('[data-item-icon="health-potion"]')).toBeVisible();
    // Paused, so the seeks below hold their positions (the replay plays on its own after loading).
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    await page.evaluate(() => window.__cloudiatorReplay!.seek(9_059));
    await expect(chip).toHaveCount(0);
    await expect(hpMeter(page, 'Aster')).toHaveAttribute('aria-valuenow', '86');
    await page.evaluate(() => window.__cloudiatorReplay!.seek(9_060));
    await nextFrames(page);
    await expect(hpMeter(page, 'Aster')).toHaveAttribute('aria-valuenow', '128');
    await expect(chip).toHaveText('Drank a health potion · +54');
    await expect(chip.locator('[data-item-icon="health-potion"]')).toBeVisible();
    await expect(chip.locator('..').getByRole('meter', { name: 'Aster health' })).toHaveCount(1);
    await expect(page.locator('[data-potion-drinker="varro"]')).toHaveCount(0);
    const scene = await page.evaluate(() => window.__cloudiatorBattle!.debug());
    expect(scene?.labels).toContainEqual(expect.objectContaining({ text: '+54', target: 0, color: '#7dffa8', potion: true }));
    await expect(page.getByRole('list', { name: 'Combat log' })).toContainText('9.06 s · Aster’s health is below 60% (74 of 134): Aster drinks a health potion, +54 HP. Aster 74 → 128 HP.');
    await page.evaluate(() => window.__cloudiatorReplay!.seek(10_000));
    await expect(chip).toBeVisible();
    await page.evaluate(() => window.__cloudiatorReplay!.seek(9_059));
    await expect(chip).toHaveCount(0);
  });
});
test.describe('final review regressions', () => {
  test.skip(production, 'These regressions require the development fixture or routed transport.');
test('final R4 standalone retains a future requested stage then respects an intentional selection', async ({ page, context }) => {
  const at = Date.now(), activityId = REPLAY_FIXTURES.expedition.activityId;
  const first = structuredClone(LOGS['expedition-1']), second = structuredClone(LOGS['expedition-2']);
  const secondAt = at - 1000;
  const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [
    { id: 'first', kind: 'encounter', label: 'Encounter 1', revealedAtMs: at - 60000, startedAtMs: at - 60000, endsAtMs: at - 30000, battleLog: first },
    { id: 'second', kind: 'encounter', label: 'Encounter 2', revealedAtMs: secondAt, startedAtMs: secondAt, endsAtMs: secondAt + second.durationMs, battleLog: second },
  ] };
  await routeLiveReads(context, { world: emptyWorld(at), timelines: { [activityId]: timeline }, serverNowMs: () => at });
  await page.goto(`/replay/?activity=${activityId}&stage=second`);
  await page.waitForFunction(() => !!window.__cloudiatorReplay);
  await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), secondAt + second.durationMs - 1);
  expect((await replayState(page)).battleId).toBe(first.battleId);
  await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), secondAt + second.durationMs);
  await expect.poll(async () => (await replayState(page)).battleId).toBe(second.battleId);
  const length = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Previous bout', exact: true }).click();
  await expect.poll(async () => (await replayState(page)).battleId).toBe(first.battleId);
  await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), secondAt + second.durationMs + 1000);
  expect((await replayState(page)).battleId).toBe(first.battleId); expect(await page.evaluate(() => history.length)).toBe(length);
});

test('final R7 standalone multichapter end card is Again only while bar still steps', async ({ page }) => {
  await openReplay(page, REPLAY_FIXTURES.expedition.activityId, 'woodland-encounter-1');
  await page.evaluate(() => window.__cloudiatorReplay!.seek(999999));
  const card = page.locator('[data-end-card]');
  await expect(card.getByRole('button')).toHaveCount(1);
  await expect(card.getByRole('button')).toHaveAccessibleName(/Again|Watch again/);
  await page.getByRole('group', { name: 'Replay controls', exact: true }).getByRole('button', { name: 'Next bout', exact: true }).click();
  await expect.poll(async () => (await replayState(page)).battleId).toBe(LOGS['expedition-2'].battleId);
});
});

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const LOGS: Record<string, BattleLog> = Object.fromEntries(['pvp', 'npc', 'tie', 'expedition-1', 'expedition-2', 'expedition-3']
  .map(name => [name, readJson(`tests/fixtures/battles/${name}.json`)]));
const CASES = [
  { name: 'pvp', activity: REPLAY_FIXTURES.pvp.activityId, log: 'pvp', stage: null },
  { name: 'npc', activity: REPLAY_FIXTURES.npc.activityId, log: 'npc', stage: null },
  { name: 'expedition', activity: REPLAY_FIXTURES.expedition.activityId, log: 'expedition-2', stage: 'woodland-encounter-2' },
  { name: 'tie', activity: REPLAY_FIXTURES.tie.activityId, log: 'tie', stage: null },
] as const;
const attacks = (log: BattleLog) => log.events.filter((e): e is BattleAction => e.kind === 'attack');
const url = (activity: string, stage: string | null = null) => `/replay/?mode=fixture&activity=${activity}${stage ? `&stage=${stage}` : ''}`;

async function openReplay(page: Page, activity: string, stage: string | null = null) {
  await page.goto(url(activity, stage));
  await page.waitForFunction(() => !!window.__cloudiatorReplay?.state(), null, { timeout: 45_000 });
  // These legacy cases inspect the contents of the approved closed phone details.
  if (await touchLayout(page)) {
    for (const name of ['Fighters at the start', 'Combat log']) await page.getByRole('group', { name, exact: true }).locator('summary').click();
  }
}
const sceneReady = (page: Page) => page.waitForFunction(() => window.__cloudiatorBattle?.debug()?.ready === true, null, { timeout: 45_000 });
const replayState = (page: Page) => page.evaluate(() => window.__cloudiatorReplay!.state());
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
const hpMeter = (page: Page, name: string) => page.getByRole('meter', { name: `${name} health` });

// Opaque pixel bounds of atlas frames, read independently from the shipped PNG and JSON.
const atlases = new Map<string, { frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } }>; png: { width: number; rgba: Uint8Array } }>();
const manifest = readJson('public/assets/manifest.json');
function bounds(atlasKey: string, name: string) {
  if (!atlases.has(atlasKey)) {
    const def = manifest.atlases[atlasKey];
    atlases.set(atlasKey, { frames: readJson(`public/assets/${def.data}`).frames, png: decodePng(readFileSync(`public/assets/${def.image}`)) });
  }
  const { frames, png } = atlases.get(atlasKey)!;
  const f = frames[name];
  let b = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
  for (let y = 0; y < f.frame.h; y += 1) for (let x = 0; x < f.frame.w; x += 1) {
    if (!png.rgba[((f.frame.y + y) * png.width + f.frame.x + x) * 4 + 3]) continue;
    b = { l: Math.min(b.l, x - f.anchorPx.x), r: Math.max(b.r, x + 1 - f.anchorPx.x), t: Math.min(b.t, y - f.anchorPx.y), b: Math.max(b.b, y + 1 - f.anchorPx.y) };
  }
  return b;
}
type DebugFighter = NonNullable<ReturnType<NonNullable<Window['__cloudiatorBattle']>['debug']>>['fighters'][number];
function rectOf(f: DebugFighter) {
  let u = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
  for (const name of f.frames) { const b = bounds(f.atlas, name); u = { l: Math.min(u.l, b.l), r: Math.max(u.r, b.r), t: Math.min(u.t, b.t), b: Math.max(u.b, b.b) }; }
  const xs = [f.x + u.l * f.scaleX, f.x + u.r * f.scaleX];
  return { left: Math.min(...xs), right: Math.max(...xs), top: f.y + u.t * f.scaleY, bottom: f.y + u.b * f.scaleY };
}
async function expectStagedCorrectly(page: Page, log: BattleLog, at: number) {
  await page.evaluate(ms => window.__cloudiatorReplay!.seek(ms), at);
  await nextFrames(page);
  const d = (await page.evaluate(() => window.__cloudiatorBattle!.debug()))!;
  expect(d.positionMs).toBe(at);
  const [left, right] = d.fighters;
  // Facing each other: the left fighter faces se (unmirrored), the right one sw (mirrored), at an integer 3x scale.
  expect([left.scaleX, left.scaleY, right.scaleX, right.scaleY], `t=${at}`).toEqual([3, 3, -3, 3]);
  expect(left.x).toBeLessThan(right.x);
  const rects = d.fighters.map(rectOf);
  for (const [i, r] of rects.entries()) {
    expect(r.left >= 0 && r.right <= d.view.width && r.top >= 0 && r.bottom <= d.view.height, `t=${at} fighter ${i} ${d.fighters[i].action} ${JSON.stringify(r)} in ${JSON.stringify(d.view)}`).toBe(true);
  }
  for (const effect of d.effects.filter(e => e.visible && ['hit', 'critical', 'defend', 'evade'].includes(e.effect))) {
    const event = log.events.find(e => e.sequence === effect.sequence) as BattleAction;
    const defender = log.participants[0].id === event.defenderId ? 0 : 1;
    expect(effect.target, `effect ${effect.effect} of seq ${effect.sequence}`).toBe(defender);
    const r = rects[defender];
    expect(effect.x >= r.left - 6 && effect.x <= r.right + 6 && effect.y >= r.top && effect.y <= r.bottom, `effect on the defender at t=${at}`).toBe(true);
  }
  return d;
}

test.describe('battle-log replay', () => {
  test.skip(production, 'Replays need the fixture timelines, which production exports never include.');

  for (const c of CASES) {
    test(`shows the ${c.name} replay with both fighters' snapshots and reaches the logged result when skipped`, async ({ page }) => {
      const log = LOGS[c.log];
      const [a, b] = log.participants;
      await openReplay(page, c.activity, c.stage);
      await expect(page.getByRole('heading', { level: 1, name: `${a.name} vs ${b.name}` })).toBeVisible();
      const table = page.getByRole('table', { name: /Fighters/ });
      for (const p of log.participants) {
        await expect(table).toContainText(p.name);
        await expect(table).toContainText(new RegExp(p.stance, 'i'));
        await expect(table).toContainText(`${p.maxHealth}`);
        await expect(table).toContainText(`${(p.attackIntervalMs / 1000).toFixed(2)} s`);
      }
      await expect(hpMeter(page, a.name)).toHaveAttribute('aria-valuenow', `${a.initialHealth}`);
      await page.getByRole('button', { name: 'Skip to the result' }).click();
      for (const [i, p] of log.participants.entries()) {
        await expect(hpMeter(page, p.name)).toHaveAttribute('aria-valuenow', `${log.finalHp[i]}`);
        await expect(hpMeter(page, p.name)).toContainText(`${log.finalHp[i]} / ${p.maxHealth}`);
      }
      const winner = log.participants.find(p => p.id === log.winnerId)!;
      await expect(page.getByRole('region', { name: 'Result' })).toContainText(`${winner.name} wins`);
      expect((await replayState(page))).toMatchObject({ finished: true, winnerId: log.winnerId, hp: [...log.finalHp] });
      // The readable log lists every event with the logged names and numbers.
      const items = page.getByRole('list', { name: 'Combat log' }).getByRole('listitem');
      await expect(items).toHaveCount(log.events.length);
      const texts = await items.allTextContents();
      for (const [k, e] of log.events.entries()) {
        if (e.kind === 'victory') { expect(texts[k]).toContain(winner.name); continue; }
        expect(e.kind).toBe('attack');
        if (e.kind !== 'attack') throw new Error('This legacy replay fixture must contain only attacks and victory');
        const [attacker, defender] = [e.attackerId, e.defenderId].map(id => log.participants.find(p => p.id === id)!.name);
        expect(texts[k], `seq ${e.sequence}`).toContain(attacker);
        expect(texts[k]).toContain(defender);
        expect(texts[k]).toContain(`${(e.elapsedMs / 1000).toFixed(2)} s`);
        if (e.hit) expect(texts[k]).toContain(`${e.damage} damage`);
        if (e.hit) expect(texts[k]).toContain(`${e.healthBefore} → ${e.healthAfter} HP`);
        else expect(texts[k]).toContain('misses');
        if (e.critical) expect(texts[k]).toContain('critical');
      }
    });
  }

  test('labels the NPC opponent, the creature encounter and each credited reward from the summary', async ({ page }) => {
    await openReplay(page, REPLAY_FIXTURES.npc.activityId);
    await expect(page.getByText('NPC opponent', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    const result = page.getByRole('region', { name: 'Result' });
    await expect(result).toContainText('+3 renown');
    await expect(result).toContainText('No rating change');

    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    await expect(page.getByRole('region', { name: 'Result' })).toContainText('+10 renown');
    await expect(page.getByRole('region', { name: 'Result' })).toContainText('Rating +14');

    await openReplay(page, REPLAY_FIXTURES.expedition.activityId, 'woodland-encounter-2');
    const encounters = page.getByRole('list', { name: 'Chapters', includeHidden: true }).getByRole('button', { includeHidden: true });
    await expect(encounters).toHaveCount(3);
    await expect(encounters.nth(1)).toHaveAttribute('aria-current', 'step');
    await expect(page.getByText('Creature', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    const expedition = page.getByRole('region', { name: 'Result' });
    for (const text of ['+100 XP', '+20 gold', 'Light boots']) await expect(expedition).toContainText(text);
    // Choosing another encounter loads its own log.
    if (await touchLayout(page)) await page.getByRole('button', { name: 'Previous bout', exact: true }).click();
    else await encounters.nth(0).click();
    await expect(encounters.nth(0)).toHaveAttribute('aria-current', 'step');
    expect((await replayState(page)).battleId).toBe(REPLAY_FIXTURES.expedition.battleIds[0]);

    await openReplay(page, REPLAY_FIXTURES.tie.activityId);
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    await expect(page.getByRole('region', { name: 'Result' })).toContainText(/tie-break/i);
    await expect(page.getByRole('region', { name: 'Result' })).toContainText('Rewards are credited when the activity settles');
  });

  test('shows the saved outcome and credited rewards once the replay has expired', async ({ page }, testInfo) => {
    await page.goto(url(REPLAY_FIXTURES.expired.activityId));
    const saved = page.getByRole('region', { name: 'Saved outcome' });
    await expect(saved).toContainText('The animation for this fight is no longer kept');
    await expect(saved).toContainText('Defeat');
    await expect(saved).toContainText('+2 renown');
    await expect(saved).toContainText('Rating -9');
    await expect(page.getByRole('button', { name: 'Skip to the result' })).toHaveCount(0);
    expect(await page.locator('canvas').count()).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('replay-expired.png'), fullPage: true });
  });

  test('explains an unknown activity and the live build without fabricating a replay', async ({ page, context }) => {
    // Since Task 13.2 the live page reads a visitor's public timeline: the test transport answers it (the server knows no
    // such activity), never the local Supabase stack.
    const live = await routeLiveReads(context, { world: emptyWorld() });
    await page.goto(url('9fce3cd5-e831-4a66-8ca1-16b4576b1499'));
    await expect(page.getByText(/replay is not available/i)).toBeVisible();
    await page.goto(`/replay/?activity=${REPLAY_FIXTURES.pvp.activityId}`);
    await expect(page.getByText(/replay is not available/i)).toBeVisible();
    expect(await page.locator('canvas').count()).toBe(0);
    await expect(page.getByRole('link', { name: 'Back to camp' })).toHaveAttribute('href', '/game/');
    expect(live.requests.length).toBeGreaterThan(0);
    // The timeline, and since Task 13.8 the shared sync controller's revision and world (the page's display clock).
    expect(live.requests.every(r => r.reader === null && ['world_revision', 'world_actor_reads', 'visible_events', 'recent_results'].includes(r.table))).toBe(true);
  });

  test('plays at normal speed to the logged result in real time', async ({ page }) => {
    const log = LOGS['expedition-2'];
    await openReplay(page, REPLAY_FIXTURES.expedition.activityId, 'woodland-encounter-2');
    const started = Date.now();
    await page.waitForFunction(() => window.__cloudiatorReplay!.state().finished && !window.__cloudiatorReplay!.state().playing, null, { timeout: 30_000 });
    const elapsed = Date.now() - started;
    const state = await replayState(page);
    expect(state).toMatchObject({ speed: 'normal', hp: [...log.finalHp], winnerId: log.winnerId, positionMs: state.endMs });
    // One playback loop: the log plus its outro takes about its own length, never half of it.
    expect(elapsed).toBeGreaterThan(state.endMs * 0.8);
    await expect(hpMeter(page, 'Aster')).toHaveAttribute('aria-valuenow', `${log.finalHp[0]}`);
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  });

  test('fast playback, pause, restart and skip each reach the logged result', async ({ page }) => {
    const log = LOGS.pvp;
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    const fast = page.getByRole('button', { name: /^Speed / });
    await expect(fast).toHaveAccessibleName('Speed 1×');
    await fast.click();
    await expect(fast).toHaveAccessibleName('Speed 2×');
    await fast.click();
    await expect(fast).toHaveAccessibleName('Speed 4×');
    const started = Date.now();
    await page.waitForFunction(() => !window.__cloudiatorReplay!.state().playing, null, { timeout: 20_000 });
    expect(Date.now() - started).toBeLessThan(((log.durationMs + 2000) / 4) * 1.8 + 1500);
    expect(await replayState(page)).toMatchObject({ speed: 'fast', finished: true, hp: [...log.finalHp], winnerId: log.winnerId });

    await page.keyboard.press('r');
    await expect(hpMeter(page, 'Varro')).toHaveAttribute('aria-valuenow', `${log.participants[1].initialHealth}`);
    expect((await replayState(page)).playing).toBe(true);
    await page.getByRole('button', { name: 'Pause' }).click();
    const paused = (await replayState(page)).positionMs;
    await page.waitForTimeout(600);
    expect((await replayState(page)).positionMs).toBe(paused);
    expect((await replayState(page)).playing).toBe(false);
    await page.getByRole('button', { name: 'Play' }).click();
    await page.waitForFunction(p => window.__cloudiatorReplay!.state().positionMs > p, paused);
    await page.waitForFunction(() => !window.__cloudiatorReplay!.state().playing, null, { timeout: 20_000 });
    expect(await replayState(page)).toMatchObject({ finished: true, hp: [...log.finalHp], winnerId: log.winnerId });

    await page.keyboard.press('r');
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    expect(await replayState(page)).toMatchObject({ playing: false, finished: true, hp: [...log.finalHp], winnerId: log.winnerId });
  });

  test('drives the controls from the keyboard', async ({ page }) => {
    const log = LOGS.npc;
    await openReplay(page, REPLAY_FIXTURES.npc.activityId);
    await page.getByRole('button', { name: 'Pause', exact: true }).focus();
    await page.keyboard.press('k');
    expect((await replayState(page)).playing).toBe(false);
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Speed 2×', exact: true })).toBeVisible();
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Speed 4×', exact: true })).toBeVisible();
    await page.keyboard.press('End');
    expect(await replayState(page)).toMatchObject({ finished: true, hp: [...log.finalHp] });
    await page.keyboard.press('r');
    expect(await replayState(page)).toMatchObject({ playing: true, finished: false });
    // Buttons work with Enter and Space as usual.
    await page.getByRole('button', { name: 'Skip to the result' }).focus();
    await page.keyboard.press('Enter');
    expect((await replayState(page)).finished).toBe(true);
  });

  test('highlights the current group of equal-time events in the combat log', async ({ page }) => {
    const log = LOGS.npc;
    await openReplay(page, REPLAY_FIXTURES.npc.activityId);
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    const shared = attacks(log).find((e, i, all) => all.some(o => o !== e && o.elapsedMs === e.elapsedMs))!;
    await page.evaluate(ms => window.__cloudiatorReplay!.seek(ms), shared.elapsedMs);
    const list = page.getByRole('list', { name: 'Combat log' });
    const applied = log.events.filter(e => e.elapsedMs <= shared.elapsedMs).length;
    await expect(list.getByRole('listitem')).toHaveCount(applied);
    const current = list.locator('li[aria-current="true"]');
    await expect(current).toHaveCount(log.events.filter(e => e.elapsedMs === shared.elapsedMs).length);
    for (const text of await current.allTextContents()) expect(text).toContain(`${(shared.elapsedMs / 1000).toFixed(2)} s`);
  });

  test('pauses while the tab is hidden and resumes when it returns', async ({ page }) => {
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await page.waitForFunction(() => window.__cloudiatorReplay!.state().positionMs > 200);
    const setHidden = (hidden: boolean) => page.evaluate(h => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await setHidden(true);
    const at = (await replayState(page)).positionMs;
    await page.waitForTimeout(700);
    expect(await replayState(page)).toMatchObject({ positionMs: at, playing: false, autoPaused: true });
    await setHidden(false);
    await page.waitForFunction(p => window.__cloudiatorReplay!.state().positionMs > p + 150, at);
    expect(await replayState(page)).toMatchObject({ playing: true, autoPaused: false });
  });

  test('keeps critical hits readable without shake or flashes when reduced motion is requested', async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const log = LOGS.pvp;
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await sceneReady(page);
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    const crit = attacks(log).find(e => e.critical)!;
    const d = await expectStagedCorrectly(page, log, crit.elapsedMs + 30);
    expect(d.reducedMotion).toBe(true);
    expect(d.shake).toEqual({ x: 0, y: 0 });
    expect(d.flash).toBe(0);
    expect(d.labels.map(l => l.text)).toContain(`-${crit.damage} CRIT`);
    expect((await replayState(page)).reducedMotion).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('replay-reduced-motion-critical.png') });
  });

  test('never duplicates playback or leaks listeners across navigation, remounts and reloads', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __visibilityListeners: number };
      w.__visibilityListeners = 0;
      const add = Document.prototype.addEventListener;
      const remove = Document.prototype.removeEventListener;
      const seen = new WeakSet<object>();
      Document.prototype.addEventListener = function (this: Document, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        if (type === 'visibilitychange' && listener && !seen.has(listener)) { seen.add(listener); w.__visibilityListeners += 1; }
        return add.call(this, type, listener as EventListenerOrEventListenerObject, options);
      } as typeof add;
      Document.prototype.removeEventListener = function (this: Document, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
        if (type === 'visibilitychange' && listener && seen.has(listener)) { seen.delete(listener); w.__visibilityListeners -= 1; }
        return remove.call(this, type, listener as EventListenerOrEventListenerObject, options);
      } as typeof remove;
    });
    const counts = async () => ({
      ...(await page.evaluate(() => ({ listeners: window.__cloudiatorReplay!.listeners(), loops: window.__cloudiatorReplay!.loops(), canvases: document.querySelectorAll('canvas').length,
        visibility: (window as unknown as { __visibilityListeners: number }).__visibilityListeners }))),
    });
    const rate = async () => {
      const a = (await replayState(page)).positionMs;
      const t = Date.now();
      await page.waitForTimeout(1000);
      return ((await replayState(page)).positionMs - a) / (Date.now() - t);
    };
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await sceneReady(page);
    const base = await counts();
    expect(base).toMatchObject({ loops: 1, canvases: 1 });
    await page.getByRole('link', { name: 'Back to camp' }).click();
    await page.waitForURL(/\/game\//);
    // The sample replays are listed in the camp's Results menu (Task 13.5) and open as scenes over the camp (Task 13.8
    // fix round 1): one playback loop and one scene canvas beside the camp's own.
    await openMenu(page, 'Results');
    await page.getByRole('link', { name: REPLAY_FIXTURES.npc.label }).click();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, REPLAY_FIXTURES.npc.battleId, { timeout: 45_000 });
    await sceneReady(page);
    expect(await page.evaluate(() => ({ listeners: window.__cloudiatorReplay!.listeners(), loops: window.__cloudiatorReplay!.loops(),
      canvases: document.querySelectorAll('dialog canvas').length }))).toEqual({ listeners: base.listeners, loops: 1, canvases: 1 });
    // Back closes the scene, and Back again returns to the replay page.
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Replay', exact: true })).toHaveCount(0);
    await page.goBack();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, REPLAY_FIXTURES.pvp.battleId, { timeout: 45_000 });
    await sceneReady(page);
    expect(await counts()).toEqual(base);
    await page.reload();
    await page.waitForFunction(() => !!window.__cloudiatorReplay?.state(), null, { timeout: 45_000 });
    await sceneReady(page);
    expect(await counts()).toEqual(base);
    const speed = await rate();
    expect(speed).toBeGreaterThan(0.7);
    expect(speed).toBeLessThan(1.4);
  });

  test('keeps the result and the combat log usable without WebGL', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
      } as typeof original;
    });
    const log = LOGS.pvp;
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await expect(page.getByText(/needs WebGL/)).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('canvas').count()).toBe(0);
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    await expect(hpMeter(page, 'Varro')).toHaveAttribute('aria-valuenow', `${log.finalHp[1]}`);
    await expect(page.getByRole('region', { name: 'Result' })).toContainText('Aster wins');
    await expect(page.getByRole('list', { name: 'Combat log' }).getByRole('listitem')).toHaveCount(log.events.length);
  });

  test('keeps the result and the combat log usable when the replay art cannot load', async ({ page }) => {
    await page.route('**/assets/**/*.png', route => route.abort());
    const log = LOGS.npc;
    await openReplay(page, REPLAY_FIXTURES.npc.activityId);
    await expect(page.getByText(/art could not load/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    await expect(page.getByRole('list', { name: 'Combat log' }).getByRole('listitem')).toHaveCount(log.events.length);
  });

  test('stays readable and inside a 360px-wide screen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const log = LOGS.pvp;
    await openReplay(page, REPLAY_FIXTURES.pvp.activityId);
    await sceneReady(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const canvas = (await page.locator('canvas').boundingBox())!;
    expect(canvas.x).toBeGreaterThanOrEqual(0);
    expect(canvas.x + canvas.width).toBeLessThanOrEqual(360);
    for (const name of ['Pause', 'Speed 1×', 'Skip to the result']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(40);
      expect(box.x >= 0 && box.x + box.width <= 360, name).toBe(true);
    }
    for (const p of log.participants) await expect(hpMeter(page, p.name)).toBeVisible();
    await page.evaluate(() => window.__cloudiatorReplay!.pause());
    const hit = attacks(log).find(e => e.hit && !e.critical && e.attackerId === log.participants[1].id)!;
    await expectStagedCorrectly(page, log, hit.elapsedMs + 40);
    await page.screenshot({ path: testInfo.outputPath('replay-360-hit.png') });
    await expectStagedCorrectly(page, log, log.durationMs + 2000);
    await page.screenshot({ path: testInfo.outputPath('replay-360-result.png'), fullPage: true });
  });

  test('stages both fighters facing each other inside the frame, with effects on the defender, for every action', { tag: '@render' }, async ({ page }, testInfo) => {
    for (const c of [CASES[0], CASES[2]]) {
      const log = LOGS[c.log];
      await openReplay(page, c.activity, c.stage);
      await sceneReady(page);
      await page.evaluate(() => window.__cloudiatorReplay!.pause());
      const times = [...new Set(log.events.map(e => e.elapsedMs))];
      for (const t of times) for (const offset of [-120, 20, 200]) if (t + offset >= 0) await expectStagedCorrectly(page, log, t + offset);
      for (const extra of [400, 900, 2000]) await expectStagedCorrectly(page, log, log.durationMs + extra);
      const crit = attacks(log).find(e => e.critical);
      if (crit) {
        await expectStagedCorrectly(page, log, crit.elapsedMs + 40);
        await page.screenshot({ path: testInfo.outputPath(`replay-${c.name}-critical.png`) });
      }
      const evade = attacks(log).find(e => e.evade);
      if (evade) {
        await expectStagedCorrectly(page, log, evade.elapsedMs + 60);
        await page.screenshot({ path: testInfo.outputPath(`replay-${c.name}-evade.png`) });
      }
      await expectStagedCorrectly(page, log, 0);
      await page.screenshot({ path: testInfo.outputPath(`replay-${c.name}-start.png`) });
      await expectStagedCorrectly(page, log, log.durationMs + 2000);
      await page.screenshot({ path: testInfo.outputPath(`replay-${c.name}-result.png`), fullPage: true });
    }
  });

  // Task 5: a replay draws each gladiator in its chosen look. The scene is built once, so it waits (at most 1.5 s) for the
  // looks, never swaps them mid-play, and draws the legacy look when the read fails or is late. Live mode, as a visitor.
  test.describe("fighters' looks", () => {
    test.skip(production, 'Live mode uses development-only intercepted Supabase transport.');
    // The tie bout: nobody wears head gear, so every chosen hair style is drawn (a helmet or hood hides it).
    const log = LOGS.tie;
    const [aster, cassia] = log.participants;
    const activityId = REPLAY_FIXTURES.tie.activityId;
    const livePage = `/replay/?activity=${activityId}`;
    const FEMALE: Appearance = { body: 'female', hair: 'ponytail', skin: 4, hairColor: 3, cloth: 11 };
    const BALD: Appearance = { body: 'male', hair: 'bald', skin: 1, hairColor: 1, cloth: 1 };
    const actor = (p: BattleLog['participants'][number], appearance: Appearance | null): PublicActor => ({ ...worldFixture.actors[0], gladiatorId: p.gladiatorId!, name: p.name, appearance });
    async function liveReplay(context: Parameters<typeof routeLiveReads>[0], actors: PublicActor[]) {
      const at = worldFixture.serverNowMs, fought = at - 30 * 60_000;
      const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [
        { id: `${activityId}:1`, kind: 'bout', revealedAtMs: fought, startedAtMs: fought, endsAtMs: fought + log.durationMs, label: 'Bout: tie', battleLog: log },
      ] };
      return routeLiveReads(context, { world: { ...worldFixture, revision: 'looks-1', actors }, timelines: { [activityId]: timeline } });
    }
    /** The batched look reads (an `in` filter on the actor projection); the camp's own world reads have none. */
    const lookReads = (live: LiveTransport) => live.requests.filter(r => r.table === 'world_actor_reads' && r.query.get('gladiator_id')?.startsWith('in.'));
    const fighters = async (page: Page) => (await page.evaluate(() => window.__cloudiatorBattle!.debug()))!.fighters;
    const layersOf = async (page: Page) => (await fighters(page)).map(f => f.layers);
    const tintOf = (layers: DebugFighter['layers'], id: string) => layers.find(l => l.id === id)?.tint;
    /** The legacy look: the male body, its clothes and short hair, in the colours the id hashes to. */
    function expectLegacy(layers: DebugFighter['layers'], gladiatorId: string) {
      const t = tintFor(gladiatorId);
      expect(layers.map(l => l.id)).toEqual(expect.arrayContaining(['body', 'cloth', 'hair']));
      expect(layers.map(l => l.id).filter(id => /-(female|long|ponytail)$/.test(id))).toEqual([]);
      expect([tintOf(layers, 'body'), tintOf(layers, 'cloth'), tintOf(layers, 'hair')]).toEqual([t.skin, t.cloth, t.hair]);
    }
    /** The looks never change while the replay plays: the same layers and colours at the start, mid-fight, at the end and after a seek back. */
    async function expectLooksConstant(page: Page) {
      const first = await layersOf(page);
      for (const at of [0, 1_500, Math.floor(log.durationMs / 2), log.durationMs, 400]) {
        await page.evaluate(ms => window.__cloudiatorReplay!.seek(ms), at);
        await nextFrames(page);
        expect(await layersOf(page), `looks at ${at} ms`).toEqual(first);
      }
    }

    test("waits for the fighters' looks, then draws them and keeps them for the whole replay", async ({ page, context }, testInfo) => {
      const live = await liveReplay(context, [actor(aster, FEMALE), actor(cassia, BALD)]);
      const release = live.hold('world_actor_reads');
      await page.goto(livePage);
      // Polled every 25 ms: the default backoff can notice the read up to about 1 s late (final review item 2).
      await expect.poll(() => lookReads(live).length, { timeout: 45_000, intervals: [25] }).toBe(1);
      // Timed from the read's own arrival at the route, which the page's 1.5 s wait started just before.
      const asked = lookReads(live)[0].at;
      // The page, its controls and its log are already there; only the scene waits for the looks (one batched read for both).
      await expect(page.getByRole('heading', { level: 1, name: 'Aster vs Cassia' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Skip to the result' })).toBeVisible();
      await expect(page.getByText('Setting the stage…')).toBeVisible();
      // Well within the 1.5 s wait, long enough for a scene that was mounted at once to have started (it loads Phaser first).
      await page.waitForTimeout(Math.max(0, asked + 500 - Date.now()));
      const mounted = await page.evaluate(() => !!window.__cloudiatorBattle);
      expect(Date.now() - asked, 'checked inside the 1.5 s wait').toBeLessThan(LOOKS_TIMEOUT_MS - 250);
      expect(mounted, 'the scene must not mount before the looks arrive').toBe(false);
      expect(await page.locator('canvas').count()).toBe(0);
      await expect(page.getByText('Setting the stage…')).toBeVisible();
      const query = lookReads(live)[0].query;
      expect(query.get('gladiator_id')).toBe(`in.(${aster.gladiatorId},${cassia.gladiatorId})`);
      expect(query.get('select')).toBe('gladiator_id,appearance:actor->appearance,title:actor->>title,skin:actor->looks->>skin,looks:actor->looks');
      release();
      await sceneReady(page);
      const [left, right] = await fighters(page);
      // Aster: the chosen female body, clothes and ponytail, in the chosen colours; Cassia: bald, so no hair layer at all.
      expect(left.layers.map(l => l.id)).toEqual(expect.arrayContaining(['body-female', 'cloth-female', 'hair-ponytail']));
      expect(left.layers.map(l => l.id).filter(id => ['body', 'cloth', 'hair'].includes(id))).toEqual([]);
      expect([tintOf(left.layers, 'body-female'), tintOf(left.layers, 'cloth-female'), tintOf(left.layers, 'hair-ponytail')])
        .toEqual([SKIN_TONES[4].tint, CLOTH_COLOURS[11].tint, HAIR_COLOURS[3].tint]);
      expect(right.layers.map(l => l.id)).toEqual(expect.arrayContaining(['body', 'cloth']));
      expect(right.layers.some(l => l.id.startsWith('hair'))).toBe(false);
      expect([tintOf(right.layers, 'body'), tintOf(right.layers, 'cloth')]).toEqual([SKIN_TONES[1].tint, CLOTH_COLOURS[1].tint]);
      await expectLooksConstant(page);
      expect(lookReads(live), 'one batched read for the whole replay').toHaveLength(1);
      await page.evaluate(() => window.__cloudiatorReplay!.seek(900));
      await nextFrames(page);
      await page.screenshot({ path: testInfo.outputPath('replay-chosen-looks.png') });
    });

    test('mounts with the legacy look when the read is late, and ignores the late answer', async ({ page, context }) => {
      const live = await liveReplay(context, [actor(aster, FEMALE), actor(cassia, BALD)]);
      const release = live.hold('world_actor_reads');
      await page.goto(livePage);
      await expect.poll(() => lookReads(live).length, { timeout: 45_000, intervals: [25] }).toBe(1);
      // Timed from the read's own arrival at the route (the page's wait started just before it), not from when the poll saw it.
      const asked = lookReads(live)[0].at;
      await sceneReady(page);
      // The read is held, so the scene could only mount once the wait ran out (1.5 s; the margin covers the request's travel).
      expect(Date.now() - asked, 'waited for the looks').toBeGreaterThanOrEqual(1_000);
      const [left, right] = await fighters(page);
      expectLegacy(left.layers, aster.gladiatorId!);
      expectLegacy(right.layers, cassia.gladiatorId!);
      // The answer arrives mid-play: nothing is redrawn, not now and not at any later position.
      release();
      await page.waitForTimeout(1_000);
      expect(await layersOf(page)).toEqual([left.layers, right.layers]);
      await expectLooksConstant(page);
      expect(lookReads(live)).toHaveLength(1);
    });

    test('mounts with the legacy look when the read fails, and the replay still plays', async ({ page, context }) => {
      const live = await liveReplay(context, [actor(aster, FEMALE), actor(cassia, BALD)]);
      live.fail('world_actor_reads');
      await page.goto(livePage);
      await sceneReady(page);
      const [left, right] = await fighters(page);
      expectLegacy(left.layers, aster.gladiatorId!);
      expectLegacy(right.layers, cassia.gladiatorId!);
      expect(lookReads(live).length).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Skip to the result' }).click();
      expect(await replayState(page)).toMatchObject({ finished: true, hp: [...log.finalHp], winnerId: log.winnerId });
    });

    test('a replay over the camp reads both skins and keeps the fallback for a fighter with no row', async ({ page, context }) => {
      // The camp already has Aster's appearance. Cassia has no row and is drawn with her legacy look.
      const live = await liveReplay(context, [actor(aster, FEMALE)]);
      await page.goto(`/game/?view=replay&activity=${activityId}`);
      await sceneReady(page);
      const [left, right] = await fighters(page);
      expect(left.layers.map(l => l.id)).toEqual(expect.arrayContaining(['body-female', 'cloth-female', 'hair-ponytail']));
      expect(tintOf(left.layers, 'body-female')).toBe(SKIN_TONES[4].tint);
      expectLegacy(right.layers, cassia.gladiatorId!);
      const reads = lookReads(live);
      expect(reads).toHaveLength(1);
      expect(reads[0].query.get('gladiator_id')).toBe(`in.(${aster.gladiatorId},${cassia.gladiatorId})`);
      await page.evaluate(() => window.__cloudiatorReplay!.seek(1_000));
      await nextFrames(page);
      expect(await layersOf(page)).toEqual([left.layers, right.layers]);
    });

    test('a replay over the camp reads current skins once when the camp holds both fighters', async ({ page, context }) => {
      const live = await liveReplay(context, [actor(aster, FEMALE), actor(cassia, null)]);
      await page.goto(`/game/?view=replay&activity=${activityId}`);
      await sceneReady(page);
      const [left, right] = await fighters(page);
      expect(left.layers.map(l => l.id)).toContain('body-female');
      expectLegacy(right.layers, cassia.gladiatorId!);
      expect(lookReads(live)).toHaveLength(1);
    });

    test('holds the current skin during a replay and restores the normal outfit when reopened after revocation', async ({ page, context }) => {
      const normal = { ...actor(aster, FEMALE), looks: { banner: null, pet: null, skin: null } };
      const wearing: PublicActor = { ...normal, looks: { ...normal.looks, skin: 'ashroad-ronin' } };
      const other = actor(cassia, BALD);
      const live = await liveReplay(context, [wearing, other]);
      await page.goto(livePage);
      await sceneReady(page);
      expect((await layersOf(page))[0].map(layer => layer.id)).toEqual(['body-female', 'skin-ashroad-ronin-female', 'hair-ponytail', 'held']);
      live.setWorld({ ...worldFixture, revision: 'looks-2', actors: [normal, other] });
      await expectLooksConstant(page);
      await page.reload();
      await sceneReady(page);
      expect((await layersOf(page))[0].map(layer => layer.id)).toContain('cloth-female');
      expect((await layersOf(page))[0].map(layer => layer.id)).not.toContain('skin-ashroad-ronin-female');
      expect(lookReads(live)).toHaveLength(2);
    });

    test('the fixture preview reads looks from its own world, with no network', async ({ page }) => {
      const backend: string[] = [];
      page.on('request', request => { if (request.url().startsWith(SUPABASE_URL)) backend.push(request.url()); });
      await openReplay(page, REPLAY_FIXTURES.tie.activityId);
      await sceneReady(page);
      const [left, right] = await fighters(page);
      // The fixture world's gladiators have the legacy look.
      expectLegacy(left.layers, aster.gladiatorId!);
      expectLegacy(right.layers, cassia.gladiatorId!);
      expect(backend).toEqual([]);
    });
  });
});

// Patch 1.7 Task 12: the replay header shows each fighter's worn title under its name, read once from the public actor projection
// (the camp scene uses the titles its world actors already hold). An NPC has none; a failed read shows the replay without titles.
test.describe("fighters' titles in the replay header", () => {
  test.skip(production, 'Replays need the fixture timelines or the routed transport, which production exports never include.');
  const log = LOGS.tie;
  const [aster, cassia] = log.participants;
  const activityId = REPLAY_FIXTURES.tie.activityId;
  const actor = (p: BattleLog['participants'][number], title: string | null): PublicActor =>
    ({ ...worldFixture.actors[0], gladiatorId: p.gladiatorId!, name: p.name, title });
  async function liveReplay(context: Parameters<typeof routeLiveReads>[0], actors: PublicActor[]) {
    const at = worldFixture.serverNowMs, fought = at - 30 * 60_000;
    const timeline: RevealedTimeline = { activityId, serverNowMs: at, visibleThroughMs: at, stages: [
      { id: `${activityId}:1`, kind: 'bout', revealedAtMs: fought, startedAtMs: fought, endsAtMs: fought + log.durationMs, label: 'Bout: tie', battleLog: log },
    ] };
    return routeLiveReads(context, { world: { ...worldFixture, revision: 'titles-1', actors }, timelines: { [activityId]: timeline } });
  }
  // The titles come back in the one look read (select carries both columns); no request of their own.
  const titleReads = (live: LiveTransport) => live.requests.filter(r => r.table === 'world_actor_reads' && r.query.get('select')?.includes('title'));
  const headerTitles = (page: Page) => page.locator('[data-fighter-title]');

  test("the replay page reads the two fighters' titles once, as a visitor, and shows them under the names", async ({ page, context }, testInfo) => {
    const live = await liveReplay(context, [actor(aster, 'founder'), actor(cassia, 'lion')]);
    await page.goto(`/replay/?activity=${activityId}`);
    await sceneReady(page);
    await expect(headerTitles(page)).toHaveText(['Founder', 'Lion of the Arena']);
    // Under each name, in the fighter's own column, in gold italic.
    const [left, right] = await page.locator('[data-fighter-title]').evaluateAll(nodes => nodes.map(n => ({ name: n.previousElementSibling?.textContent ?? '', style: getComputedStyle(n),
      text: n.textContent, align: getComputedStyle(n.parentElement!).textAlign, y: n.getBoundingClientRect().top, nameBottom: n.previousElementSibling!.getBoundingClientRect().bottom })).map(o =>
      ({ name: o.name, text: o.text, color: o.style.color, font: o.style.fontStyle, align: o.align, below: o.y >= o.nameBottom - 1 })));
    expect(left).toMatchObject({ text: 'Founder', color: 'rgb(230, 180, 80)', font: 'italic', below: true });
    expect(left.name).toContain('Aster');
    expect(right).toMatchObject({ text: 'Lion of the Arena', align: 'right', below: true });
    expect(right.name).toContain('Cassia');
    expect(titleReads(live), 'one read for both fighters').toHaveLength(1);
    expect(titleReads(live)[0].query.get('gladiator_id')).toContain(aster.gladiatorId!);
    expect(titleReads(live)[0].query.get('gladiator_id')).toContain(cassia.gladiatorId!);
    await page.waitForTimeout(500);
    expect(titleReads(live)).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await captureTaskShot(page, `task12-replay-header-${testInfo.project.name.includes('mobile') ? '360' : 'desktop'}.png`);
  });

  test('a failed read shows the replay without titles, and a fighter without one shows none', async ({ page, context }) => {
    const live = await liveReplay(context, [actor(aster, 'founder'), actor(cassia, 'lion')]);
    live.fail('world_actor_reads');
    await page.goto(`/replay/?activity=${activityId}`);
    await sceneReady(page);
    await expect(page.getByRole('heading', { name: /Aster vs Cassia/ })).toBeVisible();
    expect(titleReads(live).length).toBeGreaterThan(0);
    await expect(headerTitles(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Skip to the result' }).click();
    expect(await replayState(page)).toMatchObject({ finished: true, winnerId: log.winnerId });
  });

  test("an id this client does not know (a newer server's title) shows nothing", async ({ page, context }) => {
    await liveReplay(context, [actor(aster, 'a-title-from-a-newer-server'), actor(cassia, 'lion')]);
    await page.goto(`/replay/?activity=${activityId}`);
    await sceneReady(page);
    await expect(headerTitles(page)).toHaveText(['Lion of the Arena']);
  });

  test('the replay over the camp shows the titles its world actors hold, with no request beyond the skin look batch', async ({ page, context }) => {
    const live = await liveReplay(context, [actor(aster, 'founder'), actor(cassia, 'lion')]);
    await page.goto(`/game/?view=replay&activity=${activityId}`);
    await sceneReady(page);
    await expect(headerTitles(page)).toHaveText(['Founder', 'Lion of the Arena']);
    expect(titleReads(live)).toHaveLength(1);
  });

  test("the fixture preview shows Aster's title and an NPC fighter has none", async ({ page }) => {
    await openReplay(page, REPLAY_FIXTURES.npc.activityId);
    await sceneReady(page);
    await expect(headerTitles(page)).toHaveText(['Founder']);
    await expect(page.locator('[data-fighter-title]').first().locator('xpath=ancestor::div[1]')).toContainText('Aster');
  });
});
