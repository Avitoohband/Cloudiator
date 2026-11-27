import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { DungeonId } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { DungeonRunInput, DungeonRunPlan, DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import type { PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import type { ActivitySnapshot, BuildSnapshot, ClassId, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { isNewExpeditionId } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { hiredRolesFor } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { buildAt } from './verify-v3.ts';
import { wilson } from './sims.ts';
import { deepCases, upperDungeons, upperExpeditions } from './roles-merge-cases.ts';

type Armor = Parameters<typeof buildAt>[3] & string;
type Weapon = Parameters<typeof buildAt>[2] & string;
type ExpeditionId = keyof typeof CATALOG_V1.expeditions;
type Human = Extract<DungeonSeat, { kind: 'human' }>;
type Filler = 'hireling' | 'automatic';
type Variant = 'baseline' | 'candidate';
export type DungeonCase = Readonly<{
  kind: 'dungeon'; label: string; legacy: DungeonRunInput; enabled: DungeonRunInput; filler: Filler;
  reference?: boolean; band?: readonly [number, number]; replacementOf?: string; compareRoleWith?: string;
  winningBossRangeMs?: readonly [number, number];
}>;
export type ExpeditionCase = Readonly<{ kind: 'expedition'; label: string; legacy: ActivitySnapshot; enabled: ActivitySnapshot;
  band?: readonly [number, number] }>;
type MatrixCase = DungeonCase | ExpeditionCase;
type Group = 'reference' | 'troll-hall' | 'raider-stronghold' | 'wolf-den' | 'roles' | 'expedition' | 'extremes'
  | 'upper' | 'skychain' | 'upper-expedition' | 'deep';
type RuleVersion = 'v3' | 'v4';
type SourceManifest = ReturnType<typeof registerSources>;
const root = fileURLToPath(new URL('../../', import.meta.url));
const baseCommit = 'fc8976d97ae0b7870e2a4d8d3f5ceb97dc5e5e55';
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const contracts = `${shared}/contracts`;
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const local = (file: string) => relative(root, file).replaceAll('\\', '/');
const gitRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, ...args], { cwd: root, windowsHide: true });
const classes = ['berserker', 'guardian', 'duelist'] as const;
const weapons = ['sword', 'axe', 'spear', 'bow'] as const;
const bands = { solo: [.07, .13], trio: [.20, .30] } as const;
const rewardKeys = ['xp', 'gold', 'salvage', 'gear'] as const;
const thresholds = { replacementFloor: -.03, fightPacing: .15, maxBossHit: .30, payoutDrift: .10, expeditionDrift: .05,
  maxMeanRunMs: 100, logP95Review: .25, repeatedRoleReview: .05 } as const;
const trollHallReplacementPolicy = { lossLimitPoints: 3.5, decimalPlaces: 1 } as const;
const firstCount = 2000, maximumCount = 10000;
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;

function snapshot(out: string, file: string, bytes: Buffer) {
  const destination = resolve(out, file);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes, { flag: 'wx' });
  return hash(bytes);
}

function registerSources(out: string, version: RuleVersion = 'v3') {
  const head = git('rev-parse', 'HEAD').toString().trim();
  const control = version === 'v3' ? baseCommit : git('rev-parse', 'bdf5ca0').toString().trim();
  const mergeHead = git('rev-parse', '--git-path', 'MERGE_HEAD').toString().trim();
  const parent = version === 'v4' && existsSync(resolve(root, mergeHead)) ? 'MERGE_HEAD' : head;
  if (git('merge-base', control, parent).toString().trim() !== control) {
    throw new Error(`Candidate ${parent} does not descend from retained baseline ${control}`);
  }
  const baseline = Object.fromEntries(git('ls-tree', '-r', '--name-only', control, domain, contracts).toString().trim()
    .split(/\r?\n/).filter(file => file.endsWith('.ts')).map(file => [file, snapshot(resolve(out, 'baseline'), file, git('show', `${control}:${file}`))]));
  const candidate = Object.fromEntries([domain, contracts].flatMap(directory => readdirSync(resolve(root, directory))
    .filter(file => file.endsWith('.ts')).map(file => `${directory}/${file}`)).sort()
    .map(file => [file, snapshot(resolve(out, 'candidate'), file, readFileSync(resolve(root, file)))]));
  const setup = Object.fromEntries(['AGENTS.md', 'package.json', 'package-lock.json', 'tsconfig.json',
    'docs/balance/2026-11-16-2.0-proposal.json',
    ...readdirSync(resolve(root, 'scripts/balance')).filter(file => file.endsWith('.ts')).sort().map(file => `scripts/balance/${file}`),
  ].map(file => [file, snapshot(resolve(out, 'setup'), `${file}.source`, readFileSync(resolve(root, file)))]));
  return { registeredAt: new Date().toISOString(), baseCommit: control, candidateCommit: head, node: process.version, baseline, candidate, setup };
}

