import type { Actor } from './auth.ts';
import { createAuthAdmission } from './auth-admission.ts';
import { jsonResponse, preflightResponse } from './http.ts';

type Dependencies = {
  allowedOrigins: readonly string[];
  verifyActor(request: Request): Promise<Actor>;
  consumeRate?(actorId: string | null): number | null;
  now?(): number;
  read(actorId: string | null): Promise<unknown>;
};

export function createSeasonReadBudget(now = () => performance.now()) {
  const capacity = 60;
  const memberRefillMs = 1000;
  const maxMembers = 4096;
  const visitor = { tokens: capacity, sampledAt: now() };
  const members = new Map<string, typeof visitor>();
  function consume(lane: typeof visitor, refillMs: number, time: number): number | null {
    const sample = Math.max(lane.sampledAt, time);
    const tokens = Math.min(capacity, lane.tokens + (sample - lane.sampledAt) / refillMs);
    if (tokens < 1) return Math.ceil((1 - tokens) * refillMs);
    lane.tokens = tokens - 1;
    lane.sampledAt = sample;
    return null;
  }
  return (actorId: string | null): number | null => {
    const time = now();
    if (actorId === null) return consume(visitor, 25, time);
    let lane = members.get(actorId);
    if (!lane) {
      if (members.size >= maxMembers) {
        // A fully refilled idle lane can be discarded without resetting anyone's active budget.
        const oldest = members.entries().next().value!;
        const retry = oldest[1].sampledAt + capacity * memberRefillMs - time;
        if (retry > 0) return Math.ceil(retry);
        members.delete(oldest[0]);
      }
      lane = { tokens: capacity, sampledAt: time };
    }
    const retry = consume(lane, memberRefillMs, time);
    if (retry !== null) return retry;
    members.delete(actorId);
    members.set(actorId, lane);
    return null;
  };
}

/** Anonymous requests have no owner projection. A supplied credential must verify before any read. */
export function createSeasonPassHandler(deps: Dependencies) {
  const consumeRate = deps.consumeRate ?? createSeasonReadBudget(deps.now);
  const admitAuth = createAuthAdmission(deps.verifyActor, deps.now);
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin && !deps.allowedOrigins.includes(origin)) return jsonResponse({ ok: false, code: 'invalid' }, 403, null);
    const reply = (value: unknown, status: number) => jsonResponse(value, status, origin, 'GET, OPTIONS');
    if (request.method === 'OPTIONS') return preflightResponse(origin, 'GET, OPTIONS');
    if (request.method !== 'GET') return reply({ ok: false, code: 'invalid' }, 405);
    if (new URL(request.url).search) return reply({ ok: false, code: 'invalid' }, 400);

    let actorId: string | null = null;
    if (request.headers.has('Authorization')) {
      const admission = await admitAuth(request);
      if ('code' in admission) return reply({ ok: false, ...admission }, admission.code === 'unauthenticated' ? 401 : 429);
      actorId = admission.actor.userId;
    }
    try {
      const retry = consumeRate(actorId);
      if (retry !== null) return reply({ ok: false, code: 'rate-limited', retryAfterMs: retry }, 429);
      return reply({ ok: true, value: await deps.read(actorId) }, 200);
    } catch { return reply({ ok: false, code: 'unavailable' }, 503); }
  };
}
