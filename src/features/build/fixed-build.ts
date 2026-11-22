// A build's class and attribute points are fixed once it is the current build (Avi, 2026-10-28; respec and class changes come back
// later as paid options). The server refuses a class change or an attribute below the CURRENT build's value as `invalid`
// (`lockedChange`), so every command the client builds from a saved build starts from this: the current class and no attribute
// below the current build's. Only a build queued before the release can differ (a class change or a respec); its old change is
// dropped the next time the player changes the build or the gear. The Build form and the gear view both use it.
// 2.0 balance (plan decision D7): a pending build that uses the gladiator's one free attribute reset (`freeReset`) may hold points below
// the current build's; its floor is zero, so its points are kept as they are (the class is still the current one).
import type { Attributes, ClassId } from '@contracts/commands';
import type { BuildView, OwnerState } from '@contracts/reads';
import type { BuildInput } from '@domain/types';
import { pointsLeft } from '../character/creation-points';

const ATTRIBUTES = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;

/**
 * The class and the attribute points a change based on `build` starts from, given the `current` (active) build. With `freeReset` (the
 * build is a pending free-reset build) its points stay as they are, lower ones included.
 */
export function fixedClassAndPoints(build: BuildView, current: BuildView, freeReset = false): { classId: ClassId; allocations: Attributes } {
  return {
    classId: current.classId,
    allocations: Object.fromEntries(ATTRIBUTES.map(key => [key, freeReset ? build.allocations[key] : Math.max(build.allocations[key], current.allocations[key])])) as Attributes,
  };
}

/** Whether the pending build uses the free attribute reset: a change based on it keeps its points and sends `freeReset` (ruling R12). */
export const pendingFreeReset = (owner: { pendingBuild: Pick<NonNullable<OwnerState['pendingBuild']>, 'freeReset'> | null }): boolean =>
  owner.pendingBuild?.freeReset === true;

/**
 * What fixes a draft, as a string: the current build's class and attribute points. Compare it, never the build object: every owner
 * read brings a new one, and `private.apply_pending_build` moves the current build without moving the build version.
 */
export const fixedKey = (current: BuildView): string => JSON.stringify([current.classId, ...ATTRIBUTES.map(key => current.allocations[key])]);

/**
 * A draft after the current build moved under it (the boundary applied a pending build while the form was open): the new current
 * class, and no attribute below the new current build's. The rest of the draft (stance, gear, points above the floor) is kept, so
 * an unsent edit is not lost. A draft already at the floor comes back the same in content.
 */
export function refloored(draft: BuildInput, current: BuildView): BuildInput {
  const { classId, allocations } = fixedClassAndPoints({ ...current, allocations: draft.allocation }, current);
  return { ...draft, classId, allocation: allocations };
}

/**
 * The points a player has to spend (Patch 1.9.2, "N points to spend" in My gladiator's Attributes and stats): what the build planner opens
 * with as left, the points earned less those its draft holds (the pending build's, else the current build's, at the fixed floor; a pending
 * free-reset build's as they are). A pending build that spends them leaves none, though the server's unspent count only follows at the
 * boundary that applies it.
 */
export function pointsToSpend(owner: { currentBuild: BuildView; pendingBuild: Pick<NonNullable<OwnerState['pendingBuild']>, 'build' | 'freeReset'> | null;
  progression: Pick<OwnerState['progression'], 'earnedAttributePoints'> }): number {
  const { allocations } = fixedClassAndPoints(owner.pendingBuild?.build ?? owner.currentBuild, owner.currentBuild, pendingFreeReset(owner));
  return pointsLeft(allocations, owner.progression.earnedAttributePoints);
}

const NAMES: Record<keyof Attributes, string> = { strength: 'Strength', agility: 'Agility', vitality: 'Vitality', endurance: 'Endurance', precision: 'Precision' };

/**
 * 2.0 balance (the approved mockup): the free reset's status line, the points a draft holds below the current build's, attribute by
 * attribute in the planner's order: "4 points taken back: 2 from Agility, 2 from Precision." '' when none is below.
 */
export function takenBackNote(current: Attributes, draft: Attributes): string {
  const taken = ATTRIBUTES.map(key => [key, current[key] - draft[key]] as const).filter(([, points]) => points > 0);
  const total = taken.reduce((sum, [, points]) => sum + points, 0);
  if (total === 0) return '';
  return `${total} ${total === 1 ? 'point' : 'points'} taken back: ${taken.map(([key, points]) => `${points} from ${NAMES[key]}`).join(', ')}.`;
}
