import type { BattlePotion, PartyAttack, PartyBattleLog, PartyCombatant, PartyRole, PartyVictory } from '../contracts/events.ts';
import type { NewDungeonId } from '../contracts/commands.ts';
import { attackHitProbability, criticalProbability, roundedDamage, validFighter, validParticipantPotion } from './combat.ts';
import { seededRandom } from './random.ts';
import { hasV2Economy, isRulesV3, isRulesV4 } from './rules.ts';
import { isTargetPriority, type TargetPriority, type TargetReason } from './strategy.ts';
import { freezeDomain, type DeepReadonly, type FighterSnapshot, type ParticipantPotion, type Rules, type Seed } from './types.ts';

export type SkirmishUnit = DeepReadonly<{
  id: string; gladiatorId: string | null; name: string; side: 0 | 1; role: PartyRole; seat: number | null;
  snapshot: FighterSnapshot; startingHealth?: number; potion?: ParticipantPotion; targetPriority?: TargetPriority;
}>;
export type SkirmishInput = DeepReadonly<{ battleId: string; rulesVersion: string; rules: Rules; units: SkirmishUnit[];
  dungeonTargetingVersion?: 1 }>;

const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;

function validUnit(unit: SkirmishUnit, rules: Rules): boolean {
  if (!unit || typeof unit.id !== 'string' || !unit.id || typeof unit.name !== 'string'
    || (unit.gladiatorId !== null && typeof unit.gladiatorId !== 'string')) return false;
  const { side, role, seat, snapshot, startingHealth } = unit;
  if (side === 0) {
    if (role !== 'gladiator' && role !== 'bot' && role !== 'hireling') return false;
    if (role === 'bot' && (seat === null || unit.gladiatorId !== unit.id)) return false;
    if (seat !== null && (!Number.isSafeInteger(seat) || seat < 0)) return false;
  } else if (side !== 1 || (role !== 'monster' && role !== 'major') || seat !== null) return false;
  return !!snapshot?.attributes && validFighter(snapshot, rules) && validParticipantPotion(unit.potion, snapshot.maxHealth)
    && (startingHealth === undefined || (positiveInteger(startingHealth) && startingHealth <= snapshot.maxHealth));
}

function publicParticipant(unit: SkirmishUnit): PartyCombatant {
  const { id, gladiatorId, name, side, role, seat, snapshot, startingHealth } = unit;
  const { classId, stance, maxHealth, armor, weaponDamage, attackIntervalMs, efficiency, equipmentSilhouettes } = snapshot;
  const { strength, agility, vitality, endurance, precision } = snapshot.attributes;
  // Explicit public whitelist. Never spread the private snapshot or its attributes into the log.
  return { id, gladiatorId, name, classId, stance, attributes: { strength, agility, vitality, endurance, precision },
    maxHealth, initialHealth: startingHealth ?? maxHealth, armor, weaponDamage, attackIntervalMs,
    efficiencyBasisPoints: Math.round(efficiency * 10_000), equipmentSilhouettes: [...equipmentSilhouettes], side, role, seat,
    ...(snapshot.arenaHitBonus === undefined ? {} : { arenaHitBonus: snapshot.arenaHitBonus }) };
}

function priorityTarget(reason: TargetReason, enemies: readonly number[], units: readonly SkirmishUnit[], groupHp: readonly number[]) {
  const scores = enemies.map(index => reason === 'hardest-hitter' ? units[index].snapshot.baseDamage : -units[index].snapshot.attackIntervalMs);
  const top = Math.max(...scores);
  const leaders = enemies.filter((_, index) => scores[index] === top);
  const target = leaders.reduce((lowest, enemy) => groupHp[enemy] < groupHp[lowest] ? enemy : lowest);
  return { target, unique: leaders.length === 1 };
}

