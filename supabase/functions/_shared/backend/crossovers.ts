import { isPaymentUuid } from '../contracts/payments.ts';
import type { Actor } from './auth.ts';
import { createAuthAdmission } from './auth-admission.ts';
import { jsonResponse, preflightResponse } from './http.ts';
import { createSeasonReadBudget } from './season-pass.ts';

type Scope = { messageId: number | null; beforeOrder: string | null; orderId: string | null };
type Dependencies = {
  allowedOrigins: readonly string[];
  verifyActor(request: Request): Promise<Actor>;
  read(actorId: string | null, scope: Scope): Promise<unknown>;
  consumeRate?(actorId: string | null): number | null;
  now?(): number;
};

function parseScope(url: string): Scope | null {
  const params = new URL(url).searchParams;
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || keys.some(key => !['message_id', 'before_order', 'order_id'].includes(key))) return null;
  const message = params.get('message_id');
  const messageId = message === null ? null : Number(message);
  const beforeOrder = params.get('before_order');
  const orderId = params.get('order_id');
  if (message !== null && (!/^[1-9]\d{0,15}$/.test(message) || !Number.isSafeInteger(messageId))) return null;
  if ((beforeOrder !== null && !isPaymentUuid(beforeOrder)) || (orderId !== null && !isPaymentUuid(orderId))) return null;
  return { messageId, beforeOrder, orderId };
}

export function createCrossoversHandler(deps: Dependencies) {
  const consumeRate = deps.consumeRate ?? createSeasonReadBudget(deps.now);
  const admitAuth = createAuthAdmission(deps.verifyActor, deps.now);
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin && !deps.allowedOrigins.includes(origin)) return jsonResponse({ ok: false, code: 'invalid' }, 403, null);
    const reply = (value: unknown, status: number) => jsonResponse(value, status, origin, 'GET, OPTIONS');
    if (request.method === 'OPTIONS') return preflightResponse(origin, 'GET, OPTIONS');
    if (request.method !== 'GET') return reply({ ok: false, code: 'invalid' }, 405);
    const scope = parseScope(request.url);
    if (!scope) return reply({ ok: false, code: 'invalid' }, 400);

    let actorId: string | null = null;
    if (request.headers.has('Authorization')) {
      const admission = await admitAuth(request);
      if ('code' in admission) return reply({ ok: false, ...admission }, admission.code === 'unauthenticated' ? 401 : 429);
      actorId = admission.actor.userId;
    }
    try {
      const retry = consumeRate(actorId);
      if (retry !== null) return reply({ ok: false, code: 'rate-limited', retryAfterMs: retry }, 429);
      const bounded = actorId === null ? { ...scope, beforeOrder: null, orderId: null } : scope;
      return reply({ ok: true, value: await deps.read(actorId, bounded) }, 200);
    } catch { return reply({ ok: false, code: 'unavailable' }, 503); }
  };
}
