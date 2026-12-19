import type { LegacyExpeditionId } from '../../supabase/functions/_shared/contracts/commands.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, BuildSnapshot, Rules } from '../../supabase/functions/_shared/domain/types.ts';
import { baseFiveBuild } from './domain';

/**
 * A strong level 10 player wins all three encounters of any legacy expedition, so the plan holds every encounter. Prepared
 * under `rules` (the build stamped with its version, its stats derived under it). Shared by the map-creature test and the
 * schedule cards' pinned trip foes (2.0.4 part 3).
 */
export function strongTripSnapshot(expeditionId: LegacyExpeditionId, rules: Rules = RULES_V1): ActivitySnapshot {
  const build: BuildSnapshot = { ...baseFiveBuild, rulesVersion: rules.version,
    allocations: { strength: 300, agility: 5, vitality: 100, endurance: 5, precision: 5 } };
  return { activityId: 'ae449160-81a3-4057-a05f-ce6ba3a43e23', gladiatorId: '0d5f8471-d919-428f-9ab7-058c95821757',
    slotIndex: 300, rulesVersion: rules.version, cutoffMs: 300 * 4_800_000, choice: { kind: 'expedition', expeditionId }, scheduleVersion: 1,
    build, derived: deriveStats(build, rules), costs: rules.activityStamina, trainingPoints: 1,
    starting: { stamina: { current: 100, maximum: 100 }, level: 10, xp: 0, earnedPoints: 200, unspentPoints: 0,
      league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false } };
}
