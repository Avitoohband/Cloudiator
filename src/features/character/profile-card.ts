// The richer profile card's words (Task 11c; Patch A spec, "A richer profile card"; Avi approved the mockup, 2026-10-29). Pure: the
// card's sections lay these out. The stats are computed in the browser from the published build with the shared rules
// (`deriveStats`, `makeFighter` for an expedition, `criticalProbability`), so they are what a fight uses; nothing more is sent.
import type { Attributes, ClassId, EquipmentSlot } from '@contracts/commands';
import type { ItemRarity } from '@contracts/events';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { catalogItem } from '@domain/catalog';
import { criticalMultiplier, criticalProbability, makeFighter } from '@domain/combat';
import { isRulesV3, isRulesV4 } from '@domain/rules';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import type { BuildSnapshot, FighterSnapshot, Rules } from '@domain/types';
import { deriveStats } from '@domain/stats';
import type { ArenaRecord, PublicBuild } from '../../lib/api/reads';
import { calendarDays, dateText } from '../../lib/time-format';
import { GEAR_SLOTS, SLOT_LABELS } from '../inventory/gear';
import { itemName } from '../inventory/item-presentation';
import { classBonuses } from './class-bonus';
import { ATTRIBUTE_KEYS } from './creation-points';

/**
 * What a fight uses, from the published build: an expedition's (and dungeon's) numbers in `health`, `hit`, `intervalMs`, `armor` and
 * `blocks`, and the Arena's and tournaments' (renown gear counts 10% more) in the `arena…` ones; `criticalDamage` is the factor a critical
 * hit multiplies a hit by. Under rules v3 (2.0) the Arena has its own health, and each weapon its own damage, speed and guard there, and
 * `aim` is the weapon's Arena hit bonus (a share of hit chance; a renown weapon adds 1.25 points); before v3 `aim` is null and the Arena's
 * health and speed are the expedition's. `arenaShown` (2.0.9, R7) is false when the Arena projection refused the build: the `arena…`
 * figures are then the expedition's and `aim` is 0 (null before v3), so only the Arena lines hide.
 */
export type CardStats = { health: number; hit: number; intervalMs: number; armor: number; blocks: number; critical: number;
  efficiency: number; load: number; capacity: number; arenaHit: number; arenaArmor: number; arenaBlocks: number; criticalDamage: number;
  arenaHealth: number; arenaIntervalMs: number; aim: number | null; arenaShown: boolean };

/**
 * The rules the card words a build with: rules v3 (2.0) when the active rules are v3, else rules v1, as before 2.0 (v2's combat is v1's,
 * so every figure and sentence of a v1 or v2 world stays as it was).
 */
export const cardRules = (rules: Rules = RULES_V1): Rules => (isRulesV3(rules) ? rules : RULES_V1);

/** A published item in the shape the rules read: its published fields, and the rest as the rules need them (origin from its catalog id). */
const itemOf = (slot: EquipmentSlot, gear: PublicBuild['equipment'][EquipmentSlot]): ItemInstance | null => gear && {
  ...gear, id: `card-${slot}`, ownerId: 'card', quantity: 1, origin: gear.catalogId.endsWith(':renown') ? 'renown' : 'shop', binding: 'tradable', reservation: null,
};

/** The published build as `rules` read it (the snapshot `cardStats` and the practice fights derive from); rules v1 by default. */
export function cardSnapshot(classId: ClassId, build: PublicBuild, rules: Rules = RULES_V1): BuildSnapshot {
  const equipment = Object.fromEntries(GEAR_SLOTS.map(slot => [slot, itemOf(slot, build.equipment[slot])])) as Record<EquipmentSlot, ItemInstance | null>;
  return { rulesVersion: rules.version, classId, stance: build.stance, allocations: { ...build.allocations }, equipment };
}

/**
 * The build's stats as the card says them, under the active rules (`cardRules`: v3's when they are v3, else v1's); null when the rules
 * refuse the build (an unknown stance or class, a bad point). The Arena part has its own try (2.0.9, R7): when the Arena projection
 * refuses the build, the expedition's stats stay and `arenaShown` is false.
 */
