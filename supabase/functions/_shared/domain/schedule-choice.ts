import type { ActivityChoice, Phase } from '../contracts/commands.ts';
import type { Rules } from './types.ts';
import { RULES_V1 } from './rules-v1.ts';
import { hasV2Economy, isRulesV4 } from './rules.ts';
import { CATALOG_V2, isNewDungeonId, isNewExpeditionId } from './catalog-v2.ts';

/** Exact, catalog-known choice for a saved schedule. Dated bookings have their own wire shape. */
export function scheduledChoiceShape(value: unknown): value is ActivityChoice {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('kind' in value) || !Object.hasOwn(value, 'kind')) return false;
  const count = Object.keys(value).length;
  if (value.kind === 'training' || value.kind === 'rest' || value.kind === 'arena') return count === 1;
  if (value.kind === 'expedition') {
    return count === 2 && 'expeditionId' in value && Object.hasOwn(value, 'expeditionId')
      && typeof value.expeditionId === 'string' && Object.hasOwn(CATALOG_V2.expeditions, value.expeditionId);
  }
  if (value.kind !== 'dungeon' || !('dungeonId' in value) || !Object.hasOwn(value, 'dungeonId')
    || typeof value.dungeonId !== 'string' || !Object.hasOwn(CATALOG_V2.dungeons, value.dungeonId)) return false;
  const hasMode = 'dungeonMode' in value;
  const hasDifficulty = 'difficulty' in value;
  return count === 2 + Number(hasMode) + Number(hasDifficulty)
    && (!hasMode || Object.hasOwn(value, 'dungeonMode')
      && (value.dungeonMode === 'standard' || value.dungeonMode === 'challenge' && isNewDungeonId(value.dungeonId)))
    && (!hasDifficulty || Object.hasOwn(value, 'difficulty') && value.difficulty === 'hard');
}

/**
 * Whether a choice may be scheduled in a phase. Arena uses the retained Arena phases, and dungeons open only in v2's
 * dungeon phases. Pure, so Edge and the schedule panel can share the rule; SQL restates it in planning_command.
 */
export function choiceAllowedInPhase(phase: Phase, choice: ActivityChoice, rules: Rules = RULES_V1): boolean {
  if (choice.kind === 'arena') return rules.schedule.arenaPhases.some(allowed => allowed === phase);
  if (choice.kind === 'deep') return false; // A dated Deep booking is a separate command, outside the repeating schedule.
  if (choice.kind === 'expedition' && isNewExpeditionId(choice.expeditionId)) return isRulesV4(rules);
  if (choice.kind === 'dungeon') {
    const modern = isNewDungeonId(choice.dungeonId);
    return ((!modern && choice.difficulty === undefined) || isRulesV4(rules)) && (choice.dungeonMode !== 'challenge' || modern)
      && hasV2Economy(rules) && rules.schedule.dungeonPhases.some(allowed => allowed === phase);
  }
  return true;
}
