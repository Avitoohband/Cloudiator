import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, account, resetIdentity, directEdge } from '../fixtures/db.ts';

// S-03 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 5-6): every
// syntactically valid game-info request reaches Auth and the service-role store RPC before the editor allowlist refuses it, and
// the handler has no rate budget. Avi's decision of 2026-11-16: game-info charges the same atomic per-account budget as
// game-command (public.consume_command_rate, 60 a rolling minute, shared) after Auth and before the store RPC; over it HTTP 429
// `{ ok: false, code: 'rate-limited', retryAfterMs }`.
describe('Game Info rate budget (S-03)', () => {
  beforeAll(resetIdentity);
  afterAll(() => sql.end());

  // S-03 RED (runtime check 2026-11-16): becomes it in Task 6.
  it.fails('answers 429 to a signed-in non-editor after 60 Game Info requests in a minute, through the real Edge path (S-03)', async () => {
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
});
