import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { formatPrice, isApprovalUrl } from '../../src/lib/api/payments';
import { clearPayPalReturn, openApproval, readPayPalReturn } from '../../src/features/supporter/paypal-return';

const orderId = '22222222-2222-4222-8222-222222222222';
const actorId = '11111111-1111-4111-8111-111111111111';
const supabaseUrl = 'https://cloudiator.supabase.co';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function setup(load: typeof fetch = async () => json([])) {
  let session = { user: { id: actorId }, access_token: crypto.randomUUID(), expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session | null;
  const client = createClient(supabaseUrl, crypto.randomUUID(), { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: load } });
  vi.spyOn(client.auth, 'getSession').mockImplementation(async () => session ? { data: { session }, error: null } : { data: { session: null }, error: null });
  holder.client = client;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabaseUrl); vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', crypto.randomUUID());
  return { client, account: (id: string | null) => { session = id && session ? { ...session, user: { ...session.user, id } } : null; },
    expired: () => { if (session) session.expires_at = 0; } };
}
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('payment reads and checkout', () => {
  it('requires a configured signed-in backend and does not send an expired session', async () => {
    const gateway = createLiveGateway(); const fetchFn = vi.fn(); vi.stubGlobal('fetch', fetchFn);
    expect(await gateway.checkout({ action: 'create', sku: 'camp-dog' })).toEqual({ ok: false, code: 'unavailable' });
    await expect(gateway.supporterShop()).rejects.toMatchObject({ code: 'unavailable' });
    const api = setup(); api.expired();
    expect(await gateway.checkout({ action: 'create', sku: 'camp-dog' })).toEqual({ ok: false, code: 'unauthenticated' }); expect(fetchFn).not.toHaveBeenCalled();
  });
  it('posts exactly the CheckoutRequest with a session bearer and never a browser-owned price', async () => {
    setup(); const calls: { url: string; body: unknown; authenticated: boolean }[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      calls.push({ url: input, body: JSON.parse(String(init.body)), authenticated: new Headers(init.headers).get('Authorization')?.startsWith('Bearer ') ?? false });
      return json({ ok: true, orderId, status: 'open', approvalUrl: 'https://www.paypal.com/checkoutnow?token=ORDER1' });
    });
    const gateway = createLiveGateway();
    for (const request of [{ action: 'create', sku: 'camp-dog' }, { action: 'capture', orderId }, { action: 'cancel', orderId }] as const) {
      expect((await gateway.checkout(request)).ok).toBe(true);
      expect(calls.at(-1)).toEqual({ url: supabaseUrl + '/functions/v1/payment-checkout', body: request, authenticated: true });
    }
    expect(await gateway.checkout({ action: 'create', sku: 'camp-dog', price: 1 } as Parameters<typeof gateway.checkout>[0])).toEqual({ ok: false, code: 'invalid' });
    expect(calls).toHaveLength(3);
  });
  it('discards a checkout answer when the account changes during the request', async () => {
    const api = setup();
    vi.stubGlobal('fetch', async () => { api.account(crypto.randomUUID()); return json({ ok: true, orderId, status: 'paid' }); });
    expect(await createLiveGateway().checkout({ action: 'capture', orderId })).toEqual({ ok: false, code: 'unavailable' });
  });
  it('discards an old answer across sign-out and sign-in even if the same account returns', async () => {
    const api = setup(); let changed: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
    vi.spyOn(api.client.auth, 'onAuthStateChange').mockImplementation(listener => {
      changed = listener; return { data: { subscription: { id: 'test', callback: listener, unsubscribe: () => {} } } };
    });
    const gateway = createLiveGateway(); gateway.subscribeSession!(() => {});
    vi.stubGlobal('fetch', async () => { changed!('SIGNED_OUT', null); changed!('SIGNED_IN', { user: { id: actorId } } as Session); return json({ ok: true, orderId, status: 'paid' }); });
    expect(await gateway.checkout({ action: 'capture', orderId })).toEqual({ ok: false, code: 'unavailable' });
  });
  it.each(['owned', 'paused', 'daily-limit', 'action-limit', 'rate-limited'] as const)('preserves the stable %s refusal', async code => {
    setup(); vi.stubGlobal('fetch', async () => json({ ok: false, code, retryAfterMs: 1000 }, code === 'rate-limited' ? 429 : 409));
    expect(await createLiveGateway().checkout({ action: 'create', sku: 'camp-dog' })).toEqual({ ok: false, code, retryAfterMs: 1000 });
  });
  it('preserves the wrong-code limit refusal from a coupon redemption', async () => {
    setup();
    const command = { kind: 'redeem-coupon', operationId: orderId, code: 'CAMP-2026-GIFT' } as const;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      expect(input).toBe(supabaseUrl + '/functions/v1/game-command');
      expect(JSON.parse(String(init.body))).toEqual(command);
      return json({ ok: false, code: 'coupon-wrong-code-limit' }, 409);
    });
    await expect(createLiveGateway().command(command)).resolves.toEqual({ ok: false, code: 'coupon-wrong-code-limit' });
  });
  it('rejects malformed successes, another order id and an untrusted approval URL', async () => {
    setup(); const gateway = createLiveGateway();
    for (const body of [{ ok: true, orderId, status: 'unknown' }, { ok: true, orderId: 'invalid', status: 'open' },
      { ok: true, orderId: crypto.randomUUID(), status: 'paid' }, { ok: true, orderId, status: 'open', approvalUrl: 'https://evil.example/checkout' }, { ok: false, code: 'provider-text' }]) {
      vi.stubGlobal('fetch', async () => json(body));
      expect(await gateway.checkout({ action: 'capture', orderId })).toEqual({ ok: false, code: 'unavailable' });
    }
  });
  it.each([{ code: 'invalid', status: 400 }, { code: 'not-found', status: 404 }])('reads only the legacy catalog, checkout flag and newest 20 own orders on a $status compatibility response', async ({ code, status }) => {
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async () => json({ ok: false, code }, status));
    setup(async input => {
      const url = new URL(String(input)); requests.push(url);
      if (url.pathname.endsWith('/paid_catalog')) return json([{ sku: 'supporter-banner', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1 }]);
      if (url.pathname.endsWith('/payment_settings')) return json({ checkout_enabled: false });
      if (url.pathname.endsWith('/payment_orders')) return json([{ id: orderId, sku: 'supporter-banner', amount_minor: 299, currency: 'USD', status: 'paid',
        created_at_ms: '1794900000000', paid_at_ms: '1794900001000', closed_at_ms: null }]);
      throw Error('unexpected table');
    });
    expect(await createLiveGateway().supporterShop()).toEqual({ catalog: [{ sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 }],
      checkoutOpen: false, orders: [{ id: orderId, sku: 'supporter-banner', amountMinor: 299, currency: 'USD', status: 'paid', createdAtMs: 1794900000000,
        paidAtMs: 1794900001000, closedAtMs: null }] });
    const orders = requests.find(url => url.pathname.endsWith('/payment_orders'))!;
    expect(orders.searchParams.get('limit')).toBe('20'); expect(orders.searchParams.get('order')).toContain('created_at_ms.desc');
    // The authenticated role has SELECT(checkout_enabled) only; filtering on singleton would require an ungranted column.
    expect(requests.find(url => url.pathname.endsWith('/payment_settings'))!.searchParams.has('singleton')).toBe(false);
    for (const url of requests) expect(url.searchParams.get('select')).not.toMatch(/\*|payer|provider|capture|environment|secret/i);
  });
  const shopRead = (catalog: unknown[]) => ({ ok: true, value: { checkout_enabled: true, catalog, orders: [] } });
  it('parses the v3 catalog with weapon skins, dyes with a renown price and packs', async () => {
    setup();
    vi.stubGlobal('fetch', vi.fn(async () => json(shopRead([
      { sku: 'weapon-skin:firebird-sword', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1 },
      { sku: 'dye:gold', amount_minor: 99, currency: 'USD', renown_price: 200, max_per_account: 1 },
      { sku: 'dye-pack:metals', amount_minor: 199, currency: 'USD', renown_price: null, max_per_account: 1 }]))));
    const read = await createLiveGateway().supporterShop();
    expect(read.catalog.map(row => [row.sku, row.renownPrice])).toEqual([['weapon-skin:firebird-sword', null], ['dye:gold', 200], ['dye-pack:metals', null]]);
  });
  it.each(['weapon-skin:firebird-sword', 'dye-pack:metals', 'skin:ashroad-ronin', 'dye:gold-x'])('still refuses a renown price on %s', async sku => {
    setup();
    vi.stubGlobal('fetch', vi.fn(async () => json(shopRead([{ sku, amount_minor: 399, currency: 'USD', renown_price: 200, max_per_account: 1 }]))));
    await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('refuses a dye with a zero or fractional renown price', async () => {
    for (const renown_price of [0, 1.5]) {
      setup();
      vi.stubGlobal('fetch', vi.fn(async () => json(shopRead([{ sku: 'dye:gold', amount_minor: 99, currency: 'USD', renown_price, max_per_account: 1 }]))));
      await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: 'unavailable' });
    }
  });
  // 2.0.7: the v4 catalog adds the cats, the owl and the coats.
  it('parses the v4 catalog with the cats, the owl and the coats', async () => {
    setup();
    vi.stubGlobal('fetch', vi.fn(async () => json(shopRead([
      { sku: 'winged-cat', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1 },
      { sku: 'owl', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1 },
      { sku: 'coat:owl:snowy', amount_minor: 199, currency: 'USD', renown_price: null, max_per_account: 1 }]))));
    expect((await createLiveGateway().supporterShop()).catalog.map(row => [row.sku, row.amountMinor])).toEqual([['winged-cat', 399], ['owl', 399], ['coat:owl:snowy', 199]]);
  });
  it.each(['coat:owl:tawny', 'coat:bat:ink', 'bat'])('still refuses a pet or coat the game does not know: %s', async sku => {
    setup();
    vi.stubGlobal('fetch', vi.fn(async () => json(shopRead([{ sku, amount_minor: 199, currency: 'USD', renown_price: null, max_per_account: 1 }]))));
    await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: 'unavailable' });
  });
  it.each([[400, 'invalid'], [404, 'not-found']] as const)('asks for version 3 when the handler answers version 4 with %i %s', async (status, code) => {
    setup();
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); bodies.push(body);
      return body.version === 4 ? json({ ok: false, code }, status)
        : json(shopRead([{ sku: 'dye:gold', amount_minor: 99, currency: 'USD', renown_price: 200, max_per_account: 1 }]));
    }));
    expect((await createLiveGateway().supporterShop()).catalog.map(row => row.sku)).toEqual(['dye:gold']);
    expect(bodies).toEqual([{ kind: 'read-supporter-shop', version: 4 }, { kind: 'read-supporter-shop', version: 3 }]);
  });
  it('falls back to the bare shop read when the handler refuses versions 4 and 3', async () => {
    setup();
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); bodies.push(body);
      return 'version' in body ? json({ ok: false, code: 'invalid' }, 400)
        : json(shopRead([{ sku: 'camp-dog', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1 }]));
    }));
    expect((await createLiveGateway().supporterShop()).catalog.map(row => row.sku)).toEqual(['camp-dog']);
    expect(bodies).toEqual([{ kind: 'read-supporter-shop', version: 4 }, { kind: 'read-supporter-shop', version: 3 }, { kind: 'read-supporter-shop' }]);
  });
  it('reads published skins and own receipts with one verified shop request and accepts no caller price or actor', async () => {
    const dataApi = vi.fn(async () => json([]));
    setup(dataApi);
    const request = vi.fn(async (input: string, init: RequestInit) => {
      expect(input).toBe(supabaseUrl + '/functions/v1/game-command');
      expect(init.method).toBe('POST');
      expect(new Headers(init.headers).get('authorization')).toMatch(/^Bearer /);
      expect(JSON.parse(String(init.body))).toEqual({ kind: 'read-supporter-shop', version: 4 });
      return json({ ok: true, value: {
        checkout_enabled: false,
        catalog: [{ sku: 'skin:ashroad-ronin', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1 }],
        orders: [{ id: orderId, sku: 'skin:ashroad-ronin', amount_minor: 299, currency: 'USD', status: 'refunded',
          created_at_ms: 100, paid_at_ms: 200, closed_at_ms: 300 }],
      } });
    });
    vi.stubGlobal('fetch', request);
    expect(await createLiveGateway().supporterShop()).toEqual({ checkoutOpen: false,
      catalog: [{ sku: 'skin:ashroad-ronin', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 }],
      orders: [{ id: orderId, sku: 'skin:ashroad-ronin', amountMinor: 299, currency: 'USD', status: 'refunded', createdAtMs: 100, paidAtMs: 200, closedAtMs: 300 }],
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(dataApi).not.toHaveBeenCalled();
  });
  it.each([{ code: 'unauthenticated', status: 401 }, { code: 'invalid', status: 403 }, { code: 'unavailable', status: 503 }])(
    'does not bypass a versioned shop $status refusal with legacy reads', async ({ code, status }) => {
      const dataApi = vi.fn(async () => json([]));
      setup(dataApi);
      vi.stubGlobal('fetch', async () => json({ ok: false, code }, status));
      await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: status === 401 ? 'unauthenticated' : 'unavailable' });
      expect(dataApi).not.toHaveBeenCalled();
    });
  it.each([{ sku: 'skin:unreleased' }, { max_per_account: 2 }, { renown_price: 1 }])('rejects a versioned skin offer outside the published catalog contract: %j', async overrides => {
    setup();
    vi.stubGlobal('fetch', async () => json({ ok: true, value: { checkout_enabled: true, orders: [], catalog: [
      { sku: 'skin:ashroad-ronin', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1, ...overrides },
    ] } }));
    await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('discards an owner read after a session switch', async () => {
    const api = setup(async input => {
      api.account(crypto.randomUUID());
      return String(input).includes('payment_settings') ? json({ checkout_enabled: false }) : json([]);
    });
    vi.stubGlobal('fetch', async () => { api.account(crypto.randomUUID()); return json({ ok: false, code: 'not-found' }, 404); });
    await expect(createLiveGateway().supporterShop()).rejects.toMatchObject({ code: 'unauthenticated' });
  });
  it('returns the seeded fixture shop and refuses fixture checkout', async () => {
    const gateway = createFixtureGateway(); const read = await gateway.supporterShop();
    expect(read).toEqual({ checkoutOpen: true, orders: [], catalog: [
      { sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 },
    ] });
    expect(await gateway.checkout({ action: 'create', sku: 'camp-dog' })).toEqual({ ok: false, code: 'unavailable' });
    read.catalog[0].amountMinor = 1; expect((await gateway.supporterShop()).catalog[0].amountMinor).toBe(299);
  });
});

