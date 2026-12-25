import { describe, expect, it } from 'vitest';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import * as card from '../../src/features/character/profile-card';
import * as numbers from '../../src/features/character/stat-numbers';
import { ATTRIBUTE_HINTS, attributeHintsFor } from '../../src/features/character/creation-points';
import { ARENA_WEAPON_NOTE, arenaWeaponLines } from '../../src/features/inventory/item-presentation';
import { CATALOG_V1 } from '@domain/catalog-v1';

const { attributeHelp, attributeHelpFor } = card;
const { loadHelp, staminaHelp } = numbers;

// 2.0.9 part 1: the breakdown tooltip (`statTips`) words every number, so the old numbers lines and stat sentences are gone. What stays is
// what a tooltip falls back to when there is no breakdown to show: the attributes' sentences, and Stamina's and Load's.
describe('the help that is left beside the breakdown', () => {
  it('keeps only the Stamina and Load sentences', () => {
    expect(Object.keys(numbers).sort()).toEqual(['loadHelp', 'staminaHelp']);
    expect(staminaHelp).toBe('What your activities spend; resting gives it back. Endurance raises it.');
    expect(loadHelp).toBe('How much your worn gear weighs against what you can carry. Over the limit you fight at lower efficiency (down to 50%).');
    expect('statHelpFor' in card).toBe(false);
    expect('contextLines' in card).toBe(false);
  });
  it('words the attributes and the creation hints under each rules', () => {
    expect(attributeHelpFor(RULES_V3).precision).toBe('Raises your chances to hit and to land a critical hit, and critical damage.');
    expect(attributeHintsFor(RULES_V3)).toEqual({ ...ATTRIBUTE_HINTS, vitality: '+10 health per point, 3.25 in the Arena',
      precision: 'Hits more often, more and stronger critical hits' });
    expect(attributeHintsFor(RULES_V4).vitality).toBe('+10 health per point, 5.25 in the Arena');
    for (const rules of [RULES_V1, RULES_V2]) {
      expect(attributeHelpFor(rules)).toBe(attributeHelp);
      expect(attributeHintsFor(rules)).toBe(ATTRIBUTE_HINTS);
    }
  });
});

// 2.0 balance Task 16 (the approved mockup's "In the Arena" box on a weapon's card): the rare Spear, level 1.
describe('a weapon in the Arena (rules v3)', () => {
  const spear = { catalogId: 'spear:1:rare', tier: 1 as const, rarity: 'rare' as const, stats: structuredClone(CATALOG_V1.items['spear:1:rare'].stats) };
  it('says its own Arena damage, interval, guard and aim under v3, and nothing before', () => {
    expect(arenaWeaponLines(spear, RULES_V3)).toEqual([['Damage', '10.4'], ['Attack interval', '1.30 s'], ['Guard', '+15.6 armor'], ['Aim', '+0.05% to hit']]);
    expect(ARENA_WEAPON_NOTE).toBe('Used in the Arena and tournaments. A renown weapon aims 1.25% better.');
    // A renown weapon aims 1.25 points better and deals no more; armor and potions have no Arena box.
    const renown = { catalogId: 'spear:1:renown', tier: 1 as const, stats: structuredClone(CATALOG_V1.items['spear:1:renown'].stats) };
    expect(arenaWeaponLines(renown, RULES_V3)?.at(-1)).toEqual(['Aim', '+1.3% to hit']);
    expect(arenaWeaponLines(renown, RULES_V3)?.[0]).toEqual(['Damage', '8']);
    expect(arenaWeaponLines({ catalogId: 'heavy-armor:1:common', stats: structuredClone(CATALOG_V1.items['heavy-armor:1:common'].stats) }, RULES_V3)).toBeNull();
    expect(arenaWeaponLines(spear, RULES_V2)).toBeNull();
    expect(arenaWeaponLines(spear)).toBeNull();
  });
});
