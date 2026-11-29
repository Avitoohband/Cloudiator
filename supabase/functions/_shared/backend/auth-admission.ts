import { bearerToken, type Actor } from './auth.ts';

const BURST = 120;
const REFILL_MS = 25;
const MAX_PENDING = 16;
const AUTH_TIMEOUT_MS = 5_000;

type Admission = { actor: Actor } | { code: 'unauthenticated' } | { code: 'rate-limited'; retryAfterMs: number };

/** One pre-Auth budget per endpoint isolate. Forwarded request headers cannot grant additional capacity. */
export function createAuthAdmission(verifyActor: (request: Request) => Promise<Actor>, now = () => performance.now()) {
  let tokens = BURST;
  let sampledAt = now();
  let pending = 0;
  return async (request: Request): Promise<Admission> => {
    if (bearerToken(request) === null) return { code: 'unauthenticated' };
    const sample = Math.max(sampledAt, now());
    tokens = Math.min(BURST, tokens + (sample - sampledAt) / REFILL_MS);
    sampledAt = sample;
    if (tokens < 1) return { code: 'rate-limited', retryAfterMs: Math.ceil((1 - tokens) * REFILL_MS) };
    if (pending >= MAX_PENDING) return { code: 'rate-limited', retryAfterMs: REFILL_MS };
    tokens--;
    pending++;
    try {
      return { actor: await verifyActor(request) };
    } catch {
      return { code: 'unauthenticated' };
    } finally {
      pending--;
    }
  };
}

/** The anonymous verifier client uses this transport to limit both fetching and reading the Auth response. */
export const authFetch: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return fetch(input, { ...init, signal: original ? AbortSignal.any([original, timeout]) : timeout });
};
