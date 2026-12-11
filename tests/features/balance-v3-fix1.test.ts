import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StandingRow } from '@contracts/reads';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import type { DemotionNotice, MyBout } from '@/lib/api/reads';
import { counterText, eveningBoutsShown, recentEvening, recentRow, unwatchedCount, upNextText } from '@/features/bouts/bout-text';
import { EveningRows } from '@/features/bouts/BoutRow';
import { RecentBoutsView } from '@/features/arena/ArenaPanel';
import { StandingsView, type StandingsModel } from '@/features/arena/StandingsPanel';
import { demotionNoticeText, demotionToShow, moveDownFootnote, moveDownMark, moveDownRule, safeSeasons, wonShare } from '@/features/seasons/demotion-text';
import { ARENA_WEAPON_NOTE, arenaWeaponLines } from '@/features/inventory/item-presentation';
import { CATALOG_V1 } from '@domain/catalog-v1';

// 2.0 balance Task 16 fix round 1 (task-16-review.md and the controller's rulings): the chips filter bouts, the counter and the Arena card
// count an evening's bouts, the demotion texts come from RULES_V3.leagueDemotion, the final standings mark the moves down, and the season-end
// notice shows the owner's newest move down while it applies.
const AT = Date.UTC(2026, 9, 10, 2, 40), NOW = Date.UTC(2026, 9, 10, 4, 0), DAY = 86_400_000;
const EVENING: MyBout = {
  activityId: 'e', kind: 'arena', slotIndex: 373_246, foughtAtMs: AT, settledAtMs: AT + 20 * 60_000, result: 'victory', renown: 8, ratingDelta: 1, ratingBefore: 1015,
  replayExpiry: { state: 'available', expiresAtMs: AT + 7 * DAY }, opponent: null, tieBreak: false, round: null,
  evening: { bouts: [
    { round: 1, kind: 'human', result: 'victory', renown: 5, ratingDelta: 6, opponent: { name: 'Varro', npc: false }, tieBreak: false },
    { round: 2, kind: 'human', result: 'defeat', renown: 1, ratingDelta: -5, opponent: { name: 'Cassia', npc: false }, tieBreak: false },
    { round: 3, kind: 'npc', result: 'victory', renown: 2, ratingDelta: 0, opponent: { name: 'Bronze Sentinel', npc: true }, tieBreak: false },
  ] },
};
const BOUT: MyBout = { activityId: 'b', kind: 'tournament', slotIndex: 373_247, foughtAtMs: NOW - 60_000, settledAtMs: NOW, result: 'defeat', renown: 2, ratingDelta: null,
  replayExpiry: { state: 'available', expiresAtMs: NOW + 7 * DAY }, opponent: { name: 'Severus', npc: false }, tieBreak: false, round: 'Final' };

describe('Won and Lost filter bouts (review Important 1)', () => {
  it('shows only the matching bouts of a listed evening', () => {
    expect(eveningBoutsShown(EVENING, 'lost').map(bout => bout.opponent?.name)).toEqual(['Cassia']);
    expect(eveningBoutsShown(EVENING, 'won').map(bout => bout.opponent?.name)).toEqual(['Varro', 'Bronze Sentinel']);
    expect(eveningBoutsShown(EVENING, 'all')).toHaveLength(3);
    const html = renderToStaticMarkup(createElement('ul', null, createElement(EveningRows, { bout: EVENING, nowMs: NOW, clock: '12', timeZone: 'UTC', watched: false,
      onOpen: () => {}, paged: true, filter: 'lost' })));
    // One evening item: its line, then its one lost bout in a list named by that line (review Minor 5).
    expect(html.match(/data-bout-row=/g)).toHaveLength(1);
    expect(html).toContain('data-bout-row="vs Cassia"');
    expect(html).toMatch(/<li[^>]*data-evening=""[^>]*><p[^>]*id="([^"]+)"[^>]*data-evening-line=""[\s\S]*<ul[^>]*aria-labelledby="\1"/);
    expect(html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')).toContain('3 bouts · 2 won · +8 renown · Rating +1');
  });
});

