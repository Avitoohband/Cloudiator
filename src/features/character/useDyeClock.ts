// 2.0.4 dyes on DOM screens: the time a portrait (or a replay) judges its looks' dyes at. It stays put between dye ends and moves
// when the next running dye ends (at most an hour later, `dyeWait`), so a screen stops drawing a dye at its `endsAtMs`; a new set
// of dyes reads the time again.
import { useEffect, useState } from 'react';
import type { WornExtras } from '@contracts/reads';
import { dyeWait, nextDyeEndMs } from '../../game/dye-looks';
import { serverClockSynced, serverNowMs, subscribeServerClock } from '../../game/server-clock';

export function useDyeClock(looks: readonly (WornExtras | null | undefined)[]): number {
  const ends = looks.map(look => `${look?.armorDye?.endsAtMs ?? ''}/${look?.weaponDye?.endsAtMs ?? ''}`).join(',');
  const [clock, setClock] = useState(() => ({ ends, nowMs: serverNowMs() }));
  let nowMs = clock.nowMs;
  if (clock.ends !== ends) {
    nowMs = serverNowMs();
    setClock({ ends, nowMs });
  }
  // 2.0.4: before the server time is known the device clock stands in; judge again once the shared clock syncs.
  useEffect(() => {
    if (serverClockSynced()) return;
    const off = subscribeServerClock(() => {
      if (!serverClockSynced()) return;
      off();
      setClock(current => ({ ends: current.ends, nowMs: serverNowMs() }));
    });
    return off;
  }, []);
  const next = nextDyeEndMs(looks.map(look => look ?? undefined), nowMs);
  useEffect(() => {
    const wait = dyeWait(next, serverNowMs());
    if (wait === null) return;
    const timer = setTimeout(() => setClock(current => ({ ends: current.ends, nowMs: serverNowMs() })), wait);
    return () => clearTimeout(timer);
  }, [next, nowMs]);
  return nowMs;
}
