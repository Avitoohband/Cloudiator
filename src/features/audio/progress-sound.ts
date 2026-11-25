import type { ActivitySummary, CreditedRewards } from '@contracts/events';
import { applyXp } from '@domain/inventory';

type ProgressEffect = 'potion' | 'reward' | 'level-up';

export type PresentedActivity = { activityId: string; settledAtMs: number; levelAfter: number | null; earnedReward: boolean };

export function creditedLevel(before: { level: number; xp: number } | null, xpAward: number): number | null {
  if (!before || !(xpAward > 0)) return null;
  try {
    const { level } = applyXp(before.level, before.xp, xpAward);
    return level > before.level ? level : null;
  } catch { return null; }
}

export function hasActivityReward(reward: CreditedRewards): boolean {
  return reward.money > 0 || reward.renown > 0 || reward.xp > 0 || reward.attributePoints > 0 || reward.items.length > 0 || reward.overflowMoney > 0;
}

export function presentedActivity(summary: ActivitySummary, levelAfter: number | null = null): PresentedActivity {
  return { activityId: summary.activityId, settledAtMs: summary.settledAtMs, levelAfter, earnedReward: hasActivityReward(summary.rewards) };
}

/** Bounded session history shared by the different presentations of a private owner result. */
export function createProgressSound(emit: (effect: ProgressEffect) => void, historyLimit = 256) {
  let owner: { id: string; highestLevel: number; announcedLevel: number; startedAtMs: number | null } | null = null;
  const heard = new Set<string>();
  const remember = (id: string, kind: string, key: string | number): boolean => {
    const scoped = JSON.stringify([id, kind, key]);
    if (heard.has(scoped)) return false;
    heard.add(scoped);
    if (heard.size > historyLimit) heard.delete(heard.values().next().value!);
    return true;
  };

  return {
    setOwner(id: string | null, level: number, nowMs: number | null) {
      if (id === null) owner = null;
      else if (owner?.id !== id) owner = { id, highestLevel: level, announcedLevel: 0, startedAtMs: nowMs };
      else owner.startedAtMs ??= nowMs;
    },
    presentLevel(id: string, level: number) {
      if (owner?.id !== id || level <= owner.highestLevel) return;
      owner.highestLevel = level;
      owner.announcedLevel = level;
      if (remember(id, 'level', level)) emit('level-up');
    },
    confirmPotion(id: string, operationId: string) {
      if (owner?.id === id && remember(id, 'potion', operationId)) emit('potion');
    },
    confirmDaily(id: string, nextDayAtMs: number) {
      if (owner?.id === id && remember(id, 'daily', nextDayAtMs)) emit('reward');
    },
    presentActivities(id: string, activities: readonly PresentedActivity[], seenThroughMs: number,
      away?: { levelBefore: number | null; level: number }) {
      if (owner?.id !== id) return;
      // An away summary already filtered its results by its device and server visit markers.
      const after = away ? seenThroughMs : Math.max(seenThroughMs, owner.startedAtMs ?? Infinity);
      const fresh = activities.filter(item => item.settledAtMs > after && remember(id, 'activity', item.activityId));
      if (fresh.length === 0) return;
      const awayRaised = away && away.levelBefore !== null && away.level > away.levelBefore;
      const reached = awayRaised ? away.level : Math.max(0, ...fresh.map(item => item.levelAfter ?? 0));
      if ((reached > owner.highestLevel || awayRaised) && reached > owner.announcedLevel) {
        owner.highestLevel = Math.max(owner.highestLevel, reached);
        owner.announcedLevel = reached;
        if (remember(id, 'level', reached)) emit('level-up');
      } else if (!awayRaised && fresh.some(item => item.earnedReward && item.levelAfter === null)) emit('reward');
    },
  };
}
