import { captureTaskShot } from './task-shots';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from './fixtures';
import type { BattleLog } from '../../supabase/functions/_shared/contracts/events';
import type { PublicActor, TournamentView } from '../../supabase/functions/_shared/contracts/reads';
import { ARENA_GLADIATORS } from '../fixtures/arena-ids';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { recordMeasurement } from '../fixtures/measurements';
import { TOURNAMENT_KEYS, TOURNAMENTS, tournamentAsOf, type TournamentKey } from '../fixtures/tournament-ids';
import { largeTournament, tournamentCampActors } from '../fixtures/tournament-build';
import { SLOT_MS, SUPABASE_URL, emptyWorld, isPresence, routeLiveReads, seedSession } from './live-routes';
import { forbidRemote } from './remote';
import { closeMenu, expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import { noHorizontalScroll } from './a11y-helpers';
import { storeClock } from './slot-time';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const MIN = 60_000;
const VIEWS = Object.fromEntries(TOURNAMENT_KEYS.map(key => [key, JSON.parse(readFileSync(`tests/fixtures/tournaments/${key}.json`, 'utf8')) as TournamentView])) as Record<TournamentKey, TournamentView>;
const startOf = (key: TournamentKey) => TOURNAMENTS[key].startsAtMs;
/** Round r of R reveals at ceil(80 min × r / (R + 1)) after the start (written independently of the panel). */
const revealOf = (key: TournamentKey, round: number) => {
  const rounds = Math.max(...VIEWS[key].bouts.map(b => b.round));
  return startOf(key) + Math.ceil(80 * MIN * round / (rounds + 1));
};
const ASTER = ARENA_GLADIATORS.aster.id;
const worldFixtureActor = worldFixture.actors[0];
// Patch 1.6 (spec "Tournament entry stamina" and "Tournament prizes"), word for word: the fixture preview's rules are v2; the live transport's v1 unless a test sets v2.
const V1_PRIZES = 'Gold prizes for 1st · 2nd · semifinal: 100 · 60 · 30 in every league. Renown: 50, 30, 15, and 5 for the others, plus 10 a won bout and 2 a lost one.';
const V2_PRIZES = 'Gold prizes by league, for 1st · 2nd · semifinal: Bronze 40 · 24 · 12, Silver 60 · 36 · 18, Gold 80 · 48 · 24, Champion 100 · 60 · 30. '
  + 'Renown in every league: 50, 30, 15, and 5 for the others, plus 10 a won bout and 2 a lost one.';
const V2_ENTRY = 'Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. '
  + 'If no bracket forms, regular Arena still costs 25 stamina and needs enough stamina.';
test.describe('final review regressions', () => {
  test.skip(production, 'These regressions require the development fixture or routed transport.');
for (const future of [false, true]) test(`final R1 refreshes live bracket publication for ${future ? 'addressed future bout with delayed publication' : 'playing quarterfinal without restarting it'}`, async ({ page, context }) => {
  const view = VIEWS.completed, first = view.bouts.find(b => b.round === 1)!, semi = view.bouts.find(b => b.round === 2)!;
  let at = revealOf('completed', 2) - 1000;
  const partial = structuredClone(view); for (const bout of partial.bouts) if (bout.round > 1) bout.revealedResult = null;
  const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [partial], serverNowMs: () => at });
  await page.goto(`/game/?view=bout&tournament=${view.id}&bout=${future ? semi.id : first.id}&from=tournaments`);
  await page.waitForFunction(() => !!window.__cloudiatorShell);
  await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), at);
  const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
  if (future) await expect(replay).toContainText('This replay is not available yet');
  else { await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapters === 4); await page.evaluate(() => { window.__cloudiatorReplay!.pause(); window.__cloudiatorReplay!.seek(1000); }); }
  if (!future) live.setTournaments([view]);
  at = revealOf('completed', 2) + 30000;
  await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), at);
  await expect.poll(() => live.count('tournament_views')).toBe(2);
  if (future) {
    await expect(replay).toContainText('This replay is not available yet'); live.setTournaments([view]);
    at += 30001; await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), at);
    await expect.poll(() => live.count('tournament_views')).toBe(3);
  }
  await expect.poll(() => page.evaluate(() => window.__cloudiatorReplay?.state().chapters)).toBe(6);
  if (!future) expect(await page.evaluate(() => window.__cloudiatorReplay!.state())).toMatchObject({ battleId: first.id, playing: false, positionMs: 1000 });
  else expect(await page.evaluate(() => window.__cloudiatorReplay!.state().battleId)).toBe(semi.id);
  const logs = live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.has('bout_id'));
  expect(logs).toHaveLength(1);
});

test('final R6 bracket Up next names the next pair and round then disappears at Final', async ({ page, context }, testInfo) => {
  const view = VIEWS.completed, at = view.endsAtMs + MIN;
  const first = view.bouts.find(b => b.round === 1 && b.position === 0)!, next = view.bouts.find(b => b.round === 1 && b.position === 1)!;
  await quietArrivals(context);
  await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
  await page.goto(`/game/?view=bout&tournament=${view.id}&bout=${first.id}&from=tournaments`);
  await page.waitForFunction(() => !!window.__cloudiatorReplay);
  const replay = page.getByRole('dialog', { name: 'Replay', exact: true }), up = replay.locator('[data-up-next]');
  await expect(up).toContainText(`${next.revealedResult!.participants[0].name} vs ${next.revealedResult!.participants[1].name} · Quarterfinal`);
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true && window.__cloudiatorBattle?.debug()?.ready === true);
  await page.screenshot({ path: testInfo.outputPath('bracket-up-next-loaded.png') });
  await up.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('bracket-up-next-visible.png') });
  await replay.evaluate(element => element.scrollTo(0, 0));
  const mobile = testInfo.project.name.includes('mobile');
  await expect(up.getByRole('button')).toHaveCount(mobile ? 0 : 1);
  const length = await page.evaluate(() => history.length);
  if (!mobile) await up.getByRole('button').click();
  else await replay.getByRole('group', { name: 'Replay controls', exact: true }).getByRole('button', { name: 'Next bout', exact: true }).click();
  await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, next.id);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(up.getByRole('button')).toHaveCount(0);
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('bracket-up-next-360.png') });
  await page.evaluate(id => { const url = new URL(location.href); url.searchParams.set('bout', id); history.replaceState(null, '', url); }, view.bouts.find(b => b.round === 3)!.id);
  await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapter === 6);
  await expect(up).toHaveCount(0);
  await expect(replay.getByRole('group', { name: 'Replay controls', exact: true })).toContainText('7 / 7');
  await page.screenshot({ path: testInfo.outputPath('bracket-final-360.png') });
  await replay.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
  await closeMenu(page);
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true);
  await page.screenshot({ path: testInfo.outputPath('camp-loaded-360.png') });
  if (!mobile) { await page.setViewportSize({ width: 1280, height: 720 }); await page.screenshot({ path: testInfo.outputPath('camp-loaded-desktop.png') }); }
});

});

const card = (page: Page) => page.locator('article[data-status]');
/** Patch 1.9 Task 31: the entrants are paged (6 a page); a test that reads all 8 chooses Show 10 in that list's own bar. */
const allEntrants = async (scope: Locator) => { await scope.getByRole('region', { name: 'Entrants' }).getByRole('combobox', { name: 'Rows per page' }).selectOption('10'); };
const panelState = (page: Page) => page.evaluate(() => window.__cloudiatorTournaments!.state());

async function openTournaments(page: Page) {
  await quietArrivals(page.context());
  await page.goto('/game/?mode=fixture');
  // The camp ready and the owner shown first, as every other spec opens the fixture camp: a menu tapped while the page is
  // still starting can be lost or replaced (the phone layout failed this way in two gate runs on 2026-10-24).
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await expectOwnerShown(page, 'Aster');
  await openMenu(page, 'Tournaments');
  await expect(page.getByRole('heading', { name: 'Tournaments', level: 2 })).toBeVisible({ timeout: 45_000 });
}
/**
 * The plan's helper: opens a sample tournament with the shared display clock held at a moment of its slot. Opening a
 * sample holds its bracket at the sample's projection time, so the clock is set after the sample is open.
 */
const tournamentFlow = {
  async openAt(page: Page, key: TournamentKey, ms: number) {
    if (!(await page.evaluate(() => !!window.__cloudiatorTournaments))) await openTournaments(page);
    const id = VIEWS[key].id;
    if ((await page.evaluate(() => window.__cloudiatorTournaments!.state()?.id ?? null)) !== id) {
      await page.getByRole('button', { name: TOURNAMENTS[key].label, exact: true }).click();
    }
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), ms);
    await page.waitForFunction(({ id, t }) => {
      const s = window.__cloudiatorTournaments!.state();
      return !!s && s.id === id && Math.abs(s.now - t) < 1;
    }, { id, t: ms });
  },
  openAtMinute(page: Page, key: TournamentKey, minute: number) { return this.openAt(page, key, startOf(key) + minute * MIN); },
  /** Just before round `round` of the started `opening` tournament reveals. */
  openBeforeRound(page: Page, round: number, key: TournamentKey = 'opening') { return this.openAt(page, key, revealOf(key, round) - 1000); },
  /** Winner ids shown anywhere visible on the page. */
  visibleWinnerIds: (page: Page) => page.locator('[data-winner-id]:visible').evaluateAll(els => [...new Set(els.map(e => e.getAttribute('data-winner-id')!))]),
};

// The expected times below are written in the 24-hour form (Patch A item 7: the clock setting decides, and the browser's own locale is 12-hour).
test.beforeEach(({ context }) => storeClock(context, '24'));

test('the request guard accepts the test origin on any dev port and still flags Supabase', () => {
  for (const origin of ['http://127.0.0.1:3100', 'http://127.0.0.1:3200', 'http://127.0.0.1:4173']) {
    const handlers: ((request: { url(): string }) => void)[] = [];
    const page = { on: (_event: string, handler: (request: { url(): string }) => void) => { handlers.push(handler); } } as unknown as Page;
    const seen = forbidRemote(page, origin);
    for (const url of [`${origin}/_next/static/chunks/app.js`, `${origin}/game/?mode=fixture`, 'data:image/png;base64,AAAA', 'http://127.0.0.1:54321/rest/v1/x']) handlers.forEach(h => h({ url: () => url }));
    expect(seen, origin).toEqual(['http://127.0.0.1:54321/rest/v1/x']);
  }
});

