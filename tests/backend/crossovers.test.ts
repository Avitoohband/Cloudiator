import { describe, expect, it, vi } from 'vitest';
import { createCrossoversHandler } from '../../supabase/functions/_shared/backend/crossovers.ts';

const origin = 'https://cloudiator.example';
const actorId = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const endpoint = 'https://api.example/functions/v1/crossovers';
const empty = { event: null, orders: [], returnOrder: null, nextOrderCursor: null, serverNowMs: 1000 };

function fixture() {
  const read = vi.fn(async (..._args: unknown[]) => empty);
  const verifyActor = vi.fn(async (_request: Request) => ({ userId: actorId }));
  const consumeRate = vi.fn((_id: string | null): number | null => null);
  const handle = createCrossoversHandler({ allowedOrigins: [origin], read, verifyActor, consumeRate });
  const request = (search = '', init: RequestInit = {}) => handle(new Request(endpoint + search, init));
  return { read, verifyActor, consumeRate, request };
}

describe('crossovers Edge read', () => {
  it('passes the announcement only for a visitor and denies private data through the visitor input', async () => {
    const f = fixture();
    const response = await f.request(`?message_id=5&before_order=${orderId}&order_id=${orderId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toEqual({ ok: true, value: empty });
    expect(f.verifyActor).not.toHaveBeenCalled();
    expect(f.read).toHaveBeenCalledWith(null, { messageId: 5, beforeOrder: null, orderId: null });
  });

  it('feeds the verified actor and bounded lookup inputs to the store', async () => {
    const f = fixture();
    const response = await f.request(`?message_id=2&before_order=${orderId}&order_id=${orderId}`, { headers: { Authorization: 'Bearer member', Origin: origin } });
    expect(response.status).toBe(200);
    expect(f.read).toHaveBeenCalledWith(actorId, { messageId: 2, beforeOrder: orderId, orderId });
  });

  it('refuses forged, repeated and malformed inputs before the store', async () => {
    const f = fixture();
    for (const search of ['?message_id=0', '?message_id=9007199254740992', '?message_id=1&message_id=2', '?order_id=foreign', `?actor_id=${actorId}`]) {
      expect((await f.request(search)).status).toBe(400);
    }
    f.verifyActor.mockRejectedValueOnce(Error('invalid token'));
    expect((await f.request('', { headers: { Authorization: 'Bearer invalid' } })).status).toBe(401);
    expect((await f.request('', { method: 'POST' })).status).toBe(405);
    expect((await f.request('', { headers: { Origin: 'https://foreign.example' } })).status).toBe(403);
    expect(f.read).not.toHaveBeenCalled();
  });

  it('answers preflight and a rate refusal without a store read', async () => {
    const f = fixture();
    const preflight = await f.request('', { method: 'OPTIONS', headers: { Origin: origin } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('GET');
    f.consumeRate.mockReturnValueOnce(25);
    expect((await f.request()).status).toBe(429);
    expect(f.read).not.toHaveBeenCalled();
  });
});
