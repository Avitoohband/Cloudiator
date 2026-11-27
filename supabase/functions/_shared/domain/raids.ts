import type { RaidContent, RaidCue, RaidFight, RaidMode } from '../contracts/raids.ts';
import { DEEP_DEPTHS, PVE_DUNGEONS } from './catalog-v2.ts';
import { entryArmor, frozenDungeonHumanFighter, helperAllocations, hiredFighter, hiredRolesFor, monsterFighter, type DungeonSeat } from './dungeon.ts';
import type { LootGrant } from './inventory.ts';
import { simulateSkirmish, type SkirmishUnit } from './party-combat.ts';
import { participantPotion } from './potions.ts';
import { pveGearLoot, salvageLoot } from './pve-loot.ts';
import { buildElementProfile, effectivePveBuild, hasPveBow, PVE_VERSION } from './pve-profile.ts';
import { PVE_SOLO_TUNING } from './pve-solo-tuning.ts';
import { seededRandom } from './random.ts';
import { isRulesV4, requireRetained } from './rules.ts';
import { isTargetPriority } from './strategy.ts';
import { freezeDomain, type DeepReadonly, type DungeonMonster, type Rules } from './types.ts';

export const RAIDS = freezeDomain({
  'ironwake-redoubt': { name: 'Ironwake Redoubt', level: 27, stamina: 60, duration: 160, minutes: [16, 40, 64, 104, 144] },
  'cinder-aerie': { name: 'The Cinder Aerie', level: 30, stamina: 40, duration: 80, minutes: [16, 32, 48, 64] },
} as const);

type HumanSeat = Extract<DungeonSeat, { kind: 'human' }>;
type MemberProgress = { gladiatorId: string; activityId: string; entered: number[]; won: number[]; potionsUsed: number };
export type RaidCarry = DeepReadonly<{ units: { id: string; hp: number }[]; members: MemberProgress[]; defeated: boolean }>;
export type RaidSegmentInput = DeepReadonly<{ kind: 'raid-segment'; runId: string; recipeVersion: 1; content: RaidContent; mode: RaidMode;
  segment: 1 | 2; startSlotIndex: number; slotIndex: number; rulesVersion: 'v4'; seed: string; seats: DungeonSeat[]; carry?: RaidCarry }>;
export type RaidMemberOutcome = MemberProgress & { bossEntered: boolean; result: 'victory' | 'defeat';
  rewards: { xp: number; money: number; loot: LootGrant[] } };
export type RaidSegmentPlan = DeepReadonly<{ runId: string; recipeVersion: 1; content: RaidContent; mode: RaidMode;
  segment: 1 | 2; stages: RaidFight[]; carry: RaidCarry; outcomes?: RaidMemberOutcome[] }>;

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const validInt = (value: number, min: number, max: number) => Number.isSafeInteger(value) && value >= min && value <= max;
const ironwakeFoes = [['Gate sentry', 'Gate sentry'], ['Winch runner', 'Winch guard'], ['Floodwall sentry', 'Wall archer'],
  ['Yard runner', 'Ironwake Captain', 'Yard archer']];
const aerieFoes = [['Cinder runner', 'Cinder runner', 'Cinder runner'], ['Cinder runner', 'Cinder runner', 'Hatch guard'],
  ['Hatch guard', 'Ashcaller', 'Ashcaller']];

