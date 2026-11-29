import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { CATALOG_V2, PVE_EXPEDITIONS } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import type { DeepDepth, NewExpeditionId } from '../../supabase/functions/_shared/contracts/commands.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { PVE_VERSION, type PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, BuildSnapshot, ClassId, EquipmentSlot } from '../../supabase/functions/_shared/domain/types.ts';
import { coverageBuild, coverageClasses, coverageRoles } from './class-coverage-builds.ts';
import { runDungeonTrial, upperDungeonCases, upperDungeonReferences, type CoveragePartyCase } from './class-coverage-party.ts';
import { deepCases, upperExpeditions } from './roles-merge-cases.ts';
import { wilson } from './sims.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const artifact = resolve(root, 'docs/balance/2026-11-27-class-coverage.json');
const samples = 2000;
const prefix = 'class-coverage:2026-11-27';
const expeditionBand = [.65, .85] as const;
const expectedHead = '84fbcb9a';
type Band = readonly [number, number];
type Role = typeof coverageRoles[number];
type SoloChoice = Extract<ActivitySnapshot['choice'], { kind: 'expedition' | 'deep' }>;
type SoloCase = {
  id: string; kind: 'expedition' | 'deep'; key: string; cohort: string; level: number; classId: ClassId;
  roleId: Role; band: Band | null; input: ActivitySnapshot; comparison?: string;
};
type TrialCase = SoloCase | CoveragePartyCase;
type CommonKit = ReturnType<typeof coverageBuild>;

const routes = [
  ['slatewater-ford', 10], ['cinderstep-pass', 17], ['stormglass-ridge', 22], ['sunbreak-summit', 27],
] as const;
const depths = [
  [15, 3, ['weapon', 'head']], [20, 1, ['head', 'feet']], [25, 1, ['body']], [30, 2, ['head', 'feet']],
] as const satisfies readonly [DeepDepth, number, readonly EquipmentSlot[]][];
const dungeonGear = { 17: 15, 22: 20, 27: 25 } as const;
const roleId = (role: PveRole | null | undefined): Role => role?.id ?? 'none';
const seedKey = (cell: TrialCase) => cell.kind === 'dungeon' ? `${cell.dungeonId}:${cell.mode}` : cell.key;
const seedAt = (cell: TrialCase, i: number, seedPrefix = prefix) => `${seedPrefix}:${seedKey(cell)}:${i}`;
const sha256 = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');

function snapshot(choice: SoloChoice, level: number, worn: BuildSnapshot, build: BuildSnapshot, role: PveRole | null,
  potions: number): ActivitySnapshot {
  const shared = role ? worn : build;
  const derived = deriveStats(shared, RULES_V4);
  return {
    activityId: 'class-coverage-solo', gladiatorId: 'focus', slotIndex: 1, cutoffMs: 0, rulesVersion: 'v4',
    choice, scheduleVersion: 1, build: shared, derived,
    trainingPoints: 0, trainingAllowed: true,
    costs: {
      training: 0, arena: 0, tournament: 0, rest: 0,
      expedition: activityCost(RULES_V4.activityStamina.expedition, derived.overload),
      deep: activityCost(RULES_V4.activityStamina.deep, derived.overload),
    },
    starting: { stamina: { current: derived.maxStamina, maximum: derived.maxStamina }, level, xp: 0,
      earnedPoints: 10 + 4 * level, unspentPoints: 0, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false },
    pve: { version: PVE_VERSION, role, ...(role ? { build } : {}) },
    ...(potions ? { healthPotion: { belowPercent: 40, count: potions } } : {}),
  };
}

function solo(choice: SoloChoice, key: string, cohort: string, level: number, kit: CommonKit, band: Band, potions = 0): SoloCase {
  const classId = kit.build.classId;
  return { id: `${key}-${cohort}-${classId}-${roleId(kit.role)}`, key, kind: choice.kind, cohort, level,
    classId, roleId: roleId(kit.role), band, input: snapshot(choice, level, kit.worn, kit.build, kit.role, potions) };
}