describe('same-tab provider navigation', () => {
  it('formats minor units as the fixed USD display', () => { expect(formatPrice(299, 'USD')).toBe('$2.99'); expect(formatPrice(199, 'USD')).toBe('$1.99'); });
  it.each(['https://www.paypal.com/checkoutnow', 'https://www.sandbox.paypal.com/checkoutnow'])('accepts only the exact HTTPS provider origin %s', url => {
    expect(isApprovalUrl(url, supabaseUrl)).toBe(true);
  });
  it.each(['http://www.paypal.com/checkoutnow', 'https://www.paypal.com.evil.example/checkoutnow', 'javascript:alert(1)',
    'https://user@www.paypal.com/checkoutnow', 'https://www.paypal.com:444/checkoutnow', 'http://127.0.0.1:54399/checkoutnow',
    '//www.paypal.com/checkoutnow', ' https://www.paypal.com/checkoutnow'])('rejects an unsafe approval URL %s with a hosted backend', url => {
    expect(isApprovalUrl(url, supabaseUrl)).toBe(false);
  });
  it('allows HTTP loopback only with a loopback backend', () => {
    expect(isApprovalUrl('http://127.0.0.1:54399/checkoutnow', 'http://127.0.0.1:54321')).toBe(true);
    expect(isApprovalUrl('http://localhost:54399/checkoutnow', 'http://localhost:54321')).toBe(true);
    expect(isApprovalUrl('http://host.docker.internal:54399/checkoutnow', 'http://127.0.0.1:54321')).toBe(false);
    expect(isApprovalUrl('http://localhost.evil.example/checkoutnow', 'http://127.0.0.1:54321')).toBe(false);
  });
  it('assigns the current tab and removes all provider query data with replaceState', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabaseUrl);
    const assign = vi.fn(), replaceState = vi.fn(); vi.stubGlobal('window', { location: { assign }, history: { replaceState } });
    expect(openApproval('https://www.paypal.com/checkoutnow')).toBe(true); expect(assign).toHaveBeenCalledWith('https://www.paypal.com/checkoutnow');
    expect(openApproval('https://evil.example/checkoutnow')).toBe(false); expect(assign).toHaveBeenCalledTimes(1);
    clearPayPalReturn(); expect(replaceState).toHaveBeenCalledWith(null, '', '/game/');
  });
  it('reads only a UUID local reference, ignoring token, payer and price', () => {
    for (const kind of ['return', 'cancel']) expect(readPayPalReturn(new URLSearchParams({ supporter: kind, order: orderId, token: 'FORGED', PayerID: 'FORGED', price: '0.01' }))).toEqual({ kind, orderId });
    for (const search of ['supporter=approved&order=' + orderId, 'supporter=return&order=invalid', 'supporter=return', 'order=' + orderId,
      `supporter=return&supporter=cancel&order=${orderId}`, `supporter=return&order=${orderId}&order=${orderId}`]) expect(readPayPalReturn(new URLSearchParams(search))).toBeNull();
  });
});