function checkSources(out: string, sources: SourceManifest) {
  for (const variant of ['baseline', 'candidate', 'setup'] as const) {
    for (const [file, digest] of Object.entries(sources[variant])) {
      const saved = resolve(out, variant, variant === 'setup' ? `${file}.source` : file);
      if (hash(readFileSync(saved)) !== digest) throw new Error(`Captured ${variant} changed: ${file}`);
      if (variant !== 'baseline' && hash(readFileSync(resolve(root, file))) !== digest) throw new Error(`Worktree source changed: ${file}`);
    }
  }
}

async function loadEngine(out: string, variant: Variant, version: RuleVersion = 'v3') {
  const base = resolve(out, variant, domain);
  async function load<T>(name: string): Promise<T> { return import(pathToFileURL(resolve(base, `${name}.ts`)).href) as Promise<T>; }
  const rules = version === 'v4' ? (await load<typeof import('../../supabase/functions/_shared/domain/rules-v4.ts')>('rules-v4')).RULES_V4
    : (await load<typeof import('../../supabase/functions/_shared/domain/rules-v3.ts')>('rules-v3')).RULES_V3;
  const { planDungeonRun: dungeon } = await load<typeof import('../../supabase/functions/_shared/domain/dungeon.ts')>('dungeon');
  const { planExpedition: expedition } = await load<typeof import('../../supabase/functions/_shared/domain/expedition.ts')>('expedition');
  const { groupDungeon: grouping } = await load<typeof import('../../supabase/functions/_shared/domain/dungeon-grouping.ts')>('dungeon-grouping');
  const stats = await load<typeof import('../../supabase/functions/_shared/domain/stats.ts')>('stats');
  return { rules, dungeon, expedition, grouping, stats };
}
type Engine = Awaited<ReturnType<typeof loadEngine>>;

type PartyRecipe = Readonly<{ dungeon: DungeonId; label: string; stances: readonly Stance[]; armor: readonly Armor[];
  classes?: readonly ClassId[]; weapons?: readonly Weapon[]; roles?: readonly (PveRole | null)[]; level?: number;
  reference?: boolean; band?: DungeonCase['band']; replacementOf?: string; compareRoleWith?: string; filler?: Filler; potion?: boolean;
}>;

function dungeonCase(recipe: PartyRecipe): DungeonCase {
  const level = recipe.level ?? CATALOG_V1.dungeons[recipe.dungeon].requiredLevel;
  const partyClasses = recipe.classes ?? classes;
  if (recipe.stances.length !== recipe.armor.length || recipe.stances.length > partyClasses.length) throw new Error('Invalid party registration');
  const humans: Human[] = recipe.stances.map((stance, seat) => ({ kind: 'human', seat: seat as Human['seat'],
    gladiatorId: partyClasses[seat], activityId: `activity-${partyClasses[seat]}`, name: partyClasses[seat], level,
    build: { ...buildAt(level, partyClasses[seat], recipe.weapons?.[seat] ?? 'sword', recipe.armor[seat]), stance },
    ...(recipe.potion ? { healthPotion: { belowPercent: 40 as const, count: 1 } } : {}) }));
  const hirelings: DungeonSeat[] = hiredRolesFor(recipe.stances).map((role, index) =>
    ({ seat: (humans.length + index) as Human['seat'], kind: 'hireling', role }));
  const legacy: DungeonRunInput = { kind: 'dungeon', runId: `matrix-${recipe.dungeon}`, slotIndex: 1,
    startsAtMs: RULES_V3.clock.slotMs, dungeonId: recipe.dungeon, rulesVersion: 'v3', seats: [...humans, ...hirelings] };
  const enabled: DungeonRunInput = { ...legacy, pveVersion: 'pve-v1', dungeonTargetingVersion: 1,
    seats: [...humans.map((human, index) => ({ ...human, targetPriority: 'lowest-health' as const,
      pve: { version: 'pve-v1' as const, role: recipe.roles?.[index] ?? null } })), ...hirelings] };
  return { kind: 'dungeon', label: recipe.label, legacy, enabled, filler: recipe.filler ?? 'hireling',
    ...(recipe.reference ? { reference: true } : {}), ...(recipe.band ? { band: recipe.band } : {}),
    ...(recipe.replacementOf ? { replacementOf: recipe.replacementOf } : {}),
    ...(recipe.compareRoleWith ? { compareRoleWith: recipe.compareRoleWith } : {}) };
}

function referenceCases(dungeon: DungeonId): DungeonCase[] {
  // Archived Round 10 prefix-matched rows. Troll Hall lacks a single archived chain spanning both defined clear bands.
  const fixtures: Record<DungeonId, { armor: Armor; stances: readonly [Stance, Stance, Stance]; solo?: Pick<PartyRecipe, 'armor' | 'stances'> }> = {
    'wolf-den': { armor: 'light', stances: ['offensive', 'defensive', 'offensive'] },
    'raider-stronghold': { armor: 'light', stances: ['defensive', 'balanced', 'offensive'] },
    'troll-hall': { armor: 'medium', stances: ['defensive', 'defensive', 'balanced'], solo: { armor: ['light'], stances: ['balanced'] } },
  };
  const fixture = fixtures[dungeon];
  const label = (size: number) => `${dungeon}-humans-${size}`;
  return ([1, 2, 3] as const).map(size => {
    const independentSolo = size === 1 && fixture.solo;
    return dungeonCase({ dungeon, label: label(size), reference: true, stances: independentSolo ? independentSolo.stances : fixture.stances.slice(0, size),
      armor: independentSolo ? independentSolo.armor : Array<Armor>(size).fill(fixture.armor),
      ...(size === 1 ? { band: bands.solo } : size === 3 ? { band: bands.trio, replacementOf: label(2) }
        : fixture.solo ? {} : { replacementOf: label(1) }) });
  });
}

