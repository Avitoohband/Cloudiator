// 2.0.4 dyes on DOM screens: the time a portrait (or a replay) judges its looks' dyes at. It stays put between dye ends and moves
// when the next running dye ends (at most an hour later, `dyeWait`), so a screen stops drawing a dye at its `endsAtMs`; a new set
// of dyes reads the time again.
import { useEffect, useState } from 'react';
import type { WornExtras } from '@contracts/reads';
import { dyeWait, nextDyeEndMs } from '../../game/dye-looks';
import { serverClockSynced, serverNowMs, subscribeServerClock } from '../../game/server-clock';

/** What the hook keeps: the dye ends it was made for, the time it judges at, and whether that time came from the synced server clock. */
export type DyeClockState = { ends: string; nowMs: number; synced: boolean };

export const dyeClockNow = (ends: string): DyeClockState => ({ ends, nowMs: serverNowMs(), synced: serverClockSynced() });

/**
 * A time read from the device clock before the server time was known is read again once the shared clock is synced (once; the same
 * state comes back when it was already judged on server time, or the clock is still unsynced). Used at render and in the effect, so a
 * sync that lands between the first render and its effect is not missed.
 */
export function dyeClockAfterSync(state: DyeClockState): DyeClockState {
  return state.synced || !serverClockSynced() ? state : { ends: state.ends, nowMs: serverNowMs(), synced: true };
}

export function useDyeClock(looks: readonly (WornExtras | null | undefined)[]): number {
  const ends = looks.map(look => `${look?.armorDye?.endsAtMs ?? ''}/${look?.weaponDye?.endsAtMs ?? ''}`).join(',');
  const [clock, setClock] = useState(() => dyeClockNow(ends));
  const current = clock.ends !== ends ? dyeClockNow(ends) : dyeClockAfterSync(clock);
  if (current !== clock) setClock(current);
  const nowMs = current.nowMs, synced = current.synced;
  // 2.0.4: before the server time is known the device clock stands in; judge again once the shared clock syncs.
  useEffect(() => {
    if (synced) return;
    const off = subscribeServerClock(() => { if (serverClockSynced()) { off(); setClock(held => dyeClockAfterSync(held)); } });
    setClock(held => dyeClockAfterSync(held)); // synced between the render and this effect
    return off;
  }, [synced]);
  const next = nextDyeEndMs(looks.map(look => look ?? undefined), nowMs);
  useEffect(() => {
    const wait = dyeWait(next, serverNowMs());
    if (wait === null) return;
    const timer = setTimeout(() => setClock(held => dyeClockNow(held.ends)), wait);
    return () => clearTimeout(timer);
  }, [next, nowMs]);
  return nowMs;
}