export function cardStats(classId: ClassId, build: PublicBuild, active: Rules = RULES_V1): CardStats | null {
  const rules = cardRules(active);
  let snapshot: BuildSnapshot, trip: Omit<CardStats, 'arenaHit' | 'arenaArmor' | 'arenaBlocks' | 'arenaHealth' | 'arenaIntervalMs' | 'aim' | 'arenaShown'>;
  const combat = rules.combat;
  const hitOf = (of: FighterSnapshot) => Math.round(of.baseDamage * of.efficiency * rules.stances[build.stance].outgoing);
  const blocksOf = (of: FighterSnapshot) => Math.round(Math.min(combat.maximumArmorReduction, combat.armorReductionPerPoint * of.armor) * 100);
  try {
    snapshot = cardSnapshot(classId, build, rules);
    const derived = deriveStats(snapshot, rules);
    const fighter = makeFighter(snapshot, 'expedition', rules);
    trip = {
      health: fighter.maxHealth,
      hit: hitOf(fighter),
      intervalMs: fighter.attackIntervalMs,
      armor: fighter.armor,
      blocks: blocksOf(fighter),
      criticalDamage: criticalMultiplier(fighter.attributes.precision, rules),
      critical: criticalProbability(fighter.attributes.precision, rules),
      efficiency: fighter.efficiency,
      load: derived.load,
      capacity: derived.loadCapacity,
    };
  } catch {
    return null;
  }
  try {
    const arena = makeFighter(snapshot, 'arena', rules);
    return { ...trip, arenaHit: hitOf(arena), arenaArmor: arena.armor, arenaBlocks: blocksOf(arena), arenaHealth: arena.maxHealth,
      arenaIntervalMs: arena.attackIntervalMs, aim: isRulesV3(rules) ? arena.arenaHitBonus ?? 0 : null, arenaShown: true };
  } catch {
    return { ...trip, arenaHit: trip.hit, arenaArmor: trip.armor, arenaBlocks: trip.blocks, arenaHealth: trip.health,
      arenaIntervalMs: trip.intervalMs, aim: isRulesV3(rules) ? 0 : null, arenaShown: false };
  }
}

/**
 * The line under My gladiator's Stats heading under rules v3 (the approved 2.0 mockup): which weapon the numbers use, "With your Spear
 * (rare). The Arena line shows where the Arena differs."; without a weapon only its second sentence; null before v3.
 */
export function statsNote(build: PublicBuild, active: Rules = RULES_V1): string | null {
  if (!isRulesV3(active)) return null;
  const weapon = build.equipment.weapon;
  return `${weapon && catalogItem(weapon.catalogVersion, weapon.catalogId) ? `With your ${itemName(weapon)} (${weapon.rarity}). ` : ''}The Arena line shows where the Arena differs.`;
}

/**
 * A build (stance, points and worn item ids) in the public shape the card reads, with the pieces found in the owner's bag (a missing one
 * is an empty slot). Used for the active build (`ownBuild`) and for a draft in the planner.
 */
export function buildOf(owner: OwnerState, build: { stance: PublicBuild['stance']; allocations: Attributes; equipment: Record<EquipmentSlot, string | null> }): PublicBuild {
  const { stance, allocations, equipment } = build;
  const gear = (id: string | null) => {
    const item = owner.inventory.find(piece => piece.id === id);
    // A forge upgrade (2.0) goes with the item: rules v3 add its damage.
    return item ? { catalogId: item.catalogId, catalogVersion: item.catalogVersion, tier: item.tier, rarity: item.rarity, stats: item.stats,
      ...(item.upgrade ? { upgrade: item.upgrade } : {}) } : null;
  };
  return { stance, allocations: { ...allocations }, equipment: Object.fromEntries(GEAR_SLOTS.map(slot => [slot, gear(equipment[slot])])) as PublicBuild['equipment'] };
}

/** The owner's current build in the public shape the card reads (a worn piece is found in the bag; a missing one is an empty slot). */
export const ownBuild = (owner: OwnerState): PublicBuild => buildOf(owner, owner.currentBuild);

/** A number as the card writes it: at most `places` decimals, trailing zeros dropped (12.30 is "12.3", 20.50 is "20.5"). */
const decimals = (value: number, places: number) => String(Math.round(value * 10 ** places) / 10 ** places);

/** A factor as a percentage more ("1.5" is "50%", "1.1" is "10%"): the Arena's and a critical hit's bonuses are the rules' own. */
const morePercent = (factor: number) => `${Math.round((factor - 1) * 1000) / 10}%`;
const ARENA_MORE = morePercent(RULES_V1.shops.renownArenaMultiplier);