const role = (id: PveRole['id'], ability: PveRole['ability'], level: PveRole['level'] = 1): PveRole => ({ id, ability, level });
const starterRoles = [role('tank', 'stand-firm'), role('summoner', 'call-ember-spirit'), role('buffer', 'rally'), role('ranger', 'longshot')] as const;
const unlockedRoles = [role('tank', 'shield-line', 3), role('summoner', 'call-frost-spirit', 3), role('buffer', 'ward', 3), role('ranger', 'split-shot', 3)] as const;
function roleCases(): DungeonCase[] {
  const cases: DungeonCase[] = [];
  for (const dungeon of Object.keys(CATALOG_V1.dungeons) as DungeonId[]) {
    const reference = referenceCases(dungeon).at(-1)!;
    const builds = reference.legacy.seats.filter((seat): seat is Human => seat.kind === 'human').map(seat => seat.build);
    const fixture = { dungeon, armor: Array<Armor>(3).fill(dungeon === 'troll-hall' ? 'medium' : 'light'),
      stances: builds.map(build => build.stance), weapons: ['bow', 'bow', 'bow'] as const };
    const control = `${dungeon}-role-control`;
    cases.push(dungeonCase({ ...fixture, label: control }));
    for (const crew of [starterRoles, unlockedRoles]) {
      for (const [i, omitted] of crew.entries()) {
        const mixed = crew.filter(member => member !== omitted);
        // Rotate seats between matched fixtures to avoid favoring the lowest eligible target.
        const roles = mixed.map((_, j) => mixed[(i + j) % mixed.length]);
        cases.push(dungeonCase({ ...fixture, label: `${dungeon}-mixed-${omitted.level}-no-${omitted.id}`, roles, compareRoleWith: control }));
        cases.push(dungeonCase({ ...fixture, label: `${dungeon}-repeat-${omitted.ability}`, roles: [omitted, omitted, omitted], compareRoleWith: control }));
      }
    }
    cases.push(dungeonCase({ ...fixture, label: `${dungeon}-solo-with-bots`, stances: ['balanced'], armor: ['medium'],
      roles: [starterRoles[0]], filler: 'automatic', potion: true }));
  }
  return cases;
}

function extremeCases(): DungeonCase[] {
  return (Object.keys(CATALOG_V1.dungeons) as DungeonId[]).flatMap(dungeon => {
    const entry = CATALOG_V1.dungeons[dungeon].requiredLevel;
    const common = { dungeon, stances: ['offensive', 'defensive', 'balanced'] as const, potion: true };
    return [
      dungeonCase({ ...common, label: `${dungeon}-mixed-armor-elements`, armor: ['light','medium','heavy'],
        weapons: ['spear', 'axe', 'bow'], roles: [unlockedRoles[1], starterRoles[0], starterRoles[3]] }),
      dungeonCase({ ...common, label: `${dungeon}-high-armor-and-no-bow`, armor: ['heavy','heavy','heavy'],
        weapons: ['axe','sword','spear'], roles: [starterRoles[3], unlockedRoles[2], unlockedRoles[0]] }),
      dungeonCase({ ...common, label: `${dungeon}-over-level`, level: Math.max(entry + 6, 10), armor: ['light','medium','heavy'],
        classes: ['guardian','duelist','berserker'], weapons: ['bow','axe','spear'],
        roles: [unlockedRoles[3], starterRoles[1], starterRoles[2]] }),
    ];
  });
}

function expeditionCase(id: ExpeditionId, level: number, classId: ClassId, weapon: Weapon, selected: PveRole | null): ExpeditionCase {
  const build = buildAt(level, classId, weapon, 'medium');
  const derived = deriveStats(build, RULES_V3);
  const label = `${id}-${level}-${classId}-${weapon}-${selected?.ability ?? 'none'}`;
  const legacy: ActivitySnapshot = { activityId: `matrix-${id}`, gladiatorId: 'matrix-expedition', slotIndex: 0, cutoffMs: 0, rulesVersion: 'v3',
    choice: { kind: 'expedition', expeditionId: id }, scheduleVersion: 1, build, derived,
    costs: { training: 0, arena: 0, expedition: activityCost(RULES_V3.activityStamina.expedition, derived.overload), tournament: 0, rest: 0 },
    trainingPoints: 0, trainingAllowed: true, starting: { stamina: { current: derived.maxStamina, maximum: derived.maxStamina },
      level, xp: 0, earnedPoints: 10 + 4 * level, unspentPoints: 0, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false } };
  return { kind: 'expedition', label, legacy, enabled: { ...legacy, pve: { version: 'pve-v1', role: selected } } };
}

