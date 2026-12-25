// How each attribute and stat number adds up, and what it changes now (2.0.9 part 1, spec "Full help on attributes and stats"; the
// approved mockup's stat tooltips and its stats-numbers.mjs). Pure, and built only from the game's own functions and rules: `deriveStats`,
// `makeFighter`, `arenaWeaponProfile`, `arenaTier10Item`, `forgeDamage` / `forgedDamage`, `criticalProbability`, `criticalMultiplier`,
// `hitProbability`, `potionFor`, the stances, the class multipliers, `rules.combat` and `rules.resources`; no number is typed here. Each
// total is the one `cardStats` gives (the number the card shows beside the name), and the rows above it add up or multiply to it, the
// multipliers in the order the game applies them (Damage: the Arena class ×, the load efficiency, then the stance, as makeFighter and
// cardStats multiply). The Arena part has its own try: when the Arena projection refuses a build, only the Arena groups go (`arena` false).
// Titles give no stats (a title is a name and a rule, with no numbers), so a worn title changes nothing here; hard mode changes foes,
// not these numbers, and nothing here reads it.
import type { Attributes, ClassId } from '@contracts/commands';
import type { ItemInstance } from '@contracts/reads';
import { arenaTier10Item, arenaWeaponProfile, type ArenaWeaponProfile } from '@domain/arena-weapons';
import { catalogItem } from '@domain/catalog';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { criticalMultiplier, criticalProbability, hitProbability, makeFighter } from '@domain/combat';
import { forgeDamage, forgedDamage, upgradeOf } from '@domain/forge';
import { DEFAULT_HEALTH_POTION_BELOW, isPotion, potionFor } from '@domain/potions';
import { prorateArenaAllocation } from '@domain/progression';
import { isRulesV3, isRulesV4 } from '@domain/rules';
import { deriveStats } from '@domain/stats';
import type { BuildSnapshot, CatalogItem, DerivedStats, FighterSnapshot, Rules } from '@domain/types';
import type { PublicBuild } from '../../lib/api/reads';
import { GEAR_SLOTS } from '../inventory/gear';
import { arenaWeaponLines, itemName, itemStatLines, type PresentedItem } from '../inventory/item-presentation';
import { ATTRIBUTE_KEYS } from './creation-points';
import { cardRules, cardSnapshot, cardStats, type CardStats } from './profile-card';

/** What a tooltip explains: an attribute, or one of the stats My gladiator, the profile card and the planner show. */
export type TipKey = keyof Attributes | 'health' | 'damage' | 'interval' | 'armor' | 'aim' | 'critical' | 'criticalDamage' | 'stamina' | 'load';
export type TipRow = { label: string; value: string };
/** "How it adds up" (the parts, then `total`), "What it changes now" (no total), and "Arena and tournaments" where the Arena differs. */
export type TipGroup = { title: 'How it adds up' | 'What it changes now' | 'Arena and tournaments' | 'One more point'; rows: TipRow[]; total: TipRow | null };
/**
 * One tooltip: `heading` is the name ("Damage"), `line` what it does, then its groups and the notes that are true for this gladiator.
 * `total` is the figure the card holds beside the name (`cardStats`: Damage 46, Attack speed 855 ms, Critical 0.0395); `exact` the same
 * figure before the game rounds it (Damage 45.7125); `arenaTotal` the Arena's figure, or null when it has none or the Arena part failed.
 */
export type StatTip = { key: TipKey; heading: string; line: string; groups: TipGroup[]; notes: string[]; total: number; exact: number; arenaTotal: number | null };

// ---- words and figures ------------------------------------------------------------------------------------------------------------------

/** A number with at most `places` decimals, trailing zeros dropped (never "-0"). */
const num = (value: number, places = 2) => String(Math.round(value * 10 ** places) / 10 ** places + 0);
/** A share as a percentage ("0.0395" is "3.95%"). */
const pct = (share: number, places = 2) => `${num(share * 100, places)}%`;
/** A rounded figure with the exact one in brackets when they read differently ("46 (45.71)"). */
const exactly = (shown: string, exact: string) => (shown === exact ? shown : `${shown} (${exact})`);
const signed = (value: number) => (value < 0 ? `−${num(-value)}` : `+${num(value)}`);
const title = (value: string) => value[0].toUpperCase() + value.slice(1);
/** Seconds as the card writes them (`statRows`): half up to hundredths of the game's whole milliseconds. */
const cardSeconds = (ms: number) => String(Math.round(ms / 10) / 100);
/** A factor a row multiplies or divides by ("× 1.15", "÷ 1.17"). */
const factor = (value: number, places = 3) => num(value, places);
const cents = (value: number) => Math.round(value * 100) / 100;

const ATTRIBUTE_LINES: Readonly<Record<keyof Attributes, string>> = {
  strength: 'Hits harder: every point adds damage.',
  agility: 'Attacks faster, and enemies hit you less often.',
  vitality: 'More health.',
  endurance: 'More stamina, and you can carry more gear.',
  precision: 'Hits more often and lands more critical hits.',
};
type StatKey = Exclude<TipKey, keyof Attributes>;
const HEADINGS: Readonly<Record<StatKey, string>> = { health: 'Health', damage: 'Damage', interval: 'Attack speed', armor: 'Armor', aim: 'Aim',
  critical: 'Critical', criticalDamage: 'Critical damage', stamina: 'Max stamina', load: 'Load' };
const LOAD_LINE = 'The weight of what you wear. Over the limit you hit softer and slower.';
const armorLine = (rules: Rules) =>
  `Blocks part of every hit: ${pct(rules.combat.armorReductionPerPoint)} for each point, at most ${pct(rules.combat.maximumArmorReduction)}.`;
const STAT_LINES: Readonly<Record<StatKey, (rules: Rules) => string>> = {
  health: () => 'How much damage you can take before you fall.',
  damage: () => 'A normal hit, before the target’s armor.',
  interval: () => 'How often you swing.',
  armor: armorLine,
  aim: () => 'Your chance to hit. It depends on the target, so the stat shows —.',
  critical: () => 'The share of hits that land as critical hits.',
  criticalDamage: () => 'How much harder a critical hit lands.',
  stamina: () => 'Activities cost stamina; it comes back with rest.',
  load: () => LOAD_LINE,
};