describe('an evening counts its bouts in the counter and the Arena card (review Important 2)', () => {
  it('the replay counter counts each bout, the shown one inside its evening', () => {
    const queue = { entries: [EVENING, BOUT, { ...BOUT, activityId: 'c' }], index: 0, more: false };
    expect(counterText(queue, 1)).toEqual({ wide: 'Bout 2 of 5 in My bouts', narrow: '2 / 5' });
    expect(counterText(queue, 0)).toEqual({ wide: 'Bout 1 of 5 in My bouts', narrow: '1 / 5' });
    expect(counterText({ ...queue, index: 1 }, 1)).toEqual({ wide: 'Bout 4 of 5 in My bouts', narrow: '4 / 5' });
    expect(counterText({ ...queue, more: true }, 2)).toEqual({ wide: 'Bout 3 of 5+ in My bouts', narrow: '3 / 5+' });
    // Up next inside an evening, as the mockup writes it.
    expect(upNextText({ a: 'Aster', b: 'Cassia', chapter: 'Bout 2 of 3' }, '12', 'UTC'))
      .toEqual({ wide: 'Bout 2 of 3 · Aster vs Cassia · the same evening', narrow: 'Bout 2 of 3 · Aster vs Cassia · the same evening' });
    expect(upNextText({ a: 'Aster', b: 'Varro', chapter: 'Semifinal' }, '12', 'UTC').wide).toBe('Aster vs Varro · Semifinal');
  });
  it('an older evening under a newer tournament run is "Arena evening" with its line', () => {
    expect(recentRow(EVENING, NOW, '12', 'UTC')).toMatchObject({ name: 'Arena evening', tag: null, badge: { letter: 'W' },
      sub: { wide: 'Today, 2:40\xA0AM · 3 bouts · 2 won · +8 renown · Rating +1', narrow: 'Today, 2:40\xA0AM · 3 bouts · 2 won · +8 renown · Rating +1' },
      label: 'Watch: Arena evening, Sat 10 Oct, 2:40\xA0AM' });
    const html = renderToStaticMarkup(createElement(RecentBoutsView, { rows: [BOUT, EVENING], watched: new Set<string>(), nowMs: NOW, onWatch: () => {}, onAll: () => {} }));
    expect(html).toContain('data-bout-row="Arena evening"');
    expect(html).not.toContain('Arena bout');
  });
  it('the tab counts an evening once, matching its dots (the controller\'s ruling)', () => {
    expect(unwatchedCount([EVENING, BOUT], new Set(), NOW)).toBe(2);
    expect(unwatchedCount([EVENING, BOUT], new Set(['e']), NOW)).toBe(1);
  });
  it('the Arena card\'s total names the ratings before and after the evening when the evening keeps the first (A3)', () => {
    expect(recentEvening(EVENING, NOW, '12', 'UTC').total).toBe('Evening: 2 of 3 won · +8 renown · Rating +1 (1015 → 1016)');
    const { ratingBefore: _before, ...older } = EVENING;
    expect(recentEvening(older, NOW, '12', 'UTC').total).toBe('Evening: 2 of 3 won · +8 renown · Rating +1');
  });
});

