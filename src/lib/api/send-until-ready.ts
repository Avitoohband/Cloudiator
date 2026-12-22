import type { CommandResult } from '@contracts/commands';

/** How long a command waits for a busy server in all, and the gap between tries once the first short retry has failed. */
export const READY_WAIT_MS = 120_000;
export const READY_RETRY_MS = 10_000;
/** The first retry keeps the server's own `retryAfterMs`, capped so the card never hangs on a long one. */
const FIRST_RETRY_CAP_MS = 5_000;

/**
 * Patch 2.0.6 (Task 14; Avi, 2026-12-22): sends a command, and sends the same one again while the server answers `processing`. A new slot
 * keeps the server busy for about 70 s (up to 126 s seen). The first retry waits `retryAfterMs` (1 s without one, at most 5 s); if that
 * answers `processing` too, `onWaiting` is called once and the tries go on every `READY_RETRY_MS` until the next one would start after
 * `READY_WAIT_MS`. Returns the first answer that is not `processing`; the last `processing` answer when the wait ran out; null when
 * `stopped()` was true before a try (an answer to a send already on its way is still returned). The caller sends the same operation every
 * time, so a try that did reach the server replays its stored answer.
 */
export async function sendUntilReady<T>(
  send: () => Promise<CommandResult<T>>,
  options: { onWaiting(): void; stopped(): boolean; sleep?(ms: number): Promise<void>; now?(): number },
): Promise<CommandResult<T> | null> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const startedAt = now();
  for (let tries = 1; ; tries += 1) {
    if (options.stopped()) return null;
    const result = await send();
    if (result.ok || result.code !== 'processing') return result;
    if (tries === 2) options.onWaiting();
    const gap = tries === 1 ? Math.min(Math.max(result.retryAfterMs ?? 1_000, 0), FIRST_RETRY_CAP_MS) : READY_RETRY_MS;
    if (now() + gap - startedAt > READY_WAIT_MS) return result;
    await sleep(gap);
  }
}