/** The help sentences of the stats before 2.0 (rules v1 and v2), unchanged. */
export const statHelp = {
  Health: 'Maximum health in combat. Vitality raises it.',
  Damage: `Damage from a normal hit before the target’s defenses. Weapon damage, Strength, stance, and gear overload affect it. A renown weapon deals ${ARENA_MORE} more in the Arena.`,
  'Attack speed': 'Time between attacks. Your weapon sets the base speed. Agility speeds up attacks, and gear overload slows them.',
  Armor: `Equipped armor reduces the damage you take from landed hits. Renown armor counts ${ARENA_MORE} more in the Arena.`,
  Critical: `Chance for a landed hit to be a critical hit, which deals ${morePercent(RULES_V1.combat.criticalDamage)} more damage. Precision raises it.`,
  'Critical damage': 'How much more a critical hit deals than a normal hit.',
} as const;

/** A stat's label: the six before 2.0 and, under rules v3, Aim (the weapon's aim in the Arena). */
export type StatLabel = keyof typeof statHelp | 'Aim';

/** A share as a percentage with at most two decimals ("0.0125" is "1.25%", "0.0005" is "0.05%"). */
const share = (value: number) => `${Math.round(value * 10_000) / 100}%`;
const AIM_MORE = share(RULES_V3.shops.renownHitBonus);

/**
 * The help sentences under rules v3 (2.0; the approved mockup, Task 9): Health names the Arena's own health, Critical and Critical damage
 * say that Precision raises them, Damage that each weapon has its own Arena damage and a renown weapon aims better, and Aim what it is.
 * Armor's renown bonus is unchanged in v3.
 */
const STAT_HELP_V3: Readonly<Record<StatLabel, string>> = {
  Health: 'Maximum health in combat. Vitality raises it. The Arena and tournaments use their own health.',
  Damage: `Damage from a normal hit before the target’s defenses. Weapon damage, Strength, stance, and gear overload affect it. In the Arena each weapon has its own damage, and a renown weapon aims ${AIM_MORE} better.`,
  'Attack speed': statHelp['Attack speed'],
  Armor: `Equipped armor reduces the damage you take from landed hits. Renown armor counts ${morePercent(RULES_V3.shops.renownArenaMultiplier)} more in the Arena.`,
  Aim: `Your weapon’s aim adds to your chance to hit in the Arena and tournaments. A renown weapon adds ${AIM_MORE} more.`,
  Critical: 'Chance for a landed hit to be a critical hit. Precision raises it.',
  'Critical damage': 'How much more a critical hit deals than a normal hit. Precision raises it, up to double.',
};
const STAT_HELP_V1: Readonly<Record<StatLabel, string>> = { ...statHelp, Aim: STAT_HELP_V3.Aim };

/** Patch 2.0.3 (Arena class balance): under rules v4 armor counts half in the Arena (`arenaArmorFactor`); the rest reads as v3's. */
const STAT_HELP_V4: Readonly<Record<StatLabel, string>> = {
  ...STAT_HELP_V3,
  Damage: STAT_HELP_V3.Damage.replace('has its own damage, and', 'has its own damage, Strength adds more to slow weapons, and'),
  Armor: `Equipped armor reduces the damage you take from landed hits. Armor counts half in the Arena and tournaments. Renown armor counts ${morePercent(RULES_V4.shops.renownArenaMultiplier)} more there.`,
};

/** The help sentence of each stat under the active rules: v4's (2.0.3), v3's (2.0), else the sentences before 2.0 (`statHelp`). */
export const statHelpFor = (rules: Rules = RULES_V1): Readonly<Record<StatLabel, string>> =>
  (isRulesV4(rules) ? STAT_HELP_V4 : isRulesV3(rules) ? STAT_HELP_V3 : STAT_HELP_V1);

export const attributeHelp: Record<keyof Attributes, string> = {
  strength: 'Increases damage per hit.',
  agility: 'Speeds up attacks and makes you harder to hit.',
  vitality: 'Increases maximum health.',
  endurance: 'Increases maximum stamina and how much gear you can wear before becoming overloaded.',
  precision: 'Raises your chances to hit and to land a critical hit.',
};
/** Under rules v3 (2.0) Precision also raises critical damage; the other attributes read as before. */
const ATTRIBUTE_HELP_V3: Record<keyof Attributes, string> = { ...attributeHelp,
  precision: 'Raises your chances to hit and to land a critical hit, and critical damage.' };
