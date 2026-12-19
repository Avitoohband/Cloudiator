// 2.0.4 part 3 (design Decision 3, panel 2; Avi, 19 Dec: "in the overview of my gladiaotr add a button to find my gladiator, and if he\she is
// out of camp, jump to expedition\raid\dungeon"): what Overview's Find my gladiator does. In the camp it finds the gladiator (the camera's
// Find, `find-character`); away it opens the live view of where it is, as ▶ Watch does, labelled by the place ("Watch: Siltgate"); otherwise
// it is disabled with a short reason beside it. An Arena bout is fought in the camp, so it is the find case.
import type { OwnerState } from '@contracts/reads';
import type { SceneView } from '../shell/scene-url';
import { liveActivityScene } from './activity-status';

export type FindTarget = { kind: 'find' } | { kind: 'watch'; label: string; view: SceneView } | { kind: 'none'; reason: string };

/**
 * What the shell knows of where the gladiator is: drawn in the camp (the scene's roster), why the camera cannot find anyone yet
 * (`campViewReason`), the raid running now, and the place's name (the world actor's destination, or the raid's).
 */
export type FindContext = { inCamp: boolean; cameraReason: string | null; raidActivityId: string | null; place: string | null };

/** The first that applies: in the camp; a running trip; a live raid; the camp view's reason; resting at home; on the way back. */
export function findTarget({ inCamp, cameraReason, raidActivityId, place, activity, nowMs, resting }: FindContext & {
  activity: OwnerState['currentActivity']; nowMs: number; resting: boolean;
}): FindTarget {
  if (inCamp) return { kind: 'find' };
  const label = place ? `Watch: ${place}` : 'Watch live';
  const live = liveActivityScene(activity, nowMs);
  if (live) return { kind: 'watch', label, view: live };
  if (raidActivityId) return { kind: 'watch', label, view: { kind: 'raid', activityId: raidActivityId } };
  if (cameraReason) return { kind: 'none', reason: cameraReason };
  if (resting) return { kind: 'none', reason: 'Resting at home.' };
  return { kind: 'none', reason: 'On the way back. Try again in a minute.' };
}