function casesFor(group: Group): MatrixCase[] {
  if (group === 'upper') return upperDungeons().filter(cell => !cell.label.startsWith('skychain-bastion'));
  if (group === 'skychain') return upperDungeons().filter(cell => cell.label.startsWith('skychain-bastion'));
  if (group === 'upper-expedition') return upperExpeditions();
  if (group === 'deep') return deepCases();
  if (group === 'reference') return (Object.keys(CATALOG_V1.dungeons) as DungeonId[]).flatMap(referenceCases);
  if (group === 'roles') return roleCases();
  if (group === 'extremes') return extremeCases();
  if (group !== 'expedition') return referenceCases(group);
  return (Object.keys(CATALOG_V1.expeditions) as ExpeditionId[]).flatMap(id => {
    const unlock = CATALOG_V1.expeditions[id].requiredLevel;
    return [...weapons.map((weapon, index) => expeditionCase(id, unlock, classes[index % classes.length], weapon, null)),
      ...[...starterRoles, ...unlockedRoles].map((selected, index) => expeditionCase(id, Math.max(3, unlock + 2),
        classes[index % classes.length], selected.id === 'ranger' ? 'bow' : weapons[index % weapons.length], selected))];
  });
}

function underV4(cell: MatrixCase): MatrixCase {
  const rulesVersion = 'v4';
  if (cell.kind === 'expedition') {
    const convert = (activity: ActivitySnapshot): ActivitySnapshot => ({
      ...activity, rulesVersion, build: { ...activity.build, rulesVersion },
    });
    return { ...cell, legacy: convert(cell.legacy), enabled: convert(cell.enabled) };
  }
  const convert = (run: DungeonRunInput): DungeonRunInput => ({
    ...run, rulesVersion, seats: run.seats.map(seat => seat.kind === 'human' ? { ...seat, build: { ...seat.build, rulesVersion } } : seat),
  });
  return { ...cell, legacy: convert(cell.legacy), enabled: convert(cell.enabled) };
}

function withAutomaticFiller(engine: Engine, input: DungeonRunInput, seed: string) {
  const humans = input.seats.filter((seat): seat is Human => seat.kind === 'human');
  const { runs } = engine.grouping({ kind: 'dungeon-grouping', dungeonId: input.dungeonId, rulesVersion: input.rulesVersion,
    slotIndex: input.slotIndex, dungeonTargetingVersion: input.dungeonTargetingVersion, entrants: humans.map(seat => ({
      gladiatorId: seat.gladiatorId, activityId: seat.activityId, name: seat.name, level: seat.level, build: seat.build,
      ...(seat.targetPriority ? { targetPriority: seat.targetPriority } : {}),
    })), bots: (['guard', 'striker'] as const).map((role, i) => ({ gladiatorId: `bot-${i}`, activityId: `bot-activity-${i}`,
      name: `bot-${i}`, level: humans[0].level, role })) }, `${seed}:grouping`, engine.rules);
  if (runs.length !== 1 || runs[0].seats.filter(seat => seat.kind === 'bot').length !== 2) throw new Error('Expected an ordinary solo auto-group with two bot fillers');
  const seats = runs[0].seats.map(seat => seat.kind === 'human' ? { ...seat,
    ...(humans[0].healthPotion ? { healthPotion: humans[0].healthPotion } : {}),
    ...(input.pveVersion ? { pve: humans[0].pve } : {}),
  } : seat);
  return { ...input, runId: runs[0].runId, seats };
}

type Reward = { xp: number; money: number; loot: ReadonlyArray<{ catalogId: string; quantity: number }> };
function rewards(reward: Reward, stamina: number) {
  const { xp, money, loot } = reward;
  const salvage = loot.filter(item => item.catalogId === CATALOG_V1.salvage.id).reduce((sum, item) => sum + item.quantity, 0);
  const gear = loot.filter(item => item.catalogId !== CATALOG_V1.salvage.id).reduce((sum, item) => sum + item.quantity, 0);
  return { xp, gold: money, salvage, gear, stamina };
}

