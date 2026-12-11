import { describe, expect, it } from 'vitest';
import { makeFighter, simulateBattle, validFighter } from '@domain/combat.ts';
import { makeFallback } from '@domain/arena.ts';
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
