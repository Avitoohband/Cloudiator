import type { BattleAction, BattleLog, BattlePotion, BattleVictory, RevealedCombatant } from '../contracts/events.ts';
import type { Attributes, BattleInput, BattleParticipant, BuildSnapshot, FighterSnapshot, ParticipantPotion, Rules, Seed } from './types.ts';
import { freezeDomain } from './types.ts';
import { deriveStats } from './stats.ts';
import { seededRandom } from './random.ts';
import { decimal, fractionValue, multiply, type Fraction } from './combat-math.ts';
import { isRulesV3, isRulesV4 } from './rules.ts';
import { prorateArenaAllocation } from './progression.ts';
import { arenaTier10Item, arenaWeaponProfile } from './arena-weapons.ts';

export { decimal, fractionValue, multiply } from './combat-math.ts';
export type { Fraction } from './combat-math.ts';

const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));
const numeric = (value: number) => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;
function copyAttributes(a: Readonly<Attributes>): Attributes {
  return { strength: a.strength, agility: a.agility, vitality: a.vitality, endurance: a.endurance, precision: a.precision };
}
function baseDamage(weapon: number, strength: number, coefficient: number, swing?: Fraction): number {
  const a = decimal(weapon), b = multiply(multiply(decimal(strength), decimal(coefficient)), swing ?? { numerator: 1n, denominator: 1n });
  return Number(a.numerator * b.denominator + b.numerator * a.denominator) / Number(a.denominator * b.denominator);
}
export function roundedDamage(attacker: FighterSnapshot, defender: FighterSnapshot, rules: Rules, critical: boolean, factor = 1): number {
  const armor = multiply(decimal(rules.combat.armorReductionPerPoint), decimal(defender.armor));
  const cap = decimal(rules.combat.maximumArmorReduction);
  const reduction = armor.numerator * cap.denominator < cap.numerator * armor.denominator ? armor : cap;
  const remaining = { numerator: reduction.denominator - reduction.numerator, denominator: reduction.denominator };
  const product = [attacker.baseDamage, attacker.efficiency, critical ? criticalMultiplier(attacker.attributes.precision, rules) : 1,
    rules.stances[attacker.stance].outgoing, rules.stances[defender.stance].incoming]
    .map(decimal).reduce(multiply, remaining);
  const total = factor === 1 ? product : multiply(product, decimal(factor));
  // One final nonnegative integer half-up rounding, after all modifiers.
  return Math.max(rules.combat.minimumDamage,
    Number((2n * total.numerator + total.denominator) / (2n * total.denominator)));
}

/** `value` rounded to cents, never -0. */
const cents = (value: number) => Math.round(value * 100) / 100 + 0;

