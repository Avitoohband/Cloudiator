import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RevealedStage } from '@contracts/events';
import type { GameNotification, OwnerState, ResultRow } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import type { MyBout } from '@/lib/api/reads';
import { parseResultBoutsRead, resultBoutsOf } from '@/lib/api/reads';
import { boutEyebrow, chapterLabel, eveningBoutRow, eveningLine, recentEvening, unwatchedCount } from '@/features/bouts/bout-text';
import { EveningRows } from '@/features/bouts/BoutRow';
import { eveningText, resultKind, resultLine } from '@/features/results/result-text';
import { eveningBoutsLine, notificationLines } from '@/features/messages/notifications';
import { TROLL_HALL_ADVICE, choiceHint, dungeonAdvice, tournamentEntryText } from '@/features/schedule/schedule-text';
import { runAdvice } from '@/features/dungeon/dungeon-text';
import { entryRules } from '@/features/tournaments/tournament-text';
import { leagueExplain, shownLeagues } from '@/features/arena/arena-text';
import { moveDownRule } from '@/features/seasons/demotion-text';
import { achievementRows } from '@/features/showoff/showoff-text';
import { comparisonRows, dummyFighter, ownSide, practiceFight, presetSetup } from '@/features/practice/practice';
import { footerText } from '@/features/practice/practice-setup';
import { createFixtureGateway } from '@/lib/api/fixture-gateway';
import { V3_EVENING_ID } from '../fixtures/evening-v3';
import { ownerFixture } from '../fixtures/domain';

// 2.0 balance Task 16: the client's words under rules v3, from the approved mockup (.superpowers/design/2026-11-17-2.0-balance/notes.md) and
// the controller's rulings; under v1 and v2 every text stays as before.
const AT = Date.UTC(2026, 9, 10, 2, 40), NOW = Date.UTC(2026, 9, 10, 4, 0), DAY = 86_400_000;
const EVENING: MyBout = {
  activityId: 'e', kind: 'arena', slotIndex: 373_246, foughtAtMs: AT, settledAtMs: AT + 20 * 60_000, result: 'victory', renown: 8, ratingDelta: 1,
  replayExpiry: { state: 'available', expiresAtMs: AT + 7 * DAY }, opponent: null, tieBreak: false, round: null,
  evening: { bouts: [
    { round: 1, kind: 'human', result: 'victory', renown: 5, ratingDelta: 6, opponent: { name: 'Varro', npc: false }, tieBreak: false },
    { round: 2, kind: 'human', result: 'defeat', renown: 1, ratingDelta: -5, opponent: { name: 'Cassia', npc: false }, tieBreak: false },
    { round: 3, kind: 'npc', result: 'victory', renown: 2, ratingDelta: 0, opponent: { name: 'Bronze Sentinel', npc: true }, tieBreak: false },
  ] },
};

