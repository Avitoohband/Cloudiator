import type { NewDungeonId } from '../contracts/commands.ts';
import { freezeDomain, type Rules } from './types.ts';

type Stage = 1 | 2 | 3 | 4;
type EncounterTuning = readonly [retainedArmorBasisPoints: number, healthOffsetBasisPoints: number];
type DungeonTuning = readonly [EncounterTuning, EncounterTuning, EncounterTuning, EncounterTuning];

// Frozen numeric inputs for upper dungeons with pve-v1. Legacy and unprofiled plans use the original monsters.
const tuning = freezeDomain({
  'siltgate-cistern': [[1_000, 0], [1_000, -75], [1_000, -150], [1_000, 0]],
  'ashvault-foundry': [[1_000, -150], [1_000, -150], [1_000, -150], [1_000, 0]],
  'skychain-bastion': [[500, -150], [0, 0], [500, -150], [0, 50]],
} as const satisfies Record<NewDungeonId, DungeonTuning>);

export function upperDungeonEncounterStats(dungeonId: NewDungeonId, stage: Stage,
  armor: number, maxHp: number, rules: Rules): { armor: number; maxHp: number } {
  const [armorBasisPoints, healthOffset] = tuning[dungeonId][stage - 1];
  const adjustedArmor = Math.round(armor * armorBasisPoints / 100) / 100;
  const mitigation = (value: number) => Math.min(rules.combat.maximumArmorReduction, value * rules.combat.armorReductionPerPoint);
  const physicalHealth = maxHp * (1 - mitigation(adjustedArmor)) / (1 - mitigation(armor));
  const adjustedHealth = Math.round(physicalHealth * (1 + healthOffset / 10_000));
  return { armor: adjustedArmor, maxHp: adjustedHealth };
}
