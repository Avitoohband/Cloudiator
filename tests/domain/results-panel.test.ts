import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/features/shell/menu-prefs', () => ({ useMenuPrefs: () => [{ lists: 'pages' }, () => {}] }));
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ActivitySummary, PublicActivitySummary } from '@contracts/events';
import type { GameNotification, ResultRow, ResultsPage } from '@contracts/reads';
import { resultLine, resultTime } from '@/features/results/result-text';
import { ResultsPanel, ResultsTabs, ResultsView, readResults, type ResultsModel } from '@/features/results/ResultsPanel';
import { DungeonRewardsView } from '@/features/results/DungeonRewards';
import { createBoutsStore } from '@/features/bouts/bouts-store';
import { createDisplayClock } from '@/game/display-clock';
import { RESULTS_FIXTURE } from '../fixtures/results';
import { worldFixture } from '../fixtures/domain';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { pinDeviceClock } from '../fixtures/clock';

const ASTER = '0d5f8471-d919-428f-9ab7-058c95821757';
const DAY = 86_400_000;
/** The rows' settlement time, when every `available` replay below is kept (for seven days). */
const SETTLED = 1_791_590_400_000;
const RETENTION = 'Detailed replays are kept for 7 days. Results and credited rewards stay here for 90 days.';
const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function row(kind: PublicActivitySummary['resolvedKind'], result: PublicActivitySummary['result'], replay: 'available' | 'expired',
  { name = 'Aster', gladiatorId = ASTER, activityId = `${kind}-${result}-${replay}`, settledAtMs = SETTLED } = {}): ResultRow {
  return { gladiatorId, name, summary: { activityId, resolvedKind: kind, result, success: result !== 'defeat', settledAtMs,
    replayExpiry: replay === 'available' ? { state: 'available', expiresAtMs: settledAtMs + 7 * 86_400_000 } : { state: 'expired' } } };
}