describe('an Arena evening of three bouts (My bouts, the Arena card, the replay)', () => {
  it('lists the evening line, then one row a bout with its own renown, rating and ▶ Watch (the mockup\'s words)', () => {
    expect(eveningLine(EVENING, '12', 'UTC')).toEqual({ title: 'Arena evening · 2:40\xA0AM', detail: '3 bouts · 2 won · +8 renown · Rating +1' });
    const rows = EVENING.evening!.bouts.map(one => eveningBoutRow(EVENING, one, NOW, '12', 'UTC'));
    expect(rows.map(row => [row.badge?.letter, row.name, row.tag, row.sub.wide, row.sub.narrow, row.action])).toEqual([
      ['W', 'vs Varro', null, 'Arena · bout 1 of 3 · +5 renown · Rating +6', 'Bout 1 of 3 · +5 renown · Rating +6', '▶ Watch'],
      ['L', 'vs Cassia', null, 'Arena · bout 2 of 3 · +1 renown · Rating −5', 'Bout 2 of 3 · +1 renown · Rating −5', '▶ Watch'],
      ['W', 'vs Bronze Sentinel', 'NPC', 'Arena · bout 3 of 3 · +2 renown', 'Bout 3 of 3 · +2 renown', '▶ Watch'],
    ]);
    expect(rows[0].label).toBe('Watch: vs Varro, bout 1 of 3, Sat 10 Oct, 2:40\xA0AM');
    // A bot bout is unranked; a replay that is gone names nobody and offers Result.
    const bot = eveningBoutRow(EVENING, { round: 2, kind: 'bot', result: 'victory', renown: 1, ratingDelta: 0, opponent: { name: 'Nimbus Rex', npc: false, botTeam: 'ludus-nimbus' }, tieBreak: false },
      NOW, '12', 'UTC');
    expect([bot.tag, bot.sub.wide]).toEqual(['BOT', 'Unranked Arena · bout 2 of 3 · +1 renown · Rating unchanged']);
    const gone = eveningBoutRow({ ...EVENING, replayExpiry: { state: 'expired' } }, EVENING.evening!.bouts[0], NOW, '12', 'UTC');
    expect([gone.name, gone.sub.wide, gone.sub.narrow, gone.action]).toEqual(['Arena bout', 'Arena · bout 1 of 3 · replay no longer kept', 'Bout 1 of 3 · replay no longer kept', 'Result']);
  });
  it('renders the line and three rows, each button opening its own bout', () => {
    const opened: number[] = [];
    const html = renderToStaticMarkup(createElement('ul', null, createElement(EveningRows, { bout: EVENING, nowMs: NOW, clock: '12', timeZone: 'UTC', watched: false, onOpen: round => opened.push(round), paged: true })));
    expect(html.match(/<li/g)).toHaveLength(4);
    expect(html).toContain('data-evening-line=""');
    expect(html).toContain('Arena evening · 2:40\xA0AM');
    expect([...html.matchAll(/aria-label="([^"]+)"/g)].map(m => m[1])).toEqual(['Watch: vs Varro, bout 1 of 3, Sat 10 Oct, 2:40\xA0AM',
      'Watch: vs Cassia, bout 2 of 3, Sat 10 Oct, 2:40\xA0AM', 'Watch: vs Bronze Sentinel, bout 3 of 3, Sat 10 Oct, 2:40\xA0AM']);
  });
  it('the Arena card shows the last evening, and the tab counts the evening once (fix round 1: watched is per evening)', () => {
    expect(recentEvening(EVENING, NOW, '12', 'UTC')).toMatchObject({ eyebrow: 'YOUR LAST EVENING · TODAY, 2:40\xA0AM', total: 'Evening: 2 of 3 won · +8 renown · Rating +1' });
    expect(recentEvening(EVENING, NOW, '12', 'UTC').rows.map(row => row.sub.wide)).toEqual(['Bout 1 of 3 · +5 renown · Rating +6', 'Bout 2 of 3 · +1 renown · Rating −5', 'Bout 3 of 3 · +2 renown']);
    expect(unwatchedCount([EVENING], new Set(), NOW)).toBe(1);
    expect(unwatchedCount([EVENING], new Set(['e']), NOW)).toBe(0);
  });
  it('the replay names the bout of the evening, never its outcome', () => {
    const stage = (label: string): RevealedStage => ({ id: 'e:1', kind: 'bout', revealedAtMs: AT, startedAtMs: AT, endsAtMs: AT + 60_000, label });
    expect(boutEyebrow(stage('Bout 1 of 3: victory'), { npc: false, league: null, compact: false }, '12', 'UTC')).toBe('ARENA · BOUT 1 OF 3 · SAT 10 OCT, 2:40\xA0AM');
    expect(chapterLabel(stage('Bout 2 of 3: defeat'))).toBe('Bout 2 of 3');
    // A v1/v2 bout reads as before.
    expect(boutEyebrow(stage('Bout: victory'), { npc: false, league: null, compact: false }, '12', 'UTC')).toBe('ARENA · SAT 10 OCT, 2:40\xA0AM');
    expect(chapterLabel(stage('Bout: victory'))).toBe('Bout');
  });
});

