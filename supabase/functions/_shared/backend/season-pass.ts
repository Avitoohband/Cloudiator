import type { Actor } from './auth.ts';
import { jsonResponse, preflightResponse } from './http.ts';

type Dependencies = {
  allowedOrigins: readonly string[];
  verifyActor(request: Request): Promise<Actor>;
  consumeRate?(actorId: string | null): number | null;
  read(actorId: string | null): Promise<unknown>;
};

/** Separate per-isolate lanes let the public preview share no budget with signed-in reads. */
export function createSeasonReadBudget(now = () => performance.now()) {
  const capacity = 60;
  const refillMs = 25;
  const visitor = { tokens: capacity, sampledAt: now() };
  const member = { tokens: capacity, sampledAt: visitor.sampledAt };
  return (actorId: string | null): number | null => {
    const lane = actorId === null ? visitor : member;
    const sample = Math.max(lane.sampledAt, now());
    lane.tokens = Math.min(capacity, lane.tokens + (sample - lane.sampledAt) / refillMs);
    lane.sampledAt = sample;
    if (lane.tokens < 1) return Math.ceil((1 - lane.tokens) * refillMs);
    lane.tokens--;
    return null;
  };
}
const seasonReadBudget = createSeasonReadBudget();

/** Anonymous requests have no owner projection. A supplied credential must verify before any read. */
export function createSeasonPassHandler(deps: Dependencies) {
  const consumeRate = deps.consumeRate ?? seasonReadBudget;
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin && !deps.allowedOrigins.includes(origin)) return jsonResponse({ ok: false, code: 'invalid' }, 403, null);
    const reply = (value: unknown, status: number) => jsonResponse(value, status, origin, 'GET, OPTIONS');
    if (request.method === 'OPTIONS') return preflightResponse(origin, 'GET, OPTIONS');
    if (request.method !== 'GET') return reply({ ok: false, code: 'invalid' }, 405);
    if (new URL(request.url).search) return reply({ ok: false, code: 'invalid' }, 400);

    let actorId: string | null = null;
    if (request.headers.has('Authorization')) {
      try { actorId = (await deps.verifyActor(request)).userId; }
      catch { return reply({ ok: false, code: 'unauthenticated' }, 401); }
    }
    try {
      const retry = consumeRate(actorId);
      if (retry !== null) return reply({ ok: false, code: 'rate-limited', retryAfterMs: retry }, 429);
      return reply({ ok: true, value: await deps.read(actorId) }, 200);
    } catch { return reply({ ok: false, code: 'unavailable' }, 503); }
  };
}