test.describe('tournament registration and brackets', () => {
  test.skip(production, 'The tournament samples need the fixture preview, which production exports never include.');
  test.use({ timezoneId: 'UTC' });

  test('scrolls the tournament menu when the wheel is over a fully visible Entrants list', async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await tournamentFlow.openAtMinute(page, 'completed', 85);
    const body = page.getByRole('dialog', { name: 'Tournaments', exact: true }).getByTestId('menu-body');
    const list = body.getByRole('region', { name: 'Entrants' }).getByRole('list');
    await list.hover();
    const before = await body.evaluate(element => ({
      position: element.scrollTop, maximum: element.scrollHeight - element.clientHeight,
    }));
    expect(before.maximum).toBeGreaterThan(before.position);
    await page.mouse.wheel(0, 240);
    await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(before.position);
  });

  // Task 31 fix round 1 (M-C): the 8-placement settled bracket of the unit test: page 1 holds six, page 2 the two 5th places.
  test('pages the settled bracket placements, page 2 holding the rest', async ({ page }) => {
    await tournamentFlow.openAtMinute(page, 'completed', 85);
    const table = card(page).getByRole('table', { name: 'Placements' });
    const bar = table.locator('xpath=ancestor::*[@data-paging-scope][1]').getByRole('navigation', { name: 'Placement pages', exact: true });
    await expect(table.locator('tbody tr')).toHaveText([/1\s*Varro/, /2\s*Severus/, /3\s*Cassia/, /3\s*Decimus/, /5\s*Aster/, /5\s*Aurelia/]);
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveText([/5\s*Bellator/, /5\s*Corvina/]);
  });

  test('keeps every future result hidden before round 1 (plan Step 1)', { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
    const remote = forbidRemote(page, baseURL);
    await tournamentFlow.openBeforeRound(page, 1);
    await expect(page.getByText('Result preparing')).toBeVisible();
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
    await expect(page.getByLabel('Automatically enter tournaments')).not.toBeChecked();
    // Entrants, the bracket shape and the seeded first round are public from the start; the results wait for the round.
    await expect(card(page)).toContainText('8-slot bracket · 3 rounds · 0 byes');
    await allEntrants(card(page));
    await expect(card(page).getByRole('region', { name: 'Entrants' }).getByRole('listitem')).toHaveCount(8);
    const named = (id: string | null) => VIEWS.opening.entrants.find(e => e.gladiatorId === id)!.name;
    const slots = VIEWS.opening.bracket!.slots;
    for (let p = 0; p < 4; p += 1) await expect(card(page).getByRole('tabpanel')).toContainText(`${named(slots[2 * p])} vs ${named(slots[2 * p + 1])}`);
    await expect(card(page)).not.toContainText('Pairings are revealed');
    await expect(card(page)).toContainText('You are entered. Your first bout is revealed at Wed 7 Oct, 19:00 UTC.');
    await expect(card(page).getByRole('button', { name: /Watch replay/ })).toHaveCount(0);
    // Even a view holding every result shows none before its round's reveal time.
    await tournamentFlow.openAt(page, 'completed', revealOf('completed', 1) - 1000);
    await expect(page.getByText('Result preparing')).toBeVisible();
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
    await card(page).screenshot({ path: testInfo.outputPath('tournament-before-round-1.png') });
    expect(remote).toEqual([]);
  });

  test('Watch replay plays the bout full screen with the bracket as chapters, and ← Tournaments returns', async ({ page }) => {
    await openTournaments(page);
    await page.getByRole('button', { name: TOURNAMENTS.completed.label, exact: true }).click();
    await card(page).getByRole('button', { name: 'Watch replay of Severus vs Varro' }).click();
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toBeVisible();
    await expect(replay).toContainText('TOURNAMENT · BRONZE · FINAL');
    expect(new URL(page.url()).searchParams.get('from')).toBe('tournaments');
    expect(new URL(page.url()).searchParams.get('tournament')).toBe(VIEWS.completed.id);
    expect(new URL(page.url()).searchParams.get('bout')).toMatch(/:3:0$/);
    if (!(await page.evaluate(() => matchMedia('(hover: none), (max-width: 480px)').matches))) {
      await expect(replay.getByRole('list', { name: 'Chapters' }).getByRole('button')).toHaveText(['QF 1', 'QF 2', 'QF 3', 'QF 4', 'SF 1', 'SF 2', 'Final']);
      await expect(replay.getByRole('button', { name: 'Final', exact: true })).toHaveAttribute('aria-current', 'step');
    }
    await expect(replay.locator('[data-bout-counter]')).toHaveCount(0);
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapter === 6);
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true);
    await captureTaskShot(page, 'bracket-' + test.info().project.name + '.png');
    const before = await page.evaluate(() => history.length);
    await replay.getByRole('button', { name: 'Previous bout', exact: true }).click();
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapter === 5);
    expect(new URL(page.url()).searchParams.get('bout')).toMatch(/:2:1$/);
    expect(await page.evaluate(() => history.length)).toBe(before);
    await page.reload();
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapter === 5);
    await page.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Tournaments', level: 2 })).toBeVisible();
  });

  // Task 28 (Avi, 2026-11-13: "for the tournaments, change the scene as well, the battle ground and the crowd"; variant C,
  // "League Stands"): a bracket bout plays in the tournament arena, and an Arena bout opened the same way keeps the Arena, on the
  // same stage (size, floor row and feet).
  test('plays a bracket bout in the tournament arena and an Arena bout in the Arena, on the same stage', { tag: '@render' }, async ({ page }, testInfo) => {
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    const firstBlow = (log: BattleLog) => log.events.find(e => e.kind === 'attack')!.elapsedMs + 150;
    const staged = async (at: number, shot: string) => {
      await page.waitForFunction(() => window.__cloudiatorBattle?.debug()?.ready === true, null, { timeout: 45_000 });
      await page.evaluate(ms => { window.__cloudiatorReplay!.pause(); window.__cloudiatorReplay!.seek(ms); }, at);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
      const d = (await page.evaluate(() => window.__cloudiatorBattle!.debug()))!;
      expect(d.positionMs).toBe(at);
      await captureTaskShot(replay.getByRole('img', { name: /^Close-up of / }), `${shot}-stage-${testInfo.project.name}.png`);
      await captureTaskShot(page, `${shot}-page-${testInfo.project.name}.png`);
      return d;
    };
    await openTournaments(page);
    await page.getByRole('button', { name: TOURNAMENTS.completed.label, exact: true }).click();
    await card(page).getByRole('button', { name: 'Watch replay of Severus vs Varro' }).click();
    await expect(replay).toContainText('TOURNAMENT · BRONZE · FINAL');
    const final = VIEWS.completed.bouts.find(b => b.round === 3)!.revealedResult!.battleLog!;
    const tournament = await staged(firstBlow(final), 'tournament');
    expect(tournament.backdrop).toBe('tournament');
    expect(tournament.fighters.map(f => f.name)).toEqual(final.participants.map(p => p.name));
    // Another chapter of the bracket (a semifinal) is a tournament bout too.
    await replay.getByRole('button', { name: 'Previous bout', exact: true }).click();
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapter === 5);
    await page.waitForFunction(() => window.__cloudiatorBattle?.debug()?.ready === true, null, { timeout: 45_000 });
    expect((await page.evaluate(() => window.__cloudiatorBattle!.debug()))!.backdrop).toBe('tournament');
    await page.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
    await expect(replay).toHaveCount(0);

    // An Arena bout, opened in the same full-screen viewer, keeps the Arena.
    const pvp = JSON.parse(readFileSync('tests/fixtures/battles/pvp.json', 'utf8')) as BattleLog;
    await page.evaluate(activityId => window.__cloudiatorCamp!.emit('view-replay', { activityId }), REPLAY_FIXTURES.pvp.activityId);
    await expect(replay).toBeVisible();
    await expect(replay.getByRole('heading', { name: `${pvp.participants[0].name} vs ${pvp.participants[1].name}` })).toBeVisible();
    const arena = await staged(firstBlow(pvp), 'arena');
    expect(arena.backdrop).toBe('arena');
    expect(arena.fighters.map(f => f.name)).toEqual(pvp.participants.map(p => p.name));
    // The same stage: the backdrop's size and place, and the fighters' feet on its floor row at the same 3x scale.
    expect(arena.layout).toEqual(tournament.layout);
    expect(arena.fighters.map(f => [f.scaleX, f.scaleY])).toEqual(tournament.fighters.map(f => [f.scaleX, f.scaleY]));
  });

  test('reveals each round on the display clock, shows the owner’s loss and spectating, and opens a completed bout full screen', { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
    const remote = forbidRemote(page, baseURL);
    await tournamentFlow.openAtMinute(page, 'completed', 20 + 5 / 60);
    await expect(card(page).getByText('Bout in progress')).toHaveCount(4);
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
    await expect(card(page)).toContainText('Your bout is being fought now.');
    await tournamentFlow.openAtMinute(page, 'completed', 30);
    expect((await tournamentFlow.visibleWinnerIds(page)).sort()).toEqual(VIEWS.completed.bouts.filter(b => b.round === 1).map(b => b.revealedResult!.winnerId).sort());
    await expect(card(page)).toContainText('You were eliminated in the Quarterfinals. You stay in the tournament as a spectator until it ends at Sat 26 Sep, 20:00 UTC; this slot has no other activity for you.');
    await allEntrants(card(page));
    const aster = card(page).getByRole('region', { name: 'Entrants' }).getByRole('listitem').filter({ hasText: 'Aster' });
    await expect(aster).toContainText('Eliminated in the Quarterfinals · spectating');
    // The semifinals are not revealed yet: their sides are the winners already shown, their results preparing.
    await card(page).getByRole('tab', { name: 'Semifinals' }).click();
    await expect(page.getByText('Result preparing')).toBeVisible();
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
    // A spectator watches the same full-screen replay, with no owner rewards.
    await tournamentFlow.openAtMinute(page, 'completed', 79);
    await card(page).getByRole('tab', { name: 'Final', exact: true }).click();
    await card(page).getByRole('button', { name: 'Watch replay of Severus vs Varro' }).click();
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay.getByRole('heading', { level: 2, name: 'Severus vs Varro' })).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().battleId === 'tournament:373010:bronze:3:0');
    await page.evaluate(() => { window.__cloudiatorReplay!.pause(); window.__cloudiatorReplay!.seek(999_999); });
    await expect(replay.getByRole('region', { name: 'Result' })).toContainText('Varro wins');
    await expect(replay).not.toContainText(/Rewards are credited|renown|gold|Rating [−+]/);
    expect(new URL(page.url()).pathname).toBe('/game/');
    await replay.screenshot({ path: testInfo.outputPath('tournament-spectator-replay.png') });
    await replay.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
    await expect(replay).toHaveCount(0);
    // Placements and the viewer's own credited reward only once settled at minute 80.
    await expect(card(page).getByRole('table')).toHaveCount(0);
    await tournamentFlow.openAtMinute(page, 'completed', 85);
    await expect(card(page).getByRole('table')).toContainText('Varro');
    await expect(card(page)).toContainText('Champion: Varro');
    await expect(card(page)).toContainText('Your placement: 5th. Credited: +7 renown.');
    await expect(card(page)).not.toContainText(/\+80|money|gold/);
    await card(page).screenshot({ path: testInfo.outputPath('tournament-placements.png') });
    expect(remote).toEqual([]);
  });

  test('moves between rounds with the arrow keys, Home and End', { tag: '@render' }, async ({ page }, testInfo) => {
    await tournamentFlow.openAtMinute(page, 'midway', 45);
    const tabs = card(page).getByRole('tablist', { name: 'Rounds' });
    await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Semifinals');
    await tabs.getByRole('tab', { selected: true }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tabs.getByRole('tab', { name: 'Quarterfinals' })).toBeFocused();
    await expect(tabs.getByRole('tab', { name: 'Quarterfinals' })).toHaveAttribute('aria-selected', 'true');
    await expect(card(page).getByRole('tabpanel')).toContainText('advances on a bye');
    await page.keyboard.press('End');
    await expect(tabs.getByRole('tab', { name: 'Final', exact: true })).toBeFocused();
    await expect(page.getByText('Result preparing')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(tabs.getByRole('tab', { name: 'Quarterfinals' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'Semifinals' })).toHaveAttribute('aria-selected', 'true');
    // Only the selected round's tab is in the Tab order.
    await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1);
    await card(page).screenshot({ path: testInfo.outputPath('tournament-byes-midway.png') });
  });

  test('rings a focused round tab and Watch replay with the panel’s gold outline', { tag: '@render' }, async ({ page }) => {
    // Task 23.4 review I1: a broken selector list had dropped the panel's own focus ring (3 px gold at a 2 px offset) from
    // the round tabs, Watch replay and the sample buttons, leaving the global ring at a 5 px offset.
    await tournamentFlow.openAtMinute(page, 'completed', 79);
    const ring = (locator: ReturnType<Page['locator']>) => locator.evaluate(el => {
      const style = getComputedStyle(el);
      return { focusVisible: el.matches(':focus-visible'), style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor };
    });
    // The gold is the shell's --gold token (2.0.4 part 3: #ffcf79, #f2c66b before).
    const panelRing = { focusVisible: true, style: 'solid', width: '3px', offset: '2px', color: 'rgb(255, 207, 121)' };
    const tabs = card(page).getByRole('tablist', { name: 'Rounds' });
    await tabs.getByRole('tab', { name: 'Semifinals', exact: true }).click();
    // The keyboard moves the focus, so it shows its ring.
    await page.keyboard.press('ArrowRight');
    const final = tabs.getByRole('tab', { name: 'Final', exact: true });
    await expect(final).toBeFocused();
    expect(await ring(final), 'the focused round tab').toEqual(panelRing);
    const watch = card(page).getByRole('button', { name: 'Watch replay of Severus vs Varro' });
    await watch.focus();
    await expect(watch).toBeFocused();
    expect(await ring(watch), 'the focused Watch replay').toEqual(panelRing);
  });

  test('says a toggle after the cutoff applies to the next tournament, and the preview keeps the box unchanged', async ({ page, baseURL }) => {
    const remote = forbidRemote(page, baseURL);
    await tournamentFlow.openAtMinute(page, 'opening', 5);
    const registration = page.getByRole('region', { name: 'Registration' });
    await expect(registration).toContainText('Entries for the tournament running now were fixed at its 18:40 UTC cutoff.');
    await expect(registration).toContainText('A change now applies from the next tournament, Sat 10 Oct, 18:40 UTC.');
    const box = page.getByLabel('Automatically enter tournaments');
    await box.click();
    await expect(registration.getByRole('status')).toHaveText('Registration changes are unavailable in this preview. Your setting is unchanged.');
    await expect(box).not.toBeChecked();
    await expect(box).toBeEnabled();
    expect(await page.evaluate(() => window.__cloudiatorTournaments!.commands())).toEqual(['set-tournament-opt-in']);
    // Before a cutoff the change would apply to the coming tournament.
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), startOf('upcoming') - 60 * MIN);
    await expect(registration).toContainText('A change now applies to the next tournament, Sat 10 Oct, 18:40 UTC, if it is saved before that cutoff.');
    await expect(registration).not.toContainText('were fixed');
    // The preview's rules are v2 (Patch 1.6): tournament entry needs no stamina.
    await expect(registration.getByRole('definition')).toHaveText(['Off', 'Rest (not Arena)', '104 · 0 stamina for tournament entry']);
    expect(await page.evaluate(() => window.__cloudiatorTournaments!.commands())).toEqual(['set-tournament-opt-in']);
    expect(remote).toEqual([]);
  });

  test('lists the active v2 entry rules ending with the league prizes, beside a settled tournament’s actual v1 credit', { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
    const remote = forbidRemote(page, baseURL);
    await tournamentFlow.openAtMinute(page, 'pair', 85);
    const registration = page.getByRole('region', { name: 'Registration' });
    const rules = registration.getByRole('listitem');
    await expect(rules).toHaveCount(7);
    await expect(rules.first()).toHaveText(V2_ENTRY);
    await expect(rules.nth(5)).toHaveText('Tournament entry costs 0 stamina. Every bout starts at full health, and an eliminated gladiator stays to spectate until the tournament ends.');
    await expect(rules.last()).toHaveText(V2_PRIZES);
    await expect(registration).not.toContainText(/needed at the cutoff|at least 25 stamina|costs stamina once/);
    // The pair final was settled under v1: Aster's credit is her own summary's 100 gold and 60 renown, not today's Bronze 40.
    await expect(card(page)).toContainText('Your placement: 1st. Credited: +100 gold, +60 renown.');
    await registration.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await captureTaskShot(page, `registration-${testInfo.project.name}-top.png`);
    await rules.last().scrollIntoViewIfNeeded();
    await captureTaskShot(page, `registration-${testInfo.project.name}.png`);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    await rules.last().scrollIntoViewIfNeeded();
    expect(await noHorizontalScroll(page)).toBe(true);
    await captureTaskShot(page, `registration-${testInfo.project.name}-360.png`);
    await page.setViewportSize(size);
    expect(remote).toEqual([]);
  });

  test('explains the one-entrant fallback: regular Arena this slot', { tag: '@render' }, async ({ page }, testInfo) => {
    await tournamentFlow.openAtMinute(page, 'insufficient', 30);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Not held: too few entrants');
    await expect(card(page)).toContainText('Only 1 gladiator qualified in the Gold league, so no bracket was held: that entrant fought regular Arena this slot (with an NPC opponent where needed).');
    await expect(card(page).getByRole('tablist')).toHaveCount(0);
    await card(page).screenshot({ path: testInfo.outputPath('tournament-one-entrant.png') });
    // A tournament that has not started shows neither entrants nor a bracket.
    await tournamentFlow.openAt(page, 'upcoming', startOf('upcoming') - 30 * MIN);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Scheduled');
    await expect(card(page)).toContainText('Entrants and the bracket are published at the start, Sat 10 Oct, 18:40 UTC.');
    await expect(page.getByRole('region', { name: 'Tournament schedule' }).getByRole('definition')).toHaveText(['Sat 10 Oct, 18:40 UTC', '30 min 0 s']);
  });

  test('marks a due round as preparing while its results are unpublished, and asks again', { tag: '@render' }, async ({ page }, testInfo) => {
    // The mid-way view was read at minute 45; by minute 65 its final is due but not published.
    await tournamentFlow.openAtMinute(page, 'midway', 65);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Processing results');
    await expect(card(page).getByRole('tab', { selected: true })).toHaveText('Final');
    await expect(page.getByText('Result preparing')).toBeVisible();
    await expect(card(page)).toContainText('These results were due at Sat 3 Oct, 19:40 UTC but are not published yet.');
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
    await expect(card(page).getByRole('tabpanel')).toContainText('Decimus vs Aurelia');
    await card(page).screenshot({ path: testInfo.outputPath('tournament-unavailable-round.png') });
    // The panel reads again every 30 s while a due round is missing.
    const reads = await page.evaluate(() => window.__cloudiatorTournaments!.reads());
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), startOf('midway') + 65 * MIN + 31_000);
    await page.waitForFunction(n => window.__cloudiatorTournaments!.reads() > n, reads);
  });

  test('says the owner’s due but unpublished result is not published yet, never that she advances', async ({ page }) => {
    // The opening view was read at minute 5; at minute 25 round 1 is due but unpublished.
    await tournamentFlow.openAtMinute(page, 'opening', 25);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Processing results');
    await expect(card(page)).toContainText('Your Quarterfinals result is not published yet. It appears here as soon as it is revealed.');
    await expect(card(page)).not.toContainText('You advance');
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([]);
  });

  test('holds each sample at the server time its view was projected at, so it shows what its label says', { tag: '@render' }, async ({ page }) => {
    await openTournaments(page);
    const shows: [TournamentKey, string, string][] = [
      ['opening', 'In progress', 'You are entered. Your first bout is revealed at Wed 7 Oct, 19:00 UTC.'],
      ['midway', 'In progress', 'Next reveal: Final, Sat 3 Oct, 19:40 UTC.'],
      ['late', 'In progress', 'Every round is revealed. Placements settle at minute 80, Wed 30 Sep, 20:00 UTC.'],
      ['completed', 'Completed', 'Your placement: 5th. Credited: +7 renown.'],
      ['pair', 'Completed', 'You are the champion of this tournament!'],
      ['insufficient', 'Not held: too few entrants', 'that entrant fought regular Arena this slot'],
      ['upcoming', 'Scheduled', 'Entrants and the bracket are published at the start, Sat 10 Oct, 18:40 UTC.'],
    ];
    for (const [key, status, detail] of shows) {
      await page.getByRole('button', { name: TOURNAMENTS[key].label, exact: true }).click();
      await expect(card(page).getByRole('status').filter({ hasText: /\S/ }), key).toHaveText(status);
      await expect(card(page), key).toContainText(detail);
      expect((await panelState(page))?.now, key).toBe(tournamentAsOf(key));
    }
    // The held sample time stays put (no running clock); the test hook's clock still overrides it.
    await page.waitForTimeout(1500);
    expect((await panelState(page))?.now).toBe(tournamentAsOf('upcoming'));
    await page.getByRole('button', { name: TOURNAMENTS.opening.label, exact: true }).click();
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), startOf('opening') + 25 * MIN);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Processing results');
  });

  test('retries a failed first read every 30 s while the tab is visible', async ({ page }) => {
    await page.clock.install();
    await openTournaments(page);
    // The owner has loaded (the panel is keyed by the owner's gladiator), so the panel is not replaced mid-test.
    await expect(page.getByRole('region', { name: 'Registration' })).toContainText('Automatic entry');
    await page.evaluate(() => window.__cloudiatorTournaments!.open('tournament:1:bronze'));
    await expect(page.getByText('Tournament brackets cannot be loaded right now.')).toBeVisible();
    const reads = () => page.evaluate(() => window.__cloudiatorTournaments!.reads());
    const first = await reads();
    await page.clock.fastForward(29_000);
    expect(await reads()).toBe(first);
    await page.clock.fastForward(1_500);
    await expect.poll(reads).toBe(first + 1);
    await page.clock.fastForward(30_000);
    await expect.poll(reads).toBe(first + 2);
    // A hidden tab does not retry; once visible again, the next 30 s tick reads.
    await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
    await page.clock.fastForward(65_000);
    expect(await reads()).toBe(first + 2);
    await page.evaluate(() => { delete (document as { visibilityState?: unknown }).visibilityState; });
    await page.clock.fastForward(30_000);
    await expect.poll(reads).toBe(first + 3);
    await expect(page.getByText('Tournament brackets cannot be loaded right now.')).toBeVisible();
  });

  test('backs processing re-reads off from 30 s to 5 minutes, pauses them in a hidden tab, re-reads once on focus and resets when the status changes', { tag: '@render' }, async ({ page }) => {
    // The late view (final revealed, placements pending) after minute 80 is a stuck settlement: processing, no mark left.
    const reads = () => page.evaluate(() => window.__cloudiatorTournaments!.reads());
    const at = (seconds: number) => page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), startOf('late') + 85 * MIN + seconds * 1000);
    const settled = async (expected: number) => { await page.waitForTimeout(1200); expect(await reads()).toBe(expected); };
    await tournamentFlow.openAtMinute(page, 'late', 85);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('Processing results');
    // Crossing minute 80 read the view once; then only the processing back-off reads.
    await page.waitForTimeout(1200);
    let n = await reads();
    let t = 0;
    for (const wait of [30, 60, 120, 240, 300, 300]) {
      await at(t + wait - 1);
      await settled(n);
      await at(t + wait);
      await expect.poll(reads, { message: `after ${wait} s` }).toBe(n + 1);
      n += 1;
      t += wait;
    }
    // A hidden tab never reads, however long it waits; coming back reads once (focus and visibility fire together).
    await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
    await at(t + 900);
    await settled(n);
    await page.evaluate(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(reads).toBe(n + 1);
    await settled(n + 1);
    n += 1;
    // Back before the end the view is not processing, which resets the back-off: the next stuck spell starts at 30 s.
    await page.evaluate(ts => window.__cloudiatorTournaments!.freeze(ts), startOf('late') + 78 * MIN);
    await expect(card(page).getByRole('status').filter({ hasText: /\S/ })).toHaveText('In progress');
    await settled(n);
    await at(0);
    await expect.poll(reads).toBe(n + 1);
    n += 1;
    await at(29);
    await settled(n);
    await at(30);
    await expect.poll(reads).toBe(n + 1);
  });

  test('reads the view again when the display clock passes a reveal', async ({ page }) => {
    await tournamentFlow.openAt(page, 'completed', revealOf('completed', 2) - 2000);
    const reads = await page.evaluate(() => window.__cloudiatorTournaments!.reads());
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), revealOf('completed', 2) + 500);
    await page.waitForFunction(n => window.__cloudiatorTournaments!.reads() === n + 1, reads);
    await expect(card(page).getByText('Bout in progress')).toHaveCount(2);
  });

  test('works by keyboard alone', { tag: '@render' }, async ({ page }) => {
    await openTournaments(page);
    const sample = page.getByRole('button', { name: TOURNAMENTS.pair.label, exact: true });
    await sample.focus();
    await page.keyboard.press('Enter');
    await expect(card(page)).toContainText('You are the champion of this tournament!');
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), startOf('pair') + 79 * MIN);
    await expect(card(page).getByRole('table')).toHaveCount(0);
    await expect(card(page)).toContainText('Both fell at 0 HP; a seeded tie-break decided it.');
    expect(await tournamentFlow.visibleWinnerIds(page)).toEqual([ASTER]);
    // Past the three remaining sample buttons (Task 22.5 added `aged`), Tab reaches the selected round's tab, then the replay button.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
    await expect(card(page).getByRole('tab', { name: 'Final', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    const watch = card(page).getByRole('button', { name: 'Watch replay of Severus vs Aster' });
    await expect(watch).toBeFocused();
    await page.keyboard.press('Enter');
    const ownerReplay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await page.waitForFunction(() => window.__cloudiatorReplay !== undefined);
    await page.evaluate(() => { window.__cloudiatorReplay!.pause(); window.__cloudiatorReplay!.seek(999999); });
    await expect(ownerReplay.locator('[data-end-card]')).toContainText('Aster wins');
    await expect(ownerReplay).not.toContainText(/Rewards are credited|renown|gold|Rating [−+]/);
    const close = ownerReplay.getByRole('button', { name: 'Back to Tournaments', exact: true });
    await expect(close).toBeVisible({ timeout: 30_000 });
    await close.focus();
    await page.keyboard.press('Enter');
    await expect(close).toHaveCount(0);
    // The opt-in box toggles from the keyboard too, and still only attempts the one command.
    await page.getByLabel('Automatically enter tournaments').focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('region', { name: 'Registration' }).getByRole('status')).toContainText('unavailable in this preview');
    expect(await page.evaluate(() => window.__cloudiatorTournaments!.commands())).toEqual(['set-tournament-opt-in']);
  });

  test('fits a 360 px phone with the bracket chapters in the full-screen viewer', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await tournamentFlow.openAtMinute(page, 'completed', 85);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    await card(page).getByRole('tab', { name: 'Final', exact: true }).click();
    await card(page).getByRole('button', { name: /^Watch replay of / }).first().click();
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay.getByRole('heading', { level: 2, name: 'Severus vs Varro' })).toBeVisible({ timeout: 30_000 });
    expect(await wide()).toBeLessThanOrEqual(0);
    // Every word in the replay's fighter table stays whole ("Endurance", "Equipment"): no word spans two lines.
    const fighters = replay.getByRole('table', { name: 'Fighters at the start of the fight' });
    await replay.getByRole('group', { name: 'Fighters at the start', exact: true }).locator('summary').click();
    await fighters.scrollIntoViewIfNeeded();
    const split = await fighters.evaluate(table => {
      const broken: string[] = [];
      const walker = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.parentElement?.getBoundingClientRect().width ?? 0) < 2) continue; // visually hidden labels
        for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index!);
          range.setEnd(node, word.index! + word[0].length);
          if (new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size > 1) broken.push(word[0]);
        }
      }
      return broken;
    });
    expect(split).toEqual([]);

    await replay.evaluate(element => element.scrollTo(0, 0));
    const controls = replay.getByRole('group', { name: 'Replay controls', exact: true });
    await expect(controls.getByText('7 / 7 · Final', { exact: true })).toBeVisible();
    expect((await controls.boundingBox())!.height).toBeLessThanOrEqual(118);
    expect(await controls.getByRole('slider').evaluate(element => parseFloat(getComputedStyle(element).height))).toBeLessThanOrEqual(32);
    for (const button of await controls.getByRole('button').all()) if (await button.isVisible()) {
      const box = (await button.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('width360-bracket-replay.png') });
    await captureTaskShot(page, 'bracket-360-' + testInfo.project.name + '.png');
  });
});