describe('Everyone\'s results and notifications for an evening', () => {
  const row: ResultRow = { gladiatorId: 'g', name: 'Aster', summary: { activityId: 'e', resolvedKind: 'arena', result: 'victory', success: true, settledAtMs: AT,
    replayExpiry: { state: 'available', expiresAtMs: AT + DAY } } };
  it('counts each bout (result_details.bouts), and reads as before without them', () => {
    const bouts = resultBoutsOf([{ round: 1, result: 'victory' }, { round: 2, result: 'defeat', arenaMode: 'unranked' }, { round: 3, result: 'victory' }])!;
    expect(resultLine(row, NOW, bouts)).toEqual({ text: 'Aster won 2 of 3 Arena bouts', replay: true });
    expect(resultKind(row, bouts)).toBe('Arena evening');
    expect(eveningText('Aster', [{ round: 1, result: 'defeat' }, { round: 2, result: 'defeat' }, { round: 3, result: 'defeat' }])).toBe('Aster lost 3 of 3 Arena bouts');
    expect(resultLine(row, NOW)).toEqual({ text: 'Aster won an Arena bout', replay: true });
    expect(resultKind(row)).toBe('Arena');
    expect(resultBoutsOf([{ round: 2, result: 'victory' }])).toBeNull();
    expect(() => parseResultBoutsRead(['nope'])).toThrow();
  });
  it('one notification an evening: its won count, totals and each bout', () => {
    const note: GameNotification = { activityId: 'e', kind: 'arena', settledAtMs: AT, destination: null, levelAfter: null,
      summary: { activityId: 'e', resolvedKind: 'arena', result: 'victory', success: true, settledAtMs: AT, replayExpiry: { state: 'available', expiresAtMs: AT + DAY },
        receiptId: 'r', ratingDelta: 1, rewards: { money: 0, renown: 8, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 },
        bouts: EVENING.evening!.bouts.map(({ round, kind, result, renown, ratingDelta }) => ({ round, kind, result, renown, ratingDelta })) } };
    expect(notificationLines(note)).toEqual({ title: 'Arena evening: 2 of 3 won', levelUp: null,
      lines: ['+8 renown', 'Rating +1', 'Won bout 1 (+5, rating +6) · lost bout 2 (+1, rating −5) · won bout 3 (+2)'] });
    expect(eveningBoutsLine([{ round: 1, kind: 'bot', result: 'defeat', renown: 0, ratingDelta: 0 }])).toBe('Lost bout 1');
    const { bouts: _bouts, ...plain } = note.summary;
    expect(notificationLines({ ...note, summary: plain }).title).toBe('Arena victory');
  });
});