describe('result lines', () => {
  it('keeps the dungeon outcome separate from the member result and the retained replay', () => {
    const result = (id: NonNullable<PublicActivitySummary['dungeon']>['id'], terminalFight: 1 | 2 | 3 | 4,
      partyWon: boolean, memberWon: boolean, replay: 'available' | 'expired' = 'available') => {
      const base = row('dungeon', memberWon ? 'victory' : 'defeat', replay);
      return resultLine({ ...base, summary: { ...base.summary, dungeon: { id, terminalFight, partyWon } } }, SETTLED);
    };
    expect(result('wolf-den', 4, true, true)).toEqual({ text: 'Wolf Den cleared: the Alpha of the Den fell', replay: true });
    expect(result('wolf-den', 4, false, false)).toEqual({ text: 'Wolf Den: the party lost to the Alpha', replay: true });
    expect(result('troll-hall', 3, false, false)).toEqual({ text: 'Troll Hall: the party lost in Room 3', replay: true });
    expect(result('troll-hall', 2, true, false)).toEqual({
      text: 'Troll Hall: the party won Room 2 with no fighters left to continue', replay: true,
    });
    expect(result('wolf-den', 4, true, false, 'expired')).toEqual({
      text: 'Wolf Den: Aster fell before the party cleared the dungeon · replay no longer kept', replay: false,
    });
  });

  it('says what Training and Rest did, never offers a replay and never says one is no longer kept (Tasks 7, 9)', () => {
    const trainingRow = row('training', 'completed', 'expired');
    expect(resultLine(trainingRow, SETTLED)).toEqual({ text: 'Aster finished training', replay: false });
    expect(resultLine(row('rest', 'completed', 'expired', { name: 'Cassia' }), SETTLED)).toEqual({ text: 'Cassia finished resting', replay: false });
    // Even a Training or Rest summary that claimed a kept replay offers none.
    expect(resultLine(row('training', 'completed', 'available'), SETTLED)).toEqual({ text: 'Aster finished training', replay: false });
  });

  it('offers the replay of a bout, an expedition or a tournament while it is kept, and says so once it is not', () => {
    expect(resultLine(row('arena', 'victory', 'available'), SETTLED)).toEqual({ text: 'Aster won an Arena bout', replay: true });
    expect(resultLine(row('arena', 'defeat', 'expired'), SETTLED)).toEqual({ text: 'Aster lost an Arena bout · replay no longer kept', replay: false });
    expect(resultLine(row('expedition', 'victory', 'available'), SETTLED)).toEqual({ text: 'Aster returned victorious from an expedition', replay: true });
    expect(resultLine(row('expedition', 'defeat', 'available'), SETTLED)).toEqual({ text: 'Aster was defeated on an expedition', replay: true });
    expect(resultLine(row('expedition', 'completed', 'expired'), SETTLED)).toEqual({ text: 'Aster returned from an expedition · replay no longer kept', replay: false });
    expect(resultLine(row('tournament', 'victory', 'available'), SETTLED)).toEqual({ text: 'Aster won a tournament', replay: true });
    expect(resultLine(row('tournament', 'defeat', 'available'), SETTLED)).toEqual({ text: 'Aster was knocked out of a tournament', replay: true });
  });

  it('keeps offering a replay until its expiry by server time, though its summary still says available (Task 22.5)', () => {
    const bout = row('arena', 'victory', 'available');
    const expiry = SETTLED + 7 * DAY;
    expect(resultLine(bout, expiry - 1)).toEqual({ text: 'Aster won an Arena bout', replay: true });
    // The server flips the summary at its next cleanup; the client already agrees from the expiry on.
    expect(resultLine(bout, expiry)).toEqual({ text: 'Aster won an Arena bout · replay no longer kept', replay: false });
    expect(resultLine(row('tournament', 'defeat', 'available'), expiry + DAY)).toEqual({ text: 'Aster was knocked out of a tournament · replay no longer kept', replay: false });
    // Training and Rest never say so, whatever the time.
    expect(resultLine(row('rest', 'completed', 'expired'), expiry + DAY)).toEqual({ text: 'Aster finished resting', replay: false });
  });

  it('includes a lapsed result (expired by server time, its summary not yet flipped) and one on its last day', () => {
    const rows = RESULTS_FIXTURE[0].rows;
    const lapsed = rows.find(r => r.summary.activityId === REPLAY_FIXTURES.lapsed.activityId)!;
    const lastDay = rows.find(r => r.summary.activityId === REPLAY_FIXTURES.lastDay.activityId)!;
    expect(lapsed.summary.replayExpiry).toEqual({ state: 'available', expiresAtMs: worldFixture.serverNowMs - 40 * 60_000 });
    expect(resultLine(lapsed, worldFixture.serverNowMs)).toEqual({ text: 'Aster won an Arena bout · replay no longer kept', replay: false });
    expect(lastDay.summary.replayExpiry).toEqual({ state: 'available', expiresAtMs: worldFixture.serverNowMs + 40 * 60_000 });
    expect(resultLine(lastDay, worldFixture.serverNowMs)).toEqual({ text: 'Aster won an Arena bout', replay: true });
  });

  it('describes every fixture result from its public fields only', () => {
    for (const fixture of RESULTS_FIXTURE[0].rows) {
      const line = resultLine(fixture, worldFixture.serverNowMs);
      expect(line.text.startsWith(fixture.name), fixture.summary.activityId).toBe(true);
      if (fixture.summary.resolvedKind === 'training' || fixture.summary.resolvedKind === 'rest') {
        expect(line.replay).toBe(false);
        expect(line.text).not.toContain('no longer kept');
      } else {
        // By the fixture world's server time: a summary that still says `available` past its expiry offers no replay.
        const { replayExpiry } = fixture.summary;
        expect(line.replay, fixture.summary.activityId).toBe(replayExpiry.state === 'available' && replayExpiry.expiresAtMs > worldFixture.serverNowMs);
        expect(line.text.endsWith(' · replay no longer kept'), fixture.summary.activityId).toBe(!line.replay);
      }
      expect(line.text).not.toMatch(/\b(renown|gold|money|xp|rating|rewards?)\b/i);
    }
  });
});

// Patch A, item 7: a settlement time is the shared formatter's. The device's clock setting is pinned to 24-hour for the rows
// below (the form these tests were written in); the 12-hour form follows each.
describe("a result's time", () => {
  const at1440 = Date.UTC(2026, 9, 10, 13, 40);
  it('writes the day in fixed English and the time in the form the clock setting asks for', () => {
    expect(resultTime(at1440, '24', 'Europe/London')).toBe('Sat 10 Oct, 14:40');
    expect(resultTime(at1440, '12', 'Europe/London')).toBe('Sat 10 Oct, 2:40\xA0PM');
    expect(resultTime(Date.UTC(2026, 9, 10, 0, 5), '12', 'UTC')).toBe('Sat 10 Oct, 12:05\xA0AM');
    expect(resultTime(Date.UTC(2026, 8, 15, 3, 0), '24', 'UTC')).toBe('Tue 15 Sep, 03:00');
  });
});