/** The attributes' help sentences under the active rules. */
export const attributeHelpFor = (rules: Rules = RULES_V1): Record<keyof Attributes, string> => (isRulesV3(rules) ? ATTRIBUTE_HELP_V3 : attributeHelp);

/** The Armor row's words for one context ("13 · blocks 26%"). */
const armorText = (armor: number, blocks: number) => `${decimals(armor, 1)} · blocks ${blocks}%`;

/** Seconds as the card writes them, half up to hundredths: 1005 ms is 1.01 s (1.005 × 100 in binary is 100.49…, which Math.round would take down). */
const seconds = (ms: number) => String(Math.round(ms / 10) / 100);

/** A stat row: label and value, and the Arena's line where the Arena differs. */
export type StatRow = [label: StatLabel, value: string] | [label: StatLabel, value: string, arena: string];

/**
 * The combat stats in profile order: label and value, and as a third element the Arena's line ("Arena 13.9 · blocks 28%") where it differs
 * from the expedition's figure (Patch 1.9 Task 13: renown gear counts 10% more there). A row that does not differ has two elements. Under
 * rules v3 (2.0, the approved mockup) Health and Attack speed may differ in the Arena too ("Arena 146", "Arena every 1.22 s"), Armor gains the
 * weapon's guard there ("None" · "Arena 15.6 · blocks 31%"), and an Aim row follows Armor: "—" and, when the weapon aims, "Arena +0.05% to hit".
 */
export function statRows(stats: CardStats): StatRow[] {
  const row = (label: StatLabel, value: string, arena: string, differs: boolean): StatRow => (differs ? [label, value, `Arena ${arena}`] : [label, value]);
  const armorValue = stats.armor > 0 ? armorText(stats.armor, stats.blocks) : 'None';
  const arenaArmor = stats.arenaArmor > 0 ? armorText(stats.arenaArmor, stats.arenaBlocks) : 'None';
  const [interval, arenaInterval] = [seconds(stats.intervalMs), seconds(stats.arenaIntervalMs)];
  return [
    row('Health', String(stats.health), String(stats.arenaHealth), stats.arenaHealth !== stats.health),
    // Avi, 2026-11-04: just the number, as Health is.
    row('Damage', String(stats.hit), String(stats.arenaHit), stats.arenaHit !== stats.hit),
    row('Attack speed', `every ${interval} s`, `every ${arenaInterval} s`, arenaInterval !== interval),
    row('Armor', armorValue, arenaArmor, arenaArmor !== armorValue),
    ...(stats.aim === null ? [] : [row('Aim', '—', `+${share(stats.aim)} to hit`, stats.aim > 0)]),
    ['Critical', `${Math.round(stats.critical * 100)}% of hits`],
    ['Critical damage', `+${morePercent(stats.criticalDamage)}`],
  ];
}

/**
 * The tooltip lines that say what each context gives (My gladiator's Damage and Armor), only where the figures differ:
 * "Expeditions and dungeons · 13 armor · blocks 26%" and "Arena and tournaments · 13.9 armor · blocks 28%".
 */
export function contextLines(stats: CardStats): Partial<Record<StatLabel, string[]>> {
  const lines: Partial<Record<StatLabel, string[]>> = {};
  if (stats.arenaHit !== stats.hit) lines.Damage = [`Expeditions and dungeons · ${stats.hit}`, `Arena and tournaments · ${stats.arenaHit}`];
  const [expedition, arena] = [stats.armor, stats.arenaArmor].map((armor, i) => `${decimals(armor, 1)} armor · blocks ${i ? stats.arenaBlocks : stats.blocks}%`);
  if (stats.armor > 0 && expedition !== arena) lines.Armor = [`Expeditions and dungeons · ${expedition}`, `Arena and tournaments · ${arena}`];
  return lines;
}

/** The line under the stats when the gear outweighs the load capacity, or null. */
export function overloadLine(stats: CardStats): string | null {
  if (stats.load <= stats.capacity) return null;
  return `Overloaded: load ${decimals(stats.load, 2)} of ${decimals(stats.capacity, 2)}, fighting at ${Math.round(stats.efficiency * 100)}%`;
}

const title = (value: string) => value[0].toUpperCase() + value.slice(1);