/** Whether any piece in the game (every catalog version) gives the attribute. */
const GEAR_GIVES: Readonly<Record<keyof Attributes, boolean>> = Object.fromEntries(ATTRIBUTE_KEYS.map(key =>
  [key, Object.values(CATALOG_V2.items).some(item => item.stats.attributes[key] !== 0)])) as Record<keyof Attributes, boolean>;

type Item = BuildSnapshot['equipment']['weapon'] & object;
/** An item's catalog name without its forge suffix ("Sword", "Round shield"). */
const nameOf = (item: Pick<ItemInstance, 'catalogId' | 'catalogVersion' | 'upgrade'>) => itemName({ catalogId: item.catalogId, catalogVersion: item.catalogVersion });
/** "rare", or "renown" for a renown piece (its rarity is common). */
const kindOf = (item: Pick<ItemInstance, 'catalogId' | 'rarity'>) => (item.catalogId.endsWith(':renown') ? 'renown' : item.rarity);
/** The item without its forge upgrade (what its own rolls give). */
const withoutUpgrade = <T extends object>(item: T): T => Object.fromEntries(Object.entries(item).filter(([field]) => field !== 'upgrade')) as T;

// ---- the build, as a trip and as the Arena read it ----------------------------------------------------------------------------------------

type Side = { snapshot: BuildSnapshot; derived: DerivedStats; fighter: FighterSnapshot; profile: ArenaWeaponProfile | undefined };

const tripSide = (snapshot: BuildSnapshot, rules: Rules): Side =>
  ({ snapshot, derived: deriveStats(snapshot, rules), fighter: makeFighter(snapshot, 'expedition', rules), profile: undefined });

/**
 * The Arena's side: `makeFighter`'s Arena fighter, and the build as it reads it there (rules v4: points above the full allocation
 * prorated, every v2 piece as its level 10 counterpart, by the domain's own `prorateArenaAllocation` and `arenaTier10Item`), with the
 * weapon's Arena profile (rules v3 on). Throws whatever the Arena projection throws.
 */
function arenaSide(snapshot: BuildSnapshot, rules: Rules): Side {
  const fighter = makeFighter(snapshot, 'arena', rules);
  const projected: BuildSnapshot = isRulesV4(rules) ? {
    ...snapshot, allocations: prorateArenaAllocation(snapshot.allocations, rules.progressionPolicy.arenaFullAllocation),
    equipment: Object.fromEntries(Object.entries(snapshot.equipment).map(([slot, item]) => [slot, item && arenaTier10Item(item)])) as BuildSnapshot['equipment'],
  } : snapshot;
  const weapon = projected.equipment.weapon;
  return { snapshot: projected, derived: deriveStats(projected, rules), fighter, profile: isRulesV3(rules) && weapon ? arenaWeaponProfile(weapon, rules) : undefined };
}

type Ctx = { rules: Rules; classId: ClassId; build: PublicBuild; stats: CardStats; trip: Side; arena: Side | null; own: boolean };

const worn = (side: Side) => GEAR_SLOTS.flatMap(slot => (side.snapshot.equipment[slot] ? [{ slot, item: side.snapshot.equipment[slot] as Item }] : []));

/** The load factor's row: "Load 24 of 40, not overloaded" × 1 on Damage, "Load 29 of 20: slower" ÷ 0.775 on Attack speed. */
function efficiencyRow(derived: DerivedStats, use: 'damage' | 'interval'): TipRow {
  const over = derived.overload > 0;
  const load = `Load ${num(derived.load)} of ${num(derived.loadCapacity)}`;
  return use === 'damage'
    ? { label: `${load}, ${over ? 'overloaded' : 'not overloaded'}`, value: `× ${factor(derived.efficiency)}` }
    : { label: `${load}: ${over ? 'slower' : 'no slowdown'}`, value: `÷ ${factor(derived.efficiency)}` };
}

// ---- stats ---------------------------------------------------------------------------------------------------------------------------------

type Breakdown = { rows: TipRow[]; exact: number; text: (total: number) => string };

function healthOf(side: Side, ctx: Ctx, arena: boolean): Breakdown {
  const { rules } = ctx;
  const own = arena && isRulesV3(rules) ? rules.arenaResources : rules.resources;
  const vitality = side.fighter.attributes.vitality;
  const exact = own.healthBase + own.healthPerVitality * vitality;
  return { rows: [{ label: 'Base', value: num(own.healthBase) }, { label: `Vitality ${num(vitality)} × ${num(own.healthPerVitality)}`, value: `+${num(own.healthPerVitality * vitality)}` }],
    exact, text: total => exactly(String(total), num(exact)) };
}