/** Freeze effective combat stats, not owned items. Identity belongs to the battle participant. */
export function makeFighter(build: BuildSnapshot, context: 'arena' | 'expedition', rules: Rules): FighterSnapshot {
  if (context !== 'arena' && context !== 'expedition') throw new RangeError('Unknown combat context');
  if (!Object.hasOwn(rules.stances, build.stance)) throw new RangeError('Unknown combat stance');
  const projected: BuildSnapshot = context === 'arena' && isRulesV4(rules) ? {
    ...build, allocations: prorateArenaAllocation(build.allocations, rules.progressionPolicy.arenaFullAllocation),
    equipment: Object.fromEntries(Object.entries(build.equipment).map(([slot, item]) => [slot, item && arenaTier10Item(item)])) as BuildSnapshot['equipment'],
  } : build;
  const stats = deriveStats(projected, rules);
  const v3Arena = isRulesV3(rules) && context === 'arena';
  const weapon = projected.equipment.weapon;
  const profile = v3Arena && weapon ? arenaWeaponProfile(weapon, rules) : undefined;
  const intervalMs = profile?.intervalMs ?? stats.weaponIntervalMs;
  // Only the weapon component gets the bound arena bonus; Strength does not.
  const weaponDamage = context === 'arena'
    ? fractionValue(multiply(decimal(profile?.damage ?? stats.weaponDamage), decimal(stats.arenaWeaponMultiplier)))
    : stats.weaponDamage;
  const armor = context === 'arena' ? stats.arenaArmor + (profile?.armor ?? 0) : stats.armor;
  // Patch 2.0.3 (RULES_V4): v4 Arena armor counts half and a class may hit harder, each rounded to cents as the balance
  // simulation did (logs/arena-balance-20261211). Health reads v4's own arenaResources below. Strength adds its damage for
  // each second of the weapon's own swing (before Agility), so every weapon gets the same Strength damage per second; a
  // one-second weapon keeps today's exact value, a scaled one is rounded to cents.
  const arenaV4 = context === 'arena' && isRulesV4(rules);
  const swing = arenaV4 && intervalMs !== 1000 ? { numerator: BigInt(intervalMs), denominator: 1000n } : undefined;
  const damage = baseDamage(weaponDamage, stats.attributes.strength, rules.combat.strengthDamage, swing);
  const classDamage = arenaV4 ? rules.arenaClassDamage[build.classId] ?? 1 : 1;
  return freezeDomain({ rulesVersion: rules.version, classId: build.classId, stance: build.stance,
    attributes: copyAttributes(stats.attributes), maxHealth: v3Arena
      ? Math.floor(rules.arenaResources.healthBase + rules.arenaResources.healthPerVitality * stats.attributes.vitality) : stats.maxHp,
    armor: arenaV4 ? cents(armor * rules.arenaArmorFactor) : armor, weaponDamage,
    baseDamage: classDamage === 1 && swing === undefined ? damage : cents(damage * classDamage),
    attackIntervalMs: Math.round(Math.max(rules.combat.minimumIntervalMs,
      intervalMs / ((1 + rules.combat.agilityRate * stats.attributes.agility) * stats.efficiency))),
    efficiency: stats.efficiency,
    equipmentSilhouettes: Object.values(build.equipment).filter(item => item !== null).map(item => item.catalogId),
    ...(isRulesV3(rules) ? { arenaHitBonus: v3Arena
      ? (profile?.hitBonus ?? 0) + (weapon?.origin === 'renown' ? rules.shops.renownHitBonus : 0) : 0 } : {}),
  });
}

/** The engine's private snapshot checks for these retained rules. A snapshot without attributes throws a TypeError. */
export function validFighter(s: FighterSnapshot, rules: Rules): boolean {
  return s.rulesVersion === rules.version && Object.hasOwn(rules.stances, s.stance)
    && (s.classId === null || Object.hasOwn(rules.classes, s.classId))
    && positiveInteger(s.maxHealth) && positiveInteger(s.attackIntervalMs)
    && s.attackIntervalMs >= rules.combat.minimumIntervalMs
    && (isRulesV3(rules)
      ? Object.hasOwn(s, 'arenaHitBonus') && Number.isFinite(s.arenaHitBonus)
        && s.arenaHitBonus! >= 0 && s.arenaHitBonus! <= rules.combat.maximumArenaHitBonus
      : !Object.hasOwn(s, 'arenaHitBonus'))
    && [s.armor, s.weaponDamage, s.baseDamage, ...Object.values(copyAttributes(s.attributes))].every(numeric)
    && Number.isFinite(s.efficiency) && s.efficiency > 0 && s.efficiency <= 1
    && Array.isArray(s.equipmentSilhouettes) && s.equipmentSilhouettes.every(value => typeof value === 'string');
}

/** Shared with party combat; validating here avoids a runtime import back into potions.ts. */
export function validParticipantPotion(potion: unknown, maxHealth: number): boolean {
  if (potion === undefined) return true;
  if (!potion || typeof potion !== 'object' || Array.isArray(potion)) return false;
  const p = potion as ParticipantPotion;
  return [25, 40, 60].includes(p.belowPercent) && positiveInteger(p.heal) && p.heal <= maxHealth;
}

