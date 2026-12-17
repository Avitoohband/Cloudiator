'use client';

// 2.0.4 Cosmetics: the dye stock rows, the colors that can be worn (running only), and Use (one use-dye per press).
import { useEffect, useRef, useState } from 'react';
import type { CommandResult, UseDyeCommand, UseDyeValue } from '@contracts/commands';
import type { DyeStock } from '@contracts/reads';
import { DYE_IDS, DYE_NAMES, type DyeId } from '@domain/dyes';
import { ACTION_LIMIT_TEXT, keepsAttempt } from '@/lib/api/command-attempt';
import { LOOK_PREVIEW } from './look-change';

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;

/**
 * "30 days left" while more than a day is left, then "24 hours left" down to "1 hour left", both rounded up, so a dye used just now
 * reads its full 30 days and a row never shows less time than is left; null once it has ended. (The shop's sale countdown,
 * `daysLeftText`, rounds days down.)
 */
function dyeLeftText(endMs: number, nowMs: number): string | null {
  const left = endMs - nowMs;
  if (!(left > 0)) return null;
  if (left > DAY_MS) return `${Math.ceil(left / DAY_MS)} days left`;
  const hours = Math.ceil(left / HOUR_MS);
  return hours === 1 ? '1 hour left' : `${hours} hours left`;
}

export type DyeRow = { color: DyeId; name: string; unused: number; left: string | null };
export type SendDye = (command: UseDyeCommand) => Promise<CommandResult<UseDyeValue>>;

/** Every color with unused units or a running end, in manifest order. A color counts as running only while its end is after `nowMs`. */
export function dyeStockRows(stock: DyeStock | undefined, nowMs: number): DyeRow[] {
  if (!stock) return [];
  return DYE_IDS.flatMap(color => {
    const unused = stock.unused[color] ?? 0, end = stock.running[color];
    const left = end === undefined ? null : dyeLeftText(end, nowMs);
    return unused > 0 || left !== null ? [{ color, name: DYE_NAMES[color], unused, left }] : [];
  });
}

/** The colors running now, in manifest order: the only ones a weapon or an armor can wear. One color can be worn on both. */
export function runningColors(stock: DyeStock | undefined, nowMs: number): DyeId[] {
  return DYE_IDS.filter(color => (stock?.running[color] ?? 0) > nowMs);
}

export function dyeUseRefusal(code: string): string {
  return code === 'action-limit' ? ACTION_LIMIT_TEXT : code === 'not-found' ? 'You have no unused dye of that color.'
    : code === 'processing' ? 'The world is busy. Try again in a moment.' : code === 'conflict' ? 'That dye changed. Look again and try once more.'
    : 'The dye could not be used. Try again.';
}

type Notify = (pending: DyeId | null, error: string | null) => void;
/**
 * Use for the dye stock: one command per press, none while one is pending, and the same operation on a retry of the same color after
 * an answer that decided nothing (a lost answer, a busy world). `refresh` reads the owner again after a use, so the stock updates.
 */
export function dyeUseController({ send, refresh, notify, preview = false, newId = () => crypto.randomUUID() }: {
  send(): SendDye; preview?: boolean; refresh(): Promise<void>; notify: Notify; newId?(): string;
}) {
  let attempt: UseDyeCommand | null = null, pending: DyeId | null = null;
  return {
    get pending() { return pending; },
    async use(color: DyeId): Promise<void> {
      if (pending) return;
      // In a preview nothing is sent: the press shows the same notice as Wear.
      if (preview) { notify(null, LOOK_PREVIEW); return; }
      const command: UseDyeCommand = attempt && attempt.color === color ? attempt : { kind: 'use-dye', operationId: newId(), color };
      attempt = command; pending = color; notify(color, null);
      let error: string | null = null;
      try {
        const result = await send()(command);
        if (result.ok) {
          attempt = null;
          // A saved use stays used if the follow-up read is unavailable; a later owner read catches up.
          try { await refresh(); } catch { /* see above */ }
        } else {
          if (!keepsAttempt(result.code)) attempt = null;
          error = dyeUseRefusal(result.code);
        }
      } catch { error = dyeUseRefusal('unavailable'); }
      pending = null; notify(null, error);
    },
  };
}

export function useDyeUse({ send, refresh, preview = false }: { send: SendDye; refresh(): Promise<void>; preview?: boolean }) {
  const [state, setState] = useState<{ pending: DyeId | null; error: string | null }>({ pending: null, error: null });
  const latest = useRef({ send, refresh, preview }), alive = useRef(false);
  latest.current = { send, refresh, preview };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const controller = useRef<ReturnType<typeof dyeUseController> | null>(null);
  controller.current ??= dyeUseController({ get preview() { return latest.current.preview; }, send: () => latest.current.send, refresh: () => latest.current.refresh(),
    notify: (pending, error) => { if (alive.current) setState({ pending, error }); } });
  return { use: (color: DyeId) => controller.current!.use(color), pending: state.pending, error: state.error };
}
