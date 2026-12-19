import { captureTaskShot } from './task-shots';
import { expect, test, type Locator, type Page, type TestInfo } from './fixtures';
import type { SeasonView, StandingRow, StandingsPage } from '../../supabase/functions/_shared/contracts/reads';
import { ARENA_GLADIATORS } from '../fixtures/arena-ids';
import { ARENA_STANDINGS } from '../fixtures/arena-build';
import { FIXTURE_ARCHIVE, FIXTURE_SEASONS } from '../fixtures/seasons';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { forbidRemote } from './remote';
import { cornerChip, expectOwnerShown, menuDialog, openMenu } from './shell-helpers';
import { storeClock } from './slot-time';
import { showChoice } from './show-choice';
import { watchSyncPoll } from './sync-poll';

// Task 21.4 (plan Decision 8, the approved mockup): seasons inside Arena standings. A season picker, the current season's
// countdown, end time (local and UTC), prizes and rule; the owner's season rank and progress to five human bouts; an
// archived season's frozen ranks with medals and its promotion footnote; and season titles and badges on profile cards.
// The fixture preview serves two seasons: '1' ("Season 2", current) and '0' ("Season 1", closed with medals).

const production = process.env.PLAYWRIGHT_STATIC === 'true';
// Times are checked in one zone: the fixture seasons end at 00:00 UTC, 03:00 in Jerusalem (summer time until 25 Oct 2026).
test.use({ timezoneId: 'Asia/Jerusalem' });

const ASTER = ARENA_GLADIATORS.aster.id;
const [CURRENT, PREVIOUS] = FIXTURE_SEASONS;
const ASTER_ROW = ARENA_STANDINGS.bronze.find(row => row.gladiatorId === ASTER)!;
/** The world fixture's time: 14 days into season 2, 40 minutes into its slot (13 days 23 h 20 min left). */
const NOW = worldFixture.serverNowMs;

