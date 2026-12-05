'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RaidOwnerRead } from '@contracts/raids';
import type { GameGateway } from '../../lib/api/gateway';

/**
 * Reads the owner's raids, every 30 s while `showing`. With `prefetch` (the camp's Save Prince Tavin bar, film fix
 * 2026-12-05) it also reads once per slot while nothing shows them, so the camp knows the quest step.
 */
export function useRaidRead(owner: string | null, load: GameGateway['raids'], slot: number | null, showing: boolean, prefetch = false) {
  const [kept, setKept] = useState<{ owner: string; data: RaidOwnerRead | null; failed: boolean } | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!owner || !load) return null;
    const ticket = ++generation.current;
    try {
      const data = await load();
      if (generation.current !== ticket) return null;
      setKept({ owner, data, failed: false });
      return data;
    } catch {
      if (generation.current === ticket) setKept(current => current?.owner === owner ? { ...current, failed: true } : { owner, data: null, failed: true });
      return null;
    }
  }, [owner, load]);
  useEffect(() => {
    if (!owner || !load || !showing) return;
    void refresh();
    const poll = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(poll, 30_000);
    document.addEventListener('visibilitychange', poll);
    return () => { generation.current++; clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [owner, load, slot, showing, refresh]);
  useEffect(() => {
    if (!owner || !load || showing || !prefetch) return;
    void refresh();
    return () => { generation.current++; };
  }, [owner, load, slot, showing, prefetch, refresh]);
  return { read: kept?.owner === owner ? kept?.data ?? null : null,
    failed: kept?.owner === owner && kept.failed, refresh };
}

export type RaidReadState = ReturnType<typeof useRaidRead>;
