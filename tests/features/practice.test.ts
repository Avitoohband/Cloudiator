import { describe, expect, it } from 'vitest';
import type { EquipmentSlot } from '@contracts/commands';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { CLOTH_COLOURS, SKIN_TONES, validAppearance } from '@domain/appearance';
import { validFighter } from '@domain/combat';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import { deriveStats } from '@domain/stats';
import { makeFighter } from '@domain/combat';
import type { PublicBuild, PublicGear } from '@/lib/api/reads';
import { cardRules, ownBuild } from '@/features/character/profile-card';
import { ownerFixture } from '../fixtures/domain';
import { footerText, withGearLevel } from '@/features/practice/practice-setup';
import { draftBuild } from '@/features/build/live-stats';
import { cardSnapshot } from '@/features/character/profile-card';
import {
  DUMMY_LOOK, DUMMY_NAME, DUMMY_PRESETS, PRACTICE_MAX_LEVEL, cardFighter, comparisonRows, dummyFighter, dummyPoints, levelRange, maxGearLevel,
  pointsLeft, practiceSeed, presetSetup, runPractice, twoHanded, withLevel,
  ownSide, regear, type DummySetup, type PracticeSide,
} from '@/features/practice/practice';

const gear = (id: string): PublicGear => {
  const item = CATALOG_V1.items[id];
  return { catalogId: id, catalogVersion: 'v1', tier: item.tier, rarity: item.rarity, stats: structuredClone(item.stats) as PublicGear['stats'] };
};
const NONE: Record<EquipmentSlot, PublicGear | null> = { weapon: null, offHand: null, head: null, body: null, feet: null };
const ASTER: PublicBuild = { stance: 'balanced', allocations: { strength: 5, agility: 3, vitality: 4, endurance: 3, precision: 3 },
  equipment: { ...NONE, weapon: gear('sword:1:common'), body: gear('heavy-armor:1:renown') } };

describe('dummy points and gear level', () => {
  it('is 10 + 4 per level', () => {
    expect([1, 5, 10].map(dummyPoints)).toEqual([14, 30, 50]);
  });
  it('opens better gear at levels 5 and 10', () => {
    expect([1, 4, 5, 9, 10, 20].map(level => maxGearLevel(level))).toEqual([1, 1, 5, 5, 10, 10]);
  });
  it('has the rules maximum level', () => {
    expect(levelRange()).toEqual({ min: 1, max: 30 });
    expect(PRACTICE_MAX_LEVEL).toBe(30);
    expect(dummyPoints(30)).toBe(130);
  });
  it('clamps the level into 1 to 30', () => {
    expect(presetSetup('tank', 0).level).toBe(1);
    expect(presetSetup('tank', 99).level).toBe(30);
    expect(withLevel(presetSetup('tank', 5), -3).level).toBe(1);
    expect(withLevel(presetSetup('tank', 5), 31)).toMatchObject({ level: 30, gearLevel: 5 });
    expect(pointsLeft(withLevel(presetSetup('tank', 5), 31))).toBe(0);
  });
});

