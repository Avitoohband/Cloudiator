import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DungeonMode } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { PartyBattleLog } from '../../supabase/functions/_shared/contracts/events.ts';
import { CATALOG_V2, DEEP_DEPTHS, PVE_DUNGEONS, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { entryArmor, frozenDungeonHumanFighter, helperAllocations, hiredFighter, hiredRolesFor, monsterFighter,
  planDungeonRun, type DungeonRunInput, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { salvageSellValue } from '../../supabase/functions/_shared/domain/economy.ts';
import { salvageYield } from '../../supabase/functions/_shared/domain/forge.ts';
import type { LootGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { simulateSkirmish, type SkirmishInput, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { pveGearLoot } from '../../supabase/functions/_shared/domain/pve-loot.ts';
import { buildElementProfile, hasPveBow, PVE_VERSION, type PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { PVE_SOLO_TUNING } from '../../supabase/functions/_shared/domain/pve-solo-tuning.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 as rules } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, BuildSnapshot, DungeonMonster, EquipmentSlot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { deepCases } from './roles-merge-cases.ts';
import { encounterSeed, gateFailures, soloKeeperStats, stageMinutes, type RaidBossPolicy, type SoloKeeperTuning } from './raids-sim-recipe.ts';
import { wilson } from './sims.ts';

const domainRoot = 'supabase/functions/_shared/domain';
const contractsRoot = 'supabase/functions/_shared/contracts';
const design = 'docs/superpowers/specs/2026-11-26-raids-design.md';
const adapterSource = domainRoot + '/party-combat.ts';
export function retainedRaidCombatSource(): string {
  const checkout = process.cwd().replaceAll('\\', '/');
  return execFileSync('git', ['-c', `safe.directory=${checkout}`, 'show', `885f1db8:${adapterSource}`], { encoding: 'utf8', windowsHide: true });
}
const recipeFile = 'scripts/balance/raids-sim-recipe.ts';
const skychain = PVE_DUNGEONS['skychain-bastion'];
const deepBoss = { ...DEEP_DEPTHS[25].enemies[3], ...PVE_SOLO_TUNING['deep-25']![3] };
const [runner, guard, caster] = [skychain.rooms[0][0], skychain.rooms[1][2], skychain.rooms[2][1]];
const rarity = { common: .4, uncommon: .45, rare: .15 };
const phases = [{ name: 'entry', first: 0, count: 2_000 }, { name: 'holdout', first: 10_000, count: 2_000 }] as const;
type Phase = typeof phases[number];
type GearTier = keyof typeof PVE_TEMPLATES;
export type Human = Extract<DungeonSeat, { kind: 'human' }>;
type Hire = Extract<DungeonSeat, { kind: 'hireling' }>;
export type Lane = 'solo' | 'party' | 'standard' | 'challenge';
export type Cell = Readonly<{ code: string; lane: Lane; seats: Human[]; referenceBand?: readonly [number, number] }>;
export type CandidateEngine = (input: SkirmishInput, seed: string, policy?: RaidBossPolicy, normalStrike?: number) => PartyBattleLog;

const profiles = [
  { classId: 'guardian', stance: 'defensive' }, { classId: 'berserker', stance: 'offensive' },
  { classId: 'duelist', stance: 'balanced' },
] as const;
const tank = { id: 'tank', level: 1, ability: 'stand-firm' } as const;
const ward = { id: 'buffer', level: 3, ability: 'ward' } as const;
const ranger = { id: 'ranger', level: 1, ability: 'longshot' } as const;
const frost = { id: 'summoner', level: 3, ability: 'call-frost-spirit' } as const;
const recruit = (i: 0 | 1 | 2, seat: Human['seat'], level: 27 | 30, tier: GearTier, role: PveRole | null, pots: number,
  extra: { weaponTier?: GearTier; upgrade?: 3; training?: 'partial' | 'max'; rarity?: ItemInstance['rarity'] } = {}): Human => {
  const gladiatorId = ['guardian', 'berserker', 'duelist'][i];
  const rarity = extra.rarity ?? 'common';
  const item = (slot: EquipmentSlot, index: number, gearTier = tier): ItemInstance => {
    const catalogId = [PVE_TEMPLATES[gearTier][index], gearTier, rarity].join(':');
    const entry = CATALOG_V2.items[catalogId];
    return { id: gladiatorId + ':' + slot, ownerId: gladiatorId, catalogId, catalogVersion: 'v2', tier: gearTier,
      rarity, stats: entry.stats, binding: entry.binding, origin: 'expedition', quantity: 1, reservation: null,
      ...(slot === 'weapon' && extra.upgrade ? { upgrade: extra.upgrade } : {}) };
  };
  const weapon = item('weapon', i === 2 ? 1 : 0, extra.weaponTier ?? tier);
  const allocations = helperAllocations(level);
  if (extra.training === 'partial') allocations.endurance -= 8;
  if (extra.training === 'max' && level === 30) {
    for (const key of Object.keys(allocations) as (keyof typeof allocations)[]) allocations[key] += 2;
  }
  const build: BuildSnapshot = { rulesVersion: rules.version, ...profiles[i], allocations,
    equipment: { weapon, offHand: i === 2 ? null : item('offHand', 2), head: item('head', 3), body: item('body', 4), feet: item('feet', 5) } };
  return { kind: 'human', seat, gladiatorId, activityId: 'activity-' + gladiatorId, name: gladiatorId, level, build,
    targetPriority: 'lowest-health', pve: { version: PVE_VERSION, role },
    ...(pots ? { healthPotion: { count: pots, belowPercent: 40 } } : {}) };
};
const duo = (level: 27 | 30, tier: GearTier, roles: boolean, potions: number) =>
  [recruit(0, 0, level, tier, roles ? tank : null, potions), recruit(1, 1, level, tier, roles ? ward : null, potions)];
const progressed = (potions: number) => [
  recruit(0, 0, 30, 30, tank, potions, { upgrade: 3, rarity: 'uncommon', training: 'max' }),
  recruit(1, 1, 30, 30, frost, potions, { weaponTier: 25, upgrade: 3, rarity: 'uncommon', training: 'max' }),
  recruit(2, 2, 30, 30, ranger, potions, { upgrade: 3, rarity: 'uncommon', training: 'max' }),
];
export const cells: Cell[] = [
  { code: 'ironwake-solo-entry', lane: 'solo', seats: [recruit(2, 0, 27, 25, ranger, 2)], referenceBand: [.25, .40] },
  { code: 'ironwake-party-entry', lane: 'party', seats: duo(27, 25, true, 0), referenceBand: [.30, .45] },
  { code: 'aerie-standard-entry', lane: 'standard', seats: duo(30, 27, true, 0), referenceBand: [.30, .45] },
  { code: 'aerie-challenge-entry', lane: 'challenge', seats: duo(30, 27, true, 0), referenceBand: [.20, .35] },
  { code: 'ironwake-solo-no-role', lane: 'solo', seats: [recruit(2, 0, 27, 25, null, 2)] },
  { code: 'ironwake-party-no-role', lane: 'party', seats: duo(27, 25, false, 0) },
  { code: 'aerie-standard-no-role', lane: 'standard', seats: duo(30, 27, false, 0) },
  { code: 'aerie-challenge-no-role', lane: 'challenge', seats: duo(30, 27, false, 0) },
  { code: 'ironwake-solo-undergear', lane: 'solo', seats: [recruit(1, 0, 27, 20, null, 0, { training: 'partial' })] },
  { code: 'ironwake-party-progressed', lane: 'party', seats: progressed(5) },
  { code: 'aerie-challenge-progressed', lane: 'challenge', seats: progressed(4) },
];

function replaceOnce(body: string, before: string, after: string) {
  assert.equal(body.split(before).length, 2, 'Native combat source changed around ' + before);
  return body.replace(before, () => after);
}

export function adaptCombat(body: string) {
  const importPath = pathToFileURL(resolve(recipeFile)).href;
  let adapter = 'import { bossAction, type RaidBossPolicy } from ' + JSON.stringify(importPath) + ';\n'
    + body.replace(/from '([.][^']+)'/g, (_, path: string) => 'from ' + JSON.stringify(pathToFileURL(resolve(dirname(adapterSource), path)).href));
  adapter = replaceOnce(adapter, "policy?: NewDungeonId | 'deep-final'): PartyBattleLog",
    "policy?: NewDungeonId | 'deep-final' | RaidBossPolicy, normalStrike?: number): PartyBattleLog");
  adapter = replaceOnce(adapter, 'const halfTurns = units.map(() => 0);',
    'const halfTurns = units.map(() => 0);\n  const secondPhase = units.map(() => false);\n  let openGuard = -1;');
  adapter = replaceOnce(adapter, 'const monsters = sides[1].filter(index => groupHp[index] > 0);', [
    'const monsters = sides[1].filter(index => groupHp[index] > 0);',
    '    let openAfterBatch = -1;',
    "    if (policy === 'aerie') for (const index of monsters) {",
    "      if (units[index].role !== 'major' || next[index] !== elapsedMs) continue;",
    '      if (turns[index] % 6 === 0 && groupHp[index] * 2 <= units[index].snapshot.maxHealth) secondPhase[index] = true;',
    '      const action = bossAction(policy, turns[index] + 1, secondPhase[index]);',
    "      if (action.kind === 'strike' && action.closesGuard) openGuard = -1;",
    '    }',
  ].join('\n'));
  adapter = replaceOnce(adapter, "shield?: ReturnType<PveAbilities['consumeShield']>; spirit?: true }) => {",
    "shield?: ReturnType<PveAbilities['consumeShield']>; spirit?: true; baseDamage?: number }) => {");
  adapter = replaceOnce(adapter, 'const unit = units[index], attacker = unit.snapshot, defender = units[target].snapshot;',
    'const unit = units[index], snapshot = units[target].snapshot;\n'
    + '      const attacker = options.baseDamage === undefined ? unit.snapshot : { ...unit.snapshot, baseDamage: options.baseDamage };\n'
    + '      const defender = target === openGuard ? { ...snapshot, armor: snapshot.armor * .75 } : snapshot;');
  adapter = replaceOnce(adapter,
    "const sweep = boss && !deepFinal && (policy === 'ashvault-foundry' ? atHalf && halfTurns[index] % 3 === 0 : turns[index] % sweepEvery === 0);",
    "const scripted = boss && (policy === 'aerie' || policy === 'ironwake') ? bossAction(policy, turns[index], secondPhase[index]) : undefined;\n"
    + "        if (scripted?.kind === 'warning') continue;\n"
    + "        if (scripted?.kind === 'sweep' && scripted.opensGuard) openAfterBatch = index;\n"
    + "        const sweep = scripted ? scripted.kind === 'sweep' : boss && !deepFinal && (policy === 'ashvault-foundry' ? atHalf && halfTurns[index] % 3 === 0 : turns[index] % sweepEvery === 0);");
  adapter = replaceOnce(adapter, 'sweep ? sweepFactor : boosted ? 1.15 : 1;',
    "(scripted?.kind === 'sweep' ? scripted.factor : sweep ? sweepFactor : boosted ? 1.15 : 1);");
  adapter = replaceOnce(adapter, 'element: unit.elements?.attack, targetReason:',
    "element: scripted?.kind === 'sweep' && scripted.emberBasisPoints"
    + " ? { element: 'ember', basisPoints: scripted.emberBasisPoints } : unit.elements?.attack,\n"
    + "            baseDamage: policy === 'ironwake' && scripted?.kind === 'strike' ? normalStrike : undefined, targetReason:");
  return replaceOnce(adapter, 'if (sides.some(side => side.every(index => hp[index] === 0)))',
    'if (openAfterBatch !== -1) openGuard = openAfterBatch;\n    if (sides.some(side => side.every(index => hp[index] === 0)))');
}

export function arrangement(cell: Cell, soloTuning?: SoloKeeperTuning) {
  if (soloTuning && cell.lane !== 'solo') throw new RangeError('Solo Keeper tuning requires the solo lane');
  const policy: RaidBossPolicy = cell.lane === 'solo' || cell.lane === 'party' ? 'ironwake' : 'aerie';
  const mode: DungeonMode = cell.lane === 'challenge' ? 'challenge' : 'standard';
  const hires: Hire[] = cell.lane === 'solo' ? [] : hiredRolesFor(cell.seats.map(human => human.build.stance))
    .map((role, index) => ({ seat: (cell.seats.length + index) as Human['seat'], kind: 'hireling', role }));
  const party: SkirmishUnit[] = cell.seats.map(member => ({
    id: member.gladiatorId, gladiatorId: member.gladiatorId, name: member.name, side: 0, seat: member.seat, role: 'gladiator',
    snapshot: frozenDungeonHumanFighter(member.build, member.level, rules), pveRole: member.pve?.role ?? undefined,
    targetPriority: member.targetPriority, elements: buildElementProfile(member.build), hasBow: hasPveBow(member.build),
  }));
  const armor = Math.min(35, Math.max(10, entryArmor(party.map(fighter => fighter.snapshot.armor), rules)));
  party.push(...hires.map((hire): SkirmishUnit => ({ id: 'hired:' + hire.seat, gladiatorId: null, name: hire.role,
    side: 0, seat: hire.seat, role: 'hireling', snapshot: hiredFighter(skychain, hire.role, rules, cell.seats.map(human => human.build), mode, PVE_VERSION) })));
  const [low, mid, high] = skychain.majorKnots;
  const bossHp = armor <= 20 ? low + (armor - 10) * (mid - low) / 10 : mid + (armor - 20) * (high - mid) / 15;
  const partyBoss = { ...skychain.major, name: policy === 'ironwake' ? 'Ironwake Keeper' : 'Veyr, the Ashwing',
    maxHp: Math.round(bossHp * (policy === 'aerie' ? 1.12 : 1.08) * (mode === 'challenge' ? 1.02 : 1)),
    damage: Math.round(skychain.major.damage * (policy === 'aerie' ? 1.08 : 1.05)) };
  const roomFor = (enemy: DungeonMonster) => policy === 'aerie'
    ? { ...enemy, maxHp: Math.round(enemy.maxHp * 1.08), damage: Math.round(enemy.damage * 1.05) } : enemy;
  const soloRooms = [.60, .75, .65, .85, 1.05].map((factor, index) => [{
    ...deepBoss, maxHp: Math.round(deepBoss.maxHp * factor), damage: Math.round(deepBoss.damage * [.80, .85, .85, .95, 1.05][index]),
    armor: deepBoss.armor - (index < 4 ? 2 : 0),
  }]);
  const { monster: soloKeeper, normalStrike } = soloKeeperStats(soloRooms[4][0], soloTuning);
  const soloStages = [...soloRooms.slice(0, 4), [soloKeeper]];
  const ironwakeStages = [[runner, runner], [runner, guard], [runner, caster], [runner, guard, caster], [partyBoss]];
  const aerieStages = [[runner, runner, runner], [runner, runner, guard], [guard, caster, caster]].map(room => room.map(roomFor)).concat([[partyBoss]]);
  const monsters = cell.lane === 'solo' ? soloStages : policy === 'aerie' ? aerieStages : ironwakeStages;
  const level = policy === 'ironwake' ? 27 : 30;
  const enemies = monsters.map((room, index) => room.map((enemy, foe): SkirmishUnit => {
    const boss = index + 1 === monsters.length;
    return { id: 'enemy:' + index + ':' + foe, gladiatorId: null, name: enemy.name, side: 1, seat: null, role: boss ? 'major' : 'monster',
      snapshot: monsterFighter({ ...enemy, attributes: helperAllocations(level) }, rules),
      ...(policy === 'aerie' && boss ? { elements: { resistances: { ember: 2500, frost: -1500 } } } : {}) };
  }));
  const recovery = policy === 'ironwake' ? .15 : mode === 'challenge' ? .175 : .20;
  const baseline: DungeonRunInput = { kind: 'dungeon', runId: cell.code, dungeonId: 'skychain-bastion', dungeonMode: mode,
    rulesVersion: rules.version, slotIndex: 1, startsAtMs: rules.clock.slotMs, pveVersion: PVE_VERSION, dungeonTargetingVersion: 1,
    seats: [...cell.seats, ...hires] };
  const deepBase = deepCases().find(row => row.label === 'deep-25-common-none')!.enabled;
  const subject = cell.seats[0], derived = deriveStats(subject.build, rules);
  const deep: ActivitySnapshot = { ...deepBase, build: subject.build, derived, gladiatorId: subject.gladiatorId,
    starting: { ...deepBase.starting, level: subject.level, stamina: { maximum: derived.maxStamina, current: derived.maxStamina } },
    pve: subject.pve, healthPotion: subject.healthPotion };
  return { policy, mode, recovery, party, enemies, deep, baseline, minutes: stageMinutes[policy], normalStrike };
}

export type Arrangement = ReturnType<typeof arrangement>;
export type Award = { gold: number; xp: number; salvage: number; gear: number; useful: number; roleXp: number };
export type Stage = { minute: number; enteredHp: number[]; standing: number; won: boolean; elapsedMs: number };
export type Trial = { clear: boolean; timeouts: number; maxBossHit: number; potions: number[]; stages: Stage[]; awards: Award[] };
const countDose = (id: string, events: readonly { kind: string; drinkerId?: string }[]) =>
  events.filter(event => event.kind === 'potion' && event.drinkerId === id).length;

function award(xp: number, gold: number, loot: readonly LootGrant[], member: Human, roleXp: number): Award {
  let salvage = 0, gear = 0, useful = 0;
  for (const grant of loot) {
    if (grant.catalogId === 'salvage') { salvage += grant.quantity; continue; }
    const drop = CATALOG_V2.items[grant.catalogId];
    const equipped = member.build.equipment[drop.slot];
    const twoHanded = member.build.equipment.weapon
      && CATALOG_V2.items[member.build.equipment.weapon.catalogId].hands === 2;
    gear += grant.quantity;
    if (drop.hands === 2 && !twoHanded || drop.hands === 1 && twoHanded || drop.slot === 'offHand' && twoHanded) continue;
    if (!equipped || drop.stats.damage > equipped.stats.damage || drop.stats.armor > equipped.stats.armor) useful += grant.quantity;
  }
  return { gold, xp, salvage, gear, useful, roleXp: member.pve?.role ? roleXp : 0 };
}

export function trialCandidate(cell: Cell, fixture: Arrangement, seed: string, engine: CandidateEngine): Trial {
  let party = fixture.party;
  const doses = cell.seats.map(seat => seat.healthPotion?.count ?? 0), remaining = [...doses];
  const wins = doses.map(() => 0), bossEntry = doses.map(() => false);
  const stages: Stage[] = [];
  let clear = false, timeouts = 0, maxBossHit = 0;
  for (const [index, enemies] of fixture.enemies.entries()) {
    const boss = index + 1 === fixture.enemies.length;
    const units = party.map(unit => {
      const member = unit.seat === null ? undefined : cell.seats[unit.seat];
      const potion = member && participantPotion(unit.snapshot, member.healthPotion, remaining[member.seat], rules);
      return potion ? { ...unit, potion } : unit;
    });
    const input: SkirmishInput = { battleId: cell.code + ':' + (index + 1), rulesVersion: rules.version, rules,
      units: [...units, ...enemies], dungeonTargetingVersion: 1, pveVersion: PVE_VERSION };
    const log = engine(input, encounterSeed(seed, index + 1, cell.lane === 'solo' ? 'encounter' : 'fight'),
      boss ? fixture.policy : undefined, boss ? fixture.normalStrike : undefined);
    const won = log.winnerSide === 0;
    timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
    stages.push({ minute: fixture.minutes[index], enteredHp: units.map(unit => unit.startingHealth ?? unit.snapshot.maxHealth),
      standing: log.finalHp.slice(0, units.length).filter(hp => hp > 0).length, won, elapsedMs: log.durationMs });
    for (const [unit, member] of cell.seats.entries()) if (units.some(fighter => fighter.id === member.gladiatorId)) {
      remaining[unit] -= countDose(member.gladiatorId, log.events);
      if (won) wins[unit]++;
      if (boss) bossEntry[unit] = true;
    }
    if (boss) for (const event of log.events) if (event.kind === 'attack' && event.attackerId === enemies[0].id) {
      maxBossHit = Math.max(maxBossHit, event.damage / units.find(unit => unit.id === event.defenderId)!.snapshot.maxHealth);
    }
    if (!won) break;
    if (boss) { clear = true; break; }
    party = units.flatMap((unit, seat) => {
      const hp = log.finalHp[seat], maximum = unit.snapshot.maxHealth;
      const { potion: _potion, ...base } = unit;
      return hp === 0 ? [] : [{ ...base, startingHealth: Math.min(maximum, hp + Math.floor(fixture.recovery * maximum)) }];
    });
    if (party.length === 0) break;
  }
  const awards = cell.seats.map((member, index) => {
    const raid = fixture.policy === 'ironwake';
    const eligible = clear && (raid || bossEntry[index]);
    const roleXp = raid ? wins[index] : eligible ? (wins[index] - 1) * 2 + 4 : 0;
    if (!eligible) return award(0, 0, [], member, roleXp);
    const seedEnd = cell.lane === 'solo' ? ':loot' : ':loot:' + member.gladiatorId;
    const gear = pveGearLoot(raid ? 27 : 30, raid ? .60 : fixture.mode === 'challenge' ? .55 : .40, rarity, seededRandom(seed + seedEnd));
    return award(raid ? 1250 : 0, raid ? 75 : 60,
      [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 8, origin: 'expedition' }, ...gear], member, roleXp);
  });
  return { clear, timeouts, maxBossHit, stages, awards, potions: doses.map((stock, index) => stock - remaining[index]) };
}

export function trialBaseline(cell: Cell, fixture: Arrangement, seed: string): Trial {
  if (cell.lane === 'solo') {
    const plan = planExpedition(fixture.deep, seed, rules);
    let timeouts = 0, maxBossHit = 0, doses = 0;
    const stages = plan.encounters.map(encounter => {
      const { battleLog: log } = encounter;
      timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
      doses += countDose(cell.seats[0].gladiatorId, log.events);
      if (encounter.index === 4) for (const event of log.events) if (event.kind === 'attack' && event.attackerId === log.participants[1].id) {
        maxBossHit = Math.max(maxBossHit, event.damage / log.participants[0].maxHealth);
      }
      return { minute: encounter.revealOffsetMs / 60_000, enteredHp: [encounter.playerStartingHp],
        standing: Number(log.finalHp[0] > 0), won: encounter.success, elapsedMs: log.durationMs };
    });
    const rewards = plan.rewards;
    return { clear: plan.success, timeouts, maxBossHit, stages, potions: [doses],
      awards: [award(rewards.xp, rewards.money, rewards.loot, cell.seats[0], stages.filter(stage => stage.won).length)] };
  }
  const plan = planDungeonRun(fixture.baseline, seed, rules);
  let timeouts = 0, maxBossHit = 0;
  const stages = plan.fights.map(fight => {
    const log = fight.log, humans = log.participants.filter(unit => unit.side === 0);
    timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
    if (fight.kind === 'major') for (const event of log.events) if (event.kind === 'attack' && humans.some(unit => unit.id === event.defenderId)) {
      maxBossHit = Math.max(maxBossHit, event.damage / humans.find(unit => unit.id === event.defenderId)!.maxHealth);
    }
    return { minute: fight.offsetMs / 60_000, enteredHp: humans.map(unit => unit.initialHealth),
      standing: log.finalHp.slice(0, humans.length).filter(hp => hp > 0).length, won: fight.won, elapsedMs: log.durationMs };
  });
  return { clear: !!plan.fights.find(fight => fight.ordinal === 4 && fight.won), timeouts, maxBossHit, stages,
    awards: plan.outcomes.map((row, index) => award(row.rewards.xp, row.rewards.money, row.rewards.loot, cell.seats[index],
      row.won.reduce((total, ordinal) => total + (ordinal === 4 ? 4 : 2), 0))),
    potions: cell.seats.map(member => plan.fights.reduce((total, fight) => total + countDose(member.gladiatorId, fight.log.events), 0)) };
}

const average = (values: readonly number[]) => values.reduce((mean, next) => mean + next, 0) / (values.length || 1);
export function summarize(trials: Trial[], costs: readonly number[], minutes: number) {
  const wins = trials.filter(row => row.clear).length;
  const rates = (value: (award: Award) => number, stamina: boolean) => average(trials.flatMap(row =>
    row.awards.map((award, index) => value(award) / (stamina ? costs[index] : minutes))));
  return { count: trials.length, wins, clearRate: wins / trials.length, interval95: wilson(wins, trials.length),
    timeouts: trials.reduce((count, row) => count + row.timeouts, 0), maxBossHit: Math.max(...trials.map(row => row.maxBossHit)),
    meanPotions: average(trials.flatMap(row => row.potions)),
    stageMeans: Array.from({ length: Math.max(...trials.map(row => row.stages.length)) }, (_, index) => {
      const reached = trials.flatMap(row => row.stages[index] ? [row.stages[index]] : []);
      return { minute: reached[0].minute, reached: reached.length, won: reached.filter(row => row.won).length,
        meanEntryHp: average(reached.flatMap(row => row.enteredHp)), meanStanding: average(reached.map(row => row.standing)) };
    }),
    payoutPerStamina: { gold: rates(row => row.gold, true), salvage: rates(row => row.salvage, true), usefulGear: rates(row => row.useful, true) },
    payoutPerMinute: { gold: rates(row => row.gold, false), salvage: rates(row => row.salvage, false), usefulGear: rates(row => row.useful, false) },
    goldAndSalvagePerStamina: rates(row => row.gold + row.salvage * salvageSellValue(rules), true),
  };
}

const hash = (body: string | Buffer) => createHash('sha256').update(body).digest('hex');
const hashFile = (path: string) => hash(readFileSync(path));
const seedAt = (phase: Phase, index: number) => 'raids-v4-starting:' + (phase.first + index);
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

async function main(runId: string) {
  assert.match(runId, /^[a-z0-9][a-z0-9-]*$/, 'Use a fresh, simple evidence ID');
  const home = resolve('.superpowers/raids-balance', runId);
  mkdirSync(dirname(home), { recursive: true });
  mkdirSync(home);
  const adapter = resolve(home, 'combat-adapter.mts');
  writeFileSync(adapter, adaptCombat(retainedRaidCombatSource()), { flag: 'wx' });
  const sourcePaths = [design, fileURLToPath(import.meta.url), recipeFile, adapter, 'scripts/balance/roles-merge-cases.ts',
    ...[domainRoot, contractsRoot].flatMap(dir => readdirSync(dir).filter(file => file.endsWith('.ts')).map(file => dir + '/' + file))];
  const registered = {
    baseline: 'Cloudiator 2.0 v4 at 885f1db8 with pve-v1 roles/elements and default Battle Plan',
    phases, cells, stageMinutes, deepBoss, stageSources: { ironwakeParty: 'Skychain catalog room profiles and HP knots',
      aerie: 'Skychain catalog room profiles +8% HP/+5% damage, boss +12% HP/+8% damage before +2% challenge',
      solo: 'Current pve-v1 Deep Depth 25 final monster including the effective HP and armor' },
    accounting: 'Worn overload, one charged start, incumbent hire recipes, exact 40% health-potion threshold and per-fight cap',
    seedRanges: phases.map(phase => ({ first: seedAt(phase, 0), last: seedAt(phase, phase.count - 1) })),
    inputs: cells.map(cell => arrangement(cell)),
    sourceHashes: Object.fromEntries(sourcePaths.map(file => [file, hashFile(file)])),
  };
  const setup = resolve(home, 'setup.json');
  writeFileSync(setup, json(registered), { flag: 'wx' });
  console.log('Registered before sampling: ' + hashFile(setup));
  const { simulateSkirmish: fight } = await import(pathToFileURL(adapter).href) as { simulateSkirmish: CandidateEngine };
  const measures = [];
  let parity = 0;
  for (const cell of cells) {
    const fixture = arrangement(cell);
    const minutes = fixture.policy === 'ironwake' ? 160 : 80;
    const candidateCost = cell.seats.map(member => activityCost(minutes === 160 ? 60 : 40, deriveStats(member.build, rules).overload));
    const baselineCost = cell.seats.map(member => activityCost(cell.lane === 'solo' ? 45 : 40, deriveStats(member.build, rules).overload));
    for (const phase of phases) {
      const pairedRows = Array.from({ length: phase.count }, (_, index) => {
        const seed = seedAt(phase, index);
        if (index < 16) {
          const unstamped: SkirmishInput = { battleId: cell.code, rulesVersion: rules.version, rules,
            dungeonTargetingVersion: 1, pveVersion: PVE_VERSION, units: [...fixture.party, ...fixture.enemies[0]] };
          assert.deepEqual(fight(unstamped, seed), simulateSkirmish(unstamped, seed), 'Combat adapter controls diverged from recorded v4 source');
          parity++;
        }
        return { seed, candidate: trialCandidate(cell, fixture, seed, fight), baseline: trialBaseline(cell, fixture, seed) };
      });
      const file = resolve(home, cell.code + '-' + phase.name + '.jsonl');
      writeFileSync(file, pairedRows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
      const candidate = summarize(pairedRows.map(row => row.candidate), candidateCost, minutes);
      const baseline = summarize(pairedRows.map(row => row.baseline), baselineCost, 80);
      const gain = pairedRows.filter(row => row.candidate.clear && !row.baseline.clear).length;
      const loss = pairedRows.filter(row => !row.candidate.clear && row.baseline.clear).length;
      const failures = gateFailures(candidate, cell.referenceBand);
      const measure = { cell: cell.code, phase: phase.name, band: cell.referenceBand, candidateCost, baselineCost, candidate,
        baseline, paired: { gain, loss, change: (gain - loss) / phase.count }, failures,
        raw: { file: basename(file), sha256: hashFile(file) } };
      measures.push(measure);
      console.log(JSON.stringify({ cell: cell.code, phase: phase.name, candidate: candidate.clearRate, baseline: baseline.clearRate, failures }));
    }
    if (measures.some(row => row.failures.length > 0)) break;
  }
  for (const [file, sha256] of Object.entries(registered.sourceHashes)) assert.equal(hashFile(file), sha256, file);
  const result = { registration: { file: 'setup.json', sha256: hashFile(setup) },
    status: measures.some(row => row.failures.length > 0) ? 'BALANCE GATE BLOCKED' : 'combat-passed',
    windows: measures, plannedCells: cells.map(cell => cell.code), unstampedAdapterParity: parity,
    pending: ['remaining combat cohorts after first failed paired cell', '7- and 28-day economy and evening Arena/Rest replacement',
      'role progression and tier-30 gear acquisition trajectories', 'full retained v1–v4 and Arena/default Battle Plan parity'],
  };
  writeFileSync(resolve(home, 'report.json'), json(result), { flag: 'wx' });
  console.log(result.status);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2] ?? '');
}
