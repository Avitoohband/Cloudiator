'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DisplayClock } from '../../game/display-clock';
import type { CrossoverRead } from '../../lib/api/crossovers';
import type { GameGateway } from '../../lib/api/gateway';

type Snapshot = { key: string; read: CrossoverRead | null; failed: boolean };

export function useCrossovers(scope: string | null, load: GameGateway['crossovers'], clock: DisplayClock, invalidation: string, messageId?: number) {
  const key = scope ? JSON.stringify([scope, messageId]) : null;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const active = useRef({ key, load, serial: 0 });
  if (active.current.key !== key || active.current.load !== load) active.current = { key, load, serial: 0 };
  const refresh = useCallback(async () => {
    const current = active.current;
    if (!key || !load || current.key !== key || current.load !== load) return null;
    const ticket = ++current.serial;
    try {
      const read = await load(messageId === undefined ? undefined : { messageId });
      if (active.current !== current || current.serial !== ticket) return null;
      setSnapshot(previous => {
        const oldEvent = previous?.key === key ? previous.read?.event : null;
        const event = read.event;
        const settled = event && oldEvent?.id === event.id && oldEvent.phase === 'ended' && event.phase !== 'ended'
          ? { ...read, event: { ...event, phase: 'ended' as const, checkoutOpen: false } } : read;
        return { key, read: settled, failed: false };
      });
      return read;
    } catch {
      if (active.current === current && current.serial === ticket) {
        setSnapshot(previous => ({ key, read: previous?.key === key ? previous.read : null, failed: true }));
      }
      return null;
    }
  }, [key, load, messageId]);

  const shown = snapshot?.key === key ? snapshot : null;
  const event = shown?.read?.event;
  const boundary = event?.phase === 'announced' ? event.startMs : event?.phase === 'active' ? event.endMs : null;
  useEffect(() => { void refresh(); }, [refresh, invalidation]);
  useEffect(() => {
    if (!key || !load) return;
    const resume = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('pageshow', resume); document.removeEventListener('visibilitychange', resume); };
  }, [key, load, refresh]);
  useEffect(() => {
    if (boundary === null || !shown?.read) return;
    const now = Math.max(shown.read.serverNowMs, clock.synced() ? clock.now() : 0);
    const wait = Math.max(1000, boundary - now), timerLimit = 2_147_483_647;
    const id = window.setTimeout(() => {
      // Close admission on the known deadline while its fresh read is in flight.
      if (wait <= timerLimit) setSnapshot(previous => previous?.key === key && previous.read?.event?.endMs === boundary
        ? { ...previous, read: { ...previous.read, event: { ...previous.read.event, phase: 'ended', checkoutOpen: false } } } : previous);
      void refresh();
    }, Math.min(timerLimit, wait));
    return () => window.clearTimeout(id);
  }, [boundary, clock, key, refresh, shown]);

  return { read: shown?.read ?? null, failed: shown?.failed ?? false, refresh };
}
