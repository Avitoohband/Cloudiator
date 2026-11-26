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
  expect(fulfill).toHaveBeenCalledWith(expect.objectContaining({
    status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'unavailable' }),
  }));
  expect(live.requests).toEqual([]);
  await expect(call('plan-deep')).rejects.toThrow('Unexpected live transport request POST /functions/v1/game-command');
});
