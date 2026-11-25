import { useEffect, useState } from 'react';
import type { BattleLog, PartyBattleLog } from '@contracts/events';
import { createReplaySoundCursor } from './replay-sound';
import { playSound } from './sound';

/** Sample the same revealed fight and display time as the mounted scene's HUD. */
export function useLiveCombatSounds(fight: { log: BattleLog | PartyBattleLog; elapsedMs: number } | null, source: 'live' | 'trip') {
  const [cursor] = useState(() => createReplaySoundCursor(playSound));
  useEffect(() => {
    const reset = () => cursor.sample(null, performance.now());
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('blur', reset);
      reset();
    };
  }, [cursor]);
  useEffect(() => {
    const foreground = document.visibilityState === 'visible' && document.hasFocus();
    cursor.sample(foreground && fight ? { ...fight, source } : null, performance.now());
  }, [cursor, fight, source]);
}
