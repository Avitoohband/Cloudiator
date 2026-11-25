'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ActivitySummary } from '@contracts/events';
import type { OwnerState } from '@contracts/reads';
import type { DisplayClock } from '../../game/display-clock';
import { createProgressSound, creditedLevel, presentedActivity } from './progress-sound';
import { playSound } from './sound';

export const progressSound = createProgressSound(playSound);

/** Register the owner before the presentation effects in the current view run. */
export function useSoundOwner(owner: OwnerState | null, clock: DisplayClock, clockReady: boolean) {
  const id = owner?.gladiatorId ?? null;
  const level = owner?.progression.level ?? 0;
  useLayoutEffect(() => {
    progressSound.setOwner(id, level, clockReady ? clock.now() : null);
  }, [id, level, clock, clockReady]);
}

export function usePresentOwnerLevel(owner: OwnerState | null) {
  const id = owner?.gladiatorId;
  const level = owner?.progression.level;
  useEffect(() => {
    if (id !== undefined && level !== undefined) progressSound.presentLevel(id, level);
  }, [id, level]);
}

type LiveOwner = Pick<OwnerState, 'gladiatorId'> & Partial<Pick<OwnerState, 'progression' | 'currentActivity'>>;

/** Only a live activity this view followed to settlement can present its credited reward here. */
export function useLiveRewardSound(owner: LiveOwner | null, activityId: string, unsettled: boolean, summary: ActivitySummary | null) {
  const following = useRef<{ key: string; before: LiveOwner['progression'] | null } | null>(null);
  const ownerId = owner?.gladiatorId;
  const isCurrent = owner?.currentActivity?.id === activityId && owner.currentActivity.status !== 'completed';
  const progression = owner?.progression ?? null;
  useEffect(() => {
    if (!ownerId) { following.current = null; return; }
    const key = JSON.stringify([ownerId, activityId]);
    if (unsettled && !summary && following.current?.key !== key) {
      following.current = { key, before: isCurrent ? progression : null };
    }
    if (summary && summary.activityId === activityId && following.current?.key === key) {
      const level = creditedLevel(following.current.before ?? null, summary.rewards.xp);
      progressSound.presentActivities(ownerId, [presentedActivity(summary, level)], 0);
    }
  }, [ownerId, activityId, unsettled, summary, isCurrent, progression]);
}
