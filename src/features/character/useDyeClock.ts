// 2.0.4 dyes on DOM screens: the time a portrait (or a replay) judges its looks' dyes at. It stays put between dye ends and moves
// when the next running dye ends (at most an hour later, `dyeWait`), so a screen stops drawing a dye at its `endsAtMs`; a new set
// of dyes reads the time again.
import { useEffect, useState } from 'react';
import type { WornExtras } from '@contracts/reads';
import { dyeWait, nextDyeEndMs } from '../../game/dye-looks';

export function useDyeClock(looks: readonly (WornExtras | null | undefined)[]): number {
  const ends = looks.map(look => `${look?.armorDye?.endsAtMs ?? ''}/${look?.weaponDye?.endsAtMs ?? ''}`).join(',');
  const [clock, setClock] = useState(() => ({ ends, nowMs: Date.now() }));
  let nowMs = clock.nowMs;
  if (clock.ends !== ends) {
    nowMs = Date.now();
    setClock({ ends, nowMs });
  }
  const next = nextDyeEndMs(looks.map(look => look ?? undefined), nowMs);
  useEffect(() => {
    const wait = dyeWait(next, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => setClock(current => ({ ends: current.ends, nowMs: Date.now() })), wait);
    return () => clearTimeout(timer);
  }, [next, nowMs]);
  return nowMs;
}
