// Offline Cloudiator 2.0 crossover balance registration and simulation. No database or provider access.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pairArena, prepareActivity, simulateArena } from '../../supabase/functions/_shared/backend/jobs.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { CATALOG_V2, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { slotAt } from '../../supabase/functions/_shared/domain/clock.ts';
import { hiredRolesFor, planDungeonRun, type DungeonRunInput, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { planExpedition, type ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import { applyXp, planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { ActivitySnapshot, Attributes, BuildSnapshot, ClassId, EquipmentSlot, ItemInstance, PreparationInput } from '../../supabase/functions/_shared/domain/types.ts';
import { deepCases } from './roles-merge-cases.ts';
import { balancedPoints, buildAt } from './verify-v3.ts';
import { wilson } from './sims.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = '271661b6';
const rules = RULES_V4;
const slotMs = rules.clock.slotMs;
const gameDayMs = slotMs * rules.clock.phases.length;
const dayMs = 86_400_000;
const start = Date.parse('2026-12-10T00:00:00Z');
const end = start + 14 * dayMs;
const holdout = { first: 49_000_000, expedition: 2_000, calendar: 4_000, deep: 2_000, parity: 24 };
const gates = { regularStarterLower95: .85, lightStarterLower95: .60, lightEstablishedLower95: .60,
  commonDeepLower95: .25, commonDeepUpper95: .45, mixedDeepLower95: .50, mixedDeepUpper95: .75,
  maxBossHitFraction: .30, maximumEarlyClearWithMixedKit: .80, minimumClearByWeekEightWithMixedKit: .95 };
const classes = ['berserker', 'guardian', 'duelist'] as const;
const cosmeticStates = [
  { phase: 'disabled', entitlement: null, wornSkin: null },
  { phase: 'live', entitlement: null, wornSkin: null },
  { phase: 'live', entitlement: 'copper-lantern', wornSkin: null },
  { phase: 'live', entitlement: 'copper-lantern', wornSkin: 'copper-lantern' },
  { phase: 'closed', entitlement: 'copper-lantern', wornSkin: 'copper-lantern' },
  { phase: 'closed', entitlement: null, wornSkin: null },
] as const;

type Trip = Extract<ActivitySnapshot['choice'], { kind: 'expedition' | 'deep' }>;
type Profile = { id: string; level: number; build: BuildSnapshot; route: Extract<Trip, { kind: 'expedition' }>['expeditionId'];
  pve?: ActivitySnapshot['pve'] };
type Pay = { xp: number; gold: number; salvage: number; gear: number };
type Outcome = Pay & { success: boolean; timeouts: number; bossHit: number; potions: number; wonStages: number };

const asSnapshot = (fixture: PreparationInput, setup: ReturnType<typeof prepareActivity>, choice: Trip,
  pve?: ActivitySnapshot['pve'], potions = 0): ActivitySnapshot => ({
  activityId: `activity-${fixture.gladiatorId}`, gladiatorId: fixture.gladiatorId, slotIndex: fixture.slotIndex,
  cutoffMs: fixture.slotIndex * slotMs, rulesVersion: rules.version, choice, scheduleVersion: 1,
  build: setup.snapshot, derived: setup.derived, costs: setup.costs, trainingPoints: setup.trainingPoints,
  trainingAllowed: setup.trainingAllowed, starting: { level: fixture.level, xp: 0, earnedPoints: fixture.earnedPoints,
    unspentPoints: 0, league: setup.league, rating: 1000, peakStrength: 0, tournamentOptIn: false,
    stamina: { current: setup.staminaMaximum, maximum: setup.staminaMaximum } },
  ...(pve ? { pve } : {}), ...(potions ? { healthPotion: { belowPercent: 40, count: potions } } : {}),
});

function preparation(id: string, level: number, build: BuildSnapshot, slotIndex: number): PreparationInput {
  return { gladiatorId: id, slotIndex, rulesVersion: rules.version, level, trainingActivitiesEarlierInDay: 0,
    earnedPoints: Object.values(build.allocations).reduce((a, b) => a + b, 0),
    build: { version: 1, classId: build.classId, stance: build.stance, allocations: build.allocations,
      equipment: Object.fromEntries(Object.entries(build.equipment).map(([slot, item]) => [slot, item?.id ?? null])) as PreparationInput['build']['equipment'] },
    items: Object.values(build.equipment).filter((item): item is ItemInstance => item !== null),
  };
}

const slots = ['weapon', 'offHand', 'head', 'body', 'feet'] as const;
function catalogGear(slot: EquipmentSlot, catalogId: string, origin: ItemInstance['origin']): ItemInstance {
  const upper = !Object.hasOwn(CATALOG_V1.items, catalogId);
  const catalog = upper ? CATALOG_V2 : CATALOG_V1;
  const { stats, tier, rarity, binding } = catalog.items[catalogId];
  return { id: `sim-${slot}`, ownerId: 'sim', catalogId, catalogVersion: catalog.version, stats, tier, rarity,
    quantity: 1, binding, origin, reservation: null };
}

function starter(classId: ClassId, allocations: Attributes): BuildSnapshot {
  return { rulesVersion: rules.version, classId, stance: 'balanced', allocations,
    equipment: { weapon: catalogGear('weapon', 'sword:1:common', 'starter'), offHand: null, head: null,
      body: catalogGear('body', 'light-armor:1:common', 'starter'), feet: null } };
}

function upperBuild(classId: ClassId, tier: 17 | 27 | 30, weaponIndex: 0 | 1, uncommon: readonly EquipmentSlot[] = []): BuildSnapshot {
  const parts = PVE_TEMPLATES[tier];
  const indexes = [weaponIndex, 2, 3, 4, 5];
  const equipment = Object.fromEntries(slots.map((slot, i) => [slot, slot === 'offHand' && weaponIndex === 1 ? null :
    catalogGear(slot, `${parts[indexes[i]]}:${tier}:${uncommon.includes(slot) ? 'uncommon' : 'common'}`, 'expedition')])) as BuildSnapshot['equipment'];
  return { rulesVersion: rules.version, classId, stance: classId === 'guardian' ? 'defensive' : 'balanced',
    allocations: balancedPoints(tier === 17 ? 20 : 30), equipment };
}

const profiles: Profile[] = [
  ...classes.map(classId => ({ id: `starter-${classId}`, level: 1, route: 'woodland' as const,
    build: starter(classId, { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 }) })),
  { id: 'starter-quick-duelist', level: 1, route: 'woodland', build: starter('duelist', { strength: 2, agility: 4, vitality: 0, endurance: 0, precision: 4 }) },
  { id: 'mid-mountain-guardian', level: 12, route: 'mountain', build: buildAt(12, 'guardian', 'sword', 'heavy'), pve: { version: 'pve-v1', role: null } },
  { id: 'mid-cinderstep-berserker', level: 20, route: 'cinderstep-pass', build: upperBuild('berserker', 17, 0),
    pve: { version: 'pve-v1', role: { id: 'summoner', level: 3, ability: 'call-frost-spirit' } } },
  { id: 'cap-sunbreak-guardian', level: 30, route: 'sunbreak-summit', build: upperBuild('guardian', 27, 0), pve: { version: 'pve-v1', role: null } },
  { id: 'cap-sunbreak-duelist', level: 30, route: 'sunbreak-summit', build: upperBuild('duelist', 30, 1),
    pve: { version: 'pve-v1', role: { id: 'ranger', level: 3, ability: 'longshot' } } },
];

const registeredDeep = deepCases().filter(fixture => fixture.enabled.choice.kind === 'deep' && fixture.enabled.choice.depth === 30);
const deepProfiles = [
  ...registeredDeep.map(fixture => ({ id: fixture.label, build: fixture.enabled.build, pve: fixture.enabled.pve,
    band: fixture.band })),
  ...classes.map((classId, index) => ({ id: `deep-30-prior-${classId}-none`, build: upperBuild(classId, 27, index === 2 ? 1 : 0),
    pve: { version: 'pve-v1' as const, role: null }, band: undefined })),
];

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
function writeJson(file: string, value: unknown): string {
  const bytes = `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(file, bytes, { flag: 'wx' });
  return sha(bytes);
}

function seed(lane: string, index: number): string {
  return `cloudiator-crossovers-271661b6:${lane}:${holdout.first + index}`;
}

function register(out: string) {
  const directories = ['supabase/functions/_shared/domain', 'supabase/functions/_shared/contracts'];
  const gameplay = [...directories.flatMap(dir => readdirSync(resolve(root, dir)).filter(file => file.endsWith('.ts')).map(file => `${dir}/${file}`)),
    'supabase/functions/_shared/backend/jobs.ts', 'supabase/functions/_shared/backend/failure.ts',
    'supabase/sql/42-pve30.sql', 'supabase/sql/43-strategy.sql', 'supabase/sql/46-roles.sql'];
  const inputFiles = [...gameplay, 'scripts/balance/crossovers.ts', 'scripts/balance/roles-merge-cases.ts',
    'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts', 'docs/superpowers/specs/2026-11-26-crossovers-design.md'];
  const gitRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
  const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, ...args], { cwd: root, windowsHide: true }).toString().trim();
  assert.equal(git('diff', '--ignore-cr-at-eol', '--name-only', baseline, '--', ...gameplay), '', 'Registered production gameplay differs from baseline');
  const files = Object.fromEntries(inputFiles.sort().map(file => [file, sha(readFileSync(resolve(root, file)))]));
  const constraints = { start, end, slotMs, gameDayMs, holdout, gates, profiles, deepProfiles, cosmeticStates,
    schedules: { light: 'One morning trip on real days 0, 2, 4, 7, 9 and 11', regular: 'One morning trip per UTC day',
      intensive: 'Two trips per game day, separated from the next pair by one Rest slot',
      extra: 'One additional easy route trip eight hours after the first UTC slot on each day until qualified, if not already scheduled' } };
  const registration = { baseline: git('rev-parse', baseline), node: process.version, files, constraints };
  const registrationSha256 = writeJson(resolve(out, 'registration.json'), registration);
  return { registrationSha256, files, constraints, baseline: registration.baseline };
}

function addPay(total: Pay, next: Pay) {
  total.xp += next.xp;
  total.gold += next.gold;
  total.salvage += next.salvage;
  total.gear += next.gear;
}

const emptyPay = (): Pay => ({ xp: 0, gold: 0, salvage: 0, gear: 0 });
function measure(plan: ExpeditionPlan, snapshot: ActivitySnapshot): Outcome {
  const loot = plan.rewards.loot;
  const boss = plan.encounters[3];
  const maxHealth = boss?.battleLog.participants[0].maxHealth ?? 1;
  const bossHit = Math.max(0, ...(boss?.battleLog.events ?? []).map(event =>
    event.kind === 'attack' && event.attackerId !== snapshot.gladiatorId ? event.damage / maxHealth : 0));
  return { success: plan.success, xp: plan.rewards.xp, gold: plan.rewards.money,
    salvage: loot.filter(item => item.catalogId === 'salvage').reduce((sum, item) => sum + item.quantity, 0),
    gear: loot.filter(item => item.catalogId !== 'salvage').length, bossHit,
    timeouts: plan.encounters.filter(encounter => encounter.battleLog.durationMs >= rules.combat.maximumDurationMs).length,
    potions: plan.encounters.flatMap(encounter => encounter.battleLog.events).filter(event => event.kind === 'potion').length,
    wonStages: plan.encounters.filter(encounter => encounter.success).length };
}

function sampleTrips(snapshot: ActivitySnapshot, count: number, lane: string) {
  return Array.from({ length: count }, (_, index) => measure(planExpedition(snapshot, seed(lane, index), rules), snapshot));
}

function rates(rows: readonly Outcome[]) {
  const wins = rows.filter(row => row.success).length;
  const sums = emptyPay();
  for (const row of rows) addPay(sums, row);
  return { attempts: rows.length, wins, winRate: wins / rows.length, interval95: wilson(wins, rows.length),
    rewards: Object.fromEntries(Object.entries(sums).map(([key, value]) => [key, value / rows.length])),
    timeouts: rows.reduce((sum, row) => sum + row.timeouts, 0), potionsUsed: rows.reduce((sum, row) => sum + row.potions, 0) / rows.length,
    maxBossHit: rows.reduce((max, row) => Math.max(max, row.bossHit), 0),
    wonStages: [1, 2, 3, 4].map(stage => rows.filter(row => row.wonStages >= stage).length) };
}

const cadences = ['light', 'regular', 'intensive'] as const;
const strategies = ['usual', 'safe', 'extra'] as const;
type Cadence = typeof cadences[number];
type Strategy = typeof strategies[number];

function gameDayFor(frozenStart: number, frozenFinish: number): number | null {
  return frozenFinish >= start && frozenFinish < end ? Math.floor(frozenStart / gameDayMs) : null;
}

function schedule(cadence: Cadence, slot: number): boolean {
  const realDay = Math.floor(slot * slotMs / dayMs);
  const phaseInRealDay = slot % (dayMs / slotMs);
  if (cadence === 'light') return phaseInRealDay === 0 && [0, 2, 4].includes(realDay % 7);
  if (cadence === 'regular') return phaseInRealDay === 0;
  return slot % 3 !== 2;
}

function calendar(cadence: Cadence, strategy: Strategy, normal: readonly Outcome[], woodland: readonly Outcome[],
  staminaMaximum: number, cost: number, label: string, index: number) {
  const pay = emptyPay();
  const days = new Set<number>();
  let attempts = 0, usualTrips = 0, safeTrips = 0, addedTrips = 0, rested = 0, stamina = staminaMaximum;
  let earnedAt: number | null = null;
  for (let slot = 0; slot < (end - start) / slotMs; slot++) {
    const usual = schedule(cadence, slot);
    const extra = !usual && earnedAt === null && strategy === 'extra' && slot % (dayMs / slotMs) === 6;
    if ((!usual && !extra) || stamina < cost) {
      rested += Number(usual || extra);
      stamina = staminaMaximum;
      continue;
    }
    const slotSeed = seededRandom(seed(`calendar:${label}:${cadence}:${slot}`, index));
    const safe = earnedAt === null && strategy !== 'usual';
    const pool = safe ? woodland : normal;
    const result = pool[Math.floor(slotSeed() * pool.length)];
    const frozenStart = start + slot * slotMs;
    const frozenFinish = frozenStart + slotMs;
    const day = gameDayFor(frozenStart, frozenFinish);
    attempts++;
    addedTrips += Number(extra);
    safeTrips += Number(safe);
    usualTrips += Number(!safe);
    stamina -= cost;
    addPay(pay, result);
    if (result.success && day !== null && earnedAt === null) {
      days.add(day);
      if (days.size === 3) earnedAt = frozenFinish;
    }
  }
  return { attempts, usualTrips, safeTrips, addedTrips, rested, earnedHours: earnedAt === null ? null : (earnedAt - start) / 3_600_000, ...pay };
}

function summarizeCalendar(rows: ReturnType<typeof calendar>[]) {
  const earned = rows.flatMap(row => row.earnedHours === null ? [] : [row.earnedHours]).sort((a, b) => a - b);
  const sum = (key: Exclude<keyof ReturnType<typeof calendar>, 'earnedHours'>) => rows.reduce((total, row) => total + row[key], 0) / rows.length;
  return { samples: rows.length, earned: earned.length, share: earned.length / rows.length,
    interval95: wilson(earned.length, rows.length), medianHoursAmongEarned: earned[Math.floor(earned.length / 2)] ?? null,
    ...Object.fromEntries((['attempts', 'usualTrips', 'safeTrips', 'addedTrips', 'rested', 'xp', 'gold', 'salvage', 'gear'] as const)
      .map(key => [key, sum(key)])) };
}

function expeditionEvidence() {
  const raw = {} as Record<string, unknown>;
  const rows = profiles.map(profile => {
    const fixture = preparation(profile.id, profile.level, profile.build, slotAt(start).index);
    const setup = prepareActivity(fixture, rules);
    const normal = asSnapshot(fixture, setup, { kind: 'expedition', expeditionId: profile.route }, profile.pve);
    const easier = asSnapshot(fixture, setup, { kind: 'expedition', expeditionId: 'woodland' }, profile.pve);
    const usualTrips = sampleTrips(normal, holdout.expedition, `trip:${profile.id}`);
    const woodlandTrips = profile.route === 'woodland' ? usualTrips : sampleTrips(easier, holdout.expedition, `trip:${profile.id}`);
    raw[profile.id] = { usualTrips, woodlandTrips: profile.route === 'woodland' ? 'same-as-usual' : woodlandTrips };
    const schedules = cadences.flatMap(cadence => strategies.map(strategy => ({ cadence, strategy,
      ...summarizeCalendar(Array.from({ length: holdout.calendar }, (_, index) => calendar(cadence, strategy, usualTrips, woodlandTrips,
        setup.staminaMaximum, setup.costs.expedition, profile.id, index))) })));
    return { id: profile.id, level: profile.level, route: profile.route, staminaMaximum: setup.staminaMaximum,
      expeditionStamina: setup.costs.expedition, usual: rates(usualTrips), woodland: rates(woodlandTrips), schedules };
  });
  return { rows, raw };
}

function deepEvidence() {
  const raw = {} as Record<string, unknown>;
  const rows = deepProfiles.flatMap(profile => [0, 2].map(potions => {
    const id = `${profile.id}-${potions}p`;
    const fixture = preparation(profile.id, 30, profile.build, slotAt(start).index + 1);
    const setup = prepareActivity(fixture, rules);
    const snapshot = asSnapshot(fixture, setup, { kind: 'deep', depth: 30 }, profile.pve, potions);
    const tries = sampleTrips(snapshot, holdout.deep, 'deep-30-paired');
    raw[id] = tries;
    const rate = rates(tries);
    const percentile = (p: number) => rate.winRate > 0 ? Math.max(1, Math.ceil(Math.log(1 - p) / Math.log(1 - rate.winRate))) : null;
    return { id, role: profile.pve?.role?.id ?? null, classId: profile.build.classId, potions, band: profile.band ?? null,
      cost: setup.costs.deep, p50Weeks: percentile(.5), p90Weeks: percentile(.9),
      firstThreeWeeks: 1 - (1 - rate.winRate) ** 3, firstEightWeeks: 1 - (1 - rate.winRate) ** 8, ...rate };
  }));
  return { rows, raw };
}

function parityEvidence() {
  const slotIndex = slotAt(start).index;
  const arenaSlot = slotIndex + 2;
  const partySlot = slotIndex + 1;
  const arenaProfiles = [...profiles.slice(4), profiles[0]];
  const arenaInputs = arenaProfiles.map(profile => preparation(profile.id, profile.level, profile.build, arenaSlot));
  const partyInputs = arenaProfiles.slice(0, 2).map(profile => preparation(profile.id, profile.level, profile.build, partySlot));
  const soloInputs = profiles.map(profile => preparation(profile.id, profile.level, profile.build, slotIndex));
  const deepInput = preparation('deep-parity', 30, deepProfiles[1].build, partySlot);
  const withDefaultPlan = (fixture: PreparationInput): PreparationInput => ({ ...fixture,
    build: { ...fixture.build, targetPriority: 'lowest-health' } });

  function resultAt(index: number, cosmetic: typeof cosmeticStates[number], explicit: boolean) {
    const prepare = (input: PreparationInput) => prepareActivity({ ...(explicit ? withDefaultPlan(input) : input), cosmetic } as PreparationInput, rules);
    const preparedArena = arenaInputs.map(prepare);
    const arenaEntrants = preparedArena.map((result, i) => ({ gladiatorId: arenaInputs[i].gladiatorId, activityId: `arena-${i}`,
      seasonId: 'crossovers-parity', slotIndex: arenaSlot, league: 'bronze' as const, rating: 1000 + i * 5, fighter: result.arenaFighter }));
    const assignments = pairArena({ slotIndex: arenaSlot, league: 'bronze', seasonId: 'crossovers-parity', rulesVersion: rules.version,
      historyFromSlot: arenaSlot - rules.matchmaking.recentPairingSlots, entrants: arenaEntrants, recent: [] }, seed('arena-pair', index), rules).assignments;
    assert(assignments.some(assignment => assignment.kind === 'human') && assignments.some(assignment => assignment.kind === 'npc'));
    const arena = assignments.map(assignment => simulateArena({ kind: 'arena', battleId: assignment.battleId, slotIndex: arenaSlot,
      rulesVersion: rules.version, startsAtMs: arenaSlot * slotMs, revealAtMs: arenaSlot * slotMs + rules.arena.revealAfterMs,
      assignment, names: assignment.sides.map(side => side.gladiatorId), round: assignment.round }, seed(`arena:${assignment.battleId}`, index), rules));
    const party = partyInputs.map(prepare);
    const seats: DungeonSeat[] = party.map((setup, i) => ({ kind: 'human' as const, seat: i as 0 | 1, activityId: `party-${i}`,
      gladiatorId: partyInputs[i].gladiatorId, name: partyInputs[i].gladiatorId, level: partyInputs[i].level, build: setup.snapshot,
      ...(explicit ? { targetPriority: 'lowest-health' as const } : {}) }));
    seats.push(...hiredRolesFor(party.map(setup => setup.snapshot.stance)).map(role => ({ seat: 2 as const, kind: 'hireling' as const, role })));
    const dungeonInput: DungeonRunInput = { kind: 'dungeon', runId: 'crossovers-parity', dungeonId: 'troll-hall', slotIndex: partySlot,
      startsAtMs: partySlot * slotMs, rulesVersion: rules.version, seats, ...(explicit ? { dungeonTargetingVersion: 1 } : {}) };
    const dungeon = planDungeonRun(dungeonInput, seed('dungeon', index), rules);
    const solo = soloInputs.map((input, i) => {
      const setup = prepare(input);
      const activity = { ...asSnapshot(input, setup, { kind: 'expedition', expeditionId: profiles[i].route }, profiles[i].pve), cosmetic };
      const plan = planExpedition(activity, seed(`parity-solo:${i}`, index), rules);
      return { plan, progression: applyXp(input.level, 0, plan.rewards.xp, rules),
        bag: planInventoryGrant(input.items, plan.rewards.loot, plan.catalogVersion === 'v2' ? CATALOG_V2 : CATALOG_V1, rules),
        stamina: setup.staminaMaximum - setup.costs.expedition, league: setup.league };
    });
    const deepSnapshot = { ...asSnapshot(deepInput, prepare(deepInput), { kind: 'deep', depth: 30 }, deepProfiles[1].pve, 2), cosmetic };
    const deep = planExpedition(deepSnapshot, seed('parity-deep', index), rules);
    const frozen = preparedArena.map(prepared => {
      const { targetPriority, ...snapshot } = prepared.snapshot;
      assert.equal(targetPriority, explicit ? 'lowest-health' : undefined);
      return { ...prepared, snapshot };
    });
    return { frozen, assignments, arena, dungeon, solo, deep };
  }

  const comparisons = [];
  for (let index = 0; index < holdout.parity; index++) {
    const control = resultAt(index, cosmeticStates[0], false);
    for (const state of cosmeticStates) for (const explicit of [false, true]) {
      if (state === cosmeticStates[0] && !explicit) continue;
      const candidate = resultAt(index, state, explicit);
      const lanes = Object.keys(control).map(key => {
        const name = key as keyof typeof control;
        const controlBytes = JSON.stringify(control[name]);
        const candidateBytes = JSON.stringify(candidate[name]);
        assert.ok(candidateBytes === controlBytes, `Parity changed in ${name} for ${JSON.stringify(state)} default=${explicit}`);
        return { name, sha256: sha(candidateBytes), bytes: Buffer.byteLength(candidateBytes) };
      });
      comparisons.push({ index, phase: state.phase, entitlement: state.entitlement, wornSkin: state.wornSkin, explicit, lanes });
    }
  }
  return comparisons;
}

function main() {
  const [label, ...extra] = process.argv.slice(2);
  assert(label && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label) && !extra.length, 'Usage: node scripts/balance/crossovers.ts <evidence-label>');
  const out = resolve(root, '.superpowers', `crossovers-balance-${label}`);
  mkdirSync(out);
  const registration = register(out);
  assert.equal(gameDayFor(start - slotMs, start), start / gameDayMs - 1);
  assert.equal(gameDayFor(start - slotMs - 1, start - 1), null);
  assert.equal(gameDayFor(end - slotMs, end), null);
  assert.equal(gameDayFor(start + 2 * slotMs, start + 3 * slotMs), start / gameDayMs);
  const expedition = expeditionEvidence();
  const deep = deepEvidence();
  const parity = parityEvidence();
  const failures: string[] = [];
  for (const row of expedition.rows) {
    const light = row.schedules.find(schedule => schedule.cadence === 'light' && schedule.strategy === 'usual')!;
    const regular = row.schedules.find(schedule => schedule.cadence === 'regular' && schedule.strategy === 'usual')!;
    if (light.interval95[0] < (row.level === 1 ? gates.lightStarterLower95 : gates.lightEstablishedLower95)) failures.push(`${row.id}: light calendar`);
    if (row.level === 1 && regular.interval95[0] < gates.regularStarterLower95) failures.push(`${row.id}: regular starter calendar`);
    if (row.usual.timeouts || row.woodland.timeouts) failures.push(`${row.id}: timeout`);
  }
  for (const row of deep.rows) {
    if (row.timeouts || row.maxBossHit > gates.maxBossHitFraction) failures.push(`${row.id}: Deep pacing or boss cap`);
    if (row.potions === 2 && row.band && (row.interval95[0] < row.band[0] || row.interval95[1] > row.band[1])) failures.push(`${row.id}: registered common/mixed band`);
  }
  const mixed = deep.rows.find(row => row.id === 'deep-30-mixed-none-2p')!;
  if (mixed.winRate > gates.maximumEarlyClearWithMixedKit || mixed.firstEightWeeks < gates.minimumClearByWeekEightWithMixedKit) failures.push('Maximus prestige/weekly feasibility');
  const artifacts = { rawExpedition: writeJson(resolve(out, 'expedition-samples.json'), expedition.raw),
    rawDeep: writeJson(resolve(out, 'deep-samples.json'), deep.raw), parity: writeJson(resolve(out, 'parity.json'), parity) };
  for (const [file, digest] of Object.entries(registration.files)) assert.equal(sha(readFileSync(resolve(root, file))), digest, `Input changed: ${file}`);
  const report = { ok: failures.length === 0, failures, baseline: registration.baseline, node: process.version,
    evidence: relative(root, out).replaceAll('\\', '/'), registrationSha256: registration.registrationSha256, files: registration.files,
    seedPrefix: 'cloudiator-crossovers-271661b6', holdout, gates, artifacts,
    expedition: expedition.rows, deep: deep.rows, parity: { pairedStateAndPlanComparisons: parity.length, lanes: Object.keys(parity[0].lanes).length,
      exactLaneComparisons: parity.reduce((total, row) => total + row.lanes.length, 0) } };
  writeJson(resolve(out, 'summary.json'), report);
  console.log(JSON.stringify({ ok: report.ok, failures, evidence: report.evidence, parity: report.parity }));
  if (!report.ok) process.exitCode = 1;
}

main();
