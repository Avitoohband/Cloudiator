import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
// No browser client by default (no backend configured); a test may install one over a fake Data API.
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { readOpenGifts } from '../../src/lib/api/reads';
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the gifts a player can claim now, from public.open_gifts. The read never throws: a row with
// a wrong field is dropped and a failed request reads as an empty list (no card).
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const SESSION = { user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session;
function api(answer: (table: string, query: URLSearchParams) => Response | Promise<Response>, session: Session | null = SESSION) {
  const requests: { table: string; query: URLSearchParams }[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    requests.push({ table, query: url.searchParams });
    return answer(table, url.searchParams);
  } } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue(session ? { data: { session }, error: null } : { data: { session: null }, error: null });
  holder.client = client;
  return { client, requests };
}
const row = (over: Record<string, unknown> = {}) => ({ gift_id: 'frozen-day-2026-12', title: 'Sorry for the frozen day', message: 'Here is a gift.',
  gold: 200, health_potions: 3, stamina_potions: 3, refill_stamina: true, closes_at_ms: 1799107200000, ...over });

test('maps open_gifts rows to gifts in order, converting numeric strings (gifts)', async () => {
  const { client, requests } = api(() => json([row(), row({ gift_id: 'holiday', title: 'Happy holidays', gold: '50', health_potions: '1', stamina_potions: '0',
    refill_stamina: false, closes_at_ms: '1800000000000' })]));
  expect(await readOpenGifts(client)).toEqual([
    { giftId: 'frozen-day-2026-12', title: 'Sorry for the frozen day', message: 'Here is a gift.', gold: 200, healthPotions: 3, staminaPotions: 3,
      refillStamina: true, closesAtMs: 1799107200000 },
    { giftId: 'holiday', title: 'Happy holidays', message: 'Here is a gift.', gold: 50, healthPotions: 1, staminaPotions: 0,
      refillStamina: false, closesAtMs: 1800000000000 },
  ]);
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('open_gifts');
  expect(requests[0].query.get('select')).toBe('gift_id,title,message,gold,health_potions,stamina_potions,refill_stamina,closes_at_ms');
  expect(requests[0].query.get('order')).toBe('closes_at_ms.asc,gift_id.asc');
  expect(requests[0].query.get('limit')).toBe('10');
});

test('drops a row with a wrong field and keeps the good ones (gifts)', async () => {
  const { client } = api(() => json([row({ refill_stamina: 'yes' }), row({ title: undefined }), row({ gold: 'lots' }), row({ closes_at_ms: null }),
    row({ gift_id: 7 }), row({ message: 5 }), row({ health_potions: 1.5 }), row({ gift_id: 'ok-one' })]));
  expect((await readOpenGifts(client)).map(gift => gift.giftId)).toEqual(['ok-one']);
});

// The Data API client retries a GET whose fetch rejects (1, 2 and 4 s of backoff) before it reports the failure, hence the longer limit.
test('answers an empty list for a refusal, a 500, a network error and a body that is not a list (gifts)', { timeout: 20_000 }, async () => {
  const answers: (() => Response | Promise<Response>)[] = [
    () => json({ code: '42501', message: 'permission denied' }, 401), () => json({ code: 'XX000', message: 'internal error' }, 500),
    () => Promise.reject(new TypeError('Failed to fetch')), () => json(row()), () => json([]),
  ];
  for (const answer of answers) {
    const { client } = api(answer);
    expect(await readOpenGifts(client)).toEqual([]);
  }
});

test('the live gateway reads the open gifts for the signed-in account (gifts)', async () => {
  api(() => json([row()]));
  expect(await createLiveGateway().openGifts!()).toHaveLength(1);
});

test('sends claim-gift to the authenticated command endpoint and keeps its value and redeemed (gifts)', async () => {
  api(() => json([]));
  const sent: unknown[] = [];
  const value = { giftId: 'frozen-day-2026-12', gold: 200, healthPotions: 3, staminaPotions: 3, staminaRefilled: true };
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value } }, { status: 409, body: { ok: false, code: 'redeemed' } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('Authorization') });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const command = { kind: 'claim-gift' as const, operationId: 'd43f7844-52e0-4302-b8e4-740035047765', giftId: 'frozen-day-2026-12' };
  const gateway = createLiveGateway();
  expect(await gateway.command(command)).toEqual({ ok: true, receiptId: 'r1', value });
  expect(await gateway.command(command)).toEqual({ ok: false, code: 'redeemed' });
  expect(sent).toEqual(Array(2).fill({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body: command, authorization: 'Bearer first' }));
});

test('the fixture preview shows no gift and refuses the claim as unavailable (gifts)', async () => {
  const gateway = createFixtureGateway();
  expect(await gateway.openGifts!()).toEqual([]);
  expect(await gateway.command({ kind: 'claim-gift', operationId: 'd43f7844-52e0-4302-b8e4-740035047765', giftId: 'frozen-day-2026-12' })).toEqual({ ok: false, code: 'unavailable' });
});