describe('presets', () => {
  it('splits level 1 points, floor then one each to the largest shares', () => {
    expect(presetSetup('balanced', 1).allocations).toEqual({ strength: 3, agility: 3, vitality: 3, endurance: 3, precision: 2 });
    expect(presetSetup('tank', 1).allocations).toEqual({ strength: 2, agility: 0, vitality: 6, endurance: 5, precision: 1 });
    expect(presetSetup('glass-cannon', 1).allocations).toEqual({ strength: 7, agility: 3, vitality: 0, endurance: 0, precision: 4 });
  });
  it('spends every point at every level', () => {
    for (const preset of ['balanced', 'tank', 'glass-cannon'] as const) for (const level of [1, 2, 3, 5, 7, 10, 20]) {
      expect(pointsLeft(presetSetup(preset, level))).toBe(0);
    }
  });
  it('carries the mockup labels, gear and stances', () => {
    expect([DUMMY_PRESETS.balanced.label, DUMMY_PRESETS.tank.label, DUMMY_PRESETS['glass-cannon'].label]).toEqual(['Balanced', 'Tank', 'Glass cannon']);
    expect(presetSetup('balanced', 1)).toMatchObject({ stance: 'balanced', gear: { weapon: 'sword', offHand: 'round-shield', head: 'leather-hood', body: 'light-armor', feet: 'light-boots' } });
    expect(presetSetup('tank', 1)).toMatchObject({ stance: 'defensive', gear: { weapon: 'sword', offHand: 'round-shield', head: 'iron-helmet', body: 'heavy-armor', feet: 'heavy-boots' } });
    expect(presetSetup('glass-cannon', 1)).toMatchObject({ stance: 'offensive', gear: { weapon: 'spear', offHand: null, head: 'leather-hood', body: null, feet: 'light-boots' } });
  });
  it('uses the highest gear level allowed', () => {
    expect(presetSetup('tank', 10).gearLevel).toBe(10);
    expect(presetSetup('tank', 6).gearLevel).toBe(5);
  });
  it('clamps the gear level when the level drops and re-applies a preset split', () => {
    expect(withLevel(presetSetup('tank', 10), 4).gearLevel).toBe(1);
    expect(withLevel(presetSetup('tank', 1), 5).allocations).toEqual(presetSetup('tank', 5).allocations);
  });
  it('keeps a Custom setup points when the level drops', () => {
    const custom: DummySetup = { ...presetSetup('tank', 10), preset: 'custom' };
    const lower = withLevel(custom, 1);
    expect(lower.allocations).toEqual(custom.allocations);
    expect(pointsLeft(lower)).toBe(14 - 50);
  });
});

describe('dummyFighter', () => {
  it('has no class and exactly base 5 + allocation, and is valid', () => {
    const setup = presetSetup('tank', 5);
    const fighter = dummyFighter(setup);
    expect(fighter.classId).toBeNull();
    for (const key of Object.keys(setup.allocations) as (keyof typeof setup.allocations)[]) expect(fighter.attributes[key]).toBe(5 + setup.allocations[key]);
    expect(validFighter(fighter, RULES_V1)).toBe(true);
    expect(fighter.stance).toBe('defensive');
  });
  it('empties the off hand under a two-handed weapon', () => {
    const base = presetSetup('balanced', 1);
    const fighter = dummyFighter({ ...base, gear: { ...base.gear, weapon: 'spear' } });
    expect(fighter.equipmentSilhouettes.some(id => id.startsWith('round-shield'))).toBe(false);
    expect(fighter.equipmentSilhouettes).toContain('spear:1:common');
  });
  it('wears the gear at the chosen level', () => {
    expect(dummyFighter(presetSetup('balanced', 5)).equipmentSilhouettes).toContain('sword:5:common');
  });
});

describe('cardFighter', () => {
  it('matches the derived Arena armor of a renown piece', () => {
    const fighter = cardFighter('duelist', ASTER);
    expect(fighter.armor).toBe(deriveStats(cardSnapshot('duelist', ASTER), RULES_V1).arenaArmor);
    expect(fighter.armor).toBeCloseTo(6.6, 5);
    expect(fighter.classId).toBe('duelist');
  });
});

describe('runPractice', () => {
  const you: PracticeSide = { gladiatorId: 'g-1', name: 'Aster', look: null, snapshot: cardFighter('duelist', ASTER) };
  const dummy: PracticeSide = { gladiatorId: null, name: DUMMY_NAME, look: DUMMY_LOOK, snapshot: dummyFighter(presetSetup('balanced', 4)) };
  it('is deterministic per seed and ends in a victory', () => {
    const a = runPractice(you, dummy, 'abc'), b = runPractice(you, dummy, 'abc');
    expect(a).toEqual(b);
    expect(a.participants.map(p => p.id)).toEqual(['practice-you', 'practice-opponent']);
    expect(a.events[a.events.length - 1].kind).toBe('victory');
    expect(['practice-you', 'practice-opponent']).toContain(a.winnerId);
  });
  it('works for a mirror', () => {
    const log = runPractice(you, { ...you }, 'mirror');
    expect(log.events[log.events.length - 1].kind).toBe('victory');
    expect(log.participants.map(p => p.gladiatorId)).toEqual(['g-1', 'g-1']);
  });
  it('draws a fresh 16 hex seed', () => {
    const [a, b] = [practiceSeed(), practiceSeed()];
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).not.toBe(b);
  });
});