function measure(plan: DungeonRunPlan | ExpeditionPlan, input: DungeonRunInput | ActivitySnapshot, engine: Engine) {
  const boss = 'fights' in plan ? plan.fights.find(fight => fight.ordinal === 4) : undefined;
  const deepFinal = 'choice' in input && input.choice.kind === 'deep' && 'encounters' in plan
    ? plan.encounters.find(fight => fight.index === 4)?.battleLog : undefined;
  const logs = 'fights' in plan ? plan.fights.map(fight => fight.log) : plan.encounters.map(encounter => encounter.battleLog);
  const timeouts = logs.filter(log => log.durationMs === engine.rules.combat.maximumDurationMs).length;
  const maxBossHit = boss?.log.events.reduce((largest, event) => {
    if (event.kind !== 'attack') return largest;
    const attacker = boss.log.participants.find(unit => unit.id === event.attackerId);
    const target = boss.log.participants.find(unit => unit.id === event.defenderId);
    return attacker?.role === 'major' && target ? Math.max(largest, event.damage / target.maxHealth) : largest;
  }, 0) ?? deepFinal?.events.reduce((largest, event) => {
    const [player, enemy] = deepFinal.participants;
    return event.kind === 'attack' && event.attackerId === enemy.id && event.defenderId === player.id
      ? Math.max(largest, event.damage / player.maxHealth) : largest;
  }, 0) ?? 0;
  const attempts = [];
  const roleXp = [];
  if ('seats' in input && 'outcomes' in plan) {
    for (const seat of input.seats) {
      if (seat.kind !== 'human') continue;
      const outcome = plan.outcomes.find(member => member.gladiatorId === seat.gladiatorId)!;
      attempts.push(rewards(outcome.rewards, engine.stats.activityCost(engine.rules.activityStamina.dungeon,
        engine.stats.deriveStats(seat.build, engine.rules).overload)));
      roleXp.push(seat.pve?.role && !outcome.overLevel ? outcome.won.reduce((sum, fight) => sum + (fight === 4 ? 4 : 2), 0) : 0);
    }
  } else if ('starting' in input && 'encounters' in plan) {
    const cost = input.choice.kind === 'deep' ? input.costs.deep : input.costs.expedition;
    if (cost === undefined) throw new Error('Missing frozen solo stamina cost');
    attempts.push(rewards(plan.rewards, cost));
    const { level } = input.starting;
    const eligible = plan.expeditionId === 'woodland' ? level >= 3 && level <= 8 : plan.expeditionId === 'outpost' ? level >= 5 && level <= 12 : level >= 10;
    roleXp.push(input.pve?.role && eligible ? plan.encounters.filter(encounter => encounter.success).length : 0);
  }
  const abilityCasts: Record<string, number> = {};
  let hits = 0, mitigated = 0, pots = 0, elemental = 0, attacks = 0, damage = 0, overkill = 0;
  for (const log of logs) for (const event of log.events) {
    if (event.kind === 'potion') pots++;
    if (event.kind === 'ability') abilityCasts[event.ability] = (abilityCasts[event.ability] ?? 0) + 1;
    if (event.kind !== 'attack') continue;
    attacks++;
    if (!event.hit) continue;
    hits++;
    damage += event.damage;
    overkill += Math.max(0, event.damage - event.healthBefore);
    mitigated += event.protection?.prevented ?? 0;
    elemental += event.elemental?.damage ?? 0;
  }
  return { clear: 'encounters' in plan ? plan.success : boss?.won ?? false, timeouts, maxBossHit, bossMs: boss?.log.durationMs ?? null,
    winningBossMs: boss?.won ? boss.log.durationMs : null,
    healthCarry: logs.map(log => log.finalHp), roomsWon: 'fights' in plan ? plan.fights.filter(fight => fight.ordinal < 4 && fight.won).length : null,
    logBytes: logs.reduce((sum, log) => sum + Buffer.byteLength(JSON.stringify(log)), 0), abilityCasts, roleXp, attempts, attacks, hits,
    damage, mitigated, elemental, pots, overkill };
}

type Measurement = ReturnType<typeof measure>;
type Row = { seed: string; label: string; baseline: Measurement; candidate: Measurement; parity: boolean; digest: string; cpuMs: number; elapsedMs: number };
function timed<T>(run: () => T) {
  const cpu = process.threadCpuUsage(), wall = performance.now(), value = run();
  const elapsedMs = performance.now() - wall;
  const { user, system } = process.threadCpuUsage(cpu);
  return { value, cpuMs: (user + system) / 1000, elapsedMs };
}
function trial(cell: MatrixCase, seed: string, v3: Engine, pve: Engine): Row {
  if (cell.kind === 'expedition') {
    const previous = v3.expedition(cell.legacy, seed, v3.rules);
    const retained = pve.expedition(cell.legacy, seed, pve.rules);
    const defaulted = pve.expedition({ ...cell.legacy, build: { ...cell.legacy.build, targetPriority: 'lowest-health' } }, seed, pve.rules);
    const { value: current, ...timing } = timed(() => pve.expedition(cell.enabled, seed, pve.rules));
    return { seed, label: cell.label, baseline: measure(previous, cell.legacy, v3), candidate: measure(current, cell.enabled, pve),
      parity: JSON.stringify(previous) === JSON.stringify(retained) && JSON.stringify(retained) === JSON.stringify(defaulted),
      digest: hash(JSON.stringify(current)), ...timing };
  }
  const legacy = cell.filler === 'automatic' ? withAutomaticFiller(v3, cell.legacy, seed) : cell.legacy;
  const enabled = cell.filler === 'automatic' ? withAutomaticFiller(pve, cell.enabled, seed) : cell.enabled;
  const unstamped = cell.filler === 'automatic' ? withAutomaticFiller(pve, cell.legacy, seed) : cell.legacy;
  const defaulted: DungeonRunInput = { ...unstamped, dungeonTargetingVersion: 1, seats: unstamped.seats.map(seat => seat.kind === 'human'
    ? { ...seat, targetPriority: 'lowest-health' } : seat) };
  const previous = v3.dungeon(legacy, seed, v3.rules), oldBytes = JSON.stringify(previous);
  const parity = oldBytes === JSON.stringify(pve.dungeon(unstamped, seed, pve.rules)) && oldBytes === JSON.stringify(pve.dungeon(defaulted, seed, pve.rules));
  const { value: current, ...timing } = timed(() => pve.dungeon(enabled, seed, pve.rules));
  if (!current.fights[0].log.pveVersion) throw new Error('Candidate did not record an enabled profile');
  return { seed, label: cell.label, baseline: measure(previous, legacy, v3), candidate: measure(current, enabled, pve), parity,
    digest: hash(JSON.stringify(current)), ...timing };
}

