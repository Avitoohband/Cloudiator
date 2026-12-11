import { describe, expect, it } from 'vitest';
import { hitProbability, makeFighter, simulateBattle, validFighter } from '@domain/combat.ts';
import { estimateArenaStrength, estimateArenaStrengthCents, makeFallback, matchArena, matchArenaEvening, type ArenaEntrant } from '@domain/arena.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { RULES_V4 } from '@domain/rules-v4.ts';
import type { BuildSnapshot, ClassId, FighterSnapshot, Rules } from '@domain/types.ts';
import { build, CLASSES, LEVELS } from '../fixtures/arena-balance.ts';

// Patch 2.0.3 (idea 198, docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): in the Arena only, armor counts half,
// health is 175 + 5.25 per Vitality and the Duelist deals 30% more damage. Builds: tests/fixtures/arena-balance.ts.
/** v4 with today's (2.0) Arena: the numbers every fighter frozen before 2.0.3 carries. */
const BASE = { ...RULES_V4, arenaResources: RULES_V3.arenaResources, arenaArmorFactor: 1, arenaClassDamage: {} } as unknown as Rules;
const round2 = (value: number) => Math.round(value * 100) / 100;
const every = (check: (classId: ClassId, level: number) => void) => { for (const c of CLASSES) for (const l of LEVELS) check(c, l); };

describe('Arena class balance (2.0.3)', () => {
  it('v4 Arena health is 175 + 5.25 per Vitality', () => every((classId, level) => {
    const fighter = makeFighter(build(classId, level), 'arena', RULES_V4);
    expect(fighter.maxHealth).toBe(Math.floor(175 + 5.25 * fighter.attributes.vitality));
  }));

  it('v4 Arena armor counts half', () => every((classId, level) => {
    const b = build(classId, level);
    expect(makeFighter(b, 'arena', RULES_V4).armor).toBe(round2(makeFighter(b, 'arena', BASE).armor * 0.5));
    expect(makeFighter(b, 'arena', BASE).armor).toBeGreaterThan(0);
  }));

  it('a Duelist deals 30% more base damage in the Arena, the others unchanged', () => every((classId, level) => {
    const b = build(classId, level);
    const [now, before] = [makeFighter(b, 'arena', RULES_V4), makeFighter(b, 'arena', BASE)];
    expect(now.baseDamage).toBe(classId === 'duelist' ? round2(before.baseDamage * 1.3) : before.baseDamage);
    expect(now.weaponDamage).toBe(before.weaponDamage);
  }));

  it('expedition fighters and v3 Arena fighters are unchanged', () => every((classId, level) => {
    const b = build(classId, level);
    expect(makeFighter(b, 'expedition', RULES_V4)).toEqual(makeFighter(b, 'expedition', BASE));
    const v3 = makeFighter({ ...b, rulesVersion: 'v3' } as BuildSnapshot, 'arena', RULES_V3);
    expect(v3.maxHealth).toBe(Math.floor(123 + 3.25 * v3.attributes.vitality));
  }));

  it('a fighter frozen before the change still fights with its own numbers', () => {
    const old = makeFighter(build('guardian', 20), 'arena', BASE);
    expect(validFighter(old, RULES_V4)).toBe(true);
    const log = simulateBattle({ battleId: 'arena-balance', rulesVersion: 'v4', rules: RULES_V4, fighters: [
      { id: 'a', name: 'Old', gladiatorId: null, snapshot: old },
      { id: 'b', name: 'New', gladiatorId: null, snapshot: makeFighter(build('duelist', 20), 'arena', RULES_V4) },
    ] }, 'arena-balance');
    const shown = log.participants.find(p => p.id === 'a')!;
    expect([shown.maxHealth, shown.armor]).toEqual([old.maxHealth, old.armor]);
  });

  it('the NPC stand-in follows the new fighter', () => {
    expect(RULES_V4.arena.npcHealthDamageMultiplier).toBe(0.85);
    const fighter: FighterSnapshot = makeFighter(build('berserker', 30), 'arena', RULES_V4);
    const npc = makeFallback(fighter);
    expect(npc.maxHealth).toBe(Math.floor(fighter.maxHealth * 0.85));
    expect(npc.armor).toBe(fighter.armor);
  });

  it('no armor and no weapon gives armor 0', () => {
    for (const classId of CLASSES) expect(Object.is(makeFighter(build(classId, 10, false), 'arena', RULES_V4).armor, 0)).toBe(true);
  });
});