function soloDiagnostics(expeditions: SoloCase[]): SoloCase[] {
  const summit = expeditions.filter(cell => cell.key === 'sunbreak-summit' && cell.roleId !== 'none');
  const diagnostic = (cell: SoloCase, label: string, input: ActivitySnapshot): SoloCase => ({
    ...cell, id: `${cell.id}-${label}`, cohort: label, band: null, input, comparison: cell.id,
  });
  return summit.flatMap(cell => {
    const { input } = cell;
    const build = input.pve!.build!;
    const role = input.pve!.role!;
    const choice = input.choice as SoloChoice;
    const out = [diagnostic(cell, 'same-gear-no-ability', snapshot(choice, cell.level, build, build, null, 0))];
    if (cell.roleId !== 'ranger') return out;
    for (const count of [1, 2]) {
      out.push(diagnostic(cell, `potions-${count}`, snapshot(choice, cell.level, input.build, build, role, count)));
    }
    if (cell.classId === 'duelist') {
      const allocations = { strength: 26, agility: 52, vitality: 0, endurance: 0, precision: 52 };
      out.push(diagnostic(cell, 'literal-creation-tip', snapshot(choice, cell.level,
        { ...input.build, allocations }, { ...build, allocations }, role, 0)));
    }
    if (cell.cohort === 'level-30') {
      const previous = build.equipment.weapon!;
      const catalog = CATALOG_V2.items[`horizon-bow:30:${previous.rarity}`];
      const weapon = { ...previous, catalogId: catalog.id, catalogVersion: 'v2', tier: catalog.tier,
        stats: catalog.stats, binding: catalog.binding, origin: 'expedition' as const };
      out.push(diagnostic(cell, 'horizon-bow', snapshot(choice, cell.level, input.build,
        { ...build, equipment: { ...build.equipment, weapon } }, role, 0)));
    }
    return out;
  });
}

function makeCases(): TrialCase[] {
  const builds = <T>(f: (classId: ClassId, role: Role) => T) =>
    coverageClasses.flatMap(classId => coverageRoles.map(role => f(classId, role)));
  const expeditions = routes.flatMap(([key, tier]) => {
    const choice = { kind: 'expedition', expeditionId: key } as const;
    const level = PVE_EXPEDITIONS[key].requiredLevel;
    return [
      ...builds((classId, role) => solo(choice, key, 'entry', level,
        coverageBuild(level, classId, role, { maxTier: tier }), expeditionBand)),
      ...builds((classId, role) => solo(choice, key, 'level-30', 30,
        coverageBuild(30, classId, role, { maxTier: 30, uncommonSlots: ['weapon', 'body'], weaponUpgrade: 1 }), expeditionBand)),
    ];
  });
  const deep = depths.flatMap(([depth, potions, uncommonSlots]) => {
    const choice = { kind: 'deep', depth } as const;
    const key = `deep-${depth}`;
    return [
      ...builds((classId, role) => solo(choice, key, 'common', depth,
        coverageBuild(depth, classId, role, { maxTier: depth }), [.25, .45], potions)),
      ...builds((classId, role) => solo(choice, key, 'mixed', depth,
        coverageBuild(depth, classId, role, { maxTier: depth, uncommonSlots }), [.50, .75], potions)),
    ];
  });
  const party = upperDungeonCases((classId, id, level, gladiatorId) => {
    const kit = coverageBuild(level, classId, id ?? 'none', { maxTier: dungeonGear[level as keyof typeof dungeonGear] }, gladiatorId);
    return { worn: kit.worn, effective: kit.build, role: kit.role };
  });
  const references = [...upperExpeditions(), ...deepCases()]
    .filter(cell => cell.band || cell.label === 'sunbreak-summit-ranger').map((cell): SoloCase => {
      const { enabled: input } = cell;
      const choice = input.choice as SoloChoice;
      const key = choice.kind === 'expedition' ? choice.expeditionId : `deep-${choice.depth}`;
      return { id: `reference-${cell.label}`, key, kind: choice.kind, cohort: 'reference',
        level: input.starting.level, classId: input.build.classId, roleId: roleId(input.pve?.role), band: cell.band ?? null, input };
    });
  return [...expeditions, ...deep, ...party, ...references, ...upperDungeonReferences(), ...soloDiagnostics(expeditions)];
}

