import { afterEach, describe, expect, it, vi } from 'vitest';
import { slotAt } from '@domain/clock';
import { RAIDS } from '@domain/raids';
import { RULES_V4 } from '@domain/rules-v4';
import { activityChips, activityRows, goTarget, lockText, tournamentWhen, type ActivityRow } from '@/features/activities/activities';
import { phaseOffers } from '@/features/schedule/cards/card-offers';
import { PHASES } from '@/features/schedule/schedule-text';
import { RULES_V1 } from '@domain/rules-v1';

const UTC = { offsetMinutes: 0 };
const rows = (level = 30) => activityRows(RULES_V4, level, '24', UTC);
const row = (key: ActivityRow['key'], level = 30) => rows(level).find(entry => entry.key === key)!;
const ALL = 'Any part of the day';

describe('the Activities rows (2.0.9)', () => {
  it('the 18 rows and their chips', () => {
    expect(rows().map(({ name, group, level, who, when, stamina }) => [name, group, level, who, when, stamina])).toEqual([
      ['Arena', 'arena', 1, 'Alone', 'Evenings · 3 bouts', '⚡ 25'],
      ['Tournaments', 'arena', 1, 'Alone', 'Wednesdays and Saturdays, 18:40', 'No stamina'],
      ['Woodland Path', 'trip', 1, 'Alone', ALL, '⚡ 30'],
      ['Ruined Outpost', 'trip', 5, 'Alone', ALL, '⚡ 30'],
      ['Mountain Pass', 'trip', 10, 'Alone', ALL, '⚡ 30'],
      ['Slatewater Ford', 'trip', 15, 'Alone', ALL, '⚡ 30'],
      ['Cinderstep Pass', 'trip', 20, 'Alone', ALL, '⚡ 30'],
      ['Stormglass Ridge', 'trip', 25, 'Alone', ALL, '⚡ 30'],
      ['Sunbreak Summit', 'trip', 30, 'Alone', ALL, '⚡ 30'],
      ['Wolf Den', 'dungeon', 3, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['Raider Stronghold', 'dungeon', 7, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['Troll Hall', 'dungeon', 12, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['Siltgate Cistern', 'dungeon', 17, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['Ashvault Foundry', 'dungeon', 22, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['Skychain Bastion', 'dungeon', 27, 'Party · auto-fill', 'Afternoons', '⚡ 40'],
      ['The Deep', 'special', 15, 'Alone', 'One afternoon · 1 try a week', '⚡ 45'],
      ['Ironwake Redoubt', 'special', 27, 'Alone or party', 'Afternoon and evening · 2 starts a week', '⚡ 60'],
      ['The Cinder Aerie', 'special', 30, 'Party of 2 to 3', 'One afternoon · 1 chest a week', '⚡ 40'],
    ]);
    expect(rows().map(entry => entry.key)).not.toContain('training');
    expect(rows().map(entry => entry.key)).not.toContain('rest');
    expect(activityChips(rows()).map(({ filter, label, count }) => [filter, label, count])).toEqual([
      ['all', 'All', 18], ['arena', 'Arena', 2], ['trip', 'Expeditions', 7], ['dungeon', 'Dungeons', 6], ['special', 'Bookings', 3],
    ]);
  });

  it('the when words match the phases each card is offered in', () => {
    const offered = (key: string) => PHASES.filter(phase => phaseOffers({ phase, level: 30, rules: RULES_V4, plan: 'regular', nextAfternoon: true,
      bookings: { deep: true, raids: true } }).some(offer => offer.card.key === key));
    for (const entry of rows().filter(entry => entry.group === 'trip')) expect(offered(entry.key), entry.name).toEqual(['morning', 'afternoon', 'evening']);
    for (const entry of rows().filter(entry => entry.group === 'dungeon')) expect(offered(entry.key), entry.name).toEqual(['afternoon']);
    expect(offered('deep')).toEqual(['afternoon']);
    expect(offered('cinder-aerie')).toEqual(['afternoon']);
    expect(offered('arena')).toEqual(['evening']);
    // Ironwake Redoubt is booked from the afternoon and runs two slots, so it takes the evening too.
    expect(offered('ironwake-redoubt')).toEqual(['afternoon']);
    expect(RAIDS['ironwake-redoubt'].duration * 60_000).toBe(2 * RULES_V4.clock.slotMs);
    expect(RAIDS['cinder-aerie'].duration * 60_000).toBe(RULES_V4.clock.slotMs);
  });

  it("the tournament time is the player's", () => {
    expect(tournamentWhen(RULES_V4, '24', UTC)).toBe('Wednesdays and Saturdays, 18:40');
    expect(tournamentWhen(RULES_V4, '24', { offsetMinutes: 120 })).toBe('Wednesdays and Saturdays, 20:40');
    expect(tournamentWhen(RULES_V4, '24', { offsetMinutes: 600 })).toBe('Thursdays and Sundays, 04:40');
    expect(tournamentWhen(RULES_V4, '12', UTC)).toBe('Wednesdays and Saturdays, 6:40\u00a0PM');
    expect(activityRows(RULES_V4, 1, '12', { offsetMinutes: 120 })[1].when).toBe('Wednesdays and Saturdays, 8:40\u00a0PM');
  });

  // Israel's clocks go forward on Friday 26 March 2027, between that week's two tournaments.
  const MONDAY = Date.UTC(2027, 2, 22, 12);

  it('each day has its own time when a clock change falls between them', () => {
    expect(tournamentWhen(RULES_V4, '24', { timeZone: 'Asia/Jerusalem' }, MONDAY)).toBe('Wednesday 20:40, Saturday 21:40');
    expect(tournamentWhen(RULES_V4, '12', { timeZone: 'Asia/Jerusalem' }, MONDAY)).toBe('Wednesday 8:40\u00a0PM, Saturday 9:40\u00a0PM');
    // A week on, both are in summer time; and the Wednesday that has started gives way to the next one.
    expect(tournamentWhen(RULES_V4, '24', { timeZone: 'Asia/Jerusalem' }, Date.UTC(2027, 2, 29, 12))).toBe('Wednesdays and Saturdays, 21:40');
    expect(tournamentWhen(RULES_V4, '24', { timeZone: 'Asia/Jerusalem' }, Date.UTC(2027, 2, 24, 19))).toBe('Wednesdays and Saturdays, 21:40');
  });

  describe('without a zone, the device’s own', () => {
    afterEach(() => vi.unstubAllEnvs());
    it('follows the device’s time zone and its clock changes', () => {
      vi.stubEnv('TZ', 'Asia/Jerusalem');
      expect(tournamentWhen(RULES_V4, '24', undefined, MONDAY)).toBe('Wednesday 20:40, Saturday 21:40');
      expect(tournamentWhen(RULES_V4, '24', undefined, Date.UTC(2027, 0, 4))).toBe('Wednesdays and Saturdays, 20:40');
      vi.stubEnv('TZ', 'Australia/Brisbane');
      expect(tournamentWhen(RULES_V4, '24', undefined, MONDAY)).toBe('Thursdays and Sundays, 04:40');
    });
  });

  it('locked rows above the level', () => {
    expect(row('deep', 14).locked).toBe(true);
    expect(lockText(row('deep', 14))).toBe('🔒 Level 15 needed');
    expect(row('deep', 15).locked).toBe(false);
    expect(rows(1).filter(entry => !entry.locked).map(entry => entry.key)).toEqual(['arena', 'tournaments', 'woodland']);
  });

  it('Go goes to the right part', () => {
    const morning = 373_248 * RULES_V4.clock.slotMs + 1_000;
    const at = { morning, afternoon: morning + RULES_V4.clock.slotMs, evening: morning + 2 * RULES_V4.clock.slotMs };
    for (const [phase, nowMs] of Object.entries(at)) expect(slotAt(nowMs).phase).toBe(phase);
    for (const nowMs of Object.values(at)) {
      expect(goTarget(row('arena'), nowMs)).toEqual({ phase: 'evening', key: 'arena' });
      expect(goTarget(row('wolf-den'), nowMs)).toEqual({ phase: 'afternoon', key: 'wolf-den' });
      for (const key of ['deep', 'ironwake-redoubt', 'cinder-aerie'] as const) expect(goTarget(row(key), nowMs)).toEqual({ phase: 'afternoon', key });
      expect(goTarget(row('tournaments'), nowMs)).toEqual({ menu: 'tournaments' });
    }
    expect(goTarget(row('woodland'), at.morning)).toEqual({ phase: 'afternoon', key: 'woodland' });
    expect(goTarget(row('woodland'), at.afternoon)).toEqual({ phase: 'evening', key: 'woodland' });
    expect(goTarget(row('woodland'), at.evening)).toEqual({ phase: 'morning', key: 'woodland' });
  });

  it('needs the current rules', () => {
    expect(() => activityRows(RULES_V1, 1, '24', UTC)).toThrow(RangeError);
  });
});
