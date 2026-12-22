'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ScheduleRotationsRead } from '@contracts/rotations';

type RotationReader = () => Promise<ScheduleRotationsRead>;

export function useRotations(owner: string | null, read: RotationReader | undefined, slot: number | null, publishedSlot: number | null,
  scheduleVersion: number | undefined, rotationVersion: number | undefined, level: number | undefined, open: boolean) {
  const scope = useMemo(() => ({ issued: 0, confirmed: 0, minimumVersion: 0, value: null as ScheduleRotationsRead | null }), [owner, read]);
  const mounted = useRef<typeof scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; value: ScheduleRotationsRead } | null>(null);
  /** The scope whose first read has finished (answered or failed). */
  const [tried, setTried] = useState<typeof scope | null>(null);

  useLayoutEffect(() => {
    mounted.current = scope;
    return () => { if (mounted.current === scope) mounted.current = null; };
  }, [scope]);

  const refresh = useCallback(async (minimumVersion = 0) => {
    if (!owner || !read || mounted.current !== scope) return null;
    scope.minimumVersion = Math.max(minimumVersion, scope.minimumVersion);
    const request = ++scope.issued;
    const value = await read().catch(() => null);
    if (mounted.current !== scope) return null;
    setTried(scope);
    const prior = scope.value;
    if (value && value.version >= scope.minimumVersion && (!prior ||
      value.version >= prior.version && value.dayIndex >= prior.dayIndex &&
      (value.version > prior.version || value.dayIndex > prior.dayIndex || request > scope.confirmed))) {
      scope.value = value;
      scope.confirmed = Math.max(scope.confirmed, request);
      setSnapshot({ scope, value });
    }
    return scope.value && scope.value.version >= scope.minimumVersion ? scope.value : null;
  }, [owner, read, scope]);

  useEffect(() => { void refresh(rotationVersion); }, [refresh, slot, publishedSlot, scheduleVersion, rotationVersion, level, open]);

  const value = snapshot?.scope === scope ? snapshot.value : null;
  // No calendar for this player (no owner or reader), or a read that has finished, is settled; only a first read still on its way is not.
  const settled = !owner || !read || tried === scope;
  return { read: value, refresh, settled };
}
