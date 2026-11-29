import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { authFetch, createAuthAdmission } from '../../supabase/functions/_shared/backend/auth-admission.ts';

const actor = { userId: '11111111-1111-4111-8111-111111111111' };
const request = (token = 'Bearer member') => new Request('https://game.example', { headers: { Authorization: token } });

it('refuses extra verification while Auth is saturated and resumes when capacity returns', async () => {
  const release: { pending?: () => void } = {};
  const gate = new Promise<void>(resolve => { release.pending = resolve; });
  const verifyActor = vi.fn(async () => {
    await gate;
    return actor;
  });
  const admit = createAuthAdmission(verifyActor, () => 0);
  const pending = Array.from({ length: 16 }, () => admit(request()));
  expect(await admit(request())).toEqual({ code: 'rate-limited', retryAfterMs: 25 });
  expect(verifyActor).toHaveBeenCalledTimes(16);
  release.pending!();
  expect(await Promise.all(pending)).toEqual(Array.from({ length: 16 }, () => ({ actor })));
  expect(await admit(request())).toEqual({ actor });
});

it('propagates a five-second deadline to the Supabase Auth fetch', async () => {
  const expired = AbortSignal.abort(new DOMException('Timed out', 'TimeoutError'));
  const clock = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(expired);
  const transport = vi.fn<typeof fetch>(async (_input, init) => {
    init?.signal?.throwIfAborted();
    return Response.json({ id: actor.userId, is_anonymous: false, app_metadata: { provider: 'google' },
      identities: [{ provider: 'google' }] });
  });
  vi.stubGlobal('fetch', transport);
  try {
    const client = createClient('https://auth.example', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: authFetch },
    });
    const admit = createAuthAdmission(makeVerifier(client), () => 0);
    expect(await admit(request())).toEqual({ code: 'unauthenticated' });
    expect(clock).toHaveBeenCalledWith(5000);
    expect(transport).toHaveBeenCalledOnce();
    expect(transport.mock.calls[0][1]?.signal).toBe(expired);
    expect(new URL(String(transport.mock.calls[0][0])).pathname).toBe('/auth/v1/user');
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});