type Shard = { out: string; prefix: string; cells: MatrixCase[]; first: number; end: number; version?: RuleVersion };
async function runShard(shard: Shard) {
  const v3 = await loadEngine(shard.out, 'baseline', shard.version), pve = await loadEngine(shard.out, 'candidate', shard.version);
  const summaries = [];
  for (const cell of shard.cells) {
    const rows = Array.from({ length: shard.end - shard.first }, (_, offset) => trial(cell, `${shard.prefix}${shard.first + offset}`, v3, pve));
    const rerun = trial(cell, rows[0].seed, v3, pve);
    if (rerun.digest !== rows[0].digest) throw new Error(`Nondeterministic ${cell.label}/${rows[0].seed}`);
    const file = `${cell.label}-${shard.first}-${shard.end - 1}.jsonl`;
    const digest = snapshot(shard.out, file, Buffer.from(`${rows.map(row => JSON.stringify(row)).join('\n')}\n`));
    summaries.push({ label: cell.label, first: shard.first, end: shard.end, file, digest });
  }
  return summaries;
}
type Raw = Awaited<ReturnType<typeof runShard>>[number];

function queueShard(shard: Shard) {
  return new Promise<Raw[]>((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: shard });
    worker.once('message', done);
    worker.once('error', reject);
    worker.once('exit', code => { if (code !== 0) reject(new Error(`Shard ${shard.first} exited ${code}`)); });
  });
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const ranked = (values: number[], q: number) => values.length ? values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)] : null;
function median(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}
function paired(values: number[]) {
  const mean = average(values);
  const error = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length * (values.length - 1)));
  return { mean, interval: [mean - 1.959964 * error, mean + 1.959964 * error] as const };
}

function summarize(rows: Row[], which: Variant) {
  const runs = rows.map(row => row[which]);
  const wins = runs.filter(run => run.clear).length;
  const bossMs = runs.flatMap(run => run.bossMs === null ? [] : [run.bossMs]);
  const payments = runs.flatMap(run => run.attempts);
  const stamina = payments.reduce((sum, attempt) => sum + attempt.stamina, 0);
  const roleXp = average(runs.flatMap(run => run.roleXp));
  return { wins, clear: wins / rows.length, wilson95: wilson(wins, rows.length), bossReached: bossMs.length,
    bossMsP50: ranked(bossMs, .5), bossMsP95: ranked(bossMs, .95), timeouts: runs.reduce((sum, run) => sum + run.timeouts, 0),
    winningBossMsP50: median(runs.flatMap(run => run.winningBossMs == null ? [] : [run.winningBossMs])),
    maxBossHit: Math.max(...runs.map(run => run.maxBossHit)), logP95Bytes: ranked(runs.map(run => run.logBytes), .95)!,
    meanStamina: stamina / payments.length, payoutPerStamina: Object.fromEntries(rewardKeys.map(key => [key,
      payments.reduce((sum, attempt) => sum + attempt[key], 0) / stamina])) as Record<typeof rewardKeys[number], number>,
    roleXp, projectedAttemptsToRank3: roleXp ? 30 / roleXp : null, projectedAttemptsToRank5: roleXp ? 100 / roleXp : null,
    meanPotionUse: average(runs.map(run => run.pots)) };
}