function raidEnemies(content: RaidContent, mode: RaidMode, armors: readonly number[], rules: Rules): SkirmishUnit[][] {
  if (!isRulesV4(rules)) throw new RangeError('Unsupported raid rules');
  const dragon = content === 'cinder-aerie';
  const level = RAIDS[content].level;
  const skychain = PVE_DUNGEONS['skychain-bastion'];
  const runner = skychain.rooms[0][0], guard = skychain.rooms[1][2], caster = skychain.rooms[2][1];
  const name = dragon ? 'Veyr, the Ashwing' : 'Ironwake Keeper';
  const scaled = (foe: DungeonMonster, hp: number, damage: number) => ({ ...foe, maxHp: Math.round(foe.maxHp * hp), damage: Math.round(foe.damage * damage) });
  let rooms: DungeonMonster[][];
  if (mode === 'solo') {
    const deep = { ...DEEP_DEPTHS[25].enemies[3], ...PVE_SOLO_TUNING['deep-25']![3] };
    const firstFour = [.60, .75, .65, .85].map((factor, index) => [{ ...scaled(deep, factor, [.80, .85, .85, .95][index]), armor: deep.armor - 2 }]);
    rooms = [...firstFour, [{ ...deep, name, maxHp: 935, damage: 44 }]];
  } else {
    const armor = Math.min(35, Math.max(10, entryArmor(armors, rules)));
    const [low, mid, high] = skychain.majorKnots;
    const hp = armor <= 20 ? low + (armor - 10) * (mid - low) / 10 : mid + (armor - 20) * (high - mid) / 15;
    const starting = scaled({ ...skychain.major, name, maxHp: hp }, (dragon ? 1.12 : 1.08) * (mode === 'challenge' ? 1.02 : 1), dragon ? 1.08 : 1.05);
    const boss = scaled(starting, dragon ? .95 : .85, dragon ? 1.425 : 1.275);
    const passages = dragon ? [[runner, runner, runner], [runner, runner, guard], [guard, caster, caster]]
      .map(room => room.map(foe => scaled(foe, 1.08, 1.05))) : [[runner, runner], [runner, guard], [runner, caster], [runner, guard, caster]];
    rooms = [...passages, [boss]];
  }
  return rooms.map((room, index) => room.map((foe, position): SkirmishUnit => {
    const major = index === rooms.length - 1;
    const foeName = major ? name : (dragon ? aerieFoes : ironwakeFoes)[index][position];
    return { id: `enemy:${index}:${position}`, gladiatorId: null, name: foeName, side: 1, seat: null, role: major ? 'major' : 'monster',
      snapshot: monsterFighter({ ...foe, attributes: helperAllocations(level) }, rules),
      ...(dragon && major ? { elements: { resistances: { ember: 2500, frost: -1500 } } } : {}) };
  }));
}

function frozenParty(input: RaidSegmentInput, rules: Rules): { humans: HumanSeat[]; units: SkirmishUnit[] } {
  if (!isRulesV4(rules) || !Array.isArray(input.seats) || input.seats.length < 1 || input.seats.length > 3) throw new RangeError('Invalid raid seats');
  const humans: HumanSeat[] = [], units: SkirmishUnit[] = [];
  const suppliedHelpers = [];
  const gladiators = new Set<string>(), activities = new Set<string>();
  for (const [index, seat] of input.seats.entries()) {
    if (!seat || seat.seat !== index) throw new RangeError('Invalid raid seat order');
    if (seat.kind === 'hireling') { suppliedHelpers.push(seat); continue; }
    if (seat.kind !== 'human' || index !== humans.length || !nonempty(seat.gladiatorId) || !nonempty(seat.activityId) || !nonempty(seat.name)
      || gladiators.has(seat.gladiatorId) || activities.has(seat.activityId) || !validInt(seat.level, RAIDS[input.content].level, 30)
      || (seat.targetPriority !== undefined && !isTargetPriority(seat.targetPriority))) throw new RangeError('Invalid raid member');
    const build = seat.pve ? effectivePveBuild(seat.pve, seat.build, seat.level) : seat.build;
    const snapshot = frozenDungeonHumanFighter(build, seat.level, rules);
    if (seat.healthPotion && !validInt(seat.healthPotion.count, 0, RAIDS[input.content].minutes.length)) throw new RangeError('Invalid raid potion allowance');
    participantPotion(snapshot, seat.healthPotion, 0, rules);
    humans.push(seat);
    gladiators.add(seat.gladiatorId); activities.add(seat.activityId);
    units.push({ id: seat.gladiatorId, gladiatorId: seat.gladiatorId, name: seat.name, side: 0, role: 'gladiator', seat: seat.seat,
      snapshot, targetPriority: seat.targetPriority ?? 'lowest-health', pveRole: seat.pve?.role ?? undefined,
      elements: buildElementProfile(build), hasBow: hasPveBow(build) });
  }
  if (input.mode === 'solo' ? humans.length !== 1 || suppliedHelpers.length > 0 : humans.length < 2) throw new RangeError('Invalid raid party size');
  const roles = input.mode === 'solo' ? [] : hiredRolesFor(humans.map(member => member.build.stance));
  if (suppliedHelpers.length && (suppliedHelpers.length !== roles.length || suppliedHelpers.some((seat, index) => seat.role !== roles[index]))) {
    throw new RangeError('Invalid raid hire roster');
  }
  for (const [index, role] of roles.entries()) {
    const seat = humans.length + index;
    if (gladiators.has(`hired:${seat}`)) throw new RangeError('Invalid raid hire identity');
    units.push({ id: `hired:${seat}`, gladiatorId: null, name: `Hired ${role[0].toUpperCase()}${role.slice(1)}`, side: 0, role: 'hireling', seat,
      snapshot: hiredFighter(PVE_DUNGEONS['skychain-bastion'], role, rules, humans.map(member => member.build),
        input.mode === 'challenge' ? 'challenge' : 'standard', PVE_VERSION) });
  }
  return { humans, units };
}