describe('the move down from the rules (review Minors 2 and 3; A2)', () => {
  it('derives every number of the rule, the footnote and the mark', () => {
    expect(moveDownRule(RULES_V3)).toBe('At a season’s end, in a league with at least 20 active gladiators, the lowest 10% by win rate among those with 60 or more '
      + 'regular Arena bouts against players move down one league; tournament bouts do not count. Bronze never drops, and a gladiator promoted this season or the '
      + 'last is safe. To climb back: a later season with 60 such bouts, at least half of them won, lifts you one league.');
    expect(moveDownRule(RULES_V2)).toBeNull();
    expect([wonShare(0.5), wonShare(0.55), safeSeasons(1), safeSeasons(2)]).toEqual(['at least half of them won', 'at least 55% of them won',
      'this season or the last', 'this season or the 2 before it']);
    const tougher = { ...RULES_V3, leagueDemotion: { ...RULES_V3.leagueDemotion, bottomShare: 0.15, minimumBouts: 45, returnWinRate: 0.6, safeFullSeasons: 2 } };
    expect(moveDownRule(tougher as typeof RULES_V3)).toContain('the lowest 15% by win rate among those with 45 or more');
    expect(moveDownRule(tougher as typeof RULES_V3)).toContain('promoted this season or the 2 before it is safe. To climb back: a later season with 45 such bouts, at least 60% of them won');
    expect(moveDownFootnote('bronze', RULES_V3)).toBe('↓ Bronze: among the lowest 10% by win rate of this league’s gladiators with 60 or more regular Arena bouts '
      + 'against players. They fight one league lower from the next season; a gladiator promoted this season or the last is safe.');
    expect(moveDownMark('silver')).toBe('↓ Silver');
  });
  it('under rules v4 the Guard line shows the half the Arena counts (2.0.3)', () => {
    const guard = (id: string, rules: typeof RULES_V3) => arenaWeaponLines({ catalogId: id, stats: structuredClone(CATALOG_V1.items[id].stats) }, rules)!
      .find(([label]) => label === 'Guard')![1];
    expect(guard('axe:10:common', RULES_V4)).toBe('+3.75 armor (half of 7.5)');
    expect(guard('bow:10:common', RULES_V4)).toBe('+6.75 armor (half of 13.5)');
    expect(guard('axe:10:common', RULES_V3)).toBe('+9.5 armor');
  });
  it('the In the Arena note takes its aim from the rules, and only a renown weapon gets the renown multiplier', () => {
    expect(ARENA_WEAPON_NOTE).toBe(`Used in the Arena and tournaments. A renown weapon aims ${RULES_V3.shops.renownHitBonus * 100}% better.`);
    const rules = { ...RULES_V3, shops: { ...RULES_V3.shops, renownWeaponArenaMultiplier: 2 } } as typeof RULES_V3;
    const lines = (id: string) => arenaWeaponLines({ catalogId: id, stats: structuredClone(CATALOG_V1.items[id].stats) }, rules)![0];
    expect(lines('spear:1:common')).toEqual(['Damage', '8']);
    expect(lines('spear:1:renown')).toEqual(['Damage', '16']);
  });
  it('shows the move-down paragraph only for a season opened under v3, and marks a finished v3 season\'s moves down', () => {
    const row = (rank: number, name: string): StandingRow => ({ rank, gladiatorId: `g${rank}`, name, rating: 1000, humanWins: 30, humanLosses: 34,
      promoted: false, inactive: false, rewardEligible: true, awardPlace: null });
    const model = (version: 'v2' | 'v3', archived: boolean, movedDown?: Map<string, 'bronze'>): StandingsModel => ({ league: 'silver', rows: [row(1, 'Galen'), row(2, 'Rufus')],
      nextCursor: null, seasonId: '1', archived, status: 'ready', ownerId: null, own: null, nowMs: 0, movedDown,
      seasons: [{ seasonId: '1', startsAtMs: 0, endsAtMs: 2_419_200_000, closedAtMs: archived ? 2_419_200_000 : null, rulesVersion: version }] });
    const html = (m: StandingsModel) => renderToStaticMarkup(createElement(StandingsView, { model: m, onLeague: () => {}, onMore: () => {}, onRetry: () => {}, rules: RULES_V3 }));
    // The first season after the release opened under v2: no move-down paragraph although v3 is active.
    expect(html(model('v2', false))).not.toContain('data-testid="move-down-rule"');
    expect(html(model('v3', false))).toContain('data-testid="move-down-rule"');
    const marked = html(model('v3', true, new Map([['g2', 'bronze']])));
    expect(marked.match(/data-moved-down="bronze"/g)).toHaveLength(1);
    expect(marked).toContain('↓ Bronze</span>');
    expect(marked).toContain('data-testid="moved-down-note"');
    expect(html(model('v3', true, new Map()))).not.toContain('data-testid="moved-down-note"');
  });
});

describe('the season-end notice (A2)', () => {
  const notice: DemotionNotice = { gladiatorId: 'g', seasonId: '1', fromLeague: 'silver', toLeague: 'bronze', wins: 22, bouts: 64, demotedAtMs: 1_000 };
  it('says the mockup\'s words with the numbers of the notice and the rules', () => {
    expect(demotionNoticeText(notice, RULES_V3)).toEqual({
      title: 'Season 2 ended: you move down to Bronze',
      rate: 'Your Silver win rate was among the league’s lowest 10%: 22 wins in 64 Arena bouts against players (34%).',
      next: 'From Season 3 you fight in the Bronze league. Gold, gear, renown, titles and season prizes stay.',
      climb: 'To climb back to Silver: a full season with at least 60 Arena bouts against players, half of them won.',
    });
  });
  it('shows the newest move down under v3 while its gladiator fights in that league, during the next season only', () => {
    const older: DemotionNotice = { ...notice, seasonId: '0', fromLeague: 'gold', toLeague: 'silver', demotedAtMs: 0 };
    expect(demotionToShow([older, notice], 'bronze', 2_000, RULES_V3)).toBe(notice);
    // Climbed back (a promoted player), another league, a later season, rules before v3, or no league: none.
    expect(demotionToShow([older, notice], 'silver', 2_000, RULES_V3)).toBeNull();
    expect(demotionToShow([notice], 'bronze', 1_000 + RULES_V3.seasons.durationMs, RULES_V3)).toBeNull();
    expect(demotionToShow([notice], 'bronze', 2_000, RULES_V2)).toBeNull();
    expect(demotionToShow([notice], null, 2_000, RULES_V3)).toBeNull();
    expect(demotionToShow([], 'bronze', 2_000, RULES_V3)).toBeNull();
  });
});
