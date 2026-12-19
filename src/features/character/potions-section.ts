// 2.0.3 Potions place (approved mockup 2026-12-11, `logs/potions-place-20261211/`): the words and the build command of My gladiator's
// Potions section. Pure, so the section only lays them out.
import type { GameCommand, Phase } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { HEALTH_POTION_SHARES, STAMINA_POTION, healthPotionBelowOf, type HealthPotionBelow } from '@domain/potions';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT } from '../../lib/api/command-attempt';
import { fixedClassAndPoints } from '../build/fixed-build';
import { targetPriorityOf } from '../build/target-priority';
import type { PartVerdict } from '../schedule/rest-stamina';
import type { PlannedKind } from '../schedule/stamina-text';

const KIND: Record<PlannedKind, string> = { training: 'Training', expedition: 'Expedition', arena: 'Arena', dungeon: 'Dungeon', deep: 'The Deep' };
const COUNT = ['', 'one', 'two'] as const;
const ATTRIBUTES = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;

/**
 * The line under the switch while it is on: why no potion can be drunk (none held, or the game day's two drunk, with the next game day's
 * time when it can be shown), else what the next activity does when it is known to drink, else what the switch does.
 */
export function autoStateLine({ units, drunkToday, next, nextGameDay }: {
  units: number; drunkToday: number; next: { phase: Phase; kind: PlannedKind; verdict: PartVerdict } | null; nextGameDay: string;
}): { tone: 'ok' | 'warn'; text: string } {
  if (units <= 0) return { tone: 'warn', text: 'You have no stamina potion, so your gladiator rests instead. Buy them from the Healer.' };
  if (drunkToday >= STAMINA_POTION.perGameDay) {
    return { tone: 'warn', text: `${STAMINA_POTION.perGameDay} of ${STAMINA_POTION.perGameDay} drunk this game day: your gladiator rests instead until the next game day${nextGameDay ? `, at ${nextGameDay}` : ''}.` };
  }
  const verdict = next?.verdict;
  if (next && verdict?.kind === 'potion') {
    return { tone: 'ok', text: `On. Your next ${KIND[next.kind]} (${next.phase}) needs ${verdict.needs} and your gladiator will have ${verdict.has}: it drinks ${COUNT[verdict.potions]} first.` };
  }
  return { tone: 'ok', text: 'On. When an activity needs more stamina than your gladiator has, it drinks one first.' };
}

/** Why the switch did not change, as the tournament opt-in says it (a free change); the setting is unchanged. */
export function switchRefusal(code: string): string {
  return code === 'daily-limit' ? DAILY_CHANGES_TEXT : code === 'action-limit' ? ACTION_LIMIT_TEXT
    : code === 'processing' ? 'The world is processing the latest results. Your setting is unchanged; retry shortly.'
      : code === 'unavailable' || code === 'rate-limited' ? 'This change could not be confirmed. Your setting is unchanged; retry to confirm the same request.'
        : `Change rejected: ${code}. Your setting is unchanged.`;
}

/** The help under the health potion setting: what the share does, and that it is the battle plan's own setting. */
export function healthHelp(below: HealthPotionBelow): string {
  return `${below === 0 ? 'Your gladiator never drinks one in a fight.' : `Your gladiator drinks one by itself when its health falls below ${below}%.`}`
    + ' The same setting as the battle plan in Worn equipment › Plan a build; a change there shows here too.';
}

type QueueBuild = Extract<GameCommand, { kind: 'queue-build' }>;
/**
 * The health potion share as a battle plan change: the plan it starts from (the pending build, else the current one), exactly as Plan a build
 * would send it unchanged (its class and points kept at the current build's floor, its target priority when dungeon targeting is on, the free
 * reset when the pending build uses it and a point is below the current build's), with only `healthPotionBelow` changed. Like any battle
 * plan change it counts from the next activity; with class and points unchanged it has no fee.
 */
export function healthShareCommand(owner: Pick<OwnerState, 'currentBuild' | 'pendingBuild' | 'buildVersion' | 'dungeonTargetingAvailable'>,
  below: HealthPotionBelow, operationId: string): QueueBuild {
  const resetOn = owner.pendingBuild?.freeReset === true;
  const base = owner.pendingBuild?.build ?? owner.currentBuild;
  const { classId, allocations } = fixedClassAndPoints(base, owner.currentBuild, resetOn);
  const freeReset = resetOn && ATTRIBUTES.some(key => allocations[key] < owner.currentBuild.allocations[key]);
  return { kind: 'queue-build', operationId, expectedVersion: owner.buildVersion, classId, stance: base.stance, allocation: structuredClone(allocations),
    equipment: { ...base.equipment }, healthPotionBelow: below,
    ...(owner.dungeonTargetingAvailable === true ? { targetPriority: targetPriorityOf(base, targetPriorityOf(owner.currentBuild)) } : {}),
    ...(freeReset ? { freeReset: true as const } : {}) };
}

/** The share the battle plan holds now: the pending build's, else the current one's. */
export const healthShareOf = (owner: Pick<OwnerState, 'currentBuild' | 'pendingBuild'>): HealthPotionBelow =>
  healthPotionBelowOf(owner.pendingBuild?.build ?? owner.currentBuild);

/**
 * The share the health switch sends when turned on: the plan's own share when it is not zero, else the last one chosen in this view (kept
 * while the switch was off), else 40 (the middle share if 40 is not offered).
 */
export function healthShareToTurnOn(planShare: HealthPotionBelow, lastChosen: HealthPotionBelow | null): HealthPotionBelow {
  if (planShare !== 0) return planShare;
  if (lastChosen !== null && lastChosen !== 0) return lastChosen;
  const offered = HEALTH_POTION_SHARES.filter(below => below !== 0);
  return offered.includes(40) ? 40 : offered[Math.floor(offered.length / 2)];
}