function assess(cell: MatrixCase, rows: Map<string, Row[]>, replacementPolicy?: typeof trollHallReplacementPolicy) {
  const series = rows.get(cell.label)!;
  const old = summarize(series, 'baseline'), current = summarize(series, 'candidate');
  const failures: string[] = [], review: string[] = [], crossings: string[] = [];
  const diff = paired(series.map(row => Number(row.candidate.clear) - Number(row.baseline.clear)));
  const check = (title: string, value: number, lower: number, upper: number, interval?: readonly number[]) => {
    if (value < lower || value > upper) failures.push(`${title} ${pct(value)} outside ${pct(lower)}–${pct(upper)}`);
    if (interval && [lower, upper].some(limit => interval[0] <= limit && interval[1] >= limit)) crossings.push(title);
  };
  if (cell.band) check(cell.kind === 'dungeon' ? 'Boss clear' : 'Solo clear', current.clear, ...cell.band, current.wilson95);
  if (cell.kind === 'expedition' && cell.enabled.pve?.role === null) check('Expedition clear change', diff.mean, -thresholds.expeditionDrift, thresholds.expeditionDrift, diff.interval);
  const comparison = cell.kind === 'dungeon' ? cell.replacementOf ?? cell.compareRoleWith : undefined;
  const before = comparison ? rows.get(comparison) : undefined;
  if (comparison && !before) throw new Error(`Missing paired reference ${comparison}`);
  const change = before && paired(series.map((row, index) => {
    if (row.seed !== before[index]?.seed) throw new Error('Unpaired candidate comparison');
    return Number(row.candidate.clear) - Number(before[index].candidate.clear);
  }));
  if (cell.kind === 'dungeon' && cell.replacementOf && change) {
    if (cell.legacy.dungeonId === 'troll-hall' && replacementPolicy) {
      // Round the loss from the integer paired win difference. Keep the estimate and interval at full precision.
      const lossCount = Math.round(-change.mean * series.length);
      const scale = 100 * 10 ** replacementPolicy.decimalPlaces;
      const loss = Math.round(scale * lossCount / series.length) / scale;
      check('Comparable replacement', -loss, -replacementPolicy.lossLimitPoints / 100, 1, change.interval);
    } else {
      check('Comparable replacement', change.mean, thresholds.replacementFloor, 1, change.interval);
    }
  }
  if (cell.kind === 'dungeon' && cell.winningBossRangeMs) {
    const [low, high] = cell.winningBossRangeMs;
    if (current.winningBossMsP50 === null || current.winningBossMsP50 < low || current.winningBossMsP50 > high) {
      failures.push(`Winning boss median ${current.winningBossMsP50} ms outside ${low}–${high} ms`);
    }
  } else if (cell.kind === 'dungeon' && cell.reference && old.bossMsP50 && current.bossMsP50) {
    check('Boss median duration change', current.bossMsP50 / old.bossMsP50 - 1, -thresholds.fightPacing, thresholds.fightPacing);
  }
  const payoutDrift = Object.fromEntries(rewardKeys.map(key => {
    const anchor = old.payoutPerStamina[key], value = current.payoutPerStamina[key];
    const change = anchor === 0 ? (value === 0 ? 0 : null) : value / anchor - 1;
    const eligible = cell.kind === 'dungeon' ? cell.reference : cell.enabled.pve?.role === null;
    if (eligible) {
      if (change === null) failures.push(`Positive ${key} payout from a zero baseline`);
      else {
        const effects = series.map(row => {
          const ratio = (runs: typeof row.candidate) => average(runs.attempts.map(attempt => attempt[key] / attempt.stamina));
          return (ratio(row.candidate) - (1 + change) * ratio(row.baseline)) / (anchor || 1);
        });
        const variation = paired(effects).interval;
        const center = average(effects);
        check(`${key} per stamina change`, change, -thresholds.payoutDrift, thresholds.payoutDrift,
          variation.map(bound => bound - center + change));
      }
    }
    return [key, change];
  }));
  const upper = cell.kind === 'dungeon' ? cell.legacy.dungeonMode !== undefined
    : cell.legacy.choice.kind === 'deep' || (cell.legacy.choice.kind === 'expedition' && isNewExpeditionId(cell.legacy.choice.expeditionId));
  if (upper && current.timeouts > 0) failures.push(`Upper-route timeouts ${current.timeouts} exceed zero`);
  else if (current.timeouts > old.timeouts) failures.push(`New timeouts ${current.timeouts} compared with ${old.timeouts}`);
  if (current.maxBossHit > thresholds.maxBossHit) failures.push(`Boss hit ${pct(current.maxBossHit)} exceeds ${pct(thresholds.maxBossHit)}`);
  if (series.some(row => !row.parity)) failures.push('Unprofiled replay or default Battle plan differs from its independent same-version control');
  const logGrowth = current.logP95Bytes / old.logP95Bytes - 1;
  if (logGrowth > thresholds.logP95Review) review.push(`p95 log growth ${pct(logGrowth)}`);
  const meanCpuMs = average(series.map(row => row.cpuMs));
  const meanElapsedMs = average(series.map(row => row.elapsedMs));
  if (cell.kind === 'dungeon' && cell.legacy.dungeonId === 'troll-hall' && meanCpuMs > thresholds.maxMeanRunMs) failures.push(`Mean ${meanCpuMs.toFixed(2)} ms exceeds 100 ms`);
  return { label: cell.label, samples: series.length, old, current, clearPaired: diff, comparison, candidatePaired: change,
    payoutDrift, meanCpuMs, meanElapsedMs, logGrowth, failures, review, crossings };
}

function acceptRaw(out: string, prefix: string, batches: Raw[], rows: Map<string, Row[]>) {
  for (const batch of batches) {
    const existing = rows.get(batch.label) ?? [];
    const bytes = readFileSync(resolve(out, batch.file));
    if (batch.first !== existing.length || hash(bytes) !== batch.digest) throw new Error(`Unregistered raw data: ${batch.file}`);
    const next = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line) as Row);
    if (next.length !== batch.end - batch.first || next.some((row, i) => row.seed !== `${prefix}${batch.first + i}` || row.label !== batch.label)) {
      throw new Error(`Seed or cell mismatch: ${batch.file}`);
    }
    rows.set(batch.label, existing.concat(next));
  }
}