const standings = (page: Page) => page.getByRole('region', { name: 'Arena standings', exact: true });
const picker = (page: Page) => standings(page).getByRole('combobox', { name: 'Season' });
const table = (page: Page, league: string) => page.getByRole('table', { name: `${league} league standings` });
const rowOf = (page: Page, league: string, name: string) => table(page, league).getByRole('row').filter({ has: page.getByRole('button', { name: `Profile: ${name}`, exact: true }) });
const profileCard = (page: Page, name: string) => page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Opens the fixture camp (the owner Aster, or a visitor) with the display clock held at the world fixture's time, and the Arena menu. */
async function openStandings(page: Page, visitor = false) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/game/?mode=fixture${visitor ? '&as=visitor' : ''}`);
  if (!visitor) await expectOwnerShown(page, 'Aster');
  await page.waitForFunction(() => !!window.__cloudiatorShell);
  await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), NOW);
  await openMenu(page, 'Arena');
  await expect(table(page, 'Bronze').locator('tbody tr')).toHaveCount(50, { timeout: 45_000 });
}
/**
 * A screenshot of the window for the visual review (as the mockup's views), with `top` scrolled to the top of its menu
 * panel (or `bottom` to its bottom) first; saved in the test's output folder and copied to the workspace after the run.
 */
async function shot(page: Page, testInfo: TestInfo, name: string, align: { top?: Locator; bottom?: Locator } = {}) {
  await align.top?.evaluate(el => el.scrollIntoView({ block: 'start' }));
  await align.bottom?.evaluate(el => el.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: testInfo.outputPath(`seasons-${testInfo.project.name}-${name}.png`) });
}

// The expected times below are written in the 24-hour form (Patch A item 7: the clock setting decides, and the browser's own locale is 12-hour).
// These cases read the standings' rows, not their paging: Show 50 puts all fifty read on the page (Patch 1.9 Task 32; arena.spec.ts pages them).
test.beforeEach(async ({ context }) => { await storeClock(context, '24'); await showChoice(context, { standings: 50 }); });

test.describe('seasons in the fixture preview', () => {
  test.skip(production, 'These checks use the fixture preview.');

  test('shows the current season countdown, prizes and own qualification progress', { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
    const remote = forbidRemote(page, baseURL);
    await openStandings(page);
    const section = standings(page);
    await expect(section.getByText('Current season', { exact: true })).toBeVisible();
    // The picker: the current season and the finished one, by its local end date.
    await expect(picker(page).locator('option')).toHaveText(['Season 2 · current', 'Season 1 · ended Sat 26 Sep']);
    await expect(picker(page)).toHaveValue(CURRENT.seasonId);
    // The season card: the countdown on the shared display clock, the end in local time with the UTC time, the prizes and the rule.
    const season = section.getByRole('region', { name: 'Season 2 ends in 13 days 23 h' });
    await expect(season).toBeVisible();
    await expect(season).toContainText('Sat 24 Oct, 03:00 your time (00:00 UTC). Ratings then restart at 1000; level, gear, gold and renown stay.');
    // Patch 1.6: the fixture's current season was opened under rules v2, so its card lists every league's gold prizes, Aster's Bronze marked.
    const prizes = season.getByRole('table', { name: 'Season prizes in gold' });
    await expect(prizes.getByRole('columnheader')).toHaveText(['League', '1st', '2nd', '3rd']);
    await expect(prizes.locator('tbody tr')).toHaveText([/^Bronze · yours\s*200\s*120\s*80$/, /^Silver\s*300\s*180\s*120$/, /^Gold\s*400\s*240\s*160$/,
      /^Champion\s*500\s*300\s*200$/]);
    await expect(prizes.getByRole('row', { name: /Bronze · yours/ })).toHaveAttribute('aria-current', 'true');
    // The owner's row is highlighted: a background of its own, unlike the others.
    const background = (row: Locator) => row.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(await background(prizes.locator('tbody tr').first())).not.toBe(await background(prizes.locator('tbody tr').nth(1)));
    await expect(season.getByRole('list', { name: 'Season prizes' })).toHaveCount(0);
    await expect(season).toContainText('Gold for each place. Every league also pays 100, 60 and 40 renown, the Champion title for 1st, and gold, silver and bronze badges.');
    await expect(season).toContainText('Top 3 in each league among gladiators with at least 5 human bouts. Paid once, in your highest league where you qualify.');
    // The display clock moves the countdown; no read is needed.
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), CURRENT.endsAtMs - 90 * 60_000);
    await expect(section.getByRole('region', { name: 'Season 2 ends in 1 h 30 min' })).toBeVisible();
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), NOW);
    // Your standing keeps league, rating, renown and current combat strength, and adds the season rank and human bouts.
    const own = section.getByRole('region', { name: 'Your standing' });
    await expect(own.getByRole('term')).toHaveText(['League', 'Rating', 'Renown', 'Current combat strength', 'Season rank', 'Human bouts']);
    await expect(own.getByRole('definition')).toHaveText(['Bronze', '1015', '25', '412', `#${ASTER_ROW.rank}`, '3 of 5']);
    const progress = own.getByRole('progressbar', { name: 'Human bouts toward season rewards' });
    await expect(progress).toHaveAttribute('aria-valuenow', '3');
    await expect(progress).toHaveAttribute('aria-valuemax', '5');
    await expect(own).toContainText('2 more human bouts in the Bronze league to qualify there. NPC bouts do not count.');
    // Notes: You on the owner's row; ✓ Eligible on rows with five human bouts in their highest league; the footnote says so.
    await expect(rowOf(page, 'Bronze', 'Aster')).toContainText('You');
    await expect(rowOf(page, 'Bronze', 'Aster')).not.toContainText('✓ Eligible');
    await expect(rowOf(page, 'Bronze', 'Severus')).toContainText('✓ Eligible');
    // The mark keeps its mixed case (as the mockup and the footnote write it), unlike the other pills.
    await expect(rowOf(page, 'Bronze', 'Severus').getByText('✓ Eligible')).toHaveCSS('text-transform', 'none');
    await expect(table(page, 'Bronze')).not.toContainText(/1st|2nd|3rd/);
    await expect(section).toContainText('✓ Eligible: has 5 or more human bouts and this is their highest qualifying league.');
    await shot(page, testInfo, 'current', { top: section });
    await captureTaskShot(season, 'season-prizes-' + testInfo.project.name + '.png');
    await shot(page, testInfo, 'current-standing', { top: own });
    expect(remote).toEqual([]);
  });

  test('shows a visitor every league’s season prizes with no league marked', { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
    const remote = forbidRemote(page, baseURL);
    await openStandings(page, true);
    const season = standings(page).getByRole('region', { name: 'Season 2 ends in 13 days 23 h' });
    const prizes = season.getByRole('table', { name: 'Season prizes in gold' });
    await expect(prizes.locator('tbody tr')).toHaveText([/^Bronze\s*200/, /^Silver\s*300/, /^Gold\s*400/, /^Champion\s*500/]);
    await expect(prizes).not.toContainText('yours');
    await expect(prizes.locator('[aria-current]')).toHaveCount(0);
    await captureTaskShot(season, 'season-prizes-visitor-' + testInfo.project.name + '.png');
    expect(remote).toEqual([]);
  });

  test('a season picked from the picker goes back to page 1 of its standings', async ({ page, context }) => {
    // This case is about paging: it takes the Fit size, whatever the other cases of this file save.
    await context.addInitScript(() => { try { localStorage.removeItem('cloudiator.page-size.v1'); } catch { /* none */ } });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture');
    await expectOwnerShown(page, 'Aster');
    await page.waitForFunction(() => !!window.__cloudiatorShell);
    await page.evaluate(ms => window.__cloudiatorShell!.clock.freeze(ms), NOW);
    const menu = await openMenu(page, 'Arena');
    const bar = menu.getByRole('navigation', { name: 'Pages' });
    const label = bar.locator('b').first();
    await expect(table(page, 'Bronze').locator('tbody tr')).toHaveCount(10, { timeout: 45_000 });
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText('Page 2');
    await picker(page).selectOption({ label: 'Season 1 · ended Sat 26 Sep' });
    await expect(standings(page).getByText('Archived season', { exact: true })).toBeVisible();
    await expect(table(page, 'Bronze').locator('tbody tr')).toHaveCount(10);
    await expect(label).toHaveText(/^Page 1( of \d+)?$/);
    await bar.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(label).toHaveText(/^Page 2/);
    await picker(page).selectOption({ label: 'Season 2 · current' });
    await expect(standings(page).getByText('Current season', { exact: true })).toBeVisible();
    await expect(label).toHaveText('Page 1');
  });

  for (const visitor of [false, true]) {
    test(`switches to a finished season with medals, no Your standing and the promotion footnote${visitor ? ' (visitor)' : ''}`, { tag: '@render' }, async ({ page, baseURL }, testInfo) => {
      const remote = forbidRemote(page, baseURL);
      await openStandings(page, visitor);
      const section = standings(page);
      await expect(section.getByRole('region', { name: 'Your standing' })).toHaveCount(visitor ? 0 : 1);
      await picker(page).selectOption({ label: 'Season 1 · ended Sat 26 Sep' });
      await expect(section.getByText('Archived season', { exact: true })).toBeVisible();
      // The finished season: frozen at the close, its end in local time with UTC, and no countdown or Your standing.
      const final = section.getByRole('region', { name: 'Season 1 final standings' });
      await expect(final).toContainText('Ended Sat 26 Sep, 03:00 your time (00:00 UTC). Frozen at the close; medals show the season rewards.');
      await expect(section.getByRole('region', { name: /ends in/ })).toHaveCount(0);
      await expect(section.getByRole('region', { name: 'Your standing' })).toHaveCount(0);
      // Frozen ranks with medals: Lucilla ranks first but was promoted and qualified in Silver, so Bronze's medals go on.
      const bronze = FIXTURE_ARCHIVE[PREVIOUS.seasonId].bronze;
      await expect(table(page, 'Bronze').locator('tbody tr')).toHaveCount(50);
      await expect(table(page, 'Bronze').locator('tbody tr').first()).toContainText(`1Lucilla${bronze[0].rating}${bronze[0].humanWins}–${bronze[0].humanLosses}Promoted`);
      await expect(rowOf(page, 'Bronze', 'Lucilla')).not.toContainText(/1st|2nd|3rd/);
      await expect(rowOf(page, 'Bronze', 'Severus')).toContainText('🥇 1st · Champion');
      // The medal is decoration: the notes cell's accessible name carries the place text once, without the emoji.
      await expect(rowOf(page, 'Bronze', 'Severus').getByRole('cell').last()).toHaveAccessibleName('1st · Champion');
      await expect(rowOf(page, 'Bronze', 'Nerva')).toContainText('🥈 2nd');
      await expect(rowOf(page, 'Bronze', 'Aster')).toContainText('🥉 3rd');
      if (visitor) await expect(table(page, 'Bronze')).not.toContainText('You');
      else await expect(rowOf(page, 'Bronze', 'Aster')).toContainText('You');
      await expect(rowOf(page, 'Bronze', 'Gallus')).toContainText('Inactive');
      await expect(table(page, 'Bronze')).not.toContainText('✓ Eligible');
      await expect(section).toContainText('Lucilla was promoted and qualified in a higher league, so only that league can reward Lucilla, and the Bronze medals go to the next eligible gladiators.');
      // Read-only: the section offers the leagues, the names, the picker and paging, and nothing else.
      const buttons = await section.getByRole('button').allTextContents();
      expect(buttons.filter(name => !['Bronze', 'Silver', 'Gold', 'Champion', 'More'].includes(name) && !bronze.some(r => r.name === name))).toEqual([]);
      if (!visitor) {
        await shot(page, testInfo, 'archived', { top: section });
        await shot(page, testInfo, 'archived-footnote', { bottom: section.getByText(/was promoted and qualified/) });
      }
      // Silver's champion is Lucilla; no promoted qualifier ranks above its medals, so the footnote gives the rule.
      await section.getByRole('group', { name: 'League' }).getByRole('button', { name: 'Silver' }).click();
      await expect(rowOf(page, 'Silver', 'Lucilla')).toContainText('🥇 1st · Champion');
      await expect(rowOf(page, 'Silver', 'Marcellus')).toContainText('🥈 2nd');
      await expect(section).toContainText('A gladiator promoted during the season is rewarded only in their highest league with at least 5 human bouts');
      // Back to the current season: its card returns (and the owner's standing).
      await picker(page).selectOption({ label: 'Season 2 · current' });
      await expect(section.getByRole('region', { name: 'Season 2 ends in 13 days 23 h' })).toBeVisible();
      await expect(section.getByRole('region', { name: 'Your standing' })).toHaveCount(visitor ? 0 : 1);
      if (visitor) await shot(page, testInfo, 'visitor', { top: section });
      expect(remote).toEqual([]);
    });
  }

  test('shows the champion title and badges on a profile card, and nothing for a gladiator without prestige', { tag: '@render' }, async ({ page }, testInfo) => {
    await openStandings(page);
    await picker(page).selectOption({ label: 'Season 1 · ended Sat 26 Sep' });
    await standings(page).getByRole('group', { name: 'League' }).getByRole('button', { name: 'Silver' }).click();
    await rowOf(page, 'Silver', 'Lucilla').getByRole('button', { name: 'Profile: Lucilla', exact: true }).click();
    const lucilla = profileCard(page, 'Lucilla');
    await expect(lucilla.getByText('Champion · Season 1 Silver', { exact: true })).toBeVisible();
    await expect(lucilla.getByRole('list', { name: 'Season badges' }).getByRole('listitem')).toHaveText(['🥇 Season 1 · Silver']);
    // 2.0.4 part 3 (Decision 1): beside the 1112 px menu window there is no room for the card, so it covers the panel and the standings
    // are hidden while it is open; the picture then starts at the card.
    await shot(page, testInfo, 'profile', { top: await standings(page).isVisible() ? standings(page) : lucilla });
    await lucilla.getByRole('button', { name: 'Close profile' }).click();
    // A third place: a bronze badge and no title.
    await standings(page).getByRole('group', { name: 'League' }).getByRole('button', { name: 'Bronze' }).click();
    await rowOf(page, 'Bronze', 'Aster').getByRole('button', { name: 'Profile: Aster', exact: true }).click();
    const aster = profileCard(page, 'Aster');
    await expect(aster.getByRole('list', { name: 'Season badges' }).getByRole('listitem')).toHaveText(['🥉 Season 1 · Bronze']);
    await expect(aster).not.toContainText('Champion ·');
    await aster.getByRole('button', { name: 'Close profile' }).click();
    // Varro qualified in Bronze but placed fifth: no award, so no title line and no badge list.
    // 2.0.4 part 3 (Decision 1): the card covers the standings while it is open, so his row's record is read before it opens.
    const closedRecord = (await rowOf(page, 'Bronze', 'Varro').locator('td').nth(2).textContent())!.trim();
    await rowOf(page, 'Bronze', 'Varro').getByRole('button', { name: 'Profile: Varro', exact: true }).click();
    const varro = profileCard(page, 'Varro');
    await expect(varro).toContainText(/Rating\s*\d+/);
    // The closed season's standings name that season (Avi, 2026-10-30: "Season 1 · 12–3"), never "This season".
    await expect(varro.getByRole('region', { name: 'Record' })).toContainText(new RegExp(`Season 1\\s*${closedRecord}`));
    await expect(varro).not.toContainText('This season');
    await expect(varro.getByRole('list', { name: 'Season badges' })).toHaveCount(0);
    await expect(varro).not.toContainText('Champion ·');
    await varro.getByRole('button', { name: 'Close profile' }).click();
    // The current season's standings: "This season", with that row's record.
    await picker(page).selectOption({ label: 'Season 2 · current' });
    const current = rowOf(page, 'Bronze', 'Varro');
    const currentRecord = (await current.locator('td').nth(2).textContent())!.trim();
    await current.getByRole('button', { name: 'Profile: Varro', exact: true }).click();
    await expect(profileCard(page, 'Varro').getByRole('region', { name: 'Record' })).toContainText(new RegExp(`This season\\s*${currentRecord}`));
    await expect(profileCard(page, 'Varro')).not.toContainText('Season 2');
  });

  test('fits the standings sheet at 360 px with no horizontal scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await openStandings(page);
    const sheet = menuDialog(page, 'Arena');
    const body = sheet.getByTestId('menu-body');
    const fits = async () => {
      expect(await wide(page)).toBeLessThanOrEqual(0);
      expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const box = (await picker(page).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      // The table fits its own box too: no sideways scrolling for the medals or the eligible marks.
      const [scroll, client] = await table(page, 'Bronze').evaluate(el => [el.parentElement!.scrollWidth, el.parentElement!.clientWidth]);
      expect(scroll, `table ${scroll} px in ${client} px`).toBeLessThanOrEqual(client);
      // Patch 1.6: the current season's prize table fits its card.
      const prizes = standings(page).getByRole('table', { name: 'Season prizes in gold' });
      if (await prizes.count()) {
        const [inner, outer] = await prizes.evaluate(el => [el.getBoundingClientRect().right, el.parentElement!.getBoundingClientRect().right]);
        expect(inner, 'the prize table inside its card').toBeLessThanOrEqual(outer + 0.5);
        expect(inner).toBeLessThanOrEqual(360);
      }
    };
    await expect(standings(page).getByRole('region', { name: 'Season 2 ends in 13 days 23 h' })).toBeVisible();
    await fits();
    await shot(page, testInfo, 'phone-current', { top: standings(page) });
    await expect(standings(page).getByRole('table', { name: 'Season prizes in gold' })).toBeVisible();
    await standings(page).getByRole('table', { name: 'Season prizes in gold' }).scrollIntoViewIfNeeded();
    await captureTaskShot(page, 'season-prizes-360-' + testInfo.project.name + '.png');
    await shot(page, testInfo, 'phone-standing', { top: standings(page).getByRole('region', { name: 'Your standing' }) });
    await picker(page).selectOption({ label: 'Season 1 · ended Sat 26 Sep' });
    await expect(rowOf(page, 'Bronze', 'Severus')).toContainText('🥇 1st · Champion');
    await fits();
    await shot(page, testInfo, 'phone-archived', { top: standings(page) });
    // Task 24.0c fix round 1: the fit must not depend on Segoe UI. CI's Linux runner, with another system-ui font, found the
    // archived table 342 px wide in its 332 px box. A wider stack (Verdana here, DejaVu Sans where Verdana is missing),
    // forced for this check only, must fit too: the archived season with its medal notes, then the current one.
    await page.addStyleTag({ content: 'body, body * { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
    await page.evaluate(() => document.fonts.ready);
    await fits();
    await shot(page, testInfo, 'phone-archived-wide-font', { top: standings(page) });
    await picker(page).selectOption({ label: 'Season 2 · current' });
    await expect(standings(page).getByRole('region', { name: 'Season 2 ends in 13 days 23 h' })).toBeVisible();
    await fits();
  });
});

