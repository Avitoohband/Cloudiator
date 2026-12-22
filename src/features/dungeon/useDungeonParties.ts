'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DungeonPartiesRead } from '@contracts/parties';
import type { GameGateway } from '../../lib/api/gateway';

/** Which party a read holds, and at which version ('' for none): it changes with every join, leave, invite and cancel. */
export const partyMark = (read: DungeonPartiesRead): string => read.party ? `${read.party.id}:${read.party.version}` : '';

/** Inbox and Schedule use the same private read. A refresh after a write supersedes any earlier poll. */
export function useDungeonParties(owner: string | null, load: GameGateway['dungeonParties'], showing: boolean, slot: number | null) {
  const [kept, setKept] = useState<{ owner: string; read: DungeonPartiesRead } | null>(null);
  const identity = useRef(owner);
  identity.current = owner;
  const ticket = useRef(0);
  const pending = useRef<Promise<DungeonPartiesRead | null> | null>(null);
  const refresh = useCallback((force = true) => {
    if (!owner || !load) return Promise.resolve(null);
    if (!force && pending.current) return pending.current;
    const request = ++ticket.current;
    const flight = load().then(read => {
      if (identity.current !== owner || ticket.current !== request) return null;
      setKept({ owner, read });
      return read;
    }, () => null).finally(() => {
      if (ticket.current === request) pending.current = null;
    });
    pending.current = flight;
    return flight;
  }, [owner, load]);

  useEffect(() => {
    if (!owner || !load) return;
    const poll = () => { if (!document.hidden) void refresh(false); };
    poll();
    const timer = window.setInterval(poll, showing ? 8_000 : 30_000);
    document.addEventListener('visibilitychange', poll);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [owner, load, showing, refresh]);

  useEffect(() => {
    if (owner && load && slot !== null) void refresh();
  }, [owner, load, slot, refresh]);

  useEffect(() => () => { ticket.current++; pending.current = null; }, [owner, load]);
  return { read: owner && kept?.owner === owner ? kept.read : null, refresh };
}