function restoreCarry(previous: RaidCarry | undefined, humans: readonly HumanSeat[], units: readonly SkirmishUnit[]) {
  if (!previous) return { defeated: false, hp: units.map(unit => unit.snapshot.maxHealth), members: humans.map((seat): MemberProgress =>
    ({ gladiatorId: seat.gladiatorId, activityId: seat.activityId, entered: [], won: [], potionsUsed: 0 })) };
  if (typeof previous.defeated !== 'boolean' || !Array.isArray(previous.units) || previous.units.length !== units.length
    || !Array.isArray(previous.members) || previous.members.length !== humans.length) throw new RangeError('Invalid raid continuation');
  const hp = previous.units.map(({ id, hp }, index) => {
    if (id !== units[index].id || !validInt(hp, 0, units[index].snapshot.maxHealth)) throw new RangeError('Invalid raid carry health');
    return hp;
  });
  const members = previous.members.map((unit, index): MemberProgress => {
    const actor = humans[index];
    if (!unit || unit.gladiatorId !== actor.gladiatorId || unit.activityId !== actor.activityId
      || !Array.isArray(unit.entered) || !Array.isArray(unit.won) || unit.entered.length < 1 || unit.entered.length > 3
      || unit.entered.some((item: number, offset: number) => item !== offset + 1) || unit.won.length > unit.entered.length
      || unit.won.some((item: number, offset: number) => item !== unit.entered[offset])
      || !validInt(unit.potionsUsed, 0, Math.min(unit.entered.length, actor.healthPotion?.count ?? 0))) throw new RangeError('Invalid raid carry member');
    return { gladiatorId: actor.gladiatorId, activityId: actor.activityId, entered: [...unit.entered], won: [...unit.won], potionsUsed: unit.potionsUsed };
  });
  if (!previous.defeated && (!hp.some(value => value > 0) || !members.some(member => member.won.length === 3))) throw new RangeError('Incomplete raid carry');
  return { defeated: previous.defeated, hp, members };
}

