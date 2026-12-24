// Patch 2.0.8 (Task 7): the one call to the `game-info` Edge function, for the Game Info editor tabs. A refusal is its code, named by the
// HTTP status; for a caller that lists its reasons, also the reason in the answer's JSON body. No client, a thrown error, any other
// status, a success that is not `{ ok: true }` and a call that outlasts its timeout are unavailable.
import { getBrowserClient } from '../../lib/api/client';

export type GameInfoCode = 'forbidden' | 'invalid' | 'not-found' | 'conflict' | 'rate-limited' | 'unavailable';

const TIMEOUT_MS = 20_000;
const STATUS_CODES: Readonly<Record<number, GameInfoCode>> = { 400: 'invalid', 403: 'forbidden', 404: 'not-found', 409: 'conflict', 429: 'rate-limited' };
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One posted action: its JSON answer on success, or the refusal its status (and, when listed in `reasons`, its body's reason) names. */
export async function invokeGameInfo<R extends string = never>(body: Record<string, unknown>, options: { reasons?: readonly R[]; timeoutMs?: number } = {}):
  Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; code: GameInfoCode; reason?: R }> {
  const unavailable = { ok: false, code: 'unavailable' } as const;
  try {
    const client = getBrowserClient();
    if (!client) return unavailable;
    const { data, error } = await client.functions.invoke('game-info', { body, timeout: options.timeoutMs ?? TIMEOUT_MS });
    if (error) {
      const response = 'context' in error ? error.context : null;
      if (!(response instanceof Response)) return unavailable;
      const code = STATUS_CODES[response.status] ?? 'unavailable';
      if (!options.reasons || code === 'unavailable') return { ok: false, code };
      const answer: unknown = await response.json().catch(() => null);
      const reason = record(answer) ? options.reasons.find(listed => listed === answer.reason) : undefined;
      return reason ? { ok: false, code, reason } : { ok: false, code };
    }
    return record(data) && data.ok === true ? { ok: true, data } : unavailable;
  } catch { return unavailable; }
}
