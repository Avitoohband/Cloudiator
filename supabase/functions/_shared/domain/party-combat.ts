import type { BattleAbility, BattleAction, BattleLog, BattlePotion, PartyAttack, PartyBattleLog, PartyCombatant, PartyRole, PartyVictory } from '../contracts/events.ts';
import type { NewDungeonId } from '../contracts/commands.ts';
import type { RaidCueId } from '../contracts/raids.ts';
import { attackHitProbability, criticalProbability, roundedDamage, validFighter, validParticipantPotion } from './combat.ts';
import { isSpiritAbility, PveAbilities, RALLY_FACTOR, SPIRIT_FACTOR, WEAPON_CAST_FACTORS } from './pve-abilities.ts';
import { pveHit } from './pve-damage.ts';
import { isElementProfile, isPveRole, isPveVersion, PVE_VERSION, type ElementProfile, type ElementAttack, type PveRole } from './pve-profile.ts';
import type { HardBossAction } from './hard-mode.ts';
import { seededRandom } from './random.ts';
import { hasV2Economy, isRulesV3, isRulesV4 } from './rules.ts';
import { isTargetPriority, type TargetPriority, type TargetReason } from './strategy.ts';
import { freezeDomain, type BattleInput, type DeepReadonly, type FighterSnapshot, type ParticipantPotion, type Rules, type Seed } from './types.ts';

export type SkirmishUnit = DeepReadonly<{
  id: string; gladiatorId: string | null; name: string; side: 0 | 1; role: PartyRole; seat: number | null;
  snapshot: FighterSnapshot; startingHealth?: number; potion?: ParticipantPotion; targetPriority?: TargetPriority;
  pveRole?: PveRole; elements?: ElementProfile; hasBow?: boolean;
}>;
export type SkirmishInput = DeepReadonly<{ battleId: string; rulesVersion: string; rules: Rules; units: SkirmishUnit[];
  dungeonTargetingVersion?: 1; pveVersion?: typeof PVE_VERSION }>;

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
    ...(snapshot.arenaHitBonus === undefined ? {} : { arenaHitBonus: snapshot.arenaHitBonus }),
    ...(unit.pveRole === undefined ? {} : { pveRole: unit.pveRole }), ...(unit.elements === undefined ? {} : { elements: unit.elements }) };
}

function priorityTarget(reason: TargetReason, enemies: readonly number[], units: readonly SkirmishUnit[], groupHp: readonly number[]) {
  const scores = enemies.map(index => reason === 'hardest-hitter' ? units[index].snapshot.baseDamage : -units[index].snapshot.attackIntervalMs);
  const top = Math.max(...scores);
  const leaders = enemies.filter((_, index) => scores[index] === top);
  const target = leaders.reduce((lowest, enemy) => groupHp[enemy] < groupHp[lowest] ? enemy : lowest);
  return { target, unique: leaders.length === 1 };
}

function validPveUnit(unit: SkirmishUnit, enabled: boolean): boolean {
  const human = unit.side === 0 && unit.role === 'gladiator';
  return (unit.pveRole === undefined || (enabled && human && unit.seat !== null && isPveRole(unit.pveRole)))
    && (unit.elements === undefined || (enabled && (human || unit.side === 1) && isElementProfile(unit.elements)))
    && (unit.hasBow === undefined || (enabled && human && typeof unit.hasBow === 'boolean'));
}

type RaidBossPolicy = { kind: 'ironwake' | 'aerie'; normalStrike?: number; cue(elapsedMs: number, cue: RaidCueId): void };

