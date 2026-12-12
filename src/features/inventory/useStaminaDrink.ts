'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrinkStaminaCommand, DrinkStaminaValue } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import type { GameGateway } from '../../lib/api/gateway';
import { keepsAttempt } from '../../lib/api/command-attempt';
import { progressSound } from '../audio/use-owner-sound';
import { drankText, drinkRefusal } from './potion-text';

/**
 * The bar's drink uses the same receipt on Retry and rereads the owner before showing a decided outcome. 2.0.3: `drink()` resolves the
 * drink's words on success (the stamina notice confirms with them), null otherwise.
 */
export function useStaminaDrink(owner: OwnerState, gateway: GameGateway, refresh: () => Promise<void>, preview: boolean) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState(''), [retry, setRetry] = useState(false);
  const attempt = useRef<DrinkStaminaCommand | null>(null), sending = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function drink(): Promise<string | null> {
    if (sending.current) return null;
    if (preview) { setMessage('Actions are unavailable in this preview.'); return null; }
    const command = attempt.current ?? { kind: 'drink-stamina-potion', operationId: crypto.randomUUID() };
    attempt.current = command; sending.current = true; setBusy(true); setMessage(''); setError(''); setRetry(false);
    try {
      const result = await gateway.command<DrinkStaminaValue>(command);
      if (!mounted.current) return null;
      if (result.ok) {
        progressSound.confirmPotion(owner.gladiatorId, command.operationId);
        await refresh();
        if (!mounted.current) return null;
        attempt.current = null;
        const words = drankText(result.value.staminaAfter - result.value.staminaBefore, result.value.staminaAfter, owner.stamina.maximum);
        setMessage(words);
        return words;
      } else {
        setError(drinkRefusal(result.code) ?? '');
        const reload = ['daily-limit', 'conflict', 'not-found'].includes(result.code);
        if (reload) await refresh();
        if (!mounted.current) return null;
        setRetry(keepsAttempt(result.code));
        if (!keepsAttempt(result.code)) attempt.current = null;
      }
    } catch {
      if (mounted.current) { setError('This request could not be confirmed. Retry the same request.'); setRetry(true); }
    } finally { sending.current = false; if (mounted.current) setBusy(false); }
    return null;
  }
  /**
   * 2.0.3 final review I3: forgets a settled drink's words and its kept attempt, so the next press is a new drink (the stamina notice calls this
   * when its notice is closed or its slot has passed). Never while a drink is on its way.
   */
  const reset = useCallback(() => {
    if (sending.current) return;
    attempt.current = null; setMessage(''); setError(''); setRetry(false);
  }, []);
  return { busy, message, error, retry, drink, reset };
}