describe('the Schedule, the dungeon run and the tournaments under rules v3', () => {
  it('Arena says three bouts against three different opponents for the evening\'s 25 stamina (the mockup\'s words)', () => {
    expect(choiceHint({ kind: 'arena' }, '12', RULES_V3)).toBe('3 bouts against 3 different opponents, all revealed at minute 60, rewards at 80. Costs 25 stamina for the evening. '
      + 'Wed and Sat 6:40\xA0PM UTC: the tournament. Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. '
      + 'If no bracket forms, the Arena evening still costs 25 stamina and needs enough stamina.');
    expect(choiceHint({ kind: 'arena' }, '12', RULES_V2)).toBe('Bout revealed at minute 60, rewards at 80. Costs 25 stamina. Wed and Sat 6:40\xA0PM UTC: the tournament. '
      + 'Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. If no bracket forms, regular Arena still costs 25 stamina and needs enough stamina.');
    expect(tournamentEntryText(RULES_V2)).toContain('regular Arena still costs');
  });
  it('Troll Hall says to bring medium or heavy armor, on the Schedule and at the top of its run, only under v3', () => {
    expect(TROLL_HALL_ADVICE).toBe('Troll Hall hits hard: bring medium or heavy armor.');
    expect(dungeonAdvice({ kind: 'dungeon', dungeonId: 'troll-hall' }, RULES_V3)).toBe(TROLL_HALL_ADVICE);
    expect(runAdvice('troll-hall', RULES_V3)).toBe(TROLL_HALL_ADVICE);
    for (const [choice, rules] of [[{ kind: 'dungeon', dungeonId: 'wolf-den' }, RULES_V3], [{ kind: 'dungeon', dungeonId: 'troll-hall' }, RULES_V2], [{ kind: 'arena' }, RULES_V3]] as const) {
      expect(dungeonAdvice(choice, rules)).toBeNull();
    }
    expect(runAdvice('troll-hall')).toBeNull();
  });
  it('a tournament\'s fallback is a regular Arena evening of three bouts', () => {
    const rules = entryRules('12', RULES_V3);
    expect(rules).toContain('With automatic entry off, an Arena evening stays a normal Arena evening of 3 bouts.');
    expect(rules).toContain('Each league holds its own bracket when at least 2 gladiators qualify; otherwise they fight a regular Arena evening of 3 bouts that slot.');
    expect(entryRules('12', RULES_V2)).toContain('With automatic entry off, an Arena evening stays a normal Arena bout.');
  });
});

describe('six leagues and the move down', () => {
  it('offers six leagues from the active rules, before any season is read, and four before 2.0', () => {
    expect(shownLeagues(RULES_V3)).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion']);
    expect(shownLeagues(RULES_V2)).toEqual(['bronze', 'silver', 'gold', 'champion']);
    // A season opened under v3, read while the active rules are still older, keeps its six.
    expect(shownLeagues(RULES_V2, RULES_V3)).toHaveLength(6);
    expect(shownLeagues(RULES_V3, RULES_V2)).toHaveLength(6);
  });
  it('explains the evening\'s bouts, K = 12 and K = 24, the Sentinels and the move down (regular bouts only, safe promotions, one league a lift)', () => {
    // Fix round 1: the move-down paragraph is its own (moveDownRule), shown only for a season opened under v3.
    expect([...leagueExplain(RULES_V3), moveDownRule(RULES_V3)]).toEqual([
      'Regular Arena bouts pair gladiators within a league: three each evening, against three different opponents. Ratings start at 1000 in each league and season. '
        + 'Each human bout moves them by Elo, K = 12 in an Arena evening and K = 24 in a tournament. With no free opponent you meet your league’s Sentinel (Bronze, Silver, Gold, '
        + 'Platinum, Diamond or Champion Sentinel): NPC bouts never change rating. Standings rank by rating, then human wins, then fewer human losses. A season lasts 28 days; '
        + 'placement rewards need at least 5 human bouts in the league.',
      'At a season’s end, in a league with at least 20 active gladiators, the lowest 10% by win rate among those with 60 or more regular Arena bouts against players move down '
        + 'one league; tournament bouts do not count. Bronze never drops, and a gladiator promoted this season or the last is safe. To climb back: a later season with 60 such '
        + 'bouts, at least half of them won, lifts you one league.',
    ]);
    expect(leagueExplain(RULES_V1)).toEqual(['Regular Arena bouts pair gladiators within a league. Ratings start at 1000 in each league and season and change by Elo (K = 24) '
      + 'after human bouts; NPC fallback bouts never change rating. Standings rank by rating, then human wins, then fewer human losses. A season lasts 28 days; placement rewards '
      + 'need at least 5 human bouts in the league.']);
    expect(leagueExplain(RULES_V2)).toEqual(leagueExplain(RULES_V1));
  });
  it('the Showoff card counts Arena evenings won', () => {
    expect(achievementRows(null)[0]).toEqual(['Arena evenings won', '—']);
  });
});

