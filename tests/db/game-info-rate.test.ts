import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, resetIdentity, directEdge } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createGameInfoHandler, createMcpVerifier } from '../../supabase/functions/_shared/backend/game-info.ts';

// S-03 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 5-6): every
// syntactically valid game-info request reached Auth and the service-role store RPC before the editor allowlist refused it, and
// the handler had no rate budget. Avi's decision of 2026-11-16: game-info charges the same atomic per-account budget as
// game-command (public.consume_command_rate, 60 a rolling minute, shared) after Auth and before the store RPC; the MCP credential has
// its own budget of 60 a rolling minute (public.consume_mcp_rate, private.mcp_attempts); over it HTTP 429
// `{ ok: false, code: 'rate-limited', retryAfterMs }`.
describe('Game Info rate budget (S-03)', () => {
  beforeEach(resetIdentity);
  afterAll(() => sql.end());

  it('answers 429 to a signed-in non-editor after 60 Game Info requests in a minute, through the real Edge path (S-03)', async () => {
    const player = await account();
    const startedAt = Date.now();
    const answers = Array.from({ length: 61 }, () => directEdge(player.token, { tab: 'wiki', action: 'read' }, undefined, 'game-info'));
    // The budget is 60 a rolling minute: a run slower than 50 s proves nothing about it.
    expect(Date.now() - startedAt, 'all 61 requests within 50 s').toBeLessThan(50_000);
    answers.slice(0, 60).forEach((answer, index) =>
      expect({ status: answer.status, body: answer.body }, `request ${index + 1}`).toEqual({ status: 403, body: { ok: false, code: 'forbidden' } }));
    const last = answers[60]!;
    expect({ status: last.status, body: last.body }, 'request 61').toEqual({ status: 429, body: { ok: false, code: 'rate-limited', retryAfterMs: expect.any(Number) } });
    expect(Number.isSafeInteger(last.body.retryAfterMs) && last.body.retryAfterMs > 0, 'a positive whole retryAfterMs').toBe(true);
  }, 90_000);

  it('shares the 60-a-minute budget with game-command: after 60 Game Info requests a presence is rate-limited too (S-03)', async () => {
    const player = await account();
    const startedAt = Date.now();
    const answers = Array.from({ length: 60 }, () => directEdge(player.token, { tab: 'wiki', action: 'read' }, undefined, 'game-info'));
    const presence = directEdge(player.token, { kind: 'presence', operationId: randomUUID() });
    expect(Date.now() - startedAt, 'all 61 requests within 50 s').toBeLessThan(50_000);
    answers.forEach((answer, index) =>
      expect({ status: answer.status, body: answer.body }, `game-info ${index + 1}`).toEqual({ status: 403, body: { ok: false, code: 'forbidden' } }));
    expect({ status: presence.status, body: presence.body }, 'the presence after them')
      .toEqual({ status: 429, body: { ok: false, code: 'rate-limited', retryAfterMs: expect.any(Number) } });
    expect(Number.isSafeInteger(presence.body.retryAfterMs) && presence.body.retryAfterMs > 0, 'a positive whole retryAfterMs').toBe(true);
    // The 60 Game Info requests are the account's 60 general attempts (no creation attempt), and they count as the owner's activity, as
    // every command does (consume_command_rate records the owner's signal).
    const [attempts] = await sql`select count(*) filter (where not is_creation)::int as general, count(*) filter (where is_creation)::int as creation
      from private.command_attempts where actor_id=${player.id}`;
    expect(attempts).toEqual({ general: 60, creation: 0 });
    expect((await sql`select count(*)::int as n from private.owner_signals where owner_id=${player.id}`)[0].n, 'the owner signal').toBe(1);
  }, 90_000);

  it('limits the MCP credential to 60 requests a rolling minute of its own, and admits again once they age out (S-03)', async () => {
    // The game-info handler as deployed (supabase/functions/game-info/index.ts), every dependency the real RPC: the MCP credential is
    // a token this test makes (the local Edge runtime has none configured).
    const token = randomBytes(32).toString('base64url');
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw Error(`${name} unavailable`);
      return data;
    };
    const handle = createGameInfoHandler({ allowedOrigins: ['http://127.0.0.1:3000'], verifyMcp: await createMcpVerifier(token),
      verifyOwner: makeVerifier(anonymous),
      edit: (actorId, mcp, input) => rpc('edit_game_info', { actor_id: actorId, mcp, input }),
      feedback: (actorId, mcp, input) => rpc('review_feedback', { actor_id: actorId, mcp, input }),
      codes: (actorId, input) => rpc('owner_codes', { actor_id: actorId, mcp: false, input }),
      notices: (actorId, input) => rpc('owner_notices', { actor_id: actorId, mcp: false, input }),
      pets: (actorId, input) => rpc('owner_pets', { actor_id: actorId, mcp: false, input }),
      consumeRate: async actorId => await rpc('consume_command_rate', { actor_id: actorId, is_creation: false }) as number | null,
      consumeMcpRate: async () => await rpc('consume_mcp_rate', {}) as number | null });
    const call = async (body: unknown, authorization: string, origin: string | null = null) => {
      const response = await handle(new Request('http://127.0.0.1/functions/v1/game-info', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization, ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) }));
      return { status: response.status, body: await response.json() };
    };
    const mcp = `Bearer ${token}`;
    const read = { tab: 'wiki', action: 'read' };
    const list = { tab: 'feedback', action: 'list', filter: 'new' };
    const mcpAttempts = async () => (await sql`select count(*)::int as n from private.mcp_attempts`)[0].n as number;
    const startedAt = Date.now();
    // 60 requests of either kind (a draft read, a feedback list) in the minute are admitted.
    for (let n = 1; n <= 60; n++) {
      expect(await call(n % 2 ? read : list, mcp), `MCP request ${n}`).toMatchObject({ status: 200, body: { ok: true } });
    }
    const limited = await call(read, mcp);
    expect(Date.now() - startedAt, 'all 61 requests within 50 s').toBeLessThan(50_000);
    expect(limited, 'MCP request 61').toEqual({ status: 429, body: { ok: false, code: 'rate-limited', retryAfterMs: expect.any(Number) } });
    expect(Number.isSafeInteger(limited.body.retryAfterMs) && limited.body.retryAfterMs > 0 && limited.body.retryAfterMs <= 60_000,
      'a whole retryAfterMs within the minute').toBe(true);
    expect(await mcpAttempts(), 'a refused request is not recorded').toBe(60);
    // Its own budget: no account is charged for the MCP credential, and a signed-in account still has its whole budget.
    expect((await sql`select count(*)::int as n from private.command_attempts`)[0].n, 'account attempts').toBe(0);
    const player = await account();
    expect(await call(read, `Bearer ${player.token}`, 'http://127.0.0.1:3000'), 'a non-editor account').toEqual({ status: 403, body: { ok: false, code: 'forbidden' } });
    expect((await sql`select count(*)::int as n from private.command_attempts where actor_id=${player.id}`)[0].n).toBe(1);
    // A rolling minute: once the 60 attempts are a minute old (aged by the operator), the next request is admitted and the old ones go.
    await sql`update private.mcp_attempts set attempted_at = attempted_at - interval '61 seconds'`;
    expect(await call(list, mcp), 'after the minute').toMatchObject({ status: 200, body: { ok: true } });
    expect(await mcpAttempts(), 'only the new attempt is kept').toBe(1);
  }, 90_000);
});
