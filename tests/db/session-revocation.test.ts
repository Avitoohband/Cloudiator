import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { sql, account, admin, resetIdentity, creation, directEdge } from '../fixtures/db.ts';
import type { Appearance } from '../../supabase/functions/_shared/domain/appearance.ts';

// S-05 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 9-10): the
// review suspected that an access token copied before a global sign-out keeps the victim's authority until it expires, because
// the fixtures mint JWTs without a real session. These cases use a real Auth session (a magic link verified by local Auth) and a
// real global sign-out, then reuse the copied tokens. Tokens live only in memory: no assertion here is ever given a token or an
// object that holds one, so a failure cannot print it.
const LOOK_A: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
const LOOK_B: Appearance = { body: 'male', hair: 'bald', skin: 4, hairColor: 0, cloth: 7 };
const editors: string[] = [];
/** A fresh Data API client that keeps no session and never refreshes one in the background. */
const freshClient = (token?: string) => createClient(process.env.LOCAL_API_URL!, process.env.LOCAL_ANON_KEY!, {
  ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}), auth: { persistSession: false, autoRefreshToken: false } });
/** The claims of a JWT, decoded in memory only. */
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
const sessions = async (userId: string) => (await sql`select count(*)::int as n from auth.sessions where user_id=${userId}`)[0].n as number;
const receipts = async (ownerId: string) => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${ownerId}`)[0].n as number;
const look = async (ownerId: string) => (await sql`select appearance from public.gladiators where owner_id=${ownerId}`)[0]?.appearance as Appearance | undefined;
const gameInfo = (token: string) => directEdge(token, { tab: 'wiki', action: 'read' }, undefined, 'game-info');

/**
 * A real Auth session for a Google account: local Auth issues a magic link for the account's email and verifies it on a fresh
 * client, which returns a real access and refresh token pair. The account's app_metadata then names Google again, as a Google
 * sign-in leaves it (the Edge verifier requires it). The access token's session_id names a live row of auth.sessions.
 */
async function realSession(): Promise<{ id: string; email: string; accessToken: string; refreshToken: string; sessionId: string }> {
  const { id, email } = await account('google');
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  expect(link.error, 'generateLink').toBeNull();
  const signedIn = await freshClient().auth.verifyOtp({ token_hash: link.data.properties!.hashed_token, type: 'magiclink' });
  expect(signedIn.error, 'verifyOtp').toBeNull();
  const accessToken = signedIn.data.session?.access_token, refreshToken = signedIn.data.session?.refresh_token;
  expect(typeof accessToken === 'string' && typeof refreshToken === 'string', 'a session with both tokens').toBe(true);
  const updated = await admin.auth.admin.updateUserById(id, { app_metadata: { provider: 'google', providers: ['google'] } });
  expect(updated.error, 'updateUserById').toBeNull();
  const { session_id: sessionId, sub } = claims(accessToken!);
  expect(sub === id && typeof sessionId === 'string', 'the token names the account and a session').toBe(true);
  expect((await sql`select count(*)::int as n from auth.sessions where id=${sessionId as string} and user_id=${id}`)[0].n).toBe(1);
  return { id, email, accessToken: accessToken!, refreshToken: refreshToken!, sessionId: sessionId as string };
}
/** The real session's gladiator, created through the real Edge path with LOOK_A. */
async function withGladiator(session: { accessToken: string }) {
  const created = directEdge(session.accessToken, { ...creation('Session ' + randomUUID().slice(0, 8)), appearance: LOOK_A });
  expect({ status: created.status, ok: created.body.ok }, 'create-character').toEqual({ status: 200, ok: true });
}
async function signOutEverywhere(session: { id: string; accessToken: string }) {
  const { error } = await admin.auth.admin.signOut(session.accessToken, 'global');
  expect(error, 'global sign-out').toBeNull();
  expect(await sessions(session.id), 'sessions left after global sign-out').toBe(0);
}

describe('session revocation with a real Auth session (S-05)', () => {
  beforeAll(resetIdentity);
  afterAll(async () => {
    if (editors.length) await sql`delete from private.game_info_editors where user_id in ${sql(editors)}`;
    await sql.end();
  });

  it('a real session reaches game-command, game-info and the owner read before sign-out (S-05 baseline)', async () => {
    const session = await realSession();
    await withGladiator(session);
    // Signed in but not an editor: Game Info answers forbidden.
    expect(gameInfo(session.accessToken)).toMatchObject({ status: 403, body: { ok: false, code: 'forbidden' } });
    const owner = await freshClient(session.accessToken).from('owner_state').select('state').maybeSingle();
    expect(owner.error).toBeNull();
    expect(owner.data?.state?.appearance).toEqual(LOOK_A);
  });

  it('after global sign-out the copied access token is refused by game-command and game-info, and writes nothing (S-05)', async () => {
    const session = await realSession();
    await withGladiator(session);
    // An editor, so that Game Info's answer tells an accepted token (200) from a refused one (403).
    editors.push(session.id);
    await sql`insert into private.game_info_editors (user_id) values (${session.id})`;
    expect(gameInfo(session.accessToken)).toMatchObject({ status: 200, body: { ok: true } });
    const before = await receipts(session.id);
    await signOutEverywhere(session);
    expect(directEdge(session.accessToken, { kind: 'presence', operationId: randomUUID() }), 'presence')
      .toMatchObject({ status: 401, body: { ok: false, code: 'unauthenticated' } });
    expect(directEdge(session.accessToken, { kind: 'change-appearance', operationId: randomUUID(), appearance: LOOK_B }), 'change-appearance')
      .toMatchObject({ status: 401, body: { ok: false, code: 'unauthenticated' } });
    expect(await receipts(session.id)).toBe(before);
    expect(await look(session.id)).toEqual(LOOK_A);
    expect(gameInfo(session.accessToken), 'game-info').toMatchObject({ status: 403, body: { ok: false, code: 'forbidden' } });
  });

  it('after global sign-out the refresh token cannot renew the session (S-05)', async () => {
    const session = await realSession();
    await signOutEverywhere(session);
    const renewed = await freshClient().auth.refreshSession({ refresh_token: session.refreshToken });
    expect(renewed.error !== null, 'refresh refused').toBe(true);
    expect(renewed.data.session === null, 'no session').toBe(true);
    expect(await sessions(session.id)).toBe(0);
  });

  it('after global sign-out an owner-only Data API read with the copied token is answered until the token expires (S-05, accepted residual)', async () => {
    const session = await realSession();
    await withGladiator(session);
    await signOutEverywhere(session);
    // Characterization: PostgREST checks the token's signature and expiry (jwt_expiry 3600 s locally), not the Auth session.
    const owner = await freshClient(session.accessToken).from('owner_state').select('state').maybeSingle();
    expect(owner.error).toBeNull();
    expect(owner.data?.state?.appearance).toEqual(LOOK_A);
  });
});