test.describe('tournament times in the viewer’s time zone', () => {
  test.skip(production, 'The tournament panel needs the fixture preview.');
  test.use({ timezoneId: 'America/New_York' });

  test('shows local times beside the fixed UTC time across a daylight-saving change', async ({ page }, testInfo) => {
    await openTournaments(page);
    const schedule = page.getByRole('region', { name: 'Tournament schedule' });
    // After Saturday 24 October's tournament (it ends at 20:00 UTC), New York is still on daylight time (UTC−4).
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), Date.UTC(2026, 9, 24, 20, 0));
    await expect(schedule).toContainText('Wed 28 Oct, 14:40 GMT-4 (Wed 28 Oct, 18:40 UTC)');
    await expect(schedule).toContainText('3 d 22 h 40 min');
    // After Saturday 31 October's, it is on standard time (UTC−5); the UTC time is unchanged.
    await page.evaluate(t => window.__cloudiatorTournaments!.freeze(t), Date.UTC(2026, 9, 31, 20, 0));
    await expect(schedule).toContainText('Wed 4 Nov, 13:40 GMT-5 (Wed 4 Nov, 18:40 UTC)');
    await expect(schedule).toContainText('3 d 22 h 40 min');
    await schedule.screenshot({ path: testInfo.outputPath('tournament-local-time-new-york.png') });
    // Bracket times follow the same zone.
    await tournamentFlow.openAtMinute(page, 'opening', 5);
    await expect(card(page)).toContainText('Your first bout is revealed at Wed 7 Oct, 15:00 GMT-4 (Wed 7 Oct, 19:00 UTC).');
  });
});


