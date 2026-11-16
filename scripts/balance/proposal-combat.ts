// Offline adapters for per-attacker critical damage. The retained engines accept one shared multiplier.
// Precompute their exact rounded damage, then retain their scheduling, RNG draw order and tie rules.
import { criticalProbability, hitProbability, roundedDamage } from '../../supabase/functions/_shared/domain/combat.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import type { SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import type { FighterSnapshot, Rules } from '../../supabase/functions/_shared/domain/types.ts';

export type CombatPolicy = {
  rules: Rules;
  criticalDamagePerPrecision: number;
  maximumCriticalDamage: number;
};
export type AttackControl = { criticalPrecision?: number; hitPrecision?: number };
export type SimulationFighter = FighterSnapshot & { arenaHitBonus?: number };
export type AttackProfile = { hit: number; critical: number; normalDamage: number; criticalDamage: number; sweepDamage: number; sweepCriticalDamage: number };
export type AttackTotals = { attacks: number; hits: number; criticals: number; damage: number; criticalDamage: number };
export type FightResult = {
  winner: number;
  finalHp: number[];
  durationMs: number;
  victoryReason: 'defeat' | 'health-fraction' | 'tie-break';
  tieBreakReason: 'simultaneous-defeat' | 'equal-health-fraction' | null;
  totals: AttackTotals[];
};

export function criticalMultiplier(precision: number, policy: CombatPolicy): number {
  // Hundredths keep the proposed .01-per-Precision rule stable at integer Precision.
  return Math.min(policy.maximumCriticalDamage,
    Number((policy.rules.combat.criticalDamage + policy.criticalDamagePerPrecision * precision).toFixed(8)));
}

export function attackProfile(attacker: FighterSnapshot, defender: FighterSnapshot, policy: CombatPolicy, control: AttackControl = {}): AttackProfile {
  const rules = { ...policy.rules, combat: { ...policy.rules.combat, criticalDamage: criticalMultiplier(attacker.attributes.precision, policy) } } as Rules;
  const sweepFactor = 'dungeon' in rules ? rules.dungeon.sweepFactor : 1;
  const accuracy = (attacker as SimulationFighter).arenaHitBonus ?? 0;
  const hitPrecision = control.hitPrecision ?? attacker.attributes.precision + accuracy / rules.combat.hitPrecision;
  return {
    hit: hitProbability(hitPrecision, defender.attributes.agility, rules),
    critical: criticalProbability(control.criticalPrecision ?? attacker.attributes.precision, rules),
    normalDamage: roundedDamage(attacker, defender, rules, false),
    criticalDamage: roundedDamage(attacker, defender, rules, true),
    sweepDamage: roundedDamage(attacker, defender, rules, false, sweepFactor),
    sweepCriticalDamage: roundedDamage(attacker, defender, rules, true, sweepFactor),
  };
}

const emptyTotals = (): AttackTotals => ({ attacks: 0, hits: 0, criticals: 0, damage: 0, criticalDamage: 0 });

function attack(profile: AttackProfile, random: () => number, totals: AttackTotals, sweep = false): number {
  const hit = random() < profile.hit;
  const criticalRoll = random(); // Consume this draw on a miss too, as both retained engines do.
  const critical = hit && criticalRoll < profile.critical;
  const damage = hit ? (sweep ? (critical ? profile.sweepCriticalDamage : profile.sweepDamage)
    : (critical ? profile.criticalDamage : profile.normalDamage)) : 0;
  totals.attacks++;
  if (hit) totals.hits++;
  if (critical) { totals.criticals++; totals.criticalDamage += damage; }
  totals.damage += damage;
  return damage;
}

function victory(health: readonly number[], maxima: readonly number[], random: () => number) {
  if ((health[0] === 0) !== (health[1] === 0)) {
    return { winner: health[0] === 0 ? 1 : 0, victoryReason: 'defeat' as const, tieBreakReason: null };
  }
  const left = BigInt(health[0]) * BigInt(maxima[1]);
  const right = BigInt(health[1]) * BigInt(maxima[0]);
  if (left === right) return { winner: random() < 0.5 ? 0 : 1, victoryReason: 'tie-break' as const,
    tieBreakReason: health[0] === 0 ? 'simultaneous-defeat' as const : 'equal-health-fraction' as const };
  return { winner: left > right ? 0 : 1, victoryReason: 'health-fraction' as const, tieBreakReason: null };
}