function runSoloTrial(input: ActivitySnapshot, seed: string) {
  const plan = planExpedition(input, seed, RULES_V4);
  const finalStage = input.choice.kind === 'deep' ? 4 : 3;
  const boss = plan.encounters.find(stage => stage.index === finalStage);
  const last = plan.encounters.at(-1)!.battleLog;
  const abilityCasts: Record<string, number> = {};
  let maxBossHit = 0, timeouts = 0, focalDamage = 0, focalElementalDamage = 0, focalDamageTaken = 0, potions = 0;
  for (const { index, battleLog } of plan.encounters) {
    if (battleLog.durationMs === RULES_V4.combat.maximumDurationMs) timeouts++;
    for (const event of battleLog.events) {
      if (event.kind === 'ability') abilityCasts[event.ability] = (abilityCasts[event.ability] ?? 0) + 1;
      if (event.kind === 'potion' && event.drinkerId === input.gladiatorId) potions++;
      if (event.kind !== 'attack' || !event.hit) continue;
      if (event.defenderId === input.gladiatorId) {
        focalDamageTaken += event.damage;
        if (index === finalStage) maxBossHit = Math.max(maxBossHit, event.damage / battleLog.participants[0].maxHealth);
      }
      if (event.attackerId === input.gladiatorId) {
        focalDamage += event.damage;
        focalElementalDamage += event.elemental?.damage ?? 0;
      }
    }
  }
  return { clear: plan.success, focalClear: plan.success, reachedBoss: boss !== undefined,
    focalReachedBoss: boss !== undefined, winningBossMs: plan.success ? last.durationMs : null,
    focalSurvived: last.finalHp[0] > 0, maxBossHit, timeouts,
    bossEntryPartyHealth: boss ? boss.playerStartingHp / boss.battleLog.participants[0].maxHealth : null,
    bossMaxHealth: boss?.battleLog.participants[1].maxHealth ?? null,
    roomsWon: plan.encounters.filter(stage => stage.index < finalStage && stage.success).length,
    abilityCasts, focalDamage, focalElementalDamage, focalDamageTaken, potions };
}

function runTrial(cell: TrialCase, i: number, seedPrefix = prefix) {
  const seed = seedAt(cell, i, seedPrefix);
  return cell.kind === 'dungeon' ? { ...runDungeonTrial(cell.input, seed), potions: 0 } : runSoloTrial(cell.input, seed);
}

function measureCell(cell: TrialCase, count = samples, seedPrefix = prefix) {
  const wins = Buffer.alloc(Math.ceil(count / 8));
  const winningFinalMs: number[] = [];
  const timeoutSeedIndices: number[] = [];
  const casts: Record<string, number> = {};
  let clears = 0, finalEntries = 0, focalFinalEntries = 0, focalClears = 0, focalSurvivors = 0, timeouts = 0, maxFinalHit = 0;
  let finalHealthSum = 0, enemyFinalMaxHpSum = 0, roomsWon = 0, damage = 0, elementalDamage = 0, damageTaken = 0, potions = 0;
  for (let i = 0; i < count; i++) {
    const trial = runTrial(cell, i, seedPrefix);
    if (trial.clear) {
      wins[i >>> 3] |= 1 << (i % 8);
      clears++;
    }
    if (trial.winningBossMs !== null) winningFinalMs.push(trial.winningBossMs);
    finalEntries += Number(trial.reachedBoss);
    focalFinalEntries += Number(trial.focalReachedBoss);
    focalClears += Number(trial.focalClear);
    focalSurvivors += Number(trial.focalSurvived);
    timeouts += trial.timeouts;
    if (trial.timeouts > 0) timeoutSeedIndices.push(i);
    maxFinalHit = Math.max(maxFinalHit, trial.maxBossHit);
    finalHealthSum += trial.bossEntryPartyHealth ?? 0;
    enemyFinalMaxHpSum += trial.bossMaxHealth ?? 0;
    roomsWon += trial.roomsWon;
    damage += trial.focalDamage;
    elementalDamage += trial.focalElementalDamage;
    damageTaken += trial.focalDamageTaken;
    potions += trial.potions;
    for (const [ability, count] of Object.entries(trial.abilityCasts)) casts[ability] = (casts[ability] ?? 0) + count;
  }
  winningFinalMs.sort((a, b) => a - b);
  const index = Math.floor(winningFinalMs.length / 2);
  const median = winningFinalMs.length === 0 ? null : winningFinalMs.length % 2 ? winningFinalMs[index]
    : (winningFinalMs[index - 1] + winningFinalMs[index]) / 2;
  const rate = clears / count;
  const ci = wilson(clears, count);
  const edge = !cell.band ? null : rate < cell.band[0] ? cell.band[0] : rate > cell.band[1] ? cell.band[1] : null;
  return { id: cell.id, attempts: count, clears, rate, ci, band: cell.band,
    bandGapPp: edge === null ? 0 : (rate - edge) * 100,
    ciIntersectsBand: cell.band === null ? null : ci[0] <= cell.band[1] && ci[1] >= cell.band[0],
    finalEntries, focalFinalEntries, focalClears, focalSurvivors, timeouts, maxFinalHit, winningFinalMedianMs: median,
    meanFinalEntryHealth: finalEntries ? finalHealthSum / finalEntries : null,
    meanFinalEnemyMaxHealth: finalEntries ? enemyFinalMaxHpSum / finalEntries : null,
    meanRoomsWon: roomsWon / count, meanFocalDamage: damage / count, meanFocalElementalDamage: elementalDamage / count,
    meanFocalDamageTaken: damageTaken / count, meanPotionUse: potions / count,
    meanAbilityCasts: Object.fromEntries(Object.entries(casts).map(([ability, casts]) => [ability, casts / count])),
    outcomeBits: wins.toString('base64'), timeoutSeedIndices };
}