describe('Results', () => {
  it('shows credited dungeon rewards only in the owner view and keeps them after replay expiry', () => {
    const summary: ActivitySummary = {
      ...row('dungeon', 'defeat', 'expired').summary, dungeon: { id: 'wolf-den', terminalFight: 3, partyWon: false },
      receiptId: 'secret-receipt', rewards: { money: 2, xp: 12, renown: 0, attributePoints: 0, items: [], overflowMoney: 0 },
    };
    const notification: GameNotification = {
      activityId: summary.activityId, kind: 'dungeon', settledAtMs: SETTLED, summary, destination: 'Wolf Den', levelAfter: null,
    };
    const owner = renderToStaticMarkup(createElement(DungeonRewardsView, { notes: [notification], serverNowMs: SETTLED, onWatch: noop }));
    expect(text(owner)).toContain('Wolf Den: the party lost in Room 3');
    expect(text(owner)).toContain('+2 gold');
    expect(text(owner)).toContain('+12 XP');
    expect(owner).not.toContain('secret-receipt');
    expect(owner).not.toContain('>Replay<');

    const everyone = renderToStaticMarkup(createElement(ResultsView, {
      model: { rows: [{ gladiatorId: ASTER, name: 'Aster', summary }], nextCursor: null, status: 'ready' },
      viewerId: ASTER, serverNowMs: SETTLED, onMore: noop, onRetry: noop, onWatch: noop,
    }));
    expect(text(everyone)).toContain('Wolf Den: the party lost in Room 3');
    expect(everyone).not.toMatch(/gold|XP|secret-receipt/);
  });

  const MINE = 'mine-0000';
  beforeEach(() => { pinDeviceClock('24'); });
  afterEach(() => { vi.restoreAllMocks(); });
  /** 120 results, a third of them the viewer's, newest first; the cursor is the next row's index. */
  const ROWS: ResultRow[] = Array.from({ length: 120 }, (_, i) => row(i % 4 === 0 ? 'training' : 'arena', 'victory', 'available', {
    name: i % 3 === 0 ? 'Mine' : `Other ${i}`, gladiatorId: i % 3 === 0 ? MINE : `other-${i}`, activityId: `activity-${String(i).padStart(3, '0')}`,
    settledAtMs: 1_791_590_400_000 - i * 60_000,
  }));
  function reader(rows: readonly ResultRow[] = ROWS) {
    const cursors: (string | undefined)[] = [];
    return {
      cursors,
      recent: async (cursor?: string): Promise<ResultsPage> => {
        cursors.push(cursor);
        const at = cursor ? Number(cursor) : 0;
        const page = rows.slice(at, at + 50);
        return { rows: structuredClone(page), nextCursor: page.length === 50 ? String(at + 50) : null };
      },
    };
  }
  const view = (model: ResultsModel, viewerId: string | null = MINE, serverNowMs: number | null = SETTLED) =>
    renderToStaticMarkup(createElement(ResultsView, { model, viewerId, serverNowMs, onMore: noop, onRetry: noop, onWatch: noop, timeZone: 'UTC' }));

  it('pages recent results 50 at a time and marks the viewer’s own rows', async () => {
    const reads = reader();
    let list = await readResults(reads, null);
    expect(list.rows.map(r => r.summary.activityId)).toEqual(ROWS.slice(0, 50).map(r => r.summary.activityId));
    expect(list.nextCursor).toBe('50');
    let html = view({ ...list, status: 'ready' });
    // Eight a page (Patch 1.9 Task 32); with more to read the pager says "more to see", and there is no More button.
    expect(html.match(/<li/g)).toHaveLength(8);
    expect(text(html)).toContain('more to see');
    expect(text(html)).not.toContain('More');
    // "You" marks exactly the viewer's own rows; a visitor (no viewer) sees none.
    expect(text(html).match(/\bYou\b/g)).toHaveLength(ROWS.slice(0, 8).filter(r => r.gladiatorId === MINE).length);
    expect(text(view({ ...list, status: 'ready' }, null))).not.toMatch(/\bYou\b/);

    list = await readResults(reads, list);
    expect(list.rows).toHaveLength(100);
    list = await readResults(reads, list);
    expect(list.rows).toHaveLength(120);
    expect(list.nextCursor).toBeNull();
    expect(reads.cursors).toEqual([undefined, '50', '100']);
    html = view({ ...list, status: 'ready' });
    // All read: 120 rows are fifteen pages of eight, and the label knows its end.
    expect(html.match(/<li/g)).toHaveLength(8);
    expect(text(html)).toContain('Page 1 of 15');
    expect(text(html)).not.toContain('more to see');
    expect(text(html).match(/\bYou\b/g)).toHaveLength(ROWS.slice(0, 8).filter(r => r.gladiatorId === MINE).length);
  });

  it('keeps at most 50 new rows a page, never repeats one, and ends a list whose reader ignores the cursor', async () => {
    const oversized = { recent: async (): Promise<ResultsPage> => ({ rows: structuredClone(ROWS.slice(0, 60)), nextCursor: 'next' }) };
    const first = await readResults(oversized, null);
    expect(first.rows).toHaveLength(50);
    // The same page again (a reader that ignores the cursor): nothing new, so the list ends.
    const again = await readResults(oversized, first);
    expect(again.rows).toHaveLength(60);
    expect(new Set(again.rows.map(r => r.summary.activityId)).size).toBe(60);
    const ended = await readResults({ recent: async () => ({ rows: structuredClone(ROWS.slice(0, 50)), nextCursor: 'x' }) }, first);
    expect(ended).toEqual({ ...first, nextCursor: null });
    // An exact multiple of 50 ends with an empty page.
    const hundred = reader(ROWS.slice(0, 100));
    let list = await readResults(hundred, null);
    list = await readResults(hundred, list);
    expect(list.nextCursor).toBe('100');
    list = await readResults(hundred, list);
    expect(list).toMatchObject({ nextCursor: null });
    expect(list.rows).toHaveLength(100);
  });

  it('offers a replay button only for a kept replay, and shows each result’s kind and settlement time', () => {
    const rows = [row('arena', 'victory', 'available'), row('training', 'completed', 'expired', { activityId: 'training-1' }),
      row('arena', 'defeat', 'expired', { activityId: 'gone-1' })];
    const html = view({ rows, nextCursor: null, status: 'ready' });
    expect(html.match(/<button[^>]*>Replay<\/button>/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Replay: Aster won an Arena bout"');
    expect(text(html)).toContain('Arena · Sat 10 Oct, 00:00');
    expect(text(html)).toContain('Training ·');
    expect(text(html)).toContain('Aster lost an Arena bout · replay no longer kept');
  });

  it("follows the clock setting: every row's settlement time moves with it", () => {
    const rows = [row('arena', 'victory', 'available'), row('training', 'completed', 'expired', { activityId: 'training-1', settledAtMs: SETTLED + 15 * 3_600_000 })];
    expect(text(view({ rows, nextCursor: null, status: 'ready' }))).toMatch(/Arena · Sat 10 Oct, 00:00.*Training · Sat 10 Oct, 15:00/);
    pinDeviceClock('12');
    const twelve = text(view({ rows, nextCursor: null, status: 'ready' }));
    expect(twelve).toMatch(/Arena · Sat 10 Oct, 12:00 AM.*Training · Sat 10 Oct, 3:00 PM/);
    expect(twelve).not.toMatch(/\d{2}:\d{2}(?! [AP]M)/);
  });

  it('explains retention in one plain line, and offers no replay once the server time passes the expiry (Task 22.5)', () => {
    const rows = [row('arena', 'victory', 'available'), row('expedition', 'victory', 'available', { activityId: 'trip-1', settledAtMs: SETTLED - DAY })];
    const kept = view({ rows, nextCursor: null, status: 'ready' });
    expect(text(kept)).toContain(RETENTION);
    expect(kept.match(/<button[^>]*>Replay<\/button>/g)).toHaveLength(2);
    // The expedition settled a day earlier: its replay goes a day before the bout's.
    const later = view({ rows, nextCursor: null, status: 'ready' }, MINE, SETTLED - DAY + 7 * DAY);
    expect(later.match(/<button[^>]*>Replay<\/button>/g)).toHaveLength(1);
    expect(text(later)).toContain('Aster returned victorious from an expedition · replay no longer kept');
    // Every state says it, a failed or empty list too.
    for (const status of ['loading', 'ready', 'failed'] as const) expect(text(view({ rows: [], nextCursor: null, status }))).toContain(RETENTION);
  });

  it('offers no replay and calls none gone until the shared clock has the server time, without an endless Loading', () => {
    const rows = [row('arena', 'victory', 'available'), row('arena', 'defeat', 'expired', { activityId: 'gone-1' })];
    const waiting = view({ rows, nextCursor: null, status: 'ready' }, MINE, null);
    expect(text(waiting)).toContain('Aster won an Arena bout');
    expect(text(waiting)).toContain('Aster lost an Arena bout');
    expect(text(waiting)).not.toContain('Loading recent results…');
    expect(waiting).not.toContain('>Replay<');
    expect(waiting).not.toContain('no longer kept');
    expect(resultLine(rows[0], null)).toEqual({ text: 'Aster won an Arena bout', replay: false });
  });

  // Arena replays Task 4 (spec 1): a player's Results has two tabs, My bouts (the default) and Everyone (today's list); a visitor sees
  // Everyone alone, with no tabs.
  it('shows Everyone alone to a visitor, and the tabs to a player', () => {
    const clock = createDisplayClock(() => 0, () => SETTLED);
    const reads = reader();
    const store = createBoutsStore({ bouts: async () => ({ rows: [], nextCursor: null }) });
    const panel = (props: Partial<Parameters<typeof ResultsPanel>[0]>) =>
      renderToStaticMarkup(createElement(ResultsPanel, { reads, viewerId: MINE, clock, onWatch: noop, ...props }));
    const visitor = panel({ bouts: null });
    expect(visitor).not.toContain('role="tablist"');
    expect(text(visitor)).toContain('RECENT RESULTS');
    const everyone = panel({ bouts: store, view: 'everyone', onView: noop, filter: 'all', onFilter: noop, onWatchBout: noop });
    expect(everyone.match(/role="tablist"/g)).toHaveLength(1);
    expect(everyone.match(/role="tab"/g)).toHaveLength(2);
    expect(everyone).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="false"[^>]*>.*?My bouts.*?<\/button>/);
    expect(everyone).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>.*?Everyone.*?<\/button>/);
    expect(everyone).toContain('role="tabpanel"');
    expect(text(everyone)).toContain('RECENT RESULTS');
    expect(text(everyone)).not.toContain('Replays are kept 7 days');
    // Today's rows, under the tabs.
    const rows = [row('arena', 'victory', 'available'), row('training', 'completed', 'expired', { activityId: 'training-1' })];
    const tabbed = renderToStaticMarkup(createElement(ResultsTabs, { view: 'everyone', onView: noop, unwatched: 0,
      children: createElement(ResultsView, { model: { rows, nextCursor: null, status: 'ready' }, viewerId: MINE, serverNowMs: SETTLED, onMore: noop, onRetry: noop, onWatch: noop, timeZone: 'UTC' }) }));
    expect(text(tabbed)).toContain('Aster won an Arena bout');
    expect(tabbed).toContain('aria-label="Replay: Aster won an Arena bout"');
    // My bouts is the player's default tab; its count says how many kept bouts are not watched yet.
    const mine = panel({ bouts: store, view: 'mine', onView: noop, filter: 'all', onFilter: noop, onWatchBout: noop });
    expect(mine).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>.*?My bouts.*?<\/button>/);
    expect(text(mine)).not.toContain('RECENT RESULTS');
    const counted = renderToStaticMarkup(createElement(ResultsTabs, { view: 'mine', onView: noop, unwatched: 12, children: null }));
    expect(counted).toContain('aria-label="My bouts, 12 not watched"');
    expect(text(counted)).toContain('9+');
    expect(renderToStaticMarkup(createElement(ResultsTabs, { view: 'mine', onView: noop, unwatched: 0, children: null }))).toContain('aria-label="My bouts"');
  });

  it('says when results are loading, empty or failed', () => {
    expect(text(view({ rows: [], nextCursor: null, status: 'loading' }))).toContain('Loading recent results…');
    expect(text(view({ rows: [], nextCursor: null, status: 'ready' }))).toContain('No results yet.');
    const failed = view({ rows: [], nextCursor: null, status: 'failed' });
    expect(failed).toContain('role="alert"');
    expect(text(failed)).toContain('Try again');
  });
});