/** Simulate a v2 party fight with a separate log and seeded stream. Unit order stays stable within each side. */
export function simulateSkirmish(input: SkirmishInput, seed: Seed,
  policy?: NewDungeonId | 'deep-final' | RaidBossPolicy, hard?: HardBossAction): PartyBattleLog {
  if (!input) throw new RangeError('Invalid party combat input');
  const { battleId, rulesVersion, rules, dungeonTargetingVersion, pveVersion } = input;
  const pve = pveVersion !== undefined;
  const raid = typeof policy === 'object' ? policy : undefined;
  const deepFinal = policy === 'deep-final';
  const rage = hard?.rage;
  if (typeof battleId !== 'string' || !battleId || !rules || !hasV2Economy(rules) || rulesVersion !== rules.version
    || !rules.dungeon || !positiveInteger(rules.combat?.minimumIntervalMs) || !positiveInteger(rules.combat?.maximumDurationMs)
    || rules.combat.maximumDurationMs === Number.MAX_SAFE_INTEGER
    || ((policy !== undefined || hard !== undefined) && !isRulesV4(rules))
    || (raid && (hard !== undefined || !pve || !['ironwake', 'aerie'].includes(raid.kind) || typeof raid.cue !== 'function'
      || (raid.normalStrike !== undefined && (raid.kind !== 'ironwake' || !positiveInteger(raid.normalStrike)))))
    || !Array.isArray(input.units) || input.units.length < 2 || input.units.length > 12
    || (pve && !isPveVersion(pveVersion, rulesVersion))
    || (dungeonTargetingVersion !== undefined && (!isRulesV3(rules) || dungeonTargetingVersion !== 1))) {
    throw new RangeError('Invalid party combat input');
  }
  if (rage !== undefined && (!deepFinal || !pve || !Number.isSafeInteger(rage.afterMs) || rage.afterMs < 0
    || !positiveInteger(rage.everyMs) || !positiveInteger(rage.maxSteps)
    || ![rage.damageStep, rage.intervalStep].every(step => Number.isFinite(step) && step >= 0))) {
    throw new RangeError('Invalid Hard Deep rage');
  }
  const units: readonly SkirmishUnit[] = input.units;
  const sides: [number[], number[]] = [[], []];
  const ids = new Set<string>();
  for (const [index, unit] of units.entries()) {
    if (!validUnit(unit, rules) || !validPveUnit(unit, pve) || ids.has(unit.id)
      || (dungeonTargetingVersion === 1 && unit.side === 0 && unit.role === 'gladiator'
        ? !isTargetPriority(unit.targetPriority) : unit.targetPriority !== undefined)) {
      throw new RangeError('Invalid private party combat snapshot');
    }
    ids.add(unit.id);
    sides[unit.side].push(index);
  }
  if (sides.some(side => side.length < 1 || side.length > 6)) throw new RangeError('Invalid party combat side size');
  if (raid && (sides[1].length !== 1 || units[sides[1][0]].role !== 'major')) throw new RangeError('Invalid raid boss snapshot');

  const { targetWeights, sweepEvery, sweepFactor } = rules.dungeon;
  const random = seededRandom(seed);
  const participants = units.map(publicParticipant);
  const hp = participants.map(unit => unit.initialHealth);
  const events: (PartyAttack | BattlePotion | PartyVictory | BattleAbility)[] = [];
  const drunk = units.map(() => false);
  const reportedPriority = units.map(() => false);
  const next = units.map(unit => unit.snapshot.attackIntervalMs);
  const turns = units.map(() => 0);
  const abilities = pve && units.some(unit => unit.pveRole) ? new PveAbilities(units) : undefined;
  const halfTurns = units.map(() => 0);
  let secondPhase = false, openGuard = -1;
  const limit = rules.combat.maximumDurationMs;
  let durationMs = limit;
  while (true) {
    const elapsedMs = Math.min(Math.min(...next), abilities?.nextStrike() ?? Infinity);
    if (elapsedMs > limit) break;
    const groupHp = hp.slice();
    const party = sides[0].filter(index => groupHp[index] > 0);
    const monsters = sides[1].filter(index => groupHp[index] > 0);
    let openAfterBatch = -1;
    const major = monsters[0];
    if (raid?.kind === 'aerie' && major !== undefined && next[major] === elapsedMs) {
      const action = turns[major] % 6 + 1;
      if (action === 1 && groupHp[major] * 2 <= units[major].snapshot.maxHealth) secondPhase = true;
      if (action === 6 && openGuard !== -1) {
        openGuard = -1;
        raid.cue(elapsedMs, 'guard-close');
      }
    }
    const announce = (event: Omit<BattleAbility, 'kind' | 'sequence' | 'elapsedMs'>) =>
      events.push({ kind: 'ability', sequence: events.length, elapsedMs, ...event });
    const casts = abilities?.begin(elapsedMs, party, monsters.length, next, announce);
    const lowestHealth = (enemies: readonly number[]) => enemies.reduce((lowest, enemy) => groupHp[enemy] < groupHp[lowest] ? enemy : lowest);
    const aim = (index: number, enemies: readonly number[]) => {
      const reason = units[index].targetPriority;
      if (enemies.length > 1 && reason && reason !== 'lowest-health') {
        const { target, unique } = priorityTarget(reason, enemies, units, groupHp);
        if (unique && !reportedPriority[index]) { reportedPriority[index] = true; return { target, reason }; }
        return { target };
      }
      return { target: lowestHealth(enemies) };
    };
    const attack = (index: number, target: number, options: { sweep: boolean; factor: number; element?: ElementAttack;
      targetReason?: TargetReason; linked?: BattleAction['pveAbility']; shield?: ReturnType<PveAbilities['consumeShield']>; spirit?: true;
      baseDamage?: number }) => {
      const unit = units[index], seenDefender = units[target].snapshot;
      const attacker = options.baseDamage === undefined ? unit.snapshot : { ...unit.snapshot, baseDamage: options.baseDamage };
      const defender = target === openGuard ? { ...seenDefender, armor: seenDefender.armor * .75 } : seenDefender;
      const hit = random() < attackHitProbability(attacker, defender, rules);
      const criticalRoll = options.spirit ? 1 : random();
      const critical = hit && criticalRoll < criticalProbability(attacker.attributes.precision, rules);
      const protection = hit && unit.side === 1 ? abilities?.protect(elapsedMs, target, options.shield) : undefined;
      const result = hit && pve ? pveHit(attacker, defender, rules, critical, { factor: options.factor,
        attack: options.element, defender: units[target].elements, protectionBasisPoints: protection?.basisPoints, major: unit.role === 'major' }) : undefined;
      const cap = unit.role === 'major' && (policy || hard) ? Math.floor(defender.maxHealth * .30) : Infinity;
      const damage = result?.damage ?? (hit ? Math.min(cap, roundedDamage(attacker, defender, rules, critical, options.factor)) : 0);
      if (!Number.isSafeInteger(damage) || damage < 0) throw new RangeError('Unsafe combat damage');
      const healthBefore = hp[target];
      const healthAfter = Math.max(0, healthBefore - damage);
      hp[target] = healthAfter;
      events.push({ kind: 'attack', sequence: events.length, elapsedMs, attackerId: unit.id, defenderId: units[target].id,
        hit, critical, defend: hit && defender.stance === 'defensive', evade: !hit, damage, healthBefore, healthAfter, sweep: options.sweep,
        ...(options.targetReason === undefined ? {} : { targetReason: options.targetReason }),
        ...(result?.elemental ? { elemental: result.elemental } : {}), ...(options.linked ? { pveAbility: options.linked } : {}),
        ...(protection && result?.prevented ? { protection: { ability: protection.ability, sourceId: units[protection.caster].id,
          prevented: result.prevented } } : {}) });
      const potion = units[target].potion, maximum = defender.maxHealth;
      if (potion && !drunk[target] && hp[target] > 0 && BigInt(hp[target]) * 100n < BigInt(potion.belowPercent) * BigInt(maximum)) {
        const before = hp[target];
        hp[target] = Math.min(maximum, before + potion.heal);
        events.push({ kind: 'potion', sequence: events.length, elapsedMs, drinkerId: units[target].id,
          belowPercent: potion.belowPercent, healthBefore: before, healthAfter: hp[target] });
        drunk[target] = true;
      }
    };
    for (const [standing, enemies] of [[party, monsters], [monsters, party]]) {
      for (const index of standing) {
        if (next[index] !== elapsedMs) continue;
        const unit = units[index];
        const boss = unit.role === 'major';
        const quicker = boss && hard?.quickerAfterHalf !== undefined
          && groupHp[index] * 2 <= unit.snapshot.maxHealth;
        const baseInterval = quicker ? Math.max(1, Math.round(unit.snapshot.attackIntervalMs * hard!.quickerAfterHalf!)) : unit.snapshot.attackIntervalMs;
        // Rage takes effect on this strike and its next scheduled interval. Earlier attacks retain their timing.
        const rageSteps = boss && rage && elapsedMs >= rage.afterMs
          ? Math.min(rage.maxSteps, 1 + Math.floor((elapsedMs - rage.afterMs) / rage.everyMs)) : 0;
        const interval = rageSteps
          ? Math.max(rules.combat.minimumIntervalMs, Math.round(baseInterval / (1 + rageSteps * rage!.intervalStep))) : baseInterval;
        const rageDamage = rageSteps ? 1 + rageSteps * rage!.damageStep : 1;
        next[index] = interval > limit - elapsedMs ? limit + 1 : elapsedMs + interval;
        const cast = casts?.get(index);
        if (isSpiritAbility(cast)) continue;
        if (boss) turns[index]++;
        const atThreshold = boss && groupHp[index] * 100 <= unit.snapshot.maxHealth * (hard?.ashvaultTriggerPercent ?? 50);
        if (atThreshold) halfTurns[index]++;
        const dragonAction = boss && raid?.kind === 'aerie' ? (turns[index] - 1) % 6 + 1 : 0;
        if (dragonAction === 3 || (dragonAction === 1 && secondPhase)) {
          raid!.cue(elapsedMs, dragonAction === 3 ? 'breath-warning' : 'wing-warning');
          continue;
        }
        const breath = dragonAction === 4, wing = dragonAction === 2 && secondPhase;
        if (breath) { raid!.cue(elapsedMs, 'breath'); openAfterBatch = index; }
        if (wing) raid!.cue(elapsedMs, 'wing-sweep');
        const cadence = hard?.sweepEvery ?? sweepEvery;
        const sweep = dragonAction ? breath || wing : boss && !deepFinal &&
          (policy === 'ashvault-foundry' ? atThreshold && halfTurns[index] % 3 === 0 : turns[index] % cadence === 0);
        if (boss && raid?.kind === 'ironwake') {
          if (turns[index] % sweepEvery === sweepEvery - 1) raid.cue(elapsedMs, 'chain-warning');
          if (sweep) raid.cue(elapsedMs, 'chain-sweep');
        }
        const boosted = deepFinal && atThreshold && halfTurns[index] % (hard?.deepBoostEvery ?? 4) === 0;
        const postSweepFocus = boss && policy === 'skychain-bastion' && turns[index] > cadence && turns[index] % cadence === 1;
        let targets: readonly number[];
        let targetReason: TargetReason | undefined;
        // Stand Firm can redirect an ordinary attack. The Chain Marshal's scripted follow-up picks its own target.
        if (sweep) targets = enemies;
        else if (postSweepFocus) targets = [enemies.reduce((lowest, enemy) => {
          const share = groupHp[enemy] * units[lowest].snapshot.maxHealth;
          const previous = groupHp[lowest] * units[enemy].snapshot.maxHealth;
          return share < previous || share === previous && units[enemy].seat! < units[lowest].seat! ? enemy : lowest;
        })];
        else if (unit.side === 0) {
          const { target, reason } = aim(index, enemies);
          targets = cast === 'split-shot' ? [target, lowestHealth(enemies.filter(enemy => enemy !== target))] : [target];
          targetReason = reason;
        } else if (enemies.length === 1) targets = enemies;
        else {
          const weights = enemies.map(enemy => targetWeights[units[enemy].snapshot.stance]);
          const draw = random() * weights.reduce((sum, weight) => sum + weight, 0);
          let running = 0;
          const target = enemies[weights.findIndex(weight => (running += weight) > draw)];
          targets = [abilities?.taunted(elapsedMs, enemies) ?? target];
        }
        if (cast) announce({ casterId: unit.id, ability: cast, targetId: units[targets[0]].id });
        const rally = abilities?.rallySource(elapsedMs, index);
        const linked: BattleAction['pveAbility'] = cast ? { ability: cast, sourceId: unit.id }
          : rally ? { ability: 'rally', sourceId: rally } : undefined;
        const shield = sweep ? abilities?.consumeShield(elapsedMs) : undefined;
        // Targets and scheduled attackers use pre-group health. The visible deltas use the actual event order.
        targets.forEach((target, shot) => {
          const base = cast ? (WEAPON_CAST_FACTORS[cast] as readonly number[])[shot]
            : breath ? .6 : wing ? .55 : sweep ? sweepFactor : boosted ? 1.15 : 1;
          const factor = base * rageDamage;
          attack(index, target, { sweep, factor: rally ? Math.round(factor * RALLY_FACTOR * 10_000) / 10_000 : factor,
            element: breath ? { element: 'ember', basisPoints: 3500 } : unit.elements?.attack,
            baseDamage: boss && !sweep ? raid?.normalStrike : undefined,
            targetReason: shot === 0 ? targetReason : undefined, linked, shield });
        });
      }
    }
    for (const spirit of abilities?.spiritsAt(elapsedMs, party) ?? []) {
      const { target, reason } = aim(spirit.caster, monsters);
      const element = spirit.ability === 'call-ember-spirit' ? 'ember' : 'frost';
      attack(spirit.caster, target, { sweep: false, factor: SPIRIT_FACTOR, element: { element, basisPoints: 10_000 },
        linked: { ability: spirit.ability, sourceId: units[spirit.caster].id }, targetReason: reason, spirit: true });
    }
    if (openAfterBatch !== -1) {
      openGuard = openAfterBatch;
      raid!.cue(elapsedMs, 'guard-open');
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
  return freezeDomain({ battleId, rulesVersion, participants, events, durationMs, winnerSide, victoryReason, finalHp: hp, tieBreakReason,
    ...(pveVersion === undefined ? {} : { pveVersion }) });
}

/** One-on-one expedition projection of the PvE engine. The Arena duel entry point never selects it. */
export function simulatePveExpeditionFight(input: BattleInput, seed: Seed,
  player: Pick<SkirmishUnit, 'pveRole' | 'elements' | 'hasBow'>, enemy: ElementProfile | undefined, policy?: 'deep-final', hard?: HardBossAction): BattleLog {
  const { battleId, rulesVersion, rules, fighters } = input;
  const log = simulateSkirmish({ battleId, rulesVersion, rules, pveVersion: PVE_VERSION, units: [
    { ...fighters[0], side: 0, role: 'gladiator', seat: 0, ...player },
    { ...fighters[1], side: 1, role: policy === 'deep-final' ? 'major' : 'monster', seat: null, elements: enemy },
  ] }, seed, policy, hard);
  const winnerId = fighters[log.winnerSide].id;
  const loserId = fighters[1 - log.winnerSide].id;
  const reveal = ({ side: _side, role: _role, seat: _seat, ...participant }: PartyCombatant) => participant;
  const events = log.events.map(event => {
    if (event.kind === 'victory') {
      const { winnerSide: _, ...duel } = event;
      return { ...duel, winnerId, loserId };
    }
    if (event.kind === 'attack') {
      const { sweep: _sweep, targetReason: _targetReason, ...duel } = event;
      return duel;
    }
    return event;
  });
  return freezeDomain({ battleId, rulesVersion, pveVersion: PVE_VERSION,
    participants: [reveal(log.participants[0]), reveal(log.participants[1])] as const, events,
    durationMs: log.durationMs, winnerId, victoryReason: log.victoryReason,
    finalHp: [log.finalHp[0], log.finalHp[1]] as const, tieBreakReason: log.tieBreakReason });
}
