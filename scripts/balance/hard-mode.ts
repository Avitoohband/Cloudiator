import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { makeCases, snapshot } from './class-coverage.ts';
import { coverageBuild, coverageClasses, coverageRoles } from './class-coverage-builds.ts';
import { DUNGEON_TEAMMATE_ROLES, upperDungeonReferences } from './class-coverage-party.ts';
import type { DeepDepth } from '../../supabase/functions/_shared/contracts/commands.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { catalogItem } from '../../supabase/functions/_shared/domain/catalog.ts';
import { hiredRolesFor, planDungeonRun, type DungeonRunInput, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { salvageSellValue } from '../../supabase/functions/_shared/domain/economy.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { salvageYield } from '../../supabase/functions/_shared/domain/forge.ts';
import { HARD_RARITY_LIFT, type HardBossPressure } from '../../supabase/functions/_shared/domain/hard-mode.ts';
import type { LootGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { DEFAULT_HEALTH_POTION_BELOW } from '../../supabase/functions/_shared/domain/potions.ts';
import { PVE_VERSION } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { wilson } from './sims.ts';

const baseCandidates = {
  cadence: { health: 1, interval: 1 },
  health: { health: 1.06, interval: 1 },
  heavier: { health: 1.15, interval: 1 },
  tempo: { health: 1.06, interval: .95 },
  endurance: { health: 1.28, interval: 1 },
  strike: { health: 1, interval: 1, damage: 1.10 },
  strongerStrike: { health: 1, interval: 1, damage: 1.20 },
  quickerStrike: { health: 1, interval: .88, damage: 1.12 },
  quickerHealth: { health: 1.10, interval: .88 },
  longer: { health: 1.40, interval: 1 },
  quickerLonger: { health: 1.40, interval: .85 },
} satisfies Record<string, HardBossPressure>;
const extraCandidates = {
  swift: { health: 1, interval: .75 },
  swiftStrike: { health: 1, interval: .75, damage: 1.20 },
  swiftHeavyStrike: { health: 1, interval: .75, damage: 1.50 },
  wound: { health: 1, interval: 1, damage: 1.50 },
  severe: { health: 1, interval: .80, damage: 1.85 },
  severeTempo: { health: 1, interval: .70, damage: 2.10 },
  shortStrike: { health: .90, interval: 1, damage: 1.22 },
  shortTempo: { health: .87, interval: .95, damage: 1.30 },
  shortWound: { health: .85, interval: 1, damage: 1.45 },
  shortSevere: { health: .80, interval: .92, damage: 1.65 },
} satisfies Record<string, HardBossPressure>;
type Candidate = string;
function pressureGrid(prefix: string, health: readonly number[], interval: readonly number[], damage: readonly number[]) {
  return Object.fromEntries(health.flatMap(hp => interval.flatMap(pace => damage.map(attack =>
    [`r2-${prefix}-${hp}-${pace}-${attack}`, { health: hp, interval: pace, damage: attack }] as const))));
}

const deepRound2 = pressureGrid('deep', [.50, .65, .80, .95, 1.10], [.80, 1], [1.50, 2, 2.50, 3]);
const siltgateRound2 = pressureGrid('siltgate', [1], [.76, .78, .80], [1.90, 1.96, 2.02]);
const ashvaultRound2 = pressureGrid('ashvault', [1.10], [.86, .88], [1.06, 1.10, 1.14]);
const skychainRound2 = pressureGrid('skychain', [.86, .88, .90], [1], [1.08, 1.12, 1.16, 1.19]);
const round2Upper: Record<string, Record<string, HardBossPressure>> = {
  'siltgate-cistern:challenge:3': siltgateRound2,
  'ashvault-foundry:standard:3': ashvaultRound2,
  'skychain-bastion:standard:1': skychainRound2,
  'skychain-bastion:standard:2': skychainRound2,
  'skychain-bastion:standard:3': skychainRound2,
  'skychain-bastion:challenge:3': skychainRound2,
};
const round1Candidates = { ...baseCandidates, ...extraCandidates };
const rageBases = {
  15: [[.50, 1, 3], [.50, .80, 2.50]],
  20: [[.65, .80, 2.50], [.50, .80, 3]],
  25: [[.50, .80, 3], [.65, 1, 3]],
  30: [[.50, .80, 2.50], [.50, .80, 2.60], [.50, .80, 3]],
} as const;
// Step interval in ms, damage increment, action-rate increment, maximum steps.
const rageProfiles = {
  'late-strike': [1000, 1.25, 0, 1],
  'late-quick': [1000, 0, 2, 1],
  'late-burst': [1000, .75, 2, 1],
  'late-onslaught': [1000, 1.50, 3, 1],
  ramp: [1000, .50, .75, 4],
  'steep-ramp': [800, .75, 1.25, 4],
  'late-surge': [1000, 2, 4, 1],
} as const;
const round3Deep = Object.fromEntries(Object.entries(rageBases).flatMap(([depth, bases]) =>
  bases.flatMap(([health, interval, damage], base) => [8_000, 9_000, 10_000, 11_000, 12_000, 13_000].flatMap(afterMs =>
    Object.entries(rageProfiles).map(([profile, [everyMs, damageStep, intervalStep, maxSteps]]) =>
      [`r3-deep-${depth}-${base + 1}-${afterMs}-${profile}`, { health, interval, damage,
        rage: { afterMs, everyMs, damageStep, intervalStep, maxSteps } }] as const)))));
const candidates: Record<Candidate, HardBossPressure> = {
  ...round1Candidates, ...deepRound2, ...siltgateRound2, ...ashvaultRound2, ...skychainRound2, ...round3Deep,
};
const heldSeed = 'hard-mode:2026-11-27:held';
const freshSeed = 'hard-mode:2026-11-27:fresh:1';
const preparedFreshSeed = 'hard-mode:2026-11-28:fresh:2';
const secondPreparedFreshSeed = 'hard-mode:2026-11-29:fresh:3';
const thirdPreparedFreshSeed = 'hard-mode:2026-11-29:fresh:4';
const standardBands = [[.20, .85], [.45, .95], [.55, .97]] as const;
const challengeBands = [[.25, .75], [.35, .85]] as const;
const legacyTiers = { 'wolf-den': 1, 'raider-stronghold': 5, 'troll-hall': 10 } as const;
type Band = readonly [number, number];
type Cell = { id: string; group: string; seedKey: string; band: Band } & ({
  kind: 'deep'; input: Parameters<typeof planExpedition>[0];
} | { kind: 'dungeon'; input: DungeonRunInput; upper: boolean });
type Human = Extract<DungeonSeat, { kind: 'human' }>;

export function preparedCells(round2: boolean): Cell[] {
  const depths = [15, 20, 25, 30] as const satisfies readonly DeepDepth[];
  const shopTiers = Object.values(CATALOG_V1.items).filter(item => item.rarity === 'common' && item.moneyPrice !== null)
    .map(item => item.tier);
  const shopKit = (level: number) => ({
    maxTier: Math.max(...shopTiers.filter(tier => tier <= level)) as Parameters<typeof coverageBuild>[3]['maxTier'],
    goldShop: true as const,
  });
  const potions = { count: 2, belowPercent: DEFAULT_HEALTH_POTION_BELOW } as const;
  const deep = depths.flatMap(depth => coverageClasses.map((classId): Cell => {
    const kit = coverageBuild(depth, classId, 'none', round2
      ? { maxTier: depth, deepReferenceWeapon: classId === 'duelist' ? 'bow' : 'sword' }
      : shopKit(depth));
    const group = `deep-${depth}`;
    return { id: `prepared-${group}-${classId}`, kind: 'deep', group, seedKey: group, band: [.50, .95],
      input: snapshot({ kind: 'deep', depth }, depth, kit.worn, kit.build, null, potions.count) };
  }));
  const upper = upperDungeonReferences().map((ref): Cell => {
    const { dungeonId, mode, humans: count, level } = ref;
    const id = `prepared-${dungeonId}-${mode}-${count}`;
    const humans: Human[] = coverageClasses.slice(0, count).map((classId, seat) => {
      const role = DUNGEON_TEAMMATE_ROLES[classId];
      const kit = coverageBuild(level, classId, role.id, shopKit(level), classId);
      return { seat: seat as Human['seat'], kind: 'human', gladiatorId: classId, activityId: `activity-${classId}`,
        name: classId, level, build: kit.worn, targetPriority: 'lowest-health', healthPotion: potions,
        pve: { version: PVE_VERSION, role, build: kit.build } };
    });
    const hires: DungeonSeat[] = hiredRolesFor(humans.map(human => human.build.stance)).map((role, index) =>
      ({ kind: 'hireling', seat: (humans.length + index) as 1 | 2, role }));
    return { id, kind: 'dungeon', upper: true, group: `${dungeonId}:${mode}:${count}`, seedKey: `${dungeonId}:${mode}`,
      band: mode === 'challenge' ? challengeBands[count - 2] : standardBands[count - 1],
      input: { ...ref.input, runId: id, seats: [...humans, ...hires] } };
  });
  return [...deep, ...upper];
}

function cells(): Cell[] {
  const upper = makeCases().flatMap((cell): Cell[] => {
    if (cell.kind === 'deep' && (cell.cohort === 'common' || cell.cohort === 'mixed')) {
      return [{ id: cell.id, group: cell.key, seedKey: cell.key, kind: 'deep', input: cell.input,
        band: cell.cohort === 'common' ? [.50, .95] : [.70, .98] }];
    }
    if (cell.kind === 'dungeon' && !cell.reference) {
      return [{ id: cell.id, group: `${cell.dungeonId}:${cell.mode}:${cell.humans}`, seedKey: `${cell.dungeonId}:${cell.mode}`,
        kind: 'dungeon', input: cell.input, upper: true,
        band: cell.mode === 'challenge' ? challengeBands[cell.humans - 2] : standardBands[cell.humans - 1] }];
    }
    return [];
  });
  const legacy = Object.entries(legacyTiers).flatMap(([key, tier]) => {
    const dungeonId = key as keyof typeof legacyTiers;
    const level = CATALOG_V1.dungeons[dungeonId].requiredLevel;
    return ([1, 2, 3] as const).flatMap(count => coverageClasses.flatMap(focus => coverageRoles.map((roleId): Cell => {
      const id = `${dungeonId}-standard-${count}-${focus}-${roleId}`;
      const humans = [focus, ...coverageClasses.filter(member => member !== focus)].slice(0, count).map((classId, i) => {
        const role = i === 0 ? roleId : DUNGEON_TEAMMATE_ROLES[classId].id;
        const kit = coverageBuild(level, classId, role, { maxTier: tier }, classId);
        return { seat: i as 0 | 1 | 2, kind: 'human' as const, gladiatorId: classId, activityId: `activity-${classId}`,
          name: classId, level, build: kit.worn, targetPriority: 'lowest-health' as const,
          pve: { version: 'pve-v1' as const, role: kit.role, ...(kit.role ? { build: kit.build } : {}) } };
      });
      const hires = hiredRolesFor(humans.map(human => human.build.stance)).map((role, index): DungeonSeat =>
        ({ seat: (humans.length + index) as 1 | 2, kind: 'hireling', role }));
      return { id, kind: 'dungeon', group: dungeonId, seedKey: `${dungeonId}:standard`, band: standardBands[count - 1], upper: false,
        input: { kind: 'dungeon', runId: id, slotIndex: 1, startsAtMs: 0, rulesVersion: 'v4', dungeonId,
          pveVersion: 'pve-v1', dungeonTargetingVersion: 1, seats: [...humans, ...hires] } };
    })));
  });
  return [...upper, ...legacy];
}

function measure(cell: Cell, seedPrefix: string, samples: number, candidate?: Candidate) {
  let wins = 0, arrivals = 0, timeouts = 0, maxBossHit = 0;
  let money = 0, xp = 0, cash = 0, bonusCash = 0, gearCount = 0, rares = 0, bonusRares = 0, eligible = 0;
  const durations: number[] = [];
  const difficulty = candidate ? { difficulty: 'hard' as const } : {};
  const pressure = candidate ? candidates[candidate] : undefined;
  const cashValue = (loot: LootGrant) => {
    const salvagePrice = salvageSellValue(RULES_V4);
    if (loot.catalogId === 'salvage') return loot.quantity * salvagePrice;
    const entry = catalogItem(loot.catalogVersion, loot.catalogId)!;
    return loot.quantity * (entry.npcSellValue ?? salvagePrice * salvageYield({ ...loot, tier: entry.tier, rarity: entry.rarity })!);
  };
  const payouts = (rewards: { money: number; xp: number; loot: readonly LootGrant[] }, potions: number, bonus?: readonly LootGrant[]) => {
    const net = rewards.money - potions * CATALOG_V1.potions['health-potion'].moneyPrice!;
    const lootValue = rewards.loot.reduce((value, loot) => value + cashValue(loot), 0);
    const rare = (loot: readonly LootGrant[]) => loot.filter(grant => grant.catalogId.endsWith(':rare')).length;
    money += net;
    xp += rewards.xp;
    cash += net + lootValue;
    gearCount += rewards.loot.filter(loot => loot.catalogId !== 'salvage').length;
    rares += rare(rewards.loot);
    if (bonus) {
      eligible++;
      bonusCash += bonus.reduce((value, loot) => value + cashValue(loot), 0) - lootValue;
      bonusRares += rare(bonus) - rare(rewards.loot);
    }
  };
  for (let i = 0; i < samples; i++) {
    const seed = `${seedPrefix}:${cell.seedKey}:${i}`;
    if (cell.kind === 'deep') {
      const choice = cell.input.choice;
      if (choice.kind !== 'deep') throw Error('Deep fixture requires a depth');
      const plan = planExpedition({ ...cell.input, choice: { ...choice, ...difficulty } }, seed, RULES_V4, pressure);
      wins += Number(plan.success);
      timeouts += plan.encounters.filter(fight => fight.battleLog.durationMs === RULES_V4.combat.maximumDurationMs).length;
      const potions = plan.encounters.reduce((n, fight) => n + fight.battleLog.events.filter(event => event.kind === 'potion').length, 0);
      const roll = seededRandom(`${seed}:loot`);
      roll(); // Gear chance uses the first draw. The Deep's Common share is .30.
      const rarity = roll();
      const raised = candidate && plan.rewards.loot[1] && rarity >= .30 - HARD_RARITY_LIFT && rarity < .30;
      const ordinary = raised ? { ...plan.rewards, loot: [plan.rewards.loot[0], { ...plan.rewards.loot[1],
        catalogId: plan.rewards.loot[1].catalogId.replace(/:rare$/, ':common') }] } : plan.rewards;
      payouts(ordinary, potions, raised ? plan.rewards.loot : undefined);
      const boss = plan.encounters[3]?.battleLog;
      if (!boss) continue;
      arrivals++;
      if (plan.success) durations.push(boss.durationMs);
      for (const event of boss.events) if (event.kind === 'attack' && event.defenderId === cell.input.gladiatorId) {
        maxBossHit = Math.max(maxBossHit, event.damage / boss.participants[0].maxHealth);
      }
    } else {
      const plan = planDungeonRun({ ...cell.input, ...difficulty }, seed, RULES_V4, pressure);
      timeouts += plan.fights.filter(fight => fight.log.durationMs === RULES_V4.combat.maximumDurationMs).length;
      const focus = plan.outcomes[0];
      payouts(focus.rewards, plan.fights.reduce((n, fight) => n + fight.log.events.filter(event =>
        event.kind === 'potion' && event.drinkerId === focus.gladiatorId).length, 0), focus.hardLoot);
      const boss = plan.fights[3];
      if (!boss) continue;
      arrivals++;
      wins += Number(boss.won);
      if (boss.won) durations.push(boss.log.durationMs);
      const major = boss.log.participants.find(unit => unit.role === 'major')!;
      const maxHp = new Map(boss.log.participants.map(unit => [unit.id, unit.maxHealth]));
      for (const event of boss.log.events) if (event.kind === 'attack' && event.attackerId === major.id) {
        maxBossHit = Math.max(maxBossHit, event.damage / maxHp.get(event.defenderId)!);
      }
    }
  }
  durations.sort((a, b) => a - b);
  const median = durations.length ? (durations[Math.floor((durations.length - 1) / 2)] + durations[Math.floor(durations.length / 2)]) / 2 : null;
  const rate = wins / samples;
  return { wins, arrivals, rate, ci: wilson(wins, samples), median, timeouts, maxBossHit,
    economy: { money, xp, cash, bonusCash, gearCount, rares, bonusRares, eligible },
    gap: Math.max(0, cell.band[0] - rate, rate - cell.band[1]) };
}

type Result = ReturnType<typeof measure>;
type Row = { id: string; group: string; band: Band; upper: boolean; prepared?: true; normal: Result; hard: Partial<Record<Candidate, Result>> };
type Selected = Record<string, Candidate>;
const candidateNames = Object.keys(candidates) as Candidate[];
const baseCandidateNames = Object.keys(baseCandidates) as Candidate[];
const phase = (fresh: boolean, prepared: boolean, round2: boolean, round3: boolean) => fresh
  ? { seed: round3 ? thirdPreparedFreshSeed : round2 ? secondPreparedFreshSeed : prepared ? preparedFreshSeed : freshSeed, samples: 512 }
  : { seed: heldSeed, samples: prepared ? 256 : 96 };
const legacySelections = { 'wolf-den': 'cadence', 'raider-stronghold': 'cadence', 'troll-hall': 'health' } satisfies Selected;

type HeldReadback = { rows: Row[]; references: Row[]; selected: Selected; seed: string; samples: number };
const isDeepRow = (row: Row) => row.group.startsWith('deep-');
function runPartition(fresh: boolean, prepared: boolean, round2: boolean, round3: boolean, selected: Selected,
  worker: number, workers: number, previous?: string): Row[] {
  const { seed, samples } = phase(fresh, prepared, round2, round3);
  const baseline: HeldReadback | undefined = previous ? JSON.parse(readFileSync(previous, 'utf8')) : undefined;
  const original = (prepared ? baseline?.references : baseline?.rows) ?? [];
  const prior = new Map(original.filter(row => !round2 || row.upper).map(row => [row.id, row]));
  const fixtures = prepared ? [...preparedCells(round2 || round3), ...(fresh ? cells() : [])] : cells();
  const sampled = round3 ? fixtures.filter(cell => cell.kind === 'deep') : fixtures;
  return sampled.filter((_cell, index) => index % workers === worker).map(cell => {
    const old = prior.get(cell.id);
    const canExtend = prepared && old?.upper && old.normal.rate >= cell.band[0]
      && baseCandidateNames.every(name => referenceFailures(old, old.hard[name]!).length > 0);
    if (fresh && !Object.hasOwn(candidates, selected[cell.group])) throw Error(`Missing held selection for ${cell.group}`);
    let screen = canExtend ? Object.keys(round1Candidates) : baseCandidateNames;
    if (fresh) screen = [selected[cell.group]];
    else if (round3) screen = Object.keys(round3Deep).filter(name => name.startsWith(`r3-${cell.group}-`));
    else if (round2) {
      if (cell.kind === 'deep') screen = [...Object.keys(round1Candidates), ...Object.keys(deepRound2)];
      else {
        const additions = round2Upper[cell.group];
        if (!old || !baseline) throw Error(`Missing prior upper held data for ${cell.group}`);
        screen = additions ? [...Object.keys(old.hard), ...Object.keys(additions)] : [baseline.selected[cell.group]];
      }
    }
    return {
      id: cell.id, group: cell.group, band: cell.band, upper: cell.kind === 'dungeon' && cell.upper,
      ...(cell.id.startsWith('prepared-') ? { prepared: true as const } : {}),
      normal: old?.normal ?? measure(cell, seed, samples),
      hard: Object.fromEntries(screen.map(name => [name, old?.hard[name] ?? measure(cell, seed, samples, name)])),
    };
  });
}

function referenceFailures(row: Row, result: Result): string[] {
  return [
    ...(result.gap > 0 ? ['clear band'] : []),
    ...(result.wins > row.normal.wins ? ['Hard clears above Normal'] : []),
    ...(row.upper && (result.median === null || result.median < 25_000 || result.median > 65_000) ? ['upper boss median'] : []),
    ...(result.maxBossHit > .30 ? ['boss hit cap'] : []),
    ...(result.timeouts > 0 ? ['timeout'] : []),
  ];
}

function referenceMargin(row: Row, result: Result): number {
  const [floor, ceiling] = row.band;
  const rate = Math.min(result.rate - floor, ceiling - result.rate, row.normal.rate - result.rate) / (ceiling - floor);
  if (!row.upper || result.median === null) return rate;
  return Math.min(rate, (result.median - 25_000) / 40_000, (65_000 - result.median) / 40_000);
}

function select(rows: Row[], prepared: boolean): Selected {
  const out: Selected = {};
  for (const group of new Set(rows.map(row => row.group))) {
    const members = rows.filter(row => row.group === group);
    const ranked = candidateNames.filter(name => members.every(row => row.hard[name])).map(name => {
      const hard = members.map(row => row.hard[name]!);
      return { name, unsafe: hard.filter(row => row.timeouts || row.maxBossHit > .30).length,
        failedChecks: hard.reduce((count, row, i) => count + referenceFailures(members[i], row).length, 0),
        margin: Math.min(...hard.map((row, i) => referenceMargin(members[i], row))),
        misses: hard.filter(row => row.gap > 0).length,
        medianMisses: hard.filter((row, i) => members[i].upper && row.median !== null && (row.median < 25_000 || row.median > 65_000)).length,
        noReduction: hard.filter((row, i) => row.rate >= members[i].normal.rate).length, gap: hard.reduce((n, row) => n + row.gap, 0) };
    }).sort((a, b) => a.unsafe - b.unsafe || (prepared
      ? a.failedChecks - b.failedChecks || a.gap - b.gap || (a.failedChecks === 0 ? b.margin - a.margin : 0)
      : a.misses - b.misses || a.medianMisses - b.medianMisses || a.noReduction - b.noReduction || a.gap - b.gap));
    out[group] = ranked[0].name;
  }
  return out;
}

function summarize(rows: Row[], selected: Selected, samples: number) {
  const confirmed = rows.map(row => ({ ...row, chosen: row.hard[selected[row.group]]! }));
  return { cells: rows.length, misses: confirmed.filter(row => row.chosen.gap > 0).length,
    roomCeilingsBelowFloor: confirmed.filter(row => row.chosen.arrivals / samples < row.band[0]).length,
    noReduction: confirmed.filter(row => row.chosen.rate >= row.normal.rate).length,
    aboveNormal: confirmed.filter(row => row.chosen.wins > row.normal.wins).length,
    timeouts: confirmed.reduce((n, row) => n + row.chosen.timeouts, 0),
    maxBossHit: Math.max(...confirmed.map(row => row.chosen.maxBossHit)),
    upperMedianMisses: confirmed.filter(row => row.upper && row.chosen.median !== null &&
      (row.chosen.median < 25_000 || row.chosen.median > 65_000)).length };
}

if (!isMainThread) {
  parentPort!.postMessage(runPartition(workerData.fresh, workerData.prepared, workerData.round2, workerData.round3, workerData.selected,
    workerData.worker, workerData.workers, workerData.previous));
} else if (process.argv[1]?.endsWith('hard-mode.ts')) {
  const [, , stage, output, selection, workerCount = '3', inheritedFresh] = process.argv;
  if (!['held', 'extend', 'fresh', 'prepared-held', 'prepared-extend', 'prepared-fresh', 'prepared-round2-held', 'prepared-round2-fresh',
    'prepared-round3-held', 'prepared-round3-fresh'].includes(stage) || !output) {
    throw Error('Use hard-mode.ts [prepared-|prepared-round2-|prepared-round3-]held|extend|fresh OUTPUT [HELD_JSON] [WORKERS] [ROUND2_FRESH_JSON]');
  }
  const fresh = stage.endsWith('fresh');
  const prepared = stage.startsWith('prepared-');
  const round2 = stage.startsWith('prepared-round2-');
  const round3 = stage.startsWith('prepared-round3-');
  if (prepared && existsSync(output)) throw Error('Use a new output path for a prepared screen');
  const readback: HeldReadback | undefined = fresh || round2 ? JSON.parse(readFileSync(selection, 'utf8')) : undefined;
  const selected: Selected = fresh ? readback!.selected : {};
  if (round2) {
    const refs = readback?.references;
    const validHeld = readback?.seed === heldSeed && readback.samples === 256 && refs?.length === 27
      && refs.every(row => row.hard[readback.selected[row.group]]);
    const expectedScreen = fresh
      ? refs?.some(row => row.group === 'deep-15' && Object.hasOwn(row.hard, 'r2-deep-0.5-0.8-1.5'))
      : refs?.some(row => row.group === 'skychain-bastion:challenge:2' && Object.hasOwn(row.hard, 'shortStrike'));
    if (!validHeld || !expectedScreen) {
      throw Error(fresh ? 'Fresh confirmation requires the round-2 held readback' : 'Round 2 requires the extended round-1 held readback');
    }
  }
  let retained: { source: string; seed: string; sha256: string; references: number; diagnostics: number } | undefined;
  let carriedRows: Row[] = [];
  if (round3 && fresh) {
    const held = readback!;
    if (held.seed !== heldSeed || held.samples !== 256 || held.references.length !== 12 || !held.references.every(row => {
      const name = held.selected[row.group];
      return isDeepRow(row) && Object.hasOwn(round3Deep, name) && row.hard[name];
    })) throw Error('Fresh confirmation requires the round-3 Deep held readback');
    const original = readFileSync(inheritedFresh);
    const prior: HeldReadback = JSON.parse(original.toString('utf8'));
    const upper = prior.references.filter(row => row.upper);
    const rest = prior.rows.filter(row => !isDeepRow(row));
    if (prior.seed !== secondPreparedFreshSeed || prior.samples !== 512 || upper.length !== 15 || rest.length !== 360
      || !upper.every(row => {
        const hard = row.hard[prior.selected[row.group]];
        return hard && referenceFailures(row, hard).length === 0;
      })) throw Error('Round 3 requires the passed upper results from round-2 fresh');
    for (const row of [...upper, ...rest]) selected[row.group] = prior.selected[row.group];
    carriedRows = [...upper, ...rest];
    retained = { source: inheritedFresh, seed: prior.seed, sha256: createHash('sha256').update(original).digest('hex'),
      references: upper.length, diagnostics: rest.length };
  }
  const workers = Number(workerCount);
  if (!Number.isSafeInteger(workers) || workers < 1) throw Error('Invalid worker count');
  const parts = await Promise.all(Array.from({ length: workers }, (_, worker) => new Promise<Row[]>((resolve, reject) => {
    const task = new Worker(new URL(import.meta.url), { workerData: { fresh, prepared, round2, round3, selected, worker, workers,
      previous: stage.endsWith('extend') || (round2 && !fresh) ? selection : undefined } });
    task.once('message', resolve);
    task.once('error', reject);
    task.once('exit', code => { if (code !== 0) reject(Error(`Balance worker exited ${code}`)); });
  })));
  const rows = [...parts.flat(), ...carriedRows].sort((a, b) => a.id.localeCompare(b.id));
  const references = rows.filter(row => row.prepared);
  const diagnosticRows = rows.filter(row => !row.prepared);
  const final = fresh ? selected : { ...(prepared ? legacySelections : {}), ...select(rows, prepared) };
  const protocol = phase(fresh, prepared, round2, round3);
  const summary = diagnosticRows.length ? summarize(diagnosticRows, final, protocol.samples) : null;
  const referenceSummary = prepared ? {
    ...summarize(references, final, protocol.samples),
    failures: references.flatMap(row => {
      const checks = referenceFailures(row, row.hard[final[row.group]]!);
      return checks.length ? [{ id: row.id, checks }] : [];
    }),
  } : undefined;
  writeFileSync(output, `${JSON.stringify({ ...protocol, candidates, selected: final, summary, referenceSummary,
    ...(retained ? { retained } : {}),
    ...(prepared ? { references } : {}), rows: diagnosticRows }, null, 2)}\n`, prepared ? { flag: 'wx' } : undefined);
  console.log(JSON.stringify({ summary, referenceSummary }));
}