function validateParticipant(p: BattleParticipant, rules: Rules): void {
  const s = p.snapshot;
  if (!p.id || typeof p.id !== 'string' || typeof p.name !== 'string'
    || (p.gladiatorId !== null && typeof p.gladiatorId !== 'string')
    || !validFighter(s, rules) || !validParticipantPotion(p.potion, s.maxHealth)
    || (p.startingHealth !== undefined && (!positiveInteger(p.startingHealth) || p.startingHealth > s.maxHealth))) {
    throw new RangeError('Invalid private combat snapshot');
  }
}

function publicParticipant(p: BattleParticipant): RevealedCombatant {
  const s = p.snapshot;
  // Explicit whitelist: never spread an authoritative input into a public replay DTO.
  return { id: p.id, gladiatorId: p.gladiatorId, name: p.name, classId: s.classId, stance: s.stance,
    attributes: copyAttributes(s.attributes), maxHealth: s.maxHealth, initialHealth: p.startingHealth ?? s.maxHealth,
    armor: s.armor, weaponDamage: s.weaponDamage, attackIntervalMs: s.attackIntervalMs,
    efficiencyBasisPoints: Math.round(s.efficiency * 10_000), equipmentSilhouettes: [...s.equipmentSilhouettes],
    ...(s.arenaHitBonus === undefined ? {} : { arenaHitBonus: s.arenaHitBonus }) };
}

/** Spec §7 hit probability of an attacker's effective Precision against a defender's effective Agility. */
export function hitProbability(precision: number, defenderAgility: number, rules: Rules): number {
  const r = rules.combat;
  return clamp(r.hitBase + r.hitPrecision * precision - r.hitDefenderAgility * defenderAgility, r.minimumHit, r.maximumHit);
}

/** Accuracy is added as equivalent Precision before the normal hit clamp. */
export function attackHitProbability(attacker: FighterSnapshot, defender: FighterSnapshot, rules: Rules): number {
  return hitProbability(attacker.attributes.precision + (attacker.arenaHitBonus ?? 0) / rules.combat.hitPrecision,
    defender.attributes.agility, rules);
}

/** Spec §7 critical probability of an attacker's effective Precision. */
export function criticalProbability(precision: number, rules: Rules): number {
  const r = rules.combat;
  return clamp(r.criticalBase + r.criticalPrecision * precision, r.minimumCritical, r.maximumCritical);
}

/** v3 Precision increases critical damage before the engine's one final integer rounding. */
export function criticalMultiplier(precision: number, rules: Rules): number {
  if (!isRulesV3(rules)) return rules.combat.criticalDamage;
  const r = rules.combat;
  return Math.min(r.maximumCriticalDamage, Number((r.criticalDamage + r.criticalDamagePerPrecision * precision).toFixed(8)));
}

/** Both random draws occur for every scheduled attack, even a miss. No block/evade extra rolls. */
function attack(attacker: FighterSnapshot, defender: FighterSnapshot, rules: Rules, random: () => number, factor?: number, cap = Infinity) {
  const hit = random() < attackHitProbability(attacker, defender, rules);
  const criticalRoll = random();
  const critical = hit && criticalRoll < criticalProbability(attacker.attributes.precision, rules);
  const damage = hit ? Math.min(cap, roundedDamage(attacker, defender, rules, critical, factor)) : 0;
  if (!Number.isSafeInteger(damage) || damage < 0) throw new RangeError('Unsafe combat damage');
  return { hit, critical, damage, defend: hit && defender.stance === 'defensive', evade: !hit };
}

