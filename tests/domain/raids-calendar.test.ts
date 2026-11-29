import { describe, expect, it } from 'vitest';
import { compareNetGold, runCalendar, type CalendarSample, type GameDay } from '../../scripts/balance/raids-calendar.ts';

const atMonday = Date.UTC(2026, 10, 23);
const slot = 4_800_000;
const day = (afternoon: GameDay['afternoon'], evening: GameDay['evening'] = 'arena'): GameDay => ({ afternoon, evening });
const drops = (overrides: Partial<CalendarSample> = {}): CalendarSample => ({
  clear: true, xp: 0, gold: 60, salvage: 8, gear: 1, useful: 1, tier30: 1, roleXp: 10, potions: 1, ...overrides,
});

describe('matched raid economy calendar', () => {
  it('shares both Ironwake starts and the clear lock across entry modes', () => {
    const result = runCalendar({ startsAtMs: atMonday, maxStamina: 100, arenaStamina: 25, roleXpRoom: 100,
      days: [day('ironwake-solo'), day('ironwake-party'), day('ironwake-solo')],
      costs: { ordinary: 40, 'ironwake-solo': 60, 'ironwake-party': 60 },
      outcome: activity => activity === 'ironwake-solo' ? drops({ clear: false, gold: 0, salvage: 0, gear: 0, useful: 0, tier30: 0, roleXp: 4 })
        : activity === 'ironwake-party' ? drops({ xp: 1250, gold: 75, tier30: 0, roleXp: 5 }) : drops({ gold: 20, roleXp: 6 }),
    });
    expect(result.starts).toMatchObject({ 'ironwake-solo': 1, 'ironwake-party': 1, ordinary: 1 });
    expect(result).toMatchObject({ ironwakeChests: 1, totalGold: 95, roleXp: 15, arenaEvenings: 1, displacedArena: 2,
      staminaSpent: 185, netGold: 114, potions: 3 });
  });

  it('keeps Aerie help after the shared chest and resets by UTC week alongside The Deep', () => {
    const days = Array.from({ length: 45 }, () => day('rest', 'rest'));
    for (const [i, activity] of [[0, 'aerie-standard'], [1, 'aerie-challenge'], [2, 'deep'], [3, 'deep'],
      [42, 'aerie-challenge'], [43, 'deep']] as const) days[i] = day(activity, 'rest');
    const result = runCalendar({ startsAtMs: atMonday, maxStamina: 100, arenaStamina: 25, roleXpRoom: 21, days,
      costs: { ordinary: 40, deep: 45, 'aerie-standard': 40, 'aerie-challenge': 40 },
      outcome: activity => activity === 'deep' ? drops({ xp: 100, gold: 10, salvage: 0, gear: 0, useful: 0, tier30: 0, roleXp: 4, potions: 0 })
        : activity === 'ordinary' ? drops({ gold: 0, salvage: 0, gear: 0, useful: 0, tier30: 0, roleXp: 0, potions: 0 }) : drops(),
    });
    expect(result.starts).toMatchObject({ 'aerie-standard': 1, 'aerie-challenge': 2, deep: 2, ordinary: 1 });
    expect(result).toMatchObject({ aerieChests: 2, aerieHelpStarts: 1, deepStarts: 2, totalGold: 140, roleXp: 21, roleXpPotential: 28,
      tier30: 2, netGold: 159, xp: 200 });
  });

  it('leaves unpaid attempts available and accounts for lost evening Rest', () => {
    const result = runCalendar({ startsAtMs: atMonday + slot, maxStamina: 59, arenaStamina: 25, roleXpRoom: 100,
      days: [day('ironwake-solo', 'rest'), day('ironwake-party', 'rest')],
      costs: { 'ironwake-solo': 60, 'ironwake-party': 50 }, outcome: () => drops({ potions: 0 }),
    });
    expect(result.starts).toEqual({ 'ironwake-party': 1 });
    expect(result).toMatchObject({ afternoonRested: 1, ironwakeChests: 1, displacedRest: 1, staminaSpent: 50, endStamina: 9 });
  });

  it('measures net gold growth against a positive matched ordinary result', () => {
    expect(compareNetGold(100, 105)).toEqual({ growth: .05, aboveLimit: false });
    expect(compareNetGold(100, 106)).toEqual({ growth: .06, aboveLimit: true });
    expect(compareNetGold(0, 1)).toEqual({ growth: null, aboveLimit: true });
    expect(compareNetGold(-20, -30)).toEqual({ growth: null, aboveLimit: false });
  });
});
