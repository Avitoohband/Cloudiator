import { describe, expect, it } from 'vitest';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import { attributeHelp, attributeHelpFor, statHelp, statHelpFor } from '../../src/features/character/profile-card';
import { attributeNumbers, attributeNumbersFor, loadHelp, staminaHelp, statNumbers, statNumbersFor } from '../../src/features/character/stat-numbers';
import { ATTRIBUTE_HINTS, attributeHintsFor } from '../../src/features/character/creation-points';
import { ARENA_WEAPON_NOTE, arenaWeaponLines } from '../../src/features/inventory/item-presentation';
import { CATALOG_V1 } from '@domain/catalog-v1';

// 2.0 balance Task 16: the help under rules v3, word for word from the approved mockup (.superpowers/design/2026-11-17-2.0-balance/notes.md,
// "1. Combat numbers"); under v1 and v2 every sentence and number is the one before 2.0.
describe('help under rules v3 (2.0)', () => {
  it('Critical reads the chance, Critical damage 1.5 plus 1% per Precision up to 2x, Health both formulas, Damage aims better', () => {
    const help = statHelpFor(RULES_V3), numbers = statNumbersFor(RULES_V3);
    expect(help.Critical).toBe('Chance for a landed hit to be a critical hit. Precision raises it.');
    expect(numbers.Critical).toBe('Base 2%, plus 0.15% for each Precision, up to 20%.');
    expect(help['Critical damage']).toBe('How much more a critical hit deals than a normal hit. Precision raises it, up to double.');
    expect(numbers['Critical damage']).toBe('A critical hit deals 1.5 times a normal hit, plus 0.01 for each Precision, up to 2 times.');
    expect(help.Health).toBe('Maximum health in combat. Vitality raises it. The Arena and tournaments use their own health.');
    expect(numbers.Health).toBe('Expeditions and dungeons: base 50, plus 10 for each Vitality. Arena and tournaments: base 123, plus 3.25 for each Vitality.');
    expect(help.Damage).toBe('Damage from a normal hit before the target’s defenses. Weapon damage, Strength, stance, and gear overload affect it. In the Arena each weapon has its own damage, and a renown weapon aims 1.25% better.');
    expect(help.Damage).not.toContain('10% more');
    expect(help.Aim).toBe('Your weapon’s aim adds to your chance to hit in the Arena and tournaments. A renown weapon adds 1.25% more.');
    expect(numbers.Aim).toBeNull();
    // Unchanged in v3: renown armor still counts 10% more, and speed, armor, stamina and load read as before.
    expect(help.Armor).toBe(statHelp.Armor);
    expect(help['Attack speed']).toBe(statHelp['Attack speed']);
    for (const key of ['Damage', 'Attack speed', 'Armor', 'Stamina', 'Load'] as const) expect(numbers[key]).toBe(statNumbers[key]);
  });
  it('Precision raises critical damage too, and Vitality names the Arena\'s health', () => {
    expect(attributeHelpFor(RULES_V3).precision).toBe('Raises your chances to hit and to land a critical hit, and critical damage.');
    expect(attributeNumbersFor(RULES_V3)).toEqual({ ...attributeNumbers,
      vitality: 'Each point adds 10 health, 3.25 in the Arena.',
      precision: 'Each point adds 0.5% to hit, 0.15% to critical chance and 0.01 to critical damage.' });
    expect(attributeHintsFor(RULES_V3)).toEqual({ ...ATTRIBUTE_HINTS, vitality: '+10 health per point, 3.25 in the Arena',
      precision: 'Hits more often, more and stronger critical hits' });
  });
  it('under v1 and v2 the texts are unchanged', () => {
    for (const rules of [RULES_V1, RULES_V2]) {
      const { Aim: _aim, ...help } = statHelpFor(rules), { Aim, ...numbers } = statNumbersFor(rules);
      expect(help).toEqual(statHelp);
      expect(Aim).toBeNull();
      expect(numbers).toEqual(statNumbers);
      expect(attributeHelpFor(rules)).toBe(attributeHelp);
      expect(attributeNumbersFor(rules)).toBe(attributeNumbers);
      expect(attributeHintsFor(rules)).toBe(ATTRIBUTE_HINTS);
    }
  });
});

