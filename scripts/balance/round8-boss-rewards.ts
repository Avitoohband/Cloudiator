import type { DungeonMeasurement } from './proposal.ts';
import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
type DungeonId = Dungeon['id'];
export type BossReward = { major: { xp: number; money: number }; chest: { salvageQuantity: number; gearChance: number } };
export type PayRow = Pick<DungeonMeasurement, 'id' | 'fights' | 'memberWins'>;
export type MemberPay = { xp: number; money: number; salvage: number; gear: number };
export function memberRates(rows: readonly PayRow[]) {
  const id = rows[0]?.id as DungeonId;
  if (!rows.length || !Object.hasOwn(RULES_V2.dungeon.rewardsById, id)) throw new RangeError('Require one known dungeon');
  let humanRuns = 0, roomWins = 0, bossWins = 0;
  for (const row of rows) {
    if (row.id !== id || !Number.isSafeInteger(row.fights) || row.fights <= 0 || row.memberWins.length < 1 || row.memberWins.length > 3
      || new Set(row.memberWins.map(member => member.seat)).size !== row.memberWins.length) throw new RangeError('Invalid dungeon member rows');
    humanRuns += row.fights * row.memberWins.length;
    for (const member of row.memberWins) {
      if (member.entered.length !== 4 || member.won.length !== 4) throw new RangeError('Require four fight counters');
      for (let i = 0; i < 4; i++) {
        if (![member.entered[i], member.won[i]].every(n => Number.isSafeInteger(n) && n >= 0) || member.entered[i] > row.fights
          || member.won[i] > member.entered[i] || i > 0 && member.entered[i] > member.won[i - 1]) throw new RangeError('Invalid won/entered counts');
      }
      roomWins += member.won[0] + member.won[1] + member.won[2]; bossWins += member.won[3];
    }
  }
  if (![humanRuns, roomWins, bossWins].every(Number.isSafeInteger)) throw new RangeError('Unsafe count totals');
  return { id, humanRuns, roomWins, bossWins, roomsPerRun: roomWins / humanRuns, bossWinRate: bossWins / humanRuns };
}
export function memberPay(rows: readonly PayRow[], rewards: BossReward): MemberPay {
  const rates = memberRates(rows), room = RULES_V2.dungeon.rewardsById[rates.id].room;
  if (![rewards.major.xp, rewards.major.money, rewards.chest.salvageQuantity].every(n => Number.isSafeInteger(n) && n >= 0)
    || !Number.isFinite(rewards.chest.gearChance) || rewards.chest.gearChance < 0 || rewards.chest.gearChance > 1) throw new RangeError('Invalid boss reward');
  return { xp: rates.roomsPerRun * room.xp + rates.bossWinRate * rewards.major.xp,
    money: rates.roomsPerRun * room.money + rates.bossWinRate * rewards.major.money,
    salvage: rates.bossWinRate * rewards.chest.salvageQuantity, gear: rates.bossWinRate * rewards.chest.gearChance };
}
const ceilNonnegative = (numerator: bigint, denominator: bigint) => numerator <= 0n ? 0 : Number((numerator + denominator - 1n) / denominator);
export function chooseBossReward(todayRows: readonly PayRow[], proposedRows: readonly PayRow[]) {
  const a = memberRates(todayRows), b = memberRates(proposedRows);
  if (a.id !== b.id || b.bossWins === 0) throw new RangeError('Require matching dungeons and some proposed boss wins');
  const stock = RULES_V2.dungeon.rewardsById[a.id];
  const A = BigInt(a.humanRuns), B = BigInt(b.humanRuns), D = BigInt(b.bossWins), denominator = 10n * A * D;
  const amount = (room: number, boss: number) => {
    const oldPayNumerator = BigInt(a.roomWins) * BigInt(room) + BigInt(a.bossWins) * BigInt(boss);
    return ceilNonnegative(9n * oldPayNumerator * B - 10n * A * BigInt(b.roomWins) * BigInt(room), denominator);
  };
  const cents = Math.round(stock.chest.gearChance * 100);
  const neededCents = ceilNonnegative(9n * BigInt(a.bossWins) * BigInt(cents) * B, denominator);
  const rewards: BossReward = { major: { xp: amount(stock.room.xp, stock.major.xp), money: amount(stock.room.money, stock.major.money) },
    chest: { salvageQuantity: amount(0, stock.chest.salvageQuantity), gearChance: Math.min(100, neededCents) / 100 } };
  const today = memberPay(todayRows, stock), before = memberPay(proposedRows, stock), after = memberPay(proposedRows, rewards);
  const checks = Object.fromEntries((['xp', 'money', 'salvage', 'gear'] as const).map(key => [key, {
    ratio: today[key] ? after[key] / today[key] : after[key] === 0 ? 1 : Infinity,
    inside: after[key] >= .9 * today[key] - 1e-12 && after[key] <= 1.1 * today[key] + 1e-12,
  }])) as Record<keyof MemberPay, { ratio: number; inside: boolean }>;
  return { rewards, today, before, after, checks, rates: { today: a, proposed: b }, uncappedGearChance: neededCents / 100, gearCapped: neededCents > 100,
    gearShortfall: { toToday: Math.max(0, today.gear - after.gear), toLowerBound: Math.max(0, .9 * today.gear - after.gear),
      relativeToToday: today.gear ? Math.max(0, 1 - after.gear / today.gear) : 0 } };
}

// Brief's legacy export name; final Round10 minimums, measured on the approved M1/M1/M2 mix.
// All gear chances are capped; their expected per-run gear counts still miss the90% floor.
export const ROUND8_REWARDS: Record<DungeonId, BossReward> = {
  'wolf-den': { major: { xp: 124, money: 21 }, chest: { salvageQuantity: 5, gearChance: 1 } },
  'raider-stronghold': { major: { xp: 291, money: 39 }, chest: { salvageQuantity: 9, gearChance: 1 } },
  'troll-hall': { major: { xp: 980, money: 117 }, chest: { salvageQuantity: 22, gearChance: 1 } },
};
