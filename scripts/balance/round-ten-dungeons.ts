import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import type { DungeonScenario } from './round-four-dungeons.ts';
import { ARMOR_DUNGEONS } from './round-seven-dungeons.ts';
import { ROUND9_BASE_HELPERS, measureRound9Scenario } from './round-nine-dungeons.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
function boss(id: Dungeon['id'], armorSource: 'all-entry-seats' | 'human-entry-seats') {
  const recipe = ARMOR_DUNGEONS[id];
  return { armorSource, armorHealth: recipe.armorHealth, damage: recipe.damage, intervalMs: 1300,
    armorCapPerSeat: 35, healthStep: 5, minimumHealth: 5 * Math.ceil(CATALOG_V1.dungeons[id].major.maxHp / 5) };
}
// Approved by Avi,2026-11-17: Best per dungeon. These are final simulation overrides, not live rules.
export const ROUND10_DUNGEONS = {
  'wolf-den': { variant: 'M1', helper: { ...ROUND9_BASE_HELPERS['wolf-den'], kit: 'human-median' }, boss: boss('wolf-den', 'all-entry-seats') },
  'raider-stronghold': { variant: 'M1', helper: { ...ROUND9_BASE_HELPERS['raider-stronghold'], kit: 'human-median' }, boss: boss('raider-stronghold', 'all-entry-seats') },
  'troll-hall': { variant: 'M2', helper: { ...ROUND9_BASE_HELPERS['troll-hall'] }, boss: boss('troll-hall', 'human-entry-seats') },
} as const;
export function measureFinalDungeonScenario(dungeon: Dungeon, scenario: DungeonScenario, fights: number) {
  return measureRound9Scenario(dungeon, scenario, ROUND10_DUNGEONS[dungeon.id].variant, fights);
}