// ------------------------------------------------------------------ the live Tournaments panel (Task 13.4)
// Live mode through the test transport: the shared clock, the world revision's slot and the owner refresh drive the
// panel. The `opening` tournament's slot stands for "this slot".

/** A view of the same tournament slot for another league (its ids and league relabelled). */
const inLeague = (view: TournamentView, league: TournamentView['league']): TournamentView =>
  JSON.parse(JSON.stringify(view).replaceAll(`:${view.league}`, `:${league}`).replace(`"league":"${view.league}"`, `"league":"${league}"`)) as TournamentView;
const OPENING_SLOT = startOf('opening') / SLOT_MS;
const tournamentsPanel = async (page: Page) => {
  await openMenu(page, 'Tournaments');
  const panel = page.getByRole('region', { name: 'Tournaments', exact: true });
  await expect(panel).toBeVisible({ timeout: 45_000 });
  return panel;
};

test.describe('the live Tournaments panel', () => {
  test.skip(production, 'Live mode uses development-only intercepted Supabase transport.');
  test.use({ timezoneId: 'UTC' });

  test('opens on Latest, lists each tournament of the past seven days, and an earlier date opens its bracket with the player’s own lines (earlier tournaments)', async ({ page, context }) => {
    const at = Date.UTC(2026, 8, 28, 12);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: Math.floor(at / SLOT_MS) };
    await quietArrivals(context);
    await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [VIEWS.completed, VIEWS.pair], serverNowMs: () => at });
    // The ids read, each once, in the order first read: the development server's React StrictMode replays the card's mount,
    // so one shown tournament is read twice at the same instant (as the visitor case at the end of this describe allows).
    const reads = () => [...new Set(live.requests.filter(r => r.table === 'tournament_views').map(r => r.query.get('id')))];
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
    const bracket = panel.locator('article[data-status]');
    await expect(dates.getByRole('button')).toHaveText(['Latest · Sat 26 Sep', 'Earlier · Wed 23 Sep']);
    await expect(dates.getByRole('button', { name: 'Latest · Sat 26 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.locator('header .eyebrow')).toHaveText('Bronze league · Sat 26 Sep, 18:40 UTC');
    expect(reads()).toEqual([`eq.${VIEWS.completed.id}`]);
    await dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true }).click();
    await expect(dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.locator('header .eyebrow')).toHaveText('Bronze league · Wed 23 Sep, 18:40 UTC');
    await expect(bracket).toContainText('Your placement:');
    await expect(bracket).toContainText('Bout replays are kept until Wed 30 Sep, 20:00 UTC.');
    expect(reads()).toEqual([`eq.${VIEWS.completed.id}`, `eq.${VIEWS.pair.id}`]);
  });

  for (const viewer of ['player', 'visitor'] as const) {
    test(`another league keeps the chosen date, for a player and a visitor, and Latest returns to the latest (earlier tournaments) [${viewer}]`, async ({ page, context }) => {
      const at = Date.UTC(2026, 8, 28, 12);
      await quietArrivals(context);
      if (viewer === 'player') await seedSession(context);
      const owner = viewer === 'player' ? { ...structuredClone(ownerFixture), processedSlotIndex: Math.floor(at / SLOT_MS) } : null;
      await routeLiveReads(context, { world: emptyWorld(at), owner,
        tournaments: [VIEWS.completed, VIEWS.pair, inLeague(VIEWS.completed, 'gold'), inLeague(VIEWS.pair, 'gold')], serverNowMs: () => at });
      await page.goto('/game/');
      if (viewer === 'player') await expectOwnerShown(page, 'Aster');
      const panel = await tournamentsPanel(page);
      const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
      const bracket = panel.locator('article[data-status]');
      await dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true }).click();
      await panel.getByRole('group', { name: 'League', exact: true }).getByRole('button', { name: 'Gold', exact: true }).click();
      await expect(dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(bracket.getByRole('heading', { name: 'Gold tournament', exact: true })).toBeVisible();
      await expect(bracket.locator('header .eyebrow')).toHaveText('Gold league · Wed 23 Sep, 18:40 UTC');
      if (viewer === 'player') await expect(panel.locator('[data-viewing-league]')).toHaveText('Viewing the Gold league');
      await expect(panel.getByRole('heading', { name: 'Registration', exact: true })).toHaveCount(0);
      await expect(bracket).not.toContainText(/You are|Your /);
      await dates.getByRole('button', { name: 'Latest · Sat 26 Sep', exact: true }).click();
      await expect(bracket.locator('header .eyebrow')).toHaveText('Gold league · Sat 26 Sep, 18:40 UTC');
      await expect(dates.getByRole('button', { name: 'Latest · Sat 26 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    });
  }

  test('a tournament evening lists three dates, and a reopened menu starts on Latest and the own league (earlier tournaments)', async ({ page, context }) => {
    const at = Date.UTC(2026, 8, 30, 19, 15);
    await quietArrivals(context);
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: Math.floor(at / SLOT_MS) };
    await routeLiveReads(context, { world: emptyWorld(at), owner,
      tournaments: [VIEWS.late, VIEWS.completed, VIEWS.pair, inLeague(VIEWS.completed, 'gold')], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
    const leagues = panel.getByRole('group', { name: 'League', exact: true });
    await expect(dates.getByRole('button')).toHaveText(['Latest · Wed 30 Sep', 'Earlier · Sat 26 Sep', 'Earlier · Wed 23 Sep']);
    await dates.getByRole('button', { name: 'Earlier · Sat 26 Sep', exact: true }).click();
    await leagues.getByRole('button', { name: 'Gold', exact: true }).click();
    await expect(panel.locator('article[data-status]').getByRole('heading', { name: 'Gold tournament', exact: true })).toBeVisible();
    await closeMenu(page);
    await tournamentsPanel(page);
    await expect(dates.getByRole('button', { name: 'Latest · Wed 30 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(leagues.getByRole('button', { name: 'Bronze (yours)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('article[data-status] header .eyebrow')).toHaveText('Bronze league · Wed 30 Sep, 18:40 UTC');
  });

  test('falls back to Latest when the chosen date leaves the seven days while the menu is open (earlier tournaments)', async ({ page, context }) => {
    const at = Date.UTC(2026, 8, 30, 19, 59, 50), boundary = Date.UTC(2026, 8, 30, 20);
    const began = Date.now();
    let skipped = 0;
    await routeLiveReads(context, { world: emptyWorld(at), tournaments: [VIEWS.late, VIEWS.completed, VIEWS.pair],
      serverNowMs: () => at + skipped + Date.now() - began });
    await page.clock.install();
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    // Hold just before expiry so slow browser setup cannot skip the third date.
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), at);
    const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
    await dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true }).click();
    await expect(panel.locator('article[data-status] header .eyebrow')).toHaveText('Bronze league · Wed 23 Sep, 18:40 UTC');
    const by = boundary - at;
    skipped += by;
    await page.evaluate(() => window.__cloudiatorShell!.clock.freeze(null));
    await page.clock.fastForward(by);
    await expect(dates.getByRole('button')).toHaveText(['Latest · Wed 30 Sep', 'Earlier · Sat 26 Sep']);
    await expect(dates.getByRole('button', { name: 'Latest · Wed 30 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('article[data-status] header .eyebrow')).toHaveText('Bronze league · Wed 30 Sep, 18:40 UTC');
    await expect(panel).not.toContainText('no longer kept');
  });

  test('Watch replay of an earlier tournament’s bout plays, and Back lands on that date (earlier tournaments)', async ({ page, context }) => {
    const at = Date.UTC(2026, 8, 28, 12), view = VIEWS.pair;
    await quietArrivals(context);
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: Math.floor(at / SLOT_MS) };
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [VIEWS.completed, view], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
    await dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true }).click();
    const bracket = panel.locator('article[data-status]');
    await expect(bracket.locator('header .eyebrow')).toHaveText('Bronze league · Wed 23 Sep, 18:40 UTC');
    await bracket.getByRole('button', { name: /^Watch replay of / }).first().click();
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toBeVisible();
    await expect(replay).toContainText('TOURNAMENT · BRONZE');
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, view.bouts[0].id);
    expect(live.requests.some(r => r.table === 'tournament_bout_results' && r.query.get('bout_id') === `eq.${view.bouts[0].id}`)).toBe(true);
    await page.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
    await expect(replay).toHaveCount(0);
    await expect(dates.getByRole('button', { name: 'Earlier · Wed 23 Sep', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.locator('header .eyebrow')).toHaveText('Bronze league · Wed 23 Sep, 18:40 UTC');
  });

  test('the date row fits a 360 px phone with three dates and no sideways scroll (earlier tournaments)', async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'The three-date phone layout is checked in the mobile project.');
    const at = Date.UTC(2026, 8, 30, 19, 15);
    await page.setViewportSize({ width: 360, height: 780 });
    await routeLiveReads(context, { world: emptyWorld(at), tournaments: [VIEWS.late, VIEWS.completed, VIEWS.pair], serverNowMs: () => at });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    const dates = panel.getByRole('group', { name: 'Earlier tournaments', exact: true });
    await expect(dates.getByRole('button')).toHaveText(['Latest · Wed 30 Sep', 'Earlier · Sat 26 Sep', 'Earlier · Wed 23 Sep']);
    const buttons = await dates.getByRole('button').evaluateAll(elements => elements.map(element => {
      const box = element.getBoundingClientRect();
      return { height: box.height, left: box.left, right: box.right, whole: element.scrollWidth <= element.clientWidth };
    }));
    for (const button of buttons) {
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.left).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(360);
      expect(button.whole).toBe(true);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('loads a bout’s log only when it is shown, and only once', async ({ page, context }) => {
    const view = VIEWS.completed, at = view.endsAtMs + 5 * MIN;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    const reads = () => live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.has('bout_id')).map(r => r.query.get('bout_id')!.replace(/^eq\./, ''));
    const views = () => live.count('tournament_views');
    const final = view.bouts.find(b => b.round === 3)!.id, semi = view.bouts.find(b => b.round === 2 && b.position === 1)!.id;
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final + '&from=tournaments');
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, final);
    expect(reads()).toEqual([final]);
    expect(views()).toBe(1);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    const lookReads = () => live.requests.filter(r => r.table === 'world_actor_reads' && r.query.has('gladiator_id'));
    const look0 = lookReads().length;
    await replay.getByRole('button', { name: 'Previous bout', exact: true }).click();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, semi);
    expect(reads()).toEqual([final, semi]);
    await replay.getByRole('group', { name: 'Replay controls', exact: true }).getByRole('button', { name: 'Next bout', exact: true }).click();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, final);
    expect(reads()).toEqual([final, semi]);
    expect(views()).toBe(1);
    // All looks asked for on the first visit remain settled, even when the read returned no row (legacy look).
    expect(lookReads().slice(look0).every(r => !r.query.get('gladiator_id')?.includes(view.bouts.find(b => b.id === final)!.revealedResult!.participants[0].gladiatorId))).toBe(true);
    await page.evaluate(() => { window.__cloudiatorReplay!.pause(); window.__cloudiatorReplay!.seek(999999); });
    await expect(replay).not.toContainText(/Rewards are credited|renown|gold|Rating [−+]|Bout 1 of/);
    await expect(replay.locator('[data-end-card]').getByRole('button', { name: 'Tournaments', exact: true })).toBeVisible();
  });

  test('a failed selected log can be retried without rereading the tournament', async ({ page, context }) => {
    const view = VIEWS.completed, at = view.endsAtMs + 5 * MIN, final = view.bouts.find(b => b.round === 3)!.id;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    let fail = true;
    await context.route('**/rest/v1/tournament_bout_results?*', async route => {
      if (fail && new URL(route.request().url()).searchParams.has('bout_id')) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'test failure' }), headers: { 'access-control-allow-origin': '*' } });
      await route.fallback();
    });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toContainText('This replay cannot be loaded right now. Try again shortly.');
    await expect(replay.getByRole('group', { name: 'Replay controls', exact: true })).toHaveCount(0);
    fail = false;
    await replay.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, final);
    expect(live.count('tournament_views')).toBe(1);
  });

  test('a mismatched selected log is never playable', async ({ page, context }) => {
    const view = structuredClone(VIEWS.completed), at = view.endsAtMs + 5 * MIN;
    const final = view.bouts.find(b => b.round === 3)!;
    final.revealedResult!.battleLog!.winnerId = final.revealedResult!.participants.find(p => p.gladiatorId !== final.revealedResult!.winnerId)!.gladiatorId;
    await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final.id);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toContainText('This replay cannot be loaded right now. Try again shortly.');
    await expect(replay.getByRole('group', { name: 'Replay controls', exact: true })).toHaveCount(0);
  });

  test('a pending chapter log cannot replace a newly addressed bout', async ({ page, context }) => {
    const view = VIEWS.completed, at = view.endsAtMs + 5 * MIN, final = view.bouts.find(b => b.round === 3)!.id;
    const semi = view.bouts.find(b => b.round === 2 && b.position === 1)!.id;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let held = false;
    await context.route('**/rest/v1/tournament_bout_results?*', async route => {
      if (new URL(route.request().url()).searchParams.get('bout_id') === 'eq.' + final) { held = true; await hold; }
      await route.fallback();
    });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final + '&from=tournaments');
    await expect.poll(() => held).toBe(true);
    await expect(page.getByRole('dialog', { name: 'Replay', exact: true })).toContainText('Loading the replay…');
    await page.evaluate(id => { const url = new URL(location.href); url.searchParams.set('bout', id); history.replaceState(null, '', url); }, semi);
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, semi);
    release();
    await expect.poll(() => live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.get('bout_id') === 'eq.' + final).length).toBe(1);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__cloudiatorReplay?.state().battleId)).toBe(semi);
    expect(live.count('tournament_views')).toBe(1);
  });

  test('a loaded bracket replay keeps playing at expiry, but an unopened chapter reads nothing', async ({ page, context }) => {
    const view = VIEWS.completed, expiry = view.endsAtMs + 7 * 86400000, at = expiry - MIN;
    const final = view.bouts.find(b => b.round === 3)!.id;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    const logReads = () => live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.has('bout_id')).length;
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final + '&from=tournaments');
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, final);
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), expiry - 1);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    const controls = replay.getByRole('group', { name: 'Replay controls', exact: true });
    await expect(controls).toBeVisible();
    expect(logReads()).toBe(1);
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), expiry);
    await expect(controls).toBeVisible();
    expect(await page.evaluate(() => window.__cloudiatorReplay?.state().battleId)).toBe(final);
    expect(logReads()).toBe(1);
    await controls.getByRole('button', { name: 'Previous bout', exact: true }).click();
    await expect(replay).toContainText('This replay is no longer kept');
    await expect(controls).toHaveCount(0);
    expect(logReads()).toBe(1);
  });

  test('an old bracket says its replays are no longer kept, with no reads', async ({ page, context }) => {
    const view = VIEWS.completed, at = view.endsAtMs + 7 * 86400000, final = view.bouts.find(b => b.round === 3)!.id;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + final);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toContainText('This replay is no longer kept');
    expect(live.count('tournament_views')).toBe(0);
    expect(live.count('tournament_bout_results')).toBe(0);
    await page.goto('/game/?mode=fixture&view=bout&tournament=' + VIEWS.aged.id + '&bout=' + VIEWS.aged.bouts.find(b => b.revealedResult && !b.revealedResult.bye)!.id);
    await expect(page.getByRole('dialog', { name: 'Replay', exact: true })).toContainText('This replay is no longer kept');
  });

  test('rechecks the loaded fight duration before offering the selected chapter', async ({ page, context }) => {
    const view = structuredClone(VIEWS.completed), reveal = revealOf('completed', 1), at = reveal + 1;
    const first = view.bouts.find(b => b.round === 1 && b.position === 0)!;
    const log = structuredClone(first.revealedResult!.battleLog!);
    // An incomplete published fight summary cannot make the longer, loaded log playable before its end.
    first.revealedResult!.battleLog!.durationMs = 0;
    await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    let logReads = 0;
    await context.route('**/rest/v1/tournament_bout_results?*', async route => {
      if (new URL(route.request().url()).searchParams.get('bout_id') === 'eq.' + first.id) {
        logReads += 1;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ battleLog: log }), headers: { 'access-control-allow-origin': '*' } });
      }
      await route.fallback();
    });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + first.id);
    await page.waitForFunction(() => window.__cloudiatorShell !== undefined);
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), at);
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect.poll(() => logReads).toBe(1);
    await expect(replay).toContainText('This replay is not available yet');
    await expect(replay.getByRole('group', { name: 'Replay controls', exact: true })).toHaveCount(0);
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), reveal + log.durationMs - 1);
    await expect(replay.getByRole('group', { name: 'Replay controls', exact: true })).toHaveCount(0);
    await page.evaluate(t => window.__cloudiatorShell!.clock.freeze(t), reveal + log.durationMs);
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, first.id);
    expect(logReads).toBe(1);
  });

  test('only decided fights become chapters, never a bye or a fight still running', async ({ page, context }) => {
    const view = VIEWS.completed;
    let at = revealOf('completed', 2) + 1;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/?view=bout&tournament=' + view.id + '&bout=' + view.bouts.find(b => b.round === 1)!.id);
    await page.waitForFunction(() => window.__cloudiatorReplay?.state().chapters === 4);
    expect(live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.has('bout_id')).map(r => r.query.get('bout_id'))).toEqual(['eq.' + view.bouts.find(b => b.round === 1)!.id]);
    const byes = VIEWS.midway;
    at = byes.endsAtMs + MIN;
    live.setTournaments([byes]);
    const fought = byes.bouts.filter(b => b.revealedResult && !b.revealedResult.bye);
    expect(byes.bouts.some(b => b.revealedResult?.bye)).toBe(true);
    await page.goto('/game/?view=bout&tournament=' + byes.id + '&bout=' + fought[0].id);
    await page.waitForFunction(count => window.__cloudiatorReplay?.state().chapters === count, fought.length);
    expect(await page.evaluate(() => window.__cloudiatorReplay?.state().chapters)).toBe(fought.length);
  });

  test('words Registration with the active rules of the revision read: v1 before the switch, v2 after it', async ({ page, context }) => {
    const at = startOf('upcoming') - 60 * MIN;
    await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner: structuredClone(ownerFixture), serverNowMs: () => at, rulesVersion: 'v1' });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const registration = panel.getByRole('region', { name: 'Registration' });
    const rules = registration.getByRole('listitem');
    await expect(rules).toHaveCount(7);
    await expect(rules.first()).toContainText('at least 25 stamina at the cutoff');
    await expect(rules.last()).toHaveText(V1_PRIZES);
    await expect(registration.getByRole('definition').last()).toHaveText(`${ownerFixture.stamina.current} (25 needed at the cutoff)`);
    // The operator's switch: the next revision read names v2.
    live.setRulesVersion('v2');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(rules.last()).toHaveText(V2_PRIZES);
    await expect(rules.first()).toHaveText(V2_ENTRY);
    await expect(registration.getByRole('definition').last()).toHaveText(`${ownerFixture.stamina.current} · 0 stamina for tournament entry`);
  });

  test('keeps one 30 s retry while preparing even when the owner refresh prop changes', async ({ page, context }) => {
    // 40 s after the cutoff: the slot is not published yet, so the view is missing and the owner's processed slot lags.
    // The revision carries no published slot (before the first coordination, Task 23.4 C5): the owner's processed slot
    // tells the publication, so each re-read refreshes the owner first (R2).
    const at = startOf('opening') + 40_000;
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT - 1 };
    await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner, serverNowMs: () => at, publishedSlotIndex: () => null });
    await page.clock.install();
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    await expect(panel.getByRole('status').filter({ hasText: 'Tournament being prepared' })).toBeVisible();
    const views = () => live.count('tournament_views'), owners = () => live.count('owner_state');
    const [v0, o0] = [views(), owners()];
    // A parent handing the panel a new refresh function part-way leaves the 30 s retry where it was.
    await page.clock.fastForward(10_000);
    await page.evaluate(() => window.__cloudiatorShell!.renewRefreshOwner());
    await page.clock.fastForward(20_500);
    await expect.poll(views).toBe(v0 + 1);
    expect(owners()).toBe(o0 + 1);
    // Exactly one retry per 30 s.
    await page.clock.fastForward(25_000);
    await page.waitForTimeout(500);
    expect([views(), owners()]).toEqual([v0 + 1, o0 + 1]);
    // While preparing, each retry awaits the owner refresh before it reads the tournament again.
    const release = live.hold('owner_state');
    await page.clock.fastForward(6_000);
    await expect.poll(owners).toBe(o0 + 2);
    await page.waitForTimeout(1_000);
    expect(views()).toBe(v0 + 1);
    // Phase 8 publishes the slot: the owner's processed slot and the slot's views commit together.
    live.setOwner({ ...owner, processedSlotIndex: OPENING_SLOT });
    live.setTournaments([VIEWS.opening]);
    release();
    await expect.poll(views).toBe(v0 + 2);
    const bracket = panel.locator('article[data-status]');
    await expect(bracket.getByRole('heading', { name: 'Bronze tournament' })).toBeVisible();
    await expect(bracket).toContainText('You are entered.');
    // With a view, the retry stops.
    await page.clock.fastForward(31_000);
    await page.waitForTimeout(500);
    expect(views()).toBe(v0 + 2);
  });

  for (const viewer of ['gladiator', 'visitor'] as const) {
    test(viewer === 'gladiator' ? 'shows "Tournament being prepared" for a gladiator created after the cutoff, for five minutes without a published slot'
      : 'shows a visitor "Tournament being prepared" for five minutes after the cutoff without a published slot', async ({ page, context }) => {
      // R3: the server's time runs on (and jumps with the page clock), so every revision read reports the tournament's
      // slot by time. The slot is never published here, so its view stays missing. A gladiator created after the cutoff
      // already has the tournament's processed slot; a visitor has none. The revision carries no published slot (before
      // the first coordination), so the five-minute bound still applies (Task 23.4 C5: with one it no longer does).
      const start = startOf('opening');
      let skipped = 0;
      const began = Date.now();
      if (viewer === 'gladiator') await seedSession(context);
      const live = await routeLiveReads(context, { world: emptyWorld(start + 40_000), serverNowMs: () => start + 40_000 + skipped + (Date.now() - began),
        owner: viewer === 'gladiator' ? { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT } : null, publishedSlotIndex: () => null });
      await page.clock.install();
      await page.goto('/game/');
      if (viewer === 'gladiator') await expectOwnerShown(page, 'Aster');
      const panel = await tournamentsPanel(page);
      const preparing = panel.getByRole('status').filter({ hasText: 'Tournament being prepared' });
      const missing = panel.getByRole('status').filter({ hasText: 'No tournament matches this selection.' });
      await expect(preparing).toBeVisible();
      /** Moves the page clock, and the server's time with it, to `ms` after the cutoff. */
      const advanceTo = async (ms: number) => {
        const shown = await page.evaluate(() => window.__cloudiatorShell!.clock.now());
        const by = Math.max(0, start + ms - shown);
        skipped += by;
        await page.clock.fastForward(by);
      };
      // Well past the first revision polls after the cutoff, which report the tournament's slot.
      const polls = live.count('world_revision');
      await advanceTo(120_000);
      await expect(preparing).toBeVisible();
      await expect.poll(() => live.count('world_revision')).toBeGreaterThan(polls);
      expect(Math.floor(live.serverNowMs() / SLOT_MS)).toBe(OPENING_SLOT);
      await advanceTo(290_000);
      await expect(preparing).toBeVisible();
      await expect(missing).toHaveCount(0);
      // From 300 s after the cutoff a missing view means no tournament in this league.
      await advanceTo(302_000);
      await expect(missing).toBeVisible();
      await expect(preparing).toHaveCount(0);
      expect(live.requests.some(r => r.table === 'tournament_views' && r.query.get('id') === `eq.tournament:${OPENING_SLOT}:bronze`)).toBe(true);
      if (viewer === 'visitor') {
        await expect(panel.getByRole('group', { name: 'League' })).toBeVisible();
        expect(live.requests.every(r => r.reader === null)).toBe(true);
      }
    });
  }

  test('says brackets cannot be loaded when the world revision cannot be read', async ({ page, context }) => {
    // Review M1: without a revision read the shared clock never gets the server's time; the panel must not wait forever.
    const at = startOf('opening') + 30 * MIN;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [VIEWS.opening], serverNowMs: () => at });
    live.fail('world_revision');
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    await expect(panel.getByRole('status').filter({ hasText: 'Tournament brackets cannot be loaded right now.' })).toBeVisible();
    await expect(panel).not.toContainText('Loading the tournament');
    // Without the server's time the panel names no slot's tournament, so it reads none.
    expect(live.count('world_revision')).toBeGreaterThan(0);
    expect(live.count('tournament_views')).toBe(0);
  });

  test('lets a visitor pick a league and see its countdown and bracket', async ({ page, context }) => {
    const at = startOf('opening') + 30 * MIN;
    const live = await routeLiveReads(context, { world: emptyWorld(at), tournaments: [VIEWS.opening, inLeague(VIEWS.opening, 'silver')], serverNowMs: () => at });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    const schedule = panel.getByRole('region', { name: 'Tournament schedule' });
    await expect(schedule).toContainText('A tournament is running now');
    await expect(schedule.getByRole('definition')).toHaveText(['Sat 10 Oct, 18:40 UTC', /^2 d 23 h 2\d min$/]);
    const leagues = panel.getByRole('group', { name: 'League' });
    await expect(leagues.getByRole('button')).toHaveText(['Bronze', 'Silver', 'Gold', 'Champion']);
    await expect(leagues.getByRole('button', { name: 'Bronze' })).toHaveAttribute('aria-pressed', 'true');
    const bracket = panel.locator('article[data-status]');
    await expect(bracket.getByRole('heading', { name: 'Bronze tournament' })).toBeVisible();
    await allEntrants(bracket);
    await expect(bracket.getByRole('region', { name: 'Entrants' }).getByRole('listitem')).toHaveCount(8);
    await expect(bracket).not.toContainText(/You are|Your /);
    await leagues.getByRole('button', { name: 'Silver' }).click();
    await expect(leagues.getByRole('button', { name: 'Silver' })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.getByRole('heading', { name: 'Silver tournament' })).toBeVisible();
    await allEntrants(bracket);
    await expect(bracket.getByRole('region', { name: 'Entrants' }).getByRole('listitem')).toHaveCount(8);
    // A league without a tournament in that slot.
    await leagues.getByRole('button', { name: 'Gold' }).click();
    await expect(panel.getByRole('status').filter({ hasText: 'No tournament matches this selection.' })).toBeVisible();
    await expect(panel).not.toContainText('Create a gladiator to follow');
    // A visitor reads public projections only, anonymously, and never the owner state.
    const ids = live.requests.filter(r => r.table === 'tournament_views').map(r => r.query.get('id'));
    expect(new Set(ids)).toEqual(new Set(['silver', 'bronze', 'gold'].map(league => `eq.tournament:${OPENING_SLOT}:${league}`)));
    expect(live.requests.every(r => r.reader === null)).toBe(true);
    expect(live.requests.some(r => r.table === 'owner_state' || r.table === 'activities')).toBe(false);
  });

  // Patch 1.7 Task 12 (the approved bracket-cell mockup): a bout's two fighters are two columns, each name with the title it wears
  // on a second line (gold italic 11 px); the accessible text is "{name}, {title}", and a fighter with no title shows the name only.
  test("shows each entrant's worn title under its name in the bout cells, cut with … only when narrow, with no sideways scroll", async ({ page, context }, testInfo) => {
    const at = startOf('opening') + 30 * MIN;
    const [nerva, aster] = ['Nerva', 'Aster'].map(name => VIEWS.opening.entrants.find(e => e.name === name)!);
    const actor = (e: { gladiatorId: string; name: string }, title: string | null): PublicActor => ({ ...worldFixtureActor, gladiatorId: e.gladiatorId, name: e.name, title });
    await routeLiveReads(context, { world: { ...emptyWorld(at), actors: [actor(nerva, 'lion'), actor(aster, 'founder')] }, tournaments: [VIEWS.opening], serverNowMs: () => at });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    // Bout 2: Nerva (wears Lion of the Arena) on the left, Aster (Founder) on the right.
    const bout = panel.locator('li[data-status]').filter({ hasText: 'Bout 2' });
    await expect(bout.getByRole('group', { name: 'Nerva, Lion of the Arena' })).toBeVisible();
    await expect(bout.getByRole('group', { name: 'Aster, Founder' })).toBeVisible();
    // The cell's text is still "A vs B"; the title is its own gold italic 11 px line under the name; the right name aligns right.
    await expect(bout.locator('p').nth(1)).toHaveText(/^Nerva\s*Lion of the Arena\s*vs\s*Aster\s*Founder$/);
    const cells = await bout.getByRole('group').evaluateAll(groups => groups.map(g => {
      const [name, title] = [...g.children] as HTMLElement[], t = getComputedStyle(title), n = getComputedStyle(name);
      return { color: t.color, style: t.fontStyle, weight: t.fontWeight, size: t.fontSize, family: t.fontFamily, nowrap: t.whiteSpace, overflow: t.overflow, ellipsis: t.textOverflow,
        nameSize: n.fontSize, nameWeight: n.fontWeight, align: getComputedStyle(g).textAlign, below: title.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1,
        whole: title.scrollWidth <= title.clientWidth };
    }));
    for (const cell of cells) expect(cell).toMatchObject({ color: 'rgb(230, 180, 80)', style: 'italic', weight: '600', size: '11px', nowrap: 'nowrap', overflow: 'hidden', ellipsis: 'ellipsis', below: true });
    expect(cells[0].family).toMatch(/Georgia/);
    expect(cells.map(c => c.align)).toEqual(['start', 'right']);
    expect(cells.map(c => c.nameSize)).toEqual(['13.12px', '13.12px']);
    // A fighter with no title shows its name only, as before.
    const third = panel.locator('li[data-status]').filter({ hasText: 'Bout 3' });
    await expect(third.getByRole('group')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
    // Narrow: the same title is cut with … (the full title stays in the cell's accessible text and its tooltip).
    const title = bout.getByRole('group', { name: 'Nerva, Lion of the Arena' }).locator('span').nth(1);
    await title.evaluate(el => { el.parentElement!.style.width = '70px'; el.parentElement!.style.display = 'inline-block'; });
    expect(await title.evaluate(el => ({ cut: el.scrollWidth > el.clientWidth, text: el.textContent, tip: el.getAttribute('title') }))).toEqual({ cut: true, text: 'Lion of the Arena', tip: 'Lion of the Arena' });
    await title.evaluate(el => { el.parentElement!.style.width = ''; el.parentElement!.style.display = ''; });
    const shot = testInfo.project.name.includes('mobile') ? '360' : 'desktop';
    await page.setViewportSize(shot === '360' ? { width: 360, height: 740 } : { width: 1280, height: 800 });
    expect(await noHorizontalScroll(page)).toBe(true);
    // At 360 px a half-cell (124 px) holds the longest title whole.
    if (shot === '360') expect(await bout.getByRole('group').evaluateAll(groups => groups.map(g => (g.children[1] as HTMLElement).scrollWidth <= (g.children[1] as HTMLElement).clientWidth))).toEqual([true, true]);
    await bout.scrollIntoViewIfNeeded();
    await captureTaskShot(page, `task12-bracket-${shot}.png`);
  });

  // Patch 1.7 final fix: names may be 20 characters; the name wraps in its half-cell (never cut with an ellipsis); only the title is cut.
  test('wraps a 20-character entrant name whole in its half-cell at 360 px, with no sideways scroll', async ({ page, context }) => {
    const at = startOf('opening') + 30 * MIN;
    const LONG = ['W'.repeat(20), 'M'.repeat(20)];
    const view = JSON.parse(JSON.stringify(VIEWS.opening).replaceAll('Nerva', LONG[0]).replaceAll('Aster', LONG[1])) as TournamentView;
    const [a, b] = LONG.map(name => view.entrants.find(e => e.name === name)!);
    const actor = (e: { gladiatorId: string; name: string }, title: string): PublicActor => ({ ...worldFixtureActor, gladiatorId: e.gladiatorId, name: e.name, title });
    await routeLiveReads(context, { world: { ...emptyWorld(at), actors: [actor(a, 'lion'), actor(b, 'founder')] }, tournaments: [view], serverNowMs: () => at });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    const bout = panel.locator('li[data-status]').filter({ hasText: 'Bout 2' });
    await bout.scrollIntoViewIfNeeded();
    const cells = await bout.getByRole('group').evaluateAll(groups => groups.map(g => {
      const name = g.children[0] as HTMLElement, box = name.getBoundingClientRect(), cell = g.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(name).lineHeight) || parseFloat(getComputedStyle(name).fontSize) * 1.2;
      return { text: name.textContent, whole: name.scrollWidth <= name.clientWidth, inside: box.left >= cell.left - 1 && box.right <= cell.right + 1,
        onScreen: box.left >= 0 && box.right <= window.innerWidth, wrapped: box.height > line * 1.5, ellipsis: getComputedStyle(name).textOverflow };
    }));
    expect(cells.map(c => c.text)).toEqual(LONG);
    for (const cell of cells) expect(cell).toMatchObject({ whole: true, inside: true, onScreen: true, wrapped: true, ellipsis: 'clip' });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('follows the owner’s league after a promotion, from the owner read on a new revision', async ({ page, context }) => {
    // The lookup league is the owner's, re-read by the shared game state when the revision changes (Task 19 gate).
    const at = startOf('opening') + 30 * MIN;
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT };
    const world = emptyWorld(at);
    await seedSession(context);
    const live = await routeLiveReads(context, { world, owner, tournaments: [VIEWS.opening, inLeague(VIEWS.opening, 'silver')], serverNowMs: () => at });
    await page.clock.install();
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const bracket = panel.locator('article[data-status]');
    await expect(bracket.getByRole('heading', { name: 'Bronze tournament' })).toBeVisible();
    // An owner opens on its own league (Task 37 adds the league buttons for a player: its own is marked).
    await expect(panel.getByRole('group', { name: 'League' }).getByRole('button', { name: 'Bronze (yours)' })).toHaveAttribute('aria-pressed', 'true');
    // An explicit pick of the own league does not outlive a promotion: the panel follows the new own league, and says nothing of "viewing".
    await panel.getByRole('group', { name: 'League' }).getByRole('button', { name: 'Bronze (yours)' }).click();
    live.setOwner({ ...owner, progression: { ...owner.progression, league: 'silver' } });
    live.setWorld({ ...world, revision: 'promoted' });
    await page.clock.fastForward(30_000);
    await expect(bracket.getByRole('heading', { name: 'Silver tournament' })).toBeVisible();
    await expect(panel.getByRole('group', { name: 'League' }).getByRole('button', { name: 'Silver (yours)' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('[data-viewing-league]')).toHaveCount(0);
    expect(live.requests.some(r => r.table === 'tournament_views' && r.query.get('id') === `eq.tournament:${OPENING_SLOT}:silver`)).toBe(true);
  });

  // Task 37 (Avi, 2026-11-14: "be able to watch tournament replays even if I not playing"): a player gets the league buttons too, opens on their own
  // league, and can watch any league's bracket and replays; their own parts (the registration box, their role and rewards) stay with their league.
  test('a player gets the league buttons with their own league pressed and marked, and the registration with it', async ({ page, context }) => {
    const at = startOf('opening') + 30 * MIN;
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT };
    await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [VIEWS.opening, inLeague(VIEWS.opening, 'gold')], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const leagues = panel.getByRole('group', { name: 'League' });
    await expect(leagues.getByRole('button')).toHaveText(['Bronze (yours)', 'Silver', 'Gold', 'Champion']);
    await expect(leagues.getByRole('button', { name: 'Bronze (yours)' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('article[data-status]').getByRole('heading', { name: 'Bronze tournament' })).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Registration' })).toBeVisible();
    await expect(panel.locator('[data-viewing-league]')).toHaveCount(0);
  });

  // S-01 (2.0): the look, the worn title and the tournament entry share 200 changes a game day; over it the server answers daily-limit (409)
  // and writes nothing. Registration says so word for word and the box keeps the saved setting; the next toggle is a new operation.
  test('says when the day of free changes is used up, keeps the setting, and the next toggle is a new operation (S-01)', async ({ page, context }) => {
    const at = startOf('opening') + 30 * MIN;
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT, tournamentOptIn: false };
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [VIEWS.opening], serverNowMs: () => at });
    const sent: { operationId: string; enabled: unknown }[] = [];
    const replies = ['daily-limit'];
    await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
      if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
      const command = route.request().postDataJSON() as { kind: string; operationId: string; enabled: unknown };
      const answer = (status: number, body: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(body) });
      if (command.kind !== 'set-tournament-opt-in' || typeof command.enabled !== 'boolean') return answer(400, { ok: false, code: 'invalid' });
      sent.push({ operationId: command.operationId, enabled: command.enabled });
      if (replies.shift() === 'daily-limit') return answer(409, { ok: false, code: 'daily-limit' });
      live.setOwner({ ...owner, tournamentOptIn: command.enabled });
      return answer(200, { ok: true, receiptId: '00000000-0000-4000-9000-0000000000f1', value: { enabled: command.enabled, receivedAtMs: at } });
    });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const registration = panel.getByRole('region', { name: 'Registration' });
    const box = registration.getByRole('checkbox', { name: 'Automatically enter tournaments' });
    await expect(box).not.toBeChecked();
    await box.click();
    await expect(registration.getByRole('alert')).toHaveText('Too many changes today. Try again tomorrow.');
    await expect(box).not.toBeChecked();
    await expect(box).toBeEnabled();
    await box.click();
    await expect(registration.getByText(/^Saved\./)).toBeVisible();
    await expect(box).toBeChecked();
    expect(sent.map(command => command.enabled)).toEqual([true, true]);
    expect(sent[1].operationId).not.toBe(sent[0].operationId);
  });

  test('another league shows its bracket as a visitor sees it, without the registration box, and the own league brings it back', async ({ page, context }, testInfo) => {
    const at = startOf('opening') + 30 * MIN;
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT };
    await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [VIEWS.opening, inLeague(VIEWS.opening, 'gold')], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const leagues = panel.getByRole('group', { name: 'League' });
    const bracket = panel.locator('article[data-status]');
    await leagues.getByRole('button', { name: 'Gold' }).click();
    await expect(leagues.getByRole('button', { name: 'Gold' })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.getByRole('heading', { name: 'Gold tournament' })).toBeVisible();
    await expect(panel.locator('[data-viewing-league]')).toHaveText('Viewing the Gold league');
    await expect(panel.getByRole('heading', { name: 'Registration' })).toHaveCount(0);
    await expect(bracket).not.toContainText(/You are|Your /);
    await allEntrants(bracket);
    await expect(bracket.getByRole('region', { name: 'Entrants' }).getByRole('listitem')).toHaveCount(8);
    // The screenshot for the task report is written only when TASK_SHOTS names a folder (the gate never sets it).
    if (process.env.TASK_SHOTS) await page.screenshot({ path: `${process.env.TASK_SHOTS}/task-37-tournaments-other-league-${testInfo.project.name === 'mobile' ? 'phone' : 'desktop'}.png` });
    await leagues.getByRole('button', { name: 'Bronze (yours)' }).click();
    await expect(bracket.getByRole('heading', { name: 'Bronze tournament' })).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Registration' })).toBeVisible();
    await expect(panel.locator('[data-viewing-league]')).toHaveCount(0);
  });

  test('Watch replay of another league’s bout plays, and Back lands on that league', async ({ page, context }) => {
    const view = inLeague(VIEWS.completed, 'gold'), at = view.endsAtMs + 5 * MIN;
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: Math.floor(at / SLOT_MS) };
    const live = await routeLiveReads(context, { world: emptyWorld(at), owner, tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const leagues = panel.getByRole('group', { name: 'League' });
    await leagues.getByRole('button', { name: 'Gold' }).click();
    const bracket = panel.locator('article[data-status]');
    await expect(bracket.getByRole('heading', { name: 'Gold tournament' })).toBeVisible();
    await bracket.getByRole('button', { name: /^Watch replay of / }).first().click();
    const replay = page.getByRole('dialog', { name: 'Replay', exact: true });
    await expect(replay).toBeVisible();
    await expect(replay).toContainText('TOURNAMENT · GOLD');
    await page.waitForFunction(() => !!window.__cloudiatorReplay?.state().battleId);
    // The bout's log was read as a signed-in player who is in no part of that tournament.
    expect(live.requests.some(r => r.table === 'tournament_bout_results' && r.query.has('bout_id') && r.reader !== null)).toBe(true);
    await page.getByRole('button', { name: 'Back to Tournaments', exact: true }).click();
    await expect(replay).toHaveCount(0);
    await expect(leagues.getByRole('button', { name: 'Gold' })).toHaveAttribute('aria-pressed', 'true');
    await expect(bracket.getByRole('heading', { name: 'Gold tournament' })).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Registration' })).toHaveCount(0);
  });

  test('the paged lists go back to page 1 when the league changes', async ({ page, context }) => {
    const templates = Object.values(VIEWS).flatMap(v => v.bouts.flatMap(b => (b.revealedResult?.battleLog ? [b.revealedResult.battleLog] : [])));
    const start = startOf('opening');
    const { view, actors } = largeTournament(50, { startsAtMs: start, league: 'gold', templates });
    const at = start + Math.ceil(80 * MIN * 2 / 7) + 10_000;
    await seedSession(context);
    const owner = { ...structuredClone(ownerFixture), processedSlotIndex: OPENING_SLOT };
    await routeLiveReads(context, { world: { ...emptyWorld(at), actors }, owner, tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await tournamentsPanel(page);
    const leagues = panel.getByRole('group', { name: 'League' });
    await leagues.getByRole('button', { name: 'Gold' }).click();
    const entrants = panel.getByRole('region', { name: 'Entrants' });
    const bar = entrants.getByRole('navigation', { name: 'Entrant pages', exact: true });
    await expect(bar.locator('b').first()).toHaveText('Page 1 of 9');
    await bar.getByRole('button', { name: 'Go to page 4', exact: true }).click();
    await expect(bar.locator('b').first()).toHaveText('Page 4 of 9');
    await leagues.getByRole('button', { name: 'Silver' }).click();
    await leagues.getByRole('button', { name: 'Gold' }).click();
    await expect(bar.locator('b').first()).toHaveText('Page 1 of 9');
  });

  // Patch 1.9 Task 31 (menus with Back and Next): a 50-entrant bracket shows its entrants and a round's bouts 6 a page, each with its own bar.
  test('shows entrants and bouts 6 a page, each list with its own bar; a round tab goes back to page 1 of its bouts', async ({ page, context }) => {
    const templates = Object.values(VIEWS).flatMap(v => v.bouts.flatMap(b => (b.revealedResult?.battleLog ? [b.revealedResult.battleLog] : [])));
    const start = startOf('opening');
    const { view, actors } = largeTournament(50, { startsAtMs: start, league: 'bronze', templates });
    const at = start + Math.ceil(80 * MIN * 2 / 7) + 10_000;
    await routeLiveReads(context, { world: { ...emptyWorld(at), actors }, tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    const entrants = panel.getByRole('region', { name: 'Entrants' });
    // Final review M5: each list's bar is a landmark named for its list ("Entrant pages", "Bout pages", "Placement pages"), never three "Pages".
    const entrantBar = entrants.getByRole('navigation', { name: 'Entrant pages', exact: true });
    await expect(panel.getByRole('navigation', { name: 'Pages', exact: true })).toHaveCount(0);
    await expect(entrants.getByRole('listitem')).toHaveCount(6);
    await expect(entrantBar.locator('b').first()).toHaveText('Page 1 of 9');
    await entrantBar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(entrantBar.locator('b').first()).toHaveText('Page 2 of 9');
    await expect(entrants.getByRole('listitem')).toHaveCount(6);
    await entrantBar.getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(entrantBar.locator('b').first()).toHaveText('Page 1 of 9');
    await entrantBar.getByRole('button', { name: 'Go to page 5', exact: true }).click();
    await expect(entrantBar.locator('b').first()).toHaveText('Page 5 of 9');
    await entrantBar.getByRole('button', { name: 'Go to page 2', exact: true }).click();
    const bracket = panel.getByRole('region', { name: 'Bracket', exact: true });
    const boutBar = bracket.getByRole('navigation', { name: 'Bout pages', exact: true });
    const bouts = bracket.getByRole('tabpanel').getByRole('listitem');
    await expect(bouts).toHaveCount(6);
    await boutBar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(boutBar.locator('b').first()).not.toHaveText(/Page 1 /);
    // The latest round shows first (round 2 here); the first tab turns to round 1, whose bouts start on page 1.
    await bracket.getByRole('tab').first().click();
    await expect(boutBar.locator('b').first()).toHaveText(/^Page 1 of /);
    // The entrants' own page is not touched by the round tab.
    await expect(entrantBar.locator('b').first()).toHaveText('Page 2 of 9');
  });

  // Task 31 fix round 1 (I2, I3, minor 10): a settled 50-entrant bracket has 50 placements: 6 a page, with a bar of their own, and each list keeps its
  // own Show choice.
  test('a settled 50-entrant bracket pages its placements 6 a page, and each list keeps its own Show choice', async ({ page, context }) => {
    const templates = Object.values(VIEWS).flatMap(v => v.bouts.flatMap(b => (b.revealedResult?.battleLog ? [b.revealedResult.battleLog] : [])));
    const start = startOf('opening');
    const { view: running, actors } = largeTournament(50, { startsAtMs: start, league: 'bronze', templates });
    const view: TournamentView = { ...running, status: 'completed',
      placements: running.entrants.map((e, i) => ({ gladiatorId: e.gladiatorId, place: i + 1, completion: { ...VIEWS.completed.placements[0].completion, activityId: crypto.randomUUID() } })) };
    const at = view.endsAtMs + 5 * MIN;
    await routeLiveReads(context, { world: { ...emptyWorld(at), actors }, tournaments: [view], serverNowMs: () => at });
    await page.goto('/game/');
    const panel = await tournamentsPanel(page);
    const table = panel.getByRole('table', { name: 'Placements' });
    const rows = table.locator('tbody tr');
    const bar = table.locator('xpath=ancestor::*[@data-paging-scope][1]').getByRole('navigation', { name: 'Placement pages', exact: true });
    const label = bar.locator('b').first();
    await expect(rows).toHaveCount(6);
    await expect(label).toHaveText('Page 1 of 9');
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText('Page 2 of 9');
    await bar.getByRole('button', { name: 'Previous page', exact: true }).click();
    await expect(label).toHaveText('Page 1 of 9');
    await bar.getByRole('button', { name: 'Go to page 9', exact: true }).click();
    await expect(rows).toHaveCount(2);
    // A Show choice on the entrants' bar changes the entrants only.
    const entrants = panel.getByRole('region', { name: 'Entrants' });
    await entrants.getByRole('combobox', { name: 'Rows per page' }).selectOption('25');
    await expect(entrants.getByRole('listitem')).toHaveCount(25);
    await expect(label).toHaveText('Page 9 of 9');
    const bouts = panel.getByRole('region', { name: 'Bracket', exact: true });
    // (The settled bracket opens on its final, one bout: round 1 has the long list.)
    await bouts.getByRole('tab').first().click();
    await expect(bouts.getByRole('combobox', { name: 'Rows per page' })).toHaveValue('6');
  });

  test('a viewer joining late loads at most the logs of the current and next ring window', async ({ page, context }, testInfo) => {
    // Task 19's live-camp gate: a 50-entrant tournament (a 64-slot bracket: 18 fought bouts in round 1, 16 in round 2),
    // joined 10 s after round 2 shows. Task 19's camp asked for the log of every revealed bout of its entrants (34 here);
    // now the camp asks only for the bouts whose ring window is current or starts within 10 s, at most two per ring.
    const templates = Object.values(VIEWS).flatMap(v => v.bouts.flatMap(b => (b.revealedResult?.battleLog ? [b.revealedResult.battleLog] : [])));
    const start = startOf('opening');
    const { view, actors } = largeTournament(50, { startsAtMs: start, league: 'bronze', templates });
    const at = start + Math.ceil(80 * MIN * 2 / 7) + 10_000;
    const live = await routeLiveReads(context, { world: { ...emptyWorld(at), actors }, tournaments: [view], serverNowMs: () => at });
    // Hold the shared display clock at the join time from the moment the camp exists, so the count is exact.
    await context.addInitScript(t => {
      let hook: { freezeClock(ms: number): void } | undefined;
      Object.defineProperty(window, '__cloudiatorCamp', { configurable: true, get: () => hook, set: value => { hook = value; value?.freezeClock(t); } });
    }, at);
    const logReads = () => live.requests.filter(r => r.table === 'tournament_bout_results' && r.query.has('bout_id')).map(r => r.query.get('bout_id')!.replace(/^eq\./, ''));
    await page.goto('/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.length > 0, null, { timeout: 30_000 });
    await expect.poll(() => logReads().length).toBeGreaterThan(0);
    await page.waitForTimeout(3_000);
    const state = await campState(page);
    // Every revealed bout is scheduled from its fight summary; only the windows now and next asked for their logs, once each.
    const revealed = view.bouts.filter(b => b.round <= 2 && !b.revealedResult!.bye).map(b => b.id);
    expect(state.arena.fights.map(f => f.battleId).sort()).toEqual([...revealed].sort());
    const due = state.arena.fights.filter(f => f.leaveAtMs > at && f.enterAtMs <= at + 10_000);
    expect([...logReads()].sort()).toEqual(due.map(f => f.battleId).sort());
    expect(due.every(f => f.logged)).toBe(true);
    for (let ring = 0; ring < 6; ring += 1) expect(due.filter(f => f.ring === ring).length, `ring ${ring}`).toBeLessThanOrEqual(2);
    const measured = `${logReads().length} of ${revealed.length} revealed bouts (${due.filter(f => f.enterAtMs <= at).length} current, ${due.filter(f => f.enterAtMs > at).length} next)`;
    testInfo.annotations.push({ type: 'late-joiner log reads', description: measured });
    recordMeasurement('late-joiner log reads', measured);
    // The Tournaments panel reads its replays through the same reader and its one log cache: the replay of a bout whose
    // log the camp loaded opens without another log read once the bout is decided.
    const shared = due.find(f => f.enterAtMs <= at)!;
    await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), shared.boutEndsAtMs + 1000);
    const panel = await tournamentsPanel(page);
    const bout = view.bouts.find(b => b.id === shared.battleId)!;
    const names = bout.revealedResult!.participants.map(p => p.name).join(' vs ');
    await panel.locator('article[data-status]').getByRole('button', { name: `Watch replay of ${names}` }).click();
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, bout.id, { timeout: 30_000 });
    expect(logReads().filter(id => id === bout.id)).toHaveLength(1);
    expect(live.requests.every(r => r.reader === null)).toBe(true);
  });
});

// ------------------------------------------------------------------ tournament roles in the camp
// The fixture world has no tournament in its own slot, so these push the `completed` tournament's entrants (location
// `tournament`) and its public view through the fixture-only scene hook, holding the display clock in that slot.

const MAP = JSON.parse(readFileSync('public/assets/camp/map.json', 'utf8')) as { arena: { centre: [number, number]; radius: number }; zones: { id: string; stations: { kind: string; x: number; y: number }[] }[] };
const RINGS = new Set(MAP.zones.find(z => z.id === 'arena')!.stations.filter(st => st.kind === 'arena-ring').map(st => `${st.x},${st.y}`));
const fromCentre = (x: number, y: number) => Math.hypot(x - MAP.arena.centre[0], y - MAP.arena.centre[1]);
const ENTRANTS = tournamentCampActors('completed');
const campState = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));