function damageOf(side: Side, ctx: Ctx, arena: boolean): Breakdown {
  const { rules, build, classId } = ctx;
  const c = rules.combat;
  const weapon = ctx.trip.snapshot.equipment.weapon;
  const rows: TipRow[] = [];
  if (weapon && arena && side.profile && isRulesV3(rules)) {
    // The weapon's own Arena damage (rarity, rolls and forge upgrade kept): the profile without the upgrade, then the upgrade.
    const plain = arenaWeaponProfile(withoutUpgrade(side.snapshot.equipment.weapon!), rules).damage;
    const forge = (Math.round(side.profile.damage * 100) - Math.round(plain * 100)) / 100;
    rows.push({ label: `${nameOf(weapon)} at Arena strength (${kindOf(weapon)})`, value: num(plain) });
    if (forge !== 0) rows.push({ label: `Forge upgrades +${upgradeOf(weapon)}`, value: `+${num(forge)}` });
  } else if (weapon) {
    const forge = forgeDamage(weapon, rules);
    rows.push({ label: `${nameOf(weapon)} (${kindOf(weapon)})`, value: num(weapon.stats.damage) });
    if (forge !== 0) rows.push({ label: `Forge upgrades +${upgradeOf(weapon)}`, value: `+${num(forge)}` });
  } else {
    rows.push({ label: 'No weapon', value: num(c.unarmedDamage) });
  }
  if (arena && side.derived.arenaWeaponMultiplier !== 1) rows.push({ label: 'Renown weapon in the Arena', value: `× ${factor(side.derived.arenaWeaponMultiplier)}` });
  const strength = side.fighter.attributes.strength;
  const perSecond = arena && isRulesV4(rules);
  // In the v4 Arena Strength adds its damage for each second of the weapon's own swing (makeFighter's `swing`).
  const swingMs = side.profile?.intervalMs ?? side.derived.weaponIntervalMs;
  rows.push(perSecond
    ? { label: `Strength ${num(strength)} × ${num(c.strengthDamage)} × ${num(swingMs / 1000, 3)} s swing`, value: `+${num(strength * c.strengthDamage * swingMs / 1000)}` }
    : { label: `Strength ${num(strength)} × ${num(c.strengthDamage)}`, value: `+${num(strength * c.strengthDamage)}` });
  const classDamage = perSecond && isRulesV4(rules) ? rules.arenaClassDamage[classId] ?? 1 : 1;
  if (classDamage !== 1) rows.push({ label: `${title(classId)} in the Arena`, value: `× ${factor(classDamage)}` });
  // The game multiplies the load efficiency first, then the stance (makeFighter's baseDamage × efficiency, then cardStats' × outgoing).
  const outgoing = rules.stances[build.stance].outgoing;
  rows.push(efficiencyRow(side.derived, 'damage'), { label: `${title(build.stance)} stance`, value: `× ${factor(outgoing)}` });
  const exact = side.fighter.baseDamage * side.fighter.efficiency * outgoing;
  return { rows, exact, text: total => exactly(String(total), num(exact)) };
}

function intervalOf(side: Side, ctx: Ctx, arena: boolean): Breakdown {
  const c = ctx.rules.combat;
  const weapon = ctx.trip.snapshot.equipment.weapon;
  const ms = side.profile?.intervalMs ?? side.derived.weaponIntervalMs;
  const agility = side.fighter.attributes.agility;
  const speed = 1 + c.agilityRate * agility;
  const raw = ms / (speed * side.derived.efficiency);
  const rows: TipRow[] = [
    { label: weapon ? `${nameOf(weapon)} ${arena && side.profile ? 'in the Arena swings' : 'swings'} every` : 'With no weapon you swing every', value: `${num(ms / 1000, 3)} s` },
    { label: `Agility ${num(agility)}: ${num(c.agilityRate * agility * 100)}% faster`, value: `÷ ${factor(speed, 4)}` },
    efficiencyRow(side.derived, 'interval'),
  ];
  if (raw < c.minimumIntervalMs) rows.push({ label: 'Never faster than', value: `${num(c.minimumIntervalMs / 1000, 3)} s` });
  // The card's hundredths of a second, and the game's whole milliseconds in brackets where they read differently ("every 0.86 s (0.855 s)").
  const text = (total: number) => { const [shown, fine] = [cardSeconds(total), num(total / 1000, 3)]; return `every ${shown} s${shown === fine ? '' : ` (${fine} s)`}`; };
  return { rows, exact: Math.max(c.minimumIntervalMs, raw), text };
}

/** The Armor figure as the card writes it, with the exact armor and block share in brackets where they round ("27.8 · blocks 56% (55.6%)"). */
function armorText(armor: number, rules: Rules): string {
  if (armor <= 0) return 'None';
  const share = Math.min(rules.combat.maximumArmorReduction, rules.combat.armorReductionPerPoint * armor);
  return `${exactly(num(armor, 1), num(armor))} · blocks ${exactly(`${Math.round(share * 100)}%`, pct(share))}`;
}

function armorOf(side: Side, ctx: Ctx, arena: boolean): Breakdown {
  const { rules } = ctx;
  const text = (total: number) => armorText(total, rules);
  if (!arena) {
    return { rows: worn(side).filter(({ item }) => item.stats.armor !== 0).map(({ item }) => ({ label: nameOf(item), value: num(item.stats.armor) })),
      exact: side.fighter.armor, text };
  }
  const rows: TipRow[] = [];
  if (side.derived.arenaArmor === ctx.trip.derived.armor) {
    rows.push({ label: 'Your armor', value: num(side.derived.arenaArmor) });
  } else {
    // Each piece as the Arena counts it (deriveStats' own terms): a v2 piece as its level 10 counterpart, renown armor counted more.
    const renown = Math.round(rules.shops.renownArenaMultiplier * 100);
    for (const { slot, item } of worn(side)) {
      if (item.stats.armor === 0) continue;
      const original = ctx.trip.snapshot.equipment[slot]!;
      const value = Math.round(item.stats.armor * 100) * (item.origin === 'renown' ? renown : 100) / 10_000;
      const as = item.catalogId !== original.catalogId ? ` as level ${item.tier}` : '';
      rows.push({ label: `${nameOf(original)}${as}${item.origin === 'renown' ? ` (renown, × ${factor(rules.shops.renownArenaMultiplier)})` : ''}`, value: num(value) });
    }
  }
  const weapon = ctx.trip.snapshot.equipment.weapon;
  if (weapon && side.profile && side.profile.armor !== 0) rows.push({ label: `${nameOf(weapon)} guard`, value: `+${num(side.profile.armor)}` });
  if (isRulesV4(rules)) rows.push({ label: 'In the Arena armor counts', value: `× ${factor(rules.arenaArmorFactor)}` });
  return { rows, exact: side.fighter.armor, text };
}

