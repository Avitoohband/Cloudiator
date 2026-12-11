import { describe, expect, it } from 'vitest';
import { hitProbability, makeFighter, simulateBattle, validFighter } from '@domain/combat.ts';
import { estimateArenaStrength, estimateArenaStrengthCents, makeFallback, matchArena, matchArenaEvening, type ArenaEntrant } from '@domain/arena.ts';
import { arenaWeaponProfile } from '@domain/arena-weapons.ts';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { RULES_V4 } from '@domain/rules-v4.ts';
import type { BuildSnapshot, ClassId, FighterSnapshot, Rules } from '@domain/types.ts';
import { build, CLASSES, LEVELS } from '../fixtures/arena-balance.ts';
import { itemFixture } from '../fixtures/domain.ts';

// Patch 2.0.3 (idea 198, docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): in the Arena only, armor counts half,
// health is 175 + 5.25 per Vitality and the Duelist deals 40% more damage (30% until Avi chose 40% on 2026-12-11). Builds: tests/fixtures/arena-balance.ts.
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

  it('a Duelist deals 40% more base damage in the Arena, the others unchanged', () => every((classId, level) => {
    const b = build(classId, level);
    const [now, before] = [makeFighter(b, 'arena', RULES_V4), makeFighter(b, 'arena', BASE)];
    // Both round once to cents (a weapon slower or faster than 1 s scales Strength), so the Duelist's may differ by a cent.
    if (classId === 'duelist') expect(Math.abs(now.baseDamage - before.baseDamage * 1.4)).toBeLessThanOrEqual(0.012);
    else expect(now.baseDamage).toBe(before.baseDamage);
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
/** Estimates before this change (commit 350ab22a) that must stay: v3 Arena and the dungeon grouping's v4 cents. */
const BEFORE = {
  v3Arena: { 'guardian-10': 3272.31, 'guardian-20': 5258.18, 'guardian-30': 8497.86, 'berserker-10': 4086.81, 'berserker-20': 6554.91,
    'berserker-30': 10721.98, 'duelist-10': 3164.66, 'duelist-20': 4870.62, 'duelist-30': 7319.26 },
  v4DungeonCents: { 'guardian-10': 504947, 'guardian-20': 989777, 'guardian-30': 1817884, 'berserker-10': 440652, 'berserker-20': 883777,
    'berserker-30': 1714905, 'duelist-10': 191016, 'duelist-20': 296759, 'duelist-30': 450339 },
} as const;
type Key = keyof typeof BEFORE.v3Arena;
/** The share of a reference attacker's damage that reaches this fighter: armor, the stance's incoming damage and dodging. */
const taken = (f: FighterSnapshot) => (1 - Math.min(0.7, 0.02 * f.armor)) * RULES_V4.stances[f.stance].incoming
  * hitProbability(5, f.attributes.agility, RULES_V4) / hitProbability(5, 5, RULES_V4);

describe('Arena pairing strength counts the damage a fighter takes (2.0.3)', () => {
  it('a v4 Arena fighter\'s strength is the outgoing estimate over the share of damage it takes', () => every((classId, level) => {
    const fighter = makeFighter(build(classId, level), 'arena', RULES_V4);
    // estimateArenaStrengthCents is the outgoing-only estimate (health × damage per second) that pairing used before.
    const outgoing = estimateArenaStrengthCents(fighter) / 100;
    expect(Math.abs(estimateArenaStrength(fighter) - outgoing / taken(fighter))).toBeLessThanOrEqual(0.05);
    expect(estimateArenaStrength(fighter)).toBeGreaterThan(outgoing);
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

// Avi, 11 Dec 2026 ("Strength per second"): Strength added the same damage to every hit, so fast weapons got more out of it
// and the axe lost to the sword 61-83% (logs/arena-balance-20261211/weapons-now.txt). In the v4 Arena it now adds 0.5
// damage for each second of the weapon's swing, and the axe and spear were retuned. The bow stays (Avi: leave the bow).
const profile = (template: string, rules: typeof RULES_V3) => arenaWeaponProfile(itemFixture(CATALOG_V1.items[`${template}:10:common`]), rules);

describe('Arena weapons: Strength per second, axe and spear (2.0.3)', () => {
  it('v4 Arena Strength adds 0.5 damage for each second of the weapon\'s swing', () => every((classId, level) => {
    const f = makeFighter(build(classId, level), 'arena', RULES_V4);
    const swing = { guardian: 1, berserker: 1.45, duelist: 0.975 }[classId]; // the kits' sword, axe and bow
    const expected = (f.weaponDamage + 0.5 * f.attributes.strength * swing) * (classId === 'duelist' ? 1.4 : 1);
    expect(Math.abs(f.baseDamage - expected)).toBeLessThanOrEqual(0.0051);
    expect(Math.round(f.baseDamage * 100) / 100).toBe(f.baseDamage);
    if (classId === 'guardian') expect(f.baseDamage).toBe(f.weaponDamage + 0.5 * f.attributes.strength);
  }));

  it('expeditions and v3 Arena keep Strength per hit', () => every((classId, level) => {
    const b = build(classId, level);
    for (const f of [makeFighter(b, 'expedition', RULES_V4), makeFighter({ ...b, rulesVersion: 'v3' } as BuildSnapshot, 'arena', RULES_V3)]) {
      expect(f.baseDamage).toBe(f.weaponDamage + 0.5 * f.attributes.strength);
    }
  }));

  it('the v4 Arena axe is 19 damage and 7.5 Guard, the spear 21 damage and 10 Guard; sword, bow and v3 unchanged', () => {
    expect(profile('axe', RULES_V4)).toEqual({ damage: 19, intervalMs: 1450, armor: 7.5, hitBonus: 0 });
    expect(profile('spear', RULES_V4)).toEqual({ damage: 21, intervalMs: 1475, armor: 10, hitBonus: 0.0005 });
    for (const template of ['sword', 'bow']) expect(profile(template, RULES_V4)).toEqual(profile(template, RULES_V3));
    expect(profile('axe', RULES_V3)).toEqual({ damage: 20, intervalMs: 1450, armor: 9.5, hitBonus: 0 });
    expect(profile('spear', RULES_V3)).toEqual({ damage: 24, intervalMs: 1475, armor: 13.5, hitBonus: 0.0005 });
  });
});