/** The five attributes in order: the build's points, the class's bonus ("+5%") and the bar's width (points over the largest, at least 1). */
export function attributeRows(classId: ClassId, allocations: Attributes): { attribute: keyof Attributes; label: string; points: number; bonus: string | null; width: number }[] {
  const bonuses = new Map(classBonuses(classId).map(bonus => [bonus.attribute, `+${bonus.percent}%`]));
  const largest = Math.max(1, ...ATTRIBUTE_KEYS.map(key => allocations[key]));
  return ATTRIBUTE_KEYS.map(attribute => ({ attribute, label: title(attribute), points: allocations[attribute], bonus: bonuses.get(attribute) ?? null,
    width: allocations[attribute] / largest }));
}

/** The build's points in all (the eyebrow's "{n} POINTS"). */
export const pointsTotal = (allocations: Attributes): number => ATTRIBUTE_KEYS.reduce((sum, key) => sum + allocations[key], 0);

/** One slot of the Gear section: a worn item's name and " · Level 5 · uncommon", or the note of an empty slot. */
export type GearRow = { slot: EquipmentSlot; label: string; name: string | null; detail: string | null; rarity: ItemRarity | null;
  note: 'Empty' | 'Two-handed weapon' | null };

/** The five slots in the Inventory's words; null when nothing is worn ("Nothing worn yet."). */
export function gearRows(build: PublicBuild): GearRow[] | null {
  if (GEAR_SLOTS.every(slot => build.equipment[slot] === null)) return null;
  const weapon = build.equipment.weapon;
  const twoHanded = weapon !== null && catalogItem(weapon.catalogVersion, weapon.catalogId)?.hands === 2;
  return GEAR_SLOTS.map(slot => {
    const item = build.equipment[slot];
    if (!item) return { slot, label: SLOT_LABELS[slot], name: null, detail: null, rarity: null, note: slot === 'offHand' && twoHanded ? 'Two-handed weapon' : 'Empty' };
    return { slot, label: SLOT_LABELS[slot], name: catalogItem(item.catalogVersion, item.catalogId) ? itemName(item) : 'Unknown item', detail: ` · Level ${item.tier} · ${item.rarity}`,
      rarity: item.rarity, note: null };
  });
}

/** A record of bouts: "9–5", or "No bouts yet". */
export const recordText = (record: ArenaRecord): string => (record.wins + record.losses === 0 ? 'No bouts yet' : `${record.wins}–${record.losses}`);

/** "In camp since": the day the gladiator was made and the whole days since, in the viewer's zone ("2 Oct · 8 days", "today", "1 day"). */
export function sinceText(joinedAtMs: number, nowMs: number, timeZone?: string): string {
  const date = dateText(joinedAtMs, nowMs, timeZone), days = calendarDays(joinedAtMs, nowMs, timeZone);
  if (!date || days === null) return '';
  return `${date} · ${days <= 0 ? 'today' : days === 1 ? '1 day' : `${days} days`}`;
}

// ---- Patch 1.9 Task 23c: Compare stats with mine ----------------------------------------------------------------------------------------
// Both sides go through the same `cardStats` and `statRows` (yours from `ownBuild(owner)`), so every figure is the one each card shows; nothing
// new is read or sent. The marks sit on YOUR cell: the arrow says better or worse, the number is your value minus theirs.

/** One side of a comparison: the gladiator's name and level, and the class and published build the card computes from. */
export type CompareSide = { name: string; level: number; classId: ClassId; build: PublicBuild };
/** A mark on your cell: better or worse for you, `same`, or a neutral difference (Level) that is context, not a better stat. */
export type CompareMark = { tone: 'better' | 'worse' | 'same' | 'neutral'; text: string; label: string | null };
export type CompareRow = { label: string; hint: StatLabel | null; you: string; them: string; youArena: string | null; themArena: string | null; mark: CompareMark | null };
export type CompareAttribute = { label: string; attribute: keyof Attributes; you: number; them: number; mark: CompareMark | null };
export type Comparison = { youStance: string; themStance: string; rows: CompareRow[]; attributes: CompareAttribute[]; youPoints: number; themPoints: number; overloads: string[] };

/**
 * The mark for `you` against `them` rounded to `places` decimals: `better` says which direction is better for you (`high`, `low`, or null for
 * a neutral row). Equal values say "same" (nothing on a neutral row). The difference is your value minus theirs, with a real minus sign.
 */
