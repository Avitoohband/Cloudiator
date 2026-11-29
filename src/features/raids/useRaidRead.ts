'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RaidOwnerRead } from '@contracts/raids';
import type { GameGateway } from '../../lib/api/gateway';

export function useRaidRead(owner: string | null, load: GameGateway['raids'], slot: number | null, showing: boolean) {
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
  return { read: kept?.owner === owner ? kept?.data ?? null : null,
    failed: kept?.owner === owner && kept.failed, refresh };
}

export type RaidReadState = ReturnType<typeof useRaidRead>;