/** The chance to hit before the target's Agility: Precision, and in the Arena (v3 on) the weapon's aim and a renown weapon's. */
function aimOf(side: Side, ctx: Ctx, arena: boolean): Breakdown & { total: number } {
  const { rules } = ctx;
  const c = rules.combat;
  const precision = side.fighter.attributes.precision;
  const rows: TipRow[] = [{ label: 'Base', value: pct(c.hitBase) }, { label: `Precision ${num(precision)} × ${pct(c.hitPrecision)}`, value: `+${pct(precision * c.hitPrecision)}` }];
  const bonus = arena ? side.fighter.arenaHitBonus ?? 0 : 0;
  const weapon = ctx.trip.snapshot.equipment.weapon;
  // One row for the weapon's whole Arena bonus, a renown weapon's part included: the figure the card writes ("Arena +X% to hit").
  if (bonus !== 0 && weapon) {
    const renown = side.snapshot.equipment.weapon?.origin === 'renown';
    rows.push({ label: `${nameOf(weapon)} aim${renown ? ', renown bonus included' : ''}`, value: `+${pct(bonus)}` });
  }
  // The engine adds a weapon's aim as Precision before its clamp (attackHitProbability); 0 is "before the target".
  const effective = precision + bonus / c.hitPrecision;
  const raw = c.hitBase + c.hitPrecision * effective;
  if (raw > c.maximumHit) rows.push({ label: 'At most', value: pct(c.maximumHit) });
  if (raw < c.minimumHit) rows.push({ label: 'At least', value: pct(c.minimumHit) });
  const total = hitProbability(effective, 0, rules);
  return { rows, exact: total, total, text: value => `${pct(value)} before the target` };
}

function criticalOf(side: Side, ctx: Ctx): Breakdown & { total: number } {
  const c = ctx.rules.combat;
  const precision = side.fighter.attributes.precision;
  const raw = c.criticalBase + c.criticalPrecision * precision;
  const rows: TipRow[] = [{ label: 'Base', value: pct(c.criticalBase) }, { label: `Precision ${num(precision)} × ${pct(c.criticalPrecision)}`, value: `+${pct(precision * c.criticalPrecision)}` }];
  if (raw > c.maximumCritical) rows.push({ label: 'At most', value: pct(c.maximumCritical) });
  if (raw < c.minimumCritical) rows.push({ label: 'At least', value: pct(c.minimumCritical) });
  const total = criticalProbability(precision, ctx.rules);
  return { rows, exact: total, total, text: value => exactly(`${Math.round(value * 100)}%`, pct(value)) };
}

function criticalDamageOf(side: Side, ctx: Ctx): Breakdown & { total: number } {
  const { rules } = ctx;
  const precision = side.fighter.attributes.precision;
  const total = criticalMultiplier(precision, rules);
  const text = (value: number) => exactly(`+${Math.round((value - 1) * 1000) / 10}%`, `+${pct(value - 1)}`);
  if (!isRulesV3(rules)) return { rows: [{ label: 'Every critical hit', value: `+${pct(rules.combat.criticalDamage - 1)}` }], exact: total, total, text };
  const c = rules.combat;
  const rows: TipRow[] = [{ label: 'Base', value: `+${pct(c.criticalDamage - 1)}` },
    { label: `Precision ${num(precision)} × ${pct(c.criticalDamagePerPrecision)}`, value: `+${pct(precision * c.criticalDamagePerPrecision)}` }];
  if (c.criticalDamage + c.criticalDamagePerPrecision * precision > c.maximumCriticalDamage) rows.push({ label: 'At most', value: `+${pct(c.maximumCriticalDamage - 1)}` });
  return { rows, exact: total, total, text };
}

function staminaOf(side: Side, ctx: Ctx): Breakdown {
  const r = ctx.rules.resources;
  const endurance = side.fighter.attributes.endurance;
  const exact = r.staminaBase + r.staminaPerEndurance * endurance;
  return { rows: [{ label: 'Base', value: num(r.staminaBase) }, { label: `Endurance ${num(endurance)} × ${num(r.staminaPerEndurance)}`, value: `+${num(r.staminaPerEndurance * endurance)}` }],
    exact, text: total => exactly(String(total), num(exact)) };
}

/** The weights of what is worn ("24 / 40": load over the limit, as the planner writes it). */
function loadOf(side: Side, ctx: Ctx, arena: boolean): Breakdown {
  const rows = worn(side).map(({ slot, item }) => {
    const original = ctx.trip.snapshot.equipment[slot]!;
    return { label: `${nameOf(original)}${arena && item.catalogId !== original.catalogId ? ` as level ${item.tier}` : ''}`, value: num(item.stats.weight) };
  });
  const capacity = side.derived.loadCapacity;
  return { rows, exact: side.derived.load, text: total => `${num(total)} / ${num(capacity)}` };
}

/** What the load changes now: the limit from Endurance, and the efficiency a fight runs at. */
function loadChanges(side: Side, ctx: Ctx): TipRow[] {
  const r = ctx.rules.resources;
  const d = side.derived;
  const endurance = side.fighter.attributes.endurance;
  return [{ label: `Load limit: ${num(r.capacityBase)} + Endurance ${num(endurance)} × ${num(r.capacityPerEndurance)}`, value: num(d.loadCapacity) },
    { label: d.overload > 0 ? `Efficiency: ${pct(d.overload, 0)} over the limit` : 'Efficiency', value: `${Math.round(d.efficiency * 100)}%` }];
}

// ---- attributes ------------------------------------------------------------------------------------------------------------------------

