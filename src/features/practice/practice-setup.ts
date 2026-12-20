// The practice dialog's edits and words (Patch 1.9 Task 18; additions spec section 3, the approved mockup's `dialogHTML`). Pure: every edit
// returns a new setup the dialog can always show. Any change but the level makes the dummy Custom; the level re-makes a preset at the new
// level (its points, gear and highest gear level) and keeps Custom's points, so a lower level can leave a Custom dummy with too many points,
// which the dialog says ("24 points too many for level 4") and will not fight (Review Focus 3).
import type { Attributes, Stance } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { isRulesV3, isRulesV4 } from '@domain/rules';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import type { Rules } from '@domain/types';
import {
  DUMMY_PRESETS, GEAR_LEVELS, PRACTICE_MAX_LEVEL, dummyLoad, dummyPoints, maxGearLevel, pointsLeft, presetSetup, regear, withLevel, type DummyPreset, type DummySetup,
  type DummySlot, type GearLevel, type PracticeContext,
  type comparisonRows,
} from './practice';

export const PRESET_ORDER: readonly DummyPreset[] = ['balanced', 'tank', 'glass-cannon', 'custom'];
export const presetLabel = (preset: DummyPreset): string => (preset === 'custom' ? 'Custom' : DUMMY_PRESETS[preset].label);
export const ATTRIBUTE_ORDER: readonly (keyof Attributes)[] = ['strength', 'agility', 'vitality', 'endurance', 'precision'];
export const STANCE_ORDER: readonly Stance[] = ['offensive', 'balanced', 'defensive'];
export const DUMMY_SLOTS: readonly DummySlot[] = ['weapon', 'offHand', 'head', 'body', 'feet'];
export const SLOT_NAMES: Record<DummySlot, string> = { weapon: 'Weapon', offHand: 'Off hand', head: 'Head', body: 'Body', feet: 'Feet' };
/** The most points one attribute takes: the top level's whole total (a Custom dummy may go over its own level's, and is told so). */
export const MOST_POINTS = dummyPoints(PRACTICE_MAX_LEVEL);

/** The catalog's shop pieces for each slot, in catalog order: "Spear (two hands)" for a weapon that takes both. */
export const GEAR_CHOICES: Record<DummySlot, { id: string; label: string }[]> = (() => {
  const choices: Record<DummySlot, { id: string; label: string }[]> = { weapon: [], offHand: [], head: [], body: [], feet: [] };
  for (const item of Object.values(CATALOG_V1.items)) {
    if (item.tier !== 1 || item.rarity !== 'common' || item.moneyPrice === null) continue;
    choices[item.slot as DummySlot]?.push({ id: item.templateId, label: item.hands === 2 ? `${item.name} (two hands)` : item.name });
  }
  return choices;
})();

/** The pieces a gear level offers for each slot (2.0.4): levels 1 to 10 the shop's, levels 15 to 30 that level's adventure gear (all common). */
export function gearChoices(gearLevel: GearLevel): Record<DummySlot, { id: string; label: string }[]> {
  if (gearLevel < 15) return GEAR_CHOICES;
  const choices: Record<DummySlot, { id: string; label: string }[]> = { weapon: [], offHand: [], head: [], body: [], feet: [] };
  for (const item of Object.values(CATALOG_V2.items)) {
    if (item.tier !== gearLevel || item.rarity !== 'common') continue;
    choices[item.slot as DummySlot]?.push({ id: item.templateId, label: item.hands === 2 ? `${item.name} (two hands)` : item.name });
  }
  return choices;
}

/** The gear levels a dummy of this level can wear: 1, then 5 and 10 from those levels, and under rules v3 and up 15 to 30 from theirs. */
export const gearLevels = (level: number, rules?: Rules): GearLevel[] => GEAR_LEVELS.filter(tier => tier <= maxGearLevel(level, rules));

const custom = (setup: DummySetup, change: Partial<DummySetup>): DummySetup => ({ ...setup, ...change, preset: 'custom' });

/** A preset at the setup's level; Custom keeps the setup as it is, named Custom. */
export const withPreset = (setup: DummySetup, preset: DummyPreset): DummySetup =>
  (preset === 'custom' ? custom(setup, {}) : presetSetup(preset, setup.level));
/** The level stepper: a preset is re-made at the new level; Custom keeps its points (`withLevel` drops its gear level to the highest allowed). */
export function changeLevel(setup: DummySetup, level: number): DummySetup {
  if (!Number.isFinite(level)) return setup;
  return setup.preset === 'custom' ? withLevel(setup, level) : presetSetup(setup.preset, level);
}
/** One point more or less, or five (a step that would pass a bound stops at it): never below 0, never above the top level's total. */
export function withPoint(setup: DummySetup, attribute: keyof Attributes, delta: 1 | -1 | 5 | -5): DummySetup {
  const value = Math.min(MOST_POINTS, Math.max(0, setup.allocations[attribute] + delta));
  return custom(setup, { allocations: { ...setup.allocations, [attribute]: value } });
}
export const withStance = (setup: DummySetup, stance: Stance): DummySetup => custom(setup, { stance });
export const withGear = (setup: DummySetup, slot: DummySlot, template: string | null): DummySetup =>
  custom(setup, { gear: { ...setup.gear, [slot]: template } });