describe('dummy look', () => {
  it('is a valid palette-only look: bald male in Cream, skin nearest straw', () => {
    expect(validAppearance(DUMMY_LOOK)).toBe(true);
    expect(DUMMY_LOOK).toMatchObject({ body: 'male', hair: 'bald' });
    expect(CLOTH_COLOURS[DUMMY_LOOK.cloth]).toMatchObject({ name: 'Cream', tint: 0xf4e8cb });
    // Nearest of the five tones to 0xd9b26f (217, 178, 111) by RGB distance: computed here.
    const near = (tint: number) => [16, 8, 0].reduce((sum, shift) => sum + (((tint >> shift) & 255) - ((0xd9b26f >> shift) & 255)) ** 2, 0);
    const best = SKIN_TONES.reduce((a, b, i) => (near(b.tint) < near(SKIN_TONES[a].tint) ? i : a), 0);
    expect(DUMMY_LOOK.skin).toBe(best);
    expect(SKIN_TONES[best].name).toBe('Olive');
  });
});

describe('comparisonRows', () => {
  it('lists the six rows in order, formatted as the mockup', () => {
    const dummy = dummyFighter(presetSetup('balanced', 1));
    const rows = comparisonRows(cardFighter('duelist', ASTER), dummy);
    expect(rows.map(row => row[0])).toEqual(['Health', 'Damage', 'Attack speed', 'Armor blocks', 'Critical', 'Chance to hit']);
    expect(rows[2][1]).toMatch(/^\d+(\.\d+)? s$/);
    for (const row of rows.slice(3)) expect(row[1]).toMatch(/%$/);
    expect(rows[0][2]).toBe(String(dummy.maxHealth));
  });
});

// Patch 2.0.3 Arena class balance: practice builds its fighters with the active rules, so under v4 it shows the Arena's new health.
describe('practice under rules v4 (2.0.3 Arena balance)', () => {
  it('the dummy has 175 + 5.25 health per Vitality and half the armor it has under v3', () => {
    const dummy = dummyFighter(presetSetup('tank', 20), RULES_V4), before = dummyFighter(presetSetup('tank', 20), RULES_V3);
    expect(dummy.maxHealth).toBe(Math.floor(175 + 5.25 * dummy.attributes.vitality));
    expect(before.armor).toBeGreaterThan(0);
    expect(dummy.armor).toBe(Math.round(before.armor * 0.5 * 100) / 100);
  });
});

describe('level 15 to 30 gear and Fight under (2.0.4 part 2)', () => {
  it('arena_rules_fight_level_30_gear_as_level_10_under_v4', () => {
    const high = dummyFighter(withGearLevel(presetSetup('tank', 30), 30, RULES_V4), RULES_V4, 'arena');
    const low = dummyFighter(presetSetup('tank', 30), RULES_V4, 'arena');
    for (const key of ['maxHealth', 'baseDamage', 'attackIntervalMs', 'armor'] as const) expect(high[key]).toBe(low[key]);
  });
  it('adventure_rules_count_level_30_gear_in_full', () => {
    const high = dummyFighter(withGearLevel(presetSetup('tank', 30), 30, RULES_V4), RULES_V4, 'adventure');
    const low = dummyFighter(presetSetup('tank', 30), RULES_V4, 'adventure');
    expect(high.armor).toBeGreaterThan(low.armor);
    expect(high.baseDamage).toBeGreaterThan(low.baseDamage);
  });
  it('own_side_uses_the_chosen_context', () => {
    const owner = structuredClone(ownerFixture);
    const side = ownSide(owner, RULES_V4, 'adventure').snapshot;
    const rules = cardRules(RULES_V4);
    const expected = makeFighter(cardSnapshot(owner.currentBuild.classId, ownBuild(owner), rules), 'expedition', rules);
    for (const key of ['maxHealth', 'armor', 'attackIntervalMs'] as const) expect(side[key]).toBe(expected[key]);
  });
  it('two_handed_reads_the_right_catalog', () => {
    const setup = presetSetup('balanced', 30);
    expect(twoHanded({ gear: { ...setup.gear, weapon: 'horizon-bow' }, gearLevel: 30 })).toBe(true);
    expect(twoHanded({ gear: { ...setup.gear, weapon: 'sunbreak-blade' }, gearLevel: 30 })).toBe(false);
  });
});

