import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { dailyRewardOf, DAY_MS, nextStreakDay } from '../../supabase/functions/_shared/domain/daily-reward.ts';
import { hiredRolesFor, planDungeonRun, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { salvageSellValue, type ExpeditionId } from '../../supabase/functions/_shared/domain/economy.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { planInventoryGrant, type LootGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { choiceAllowedInPhase } from '../../supabase/functions/_shared/domain/schedule-choice.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, ClassId, Dungeon, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { balancedPoints, buildAt } from './verify-v3.ts';

const FIRST = 60;
const SECOND = 150;
const STARTING_GOLD = 100; // SQL01 wallet default. Same comparison starting point at all three levels.
const SEED = 'cloudiator-2.0-homes-20261126-v1';
const POOL_SIZE = 256;
const TRIALS = 600;
const LEVELS = [1, 5, 10] as const;
const CLASSES = ['berserker', 'guardian', 'duelist'] as const;
const HORIZONS = [7, 28] as const;
const SCHEDULES = ['light', 'regular', 'intensive'] as const;
const TAKE_UP = [10, 25, 50] as const;
type Schedule = typeof SCHEDULES[number];
type Level = typeof LEVELS[number];
type Activity = 'expedition' | 'dungeon' | 'rest';
type Policy = 'none' | 'first' | 'both';
type Wallet = { gold: number; firstDay: number | null; secondDay: number | null };
type Sample = { won: boolean; money: number; loot: readonly LootGrant[] };

export function simulateWallets(startingGold: number, dailyGold: readonly number[], reserve: number): Record<Policy, Wallet> {
  const wallets: Record<Policy, Wallet> = {
    none: { gold: startingGold, firstDay: null, secondDay: null },
    first: { gold: startingGold, firstDay: null, secondDay: null },
    both: { gold: startingGold, firstDay: null, secondDay: null },
  };
  [0, ...dailyGold].forEach((income, day) => {
    for (const wallet of Object.values(wallets)) wallet.gold += income;
    for (const wallet of [wallets.first, wallets.both]) {
      if (wallet.firstDay === null && wallet.gold >= reserve + FIRST) {
        wallet.firstDay = day;
        wallet.gold -= FIRST;
      }
    }
    if (wallets.both.firstDay !== null && wallets.both.secondDay === null && wallets.both.gold >= reserve + SECOND) {
      wallets.both.secondDay = day;
      wallets.both.gold -= SECOND;
    }
  });
  return wallets;
}

export function medianAffordDay(days: readonly (number | null)[]): number | null {
  const reached = days.filter((day): day is number => day !== null).sort((a, b) => a - b);
  return reached[Math.ceil(days.length / 2) - 1] ?? null;
}

function sampleProfile(level: Level, classId: ClassId) {
  const expeditionId: ExpeditionId = level === 1 ? 'woodland' : level === 5 ? 'outpost' : 'mountain';
  const dungeonId: Dungeon['id'] | null = level === 1 ? null : level === 5 ? 'wolf-den' : 'raider-stronghold';
  const trained = buildAt(level, classId, 'sword', level === 1 ? 'light' : 'medium');
  const build = level === 1 ? { ...trained, allocations: balancedPoints(0),
    equipment: { ...trained.equipment, offHand: null, head: null, feet: null } } : trained;
  const derived = deriveStats(build, RULES_V3);
  const staminaCosts = {
    training: activityCost(RULES_V3.activityStamina.training, derived.overload),
    expedition: activityCost(RULES_V3.activityStamina.expedition, derived.overload),
    dungeon: activityCost(RULES_V3.activityStamina.dungeon, derived.overload),
    arena: activityCost(RULES_V3.activityStamina.arena, derived.overload),
    tournament: RULES_V3.activityStamina.tournament,
    rest: RULES_V3.activityStamina.rest,
  };
  const maximum = derived.maxStamina;
  const trip: ActivitySnapshot = {
    activityId: 'expedition', gladiatorId: 'subject', slotIndex: 0, cutoffMs: 0, rulesVersion: RULES_V3.version,
    choice: { kind: 'expedition', expeditionId }, scheduleVersion: 1, build, derived, costs: staminaCosts,
    trainingPoints: 0, trainingAllowed: true,
    starting: { stamina: { current: maximum, maximum }, level, xp: 0,
      earnedPoints: Object.values(build.allocations).reduce((sum, points) => sum + points, 0), unspentPoints: 0,
      league: 'bronze', rating: RULES_V3.rating.initial, peakStrength: 0, tournamentOptIn: false },
  };
  const seats: DungeonSeat[] = [
    { seat: 0, kind: 'human', gladiatorId: 'subject', activityId: 'dungeon', name: classId, level, build },
    ...hiredRolesFor([build.stance]).map((role, index) => ({ seat: (index + 1) as 1 | 2, kind: 'hireling' as const, role })),
  ];
  const pools: Record<Exclude<Activity, 'rest'>, Sample[]> = { expedition: [], dungeon: [] };
  const sampleSeed = SEED + '-' + level + '-' + classId;
  for (let n = 0; n < POOL_SIZE; n++) {
    const plan = planExpedition(trip, sampleSeed + '-expedition-' + n, RULES_V3);
    pools.expedition.push({ won: plan.success, money: plan.rewards.money, loot: plan.rewards.loot });
    if (dungeonId) {
      const dungeon = planDungeonRun({
        kind: 'dungeon', runId: 'dungeon', slotIndex: 1, rulesVersion: RULES_V3.version,
        dungeonId, startsAtMs: RULES_V3.clock.slotMs, seats,
      }, sampleSeed + '-dungeon-' + n, RULES_V3);
      const result = dungeon.outcomes[0];
      pools.dungeon.push({ won: result.success, money: result.rewards.money, loot: result.rewards.loot });
    }
  }
  return { level, classId, build, maximum, staminaCosts, expeditionId, dungeonId, sampleSeed, pools };
}

function reserveFor(level: Level): number {
  const price = CATALOG_V1.items['sword:' + level + ':common'].moneyPrice;
  if (price === null) throw new Error('Common sword lacks a gold price');
  return price + CATALOG_V1.potions['health-potion'].moneyPrice;
}

function liquidation(loot: readonly LootGrant[]) {
  return loot.reduce((sum, item) => sum + item.quantity * (item.catalogId === CATALOG_V1.salvage.id
    ? salvageSellValue(RULES_V3) : CATALOG_V1.items[item.catalogId].npcSellValue ?? 0), 0);
}

function plannedSlots(day: number, schedule: Schedule, gamesPerUtcDay: number, canDungeon: boolean): Activity[] {
  const dungeon = canDungeon ? 'dungeon' : 'rest';
  return Array.from({ length: gamesPerUtcDay }, (_, gameDay): Activity[] => {
    if (schedule === 'light') {
      if (gameDay === 0 && [0, 2, 5].includes((day - 1) % 7)) return ['expedition', dungeon, 'rest'];
    } else if (gameDay === 0 || (schedule === 'intensive' && gameDay % 2 === 0)) {
      return ['expedition', dungeon, 'expedition'];
    }
    return ['rest', 'rest', 'rest'];
  }).flat();
}

function incomeTrace(profile: ReturnType<typeof sampleProfile>, schedule: Schedule, index: number) {
  const { maximum, pools, staminaCosts, build, dungeonId } = profile;
  const profileSeed = SEED + '-' + profile.level + '-' + schedule + '-' + index;
  const random = seededRandom(profileSeed);
  const gamesPerUtcDay = DAY_MS / (RULES_V3.clock.slotMs * RULES_V3.clock.phases.length);
  if (!Number.isInteger(gamesPerUtcDay)) throw new Error('UTC day does not align to game days');
  const saleIncome: number[] = [], keepIncome: number[] = [];
  const activities = { expedition: 0, dungeon: 0, rest: 0, forcedRest: 0 };
  const bag = Object.values(build.equipment).filter((item): item is ItemInstance => item !== null)
    .map((item, n) => ({ ...item, id: 'equipped-' + n }));
  let nextId = 0;
  const fundedLoot = (loot: readonly LootGrant[]) => {
    if (!loot.length) return 0;
    const plan = planInventoryGrant(bag, loot, CATALOG_V1, RULES_V3);
    for (const { itemId, quantity } of plan.stacked) bag.find(item => item.id === itemId)!.quantity += quantity;
    bag.push(...plan.retained.map(item => ({ ...item, id: 'reward-' + nextId++, ownerId: 'subject', reservation: null })));
    return plan.overflowMoney;
  };
  let streak = 0;
  let stamina = maximum;
  for (let day = 1; day <= HORIZONS.at(-1)!; day++) {
    const slots = plannedSlots(day, schedule, gamesPerUtcDay, dungeonId !== null);
    const active = slots[0] !== 'rest';
    streak = active ? (streak === 0 ? 1 : nextStreakDay(streak)) : 0;
    // 2.0.2: the daily gold at the profile's level (Day 7's potions are not modelled; its salvage is, as loot).
    const reward = streak ? dailyRewardOf(streak, profile.level) : null;
    const dailyLoot: LootGrant[] = reward?.salvage ? [{ catalogId: CATALOG_V1.salvage.id, origin: 'expedition',
      catalogVersion: CATALOG_V1.version, quantity: reward.salvage }] : [];
    let sell = (reward?.gold ?? 0) + liquidation(dailyLoot);
    let keep = (reward?.gold ?? 0) + fundedLoot(dailyLoot);
    for (const [slot, activity] of slots.entries()) {
      if (activity === 'rest' || stamina < staminaCosts[activity]) {
        if (activity !== 'rest') activities.forcedRest++;
        activities.rest++;
        stamina = maximum;
        continue;
      }
      if (activity === 'dungeon' && (!dungeonId
        || !choiceAllowedInPhase(RULES_V3.clock.phases[slot % RULES_V3.clock.phases.length], { kind: 'dungeon', dungeonId }, RULES_V3))) {
        throw new Error('Modeled dungeon must be a legal afternoon activity');
      }
      stamina -= staminaCosts[activity];
      activities[activity]++;
      const pool = pools[activity];
      const result = pool[Math.floor(random() * pool.length)];
      sell += result.money + liquidation(result.loot);
      keep += result.money + fundedLoot(result.loot);
    }
    saleIncome.push(sell);
    keepIncome.push(keep);
  }
  return { saleIncome, keepIncome, activities, bagSlots: bag.length };
}

function medianNumber(values: readonly number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}
const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = (value: number) => Number(value.toFixed(2));

function simulate() {
  const combat = LEVELS.flatMap(level => CLASSES.map(classId => sampleProfile(level, classId)));
  const violations = { wallet: 0, bag: 0, lodge: 0 };
  const activityTotals: { level: Level; schedule: Schedule; expeditions: number; dungeons: number; rests: number; forcedRests: number }[] = [];
  const rows = LEVELS.flatMap(level => SCHEDULES.flatMap(schedule => {
    const profiles = combat.filter(profile => profile.level === level);
    const traces = Array.from({ length: TRIALS }, (_, index) => incomeTrace(profiles[index % profiles.length], schedule, index));
    violations.bag += traces.filter(trace => trace.bagSlots > RULES_V3.inventory.capacity).length;
    activityTotals.push({
      level, schedule,
      expeditions: traces.reduce((sum, trace) => sum + trace.activities.expedition, 0),
      dungeons: traces.reduce((sum, trace) => sum + trace.activities.dungeon, 0),
      rests: traces.reduce((sum, trace) => sum + trace.activities.rest, 0),
      forcedRests: traces.reduce((sum, trace) => sum + trace.activities.forcedRest, 0),
    });
    return HORIZONS.flatMap(days => (['keepIncome', 'saleIncome'] as const).flatMap(income => [0, reserveFor(level)].map(reserve => {
      const wallets = traces.map(trace => {
        const dailyGold = trace[income].slice(0, days);
        const results = simulateWallets(STARTING_GOLD, dailyGold, reserve);
        const expected = STARTING_GOLD + dailyGold.reduce((sum, value) => sum + value, 0);
        for (const wallet of Object.values(results)) {
          const spent = (wallet.firstDay !== null ? FIRST : 0) + (wallet.secondDay !== null ? SECOND : 0);
          if (wallet.gold !== expected - spent || wallet.gold < 0 || (spent > 0 && wallet.gold < reserve)) violations.wallet++;
        }
        return results;
      });
      const affordability = (wallet: 'first' | 'both', key: 'firstDay' | 'secondDay') => ({
        day: medianAffordDay(wallets.map(sample => sample[wallet][key])),
        reached: wallets.filter(sample => sample[wallet][key] !== null).length,
      });
      return { level, schedule, days, income, reserve, first: affordability('first', 'firstDay'),
        second: affordability('both', 'secondDay'),
        balances: { none: medianNumber(wallets.map(p => p.none.gold)), first: medianNumber(wallets.map(p => p.first.gold)),
          both: medianNumber(wallets.map(p => p.both.gold)) },
        per100: TAKE_UP.map(adopters => ({ adopters,
          first: round(adopters * average(wallets.map(p => p.none.gold - p.first.gold))),
          both: round(adopters * average(wallets.map(p => p.none.gold - p.both.gold))),
        })),
      };
    })));
  }));
  // Building the Lodge has no debit in any policy, including an empty wallet.
  if (simulateWallets(0, [], 0).none.gold !== 0) violations.lodge++;
  return { combat, rows, activityTotals, violations, gate: Object.values(violations).every(value => value === 0) ? 'PASS' : 'BLOCKED' };
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const sources = [
  'scripts/balance/homes-sim.ts', 'scripts/balance/verify-v3.ts', 'supabase/sql/01-identity.sql',
  'supabase/sql/33-daily-reward.sql', 'supabase/functions/_shared/backend/database.ts',
  ...['catalog-v1', 'rules-v1', 'rules-v2', 'rules-v3', 'daily-reward', 'dungeon', 'expedition', 'inventory',
    'combat', 'combat-math', 'party-combat', 'economy', 'schedule-choice', 'stats', 'random'].map(file => 'supabase/functions/_shared/domain/' + file + '.ts'),
];
const hashes = () => Object.fromEntries(sources.map(file => [file, createHash('sha256').update(readFileSync(resolve(root, file))).digest('hex')]));
const formatAfford = (value: { day: number | null; reached: number }) =>
  (value.day === null ? '> window' : String(value.day)) + ' (' + round(100 * value.reached / TRIALS) + '%)';

function renderReport(report: ReturnType<typeof simulate>): string {
  const methods = [
    'The model compares identical seeded rewards and activity paths with no housing purchase, with the first upgrade, and with both upgrades. The free Lodge is available at creation. An upgrade is bought on the first day the wallet can pay it while leaving the stated reserve. Day 0 means the player can buy before earning anything in this window.',
    'Each level begins at 100 gold so the comparison holds initial liquidity constant. Level 1 uses the starter sword and light armor with balanced creation points. Levels 5 and 10 use a common sword, round shield and medium kit with balanced trained points. Builds stay fixed. The balance reserve is the current-tier common sword plus one 15-gold health potion (55, 135, or 255 gold). A reserve is an affordability floor. The modeled figure is cash remaining and includes the reserve itself.',
    'Calendar days are UTC. Light follows a Monday, Wednesday and Saturday login pattern, with one expedition and the highest eligible dungeon on each login. Regular logs in daily and runs two expeditions plus one eligible dungeon. Intensive follows the regular activity pattern three times a day and rests in between. Inactive slots Rest. Activity costs and load are v3. Stamina refills on Rest, including when an activity costs more than the current stamina.',
    'The real v3 expedition and dungeon planners provide wins, gold and loot. The representative party is one human with two hired fighters. Level 1 has no legal dungeon. Level 5 uses Wolf Den, and level 10 Raider Stronghold. The planners use no potions or forged upgrades. Each class and level has ' + POOL_SIZE + ' deterministic samples per eligible activity. Each level and schedule uses ' + TRIALS + ' equally divided class paths, sampling the frozen planner outcomes with replacement. These are sample cohorts, and the cash trajectories hold XP, gear choices and level fixed to isolate the optional cost.',
    'Daily rewards use the existing UTC streak and reset. The keep-loot case follows the v3 bag rules, including any auto-conversion when full. The sell-loot case sells every newly earned salvage or gear item to an NPC at its existing value. Neither case assumes tournament, Marketplace, season, renown or paid income. The catalog, normal reward and pricing rules, gear pool, capacity and stamina inputs are shared across the housing policies.',
    'Numbers in parentheses are the share who could buy by the end of the window. A median includes wallets which never reached the price during the window. Uptake multiplies the observed mean debit among people who want the upgrade by the stated number of intending buyers per 100 comparable active players, so it includes players who could not pay by day 7 or 28.',
  ];
  const rates = report.combat.flatMap(profile => (['expedition', 'dungeon'] as const).flatMap(activity => {
    const pool = profile.pools[activity];
    if (!pool.length) return [];
    return ['| ' + profile.level + ' | ' + profile.classId + ' | ' + (activity === 'expedition' ? profile.expeditionId : profile.dungeonId)
      + ' | ' + pool.filter(entry => entry.won).length + '/' + pool.length + ' | ' + round(average(pool.map(entry => entry.money))) + ' |'];
  }));
  const table = report.rows.map(row => '| ' + Object.values({level:row.level, schedule:row.schedule, days:row.days,
    loot:row.income === 'keepIncome' ? 'Keep' : 'Sell', reserve:row.reserve, first:formatAfford(row.first), both:formatAfford(row.second),
    balances:[row.balances.none,row.balances.first,row.balances.both].join(' / '),
    firstSink:row.per100.map(p => p.first).join(' / '), bothSink:row.per100.map(p => p.both).join(' / ')}).join(' | ') + ' |');
  return [
    '# Homes and trophies · v3 wallet simulation', '',
    '**Balance gate ' + report.gate + '.** Wallet parity violations ' + report.violations.wallet + ', capacity violations '
      + report.violations.bag + ', free-entry violations ' + report.violations.lodge + '. The approved design defines an optional sink and a free Lodge. Median wait times are reported without an extra cutoff.', '',
    '## Method', '', ...methods.flatMap(method => [method, '']),
    'Run `node scripts/balance/homes-sim.ts` from the worktree root. Seed prefix `' + SEED + '`. The machine-readable report retains input hashes and the raw seeded combat payouts.', '',
    '## Current v3 combat inputs', '',
    '| Level | Class | Activity | Wins | Mean direct gold |',
    '| --- | --- | --- | ---: | ---: |', ...rates, '',
    '## Affordability and gold removed', '',
    'Balance columns show no upgrade / first only / both. Gold removed per 100 is shown at 10% / 25% / 50% intended uptake.', '',
    '| Level | Schedule | Days | Loot | Reserve | Trophy room day | Great hall day | Median final gold | First-only sink /100 | Both sink /100 |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |', ...table, '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sourceHashes = hashes();
  const report = simulate();
  if (JSON.stringify(sourceHashes) !== JSON.stringify(hashes())) throw new Error('Simulation sources changed during sampling');
  const dest = resolve(root, 'docs/balance/2026-11-26-homes-sim');
  const details = { ...report, seed: SEED, startingGold: STARTING_GOLD, upgrades: [FIRST, SECOND],
    poolSize: POOL_SIZE, trialsPerCohort: TRIALS, sourceHashes,
    baseline: { rules: RULES_V3.version, inventory: RULES_V3.inventory, market: RULES_V3.marketplace, fees: RULES_V3.fees,
      prices: LEVELS.map(level => ({ level, reserve: reserveFor(level) })) },
  };
  writeFileSync(dest + '.json', JSON.stringify(details) + '\n');
  writeFileSync(dest + '.md', renderReport(report));
  console.log('Balance gate ' + report.gate + ' · ' + report.rows.length + ' rows · ' + JSON.stringify(report.violations));
  process.exitCode = report.gate === 'PASS' ? 0 : 1;
}