/** A gear level the dummy's level allows (another is ignored); each slot keeps its kind of piece where the new level has one. */
export const withGearLevel = (setup: DummySetup, gearLevel: GearLevel, rules?: Rules): DummySetup =>
  (gearLevels(setup.level, rules).includes(gearLevel) ? custom(setup, { gearLevel, gear: regear(setup.gear, setup.gearLevel, gearLevel) }) : setup);

/** Whether the dummy can fight: no more points than its level allows. */
export const fightable = (setup: DummySetup): boolean => pointsLeft(setup) >= 0;

/** "Points left: 0 of 14", or "24 points too many for level 4". */
export function pointsText(setup: DummySetup): { text: string; over: boolean } {
  const left = pointsLeft(setup);
  if (left >= 0) return { text: `Points left: ${left} of ${dummyPoints(setup.level)}`, over: false };
  return { text: `${-left} ${left === -1 ? 'point' : 'points'} too many for level ${setup.level}`, over: true };
}

/** What the level gives, under the Level and Stance. */
export function pointsHelp(level: number, rules?: Rules): string {
  const { trainingCapBase, trainingCapPerLevel } = RULES_V2.progression;
  return `${dummyPoints(level)} attribute points: the most a level ${level} gladiator can have from Training (${trainingCapBase} + ${trainingCapPerLevel} per level). `
    + (rules && isRulesV3(rules) ? 'Levels 5 and 10 open better shop gear; levels 15 to 30 open adventure gear.' : 'Levels 5 and 10 open better gear.');
}

/** The preview's line under "Training dummy". */
export const dummySubline = (setup: DummySetup): string => `Level ${setup.level} · no class bonus · ${setup.stance} stance`;

/** The phone preview's numbers, from the comparison's dummy column. */
export function summaryLine(rows: ReturnType<typeof comparisonRows>): string {
  const of = (label: string) => rows.find(row => row[0] === label)?.[2] ?? '';
  return `Health ${of('Health')} · Damage ${of('Damage')} · every ${of('Attack speed')} · blocks ${of('Armor blocks')} · Critical ${of('Critical')}`;
}

/** The mockup's overload line, or null when the dummy carries no more than it can. */
export function overloadText(setup: DummySetup, rules: Rules = RULES_V1): string | null {
  const { load, capacity, efficiency } = dummyLoad(setup, rules);
  if (load <= capacity) return null;
  const decimals = (value: number) => String(Math.round(value * 100) / 100);
  return `Overloaded: load ${decimals(load)} of ${decimals(capacity)}, fighting at ${Math.round(efficiency * 100)}%.`;
}

const classWord = (classId: string) => classId.charAt(0).toUpperCase() + classId.slice(1);
/**
 * The footer: who fights the dummy and under which rules (a phone's is short). Under rules v3 (2.0) renown armor still counts 10% more in
 * the Arena, and a renown weapon aims better instead of dealing more. With `tried` (2.0.4 part 3 Task 12: opened from Plan a build's Try
 * other points) the points being tried fight, and that line takes the current build's place (on a phone it is the whole footer).
 */
export function footerText(owner: Pick<OwnerState, 'currentBuild' | 'progression'>, compact: boolean, rules: Rules = RULES_V1, context: PracticeContext = 'arena',
  tried = false): string {
  const triedLine = `You fight with the points you are trying (${classWord(owner.currentBuild.classId)}, level ${owner.progression.level}), not saved.`;
  if (compact) return tried ? triedLine : `Your current build, ${context === 'adventure' ? 'Adventure' : 'Arena'} rules.`;
  const who = tried ? triedLine : `You fight with your current build (${classWord(owner.currentBuild.classId)}, level ${owner.progression.level}).`;
  if (context === 'adventure') return `${who} Adventure rules: gear and points count in full, as on expeditions and in dungeons.`;
  if (isRulesV3(rules)) {
    const armor = Math.round((RULES_V3.shops.renownArenaMultiplier - 1) * 100), aim = Math.round(RULES_V3.shops.renownHitBonus * 10_000) / 100;
    // Patch 2.0.3 (rules v4): armor counts half in the Arena, and Strength counts per second of a weapon's swing.
    const v4 = isRulesV4(rules) ? 'armor counts half, slow weapons get more from Strength, ' : '';
    return `${who} Arena rules: ${v4}renown armor counts ${armor}% more, and a renown weapon aims ${aim}% better.`;
  }
  const more = Math.round((RULES_V1.shops.renownArenaMultiplier - 1) * 100);
  return `${who} Arena rules: renown gear counts ${more}% more.`;
}