export function prepareDuel(fighters: readonly [FighterSnapshot, FighterSnapshot], policy: CombatPolicy,
  controls: readonly [AttackControl, AttackControl] = [{}, {}]) {
  const profiles = fighters.map((fighter, index) => attackProfile(fighter, fighters[1 - index], policy, controls[index]));
  return (seed: string, swap = false, startingHealth = fighters.map(fighter => fighter.maxHealth)): FightResult => {
    const order = swap ? [1, 0] : [0, 1];
    const random = seededRandom(seed);
    const hp = startingHealth.slice();
    const next = fighters.map(fighter => fighter.attackIntervalMs);
    const totals = fighters.map(emptyTotals);
    const limit = policy.rules.combat.maximumDurationMs;
    let durationMs = limit;
    while (Math.min(...next) <= limit) {
      const elapsed = Math.min(...next);
      // Resolve the entire timestamp group, even if its first attack defeats its second attacker.
      for (const index of order) {
        if (next[index] !== elapsed) continue;
        hp[1 - index] = Math.max(0, hp[1 - index] - attack(profiles[index], random, totals[index]));
        next[index] = elapsed + fighters[index].attackIntervalMs;
      }
      if (hp.includes(0)) { durationMs = elapsed; break; }
    }
    // Equal-health tie draws select a participant in the received order.
    const result = victory(order.map(index => hp[index]), order.map(index => fighters[index].maxHealth), random);
    return { ...result, winner: order[result.winner], finalHp: hp, durationMs, totals };
  };
}

export function prepareParty(units: readonly SkirmishUnit[], policy: CombatPolicy) {
  if (!('dungeon' in policy.rules)) throw new RangeError('Party simulation requires dungeon rules');
  const { targetWeights, sweepEvery } = policy.rules.dungeon;
  const sides = [units.flatMap((unit, index) => unit.side === 0 ? [index] : []),
    units.flatMap((unit, index) => unit.side === 1 ? [index] : [])];
  const profiles = units.map(attacker => units.map(defender => attackProfile(attacker.snapshot, defender.snapshot, policy)));
  return (seed: string, startingHealth = units.map(unit => unit.startingHealth ?? unit.snapshot.maxHealth)): FightResult => {
    const random = seededRandom(seed);
    const hp = startingHealth.slice();
    const next = units.map(unit => unit.snapshot.attackIntervalMs);
    const turns = units.map(() => 0);
    const totals = units.map(emptyTotals);
    const limit = policy.rules.combat.maximumDurationMs;
    let durationMs = limit;
    while (Math.min(...next) <= limit) {
      const elapsed = Math.min(...next);
      const before = hp.slice();
      const standing = sides.map(side => side.filter(index => before[index] > 0));
      for (const side of [0, 1]) for (const index of standing[side]) {
        if (next[index] !== elapsed) continue;
        const enemies = standing[1 - side];
        const sweep = units[index].role === 'major' && ++turns[index] % sweepEvery === 0;
        let targets: readonly number[];
        if (sweep) targets = enemies;
        else if (side === 0) targets = [enemies.reduce((lowest, enemy) => before[enemy] < before[lowest] ? enemy : lowest)];
        else if (enemies.length === 1) targets = enemies;
        else {
          const weights = enemies.map(enemy => targetWeights[units[enemy].snapshot.stance]);
          const draw = random() * weights.reduce((sum, weight) => sum + weight, 0);
          let running = 0;
          targets = [enemies[weights.findIndex(weight => (running += weight) > draw)]];
        }
        for (const target of targets) hp[target] = Math.max(0, hp[target] - attack(profiles[index][target], random, totals[index], sweep));
        next[index] = elapsed + units[index].snapshot.attackIntervalMs;
      }
      if (sides.some(side => side.every(index => hp[index] === 0))) { durationMs = elapsed; break; }
      for (let index = 0; index < hp.length; index++) if (hp[index] === 0) next[index] = limit + 1;
    }
    const health = sides.map(side => side.reduce((sum, index) => sum + hp[index], 0));
    const maxima = sides.map(side => side.reduce((sum, index) => sum + units[index].snapshot.maxHealth, 0));
    return { ...victory(health, maxima, random), finalHp: hp, durationMs, totals };
  };
}