type Result = ReturnType<typeof measureCell>;

function describeBuild(worn: BuildSnapshot, effective: BuildSnapshot, role: PveRole | null) {
  const stats = deriveStats(effective, RULES_V4);
  return { classId: effective.classId, role, stance: effective.stance, wornStance: worn.stance,
    allocations: effective.allocations, effectiveStats: stats,
    equipment: Object.fromEntries(Object.entries(effective.equipment).map(([slot, item]) => [slot, item && {
      catalogId: item.catalogId, catalogVersion: item.catalogVersion, origin: item.origin, forgeLevel: item.upgrade ?? 0,
    }])) };
}

function describeCase(cell: TrialCase) {
  const { input: _input, ...row } = cell;
  const subject = cell.kind === 'dungeon'
    ? cell.input.seats.map(seat => seat.kind === 'human'
      ? { seat: seat.seat, ...describeBuild(seat.build, seat.pve?.build ?? seat.build, seat.pve?.role ?? null) }
      : seat)
    : [describeBuild(cell.input.build, cell.input.pve?.build ?? cell.input.build, cell.input.pve?.role ?? null)];
  return { ...row, seedFirst: seedAt(cell, 0), seedLast: seedAt(cell, samples - 1), subject,
    ...(cell.kind === 'dungeon' ? {} : { potions: cell.input.healthPotion ?? null }),
    inputSha256: sha256(JSON.stringify(cell.input)) };
}

function registration(cells: TrialCase[]) {
  const head = execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\', '/').replace(/\/$/, '')}`,
    'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  assert(head.startsWith(expectedHead), `Unexpected repository revision ${head}`);
  const domain = 'supabase/functions/_shared/domain';
  const contracts = 'supabase/functions/_shared/contracts';
  const files = [
    'scripts/balance/class-coverage.ts', 'scripts/balance/class-coverage-builds.ts', 'scripts/balance/class-coverage-party.ts',
    'scripts/balance/roles-merge-cases.ts', 'scripts/balance/sims.ts', 'scripts/balance/verify-v3.ts',
    'docs/balance/2026-11-26-pve30-sim.md', 'docs/balance/2026-11-26-roles-sim.md',
    'docs/superpowers/specs/2026-11-26-pve-roles-design.md',
    ...[domain, contracts].flatMap(directory => readdirSync(resolve(root, directory))
      .filter(file => file.endsWith('.ts')).sort().map(file => `${directory}/${file}`)),
  ];
  return { date: '2026-11-27', head, node: process.version, rulesVersion: RULES_V4.version, pveVersion: PVE_VERSION,
    samplesPerCell: samples, seedFormat: `${prefix}:<activity-key>:<suffix>`,
    decision: 'Inclusive PvE-30 reference bands on point estimates, with Wilson 95% intervals.',
    sources: Object.fromEntries(files.map(file => [file, sha256(readFileSync(resolve(root, file)))])),
    cases: cells.map(describeCase) };
}