/** What `amount` of an attribute changes now; `arena` adds the Arena's own rows (v4 Strength per second of swing, v3 Arena health). */
function effectRows(key: keyof Attributes, amount: number, rules: Rules, arena: { amount: number; swingMs: number } | null): TipRow[] {
  const c = rules.combat, r = rules.resources;
  if (key === 'strength') {
    const rows = [{ label: `Damage: +${num(c.strengthDamage)} each`, value: signed(amount * c.strengthDamage) }];
    if (arena && (isRulesV4(rules) || arena.amount !== amount)) {
      rows.push(isRulesV4(rules)
        ? { label: `Arena damage: +${num(c.strengthDamage)} each per second of swing`, value: signed(arena.amount * c.strengthDamage * arena.swingMs / 1000) }
        : { label: `Arena damage: +${num(c.strengthDamage)} each`, value: signed(arena.amount * c.strengthDamage) });
    }
    return rows;
  }
  if (key === 'agility') {
    return [{ label: `Attack speed: ${pct(c.agilityRate)} faster each`, value: `${num(amount * c.agilityRate * 100)}% faster` },
      { label: `Enemies’ aim at you: −${pct(c.hitDefenderAgility)} each`, value: `−${pct(amount * c.hitDefenderAgility)}` }];
  }
  if (key === 'vitality') {
    return [{ label: `Health: +${num(r.healthPerVitality)} each`, value: signed(amount * r.healthPerVitality) },
      ...(arena && isRulesV3(rules) ? [{ label: `Arena health: +${num(rules.arenaResources.healthPerVitality)} each`, value: signed(arena.amount * rules.arenaResources.healthPerVitality) }] : [])];
  }
  if (key === 'endurance') {
    return [{ label: `Stamina: +${num(r.staminaPerEndurance)} each`, value: signed(amount * r.staminaPerEndurance) },
      { label: `Load limit: +${num(r.capacityPerEndurance)} each`, value: signed(amount * r.capacityPerEndurance) }];
  }
  return [{ label: `Aim: +${pct(c.hitPrecision)} each`, value: `+${pct(amount * c.hitPrecision)}` },
    { label: `Critical: +${pct(c.criticalPrecision)} each`, value: `+${pct(amount * c.criticalPrecision)}` },
    ...(isRulesV3(rules) ? [{ label: `Critical damage: +${pct(rules.combat.criticalDamagePerPrecision)} each`, value: `+${pct(amount * rules.combat.criticalDamagePerPrecision)}` }] : [])];
}

/** Base, your points, each worn bonus and the class ×, as deriveStats adds and multiplies them. */
function attributeRows(key: keyof Attributes, side: Side, ctx: Ctx, arena: boolean): TipRow[] {
  const { rules, classId } = ctx;
  const points = side.snapshot.allocations[key];
  const assigned = ATTRIBUTE_KEYS.reduce((sum, at) => sum + ctx.trip.snapshot.allocations[at], 0);
  const scaled = arena && isRulesV4(rules) && points !== ctx.trip.snapshot.allocations[key];
  const rows: TipRow[] = [{ label: 'Base', value: num(rules.attributes.base) },
    { label: scaled && isRulesV4(rules) ? `Your points in the Arena (${rules.progressionPolicy.arenaFullAllocation} of your ${assigned})` : 'Your points', value: `+${points}` }];
  for (const { slot, item } of worn(side)) {
    if (item.stats.attributes[key] !== 0) rows.push({ label: nameOf(ctx.trip.snapshot.equipment[slot]!), value: signed(item.stats.attributes[key]) });
  }
  const multiplier = rules.classes[classId][key];
  if (multiplier !== 1) rows.push({ label: `${title(classId)} class`, value: `× ${factor(multiplier)}` });
  return rows;
}

// ---- the tips --------------------------------------------------------------------------------------------------------------------------

const how = (rows: TipRow[], total: string): TipGroup => ({ title: 'How it adds up', rows, total: { label: 'Total', value: total } });
const inArena = (rows: TipRow[], total: string, label = 'Total'): TipGroup => ({ title: 'Arena and tournaments', rows, total: { label, value: total } });

/**
 * Every attribute's and stat's tooltip for a published build under the active rules (`cardRules`, as `cardStats`), and whether the Arena
 * part was computed (`arena`, as `cardStats(...).arenaShown`). `own` adds the health potion note (your own card). `titles` are accepted for
 * the callers' sake: no title gives a stat today, so they change nothing. Throws a RangeError when the rules refuse the build: callers show
 * the tips only where `cardStats` gave stats.
 */
