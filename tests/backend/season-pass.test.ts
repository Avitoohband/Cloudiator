import { describe, expect, it, vi } from 'vitest';
import { createSeasonPassHandler, createSeasonReadBudget } from '../../supabase/functions/_shared/backend/season-pass.ts';

const origin = 'https://cloudiator.example';
const actorId = '11111111-1111-4111-8111-111111111111';
const endpoint = 'https://backend.example/functions/v1/season-pass';

function setup() {
  const read = vi.fn(async (_owner: string | null) => ({ season: null, progress: null, phase: 'empty' }));
  const verifyActor = vi.fn(async (_request: Request) => ({ userId: actorId }));
  const consumeRate = vi.fn((_owner: string | null): number | null => null);
  const handle = createSeasonPassHandler({ read, verifyActor, consumeRate, allowedOrigins: [origin] });
  const send = (init: RequestInit = {}, url = endpoint) => handle(new Request(url, init));
  return { read, verifyActor, consumeRate, send };
}

describe('Season pass read bridge', () => {
  it('uses the same bounded projection for visitors and verified owners with no shared caching', async () => {
    const s = setup();
    const visitor = await s.send({ headers: { Origin: origin } });
    expect(visitor.status).toBe(200);
    expect(visitor.headers.get('Cache-Control')).toContain('no-store');
    expect(await visitor.json()).toEqual({ ok: true, value: { season: null, progress: null, phase: 'empty' } });
    expect(s.read).toHaveBeenLastCalledWith(null);
    expect(s.verifyActor).not.toHaveBeenCalled();
    expect(s.consumeRate).toHaveBeenLastCalledWith(null);
    const member = await s.send({ headers: { Origin: origin, Authorization: 'Bearer session' } });
    expect(member.status).toBe(200);
    expect(s.consumeRate).toHaveBeenLastCalledWith(actorId);
    expect(s.read).toHaveBeenLastCalledWith(actorId);
  });

  it('permits a browser GET preflight only for the allowlisted origin', async () => {
    const s = setup();
    const response = await s.send({ method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('GET');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(s.read).not.toHaveBeenCalled();
  });

  it('fails closed on a forged credential, caller-owned parameters, a foreign origin, or a rate refusal', async () => {
    const s = setup();
    s.verifyActor.mockRejectedValueOnce(Error('bad token'));
    expect((await s.send({ headers: { Authorization: 'Bearer invalid' } })).status).toBe(401);
    expect((await s.send({}, `${endpoint}?actor_id=${actorId}`)).status).toBe(400);
    expect((await s.send({ method: 'POST', body: '{}' })).status).toBe(405);
    expect((await s.send({ headers: { Origin: 'https://other.example' } })).status).toBe(403);
    s.consumeRate.mockReturnValueOnce(200);
    const limited = await s.send({ headers: { Authorization: 'Bearer session' } });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 200 });
    expect(s.read).not.toHaveBeenCalled();
  });

  it('bounds public and owner reads independently without writing an activity signal', () => {
    let now = 0;
    const consume = createSeasonReadBudget(() => now);
    for (let i = 0; i < 60; i++) expect(consume(null)).toBeNull();
    expect(consume(null)).toBe(25);
    expect(consume(actorId)).toBeNull();
    now = 25;
    expect(consume(null)).toBeNull();
    expect(consume(null)).toBe(25);
  });

  it('limits one verified account while leaving another account and the public preview available', () => {
    let now = 0;
    const consume = createSeasonReadBudget(() => now);
    for (let i = 0; i < 60; i++) expect(consume(actorId)).toBeNull();
    expect(consume(actorId)).toBe(1000);
    expect(consume('22222222-2222-4222-8222-222222222222')).toBeNull();
    expect(consume(null)).toBeNull();
    now = 1000;
    expect(consume(actorId)).toBeNull();
  });

  it('reclaims fully refilled account entries when the read budget reaches its size limit', () => {
    let now = 0;
    const consume = createSeasonReadBudget(() => now);
    for (let i = 0; i < 4096; i++) expect(consume(`verified-${i}`)).toBeNull();
    expect(consume(actorId)).toBe(60_000);
    expect(consume(null)).toBeNull();
    now = 60_000;
    expect(consume(actorId)).toBeNull();
  });

  it('bounds Auth work from rejected credentials and leaves the public preview available', async () => {
    let now = 0;
    const read = vi.fn(async () => null);
    const verifyActor = vi.fn(async (request: Request) => {
      if (request.headers.get('Authorization') !== 'Bearer member') throw Error('bad token');
      return { userId: actorId };
    });
    const handle = createSeasonPassHandler({ read, verifyActor, allowedOrigins: [], now: () => now });
    const send = (token: string, source = '192.0.2.1') => handle(new Request(endpoint, { headers: {
      Authorization: `Bearer ${token}`, 'X-Forwarded-For': source, 'CF-Connecting-IP': source,
    } }));
    for (let i = 0; i < 120; i++) expect((await send(`invalid-${i}`)).status).toBe(401);
    for (const token of ['invalid-retry', 'member']) {
      const response = await send(token, '192.0.2.99');
      expect(response.status).toBe(429);
      expect(await response.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 25 });
    }
    expect(verifyActor).toHaveBeenCalledTimes(120);
    expect(read).not.toHaveBeenCalled();
    expect((await handle(new Request(endpoint))).status).toBe(200);
    now = 25;
    expect((await send('member')).status).toBe(200);
    expect(read.mock.calls).toEqual([[null], [actorId]]);
  });
});