function compare(result: Result, control: Result) {
  const a = Buffer.from(result.outcomeBits, 'base64'), b = Buffer.from(control.outcomeBits, 'base64');
  let better = 0, worse = 0;
  for (let i = 0; i < samples; i++) {
    const mask = 1 << (i % 8);
    const difference = Number(Boolean(a[i >>> 3] & mask)) - Number(Boolean(b[i >>> 3] & mask));
    better += Number(difference > 0);
    worse += Number(difference < 0);
  }
  const change = (better - worse) / samples;
  const half = 1.96 * Math.sqrt(Math.max(0, ((better + worse) - samples * change ** 2) / (samples * (samples - 1))));
  return { comparisonId: control.id, better, worse, deltaPp: 100 * change, paired95Pp: [100 * (change - half), 100 * (change + half)] };
}

async function main() {
  const [mode, workerArg] = process.argv.slice(2);
  assert(['--register', '--run', '--verify'].includes(mode), 'Use --register, --run [workers], or --verify');
  const cells = makeCases();
  assert.equal(cells.length, 538);
  assert.equal(new Set(cells.map(cell => cell.id)).size, cells.length);
  const registered = registration(cells);
  if (mode === '--register') {
    writeFileSync(artifact, `${JSON.stringify({ registration: registered }, null, 2)}\n`, { flag: 'wx' });
    console.log(`Registered ${cells.length} cells and ${samples.toLocaleString('en-US')} attempts per cell.`);
    return;
  }
  const record = JSON.parse(readFileSync(artifact, 'utf8')) as { registration: typeof registered; results?: Result[] };
  assert.equal(sha256(JSON.stringify(registered)), sha256(JSON.stringify(record.registration)), 'Registered sources or inputs changed');
  if (mode === '--verify') {
    assert.equal(record.results?.length, cells.length);
    for (const [index, cell] of cells.entries()) {
      const result: Result = record.results![index];
      assert.equal(result.id, cell.id);
      assert.equal(result.attempts, samples);
      const bits = Buffer.from(result.outcomeBits, 'base64');
      assert.equal(bits.length, Math.ceil(samples / 8));
      let wins = 0;
      for (let i = 0; i < samples; i++) wins += Number(Boolean(bits[i >>> 3] & (1 << (i % 8))));
      assert.equal(wins, result.clears);
      assert.deepEqual(result.ci, wilson(wins, samples));
      for (const i of new Set([0, 23, 137, samples - 1, ...result.timeoutSeedIndices])) {
        const trial = runTrial(cell, i);
        assert.equal(trial.clear, Boolean(bits[i >>> 3] & (1 << (i % 8))), `${cell.id}, seed index ${i}`);
        assert.equal(trial.timeouts > 0, result.timeoutSeedIndices.includes(i), `${cell.id}, timeouts at seed index ${i}`);
      }
    }
    console.log(`Verified all ${cells.length} rows with four fixed seeds per cell and the recorded timeout seeds.`);
    return;
  }
  const workers = workerArg ? Number(workerArg) : Math.min(8, availableParallelism());
  assert(Number.isInteger(workers) && workers > 0 && workers <= cells.length, 'Invalid worker count');
  const output = await Promise.all(Array.from({ length: workers }, (_, shard) => new Promise<Result[]>((ok, fail) => {
    const subset = cells.filter((_, i) => i % workers === shard);
    const worker = new Worker(new URL(import.meta.url), { workerData: subset });
    worker.on('message', result => {
      console.error(`Finished shard ${shard + 1}/${workers} (${subset.length} cells).`);
      ok(result);
    });
    worker.on('error', fail);
    worker.on('exit', code => { if (code !== 0) fail(new Error(`Coverage worker exited with code ${code}`)); });
  })));
  const byId = new Map(output.flat().map(result => [result.id, result]));
  assert.equal(byId.size, cells.length);
  assert.equal(sha256(JSON.stringify(registration(cells))), sha256(JSON.stringify(registered)), 'Sources changed while sampling');
  const results = cells.map(cell => {
    const result = byId.get(cell.id)!;
    return 'comparison' in cell && cell.comparison ? { ...result, paired: compare(result, byId.get(cell.comparison)!) } : result;
  });
  writeFileSync(artifact, `${JSON.stringify({ registration: registered, results }, null, 2)}\n`);
  console.log(`Recorded ${results.length} cells and ${results.length * samples} deterministic attempts.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (isMainThread) await main();
  else parentPort!.postMessage((workerData as TrialCase[]).map(cell => measureCell(cell)));
}

export { describeCase, makeCases, measureCell, seedAt, snapshot };