export function statTips(input: { classId: ClassId; build: PublicBuild; rules: Rules; own: boolean; titles?: readonly string[] }): { tips: Record<TipKey, StatTip>; arena: boolean } {
  const { classId, build, own } = input;
  const rules = cardRules(input.rules);
  const stats = cardStats(classId, build, input.rules);
  if (!stats) throw new RangeError('The rules refuse this build');
  const snapshot = cardSnapshot(classId, build, rules);
  const trip = tripSide(snapshot, rules);
  let arena: Side | null = null;
  if (stats.arenaShown) {
    try { arena = arenaSide(snapshot, rules); } catch { arena = null; }
  }
  const ctx: Ctx = { rules, classId, build, stats, trip, arena, own };
  const tips = {} as Record<TipKey, StatTip>;
  const stat = (key: StatKey, groups: TipGroup[], notes: string[], total: number, exact: number, arenaTotal: number | null) => {
    tips[key] = { key, heading: HEADINGS[key], line: STAT_LINES[key](rules), groups, notes, total, exact, arenaTotal };
  };
  /** A stat whose breakdown is the same function for both sides; the Arena group shows where `differs` says the card shows it. */
  const both = (key: StatKey, of: (side: Side, arenaSide: boolean) => Breakdown, total: number, arenaTotal: number, differs: boolean,
    notes: string[], extra: TipGroup[] = []) => {
    const t = of(trip, false), a = arena && of(arena, true);
    stat(key, [how(t.rows, t.text(total)), ...extra, ...(a && differs ? [inArena(a.rows, a.text(arenaTotal))] : [])], notes, total, t.exact, arena ? arenaTotal : null);
  };

  // Health, with the health potion on your own card (rules v3 on: a potion heals a share of the fight's health).
  const potion = (maxHealth: number) => (isRulesV3(rules) ? potionFor(maxHealth, DEFAULT_HEALTH_POTION_BELOW, rules.potions.healthHealShare)?.heal : undefined);
  const heal = potion(stats.health), arenaHeal = arena ? potion(stats.arenaHealth) : undefined;
  const potionNote = own && isRulesV3(rules) && heal !== undefined
    ? [`A health potion heals ${pct(rules.potions.healthHealShare)} (${heal}${arenaHeal !== undefined && arenaHeal !== heal ? `, Arena ${arenaHeal}` : ''}) when you drop below your potion setting.`] : [];
  both('health', (side, a) => healthOf(side, ctx, a), stats.health, stats.arenaHealth, stats.arenaHealth !== stats.health, potionNote);
  both('damage', (side, a) => damageOf(side, ctx, a), stats.hit, stats.arenaHit, stats.arenaHit !== stats.hit, ['Titles and potions don’t change Damage.']);
  both('interval', (side, a) => intervalOf(side, ctx, a), stats.intervalMs, stats.arenaIntervalMs, cardSeconds(stats.arenaIntervalMs) !== cardSeconds(stats.intervalMs),
    [`Never faster than every ${num(rules.combat.minimumIntervalMs / 1000, 3)} s.`, 'Titles and potions don’t change Attack speed.']);
  const plainArmor = (armor: number, blocks: number) => (armor > 0 ? `${num(armor, 1)} · blocks ${blocks}%` : 'None');
  both('armor', (side, a) => armorOf(side, ctx, a), stats.armor, stats.arenaArmor, plainArmor(stats.arenaArmor, stats.arenaBlocks) !== plainArmor(stats.armor, stats.blocks),
    ['Titles and potions don’t change Armor.']);

  const c = rules.combat;
  const aimTrip = aimOf(trip, ctx, false), aimArena = arena && aimOf(arena, ctx, true);
  // The Arena group wherever the card writes its Arena aim (a weapon's bonus, also when both totals read the cap), or the totals differ.
  const aimShown = aimArena && ((stats.aim ?? 0) > 0 || aimArena.text(aimArena.total) !== aimTrip.text(aimTrip.total));
  stat('aim', [how(aimTrip.rows, aimTrip.text(aimTrip.total)), ...(aimShown ? [inArena(aimArena.rows, aimArena.text(aimArena.total), 'Your whole hit chance')] : [])],
    [`Always between ${pct(c.minimumHit)} and ${pct(c.maximumHit)}. Each point of the target’s Agility takes ${pct(c.hitDefenderAgility)} off.`],
    aimTrip.total, aimTrip.exact, aimArena ? aimArena.total : null);
  for (const [key, of, notes] of [['critical', criticalOf, [`At most ${pct(c.maximumCritical)}.`]],
    ['criticalDamage', criticalDamageOf, isRulesV3(rules) ? [`At most +${pct(rules.combat.maximumCriticalDamage - 1)}.`] : []]] as const) {
    const t = of(trip, ctx), a = arena && of(arena, ctx);
    stat(key, [how(t.rows, t.text(t.total)), ...(a && a.text(a.total) !== t.text(t.total) ? [inArena(a.rows, a.text(a.total))] : [])], [...notes],
      key === 'critical' ? stats.critical : stats.criticalDamage, t.exact, a ? a.total : null);
  }
  const stamina = staminaOf(trip, ctx);
  stat('stamina', [how(stamina.rows, stamina.text(trip.derived.maxStamina))], [], trip.derived.maxStamina, stamina.exact, null);
  const load = loadOf(trip, ctx, false), arenaLoad = arena && loadOf(arena, ctx, true);
  stat('load', [how(load.rows, load.text(stats.load)), { title: 'What it changes now', rows: loadChanges(trip, ctx), total: null },
    ...(arena && arenaLoad && arenaLoad.text(arena.derived.load) !== load.text(stats.load) ? [inArena(arenaLoad.rows, arenaLoad.text(arena.derived.load))] : [])],
  [], stats.load, load.exact, arena ? arena.derived.load : null);

  for (const key of ATTRIBUTE_KEYS) {
    const value = trip.fighter.attributes[key], arenaValue = arena ? arena.fighter.attributes[key] : null;
    const wornGives = worn(trip).some(({ item }) => item.stats.attributes[key] !== 0);
    const swingMs = arena ? arena.profile?.intervalMs ?? arena.derived.weaponIntervalMs : 0;
    // The card writes the points; the total is what the class makes of them, and says so.
    const multiplier = rules.classes[classId][key];
    const effective: TipRow = { label: `Effective value${multiplier !== 1 ? ` (class × ${factor(multiplier)})` : ''}`, value: num(value) };
    const groups: TipGroup[] = [{ title: 'How it adds up', rows: attributeRows(key, trip, ctx, false), total: effective },
      { title: 'What it changes now', rows: effectRows(key, value, rules, arena && arenaValue !== null ? { amount: arenaValue, swingMs } : null), total: null }];
    if (arena && arenaValue !== null && num(arenaValue) !== num(value)) groups.push(inArena(attributeRows(key, arena, ctx, true), num(arenaValue)));
    tips[key] = { key, heading: title(key), line: ATTRIBUTE_LINES[key], groups,
      notes: GEAR_GIVES[key] || wornGives ? [] : [`No gear or title gives ${title(key)} today.`], total: value, exact: value, arenaTotal: arenaValue };
  }
  return { tips, arena: arena !== null };
}

/** Every tooltip for a build, or null when the rules refuse it (the label then keeps its sentence). */
export function tipsFor(classId: ClassId, build: PublicBuild, rules: Rules, own: boolean): Record<TipKey, StatTip> | null {
  try { return statTips({ classId, build, rules, own }).tips; } catch { return null; }
}

/**
 * What one more point in each attribute would change (the planner's "One more point"), from the game's own fighters before and after:
 * "Damage 45.71 → 46.34", "Attack speed every 0.855 s → 0.847 s", and the Arena's figure where the Arena differs (left out when the Arena
 * projection refuses the build). Throws a RangeError when the rules refuse the build.
 */