export function planRaidSegment(input: RaidSegmentInput, seed: string, proposedRules: Rules): RaidSegmentPlan {
  const rules = requireRetained(proposedRules);
  if (!isRulesV4(rules) || !input || input.kind !== 'raid-segment' || input.recipeVersion !== 1 || input.rulesVersion !== rules.version
    || !Object.hasOwn(RAIDS, input.content) || !nonempty(input.runId) || !nonempty(seed) || input.seed !== seed
    || !validInt(input.startSlotIndex, 0, Math.floor(Number.MAX_SAFE_INTEGER / rules.clock.slotMs) - 2)
    || rules.clock.phases[input.startSlotIndex % rules.clock.phases.length] !== 'afternoon'
    || (input.segment !== 1 && input.segment !== 2) || input.slotIndex !== input.startSlotIndex + input.segment - 1
    || (input.segment === 2 ? input.content !== 'ironwake-redoubt' || !input.carry : input.carry !== undefined)
    || !(input.content === 'ironwake-redoubt' ? ['solo', 'party'] : ['standard', 'challenge']).includes(input.mode)) throw new RangeError('Invalid raid segment');
  const { humans, units } = frozenParty(input, rules);
  const roster = restoreCarry(input.carry, humans, units);
  const minutes = RAIDS[input.content].minutes;
  const enemies = raidEnemies(input.content, input.mode, units.slice(0, humans.length).map(unit => unit.snapshot.armor), rules);
  const first = input.segment === 2 ? 3 : 0;
  const dragon = input.content === 'cinder-aerie';
  const end = input.segment === 1 && !dragon ? 3 : enemies.length;
  const recovery = dragon ? input.mode === 'challenge' ? .175 : .20 : .15;
  const stages: RaidFight[] = [];
  for (let index = first; index < end && !roster.defeated; index++) {
    const ordinal = index + 1, boss = ordinal === enemies.length;
    const standing = units.flatMap((unit, seat) => {
      const hp = roster.hp[seat];
      if (hp <= 0) return [];
      const member = humans[seat];
      const allowance = member && participantPotion(unit.snapshot, member.healthPotion, (member.healthPotion?.count ?? 0) - roster.members[seat].potionsUsed, rules);
      return [{ ...unit, startingHealth: hp, ...(allowance ? { potion: allowance } : {}) }];
    });
    const cues: RaidCue[] = [];
    const log = simulateSkirmish({ battleId: `${input.runId}:fight:${ordinal}`, rulesVersion: rules.version, rules,
      units: [...standing, ...enemies[index]], dungeonTargetingVersion: 1, pveVersion: PVE_VERSION },
    `${seed}:${input.mode === 'solo' ? 'encounter' : 'fight'}:${ordinal}`, boss ? {
      kind: dragon ? 'aerie' : 'ironwake', ...(input.mode === 'solo' ? { normalStrike: 56 } : {}),
      cue: (elapsedMs, cue) => cues.push({ elapsedMs, cue }),
    } : undefined);
    const won = log.winnerSide === 0;
    for (const [seat, member] of roster.members.entries()) {
      if (roster.hp[seat] <= 0) continue;
      member.entered.push(ordinal);
      if (won) member.won.push(ordinal);
      member.potionsUsed += log.events.filter(event => event.kind === 'potion' && event.drinkerId === member.gladiatorId).length;
    }
    standing.forEach((unit, offset) => {
      const health = log.finalHp[offset];
      roster.hp[unit.seat!] = health > 0 && won && !boss
        ? Math.min(unit.snapshot.maxHealth, health + Math.floor(unit.snapshot.maxHealth * recovery)) : health;
    });
    stages.push({ ordinal, offsetMs: minutes[index] * 60_000, won, log, cues });
    if (!won || !roster.hp.some(value => value > 0)) roster.defeated = true;
  }
  const carry = { units: units.map((unit, index) => ({ id: unit.id, hp: roster.hp[index] })), members: roster.members, defeated: roster.defeated };
  const final = dragon || input.segment === 2;
  const cleared = final && stages.at(-1)?.ordinal === enemies.length && stages.at(-1)?.won;
  const outcomes = final ? roster.members.map((member): RaidMemberOutcome => {
    const bossEntered = member.entered.includes(enemies.length);
    const rewards = cleared && (!dragon || bossEntered);
    const lootSeed = input.mode === 'solo' ? `${seed}:loot` : `${seed}:loot:${member.gladiatorId}`;
    return { ...member, bossEntered, result: rewards ? 'victory' : 'defeat', rewards: rewards ? {
      xp: dragon ? 0 : 1250, money: dragon ? 60 : 75,
      loot: [salvageLoot(8), ...pveGearLoot(dragon ? 30 : 27, dragon ? input.mode === 'challenge' ? .55 : .40 : .60,
        { common: .40, uncommon: .45, rare: .15 }, seededRandom(lootSeed))],
    } : { xp: 0, money: 0, loot: [] } };
  }) : undefined;
  return freezeDomain({ runId: input.runId, recipeVersion: 1, content: input.content, mode: input.mode, segment: input.segment,
    stages, carry, ...(outcomes ? { outcomes } : {}) });
}