export function compareMark(you: number, them: number, better: 'high' | 'low' | null, places: number, unit: string): CompareMark | null {
  const diff = Math.round((you - them) * 10 ** places) / 10 ** places;
  if (diff === 0) return better ? { tone: 'same', text: 'same', label: 'same' } : null;
  // Seconds keep their hundredths ("0.20 s", as the cells say them); every other figure drops trailing zeros (an Armor difference of 9 is "9").
  const size = unit.trim() === 's' ? Math.abs(diff).toFixed(places) : decimals(Math.abs(diff), places);
  const text = `${diff > 0 ? '+' : '−'}${size}${unit}`;
  if (!better) return { tone: 'neutral', text: `(${text})`, label: null };
  const good = better === 'high' ? diff > 0 : diff < 0;
  return { tone: good ? 'better' : 'worse', text: `${good ? '▲' : '▼'} ${text}`,
    label: `${good ? 'better' : 'worse'} by ${decimals(Math.abs(diff), 2)}${unit.trim() === 's' ? ' seconds' : ''}` };
}

const STAT_MARKS: Record<StatLabel, { value(stats: CardStats): number; better: 'high' | 'low'; places: number; unit: string }> = {
  Health: { value: stats => stats.health, better: 'high', places: 0, unit: '' },
  Damage: { value: stats => stats.hit, better: 'high', places: 0, unit: '' },
  // The card's own hundredths of a second, so the difference is of the numbers the two cells show.
  'Attack speed': { value: stats => Math.round(stats.intervalMs / 10) / 100, better: 'low', places: 2, unit: ' s' },
  Armor: { value: stats => stats.armor, better: 'high', places: 1, unit: '' },
  // Rules v3: the Arena's aim, in points of hit chance as its line writes them.
  Aim: { value: stats => Math.round((stats.aim ?? 0) * 10_000) / 100, better: 'high', places: 2, unit: '%' },
  Critical: { value: stats => Math.round(stats.critical * 100), better: 'high', places: 0, unit: '%' },
  'Critical damage': { value: stats => Math.round((stats.criticalDamage - 1) * 1000) / 10, better: 'high', places: 0, unit: '%' },
};

/** "Aster is overloaded: load 9 of 8, fighting at 90%", or null when the side carries within its capacity. */
const overloadOf = (name: string, stats: CardStats): string | null => overloadLine(stats)?.replace(/^Overloaded/, `${name} is overloaded`) ?? null;

/**
 * Your gladiator against another's under the active rules: the table's rows with your marks, the attribute rows, and an overload sentence
 * per overloaded side; null when the rules refuse either build.
 */
export function compareStats(you: CompareSide, them: CompareSide, rules: Rules = RULES_V1): Comparison | null {
  const yours = cardStats(you.classId, you.build, rules), theirs = cardStats(them.classId, them.build, rules);
  if (!yours || !theirs) return null;
  const yourRows = statRows(yours), theirRows = statRows(theirs);
  const rows: CompareRow[] = [{ label: 'Level', hint: null, you: String(you.level), them: String(them.level), youArena: null, themArena: null,
    mark: compareMark(you.level, them.level, null, 0, '') }];
  if (you.build.stance !== them.build.stance) rows.push({ label: 'Stance', hint: null, you: title(you.build.stance), them: title(them.build.stance), youArena: null, themArena: null, mark: null });
  yourRows.forEach(([label, value, arena], index) => {
    const [, other, otherArena] = theirRows[index];
    const { value: figure, better, places, unit } = STAT_MARKS[label];
    rows.push({ label, hint: label, you: value, them: other, youArena: arena ?? null, themArena: otherArena ?? null,
      mark: compareMark(figure(yours), figure(theirs), better, places, unit) });
  });
  const attributes = ATTRIBUTE_KEYS.map(attribute => ({ attribute, label: title(attribute), you: you.build.allocations[attribute], them: them.build.allocations[attribute],
    mark: compareMark(you.build.allocations[attribute], them.build.allocations[attribute], 'high', 0, '') }));
  return { youStance: title(you.build.stance), themStance: title(them.build.stance), rows, attributes,
    youPoints: pointsTotal(you.build.allocations), themPoints: pointsTotal(them.build.allocations),
    overloads: [overloadOf(you.name, yours), overloadOf(them.name, theirs)].filter((line): line is string => line !== null) };
}