export function onePointMore(input: { classId: ClassId; build: PublicBuild; rules: Rules }): Record<keyof Attributes, TipRow[]> {
  const { classId, build } = input;
  const rules = cardRules(input.rules);
  const measure = (allocations: Attributes) => {
    const snapshot = cardSnapshot(classId, { ...build, allocations }, rules);
    const trip = tripSide(snapshot, rules);
    let arena: Side | null = null;
    try { arena = arenaSide(snapshot, rules); } catch { arena = null; }
    return { trip, arena };
  };
  const now = measure(build.allocations);
  const outgoing = rules.stances[build.stance].outgoing;
  const hit = (side: Side) => side.fighter.baseDamage * side.fighter.efficiency * outgoing;
  const aim = (side: Side) => hitProbability(side.fighter.attributes.precision, 0, rules);
  const row = (label: string, before: string, after: string): TipRow => ({ label, value: `${before} → ${after}` });
  return Object.fromEntries(ATTRIBUTE_KEYS.map(key => {
    const next = measure({ ...build.allocations, [key]: build.allocations[key] + 1 });
    const arenaPair = now.arena && next.arena ? [now.arena, next.arena] as const : null;
    /** The trip's row, and the Arena's when both reads succeeded and the Arena says something else. */
    const pair = (label: string, arenaLabel: string, figure: (side: Side) => number, text: (value: number) => string): TipRow[] => {
      const trip = row(label, text(figure(now.trip)), text(figure(next.trip)));
      if (!arenaPair) return [trip];
      const [before, after] = arenaPair.map(side => text(figure(side)));
      return before === text(figure(now.trip)) && after === text(figure(next.trip)) ? [trip] : [trip, row(arenaLabel, before, after)];
    };
    if (key === 'strength') return [key, pair('Damage', 'Arena damage', hit, value => num(value))];
    if (key === 'agility') {
      const [trip, ...arena] = pair('Attack speed', 'Arena speed', side => side.fighter.attackIntervalMs, ms => `${num(ms / 1000, 3)} s`);
      return [key, [{ ...trip, value: `every ${trip.value}` }, ...arena.map(r => ({ ...r, value: `every ${r.value}` }))]];
    }
    if (key === 'vitality') return [key, pair('Health', 'Arena health', side => side.fighter.maxHealth, String)];
    if (key === 'endurance') {
      return [key, [row('Max stamina', String(now.trip.derived.maxStamina), String(next.trip.derived.maxStamina)),
        row('Load limit', num(now.trip.derived.loadCapacity), num(next.trip.derived.loadCapacity))]];
    }
    const critical = (side: Side) => criticalProbability(side.fighter.attributes.precision, rules);
    const criticalDamage = (side: Side) => criticalMultiplier(side.fighter.attributes.precision, rules) - 1;
    return [key, [row('Aim', pct(aim(now.trip)), pct(aim(next.trip))), row('Critical', pct(critical(now.trip)), pct(critical(next.trip))),
      ...(isRulesV3(rules) ? [row('Critical damage', `+${pct(criticalDamage(now.trip))}`, `+${pct(criticalDamage(next.trip))}`)] : [])]];
  })) as Record<keyof Attributes, TipRow[]>;
}

// ---- item cards ------------------------------------------------------------------------------------------------------------------------

/** The common piece of the same template and level: the base a rarity scales. */
const commonOf = (entry: CatalogItem | undefined, version: string) => entry && catalogItem(version, `${entry.templateId}:${entry.tier}:common`);

/** A rolled stat: the common base, the rarity ×, and the roll where the item differs from its catalog row. */
function rolledRows(stat: 'damage' | 'armor', item: ItemInstance, entry: CatalogItem | undefined, rules: Rules): TipRow[] {
  const value = item.stats[stat];
  const common = commonOf(entry, item.catalogVersion);
  if (!entry || !common) return [{ label: 'This item', value: num(value) }];
  const rows: TipRow[] = [{ label: `${entry.name}, level ${entry.tier} (common)`, value: num(common.stats[stat]) }];
  if (entry.rarity !== 'common') rows.push({ label: title(entry.rarity), value: `× ${factor(rules.rarities[entry.rarity].stats)}` });
  if (value !== entry.stats[stat]) rows.push({ label: 'Its roll', value: signed(value - entry.stats[stat]) });
  return rows;
}

/**
 * The tips of an item card's stat labels (Damage, Armor, Weight, Attack interval, and under rules v3 the "In the Arena" box's Guard and
 * Aim; an attribute bonus name opens that attribute's tip), each explaining the item's own number: its rolled base, rarity, forge upgrade
 * and Arena profile. Each total is the card's own line (`itemStatLines`, `arenaWeaponLines`). Potions and salvage have none.
 */
