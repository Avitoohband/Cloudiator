import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { dungeonChestLoot } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { memberPay, ROUND8_REWARDS, type PayRow } from '../../scripts/balance/round8-boss-rewards.ts';
import { memberPayWithRoomGear, chooseRoomGearChance, roomGearPool, roomGearLoot, ROUND11_ROOM_GEAR } from '../../scripts/balance/round-eleven-rewards.ts';

const uniform = (bossWins: number, fights = 100): PayRow[] => [{ id: 'wolf-den', fights,
  memberWins: [{ seat: 0, entered: [fights, fights, fights, fights], won: [fights, fights, fights, bossWins] }] }];

describe('Round11 dungeon room gear', () => {
  it('adds gear only for paid room wins, even when the boss is lost, without changing other pay', () => {
    const rows: PayRow[] = [{ id: 'wolf-den', fights: 2, memberWins: [{ seat: 0, entered: [2, 2, 1, 1], won: [2, 1, 1, 1] }] }];
    const boss = ROUND8_REWARDS['wolf-den'], before = memberPay(rows, boss), after = memberPayWithRoomGear(rows, boss, .1);
    expect(after).toEqual({ ...before, gear: .7 });
    const diedEarlier: PayRow[] = [{ id: 'wolf-den', fights: 1, memberWins: [{ seat: 0, entered: [1, 0, 0, 0], won: [1, 0, 0, 0] }] }];
    expect(memberPayWithRoomGear(diedEarlier, boss, .1).gear).toBe(.1);
    const three: PayRow = { id: 'wolf-den', fights: 1, memberWins: [0, 1, 2].map(seat => ({ seat, entered: [1, 1, 1, 1], won: [1, 1, 1, 0] })) };
    expect(memberPayWithRoomGear([...rows, three], boss, .1).gear).toBeCloseTo(.46);
  });

  it('chooses the closest whole-percent chance to today inside the band, rather than merely reaching90%', () => {
    const fit = chooseRoomGearChance(uniform(100), uniform(21));
    expect(fit.roomGearChance).toBe(.03);
    expect(fit.after.gear).toBeCloseTo(.3);
    expect(fit.checks.gear.inside).toBe(true);
    const tied = chooseRoomGearChance(uniform(200, 200), uniform(39, 200));
    expect(tied.roomGearChance).toBe(.03); // .285 and .315 tie around .300; smaller chance wins.
  });

  it('caps at100% and reports a shortfall when room opportunities cannot reach the band', () => {
    const sparse: PayRow[] = [{ id: 'wolf-den', fights: 100, memberWins: [{ seat: 0, entered: [100, 1, 0, 0], won: [1, 0, 0, 0] }] }];
    const fit = chooseRoomGearChance(uniform(100), sparse);
    expect(fit.roomGearChance).toBe(1);
    expect(fit.capInsufficient).toBe(true);
    expect(fit.checks.gear.inside).toBe(false);
    expect(fit.after.gear).toBe(.01);
    expect(fit.gearShortfall.toLowerBound).toBeCloseTo(.26);
  });

  it('uses the existing chest pool at the dungeon level and grants gear without salvage or renown gear', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const pool = roomGearPool(dungeon.id), stock = RULES_V2.dungeon.rewardsById[dungeon.id];
      expect(pool.source).toBe('chest-fallback');
      expect(pool.entryLevel).toBe(dungeon.requiredLevel);
      expect(pool.gearTier).toBe(stock.chest.gearTier);
      expect(pool.rarity).toEqual(stock.chest.rarity);
      for (let n = 0; n < 2000; n++) {
        const seed = `round11-room-${dungeon.id}-${n}`, chance = ROUND11_ROOM_GEAR[dungeon.id];
        const expected = dungeonChestLoot({ ...stock, chest: { ...stock.chest, gearChance: chance } }, CATALOG_V1, seededRandom(seed), false)
          .filter(item => item.catalogId !== CATALOG_V1.salvage.id);
        const actual = roomGearLoot(dungeon.id, seededRandom(seed));
        expect(actual).toEqual(expected);
        for (const item of actual) {
          expect(item.quantity).toBe(1);
          expect(CATALOG_V1.items[item.catalogId].tier).toBe(pool.gearTier);
          expect(CATALOG_V1.items[item.catalogId].renownPrice).toBeNull();
        }
      }
      expect(roomGearLoot(dungeon.id, () => 0, 0)).toEqual([]);
      expect(roomGearLoot(dungeon.id, () => 0, 1)).toHaveLength(1);
      expect(roomGearLoot(dungeon.id, () => 0, 1, true)).toEqual([]); // Existing salvage-only/overlevel eligibility.
    }
  });

  it('rejects invalid room probabilities', () => {
    for (const chance of [-.01, 1.01, NaN]) {
      expect(() => memberPayWithRoomGear(uniform(100), ROUND8_REWARDS['wolf-den'], chance)).toThrow(RangeError);
      expect(() => roomGearLoot('wolf-den', () => 0, chance)).toThrow(RangeError);
    }
  });

  it('publishes all four pay bands with fixed boss rewards and untouched historical fight evidence', () => {
    const report = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
    expect(report.round11).toBeDefined();
    expect(report.currentRound).toBe(11);
    expect(report.round11.copyNumbers.roomGearChance).toEqual(ROUND11_ROOM_GEAR);
    expect(report.round11.copyNumbers.bossRewards).toEqual(ROUND8_REWARDS);
    for (const row of report.round11.results) {
      const old = report.round10.results.find((r: { dungeon: string }) => r.dungeon === row.dungeon);
      const fit = chooseRoomGearChance(old.baseline, old.proposed);
      expect(row.fit).toEqual(fit);
      expect(Object.values(fit.checks).every(check => check.inside)).toBe(true);
      for (const key of ['xp', 'money', 'salvage'] as const) expect(fit.after[key]).toBe(old.fit.after[key]);
    }
  });
});
