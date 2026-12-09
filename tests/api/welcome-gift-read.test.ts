import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
// No browser client by default (no backend configured); a test may install one over a fake Data API.
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { readWelcomeGift } from '../../src/lib/api/reads';
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Patch 2.0.3 (SQL64, M56): the welcome gift's state for the signed-in player, from public.welcome_gift_state (one row for the caller's
// own gladiator). The read never throws: no row, an unknown status, a refusal or a network failure all read as none (no card).
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const SESSION = { user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session;
const GID = '0d5f8471-d919-428f-9ab7-058c95821757';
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

test('reads ready, claimed and none from welcome_gift_state (welcome gift)', async () => {
  for (const status of ['ready', 'claimed', 'none'] as const) {
    const { client, requests } = api(() => json([{ gladiator_id: GID, status }]));
    expect(await readWelcomeGift(client)).toBe(status);
    expect(requests).toHaveLength(1);
    expect(requests[0].table).toBe('welcome_gift_state');
    expect(requests[0].query.get('select')).toBe('status');
    expect(requests[0].query.get('limit')).toBe('1');
  }
});

// The Data API client retries a GET whose fetch rejects (1, 2 and 4 s of backoff) before it reports the failure, hence the longer limit.
test('answers none for no row, an unknown status, a 500 and a network error (welcome gift)', { timeout: 20_000 }, async () => {
  const answers: (() => Response | Promise<Response>)[] = [
    () => json([]), () => json([{ status: 'maybe' }]), () => json([{ status: 7 }]), () => json({ status: 'ready' }),
    () => json({ code: 'XX000', message: 'internal error' }, 500), () => Promise.reject(new TypeError('Failed to fetch')),
  ];
  for (const answer of answers) {
    const { client } = api(answer);
    expect(await readWelcomeGift(client)).toBe('none');
  }
});

test('the live gateway reads the gift state for the signed-in account (welcome gift)', async () => {
  api(() => json([{ gladiator_id: GID, status: 'ready' }]));
  expect(await createLiveGateway().welcomeGift!()).toBe('ready');
});

test('sends claim-welcome-gift to the authenticated command endpoint and keeps its value and redeemed (welcome gift)', async () => {
  api(() => json([]));
  const sent: unknown[] = [];
  const value = { healthPotions: 3, staminaPotions: 3, gold: 100 };
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value } }, { status: 409, body: { ok: false, code: 'redeemed' } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('Authorization') });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const command = { kind: 'claim-welcome-gift' as const, operationId: 'd43f7844-52e0-4302-b8e4-740035047765' };
  const gateway = createLiveGateway();
  expect(await gateway.command(command)).toEqual({ ok: true, receiptId: 'r1', value });
  expect(await gateway.command(command)).toEqual({ ok: false, code: 'redeemed' });
  expect(sent).toEqual(Array(2).fill({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body: command, authorization: 'Bearer first' }));
});

test('the fixture preview answers none and refuses the claim as unavailable (welcome gift)', async () => {
  const gateway = createFixtureGateway();
  expect(await gateway.welcomeGift!()).toBe('none');
  expect(await gateway.command({ kind: 'claim-welcome-gift', operationId: 'd43f7844-52e0-4302-b8e4-740035047765' })).toEqual({ ok: false, code: 'unavailable' });
});