export function itemTips(item: PresentedItem & Partial<Pick<ItemInstance, 'rarity' | 'upgrade'>>, rules: Rules): Partial<Record<string, StatTip>> {
  if (item.catalogId === 'salvage' || isPotion(item.catalogId)) return {};
  const version = item.catalogVersion ?? 'v1';
  const entry = catalogItem(version, item.catalogId);
  const instance: ItemInstance = { ...item, id: 'item-tip', ownerId: 'item-tip', catalogVersion: version, tier: item.tier ?? entry?.tier ?? 1,
    rarity: item.rarity ?? entry?.rarity ?? 'common', quantity: 1, origin: item.catalogId.endsWith(':renown') ? 'renown' : 'shop',
    binding: entry?.binding ?? 'tradable', reservation: null };
  const lines = new Map(itemStatLines(item, rules));
  const arenaLines = new Map(arenaWeaponLines(item, rules) ?? []);
  const name = nameOf(instance);
  const tips: Partial<Record<string, StatTip>> = {};
  const tip = (label: string, key: TipKey, line: string, groups: TipGroup[], total: number, exact: number, arenaTotal: number | null, notes: string[] = []) => {
    tips[label] = { key, heading: label, line, groups, notes, total, exact, arenaTotal };
  };

  // The weapon in the Arena (rules v3 on): its profile, the same profile without the upgrade, and its common base at the level it fights as.
  let arena: { profile: ArenaWeaponProfile; plain: ArenaWeaponProfile; base: ArenaWeaponProfile; as: ItemInstance; asName: string } | null = null;
  if (isRulesV3(rules) && entry?.slot === 'weapon') {
    try {
      const as = isRulesV4(rules) ? arenaTier10Item(instance) : instance;
      const asEntry = catalogItem(as.catalogVersion, as.catalogId);
      const common = commonOf(asEntry, as.catalogVersion);
      const plain = arenaWeaponProfile(withoutUpgrade(instance), rules);
      arena = { profile: arenaWeaponProfile(instance, rules), plain, as, asName: asEntry?.name ?? name,
        base: common ? arenaWeaponProfile({ ...withoutUpgrade(as), catalogId: common.id, rarity: 'common', stats: common.stats }, rules) : plain };
    } catch {
      arena = null;
    }
  }
  const asLabel = (what: string) => (arena ? `${arena.asName} ${what}, level ${arena.as.tier}` : what);
  const rarityRow = (rarity: ItemInstance['rarity']): TipRow[] =>
    (rarity === 'common' ? [] : [{ label: title(rarity), value: `× ${factor(rules.rarities[rarity].stats)}` }]);

  if (lines.has('Damage')) {
    const total = forgedDamage(instance, rules);
    const forge = forgeDamage(instance, rules);
    const groups = [how([...rolledRows('damage', instance, entry, rules), ...(forge !== 0 ? [{ label: `Forge upgrades +${upgradeOf(instance)}`, value: `+${num(forge)}` }] : [])], lines.get('Damage')!)];
    let arenaTotal: number | null = null;
    if (arena && arenaLines.has('Damage')) {
      const { profile, plain, base } = arena;
      const multiplier = instance.origin === 'renown' && isRulesV3(rules) ? rules.shops.renownWeaponArenaMultiplier : 1;
      arenaTotal = cents(profile.damage * multiplier);
      const forgeArena = (Math.round(profile.damage * 100) - Math.round(plain.damage * 100)) / 100;
      const rolled = cents(base.damage * rules.rarities[arena.as.rarity].stats);
      const rows = [{ label: `${asLabel('in the Arena')} (common)`, value: num(base.damage) }, ...rarityRow(arena.as.rarity),
        ...(plain.damage !== rolled ? [{ label: 'Its roll', value: signed(plain.damage - rolled) }] : []),
        ...(forgeArena !== 0 ? [{ label: `Forge upgrades +${upgradeOf(instance)}`, value: `+${num(forgeArena)}` }] : []),
        ...(multiplier !== 1 ? [{ label: 'Renown weapon in the Arena', value: `× ${factor(multiplier)}` }] : [])];
      if (arenaTotal !== total) groups.push(inArena(rows, arenaLines.get('Damage')!));
    }
    tip('Damage', 'damage', 'This weapon’s part of a normal hit; your Strength adds to it.', groups, total, total, arenaTotal);
  }
  if (lines.has('Attack interval')) {
    const text = lines.get('Attack interval')!;
    const groups = [how([{ label: `${name}, level ${instance.tier}`, value: text }], text)];
    const arenaText = arenaLines.get('Attack interval');
    if (arena && arenaText && arena.profile.intervalMs !== instance.stats.intervalMs) {
      groups.push(inArena([{ label: asLabel('in the Arena'), value: arenaText }], arenaText));
    }
    tip('Attack interval', 'interval', 'How often this weapon swings, before your Agility.', groups, instance.stats.intervalMs, instance.stats.intervalMs,
      arena ? arena.profile.intervalMs : null);
  }
  if (lines.has('Armor')) {
    const groups = [how(rolledRows('armor', instance, entry, rules), lines.get('Armor')!)];
    let arenaTotal: number | null = null;
    try {
      const as = isRulesV4(rules) ? arenaTier10Item(instance) : instance;
      const renown = instance.origin === 'renown' ? rules.shops.renownArenaMultiplier : 1;
      // deriveStats' own term for one piece, then (v4) the Arena's share of it.
      const counted = Math.round(as.stats.armor * 100) * Math.round(renown * 100) / 10_000;
      arenaTotal = isRulesV4(rules) ? cents(counted * rules.arenaArmorFactor) : counted;
      const asEntry = catalogItem(as.catalogVersion, as.catalogId);
      const rows = [as.catalogId !== instance.catalogId ? { label: `As ${asEntry?.name ?? name}, level ${as.tier}`, value: num(as.stats.armor) } : { label: 'This item', value: num(instance.stats.armor) },
        ...(renown !== 1 ? [{ label: 'Renown in the Arena', value: `× ${factor(renown)}` }] : []),
        ...(isRulesV4(rules) ? [{ label: 'In the Arena armor counts', value: `× ${factor(rules.arenaArmorFactor)}` }] : [])];
      if (arenaTotal !== instance.stats.armor) groups.push(inArena(rows, num(arenaTotal)));
    } catch {
      arenaTotal = null;
    }
    tip('Armor', 'armor', armorLine(rules), groups, instance.stats.armor, instance.stats.armor, arenaTotal);
  }
  if (lines.has('Weight')) {
    tip('Weight', 'load', LOAD_LINE, [how([{ label: `${name}, level ${instance.tier}`, value: num(instance.stats.weight) }], lines.get('Weight')!)],
      instance.stats.weight, instance.stats.weight, null);
  }
  if (arena && isRulesV3(rules) && arenaLines.has('Guard')) {
    const { profile, base } = arena;
    const counted = isRulesV4(rules) ? cents(profile.armor * rules.arenaArmorFactor) : profile.armor;
    tip('Guard', 'armor', 'Extra armor this weapon gives you in the Arena and tournaments.', [how([{ label: `${asLabel('guard')} (common)`, value: num(base.armor) },
      ...rarityRow(arena.as.rarity), ...(isRulesV4(rules) ? [{ label: 'In the Arena armor counts', value: `× ${factor(rules.arenaArmorFactor)}` }] : [])], arenaLines.get('Guard')!)],
    counted, isRulesV4(rules) ? profile.armor * rules.arenaArmorFactor : profile.armor, counted);
  }
  if (arena && isRulesV3(rules) && arenaLines.has('Aim')) {
    const renown = instance.origin === 'renown';
    const aim = arena.profile.hitBonus + (renown ? rules.shops.renownHitBonus : 0);
    tip('Aim', 'aim', 'Adds to your chance to hit in the Arena and tournaments.', [how([{ label: `${arena.asName} aim`, value: `+${pct(arena.profile.hitBonus)}` },
      ...(renown ? [{ label: 'Renown weapon', value: `+${pct(rules.shops.renownHitBonus)}` }] : [])], arenaLines.get('Aim')!)], aim, aim, aim);
  }
  for (const key of ATTRIBUTE_KEYS) {
    const bonus = instance.stats.attributes[key];
    if (bonus === 0) continue;
    tip(title(key), key, ATTRIBUTE_LINES[key], [how([{ label: name, value: signed(bonus) }], signed(bonus)),
      { title: 'What it changes now', rows: effectRows(key, bonus, rules, null), total: null }], bonus, bonus, null);
  }
  return tips;
}
