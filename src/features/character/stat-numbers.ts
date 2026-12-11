// The numbers under each help sentence on My gladiator (Patch 1.9 Task 10; the approved xp-help mockup). The sentences themselves are the profile
// card's (`statHelp`, `attributeHelp`); each tooltip adds a second line with the rule's real numbers, read from the rules the card's stats use
// (`RULES_V1`: combat and resources are the same in v1 and v2), so a change to the rules changes the words. Pure. Under rules v3 (2.0, the
// approved balance mockup) Health names both health formulas, Critical and Critical damage follow Precision, and Precision's and Vitality's
// numbers say so (`statNumbersFor`, `attributeNumbersFor`).
import type { Attributes } from '@contracts/commands';
import { isRulesV3, isRulesV4 } from '@domain/rules';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import type { Rules } from '@domain/types';
import type { StatLabel, statHelp } from './profile-card';

/** A number as written: at most three decimals, none trailing ("0.5", "10", "0.3"). */
const n = (value: number) => String(Math.round(value * 1000) / 1000);
/** A fraction as a percentage ("0.005" is "0.5%"). */
const pct = (fraction: number) => `${n(fraction * 100)}%`;

const { resources: r, combat: c } = RULES_V1;

/** Sentences for the two bars that are not on the profile card: what stamina is for, and what the load is. */
export const staminaHelp = 'What your activities spend; resting gives it back. Endurance raises it.';
export const loadHelp = `How much your worn gear weighs against what you can carry. Over the limit you fight at lower efficiency (down to ${pct(r.minimumEfficiency)}).`;

export const statNumbers: Record<keyof typeof statHelp | 'Stamina' | 'Load', string> = {
  Health: `Base ${n(r.healthBase)}, plus ${n(r.healthPerVitality)} for each Vitality.`,
  Damage: `Each Strength adds ${n(c.strengthDamage)} damage.`,
  'Attack speed': `Each Agility speeds attacks by ${pct(c.agilityRate)}; never faster than every ${n(c.minimumIntervalMs / 1000)} s.`,
  Armor: `Each armor point blocks ${pct(c.armorReductionPerPoint)} of a hit, up to ${pct(c.maximumArmorReduction)}.`,
  Critical: `Base ${pct(c.criticalBase)}, plus ${pct(c.criticalPrecision)} for each Precision, up to ${pct(c.maximumCritical)}.`,
  'Critical damage': `A critical hit deals ${n(c.criticalDamage)} times the damage of a normal hit.`,
  Stamina: `Base ${n(r.staminaBase)}, plus ${n(r.staminaPerEndurance)} for each Endurance.`,
  Load: `Capacity is ${n(r.capacityBase)}, plus ${n(r.capacityPerEndurance)} for each Endurance.`,
};

export const attributeNumbers: Record<keyof Attributes, string> = {
  strength: `Each point adds ${n(c.strengthDamage)} damage.`,
  agility: `Each point speeds attacks by ${pct(c.agilityRate)} and lowers enemies’ chance to hit you by ${pct(c.hitDefenderAgility)}.`,
  vitality: `Each point adds ${n(r.healthPerVitality)} health.`,
  endurance: `Each point adds ${n(r.staminaPerEndurance)} stamina and ${n(r.capacityPerEndurance)} load capacity.`,
  precision: `Each point adds ${pct(c.hitPrecision)} to hit and ${pct(c.criticalPrecision)} to critical chance.`,
};

const { resources: r3, combat: c3, arenaResources: arena3 } = RULES_V3;
/** A stat's numbers line, or none (Aim, whose sentence carries its number). */
export type StatNumbers = Readonly<Record<StatLabel | 'Stamina' | 'Load', string | null>>;
const STAT_NUMBERS_V1: StatNumbers = { ...statNumbers, Aim: null };
/** Rules v3's numbers (the approved 2.0 mockup's words), from RULES_V3. */
const STAT_NUMBERS_V3: StatNumbers = {
  ...statNumbers,
  Health: `Expeditions and dungeons: base ${n(r3.healthBase)}, plus ${n(r3.healthPerVitality)} for each Vitality. Arena and tournaments: base ${n(arena3.healthBase)}, plus ${n(arena3.healthPerVitality)} for each Vitality.`,
  Aim: null,
  Critical: `Base ${pct(c3.criticalBase)}, plus ${pct(c3.criticalPrecision)} for each Precision, up to ${pct(c3.maximumCritical)}.`,
  'Critical damage': `A critical hit deals ${n(c3.criticalDamage)} times a normal hit, plus ${n(c3.criticalDamagePerPrecision)} for each Precision, up to ${n(c3.maximumCriticalDamage)} times.`,
};
/** Patch 2.0.3 (Arena class balance): rules v4's Arena health, 175 + 5.25 per Vitality, and Strength per second of a
 * weapon's swing in the Arena; the rest reads as v3's. */
const arena4 = RULES_V4.arenaResources;
const STAT_NUMBERS_V4: StatNumbers = {
  ...STAT_NUMBERS_V3,
  Health: `Expeditions and dungeons: base ${n(r3.healthBase)}, plus ${n(r3.healthPerVitality)} for each Vitality. Arena and tournaments: base ${n(arena4.healthBase)}, plus ${n(arena4.healthPerVitality)} for each Vitality.`,
  Damage: `Each Strength adds ${n(c3.strengthDamage)} damage. In the Arena and tournaments it adds ${n(c3.strengthDamage)} for each second your weapon takes to swing, so slow weapons hit harder.`,
};
/** The stats' numbers lines under the active rules: v4's, v3's, else those before 2.0 (`statNumbers`). */
export const statNumbersFor = (rules: Rules = RULES_V1): StatNumbers =>
  (isRulesV4(rules) ? STAT_NUMBERS_V4 : isRulesV3(rules) ? STAT_NUMBERS_V3 : STAT_NUMBERS_V1);

const ATTRIBUTE_NUMBERS_V3: Record<keyof Attributes, string> = {
  ...attributeNumbers,
  vitality: `Each point adds ${n(r3.healthPerVitality)} health, ${n(arena3.healthPerVitality)} in the Arena.`,
  precision: `Each point adds ${pct(c3.hitPrecision)} to hit, ${pct(c3.criticalPrecision)} to critical chance and ${n(c3.criticalDamagePerPrecision)} to critical damage.`,
};
const ATTRIBUTE_NUMBERS_V4: Record<keyof Attributes, string> = {
  ...ATTRIBUTE_NUMBERS_V3,
  vitality: `Each point adds ${n(r3.healthPerVitality)} health, ${n(arena4.healthPerVitality)} in the Arena.`,
  strength: `Each point adds ${n(c3.strengthDamage)} damage; in the Arena, ${n(c3.strengthDamage)} for each second of your weapon’s swing.`,
};
/** The attributes' numbers lines under the active rules. */
export const attributeNumbersFor = (rules: Rules = RULES_V1): Record<keyof Attributes, string> =>
  (isRulesV4(rules) ? ATTRIBUTE_NUMBERS_V4 : isRulesV3(rules) ? ATTRIBUTE_NUMBERS_V3 : attributeNumbers);