/** Simulate a v2 party fight with a separate log and seeded stream. Unit order stays stable within each side. */
export function simulateSkirmish(input: SkirmishInput, seed: Seed, policy?: NewDungeonId): PartyBattleLog {
  if (!input) throw new RangeError('Invalid party combat input');
  const { battleId, rulesVersion, rules, dungeonTargetingVersion } = input;
  if (typeof battleId !== 'string' || !battleId || !rules || !hasV2Economy(rules) || rulesVersion !== rules.version
    || !rules.dungeon || !positiveInteger(rules.combat?.minimumIntervalMs) || !positiveInteger(rules.combat?.maximumDurationMs)
    || rules.combat.maximumDurationMs === Number.MAX_SAFE_INTEGER
    || (policy !== undefined && !isRulesV4(rules))
    || !Array.isArray(input.units) || input.units.length < 2 || input.units.length > 12
    || (dungeonTargetingVersion !== undefined && (!isRulesV3(rules) || dungeonTargetingVersion !== 1))) {
    throw new RangeError('Invalid party combat input');
  }
  const units: readonly SkirmishUnit[] = input.units;
  const sides: [number[], number[]] = [[], []];
  const ids = new Set<string>();
  for (const [index, unit] of units.entries()) {
    if (!validUnit(unit, rules) || ids.has(unit.id)
      || (dungeonTargetingVersion === 1 && unit.side === 0 && unit.role === 'gladiator'
        ? !isTargetPriority(unit.targetPriority) : unit.targetPriority !== undefined)) {
      throw new RangeError('Invalid private party combat snapshot');
    }
    ids.add(unit.id);
    sides[unit.side].push(index);
  }
  if (sides.some(side => side.length < 1 || side.length > 6)) throw new RangeError('Invalid party combat side size');

  const { targetWeights, sweepEvery, sweepFactor } = rules.dungeon;
  const random = seededRandom(seed);
  const participants = units.map(publicParticipant);
  const hp = participants.map(unit => unit.initialHealth);
  const events: (PartyAttack | BattlePotion | PartyVictory)[] = [];
  const drunk = units.map(() => false);
  const reportedPriority = units.map(() => false);
  const next = units.map(unit => unit.snapshot.attackIntervalMs);
  const turns = units.map(() => 0);
  const halfTurns = units.map(() => 0);
  const limit = rules.combat.maximumDurationMs;
  let durationMs = limit;
  while (Math.min(...next) <= limit) {
    const elapsedMs = Math.min(...next);
    const groupHp = hp.slice();
    const party = sides[0].filter(index => groupHp[index] > 0);
    const monsters = sides[1].filter(index => groupHp[index] > 0);
    for (const [standing, enemies] of [[party, monsters], [monsters, party]]) {
      for (const index of standing) {
        if (next[index] !== elapsedMs) continue;
        const unit = units[index];
        const attacker = unit.snapshot;
        const boss = unit.role === 'major';
        if (boss) turns[index]++;
        const atHalf = boss && groupHp[index] * 2 <= attacker.maxHealth;
        const sweep = boss && (policy === 'ashvault-foundry' ? atHalf && ++halfTurns[index] % 3 === 0 : turns[index] % sweepEvery === 0);
        const focus = boss && policy === 'skychain-bastion' && turns[index] > sweepEvery && turns[index] % sweepEvery === 1;
        let targets: readonly number[];
        let targetReason: TargetReason | undefined;
        if (sweep) targets = enemies;
        else if (focus) targets = [enemies.reduce((lowest, enemy) => {
          const share = groupHp[enemy] * units[lowest].snapshot.maxHealth;
          const previous = groupHp[lowest] * units[enemy].snapshot.maxHealth;
          return share < previous || share === previous && units[enemy].seat! < units[lowest].seat! ? enemy : lowest;
        })];
        else if (unit.side === 0) {
          const reason = unit.targetPriority;
          if (enemies.length > 1 && reason && reason !== 'lowest-health') {
            const { target, unique } = priorityTarget(reason, enemies, units, groupHp);
            targets = [target];
            if (unique && !reportedPriority[index]) {
              reportedPriority[index] = true;
              targetReason = reason;
            }
          } else targets = [enemies.reduce((lowest, enemy) => groupHp[enemy] < groupHp[lowest] ? enemy : lowest)];
        } else if (enemies.length === 1) targets = enemies;
        else {
          const weights = enemies.map(enemy => targetWeights[units[enemy].snapshot.stance]);
          const draw = random() * weights.reduce((sum, weight) => sum + weight, 0);
          let running = 0;
          targets = [enemies[weights.findIndex(weight => (running += weight) > draw)]];
        }

        // Targets and scheduled attackers use pre-group health. The visible deltas use the actual event order.
        for (const target of targets) {
          const defender = units[target].snapshot;
          const hit = random() < attackHitProbability(attacker, defender, rules);
          const criticalRoll = random();
          const critical = hit && criticalRoll < criticalProbability(attacker.attributes.precision, rules);
          const cap = boss && policy ? Math.floor(defender.maxHealth * .30) : Infinity;
          const damage = hit ? Math.min(cap, roundedDamage(attacker, defender, rules, critical, sweep ? sweepFactor : 1)) : 0;
          if (!Number.isSafeInteger(damage) || damage < 0) throw new RangeError('Unsafe combat damage');
          const healthBefore = hp[target];
          const healthAfter = Math.max(0, healthBefore - damage);
          hp[target] = healthAfter;
          events.push({ kind: 'attack', sequence: events.length, elapsedMs, attackerId: unit.id, defenderId: units[target].id,
            hit, critical, defend: hit && defender.stance === 'defensive', evade: !hit, damage, healthBefore, healthAfter, sweep,
            ...(targetReason === undefined ? {} : { targetReason }) });
          const potion = units[target].potion, maximum = defender.maxHealth;
          if (potion && !drunk[target] && hp[target] > 0 && BigInt(hp[target]) * 100n < BigInt(potion.belowPercent) * BigInt(maximum)) {
            const before = hp[target];
            hp[target] = Math.min(maximum, before + potion.heal);
            events.push({ kind: 'potion', sequence: events.length, elapsedMs, drinkerId: units[target].id,
              belowPercent: potion.belowPercent, healthBefore: before, healthAfter: hp[target] });
            drunk[target] = true;
          }
        }
        const interval = attacker.attackIntervalMs;
        next[index] = interval > limit - elapsedMs ? limit + 1 : elapsedMs + interval;
      }
    }
    if (sides.some(side => side.every(index => hp[index] === 0))) { durationMs = elapsedMs; break; }
    for (let index = 0; index < units.length; index++) if (hp[index] === 0) next[index] = limit + 1;
  }

  const totals = sides.map(side => side.reduce((sum, index) => ({
    health: sum.health + BigInt(hp[index]), maximum: sum.maximum + BigInt(units[index].snapshot.maxHealth),
  }), { health: 0n, maximum: 0n }));
  const [party, monsters] = totals;
  let winnerSide: 0 | 1;
  let victoryReason: PartyBattleLog['victoryReason'];
  let tieBreakReason: PartyBattleLog['tieBreakReason'] = null;
  if ((party.health === 0n) !== (monsters.health === 0n)) {
    winnerSide = party.health === 0n ? 1 : 0;
    victoryReason = 'defeat';
  } else {
    const left = party.health * monsters.maximum, right = monsters.health * party.maximum;
    if (left === right) {
      winnerSide = random() < 0.5 ? 0 : 1;
      victoryReason = 'tie-break';
      tieBreakReason = party.health === 0n ? 'simultaneous-defeat' : 'equal-health-fraction';
    } else {
      winnerSide = left > right ? 0 : 1;
      victoryReason = 'health-fraction';
    }
  }
  events.push({ kind: 'victory', sequence: events.length, elapsedMs: durationMs, winnerSide, reason: victoryReason });
  return freezeDomain({ battleId, rulesVersion, participants, events, durationMs, winnerSide, victoryReason, finalHp: hp, tieBreakReason });
}