// 2.0.4 part 3 Task 12: Plan a build's Try other points fights the dummy with the points tried (the current build's class, gear and stance).
describe('fight the dummy with the points tried (2.0.4 part 3)', () => {
  const owner = structuredClone(ownerFixture);
  const points = { strength: 4, agility: 2, vitality: 0, endurance: 2, precision: 2 };
  it('own_side_with_a_tried_build_is_the_current_class_with_that_build', () => {
    // The planner's After: the draft (here its stance and the current gear) with the points tried (`draftBuild`).
    const tried = draftBuild(owner, { stance: owner.currentBuild.stance, allocation: points, equipment: owner.currentBuild.equipment });
    const side = ownSide(owner, RULES_V4, 'arena', tried);
    expect(side.snapshot).toEqual(cardFighter(owner.currentBuild.classId, { ...ownBuild(owner), allocations: points }, RULES_V4, 'arena'));
    expect(side.snapshot).not.toEqual(ownSide(owner, RULES_V4, 'arena').snapshot);
    expect(side.snapshot.maxHealth).toBeLessThan(ownSide(owner, RULES_V4, 'arena').snapshot.maxHealth);
    expect(side).toMatchObject({ gladiatorId: owner.gladiatorId, name: owner.name });
    // The owner's build is not changed by it.
    expect(owner.currentBuild.allocations).toEqual(ownerFixture.currentBuild.allocations);
  });
  // Fix round 1 (I1, the controller's ruling): the fight is fought with what After shows, the draft's stance and gear included.
  it('own_side_with_a_tried_build_takes_its_stance', () => {
    const offensive = draftBuild(owner, { stance: 'offensive', allocation: points, equipment: owner.currentBuild.equipment });
    const side = ownSide(owner, RULES_V4, 'arena', offensive);
    expect(side.snapshot).toEqual(cardFighter(owner.currentBuild.classId, offensive, RULES_V4, 'arena'));
    expect(side.snapshot).not.toEqual(cardFighter(owner.currentBuild.classId, { ...ownBuild(owner), allocations: points }, RULES_V4, 'arena'));
  });
  it('own_side_without_an_allocation_is_unchanged', () => {
    expect(ownSide(owner, RULES_V4, 'adventure', undefined).snapshot).toEqual(ownSide(owner, RULES_V4, 'adventure').snapshot);
  });
  it('the_tried_points_footer_line_verbatim', () => {
    expect(footerText(ownerFixture, false, RULES_V4, 'arena', true)).toBe('You fight with the points you are trying (Guardian, level 1), not saved. '
      + 'Arena rules: armor counts half, slow weapons get more from Strength, renown armor counts 10% more, and a renown weapon aims 1.25% better.');
    expect(footerText(ownerFixture, false, RULES_V4, 'adventure', true)).toBe('You fight with the points you are trying (Guardian, level 1), not saved. '
      + 'Adventure rules: gear and points count in full, as on expeditions and in dungeons.');
    expect(footerText(ownerFixture, true, RULES_V4, 'arena', true)).toBe('You fight with the points you are trying (Guardian, level 1), not saved.');
    // Without tried points the current-build line stays.
    expect(footerText(ownerFixture, false, RULES_V4, 'arena')).toMatch(/^You fight with your current build \(Guardian, level 1\)\. /);
  });
});

describe('regear keeps the hands (2.0.4 part 2 final review)', () => {
  it('a_two_handed_choice_stays_two_handed_across_levels_lacking_its_kind', () => {
    const hands = (template: string | null, level: 15 | 20 | 25) => Object.values(CATALOG_V2.items).find(piece => piece.templateId === template && piece.tier === level)?.hands;
    for (const [from, kind] of [[10, 'spear'], [10, 'bow']] as const) {
      const setup = presetSetup('glass-cannon', 30);
      for (const to of [15, 20, 25] as const) {
        const out = regear({ ...setup.gear, weapon: kind }, from, to);
        expect(hands(out.weapon, to), kind + ' at ' + to).toBe(2);
      }
    }
  });
});