describe('practice fights under the active rules', () => {
  const owner: OwnerState = structuredClone(ownerFixture);
  it('fights with the v3 Arena fighter (health 123 + 3.25 per Vitality) and words the footer for v3', () => {
    const you = ownSide(owner, RULES_V3).snapshot, dummy = dummyFighter(presetSetup('balanced', 1), RULES_V3);
    expect(you.rulesVersion).toBe('v3');
    expect(you.maxHealth).toBe(Math.floor(123 + 3.25 * 7.35));
    expect(comparisonRows(you, dummy)[0]).toEqual(['Health', '146', String(dummy.maxHealth)]);
    expect(comparisonRows(you, dummy).find(row => row[0] === 'Critical')?.[1]).toBe('3%');
    const fight = practiceFight('dummy', ownSide(owner, RULES_V3), { gladiatorId: null, name: 'Training dummy', look: null, snapshot: dummy }, 'seed');
    expect(fight.log.participants[0].arenaHitBonus).toBe(0);
    expect(footerText(owner, false, RULES_V3)).toBe('You fight with your current build (Guardian, level 1). Arena rules: renown armor counts 10% more, and a renown weapon aims 1.25% better.');
  });
  it('words the footer for v4: armor counts half and slow weapons get more from Strength (2.0.3)', () => {
    expect(footerText(owner, false, RULES_V4)).toBe('You fight with your current build (Guardian, level 1). Arena rules: armor counts half, slow weapons get more from Strength, renown armor counts 10% more, and a renown weapon aims 1.25% better.');
  });
  it('is unchanged under v1 and v2', () => {
    for (const rules of [RULES_V1, RULES_V2]) {
      expect(ownSide(owner, rules).snapshot).toEqual(ownSide(owner).snapshot);
      expect(ownSide(owner, rules).snapshot.rulesVersion).toBe('v1');
      expect(footerText(owner, false, rules)).toBe('You fight with your current build (Guardian, level 1). Arena rules: renown gear counts 10% more.');
    }
  });
});

describe('the fixture preview under rules v3 (`?mode=fixture&rules=v3`)', () => {
  it('names rules v3 and shows Aster\'s evening, a Platinum page and the rare Spear; the default preview is unchanged', async () => {
    const v3 = createFixtureGateway({ rules: 'v3' }), plain = createFixtureGateway();
    expect((await v3.revision()).rulesVersion).toBe('v3');
    expect((await plain.revision()).rulesVersion).toBe('v2');
    const [first] = (await v3.bouts('all')).rows;
    expect(first.activityId).toBe(V3_EVENING_ID);
    expect(first.evening?.bouts.map(bout => [bout.result, bout.opponent?.name])).toEqual([['victory', 'Varro'], ['defeat', 'Cassia'], ['victory', 'Iron Warden']]);
    expect((await plain.bouts('all')).rows.some(bout => bout.evening)).toBe(false);
    expect((await v3.standings('platinum')).rows.map(row => row.name)).toEqual(['Galen', 'Octavia', 'Rufus']);
    expect((await plain.standings('platinum')).rows).toEqual([]);
    const owner = await v3.owner();
    expect(owner!.inventory.find(item => item.id === owner!.currentBuild.equipment.weapon)?.catalogId).toBe('spear:1:rare');
    expect((await plain.owner())!.currentBuild.equipment.weapon).toBeNull();
    expect((await v3.recent()).rows[0].summary.activityId).toBe(V3_EVENING_ID);
    expect([...(await v3.resultBouts!([V3_EVENING_ID]))]).toEqual([[V3_EVENING_ID.toLowerCase(), [{ round: 1, result: 'victory' }, { round: 2, result: 'defeat' }, { round: 3, result: 'victory' }]]]);
    expect((await plain.resultBouts!([V3_EVENING_ID])).size).toBe(0);
    expect((await v3.seasons())[0].rulesVersion).toBe('v3');
  });
});
