import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { salvageSellValue } from '../../supabase/functions/_shared/domain/economy.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';

export type Activity = 'ordinary' | 'deep' | 'ironwake-solo' | 'ironwake-party' | 'aerie-standard' | 'aerie-challenge';
export type GameDay = { afternoon: Activity | 'rest'; evening: 'arena' | 'rest' };
export type CalendarSample = { clear: boolean; gold: number; xp: number; salvage: number; gear: number; useful: number;
  tier30: number; roleXp: number; potions: number };
export type CalendarInput = { startsAtMs: number; maxStamina: number; arenaStamina: number; roleXpRoom: number;
  days: readonly GameDay[]; costs: Partial<Record<Activity, number>>; outcome(activity: Activity, gameDay: number): CalendarSample };
const SLOT_MS = RULES_V4.clock.slotMs;
const GAME_DAY_MS = SLOT_MS * RULES_V4.clock.phases.length;
const WEEK_MS = 7 * 86_400_000;
const FIRST_MONDAY = Date.UTC(1970, 0, 5);
export const GAME_DAYS_PER_WEEK = WEEK_MS / GAME_DAY_MS;
const isIronwake = (activity: Activity) => activity === 'ironwake-solo' || activity === 'ironwake-party';
const isAerie = (activity: Activity) => activity === 'aerie-standard' || activity === 'aerie-challenge';
export const valueOfSalvage = salvageSellValue(RULES_V4);
export const dosePrice = CATALOG_V1.potions['health-potion'].moneyPrice;

/** Samples a character on two matched repeating schedules. Intake and payouts use the paid start and verified boss-entry row. */
export function runCalendar({ startsAtMs, maxStamina, arenaStamina, roleXpRoom, days, costs, outcome }: CalendarInput) {
  let week = Number.NaN;
  let raidStarts = 0, raidCleared = false, aerieClaimed = false, deepUsed = false;
  let stamina = maxStamina;
  const starts: Partial<Record<Activity, number>> = {};
  let ironwakeChests = 0, aerieChests = 0, aerieHelpStarts = 0, deepStarts = 0;
  let afternoonRested = 0, eveningRested = 0, arenaEvenings = 0, displacedArena = 0, displacedRest = 0;
  let totalGold = 0, salvage = 0, xp = 0, potions = 0, gear = 0, usefulGear = 0, tier30 = 0, roleXpPotential = 0;
  let staminaSpent = 0, afternoonStamina = 0;
  for (const [day, plan] of days.entries()) {
    // A scheduled Morning Rest settles before the afternoon and fills to that build's maximum.
    stamina = maxStamina;
    const scheduledAfternoon = startsAtMs + day * GAME_DAY_MS + SLOT_MS;
    const currentWeek = Math.floor((scheduledAfternoon - FIRST_MONDAY) / WEEK_MS);
    if (currentWeek !== week) {
      week = currentWeek;
      raidStarts = 0; raidCleared = false; aerieClaimed = false; deepUsed = false;
    }
    let activity = plan.afternoon;
    if (activity !== 'rest' && (isIronwake(activity) && (raidCleared || raidStarts >= 2) || activity === 'deep' && deepUsed)) {
      activity = 'ordinary';
    }
    let reservedEvening = false;
    if (activity !== 'rest') {
      const cost = costs[activity];
      if (cost === undefined || !Number.isSafeInteger(cost) || cost < 0) throw new RangeError(`Invalid cost for ${activity}`);
      if (cost <= stamina) {
        starts[activity] = (starts[activity] ?? 0) + 1;
        stamina -= cost;
        staminaSpent += cost;
        afternoonStamina += cost;
        const sample = outcome(activity, day);
        potions += sample.potions;
        let pay = true;
        if (isIronwake(activity)) {
          // Loss consumes a paid start and reserves evening as well. Role XP from won stages still settles.
          raidStarts++;
          reservedEvening = true;
          if (sample.clear) { raidCleared = true; ironwakeChests++; }
        } else if (isAerie(activity)) {
          // A whole party win only earns a chest for a fighter who actually entered the boss. Paid input has 60 gold.
          pay = !aerieClaimed && sample.clear && sample.gold > 0;
          if (aerieClaimed) aerieHelpStarts++;
          if (pay) { aerieClaimed = true; aerieChests++; }
        } else if (activity === 'deep') {
          deepUsed = true; deepStarts++;
        }
        if (pay) {
          totalGold += sample.gold; xp += sample.xp; salvage += sample.salvage;
          gear += sample.gear; usefulGear += sample.useful; tier30 += sample.tier30; roleXpPotential += sample.roleXp;
        }
      } else afternoonRested++;
    } else afternoonRested++;
    if (reservedEvening) {
      if (plan.evening === 'arena') displacedArena++; else displacedRest++;
    } else if (plan.evening === 'arena' && arenaStamina <= stamina) {
      arenaEvenings++;
      stamina -= arenaStamina;
      staminaSpent += arenaStamina;
      totalGold += RULES_V4.arenaEvening.money;
    } else {
      eveningRested++;
      stamina = maxStamina;
    }
  }
  const netGold = totalGold + salvage * valueOfSalvage - potions * dosePrice;
  return { starts, ironwakeChests, aerieChests, aerieHelpStarts, deepStarts, afternoonRested, eveningRested, arenaEvenings,
    displacedArena, displacedRest, totalGold, salvage, xp, potions, gear, usefulGear, tier30, roleXpPotential,
    roleXp: Math.min(roleXpPotential, roleXpRoom), staminaSpent, afternoonStamina, endStamina: stamina, netGold,
    arenaBoutSlots: arenaEvenings * RULES_V4.arenaEvening.bouts };
}

/** 5% growth is acceptable. Positive growth from a zero or negative base is reported in absolute gold. */
export function compareNetGold(baseline: number, candidate: number) {
  return { growth: baseline > 0 ? (candidate - baseline) / baseline : null,
    aboveLimit: baseline > 0 ? candidate - baseline > baseline * .05 : candidate > baseline };
}
