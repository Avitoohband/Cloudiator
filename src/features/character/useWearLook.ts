'use client';

import { useEffect, useRef, useState } from 'react';
import type { FreeChangeResult, SetLooksCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT, keepsAttempt } from '@/lib/api/command-attempt';
import { LOOK_PREVIEW } from './look-change';
import { takeOffChoice, type LookEntry, type LooksChoice } from './look-catalog';
import { looksCommand } from './looks';

export type SendLooks = (command: SetLooksCommand) => Promise<FreeChangeResult<unknown>>;

/** A retry of the same choice keeps its operation (the server may have taken it); another choice gets a new one. */
export function wearAttempt(previous: SetLooksCommand | null, fresh: SetLooksCommand): SetLooksCommand {
  if (!previous) return fresh;
  return previous.banner === fresh.banner && previous.pet === fresh.pet && previous.skin === fresh.skin && previous.weaponSkin === fresh.weaponSkin
    && previous.armorDye === fresh.armorDye && previous.weaponDye === fresh.weaponDye && previous.showWeapon === fresh.showWeapon
    && previous.showShield === fresh.showShield ? previous : { ...fresh, operationId: crypto.randomUUID() };
}
export function looksRefusal(code: string): string {
  return code === 'action-limit' ? ACTION_LIMIT_TEXT : code === 'daily-limit' ? DAILY_CHANGES_TEXT
    : code === 'not-found' ? 'This look is no longer yours. Choose another look.' : 'Your Looks could not be saved. Try again.';
}

/**
 * Wear and Take off for the gift menu, the Cosmetics tab and the Inventory card (2.0.3): one save at a time, the same operation on a retry,
 * today's refusal texts, and "X is on." / "X is off." once saved. A no-op or a look the owner read no longer shows sends nothing.
 */
export function useWearLook({ owner, send, preview = false }: { owner: OwnerState; send: SendLooks; preview?: boolean }) {
  const attempt = useRef<SetLooksCommand | null>(null), lock = useRef(false), alive = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function choose(choice: LooksChoice, done: string): Promise<boolean> {
    if (lock.current) return false;
    if (preview) { setError(''); setNotice(LOOK_PREVIEW); return false; }
    const fresh = looksCommand(owner, choice, attempt.current?.operationId ?? crypto.randomUUID());
    if (!fresh) return false;
    const command = wearAttempt(attempt.current, fresh);
    attempt.current = command; lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const result = await send(command);
      if (!alive.current) return result.ok;
      if (result.ok) { attempt.current = null; setNotice(done); return true; }
      if (!keepsAttempt(result.code)) attempt.current = null;
      setError(looksRefusal(result.code));
      return false;
    } catch {
      if (alive.current) setError(looksRefusal('unavailable'));
      return false;
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  return {
    choose,
    wear: (look: LookEntry) => choose(look.choice, `${look.name} is on.`),
    takeOff: (look: LookEntry) => choose(takeOffChoice(look.kind), `${look.name} is off.`),
    busy, error, notice,
  };
}
export type WearLook = ReturnType<typeof useWearLook>;