// The second line of each help tooltip, written out from the approved mockup (the rules' numbers as of Patch 1.9).
describe('help numbers', () => {
  it('words the stats', () => {
    expect(statNumbers).toEqual({
      Health: 'Base 50, plus 10 for each Vitality.',
      Damage: 'Each Strength adds 0.5 damage.',
      'Attack speed': 'Each Agility speeds attacks by 1%; never faster than every 0.25 s.',
      Armor: 'Each armor point blocks 2% of a hit, up to 70%.',
      Critical: 'Base 5%, plus 0.3% for each Precision, up to 40%.',
      'Critical damage': 'A critical hit deals 1.5 times the damage of a normal hit.',
      Stamina: 'Base 90, plus 2 for each Endurance.',
      Load: 'Capacity is 10, plus 2 for each Endurance.',
    });
  });
  it('words the help sentences, with the Arena bonus of renown gear and the extra damage of a critical hit', () => {
    expect(statHelp.Critical).toBe('Chance for a landed hit to be a critical hit, which deals 50% more damage. Precision raises it.');
    expect(statHelp['Critical damage']).toBe('How much more a critical hit deals than a normal hit.');
    expect(statHelp.Armor).toBe('Equipped armor reduces the damage you take from landed hits. Renown armor counts 10% more in the Arena.');
    expect(statHelp.Damage).toBe('Damage from a normal hit before the target’s defenses. Weapon damage, Strength, stance, and gear overload affect it. A renown weapon deals 10% more in the Arena.');
  });
  it('words the attributes', () => {
    expect(attributeNumbers).toEqual({
      strength: 'Each point adds 0.5 damage.',
      agility: 'Each point speeds attacks by 1% and lowers enemies’ chance to hit you by 0.3%.',
      vitality: 'Each point adds 10 health.',
      endurance: 'Each point adds 2 stamina and 2 load capacity.',
      precision: 'Each point adds 0.5% to hit and 0.3% to critical chance.',
    });
  });
  it('words stamina and load', () => {
    expect(staminaHelp).toBe('What your activities spend; resting gives it back. Endurance raises it.');
    expect(loadHelp).toBe('How much your worn gear weighs against what you can carry. Over the limit you fight at lower efficiency (down to 50%).');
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

// Patch 2.0.3 Arena class balance (docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): under rules v4 the texts give the
// Arena's new health (175 + 5.25 per Vitality) and say that armor counts half there; under v3 they keep v3's numbers.
describe('Arena balance texts under rules v4 (2.0.3)', () => {
  it('Health, Vitality and the creation hint give the Arena 175 + 5.25', () => {
    expect(statNumbersFor(RULES_V4).Health).toBe('Expeditions and dungeons: base 50, plus 10 for each Vitality. Arena and tournaments: base 175, plus 5.25 for each Vitality.');
    expect(attributeNumbersFor(RULES_V4).vitality).toBe('Each point adds 10 health, 5.25 in the Arena.');
    expect(attributeHintsFor(RULES_V4).vitality).toBe('+10 health per point, 5.25 in the Arena');
    expect(attributeNumbersFor(RULES_V4).precision).toBe(attributeNumbersFor(RULES_V3).precision);
  });
  it('the Armor help says armor counts half in the Arena and tournaments', () => {
    expect(statHelpFor(RULES_V4).Armor).toBe('Equipped armor reduces the damage you take from landed hits. Armor counts half in the Arena and tournaments. Renown armor counts 10% more there.');
    expect(statHelpFor(RULES_V4).Health).toBe(statHelpFor(RULES_V3).Health);
  });
  it('Damage and Strength say Strength counts per second of a weapon\'s swing in the Arena', () => {
    expect(statNumbersFor(RULES_V4).Damage).toBe('Each Strength adds 0.5 damage. In the Arena and tournaments it adds 0.5 for each second your weapon takes to swing, so slow weapons hit harder.');
    expect(attributeNumbersFor(RULES_V4).strength).toBe('Each point adds 0.5 damage; in the Arena, 0.5 for each second of your weapon’s swing.');
    expect(statHelpFor(RULES_V4).Damage).toContain('In the Arena each weapon has its own damage, Strength adds more to slow weapons, and a renown weapon aims');
    expect(statNumbersFor(RULES_V3).Damage).toBe('Each Strength adds 0.5 damage.');
    expect(statHelpFor(RULES_V3).Damage).not.toContain('slow weapons');
  });
  it('under rules v3 the texts keep 123 + 3.25 and full armor', () => {
    expect(statNumbersFor(RULES_V3).Health).toContain('Arena and tournaments: base 123, plus 3.25 for each Vitality.');
    expect(attributeNumbersFor(RULES_V3).vitality).toBe('Each point adds 10 health, 3.25 in the Arena.');
    expect(statHelpFor(RULES_V3).Armor).not.toContain('half');
  });
});
