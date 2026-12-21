import type { BrowserContext, Route } from '@playwright/test';
import { expect, test, vi } from 'vitest';
import { emptyWorld, routeLiveReads, SUPABASE_URL } from '../browser/live-routes';

test('the shared browser transport serves an absent pass at the fixture UTC day', async () => {
  const now = Date.UTC(2026, 11, 7);
  const register = vi.fn<(pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>>();
  const context = { pages: () => [], on: vi.fn(), route: register } as unknown as BrowserContext;
  const live = await routeLiveReads(context, { world: emptyWorld(now), serverNowMs: () => now });
  const [[pattern, dispatch]] = register.mock.calls;
  expect(pattern).toBe(`${SUPABASE_URL}/**`);

  const fulfill = vi.fn();
  const call = (method: string) => dispatch({
    request: () => ({ method: () => method, url: () => `${SUPABASE_URL}/functions/v1/season-pass` }), fulfill,
  } as unknown as Route);
  await call('GET');
  expect(fulfill).toHaveBeenCalledWith(expect.objectContaining({
    status: 200, headers: expect.objectContaining({ 'access-control-allow-origin': '*' }), contentType: 'application/json',
  }));
  expect(JSON.parse(fulfill.mock.calls[0][0].body)).toEqual({ ok: true, value: {
    phase: 'empty', utcDay: '2026-12-07', remainingDays: 0, checkoutOpen: false, season: null, progress: null,
  } });
  expect(live.requests).toEqual([]);
  await expect(call('POST')).rejects.toThrow('Unexpected live transport request POST /functions/v1/season-pass');
});

test('the shared browser transport handles the Deep read and leaves booking mutations to the spec', async () => {
  const now = Date.UTC(2026, 11, 7);
  const register = vi.fn<(pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>>();
  const context = { pages: () => [], on: vi.fn(), route: register } as unknown as BrowserContext;
  const live = await routeLiveReads(context, { world: emptyWorld(now) });
  const [[, dispatch]] = register.mock.calls;
  const fulfill = vi.fn<Route['fulfill']>().mockResolvedValue(undefined);
  const call = (kind: string) => dispatch({
    request: () => ({ method: () => 'POST', url: () => `${SUPABASE_URL}/functions/v1/game-command`,
      postDataJSON: () => ({ kind }) }), fulfill,
  } as unknown as Route);
  await call('read-deep');
  await call('read-rotations');
  expect(fulfill).toHaveBeenCalledTimes(2);
  expect(fulfill).toHaveBeenCalledWith(expect.objectContaining({
    status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'unavailable' }),
  }));
  expect(live.requests).toEqual([]);
  await expect(call('plan-deep')).rejects.toThrow('Unexpected live transport request POST /functions/v1/game-command');
  await expect(call('save-rotation')).rejects.toThrow('Unexpected live transport request POST /functions/v1/game-command');
});

test('the shared browser transport answers background home notices and leaves room reads to the feature fixture', async () => {
  const register = vi.fn<(pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>>();
  const context = { pages: () => [], on: vi.fn(), route: register } as unknown as BrowserContext;
  const live = await routeLiveReads(context, { world: emptyWorld() });
  const [[, dispatch]] = register.mock.calls;
  const token = 'fixture.' + Buffer.from(JSON.stringify({ sub: 'account-id' })).toString('base64url') + '.fixture';
  const call = async (pane: string, bearer?: string) => {
    const fulfill = vi.fn<(response: { status: number; body: string }) => Promise<void>>(async () => {});
    await dispatch({ request: () => ({
      method: () => 'POST', url: () => SUPABASE_URL + '/functions/v1/game-command',
      headers: () => bearer ? { authorization: 'Bearer ' + bearer } : {},
      postDataJSON: () => ({ kind: 'read-homes', pane }),
    }), fulfill } as unknown as Route);
    return { status: fulfill.mock.calls[0][0].status, body: JSON.parse(fulfill.mock.calls[0][0].body) };
  };
  expect(await call('notifications', token)).toEqual({ status: 200, body: { ok: true, value: {
    rows: [], nextCursor: null, unread: { count: 0, latestAtMs: null },
  } } });
  expect(await call('notifications')).toEqual({ status: 401, body: { ok: false, code: 'unauthenticated' } });
  expect(await call('notifications', 'invalid')).toEqual({ status: 401, body: { ok: false, code: 'unauthenticated' } });
  await expect(call('owner', token)).rejects.toThrow('Unexpected live transport request POST /functions/v1/game-command');
  expect(live.requests).toEqual([]);
});

// Patch 2.0.3 (SQL64, M56): the welcome gift's state view, the signed-in owner's alone; no row unless a spec sets the status.
test('the shared browser transport serves welcome_gift_state to its owner only, and no row by default (welcome gift)', async () => {
  const { liveRows } = await import('../browser/live-routes');
  const { ownerFixture } = await import('../fixtures/domain');
  const now = Date.UTC(2026, 11, 9), world = emptyWorld(now), params = new URLSearchParams('select=status&limit=1');
  const state = (reader: string | null, welcomeGift?: 'ready' | 'claimed' | 'none') =>
    ({ world, owner: ownerFixture, now, reader, data: { world, ownerAccountId: 'owner', ...(welcomeGift ? { welcomeGift } : {}) } });
  expect(liveRows('welcome_gift_state', params, state('owner', 'ready'))).toEqual([{ status: 'ready' }]);
  expect(liveRows('welcome_gift_state', params, state('owner'))).toEqual([]);
  expect(liveRows('welcome_gift_state', params, state('someone-else', 'ready'))).toEqual([]);
  expect(liveRows('welcome_gift_state', params, state(null, 'ready'))).toBe('refused');
});

// Patch 2.0.5 (SQL72, M63): the open gifts view, the signed-in owner's alone; no row unless a spec sets gifts.
test('the shared browser transport serves open_gifts to its owner only, and no row by default (gifts)', async () => {
  const { liveRows } = await import('../browser/live-routes');
  const { ownerFixture } = await import('../fixtures/domain');
  const now = Date.UTC(2026, 11, 22), world = emptyWorld(now), params = new URLSearchParams('select=gift_id,title,message,gold,health_potions,stamina_potions,refill_stamina,closes_at_ms&limit=10');
  const gift = { giftId: 'frozen-day-2026-12', title: 'Sorry for the frozen day', message: 'Here is a gift.', gold: 200, healthPotions: 3, staminaPotions: 3,
    refillStamina: true, closesAtMs: 1799107200000 };
  const state = (reader: string | null, gifts?: readonly typeof gift[]) =>
    ({ world, owner: ownerFixture, now, reader, data: { world, ownerAccountId: 'owner', ...(gifts ? { gifts } : {}) } });
  expect(liveRows('open_gifts', params, state('owner', [gift]))).toEqual([{ gift_id: gift.giftId, title: gift.title, message: gift.message, gold: 200,
    health_potions: 3, stamina_potions: 3, refill_stamina: true, closes_at_ms: gift.closesAtMs }]);
  expect(liveRows('open_gifts', params, state('owner'))).toEqual([]);
  expect(liveRows('open_gifts', params, state('someone-else', [gift]))).toEqual([]);
  expect(liveRows('open_gifts', params, state(null, [gift]))).toBe('refused');
});
