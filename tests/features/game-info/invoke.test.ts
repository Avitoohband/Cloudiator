import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Patch 2.0.8 (Task 7): the one call to the `game-info` Edge function behind the Game Info editor tabs. The posted body and the timeout
// go to `functions.invoke`; a refusal is its HTTP status's code, with its reason from the JSON body only when the caller lists it; no
// client, a thrown error, a success that is not `{ ok: true }` and a call that outlasts its timeout are all unavailable.
type Client = { functions: { invoke: (...args: never[]) => unknown } } | null;
const browser = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../../../src/lib/api/client', () => ({ getBrowserClient: () => browser.client as Client }));

const { invokeGameInfo } = await import('../../../src/features/game-info/invoke');

const calls: unknown[][] = [];
const answers = (answer: () => Promise<{ data: unknown; error: unknown }>) => {
  browser.client = { functions: { invoke: (...args: unknown[]) => { calls.push(args); return answer(); } } };
};
const ok = (data: unknown) => answers(async () => ({ data, error: null }));
const refused = (status: number, body: unknown) => answers(async () => ({ data: null,
  error: Object.assign(new Error('Edge Function returned a non-2xx status code'),
    { context: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }) }) }));
const body = { tab: 'codes', action: 'list' };
const REASONS = ['uses', 'daily-cap'] as const;

afterEach(() => { browser.client = null; calls.length = 0; vi.useRealTimers(); });

describe('invokeGameInfo', () => {
  it('posts the body with the default timeout and answers the data', async () => {
    ok({ ok: true, items: [] });
    expect(await invokeGameInfo(body)).toEqual({ ok: true, data: { ok: true, items: [] } });
    expect(calls).toEqual([['game-info', { body, timeout: 20_000 }]]);
  });

  it('passes a timeout of the caller\'s own', async () => {
    ok({ ok: true });
    await invokeGameInfo(body, { timeoutMs: 5_000 });
    expect(calls).toEqual([['game-info', { body, timeout: 5_000 }]]);
  });

  it.each([[400, 'invalid'], [403, 'forbidden'], [404, 'not-found'], [409, 'conflict'], [429, 'rate-limited'],
    [401, 'unavailable'], [500, 'unavailable'], [503, 'unavailable']])('names status %i %s', async (status, code) => {
    refused(status, { ok: false });
    expect(await invokeGameInfo(body)).toEqual({ ok: false, code });
  });

  it('is unavailable without a browser client', async () => {
    expect(await invokeGameInfo(body)).toEqual({ ok: false, code: 'unavailable' });
  });

  it('is unavailable for a thrown error and for an error with no answer', async () => {
    answers(async () => { throw new Error('network'); });
    expect(await invokeGameInfo(body)).toEqual({ ok: false, code: 'unavailable' });
    answers(async () => ({ data: null, error: new Error('Failed to send a request to the Edge Function') }));
    expect(await invokeGameInfo(body)).toEqual({ ok: false, code: 'unavailable' });
  });

  it('is unavailable for a success that is not a record with ok true', async () => {
    for (const data of [null, undefined, 'ok', [], {}, { ok: false }, { ok: 'true' }, Object.assign([], { ok: true })]) {
      ok(data);
      expect(await invokeGameInfo(body), JSON.stringify(data)).toEqual({ ok: false, code: 'unavailable' });
    }
  });

  it('keeps a listed reason', async () => {
    refused(400, { ok: false, code: 'invalid', reason: 'uses' });
    expect(await invokeGameInfo(body, { reasons: REASONS })).toEqual({ ok: false, code: 'invalid', reason: 'uses' });
    refused(429, { ok: false, code: 'rate-limited', reason: 'daily-cap' });
    expect(await invokeGameInfo(body, { reasons: REASONS })).toEqual({ ok: false, code: 'rate-limited', reason: 'daily-cap' });
  });

  it('drops an unknown reason, a body it cannot read, and any reason the caller did not ask for', async () => {
    for (const answer of [{ reason: 'made-up' }, { reason: 7 }, 'not json', null]) {
      refused(400, answer);
      expect(await invokeGameInfo(body, { reasons: REASONS }), JSON.stringify(answer)).toStrictEqual({ ok: false, code: 'invalid' });
    }
    refused(400, { reason: 'uses' });
    expect(await invokeGameInfo(body)).toStrictEqual({ ok: false, code: 'invalid' });
  });

  it('drops a reason when the code is unavailable', async () => {
    refused(503, { ok: false, reason: 'uses' });
    expect(await invokeGameInfo(body, { reasons: REASONS })).toStrictEqual({ ok: false, code: 'unavailable' });
  });

  it('a hung call answers unavailable after its timeout', async () => {
    vi.useFakeTimers();
    // The real client, over a fetch that answers only when its request is aborted.
    const hung = vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    browser.client = createClient('http://127.0.0.1:54321', 'sb_publishable_test',
      { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: hung as typeof fetch } });
    let answered: unknown = null;
    void invokeGameInfo(body).then(result => { answered = result; });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(hung).toHaveBeenCalledTimes(1);
    expect(answered).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toEqual({ ok: false, code: 'unavailable' });
  });
});