/** Pure v1 simulation: consume retained rules, never a mutable current-rules/catalog singleton. */
export function simulateBattle(input: BattleInput, seed: Seed, policy?: 'deep-final'): BattleLog {
  const { rules, fighters } = input;
  if (input.rulesVersion !== rules.version || typeof input.battleId !== 'string' || !input.battleId
    || fighters.length !== 2 || fighters[0].id === fighters[1].id
    || !positiveInteger(rules.combat.minimumIntervalMs) || !positiveInteger(rules.combat.maximumDurationMs)
    || rules.combat.maximumDurationMs === Number.MAX_SAFE_INTEGER
    || (policy !== undefined && (policy !== 'deep-final' || !isRulesV4(rules)))) throw new RangeError('Invalid battle input');
  fighters.forEach(p => validateParticipant(p, rules));
  const random = seededRandom(seed);
  const participants: [RevealedCombatant, RevealedCombatant] = [publicParticipant(fighters[0]), publicParticipant(fighters[1])];
  const hp: [number, number] = [participants[0].initialHealth, participants[1].initialHealth];
  const events: (BattleAction | BattlePotion | BattleVictory)[] = [];
  const drunk = fighters.map(() => false);
  // Two-entry timestamp priority queue. First attacks occur after their full intervals.
  const next = fighters.map(p => p.snapshot.attackIntervalMs);
  const limit = rules.combat.maximumDurationMs;
  let durationMs = limit;
  let deepTurns = 0;
  while (Math.min(...next) <= limit) {
    const elapsedMs = Math.min(...next);
    const group = [0, 1].filter(i => next[i] === elapsedMs);
    // Calculate the entire group against the pre-group live fighters, before applying HP changes.
    const resolved = group.map(i => {
      const boss = policy === 'deep-final' && i === 1;
      const boosted = boss && hp[i] * 2 <= fighters[i].snapshot.maxHealth && ++deepTurns % 4 === 0;
      const cap = boss ? Math.floor(fighters[0].snapshot.maxHealth * .30) : Infinity;
      return { i, result: attack(fighters[i].snapshot, fighters[1 - i].snapshot, rules, random, boosted ? 1.15 : undefined, cap) };
    });
    for (const { i, result } of resolved) {
      const target = 1 - i;
      const healthBefore = hp[target];
      hp[target] = Math.max(0, healthBefore - result.damage);
      events.push({ kind: 'attack', sequence: events.length, elapsedMs,
        attackerId: fighters[i].id, defenderId: fighters[target].id, ...result, healthBefore, healthAfter: hp[target] });
      const potion = fighters[target].potion, maximum = fighters[target].snapshot.maxHealth;
      if (potion && !drunk[target] && hp[target] > 0 && BigInt(hp[target]) * 100n < BigInt(potion.belowPercent) * BigInt(maximum)) {
        const before = hp[target];
        hp[target] = Math.min(maximum, before + potion.heal);
        events.push({ kind: 'potion', sequence: events.length, elapsedMs, drinkerId: fighters[target].id,
          belowPercent: potion.belowPercent, healthBefore: before, healthAfter: hp[target] });
        drunk[target] = true;
      }
      const interval = fighters[i].snapshot.attackIntervalMs;
      next[i] = interval > limit - elapsedMs ? limit + 1 : elapsedMs + interval;
    }
    if (hp[0] === 0 || hp[1] === 0) { durationMs = elapsedMs; break; }
  }
  let winner: number;
  let victoryReason: BattleVictory['reason'];
  let tieBreakReason: BattleLog['tieBreakReason'] = null;
  if ((hp[0] === 0) !== (hp[1] === 0)) {
    winner = hp[0] === 0 ? 1 : 0;
    victoryReason = 'defeat';
  } else {
    // Exact fractions without cross-product overflow or floating near-equality errors.
    const left = BigInt(hp[0]) * BigInt(fighters[1].snapshot.maxHealth);
    const right = BigInt(hp[1]) * BigInt(fighters[0].snapshot.maxHealth);
    if (left === right) {
      winner = random() < 0.5 ? 0 : 1;
      victoryReason = 'tie-break';
      tieBreakReason = hp[0] === 0 ? 'simultaneous-defeat' : 'equal-health-fraction';
    } else { winner = left > right ? 0 : 1; victoryReason = 'health-fraction'; }
  }
  const winnerId = fighters[winner].id;
  events.push({ kind: 'victory', sequence: events.length, elapsedMs: durationMs,
    winnerId, loserId: fighters[1 - winner].id, reason: victoryReason });
  return freezeDomain({ battleId: input.battleId, rulesVersion: input.rulesVersion,
    participants, events, durationMs, winnerId, victoryReason, finalHp: hp, tieBreakReason });
}
