import { describe, expect, it } from 'vitest';
import { arenaWeaponProfile } from '@domain/arena-weapons.ts';
import { CATALOG_V2, PVE_DUNGEONS } from '@domain/catalog-v2.ts';
import { hiredFighter } from '@domain/dungeon.ts';
import { forgedDamage } from '@domain/forge.ts';
import { historicalGearScore, planInventoryGrant } from '@domain/inventory.ts';
import { RULES_V4 } from '@domain/rules-v4.ts';
import type { ItemInstance } from '@domain/types.ts';
import type { ItemRarity } from '@contracts/events.ts';

const stages = [
  ['reedstring-bow', 15, 15, 20, 1100, 3, 4],
  ['canal-pike', 17, 21, 27, 1200, 6, 4],
  ['embercord-bow', 20, 28, 31, 1100, 3, 5],
  ['ashvault-spear', 22, 27, 33, 1200, 6, 5],
  ['ridgewire-bow', 25, 33, 36, 1100, 3, 6],
  ['skychain-spear', 27, 31, 40, 1200, 6, 6],
  ['horizon-bow', 30, 29, 41, 1100, 3, 7],
] as const;

function grantWeapon(template: string, tier: ItemInstance['tier'], rarity: ItemRarity): ItemInstance {
  const catalogId = `${template}:${tier}:${rarity}`;
  const plan = planInventoryGrant([], [{ catalogId, catalogVersion: 'v2', quantity: 1, origin: 'expedition' }], CATALOG_V2, RULES_V4);
  expect(plan.retained).toHaveLength(1);
  return { id: 'weapon', ownerId: 'gladiator', reservation: null, ...plan.retained[0] };
}

describe('upper PvE two-handed weapon progression', () => {
  it.each(stages)('grants stronger %s damage and adds the PvE Forge increment', (template, tier, _old, damage, intervalMs, weight, forgeStep) => {
    const common = grantWeapon(template, tier, 'common');
    expect(common.stats).toMatchObject({ damage, intervalMs, weight });
    expect(forgedDamage({ ...common, upgrade: 3 }, RULES_V4)).toBe(damage + 3 * forgeStep);

    const uncommon = grantWeapon(template, tier, 'uncommon');
    expect(forgedDamage({ ...uncommon, upgrade: 1 }, RULES_V4))
      .toBe((Math.round(damage * 115) + 100 * forgeStep) / 100);
  });

  it('shows real weapon growth from Ridgewire to Horizon for the same rarity and Forge upgrade', () => {
    for (const rarity of ['common', 'uncommon', 'rare'] as const) {
      const ridgewire = { ...grantWeapon('ridgewire-bow', 25, rarity), upgrade: 1 };
      const horizon = { ...grantWeapon('horizon-bow', 30, rarity), upgrade: 1 };
      expect(horizon.stats.intervalMs).toBe(ridgewire.stats.intervalMs);
      expect(forgedDamage(horizon, RULES_V4)).toBeGreaterThan(forgedDamage(ridgewire, RULES_V4));
    }
  });

  it.each(stages)('retains the original %s league index contribution and Arena profile', (template, tier, original, _damage, intervalMs) => {
    for (const [rarity, factor] of [['common', 100], ['uncommon', 115], ['rare', 130]] as const) {
      const weapon = { ...grantWeapon(template, tier, rarity), upgrade: 1 };
      const archived = { ...weapon, stats: { ...weapon.stats, damage: original * factor / 100 } };
      expect(historicalGearScore([weapon], 0)).toBe(Math.floor(4 * original * factor * 1000 / intervalMs) / 100);
      expect(historicalGearScore([weapon], 0)).toBe(historicalGearScore([archived], 0));
      // The v4 Arena spear is 21 damage since 2.0.3 (Avi, 2026-12-11: "Strength per second"); the bow keeps 13.
      const expectedArenaDamage = (template.endsWith('bow') ? 13 : 21) * factor / 100 + 3;
      expect(arenaWeaponProfile(weapon, RULES_V4)).toEqual(arenaWeaponProfile(archived, RULES_V4));
      expect(arenaWeaponProfile(weapon, RULES_V4).damage).toBeCloseTo(expectedArenaDamage, 8);
    }
  });

  it('keeps the rolled damage on an owned bow and adds the new Forge amount', () => {
    const horizon = grantWeapon('horizon-bow', 30, 'common');
    const owned = { ...horizon, stats: { ...horizon.stats, damage: 29 }, upgrade: 1 };
    expect(forgedDamage(owned, RULES_V4)).toBe(36);
    expect(forgedDamage({ ...grantWeapon('sunbreak-blade', 30, 'common'), upgrade: 1 }, RULES_V4)).toBe(36);
  });

  it.each([
    ['siltgate-cistern', 15], ['ashvault-foundry', 28], ['skychain-bastion', 33],
  ] as const)('keeps %s skirmisher hire damage for standard and challenge', (site, previousDamage) => {
    const dungeon = PVE_DUNGEONS[site];
    expect(hiredFighter(dungeon, 'skirmisher', RULES_V4).weaponDamage).toBe(previousDamage);
    expect(hiredFighter(dungeon, 'skirmisher', RULES_V4, [], 'challenge', 'pve-v1').weaponDamage).toBe(previousDamage);
  });
});