// ------------------------------------------------------------------ live mode through the test transport

const SEASON_MS = 2_419_200_000;
const liveRow = (rank: number, gladiatorId: string, name: string, extra: Partial<StandingRow> = {}): StandingRow => ({ rank, gladiatorId, name, rating: 1100 - rank,
  humanWins: 3, humanLosses: 2, promoted: false, inactive: false, rewardEligible: true, awardPlace: null, ...extra });
/** A current season ('7', Season 8) ending in 10 days, and the finished season '6' (Season 7) before it. */
function liveSeasons(now: number): SeasonView[] {
  const end = now + 10 * 86_400_000;
  return [{ seasonId: '7', startsAtMs: end - SEASON_MS, endsAtMs: end, closedAtMs: null },
    { seasonId: '6', startsAtMs: end - 2 * SEASON_MS, endsAtMs: end - SEASON_MS, closedAtMs: end - SEASON_MS + 4_000 }];
}

test.describe('seasons in live mode', () => {
  test.skip(production, 'Live mode uses development-only intercepted Supabase transport.');

  test('a visitor reads a finished season’s frozen archive, without any owner read or command', async ({ page, context }) => {
    const world = emptyWorld();
    const filler = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, filler(1), 'Livia')] };
    const archive: StandingsPage = { league: 'bronze', seasonId: '6', archived: true, nextCursor: null, rows: [
      liveRow(1, filler(2), 'Varro', { promoted: true, rewardEligible: false }), liveRow(2, filler(3), 'Livia', { awardPlace: 1 }),
      liveRow(3, filler(4), 'Cassia', { awardPlace: 2 }), liveRow(4, filler(5), 'Brutus', { awardPlace: 3 }),
      liveRow(5, filler(6), 'Nerva', { humanWins: 0, humanLosses: 0, inactive: true, rewardEligible: false })] };
    const live = await routeLiveReads(context, { world, standings: [current, archive], seasons: liveSeasons(world.serverNowMs) });
    await page.goto('/game/');
    await openMenu(page, 'Arena');
    await expect(rowOf(page, 'Bronze', 'Livia')).toContainText('✓ Eligible');
    await expect(standings(page).getByRole('region', { name: /^Season 8 ends in (9 days 23 h|10 days 0 h)$/ })).toBeVisible();
    await picker(page).selectOption('6');
    await expect(standings(page).getByRole('region', { name: 'Season 7 final standings' })).toBeVisible();
    await expect(rowOf(page, 'Bronze', 'Livia')).toContainText('🥇 1st · Champion');
    await expect(rowOf(page, 'Bronze', 'Brutus')).toContainText('🥉 3rd');
    await expect(rowOf(page, 'Bronze', 'Nerva')).toContainText('Inactive');
    await expect(standings(page)).toContainText('Varro was promoted and qualified in a higher league, so only that league can reward Varro, and the Bronze medals go to the next eligible gladiators.');
    await expect(standings(page).getByRole('region', { name: 'Your standing' })).toHaveCount(0);
    // The archive was read from the frozen table for that season, as a visitor; no owner state, no gladiator row read.
    const archived = live.requests.filter(r => r.table === 'season_standings');
    expect(archived.length).toBeGreaterThan(0);
    expect(archived.every(r => r.query.get('season_index') === 'eq.6' && r.reader === null)).toBe(true);
    expect(live.requests.some(r => r.table === 'owner_state' || (r.table === 'arena_standing_reads' && r.query.has('gladiator_id')))).toBe(false);
    expect(live.requests.every(r => r.reader === null)).toBe(true);
  });

  // Patch 1.6: a season's card follows its own rules version (the `seasons` row's, M27), not the active one: season 1 (v1) keeps its list.
  for (const opened of ['v1', 'v2'] as const) {
    test(`words a season opened under ${opened} with its own rules, whatever the active version`, async ({ page, context }) => {
      const world = emptyWorld();
      const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, '00000000-0000-4000-8000-000000000001', 'Livia')] };
      const seasons = liveSeasons(world.serverNowMs).map((s, i) => ({ ...s, rulesVersion: i === 0 ? opened : 'v1' }));
      const live = await routeLiveReads(context, { world, standings: [current], seasons, rulesVersion: opened === 'v1' ? 'v2' : 'v1' });
      await page.goto('/game/');
      await openMenu(page, 'Arena');
      const season = standings(page).getByRole('region', { name: /^Season 8 ends in / });
      await expect(season).toBeVisible();
      if (opened === 'v1') {
        await expect(season.getByRole('list', { name: 'Season prizes' }).getByRole('listitem')).toHaveText([
          /500 gold · 100 renown · Champion title · gold badge/, /300 gold · 60 renown · silver badge/, /200 gold · 40 renown · bronze badge/]);
        await expect(season.getByRole('table')).toHaveCount(0);
      } else {
        const prizes = season.getByRole('table', { name: 'Season prizes in gold' });
        await expect(prizes.locator('tbody tr')).toHaveText([/^Bronze\s*200/, /^Silver\s*300/, /^Gold\s*400/, /^Champion\s*500/]);
        // A visitor: no league is marked.
        await expect(prizes).not.toContainText('yours');
      }
      const lists = live.requests.filter(r => r.table === 'seasons' && r.query.get('limit') === '50');
      expect(lists.length).toBeGreaterThan(0);
      expect(lists.every(r => r.query.get('select')!.split(',').includes('rules_version'))).toBe(true);
    });
  }

  // Task 21.3 review M2: each page costs a season lookup, so the panel must not read more than it needs at a new revision.
  test('reads the current season again at each new revision, a picked finished season never, and the season list only when stale', async ({ page, context }) => {
    const world = emptyWorld();
    const filler = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, filler(1), 'Livia')] };
    const archive: StandingsPage = { league: 'bronze', seasonId: '6', archived: true, nextCursor: null, rows: [liveRow(1, filler(2), 'Varro', { awardPlace: 1 })] };
    const live = await routeLiveReads(context, { world, standings: [current, archive], seasons: liveSeasons(world.serverNowMs) });
    await page.clock.install();
    // Each publish fires the next 30 s poll once it is armed (tests/browser/sync-poll.ts; Task 24.0c fix round 1).
    const poll = await watchSyncPoll(page);
    await page.goto('/game/');
    await openMenu(page, 'Arena');
    await expect(rowOf(page, 'Bronze', 'Livia')).toContainText('✓ Eligible');
    const views = () => live.count('arena_standing_reads');
    const frozen = () => live.count('season_standings');
    const lists = () => live.requests.filter(r => r.table === 'seasons' && r.query.get('limit') === '50').length;
    const lookups = () => live.requests.filter(r => r.table === 'seasons' && r.query.get('limit') === '1').length;
    const worlds = () => live.count('world_actor_reads');
    // (The development server's React Strict Mode mounts the panel's effects twice, so counts at opening are not pinned.)
    await expect.poll(lists).toBeGreaterThan(0);
    const counts = () => [views(), lookups(), lists(), frozen()];
    /** The server publishes a new revision, and the sync controller's next poll (30 s) loads it. */
    const publish = async (revision: string) => {
      const seen = worlds();
      live.setWorld({ ...world, revision });
      await poll.nextSyncPoll();
      await expect.poll(worlds).toBeGreaterThan(seen);
    };
    /**
     * The panel's reads for a new revision land some time after the world's (Task 24.0c fix round 1: a fixed 500 ms was too
     * short on CI): the counts must reach `expected` and still be `expected` 500 ms later, so a late extra read fails too.
     */
    const settlesAt = async (expected: number[]) => {
      await expect.poll(counts).toEqual(expected);
      await page.waitForTimeout(500);
      expect(counts()).toEqual(expected);
    };
    // The current season: its page again (one season lookup, one view read); the list is not stale, so it is not read.
    let before = counts();
    await publish('empty-2');
    await settlesAt([before[0] + 1, before[1] + 1, before[2], before[3]]);
    // A picked finished season is read once; its frozen archive is not read again at a new revision, nor anything else.
    await picker(page).selectOption('6');
    await expect(rowOf(page, 'Bronze', 'Varro')).toContainText('🥇 1st · Champion');
    before = counts();
    expect(before[3]).toBeGreaterThan(0);
    await publish('empty-3');
    await settlesAt(before);
    // Back to the current season: read at the pick, and again at the next revision.
    await picker(page).selectOption('7');
    await expect(rowOf(page, 'Bronze', 'Livia')).toContainText('✓ Eligible');
    before = counts();
    await publish('empty-4');
    await settlesAt([before[0] + 1, before[1] + 1, before[2], before[3]]);
  });

  test('follows the current season to the next one when the newest season was closed at opening', async ({ page, context }) => {
    const world = emptyWorld();
    const filler = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    // At opening the newest season ('6') is already closed: the view follows it, as an archive.
    const archive: StandingsPage = { league: 'bronze', seasonId: '6', archived: true, nextCursor: null, rows: [liveRow(1, filler(2), 'Varro', { awardPlace: 1 })] };
    const live = await routeLiveReads(context, { world, standings: [archive] });
    await page.clock.install();
    await page.goto('/game/');
    await openMenu(page, 'Arena');
    await expect(rowOf(page, 'Bronze', 'Varro')).toContainText('🥇 1st · Champion');
    await expect(standings(page).getByText('Archived season', { exact: true })).toBeVisible();
    // A boundary opens season '7' (Season 8) with a new revision: the panel reads the current season again and lists it.
    live.setStandings([{ league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, filler(1), 'Livia')] }, archive]);
    const seen = live.count('world_actor_reads');
    live.setWorld({ ...world, revision: 'empty-2' });
    await page.clock.fastForward(30_000);
    await expect.poll(() => live.count('world_actor_reads')).toBeGreaterThan(seen);
    await expect(rowOf(page, 'Bronze', 'Livia')).toContainText('✓ Eligible');
    await expect(standings(page).getByText('Current season', { exact: true })).toBeVisible();
    await expect(picker(page).locator('option')).toHaveText(['Season 8 · current', /^Season 7 · ended /]);
  });

  test('shows the owner’s season rank and human bouts from its own row when it is outside the loaded page', async ({ page, context }) => {
    const user = await seedSession(context);
    const owner = structuredClone(ownerFixture);
    const world = emptyWorld();
    // Fifty rows on the first page; the owner ranks 57th, so only the one-row read can tell its rank.
    const first: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: '7:50',
      rows: Array.from({ length: 50 }, (_, i) => liveRow(i + 1, `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, `Rival ${i + 1}`)) };
    const rest: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [
      ...Array.from({ length: 6 }, (_, i) => liveRow(51 + i, `00000000-0000-4000-8000-${String(51 + i).padStart(12, '0')}`, `Rival ${51 + i}`)),
      liveRow(57, owner.gladiatorId, owner.name, { humanWins: 1, humanLosses: 3, rewardEligible: false })] };
    const live = await routeLiveReads(context, { world, owner, standings: [first, rest], seasons: liveSeasons(world.serverNowMs) });
    await page.goto('/game/');
    await expectOwnerShown(page, owner.name);
    await openMenu(page, 'Arena');
    await expect(table(page, 'Bronze').locator('tbody tr')).toHaveCount(50);
    const own = standings(page).getByRole('region', { name: 'Your standing' });
    await expect(own.getByRole('definition').nth(4)).toHaveText('#57');
    await expect(own.getByRole('definition').nth(5)).toHaveText('4 of 5');
    await expect(own).toContainText('1 more human bout in the Bronze league to qualify there. NPC bouts do not count.');
    // One row of the current season's live view, for the owner's league and gladiator, read as the signed-in owner.
    const mine = live.requests.filter(r => r.table === 'arena_standing_reads' && r.query.has('gladiator_id'));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every(r => r.query.get('gladiator_id') === `eq.${owner.gladiatorId}` && r.query.get('league') === `eq.${owner.progression.league}`
      && r.query.get('season_index') === 'eq.7' && r.query.get('limit') === '1' && r.reader === user.id)).toBe(true);
  });
});

// 2.0 balance Task 16 fix round 1 (the approved mockup's "Final standings" and "Season end: moved down" states; SQL35 section 7): a finished
// season opened under v3 marks the gladiators it moved down ("↓ Bronze") with the footnote, read as a visitor from `season_demotions`; How
// leagues work explains the move down only for a season opened under v3; and the owner moved down gets the season-end notice in Notifications.
test.describe('moves down at a v3 season’s end (2.0)', () => {
  test.skip(production, 'Live mode uses development-only intercepted Supabase transport.');
  const filler = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const NERVA = filler(4);
  const v3Seasons = (now: number, opened: 'v2' | 'v3' = 'v3') => liveSeasons(now).map((s, i) => ({ ...s, rulesVersion: i === 0 ? opened : 'v3' }));
  const FOOTNOTE = '↓ Bronze: among the lowest 10% by win rate of this league’s gladiators with 60 or more regular Arena bouts against players. '
    + 'They fight one league lower from the next season; a gladiator promoted this season or the last is safe.';

  test('a finished v3 season marks its moves down with the footnote; the move-down rule shows for v3 seasons only', async ({ page, context }, testInfo) => {
    const world = emptyWorld();
    const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, filler(1), 'Livia')] };
    const bronze: StandingsPage = { league: 'bronze', seasonId: '6', archived: true, nextCursor: null, rows: [liveRow(1, filler(5), 'Brutus', { awardPlace: 1 })] };
    const silver: StandingsPage = { league: 'silver', seasonId: '6', archived: true, nextCursor: null, rows: [
      liveRow(1, filler(2), 'Varro', { awardPlace: 1 }), liveRow(2, filler(3), 'Cassia', { awardPlace: 2 }),
      liveRow(3, NERVA, 'Nerva', { humanWins: 22, humanLosses: 42, awardPlace: 3 })] };
    const live = await routeLiveReads(context, { world, standings: [current, bronze, silver], seasons: v3Seasons(world.serverNowMs), rulesVersion: 'v3',
      demotions: [{ gladiatorId: NERVA, seasonId: '6', fromLeague: 'silver', toLeague: 'bronze', wins: 22, bouts: 64, demotedAtMs: world.serverNowMs - 86_400_000 }] });
    await page.goto('/game/');
    await openMenu(page, 'Arena');
    await expect(rowOf(page, 'Bronze', 'Livia')).toBeVisible();
    // The current season was opened under v3: How leagues work explains the move down.
    await expect(standings(page).getByTestId('move-down-rule')).toHaveCount(1);
    await picker(page).selectOption('6');
    await expect(standings(page).getByRole('region', { name: 'Season 7 final standings' })).toBeVisible();
    await standings(page).getByRole('group', { name: 'League' }).getByRole('button', { name: 'Silver', exact: true }).click();
    await expect(rowOf(page, 'Silver', 'Nerva')).toContainText('🥉 3rd');
    await expect(rowOf(page, 'Silver', 'Nerva').locator('[data-moved-down]')).toHaveText('↓ Bronze');
    await expect(rowOf(page, 'Silver', 'Nerva').locator('[data-moved-down] [data-league-badge="bronze"]')).toHaveCount(1);
    await expect(table(page, 'Silver').locator('[data-moved-down]')).toHaveCount(1);
    await expect(standings(page).getByTestId('moved-down-note')).toHaveText(FOOTNOTE);
    await expect(standings(page).getByTestId('move-down-rule')).toHaveCount(1);
    expect(await wide(page)).toBeLessThanOrEqual(0);
    await rowOf(page, 'Silver', 'Nerva').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'v3-moved-down', { bottom: standings(page).getByTestId('moved-down-note') });
    // Read as a visitor, for that season and league only; Bronze had no move down, so it shows no mark and no footnote.
    const marks = live.requests.filter(r => r.table === 'season_demotions');
    expect(marks.some(r => r.query.get('season_index') === 'eq.6' && r.query.get('league') === 'eq.silver')).toBe(true);
    expect(marks.every(r => r.query.get('season_index') === 'eq.6' && r.reader === null)).toBe(true);
    await standings(page).getByRole('group', { name: 'League' }).getByRole('button', { name: 'Bronze', exact: true }).click();
    await expect(rowOf(page, 'Bronze', 'Brutus')).toBeVisible();
    await expect(standings(page).locator('[data-moved-down]')).toHaveCount(0);
    await expect(standings(page).getByTestId('moved-down-note')).toHaveCount(0);
  });

  test('a season opened before v3 shows no move-down rule and reads no marks, whatever the active version', async ({ page, context }) => {
    const world = emptyWorld();
    const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, filler(1), 'Livia')] };
    const silver: StandingsPage = { league: 'silver', seasonId: '6', archived: true, nextCursor: null, rows: [liveRow(1, NERVA, 'Nerva', { awardPlace: 1 })] };
    const seasons = liveSeasons(world.serverNowMs).map(s => ({ ...s, rulesVersion: 'v2' }));
    const live = await routeLiveReads(context, { world, standings: [current, silver], seasons, rulesVersion: 'v3',
      demotions: [{ gladiatorId: NERVA, seasonId: '6', fromLeague: 'silver', toLeague: 'bronze', wins: 22, bouts: 64, demotedAtMs: world.serverNowMs - 86_400_000 }] });
    await page.goto('/game/');
    await openMenu(page, 'Arena');
    await expect(rowOf(page, 'Bronze', 'Livia')).toBeVisible();
    // The active rules are v3, but the shown season was opened under v2: How leagues work says nothing of a move down (review Minor 2).
    const explain = standings(page).getByRole('region', { name: 'How leagues work' });
    await expect(explain).toBeAttached();
    await expect(explain).not.toContainText('move down');
    await expect(standings(page).getByTestId('move-down-rule')).toHaveCount(0);
    await picker(page).selectOption('6');
    await standings(page).getByRole('group', { name: 'League' }).getByRole('button', { name: 'Silver', exact: true }).click();
    await expect(rowOf(page, 'Silver', 'Nerva')).toContainText('🥇 1st');
    await expect(standings(page).locator('[data-moved-down]')).toHaveCount(0);
    await expect(standings(page).getByTestId('moved-down-note')).toHaveCount(0);
    await expect(standings(page).getByTestId('move-down-rule')).toHaveCount(0);
    await expect(explain).not.toContainText('move down');
    expect(live.requests.filter(r => r.table === 'season_demotions')).toEqual([]);
  });

  for (const shown of ['moved down', 'climbed back', 'rules v2'] as const) {
    test(`the owner’s season-end notice in Notifications: ${shown}`, async ({ page, context }, testInfo) => {
      const user = await seedSession(context);
      const owner = structuredClone(ownerFixture);
      if (shown === 'climbed back') owner.progression.league = 'silver';
      const world = emptyWorld();
      const current: StandingsPage = { league: 'bronze', seasonId: '7', archived: false, nextCursor: null, rows: [liveRow(1, owner.gladiatorId, owner.name)] };
      const live = await routeLiveReads(context, { world, owner, standings: [current], seasons: v3Seasons(world.serverNowMs), rulesVersion: shown === 'rules v2' ? 'v2' : 'v3',
        demotions: [{ gladiatorId: owner.gladiatorId, seasonId: '6', fromLeague: 'silver', toLeague: 'bronze', wins: 22, bouts: 64, demotedAtMs: world.serverNowMs - 2 * 86_400_000 },
          { gladiatorId: NERVA, seasonId: '6', fromLeague: 'silver', toLeague: 'bronze', wins: 20, bouts: 61, demotedAtMs: world.serverNowMs - 2 * 86_400_000 }] });
      await page.goto('/game/');
      await expectOwnerShown(page, owner.name);
      await cornerChip(page).getByRole('button', { name: /^Messages(, \d+ new)?$/ }).click();
      const panel = page.getByRole('region', { name: 'Messages', exact: true });
      await panel.getByRole('tab', { name: /^Notifications/ }).click();
      const list = panel.getByRole('tabpanel');
      await expect(list.getByText(/^No results yet./)).toBeVisible();
      const notice = list.locator('[data-demotion-notice]');
      const noticeReads = () => live.requests.filter(r => r.table === 'league_demotion_notices').length;
      if (shown !== 'moved down') {
        // Climbed back: the notice is read and not shown (it no longer applies); under v2 it is not even read.
        if (shown === 'climbed back') await expect.poll(noticeReads).toBeGreaterThan(0);
        await page.waitForTimeout(300);
        await expect(notice).toHaveCount(0);
        if (shown === 'rules v2') expect(noticeReads()).toBe(0);
        return;
      }
      await expect(notice).toHaveAccessibleName('Season 7 ended: you move down to Bronze');
      await expect(notice.locator('p')).toHaveText([
        // The two badges with the arrow between them (decorative) open the first line.
        '→ Your Silver win rate was among the league’s lowest 10%: 22 wins in 64 Arena bouts against players (34%).',
        'From Season 8 you fight in the Bronze league. Gold, gear, renown, titles and season prizes stay.',
        'To climb back to Silver: a full season with at least 60 Arena bouts against players, half of them won.']);
      await expect(notice.locator('[data-league-badge]')).toHaveCount(2);
      expect(await wide(page)).toBeLessThanOrEqual(0);
      await shot(page, testInfo, 'v3-demotion-notice');
      // Read as the owner from its own notices; another gladiator's never reaches the page.
      const reads = live.requests.filter(r => r.table === 'league_demotion_notices');
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.every(r => r.reader === user.id)).toBe(true);
      await expect(list.locator('[data-demotion-notice]')).toHaveCount(1);
    });
  }
});
