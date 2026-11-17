import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import type { BossReward, PayRow, MemberPay } from './round8-boss-rewards.ts';
import { memberPay, memberRates, ROUND8_REWARDS } from './round8-boss-rewards.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { dungeonReward } from '../../supabase/functions/_shared/domain/economy.ts';
import { dungeonChestLoot } from '../../supabase/functions/_shared/domain/dungeon.ts';
// Offline proposal only. Independent gear roll per human participant in each won room.
export const ROUND11_ROOM_GEAR = { 'wolf-den': .03, 'raider-stronghold': .03, 'troll-hall': .06 } as const;
function checkChance(chance: number) {
  if (!Number.isFinite(chance) || chance < 0 || chance > 1) throw new RangeError('Room gear chance must be0-1');
}
export function memberPayWithRoomGear(rows: readonly PayRow[], boss: BossReward, chance: number): MemberPay {
  checkChance(chance);
  const pay = memberPay(rows, boss), rates = memberRates(rows);
  return { ...pay, gear: pay.gear + rates.roomsPerRun * chance };
}
export function chooseRoomGearChance(todayRows: readonly PayRow[], proposedRows: readonly PayRow[]) {
  const a = memberRates(todayRows), b = memberRates(proposedRows);
  if (a.id !== b.id) throw new RangeError('Require matching dungeons');
  const boss = ROUND8_REWARDS[a.id], stock = dungeonReward(RULES_V2, a.id);
  if (boss.chest.gearChance !== 1) throw new RangeError('Round11 keeps boss gear at100%');
  const A = BigInt(a.humanRuns), P = BigInt(b.humanRuns), R = BigInt(b.roomWins), B = BigInt(b.bossWins);
  const target = BigInt(a.bossWins) * BigInt(Math.round(stock.chest.gearChance * 100)) * P;
  const value = (cents: number) => A * (100n * B + R * BigInt(cents));
  const abs = (n: bigint) => n < 0n ? -n : n;
  let best: { cents: number; gap: bigint } | undefined, closest: { cents: number; gap: bigint } | undefined;
  for (let cents = 0; cents <= 100; cents++) {
    const n = value(cents), gap = abs(n - target);
    if (!closest || gap < closest.gap) closest = { cents, gap };
    if (10n * n >= 9n * target && 10n * n <= 11n * target && (!best || gap < best.gap)) best = { cents, gap };
  }
  const capInsufficient = 10n * value(100) < 9n * target;
  const roomGearChance = (best?.cents ?? (capInsufficient ? 100 : closest!.cents)) / 100;
  const today = memberPay(todayRows, stock), before = memberPay(proposedRows, boss), after = memberPayWithRoomGear(proposedRows, boss, roomGearChance);
  const checks = Object.fromEntries((['xp', 'money', 'salvage', 'gear'] as const).map(key => [key, {
    ratio: today[key] ? after[key] / today[key] : after[key] === 0 ? 1 : Infinity,
    inside: after[key] >= .9 * today[key] - 1e-12 && after[key] <= 1.1 * today[key] + 1e-12,
  }])) as Record<keyof MemberPay, { ratio: number; inside: boolean }>;
  return { roomGearChance, today, before, after, checks, capInsufficient, rates: { today: a, proposed: b },
    bossExpectedGear: before.gear, roomExpectedGear: b.roomsPerRun * roomGearChance,
    gearShortfall: { toLowerBound: Math.max(0, .9 * today.gear - after.gear), toToday: Math.max(0, today.gear - after.gear) } };
}
export function roomGearPool(id: Dungeon['id']) {
  const reward = dungeonReward(RULES_V2, id);
  // Current v2 rooms have no gear pool. Resolve the existing chest's level-appropriate pool.
  return { source: 'chest-fallback' as const, entryLevel: CATALOG_V1.dungeons[id].requiredLevel,
    gearTier: reward.chest.gearTier, rarity: { ...reward.chest.rarity }, renownGear: false };
}
export function roomGearLoot(id: Dungeon['id'], random: () => number, chance: number = ROUND11_ROOM_GEAR[id], salvageOnly = false) {
  checkChance(chance);
  const stock = dungeonReward(RULES_V2, id);
  // Reuse its rarity/filter/sorted-candidate rules, but never award the chest's salvage in a room.
  return dungeonChestLoot({ ...stock, chest: { ...stock.chest, gearChance: chance } }, CATALOG_V1, random, salvageOnly)
    .filter(item => item.catalogId !== CATALOG_V1.salvage.id);
}