async function main() {
  const [group, id, workerLimit, samplePlan, version = 'v3', ...extra] = process.argv.slice(2);
  const expandedGroups = ['upper', 'skychain', 'upper-expedition', 'deep'] as const;
  const allowed: readonly string[] = ['reference', 'troll-hall', 'raider-stronghold', 'wolf-den', 'roles', 'expedition', 'extremes', ...expandedGroups];
  const expanded = (expandedGroups as readonly string[]).includes(group);
  if (!allowed.includes(group) || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(id ?? '') || extra.length
    || (samplePlan !== undefined && samplePlan !== 'full' && samplePlan !== 'expand')
    || (version !== 'v3' && version !== 'v4') || (expanded && version !== 'v4')) {
    throw new Error(`Usage: roles-matrix.ts ${allowed.join('|')} <fresh-run-id> [worker-count] [full|expand] [v3|v4]`);
  }
  const count = workerLimit === undefined ? Math.min(4, availableParallelism()) : Number(workerLimit);
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error('Worker count must be 1–8');
  const initialCount = samplePlan === 'full' ? maximumCount : firstCount;
  const out = resolve(root, `.superpowers/roles-matrix-${id}`);
  mkdirSync(out, { recursive: false });
  const prefix = `cloudiator-roles-matrix-${id}-${group}-`;
  const sources = registerSources(out, version);
  const sourceManifestSha256 = snapshot(out, 'source-manifest.json', Buffer.from(`${JSON.stringify(sources, null, 2)}\n`));
  const defaultCases = casesFor(group as Group);
  const cells = version === 'v4' && !expanded ? defaultCases.map(underV4) : defaultCases;
  const registration = { sourceManifestSha256, registeredAt: sources.registeredAt, seedPrefix: prefix, workers: count, rulesVersion: version,
    firstRange: [0, initialCount - 1], reservedExtension: initialCount === maximumCount ? null : [initialCount, maximumCount - 1],
    thresholds, trollHallReplacementPolicy, cells,
    policy: samplePlan === 'full' ? 'Measure all registered seeds. Pair seeds across variants and comparable cells.'
      : 'Pair seeds across variants and comparable cells. Expand at an interval crossing, except when a distinct hard gate is already definitive.' };
  const registrationSha256 = snapshot(out, 'registration.json', Buffer.from(`${JSON.stringify(registration, null, 2)}\n`));
  console.log(JSON.stringify({ group, evidence: local(out), cells: cells.length, registrationSha256, firstRange: registration.firstRange }));
  const rows = new Map<string, Row[]>(), raw: Raw[] = [];
  let assessments: ReturnType<typeof assess>[];
  let first = 0, end = initialCount;
  do {
    const size = Math.ceil((end - first) / count);
    const shards: Shard[] = [];
    for (let index = first; index < end; index += size) shards.push({ out, prefix, cells, first: index, end: Math.min(index + size, end), version });
    const batches = (await Promise.all(shards.map(queueShard))).flat();
    acceptRaw(out, prefix, batches, rows);
    raw.push(...batches);
    assessments = cells.map(cell => assess(cell, rows, trollHallReplacementPolicy));
    const definitive = assessments.some(cell => cell.failures.some(failure => !cell.crossings.some(crossing => failure.startsWith(crossing))));
    console.log(JSON.stringify({ measuredSamplesPerCell: end, failures: assessments.filter(cell => cell.failures.length).map(cell => [cell.label, cell.failures]),
      crossings: assessments.filter(cell => cell.crossings.length).map(cell => [cell.label, cell.crossings]) }));
    if (end === maximumCount || definitive || !assessments.some(cell => cell.crossings.length)) break;
    first = end;
    end = maximumCount;
  } while (first < end);
  checkSources(out, sources);
  const failures = assessments.flatMap(cell => cell.failures.map(failure => `${cell.label}: ${failure}`));
  const review: string[] = [];
  if (group === 'roles') for (const dungeon of Object.keys(CATALOG_V1.dungeons)) {
    const mixed = assessments.filter(cell => cell.label.startsWith(`${dungeon}-mixed-`));
    const repeated = assessments.filter(cell => cell.label.startsWith(`${dungeon}-repeat-`));
    const bestMixed = Math.max(...mixed.map(cell => cell.current.clear));
    if (!(mixed.some(cell => (cell.candidatePaired?.mean ?? 0) > 0))) failures.push(`${dungeon}: No viable mixed-role improvement over its matched No role control`);
    for (const cell of repeated) if (cell.current.clear - bestMixed > thresholds.repeatedRoleReview) review.push(`${cell.label}: repeated role +${pct(cell.current.clear - bestMixed)} over the strongest mix`);
    for (const member of starterRoles) {
      const without = Math.max(...mixed.filter(cell => cell.label.endsWith(`-no-${member.id}`)).map(cell => cell.current.clear));
      if (bestMixed - without > thresholds.repeatedRoleReview) review.push(`${dungeon}: best mix without ${member.id} is ${pct(bestMixed - without)} lower`);
    }
  }
  const outcome = { status: failures.length ? 'BALANCE GATE BLOCKED' : 'MATRIX GROUP PASSED', group, evidence: local(out),
    registrationSha256, raw, assessments, failures, review };
  snapshot(out, 'report.json', Buffer.from(`${JSON.stringify(outcome, null, 2)}\n`));
  console.log(JSON.stringify({ status: outcome.status, group, failures, review, evidence: outcome.evidence }));
  process.exitCode = failures.length ? 1 : 0;
}

if (!isMainThread && workerData?.out && workerData?.cells) parentPort!.postMessage(await runShard(workerData as Shard));
else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

export { acceptRaw, assess, checkSources, loadEngine, measure, queueShard, registerSources, snapshot };