// Avi, 11 Dec 2026 ("Count armor in it"): Arena pairing's strength also counts the damage a fighter takes, so a Guardian meets
// truly equal opponents. Today's estimate (health × damage per second) never counted armor, stance or dodging.
/** Every fighter's estimate before this change (commit 350ab22a): v4 Arena, v3 Arena and the dungeon grouping's v4 cents. */
const BEFORE = {
  v4Arena: { 'guardian-10': 4944.83, 'guardian-20': 8075.7, 'guardian-30': 12067.1, 'berserker-10': 6046.57, 'berserker-20': 9815.72,
    'berserker-30': 14886.78, 'duelist-10': 5949.11, 'duelist-20': 9156.07, 'duelist-30': 13217.71 },
  v3Arena: { 'guardian-10': 3272.31, 'guardian-20': 5258.18, 'guardian-30': 8497.86, 'berserker-10': 4086.81, 'berserker-20': 6554.91,
    'berserker-30': 10721.98, 'duelist-10': 3164.66, 'duelist-20': 4870.62, 'duelist-30': 7319.26 },
  v4DungeonCents: { 'guardian-10': 504947, 'guardian-20': 989777, 'guardian-30': 1817884, 'berserker-10': 440652, 'berserker-20': 883777,
    'berserker-30': 1714905, 'duelist-10': 191016, 'duelist-20': 296759, 'duelist-30': 450339 },
} as const;
type Key = keyof typeof BEFORE.v4Arena;
/** The share of a reference attacker's damage that reaches this fighter: armor, the stance's incoming damage and dodging. */
const taken = (f: FighterSnapshot) => (1 - Math.min(0.7, 0.02 * f.armor)) * RULES_V4.stances[f.stance].incoming
  * hitProbability(5, f.attributes.agility, RULES_V4) / hitProbability(5, 5, RULES_V4);

describe('Arena pairing strength counts the damage a fighter takes (2.0.3)', () => {
  it('a v4 Arena fighter\'s strength is today\'s estimate over the share of damage it takes', () => every((classId, level) => {
    const fighter = makeFighter(build(classId, level), 'arena', RULES_V4);
    const before = BEFORE.v4Arena[`${classId}-${level}` as Key];
    expect(Math.abs(estimateArenaStrength(fighter) - before / taken(fighter))).toBeLessThanOrEqual(0.05);
  }));

  it('armor up to the 70% cap, the defensive stance and Agility each raise it', () => {
    const base: FighterSnapshot = { ...makeFighter(build('berserker', 20), 'arena', RULES_V4), armor: 0, stance: 'balanced',
      attributes: { ...makeFighter(build('berserker', 20), 'arena', RULES_V4).attributes, agility: 5 } };
    const s = (patch: Partial<FighterSnapshot>) => estimateArenaStrength({ ...base, ...patch });
    expect(s({ armor: 10 }) / s({})).toBeCloseTo(1 / 0.8, 3);
    expect(s({ armor: 35 }) / s({})).toBeCloseTo(1 / 0.3, 3);
    expect(s({ armor: 50 })).toBe(s({ armor: 35 }));
    expect(s({ stance: 'defensive' }) / s({})).toBeCloseTo(0.9 / 0.85, 3);
    expect(s({ attributes: { ...base.attributes, agility: 25 } }) / s({})).toBeCloseTo(0.71 / 0.65, 3);
  });

  it('v3 Arena fighters and the dungeon grouping keep today\'s estimate', () => every((classId, level) => {
    const b = build(classId, level), key = `${classId}-${level}` as Key;
    expect(estimateArenaStrength(makeFighter({ ...b, rulesVersion: 'v3' } as BuildSnapshot, 'arena', RULES_V3))).toBe(BEFORE.v3Arena[key]);
    expect(estimateArenaStrengthCents(makeFighter(b, 'expedition', RULES_V4))).toBe(BEFORE.v4DungeonCents[key]);
  }));

  it('pairing uses it: an armored fighter meets its equal, and every side carries the estimate SQL stored', () => {
    const base = makeFighter(build('berserker', 20), 'arena', RULES_V4);
    const variant = (armor: number, damage: number): FighterSnapshot => ({ ...base, armor, baseDamage: round2(base.baseDamage * damage) });
    // Today: C (2×) is nearest B (1.05×) and A (armor, 1×) is left over. Counting armor, A (25 armor: half the damage) equals C.
    const fighters: Record<string, FighterSnapshot> = { a: variant(25, 1), b: variant(0, 1.05), c: variant(0, 2) };
    const entrants: ArenaEntrant[] = Object.entries(fighters).map(([id, fighter]) => ({ gladiatorId: id, activityId: `activity-${id}`,
      seasonId: 'season-1', league: 'bronze', slotIndex: 373_248, rating: 1000, fighter }));
    for (const seed of ['s1', 's2', 's3', 's4']) {
      const regular = matchArena(entrants, [], seed);
      expect(regular.filter(a => a.kind === 'human').map(a => a.sides.map(side => side.gladiatorId).sort().join('+'))).toEqual(['a+c']);
      // The evening gives everyone several bouts; its sides carry the same estimate.
      for (const side of [...regular, ...matchArenaEvening(entrants, [], seed)].flatMap(a => a.sides)) {
        expect(side.strength).toBe(estimateArenaStrength(fighters[side.gladiatorId]));
      }
    }
  });
});