async function openCampTournament(page: Page, minute: number, push = true) {
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await page.evaluate(({ entrants, view, at, push }) => {
    const hook = window.__cloudiatorCamp!;
    hook.freezeClock(at);
    const world = hook.world()!;
    // Keep the crowd, minus the fixture slot's Arena entrants (their bouts belong to another day).
    const others = world.actors.filter(a => a.location !== 'arena' && !entrants.some(e => e.gladiatorId === a.gladiatorId));
    hook.setWorld({ ...world, actors: [...others.slice(0, 50 - entrants.length), ...entrants] });
    if (push) hook.setTournaments([view]);
  }, { entrants: ENTRANTS as PublicActor[], view: VIEWS.completed, at: startOf('completed') + minute * MIN, push });
  await nextFrames(page);
}
const freezeCamp = async (page: Page, ms: number) => { await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), ms); await nextFrames(page); };
const entrantActors = async (page: Page) => (await campState(page)).actors.filter(a => ENTRANTS.some(e => e.gladiatorId === a.id));

test.describe('tournament entrants in the camp', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');
  test.use({ timezoneId: 'UTC' });

  test('waits every entrant in staging, then fights each revealed bout in a sparring ring', { tag: '@render' }, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // entrants take their spots at once
    await openCampTournament(page, 5);
    let state = await campState(page);
    expect(Object.values(state.tournament.roles)).toEqual(Array(8).fill('waiting'));
    expect(state.arena.fights).toEqual([]);
    for (const a of await entrantActors(page)) {
      expect(a.zone, a.name).toBe('arena');
      expect(fromCentre(a.x, a.y), `${a.name} inside the wall`).toBeLessThan(MAP.arena.radius);
      expect(RINGS.has(`${Math.floor(a.x)},${Math.floor(a.y)}`), `${a.name} on a ring tile`).toBe(false);
    }
    // Round 1 reveals at minute 20: every entrant is fighting by the stage core's reveal rule, and its four bouts jog
    // into rings (at most 4 s) and play from their logs there at the bout's real time, participant 0 on side a (Task
    // 17's ring rule: the shortest bout, 10.2 s, already shows its result 12 s after the reveal).
    await freezeCamp(page, revealOf('completed', 1) + 5_000);
    state = await campState(page);
    expect(Object.values(state.tournament.roles)).toEqual(Array(8).fill('fighting'));
    const round1 = VIEWS.completed.bouts.filter(b => b.round === 1);
    expect(state.arena.fights.map(f => f.battleId).sort()).toEqual(round1.map(b => b.id).sort());
    for (const fight of state.arena.fights) {
      const log = round1.find(b => b.id === fight.battleId)!.revealedResult!.battleLog!;
      expect(fight.fighters).toEqual(log.participants.map(p => p.gladiatorId));
      expect([fight.status, fight.npc]).toEqual(['fighting', null]);
      for (const id of fight.fighters) {
        const a = state.actors.find(x => x.id === id)!;
        expect(RINGS.has(`${Math.floor(a.x)},${Math.floor(a.y)}`), `${a.name} in a ring`).toBe(true);
      }
    }
    expect(new Set(state.arena.fights.map(f => f.ring)).size).toBe(4);
    expect(state.actors.some(a => a.kind === 'arena-npc')).toBe(false);
    // Tournament bouts are followed in the Tournaments panel, not listed as Arena bouts.
    await openMenu(page, 'Arena');
    await expect(page.getByRole('group', { name: 'Arena bouts in the rings' })).toHaveCount(0);
    await closeMenu(page);
    await page.evaluate(() => window.__cloudiatorCamp!.centerOn(23, 22.5, 2));
    await nextFrames(page);
    await page.screenshot({ path: testInfo.outputPath('camp-tournament-round-1.png') });
  });

  test('sends the eliminated to spectator spots outside the wall and marks the champion at the end', { tag: '@render' }, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5);
    const players = (await campState(page)).players;
    await freezeCamp(page, startOf('completed') + 30 * MIN);
    let state = await campState(page);
    const losers = VIEWS.completed.bouts.filter(b => b.round === 1).map(b => b.revealedResult!.participants.find(p => p.gladiatorId !== b.revealedResult!.winnerId)!.gladiatorId);
    expect([...state.tournament.spectators].sort()).toEqual([...losers].sort());
    expect(state.tournament.roles[ASTER]).toBe('spectating');
    for (const a of state.actors.filter(x => losers.includes(x.id))) {
      expect(fromCentre(a.x, a.y), `${a.name} outside the wall`).toBeGreaterThan(MAP.arena.radius + 0.5);
      expect([a.walking, a.action], a.name).toEqual([false, 'idle']);
    }
    for (const a of state.actors.filter(x => ENTRANTS.some(e => e.gladiatorId === x.id) && !losers.includes(x.id))) {
      expect(state.tournament.roles[a.id], a.name).toBe('waiting');
      expect(fromCentre(a.x, a.y), `${a.name} waits inside`).toBeLessThan(MAP.arena.radius);
    }
    await page.evaluate(() => window.__cloudiatorCamp!.centerOn(23, 23.5, 1));
    await nextFrames(page);
    await page.screenshot({ path: testInfo.outputPath('camp-tournament-spectators.png') });
    // After the final, Varro is the champion; everyone else watches from outside the wall; nobody was added. The clock
    // passes each reveal as a running one would: a bout the camp learns late plays from then (Task 17's ring rule).
    for (const minute of [40.1, 41.5, 60.1, 61.5, 79]) await freezeCamp(page, startOf('completed') + minute * MIN);
    state = await campState(page);
    const varro = ARENA_GLADIATORS.varro.id;
    expect(state.tournament.champion).toBe(varro);
    expect(state.tournament.spectators).toHaveLength(7);
    expect(state.actors.find(a => a.id === varro)!.marker).toBe('Champion');
    expect(state.actors.filter(a => a.marker === 'Champion')).toHaveLength(1);
    expect(state.players).toBe(players);
    await page.evaluate(() => window.__cloudiatorCamp!.centerOn(23, 23.5, 1));
    await nextFrames(page);
    await page.screenshot({ path: testInfo.outputPath('camp-tournament-champion.png') });
  });

  test('marks the champion only once the final has finished in its ring', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5);
    for (const minute of [30, 40.1, 41.5]) await freezeCamp(page, startOf('completed') + minute * MIN);
    const final = VIEWS.completed.bouts.find(b => b.round === 3)!;
    const duration = final.revealedResult!.battleLog!.durationMs;
    const varro = ARENA_GLADIATORS.varro.id;
    const ring = (state: Awaited<ReturnType<typeof campState>>) => state.arena.fights.find(f => f.battleId === final.id)!;
    // A ring shows a bout's result from the bout's end, as the stage core does, once its pair stands there (Task 17's
    // ring rule). A camp that learns the final only after it ended (a late read, a tab coming back) still jogs the
    // finalists in first; with motion on, the frozen clock holds them on the way.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(async () => (await campState(page)).reducedMotion).toBe(false);
    await freezeCamp(page, revealOf('completed', 3) + duration + 1000);
    let state = await campState(page);
    // The stage core has decided the final, but its pair is still jogging into the ring: no champion tag yet.
    expect(state.tournament.roles[varro]).toBe('champion');
    expect(ring(state).status).toBe('entering');
    expect(state.actors.filter(a => a.marker === 'Champion')).toEqual([]);
    // Once the ring shows the final's result (the pair is in by the jog-in bound), the champion carries the tag.
    await freezeCamp(page, ring(state).fightStartMs);
    state = await campState(page);
    expect(ring(state).status).toBe('result');
    expect(state.actors.filter(a => a.marker === 'Champion').map(a => a.id)).toEqual([varro]);
  });

  test('walks the eliminated out to their spots and keeps them there across world updates', { tag: '@render' }, async ({ page }) => {
    await openCampTournament(page, 5);
    // The display clock runs while frozen frames are drawn, so step it through the walk out.
    for (let t = startOf('completed') + 29 * MIN; t <= startOf('completed') + 30 * MIN; t += 500) await freezeCamp(page, t);
    let state = await campState(page);
    const aster = () => state.actors.find(a => a.id === ASTER)!;
    expect(state.tournament.spectators).toContain(ASTER);
    expect([aster().walking, fromCentre(aster().x, aster().y) > MAP.arena.radius + 0.5]).toEqual([false, true]);
    // A new world snapshot (the same public rows) leaves the spectators where they are.
    await page.evaluate(() => { const hook = window.__cloudiatorCamp!; hook.setWorld({ ...hook.world()!, revision: 'fixture-2' }); });
    await nextFrames(page);
    state = await campState(page);
    expect([aster().walking, fromCentre(aster().x, aster().y) > MAP.arena.radius + 0.5]).toEqual([false, true]);
  });

  test('reads the tournament of camp entrants during their slot, again after a reveal, and never after it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5, false);
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentReads() === 1);
    await page.waitForFunction(() => Object.keys(window.__cloudiatorCamp!.state()!.tournament.roles).length === 8);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.tournamentReads())).toBe(1);
    await freezeCamp(page, revealOf('completed', 1) + 500);
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentReads() === 2);
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.length === 4);
    await freezeCamp(page, startOf('completed') + 80 * MIN + 1000);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.tournamentReads())).toBe(2);
  });

  test('loads the battle log of each bout it stages on demand, once, from views that carry none', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5, false);
    const logReads = () => page.evaluate(() => window.__cloudiatorCamp!.tournamentLogReads());
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentReads() === 1);
    await page.waitForTimeout(1500);
    // Before round 1 nothing is staged, so no log is asked for.
    expect([await logReads(), await page.evaluate(() => window.__cloudiatorCamp!.state()!.arena.fights.length)]).toEqual([0, 0]);
    // Round 1: its four bouts are staged in rings from their fight summaries (Task 19 R4), and their logs load while the
    // rings show them.
    await freezeCamp(page, revealOf('completed', 1) + 500);
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.length === 4);
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.every(f => f.logged));
    const round1 = VIEWS.completed.bouts.filter(b => b.round === 1).map(b => b.id).sort();
    expect((await page.evaluate(() => window.__cloudiatorCamp!.tournamentLogs())).sort()).toEqual(round1);
    expect(await logReads()).toBe(4);
    // Later checks, and the read after the next reveal, ask only for the new round's two logs.
    await page.waitForTimeout(1500);
    expect(await logReads()).toBe(4);
    await freezeCamp(page, revealOf('completed', 2) + 500);
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.length === 6);
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.arena.fights.every(f => f.logged));
    await page.waitForTimeout(1500);
    expect(await logReads()).toBe(6);
  });

  test('changes a tournament ring and the panel over at the same moment', { tag: '@render' }, async ({ page }) => {
    // Task 20 review: the ring shows a bout's result from the stage core's decision, the moment the Tournaments panel
    // shows its winner, on the one shared clock. The camp reads the polled view itself, so the ring is scheduled from
    // the fight summary; the pairs take their ring spots at once with reduced motion.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5, false);
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentReads() === 1);
    await openMenu(page, 'Tournaments');
    await page.getByRole('button', { name: TOURNAMENTS.completed.label, exact: true }).click();
    const round1 = VIEWS.completed.bouts.filter(b => b.round === 1);
    const bout = round1.reduce((p, q) => (q.revealedResult!.battleLog!.durationMs < p.revealedResult!.battleLog!.durationMs ? q : p));
    const end = revealOf('completed', 1) + bout.revealedResult!.battleLog!.durationMs;
    const names = bout.revealedResult!.participants.map(p => p.name).join(' vs ');
    const shown = card(page).getByRole('tabpanel').getByRole('listitem').filter({ hasText: names });
    const ring = async () => (await campState(page)).arena.fights.find(f => f.battleId === bout.id)?.status ?? null;
    for (const [t, panel, rings] of [[end - 1000, 'fighting', 'fighting'], [end - 1, 'fighting', 'fighting'], [end, 'decided', 'result'], [end + 1000, 'decided', 'result']] as const) {
      await page.evaluate(ms => window.__cloudiatorTournaments!.freeze(ms), t);
      await expect(shown, `${t - end} ms`).toHaveAttribute('data-status', panel);
      await expect.poll(ring, { message: `${t - end} ms` }).toBe(rings);
      // Both still agree once the frame has been drawn at that time.
      await nextFrames(page);
      expect([await shown.getAttribute('data-status'), await ring()], `${t - end} ms`).toEqual([panel, rings]);
    }
  });

  test('forgets tournament views whose entrants have left the camp', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCampTournament(page, 5, false);
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentViews().length === 1);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.tournamentViews())).toEqual([VIEWS.completed.id]);
    const withEntrants = await page.evaluate(() => window.__cloudiatorCamp!.world()!);
    // The slot is over and the entrants have moved on: the camp drops the view (and with it their roles), and reads nothing.
    await page.evaluate(() => { const hook = window.__cloudiatorCamp!; const world = hook.world()!; hook.setWorld({ ...world, actors: world.actors.filter(a => a.location !== 'tournament') }); });
    await nextFrames(page);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.tournamentViews())).toEqual([]);
    expect((await campState(page)).tournament.roles).toEqual({});
    const reads = await page.evaluate(() => window.__cloudiatorCamp!.tournamentReads());
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.tournamentReads())).toBe(reads);
    // Its read record went with it: entrants back in camp during the slot have the tournament read afresh.
    await page.evaluate(world => window.__cloudiatorCamp!.setWorld(world), withEntrants);
    await page.waitForFunction(n => window.__cloudiatorCamp!.tournamentReads() === n + 1, reads);
    await page.waitForFunction(() => window.__cloudiatorCamp!.tournamentViews().length === 1);
  });
});
