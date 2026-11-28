import { readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { makeCases } from './class-coverage.ts';
import { coverageBuild, coverageClasses, coverageRoles } from './class-coverage-builds.ts';
import { DUNGEON_TEAMMATE_ROLES } from './class-coverage-party.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { catalogItem } from '../../supabase/functions/_shared/domain/catalog.ts';
import { hiredRolesFor, planDungeonRun, type DungeonRunInput, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { salvageSellValue } from '../../supabase/functions/_shared/domain/economy.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { salvageYield } from '../../supabase/functions/_shared/domain/forge.ts';
import { HARD_RARITY_LIFT, type HardBossPressure } from '../../supabase/functions/_shared/domain/hard-mode.ts';
import type { LootGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { wilson } from './sims.ts';

const candidates = {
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
type Candidate = keyof typeof candidates;
const heldSeed = 'hard-mode:2026-11-27:held';
const freshSeed = 'hard-mode:2026-11-27:fresh:1';
const standardBands = [[.20, .85], [.45, .95], [.55, .97]] as const;
const challengeBands = [[.25, .75], [.35, .85]] as const;
const legacyTiers = { 'wolf-den': 1, 'raider-stronghold': 5, 'troll-hall': 10 } as const;
type Band = readonly [number, number];
type Cell = { id: string; group: string; seedKey: string; band: Band } & ({
  kind: 'deep'; input: Parameters<typeof planExpedition>[0];
} | { kind: 'dungeon'; input: DungeonRunInput; upper: boolean });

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
      const plan = planExpedition({ ...cell.input, choice: { ...choice, ...difficulty } }, seed, RULES_V4, candidate && candidates[candidate]);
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
      const plan = planDungeonRun({ ...cell.input, ...difficulty }, seed, RULES_V4, candidate && candidates[candidate]);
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
type Row = { id: string; group: string; band: Band; upper: boolean; normal: Result; hard: Partial<Record<Candidate, Result>> };
type Selected = Record<string, Candidate>;
const candidateNames = Object.keys(candidates) as Candidate[];
const phase = (fresh: boolean) => fresh ? { seed: freshSeed, samples: 512 } : { seed: heldSeed, samples: 96 };

function runPartition(fresh: boolean, selected: Selected, worker: number, workers: number, previous?: string): Row[] {
  const { seed, samples } = phase(fresh);
  const original: Row[] = previous ? JSON.parse(readFileSync(previous, 'utf8')).rows : [];
  const prior = new Map(original.map(row => [row.id, row]));
  return cells().filter((_cell, index) => index % workers === worker).map(cell => ({
    id: cell.id, group: cell.group, band: cell.band, upper: cell.kind === 'dungeon' && cell.upper,
    normal: prior.get(cell.id)?.normal ?? measure(cell, seed, samples),
    hard: Object.fromEntries((fresh ? [selected[cell.group]] : candidateNames)
      .map(name => [name, prior.get(cell.id)?.hard[name] ?? measure(cell, seed, samples, name)])),
  }));
}

function select(rows: Row[]): Selected {
  const out: Selected = {};
  for (const group of new Set(rows.map(row => row.group))) {
    const members = rows.filter(row => row.group === group);
    const ranked = candidateNames.map(name => {
      const hard = members.map(row => row.hard[name]!);
      return { name, unsafe: hard.filter(row => row.timeouts || row.maxBossHit > .30).length,
        misses: hard.filter(row => row.gap > 0).length,
        medianMisses: hard.filter((row, i) => members[i].upper && row.median !== null && (row.median < 25_000 || row.median > 65_000)).length,
        noReduction: hard.filter((row, i) => row.rate >= members[i].normal.rate).length, gap: hard.reduce((n, row) => n + row.gap, 0) };
    }).sort((a, b) => a.unsafe - b.unsafe || a.misses - b.misses || a.medianMisses - b.medianMisses
      || a.noReduction - b.noReduction || a.gap - b.gap);
    out[group] = ranked[0].name;
  }
  return out;
}

if (!isMainThread) {
  parentPort!.postMessage(runPartition(workerData.fresh, workerData.selected, workerData.worker, workerData.workers, workerData.previous));
} else if (process.argv[1]?.endsWith('hard-mode.ts')) {
  const [, , stage, output, selection, workerCount = '3'] = process.argv;
  if ((stage !== 'held' && stage !== 'extend' && stage !== 'fresh') || !output) throw Error('Use hard-mode.ts held OUTPUT, extend OUTPUT HELD_JSON, or fresh OUTPUT HELD_JSON');
  const fresh = stage === 'fresh';
  const selected: Selected = fresh ? JSON.parse(readFileSync(selection, 'utf8')).selected : {};
  const workers = Number(workerCount);
  if (!Number.isSafeInteger(workers) || workers < 1) throw Error('Invalid worker count');
  const parts = await Promise.all(Array.from({ length: workers }, (_, worker) => new Promise<Row[]>((resolve, reject) => {
    const task = new Worker(new URL(import.meta.url), { workerData: { fresh, selected, worker, workers, previous: stage === 'extend' ? selection : undefined } });
    task.once('message', resolve);
    task.once('error', reject);
    task.once('exit', code => { if (code !== 0) reject(Error(`Balance worker exited ${code}`)); });
  })));
  const rows = parts.flat().sort((a, b) => a.id.localeCompare(b.id));
  const final = fresh ? selected : select(rows);
  const confirmed = rows.map(row => ({ ...row, chosen: row.hard[final[row.group]]! }));
  const summary = { cells: rows.length, misses: confirmed.filter(row => row.chosen.gap > 0).length,
    roomCeilingsBelowFloor: confirmed.filter(row => row.chosen.arrivals / phase(fresh).samples < row.band[0]).length,
    noReduction: confirmed.filter(row => row.chosen.rate >= row.normal.rate).length,
    timeouts: confirmed.reduce((n, row) => n + row.chosen.timeouts, 0),
    maxBossHit: Math.max(...confirmed.map(row => row.chosen.maxBossHit)),
    upperMedianMisses: confirmed.filter(row => row.upper && row.chosen.median !== null &&
      (row.chosen.median < 25_000 || row.chosen.median > 65_000)).length };
  writeFileSync(output, `${JSON.stringify({ ...phase(fresh), candidates, selected: final, summary, rows }, null, 2)}\n`);
  console.log(JSON.stringify(summary));
}
