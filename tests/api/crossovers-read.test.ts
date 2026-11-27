import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { createLiveGateway } from '../../src/lib/api/gateway';

const source = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => source.client }));

const id = 'lantern-vigil';
const cursor = '79b90296-db89-4807-aeeb-1a695e144690';
const startMs = Date.UTC(2026, 11, 10);
const endMs = Date.UTC(2026, 11, 24);
const session = (id: string) => ({ user: { id }, access_token: 'test-token', expires_at: Date.now() / 1000 + 3600 } as Session);
const active = {
  serverNowMs: startMs,
  event: {
    id, messageId: 42, title: 'Lantern Vigil', preview: 'Win expeditions to earn Vigil Keeper.', startMs, endMs,
    phase: 'active', checkoutOpen: true, offers: [{ sku: 'skin:copper-lantern', amountMinor: 299, currency: 'USD', owned: false }],
    titleId: 'vigil-keeper', days: 2, earned: false,
  },
  orders: [{ id: cursor, sku: 'skin:copper-lantern', status: 'pending', createdAtMs: startMs,
    amountMinor: 299, currency: 'USD', paidAtMs: null, closedAtMs: null }],
  nextOrderCursor: null,
  returnOrder: null,
};

function connect(answer: unknown) {
  const requests: { pathname: string; method?: string; query: Record<string, string> }[] = [];
  const endpoint = 'http://127.0.0.1:54321';
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', endpoint);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), endpoint);
    requests.push({ pathname: url.pathname, method: init?.method ?? 'GET', query: Object.fromEntries(url.searchParams) });
    return Response.json({ ok: true, value: answer });
  });
  source.client = createClient(endpoint, 'test-key', { auth: { persistSession: false } });
  const identity = vi.spyOn(source.client.auth, 'getSession').mockResolvedValue({ data: { session: session('first') }, error: null });
  return { gateway: createLiveGateway(), requests, identity };
}

afterEach(() => {
  source.client = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('reads public event details and bounded owner orders through one scoped Edge GET', async () => {
  const withReturn = { ...active, returnOrder: active.orders[0] };
  const { gateway, requests } = connect(withReturn);
  expect(gateway.crossovers).toBeTypeOf('function');
  await expect(gateway.crossovers!({ messageId: 42, beforeOrder: cursor, orderId: cursor })).resolves.toEqual(withReturn);
  expect(requests).toEqual([{
    pathname: '/functions/v1/crossovers', method: 'GET', query: { message_id: '42', before_order: cursor, order_id: cursor },
  }]);
});

test('keeps a missing event distinct from ended and preserves the archived owner order', async () => {
  const hidden = { serverNowMs: endMs, event: null, orders: [], nextOrderCursor: null, returnOrder: null };
  await expect(connect(hidden).gateway.crossovers!()).resolves.toEqual(hidden);
  const ended = {
    ...active, serverNowMs: endMs, event: { ...active.event, days: 3, earned: true, phase: 'ended', checkoutOpen: false },
  };
  await expect(connect(ended).gateway.crossovers!({ messageId: 42 })).resolves.toEqual(ended);
});

test('rejects a mismatched phase, malformed offer and misleading progress', async () => {
  for (const event of [
    { ...active.event, phase: 'announced' },
    { ...active.event, offers: [{ ...active.event.offers[0], currency: 'EUR' }] },
    { ...active.event, days: 4 },
  ]) await expect(connect({ ...active, event }).gateway.crossovers!()).rejects.toMatchObject({ code: 'unavailable' });
});

test('rejects the previous owner’s private event details when the session changes during its read', async () => {
  const { gateway, identity } = connect(active);
  identity.mockResolvedValueOnce({ data: { session: session('first') }, error: null })
    .mockResolvedValueOnce({ data: { session: session('second') }, error: null });
  expect(gateway.crossovers).toBeTypeOf('function');
  await expect(gateway.crossovers!()).rejects.toMatchObject({ code: 'unauthenticated' });
});
