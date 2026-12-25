import { describe, expect, it, vi } from 'vitest';
import { createGameInfoHandler, createMcpVerifier, GAME_INFO_BODY_LIMIT } from '../../supabase/functions/_shared/backend/game-info.ts';

const origin = 'https://cloudiator.example';
const ownerId = '11111111-1111-4111-8111-111111111111';
const mcpToken = 'fixture-game-info-mcp-token-not-a-production-credential';
const document = { entries: [{ id: 'party', title: 'Parties', body: 'Invite teammates.' }] };

async function setup() {
  /** S-03: the order of the handler's dependency calls (Auth, the two budgets and the two stores). */
  const order: string[] = [];
  const verifyOwner = vi.fn(async (request: Request) => {
    order.push('verifyOwner');
    if (request.headers.get('Authorization') !== 'Bearer owner-session') throw Error('unauthenticated');
    return { userId: ownerId };
  });
  const edit = vi.fn(async () => { order.push('edit'); return { ok: true, version: 2, document }; });
  const feedback = vi.fn(async (_actorId: string | null, _mcp: boolean, input: { action: string }): Promise<unknown> => {
    order.push('feedback');
    return input.action === 'list'
      ? { ok: true, items: [item], newCount: 1 } : input.action === 'mark-read' ? { ok: true, id: 7, status: 'read' }
      : input.action === 'suggest' ? { ok: true, id: 7, status: 'new', suggestedAtMs: 1_791_590_460_000 } : { ok: true, id: 7, status: 'answered', messageId: 31 };
  });
  // S-03 (2.0): the account's shared command budget (consume_command_rate(actor, false)) and the MCP credential's own; null admits.
  const consumeRate = vi.fn(async (_actorId: string): Promise<number | null> => { order.push('consumeRate'); return null; });
  const consumeMcpRate = vi.fn(async (): Promise<number | null> => { order.push('consumeMcpRate'); return null; });
  // 2.0.3 (SQL62): the owner Codes tab's store, public.owner_codes(actor, false, input).
  const codes = vi.fn(async (_actorId: string, input: { action: string }): Promise<unknown> => {
    order.push('codes');
    return input.action === 'list' ? { ok: true, items: [campDog, winterPass], codes: [madeCode], madeToday: 3 }
      : input.action === 'create' ? { ok: true, code: syntheticCode, coupon: madeCode } : { ok: true, coupon: { ...madeCode, revokedAtMs: 1_796_500_000_000 } };
  });
  // 2.0.3 (SQL66): the owner Notices tab's store, public.owner_notices(actor, false, input).
  const notices = vi.fn(async (_actorId: string, input: { action: string }): Promise<unknown> => {
    order.push('notices');
    return input.action === 'list' ? { ok: true, live: [liveNotice], ended: [endedNotice], postedToday: 2 }
      : input.action === 'post' ? { ok: true, notice: liveNotice } : { ok: true, notice: { ...liveNotice, endedAtMs: 1_796_401_000_000 } };
  });
  // 2.0.7 (SQL74 C): the owner's Reported pets store, public.owner_pets(actor, false, input).
  const pets = vi.fn(async (_actorId: string, input: { action: string }): Promise<unknown> => {
    order.push('pets');
    return input.action === 'list' ? { ok: true, pets: [reportedPet] } : { ok: true, outcome: input.action === 'clear' ? 'cleared' : 'kept', reports: 2 };
  });
  const handle = createGameInfoHandler({ allowedOrigins: [origin], verifyOwner, verifyMcp: await createMcpVerifier(mcpToken), edit, feedback,
    codes, notices, pets, consumeRate, consumeMcpRate });
  const send = (body: unknown, token?: string, from?: string) => handle(new Request('https://api.example/functions/v1/game-info', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(from ? { Origin: from } : {}) }, body: JSON.stringify(body),
  }));
  return { edit, feedback, codes, notices, pets, handle, send, verifyOwner, consumeRate, consumeMcpRate, order };
}
/** 2.0.7 (SQL74 C): a reported pet as public.owner_pets lists it (the words now, their version, the owner's name and the count). */
const reportedPet = { gladiatorId: '55555555-5555-4555-8555-555555555555', pet: 'winged-cat', ownerName: 'Talia', name: 'Mochi',
  lines: ['Mrrow.', 'I could fly. I choose to nap.'], version: '0123456789abcdef'.repeat(4), reports: 3 };
/** 2.0.3 (SQL62): a shop item and a code as public.owner_codes answers them, and a synthetic code (never a real one). */
const campDog = { sku: 'camp-dog', onSale: true, pickable: true, passEndsAtMs: null };
const winterPass = { sku: 'season-pass-winter', onSale: false, pickable: true, passEndsAtMs: 1_801_440_000_000 };
const madeCode = { id: '22222222-2222-4222-8222-222222222222', sku: 'camp-dog', maxRedemptions: 1, redemptions: 0, expiresAtMs: 1_797_000_000_000,
  revokedAtMs: null, createdAtMs: 1_796_400_000_000, note: 'Gift for a tester', byScript: false };
const syntheticCode = 'CAMP-0000-0000-0000-0000';
/** 2.0.3 (SQL66): a live and an ended notice as public.owner_notices answers them. */
const liveNotice = { id: '33333333-3333-4333-8333-333333333333', kind: 'bug', text: 'A Deep trip is holding changes.', createdAtMs: 1_796_400_000_000,
  endsAtMs: 1_796_421_600_000, endedAtMs: null };
const endedNotice = { id: '44444444-4444-4444-8444-444444444444', kind: 'fixed', text: 'Aerie parties start on Party challenge.',
  createdAtMs: 1_796_300_000_000, endsAtMs: 1_796_321_600_000, endedAtMs: 1_796_310_000_000 };
const answerOf = async (response: Response) => [response.status, await response.json()];
/** One item of the owner's feedback list (M34, M36), as review_feedback returns it. */
const item = { id: 7, category: 'bug', text: 'The Arena timer shows a wrong number.', details: null, status: 'new', createdAtMs: 1_791_590_400_000,
  gladiatorName: 'Aster', answer: null, answeredAtMs: null, answeredVia: null, suggestion: 'Thanks, we are on it.', suggestedAtMs: 1_791_590_460_000 };

describe('Game Info editor endpoint', () => {
  it('keeps its original BOM-prefixed JSON behavior independently of raw payment webhooks (Round 2 Info)', async () => {
    const s = await setup(); const input = { action: 'read', tab: 'wiki' };
    const response = await s.handle(new Request('https://api.example', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mcpToken}` }, body: '\uFEFF' + JSON.stringify(input) }));
    expect(response.status).toBe(200); expect(s.edit).toHaveBeenCalledWith(null, true, input);
  });
  it('passes only the verified owner identity to publish', async () => {
    const { edit, send } = await setup();
    const publish = { action: 'publish', tab: 'wiki', expectedVersion: 1 };
    const refused = await send({ ...publish, actorId: ownerId }, 'owner-session', origin);
    expect(refused.status).toBe(400);
    expect(edit).not.toHaveBeenCalled();
    const response = await send(publish, 'owner-session', origin);
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(edit).toHaveBeenCalledWith(ownerId, false, publish);
  });

  it('allows the separate MCP credential to read and save but never publish', async () => {
    const { edit, send, verifyOwner } = await setup();
    const save = { action: 'save', tab: 'future', expectedVersion: 1, document };
    const publish = { action: 'publish', tab: 'future', expectedVersion: 1 };
    expect((await send(save, mcpToken)).status).toBe(200);
    expect((await send(publish, mcpToken)).status).toBe(403);
    expect((await send({ action: 'read', tab: 'wiki' }, mcpToken)).status).toBe(200);
    expect(edit.mock.calls).toEqual([[null, true, save], [null, true, { action: 'read', tab: 'wiki' }]]);
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it('rejects unsigned, invalid, oversized, and foreign-origin requests without writing', async () => {
    const { edit, send } = await setup();
    const read = { action: 'read', tab: 'wiki' };
    expect((await send(read)).status).toBe(403);
    expect((await send(read, mcpToken + 'x')).status).toBe(403);
    const foreign = await send(read, 'owner-session', 'https://other.example');
    expect(foreign.status).toBe(403);
    expect(foreign.headers.has('Access-Control-Allow-Origin')).toBe(false);
    // M51: game-info reads up to 49,152 bytes (GAME_INFO_BODY_LIMIT); game-command keeps 16,384 (tests/backend/commands.test.ts).
    expect((await send({ action: 'save', tab: 'future', expectedVersion: 1, document: { entries: ['x'.repeat(49_152)] } }, mcpToken)).status).toBe(400);
    expect(edit).not.toHaveBeenCalled();
  });

  // M51 (SQL59): a 40,000-byte document plus its envelope fits the game-info body limit; the database decides the document's size.
  it('reads a save body of up to 49,152 bytes, a 40,000-byte document and its envelope (M51)', async () => {
    expect(GAME_INFO_BODY_LIMIT).toBe(49_152);
    const { edit, handle } = await setup();
    /** A save request whose JSON body is exactly `bytes` bytes (ASCII, so one byte a character). */
    const body = (bytes: number) => {
      const shell = { action: 'save', tab: 'wiki', expectedVersion: 1, document: { entries: [{ id: 'party', title: 'Parties', body: '' }] } };
      shell.document.entries[0].body = 'x'.repeat(bytes - JSON.stringify(shell).length);
      const text = JSON.stringify(shell);
      expect(new TextEncoder().encode(text).byteLength).toBe(bytes);
      return { input: shell, text };
    };
    const send = (text: string) => handle(new Request('https://api.example/functions/v1/game-info', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mcpToken}` }, body: text }));
    for (const bytes of [40_200, 49_152]) {
      const { input, text } = body(bytes);
      expect((await send(text)).status, String(bytes)).toBe(200);
      expect(edit).toHaveBeenLastCalledWith(null, true, input);
    }
    expect(edit).toHaveBeenCalledTimes(2);
    expect((await send(body(49_153).text)).status).toBe(400);
    expect(edit).toHaveBeenCalledTimes(2);
  });
});

// Patch 1.9 (M34): the owner's feedback actions ride on the same endpoint, for the signed-in editor (the SQL checks the allowlist).
// M36: the MCP credential (Claude) may list, mark read and suggest an answer, never send one; only the editor answers, from a
// suggestion (`fromSuggestion: true`) or in their own words, and the editor never suggests.
describe('Game Info feedback actions', () => {
  const list = { tab: 'feedback', action: 'list', filter: 'new' };
  const markRead = { tab: 'feedback', action: 'mark-read', id: 7 };
  const answer = { tab: 'feedback', action: 'answer', id: 7, text: 'Thank you, found it. It is fixed in the next patch.' };
  // M37: an approval carries the time of the suggestion the editor saw.
  const approve = { ...answer, fromSuggestion: true, suggestedAtMs: 1_791_590_460_000 };
  const suggest = { tab: 'feedback', action: 'suggest', id: 7, text: 'Thanks, we are on it.' };

  it('passes the verified owner and the parsed action to the feedback store, and answers its result', async () => {
    const { edit, feedback, send } = await setup();
    const listed = await send(list, 'owner-session', origin);
    expect([listed.status, await listed.json()]).toEqual([200, { ok: true, items: [item], newCount: 1 }]);
    expect(listed.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(listed.headers.get('Cache-Control')).toBe('no-store');
    const read = await send(markRead, 'owner-session', origin);
    expect([read.status, await read.json()]).toEqual([200, { ok: true, id: 7, status: 'read' }]);
    const answered = await send(answer, 'owner-session', origin);
    expect([answered.status, await answered.json()]).toEqual([200, { ok: true, id: 7, status: 'answered', messageId: 31 }]);
    for (const filter of ['answered', 'all']) expect((await send({ ...list, filter }, 'owner-session', origin)).status).toBe(200);
    const approved = await send(approve, 'owner-session', origin);
    expect([approved.status, await approved.json()]).toEqual([200, { ok: true, id: 7, status: 'answered', messageId: 31 }]);
    expect(feedback.mock.calls).toEqual([[ownerId, false, list], [ownerId, false, markRead], [ownerId, false, answer],
      [ownerId, false, { ...list, filter: 'answered' }], [ownerId, false, { ...list, filter: 'all' }], [ownerId, false, approve]]);
    expect(edit).not.toHaveBeenCalled();
  });

  it('lets the MCP credential list, mark read and suggest (no account, mcp true), never answer or publish', async () => {
    const { edit, feedback, send, verifyOwner } = await setup();
    const listed = await send(list, mcpToken);
    expect([listed.status, await listed.json()]).toEqual([200, { ok: true, items: [item], newCount: 1 }]);
    expect((await send(markRead, mcpToken)).status).toBe(200);
    const suggested = await send(suggest, mcpToken);
    expect([suggested.status, await suggested.json()]).toEqual([200, { ok: true, id: 7, status: 'new', suggestedAtMs: 1_791_590_460_000 }]);
    expect(feedback.mock.calls).toEqual([[null, true, list], [null, true, markRead], [null, true, suggest]]);
    // Sending is the editor's alone: an answer, even from a suggestion, and publishing are refused before the store.
    for (const body of [answer, approve, { action: 'publish', tab: 'wiki', expectedVersion: 1 }]) {
      expect((await send(body, mcpToken)).status, JSON.stringify(body)).toBe(403);
    }
    expect(feedback).toHaveBeenCalledTimes(3);
    expect(edit).not.toHaveBeenCalled();
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it('refuses a suggestion from the editor, and a malformed suggestion or approval, before the store', async () => {
    const { feedback, send } = await setup();
    expect((await send(suggest, 'owner-session', origin)).status).toBe(403);
    for (const bad of [{ ...suggest, text: '  ' }, { ...suggest, text: 'x'.repeat(2001) }, { ...suggest, text: 3 }, { tab: 'feedback', action: 'suggest', id: 7 },
      { ...suggest, id: 0 }, { ...suggest, fromSuggestion: true }]) {
      expect((await send(bad, mcpToken)).status, JSON.stringify(bad)).toBe(400);
    }
    for (const bad of [{ ...answer, fromSuggestion: false }, { ...answer, fromSuggestion: 'true' }, { ...answer, fromSuggestion: 1 },
      { ...answer, fromSuggestion: null }, { ...markRead, fromSuggestion: true },
      // M37: an approval without the suggestion's time, the time without fromSuggestion, or a time that is not a whole number.
      { ...answer, fromSuggestion: true }, { ...answer, suggestedAtMs: 1 }, { ...approve, suggestedAtMs: -1 }, { ...approve, suggestedAtMs: 1.5 },
      { ...approve, suggestedAtMs: '1791590460000' }, { ...approve, suggestedAtMs: null }, { ...approve, fromSuggestion: false }, { ...markRead, suggestedAtMs: 1 }]) {
      expect((await send(bad, 'owner-session', origin)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(feedback).not.toHaveBeenCalled();
    // A store answer that is not a suggestion's success is unavailable.
    feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'answered', suggestedAtMs: 1 });
    expect((await send(suggest, mcpToken)).status).toBe(503);
    feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'new' });
    expect((await send(suggest, mcpToken)).status).toBe(503);
    feedback.mockResolvedValueOnce({ ok: false, code: 'conflict' });
    expect((await send(suggest, mcpToken)).status).toBe(409);
  });

  // 2.0.9 (SQL76): the store leaves an escalated report escalated when it is marked read or given a suggestion.
  it('mark-read and suggest accept an escalated report', async () => {
    const { feedback, send } = await setup();
    for (const token of ['owner-session', mcpToken]) {
      feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'escalated' });
      expect(await answerOf(await send(markRead, token, token === mcpToken ? undefined : origin))).toEqual([200, { ok: true, id: 7, status: 'escalated' }]);
    }
    feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'escalated', suggestedAtMs: 1_791_590_460_000 });
    expect(await answerOf(await send(suggest, mcpToken))).toEqual([200, { ok: true, id: 7, status: 'escalated', suggestedAtMs: 1_791_590_460_000 }]);
    // Any other status is still not a success of either action.
    for (const status of ['closed', 'Escalated', '', null]) {
      feedback.mockResolvedValueOnce({ ok: true, id: 7, status });
      expect((await send(markRead, mcpToken)).status, String(status)).toBe(503);
      feedback.mockResolvedValueOnce({ ok: true, id: 7, status, suggestedAtMs: 1 });
      expect((await send(suggest, mcpToken)).status, String(status)).toBe(503);
    }
  });

  it('the list passes followUps and latestAtMs through', async () => {
    const { feedback, send } = await setup();
    const threaded = { ...item, status: 'escalated', latestAtMs: 1_791_590_600_000, followUps: [{ n: 1, text: 'It still shows the wrong number.',
      createdAtMs: 1_791_590_600_000, answer: null, answeredAtMs: null, answeredVia: null }] };
    feedback.mockResolvedValueOnce({ ok: true, items: [threaded], newCount: 1 });
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([200, { ok: true, items: [threaded], newCount: 1 }]);
  });

  it('an answer on an escalated report returns answered with its message id', async () => {
    const { feedback, send } = await setup();
    feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'answered', messageId: 44 });
    expect(await answerOf(await send(answer, 'owner-session', origin))).toEqual([200, { ok: true, id: 7, status: 'answered', messageId: 44 }]);
    // A store answer that left the report escalated is not an answer's success.
    feedback.mockResolvedValueOnce({ ok: true, id: 7, status: 'escalated', messageId: 44 });
    expect((await send(answer, 'owner-session', origin)).status).toBe(503);
  });

  it('answers the store refusals and refuses unsigned, foreign and malformed requests before the store', async () => {
    const { feedback, send } = await setup();
    // Another signed-in account: the SQL allowlist answers forbidden.
    feedback.mockResolvedValueOnce({ ok: false, code: 'forbidden' });
    expect((await send(list, 'owner-session', origin)).status).toBe(403);
    feedback.mockResolvedValueOnce({ ok: false, code: 'not-found' });
    expect([...await (async r => [r.status, await r.json()])(await send(markRead, 'owner-session', origin))]).toEqual([404, { ok: false, code: 'not-found' }]);
    feedback.mockResolvedValueOnce({ ok: false, code: 'conflict' });
    expect((await send(answer, 'owner-session', origin)).status).toBe(409);
    // A malformed store answer, or a store failure, is unavailable (never a detail).
    feedback.mockResolvedValueOnce({ ok: true, items: 'many' });
    expect((await send(list, 'owner-session', origin)).status).toBe(503);
    feedback.mockRejectedValueOnce(Error('database detail'));
    const failed = await send(list, 'owner-session', origin);
    expect([failed.status, await failed.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
    expect(feedback).toHaveBeenCalledTimes(5);
    // Unsigned, a foreign origin, or a malformed action never reaches the store.
    expect((await send(list)).status).toBe(403);
    expect((await send(list, 'owner-session', 'https://other.example')).status).toBe(403);
    for (const bad of [{ ...list, filter: 'read' }, { ...list, filter: null }, { tab: 'feedback', action: 'list' }, { ...list, extra: 1 },
      { ...markRead, id: 0 }, { ...markRead, id: '7' }, { ...markRead, id: 1.5 }, { tab: 'feedback', action: 'mark-read' },
      { ...answer, text: 42 }, { ...answer, text: '   ' }, { ...answer, text: 'x'.repeat(2001) }, { tab: 'feedback', action: 'answer', id: 7 },
      { ...answer, actorId: ownerId }, { tab: 'feedback', action: 'read' }, { tab: 'feedback', action: 'publish', expectedVersion: 1 },
      { tab: 'wiki', action: 'list', filter: 'new' }, { tab: 'feedback', action: 'delete', id: 7 }]) {
      expect((await send(bad, 'owner-session', origin)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(feedback).toHaveBeenCalledTimes(5);
  });
});

// S-03 (2.0, plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Task 6; Avi's decision of 2026-11-16): a verified editor's Game Info
// request is charged the account's shared command budget (consume_command_rate(actor, false), 60 a rolling minute, shared with game-command)
// after Auth and before the store; the MCP credential has its own budget of 60 a rolling minute, charged after its forbidden-action checks.
// Over a budget: 429 { ok: false, code: 'rate-limited', retryAfterMs }; a system identity (-1) is forbidden; a budget that cannot be read
// is unavailable. In all three the store is not called.
describe('Game Info rate budgets (S-03)', () => {
  const read = { action: 'read', tab: 'wiki' };
  const list = { tab: 'feedback', action: 'list', filter: 'new' };
  const save = { action: 'save', tab: 'future', expectedVersion: 1, document };

  it('charges the verified editor the shared command budget after Auth and before the store, and answers 429 with retryAfterMs (S-03)', async () => {
    const { edit, feedback, send, consumeRate, consumeMcpRate, order } = await setup();
    expect((await send(read, 'owner-session', origin)).status).toBe(200);
    expect((await send(list, 'owner-session', origin)).status).toBe(200);
    expect(order).toEqual(['verifyOwner', 'consumeRate', 'edit', 'verifyOwner', 'consumeRate', 'feedback']);
    expect(consumeRate.mock.calls).toEqual([[ownerId], [ownerId]]);
    // Over the budget: 429 with the retry time, the caller's CORS grant, and no store call.
    consumeRate.mockResolvedValueOnce(30_000).mockResolvedValueOnce(1);
    const limited = await send(save, 'owner-session', origin);
    expect(await answerOf(limited)).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 }]);
    expect(limited.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(limited.headers.get('Cache-Control')).toBe('no-store');
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 1 }]);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledTimes(1);
    // Nothing is charged before Auth accepts the caller: unsigned, a foreign origin, a malformed body, a session Auth refuses, or an
    // editor's suggestion (refused before Auth). Only the refused session reached Auth.
    order.length = 0;
    consumeRate.mockClear();
    expect((await send(read)).status).toBe(403);
    expect((await send(read, 'owner-session', 'https://other.example')).status).toBe(403);
    expect((await send({ ...read, extra: 1 }, 'owner-session', origin)).status).toBe(400);
    expect((await send(read, 'stranger-session', origin)).status).toBe(403);
    expect((await send({ tab: 'feedback', action: 'suggest', id: 7, text: 'Hi.' }, 'owner-session', origin)).status).toBe(403);
    expect(order).toEqual(['verifyOwner']);
    expect(consumeRate).not.toHaveBeenCalled();
    expect(consumeMcpRate).not.toHaveBeenCalled();
  });

  it('charges the MCP credential its own budget after the forbidden-action checks, never the account budget (S-03)', async () => {
    const { edit, feedback, send, consumeRate, consumeMcpRate, verifyOwner, order } = await setup();
    expect((await send(save, mcpToken)).status).toBe(200);
    expect((await send(list, mcpToken)).status).toBe(200);
    expect(order).toEqual(['consumeMcpRate', 'edit', 'consumeMcpRate', 'feedback']);
    // A forbidden MCP action (publishing, sending an answer, even from a suggestion) makes no budget call: no database work at all.
    for (const body of [{ action: 'publish', tab: 'wiki', expectedVersion: 1 }, { tab: 'feedback', action: 'answer', id: 7, text: 'From the MCP.' },
      { tab: 'feedback', action: 'answer', id: 7, text: 'From the MCP.', fromSuggestion: true, suggestedAtMs: 1 }]) {
      expect(await answerOf(await send(body, mcpToken)), JSON.stringify(body)).toEqual([403, { ok: false, code: 'forbidden' }]);
    }
    expect(consumeMcpRate).toHaveBeenCalledTimes(2);
    // Over its budget: 429 with the retry time, and no store call.
    consumeMcpRate.mockResolvedValueOnce(30_000).mockResolvedValueOnce(59_999);
    expect(await answerOf(await send(save, mcpToken))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 }]);
    expect(await answerOf(await send(list, mcpToken))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 59_999 }]);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledTimes(1);
    expect(consumeRate).not.toHaveBeenCalled();
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it('answers 403 for a system identity and 503 when the budget cannot be read, without calling the store (S-03)', async () => {
    const { edit, feedback, send, consumeRate, consumeMcpRate } = await setup();
    consumeRate.mockResolvedValueOnce(-1);
    expect(await answerOf(await send(read, 'owner-session', origin))).toEqual([403, { ok: false, code: 'forbidden' }]);
    consumeRate.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
    consumeMcpRate.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(save, mcpToken))).toEqual([503, { ok: false, code: 'unavailable' }]);
    // A budget answer that is neither null, -1 nor a positive whole number of milliseconds is not trusted.
    for (const bad of [0, -2, 1.5]) {
      consumeRate.mockResolvedValueOnce(bad);
      expect(await answerOf(await send(read, 'owner-session', origin)), String(bad)).toEqual([503, { ok: false, code: 'unavailable' }]);
      consumeMcpRate.mockResolvedValueOnce(bad);
      expect(await answerOf(await send(read, mcpToken)), String(bad)).toEqual([503, { ok: false, code: 'unavailable' }]);
    }
    expect(edit).not.toHaveBeenCalled();
    expect(feedback).not.toHaveBeenCalled();
  });
});

// Patch 2.0.3 (SQL62, plan docs/superpowers/plans/2026-12-08-owner-codes-tab.md, Task 3): the owner Codes tab's actions. A verified Game
// Info editor (the SQL allowlist decides) lists, makes and cancels redeem codes; the MCP credential never, refused before any budget or
// store call. Each action is parsed with exactly its keys, charged the account's shared command budget before the store, and answered from
// its expected keys only. A store refusal keeps its status and, for a known field or the daily cap, its reason.
describe('Game Info codes actions', () => {
  const list = { tab: 'codes', action: 'list' };
  const create = { tab: 'codes', action: 'create', sku: 'camp-dog', maxRedemptions: 1, validDays: 7, note: 'Gift for a tester' };
  const cancel = { tab: 'codes', action: 'cancel', id: madeCode.id };

  it('parses each codes action with exactly its keys', async () => {
    const { codes, send } = await setup();
    const edges = { ...create, sku: 'skin:yule-night-watch', maxRedemptions: 1000, validDays: 90, note: `  ${'y'.repeat(200)}  ` };
    const upper = { ...cancel, id: madeCode.id.toUpperCase() };
    for (const body of [list, create, cancel, edges, upper]) {
      expect((await send(body, 'owner-session', origin)).status, JSON.stringify(body).slice(0, 80)).toBe(200);
    }
    expect(codes.mock.calls).toEqual([[ownerId, list], [ownerId, create], [ownerId, cancel], [ownerId, edges], [ownerId, upper]]);
    const { note: _note, ...noNote } = create;
    for (const bad of [{ ...list, extra: 1 }, { tab: 'codes' }, { tab: 'codes', action: 'grant' }, noNote, { ...create, extra: true },
      { ...create, maxRedemptions: 1001 }, { ...create, maxRedemptions: 0 }, { ...create, maxRedemptions: 1.5 }, { ...create, maxRedemptions: '1' },
      { ...create, validDays: 0 }, { ...create, validDays: 91 }, { ...create, validDays: null }, { ...create, note: 'x'.repeat(201) },
      { ...create, note: '   ' }, { ...create, note: 5 }, { ...create, sku: '' }, { ...create, sku: 5 }, { ...create, sku: 'Camp Dog' },
      { ...cancel, id: 'not-a-uuid' }, { ...cancel, id: 7 }, { tab: 'codes', action: 'cancel' }, { ...cancel, note: 'x' },
      { ...list, actorId: ownerId }, { tab: 'codes', action: 'read' }]) {
      expect((await send(bad, 'owner-session', origin)).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(codes).toHaveBeenCalledTimes(5);
  });

  it('forbids the MCP credential every codes action before the budget or the store', async () => {
    const { codes, send, consumeRate, consumeMcpRate, verifyOwner, order } = await setup();
    for (const body of [list, create, cancel]) {
      expect(await answerOf(await send(body, mcpToken)), body.action).toEqual([403, { ok: false, code: 'forbidden' }]);
    }
    expect(order).toEqual([]);
    expect(codes).not.toHaveBeenCalled();
    expect(consumeMcpRate).not.toHaveBeenCalled();
    expect(consumeRate).not.toHaveBeenCalled();
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it("spends the account's command budget before the store, and a 429 budget stops it", async () => {
    const { codes, send, consumeRate, order } = await setup();
    expect((await send(create, 'owner-session', origin)).status).toBe(200);
    expect(order).toEqual(['verifyOwner', 'consumeRate', 'codes']);
    expect(consumeRate.mock.calls).toEqual([[ownerId]]);
    consumeRate.mockResolvedValueOnce(30_000);
    expect(await answerOf(await send(create, 'owner-session', origin))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 }]);
    consumeRate.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
    expect(codes).toHaveBeenCalledTimes(1);
    // A session Auth refuses is charged nothing.
    expect((await send(list, 'stranger-session', origin)).status).toBe(403);
    expect(consumeRate).toHaveBeenCalledTimes(3);
  });

  it('rebuilds list, create and cancel answers from their expected keys only', async () => {
    const { codes, send } = await setup();
    const leaky = { ...madeCode, digest: 'ab'.repeat(32), code: syntheticCode };
    codes.mockResolvedValueOnce({ ok: true, items: [{ ...campDog, price: 1 }, winterPass], codes: [leaky], madeToday: 3, extra: 'x' });
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([200, { ok: true, items: [campDog, winterPass], codes: [madeCode], madeToday: 3 }]);
    codes.mockResolvedValueOnce({ ok: true, code: syntheticCode, coupon: leaky, digest: 'ab'.repeat(32) });
    const [status, made] = await answerOf(await send(create, 'owner-session', origin));
    expect(status).toBe(200);
    expect(Object.keys(made).sort()).toEqual(['code', 'coupon', 'ok']);
    // A boolean assertion keeps even a synthetic code's text out of failed diagnostics.
    expect(made.code === syntheticCode).toBe(true);
    expect(made.coupon).toEqual(madeCode);
    codes.mockResolvedValueOnce({ ok: true, coupon: { ...leaky, revokedAtMs: 1_796_500_000_000 }, code: syntheticCode });
    expect(await answerOf(await send(cancel, 'owner-session', origin))).toEqual([200, { ok: true, coupon: { ...madeCode, revokedAtMs: 1_796_500_000_000 } }]);
    // A malformed success is unavailable, never passed on.
    const malformed: [object, unknown][] = [[list, { ok: true, items: 'many', codes: [], madeToday: 0 }],
      [list, { ok: true, items: [], codes: [{ ...madeCode, note: 5 }], madeToday: 0 }],
      [list, { ok: true, items: [{ ...winterPass, passEndsAtMs: '1' }], codes: [], madeToday: 0 }], [list, { ok: true, items: [], codes: [], madeToday: -1 }],
      [create, { ok: true, coupon: madeCode }], [create, { ok: true, code: '', coupon: madeCode }],
      [create, { ok: true, code: syntheticCode, coupon: { ...madeCode, byScript: 'no' } }],
      [cancel, { ok: true, coupon: { ...madeCode, revokedAtMs: 'now' } }], [cancel, { ok: true }]];
    for (const [body, bad] of malformed) {
      codes.mockResolvedValueOnce(bad);
      expect(await answerOf(await send(body, 'owner-session', origin)), JSON.stringify(bad).slice(0, 80)).toEqual([503, { ok: false, code: 'unavailable' }]);
    }
  });

  it('passes a store refusal through with its status and reason', async () => {
    const { codes, send } = await setup();
    const refusals: [object, unknown][] = [
      [{ ok: false, code: 'invalid', reason: 'after-pass-end' }, [400, { ok: false, code: 'invalid', reason: 'after-pass-end' }]],
      [{ ok: false, code: 'invalid', reason: 'note-code' }, [400, { ok: false, code: 'invalid', reason: 'note-code' }]],
      [{ ok: false, code: 'invalid', reason: 'no-pass' }, [400, { ok: false, code: 'invalid', reason: 'no-pass' }]],
      [{ ok: false, code: 'rate-limited', reason: 'daily-cap' }, [429, { ok: false, code: 'rate-limited', reason: 'daily-cap' }]],
      [{ ok: false, code: 'not-found' }, [404, { ok: false, code: 'not-found' }]],
      [{ ok: false, code: 'conflict' }, [409, { ok: false, code: 'conflict' }]],
      [{ ok: false, code: 'forbidden' }, [403, { ok: false, code: 'forbidden' }]],
      [{ ok: false, code: 'invalid', reason: 'database detail' }, [400, { ok: false, code: 'invalid' }]],
      [{ ok: false, code: 'invalid', reason: 7 }, [400, { ok: false, code: 'invalid' }]],
      [{ ok: false, code: 'secret' }, [503, { ok: false, code: 'unavailable' }]],
    ];
    for (const [refusal, answer] of refusals) {
      codes.mockResolvedValueOnce(refusal);
      expect(await answerOf(await send(create, 'owner-session', origin)), JSON.stringify(refusal)).toEqual(answer);
    }
    codes.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
  });
});

// Patch 2.0.3 (SQL66, plan docs/superpowers/plans/2026-12-11-bug-fix-notices.md, Task 3): the owner Notices tab's actions. A verified Game
// Info editor (the SQL allowlist decides) lists, posts and ends bug and fix notices; the MCP credential never, refused before any budget
// or store call. Each action is parsed with exactly its keys, charged the account's shared command budget before the store, and answered
// from its expected keys only. A store refusal keeps its status and, for a known field or cap, its reason.
describe('Game Info notices actions', () => {
  const list = { tab: 'notices', action: 'list' };
  const post = { tab: 'notices', action: 'post', kind: 'bug', text: 'A Deep trip is holding changes.', hours: 6 };
  const end = { tab: 'notices', action: 'end', id: liveNotice.id };

  it('parses each notices action with exactly its keys', async () => {
    const { notices, send } = await setup();
    const edges = { ...post, kind: 'fixed', text: `  ${'y'.repeat(140)}  `, hours: 48 };
    const short = { ...post, text: 'é', hours: 1 };
    const upper = { ...end, id: liveNotice.id.toUpperCase() };
    for (const body of [list, post, end, edges, short, upper]) {
      expect((await send(body, 'owner-session', origin)).status, JSON.stringify(body).slice(0, 80)).toBe(200);
    }
    expect(notices.mock.calls).toEqual([[ownerId, list], [ownerId, post], [ownerId, end], [ownerId, edges], [ownerId, short], [ownerId, upper]]);
    const { hours: _hours, ...noHours } = post;
    for (const bad of [{ ...list, extra: 1 }, { tab: 'notices' }, { tab: 'notices', action: 'publish' }, noHours, { ...post, extra: true },
      { ...post, kind: 'info' }, { ...post, kind: 5 }, { ...post, text: 'x'.repeat(141) }, { ...post, text: '   ' }, { ...post, text: 'a\nb' },
      { ...post, text: 'a\rb' }, { ...post, text: 5 }, { ...post, hours: 0 }, { ...post, hours: 49 }, { ...post, hours: 1.5 }, { ...post, hours: '6' },
      { ...post, hours: null }, { ...end, id: 'not-a-uuid' }, { ...end, id: 7 }, { tab: 'notices', action: 'end' }, { ...end, text: 'x' },
      { ...list, actorId: ownerId }]) {
      expect((await send(bad, 'owner-session', origin)).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(notices).toHaveBeenCalledTimes(6);
  });

  it('forbids the MCP credential every notices action before the budget or the store', async () => {
    const { notices, send, consumeRate, consumeMcpRate, verifyOwner, order } = await setup();
    for (const body of [list, post, end]) {
      expect(await answerOf(await send(body, mcpToken)), body.action).toEqual([403, { ok: false, code: 'forbidden' }]);
    }
    expect(order).toEqual([]);
    expect(notices).not.toHaveBeenCalled();
    expect(consumeMcpRate).not.toHaveBeenCalled();
    expect(consumeRate).not.toHaveBeenCalled();
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it("spends the account's command budget before the store, and a 429 budget stops it", async () => {
    const { notices, send, consumeRate, order } = await setup();
    expect((await send(post, 'owner-session', origin)).status).toBe(200);
    expect(order).toEqual(['verifyOwner', 'consumeRate', 'notices']);
    expect(consumeRate.mock.calls).toEqual([[ownerId]]);
    consumeRate.mockResolvedValueOnce(30_000);
    expect(await answerOf(await send(post, 'owner-session', origin))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 }]);
    consumeRate.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
    expect(notices).toHaveBeenCalledTimes(1);
    expect((await send(list, 'stranger-session', origin)).status).toBe(403);
    expect(consumeRate).toHaveBeenCalledTimes(3);
  });

  it('rebuilds list, post and end answers from their expected keys only', async () => {
    const { notices, send } = await setup();
    const leaky = { ...liveNotice, createdBy: ownerId };
    notices.mockResolvedValueOnce({ ok: true, live: [leaky], ended: [{ ...endedNotice, createdBy: ownerId }], postedToday: 2, extra: 'x' });
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([200, { ok: true, live: [liveNotice], ended: [endedNotice], postedToday: 2 }]);
    notices.mockResolvedValueOnce({ ok: true, notice: leaky, createdBy: ownerId });
    expect(await answerOf(await send(post, 'owner-session', origin))).toEqual([200, { ok: true, notice: liveNotice }]);
    const ended = { ...liveNotice, endedAtMs: 1_796_401_000_000 };
    notices.mockResolvedValueOnce({ ok: true, notice: { ...ended, createdBy: ownerId } });
    expect(await answerOf(await send(end, 'owner-session', origin))).toEqual([200, { ok: true, notice: ended }]);
    // A malformed success, or one of another action, is unavailable, never passed on.
    const malformed: [object, unknown][] = [[list, { ok: true, live: 'many', ended: [], postedToday: 0 }],
      [list, { ok: true, live: [], ended: [{ ...endedNotice, kind: 'info' }], postedToday: 0 }],
      [list, { ok: true, live: [{ ...liveNotice, text: 5 }], ended: [], postedToday: 0 }], [list, { ok: true, live: [], ended: [], postedToday: -1 }],
      [list, { ok: true, notice: liveNotice }], [post, { ok: true, live: [], ended: [], postedToday: 0 }],
      [post, { ok: true, notice: { ...liveNotice, id: 'x' } }], [post, { ok: true, notice: { ...liveNotice, endsAtMs: '1' } }],
      [post, { ok: true, notice: { ...liveNotice, endedAtMs: 'now' } }], [end, { ok: true }], [end, { ok: true, notice: null }]];
    for (const [body, bad] of malformed) {
      notices.mockResolvedValueOnce(bad);
      expect(await answerOf(await send(body, 'owner-session', origin)), JSON.stringify(bad).slice(0, 80)).toEqual([503, { ok: false, code: 'unavailable' }]);
    }
  });

  it('passes a store refusal through with its status and reason', async () => {
    const { notices, send } = await setup();
    const refusals: [object, unknown][] = [
      [{ ok: false, code: 'invalid', reason: 'text' }, [400, { ok: false, code: 'invalid', reason: 'text' }]],
      [{ ok: false, code: 'invalid', reason: 'hours' }, [400, { ok: false, code: 'invalid', reason: 'hours' }]],
      [{ ok: false, code: 'invalid', reason: 'kind' }, [400, { ok: false, code: 'invalid', reason: 'kind' }]],
      [{ ok: false, code: 'conflict', reason: 'live-cap' }, [409, { ok: false, code: 'conflict', reason: 'live-cap' }]],
      [{ ok: false, code: 'rate-limited', reason: 'daily-cap' }, [429, { ok: false, code: 'rate-limited', reason: 'daily-cap' }]],
      [{ ok: false, code: 'not-found' }, [404, { ok: false, code: 'not-found' }]],
      [{ ok: false, code: 'conflict' }, [409, { ok: false, code: 'conflict' }]],
      [{ ok: false, code: 'forbidden' }, [403, { ok: false, code: 'forbidden' }]],
      [{ ok: false, code: 'invalid', reason: 'note-code' }, [400, { ok: false, code: 'invalid' }]],
      [{ ok: false, code: 'invalid', reason: 7 }, [400, { ok: false, code: 'invalid' }]],
      [{ ok: false, code: 'secret' }, [503, { ok: false, code: 'unavailable' }]],
    ];
    for (const [refusal, answer] of refusals) {
      notices.mockResolvedValueOnce(refusal);
      expect(await answerOf(await send(post, 'owner-session', origin)), JSON.stringify(refusal)).toEqual(answer);
    }
    notices.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
  });
});

// Patch 2.0.7 (SQL74 C, M64; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 7): the owner's Reported pets. A verified Game Info
// editor (the SQL allowlist decides) lists the pets with open reports and clears or keeps one pet's words; the MCP credential never, refused
// before any budget or store call. Clear and Keep name the words the editor saw by the `version` the list gave (64 lowercase hex characters;
// the store answers conflict when the words changed since). Each action is parsed with exactly its keys, charged the account's shared
// command budget before the store, and answered from its expected keys only; a store refusal keeps its status.
describe('Game Info pets actions', () => {
  const list = { tab: 'pets', action: 'list' };
  const clear = { tab: 'pets', action: 'clear', gladiatorId: reportedPet.gladiatorId, pet: 'winged-cat', version: reportedPet.version };
  const keep = { ...clear, action: 'keep' };

  it('parses each pets action with exactly its keys, Clear and Keep with the version the list gave', async () => {
    const { pets, send } = await setup();
    const upper = { ...clear, gladiatorId: reportedPet.gladiatorId.toUpperCase() };
    const owl = { ...keep, pet: 'owl', version: 'f'.repeat(64) };
    for (const body of [list, clear, keep, upper, owl]) {
      expect((await send(body, 'owner-session', origin)).status, JSON.stringify(body).slice(0, 80)).toBe(200);
    }
    expect(pets.mock.calls).toEqual([[ownerId, list], [ownerId, clear], [ownerId, keep], [ownerId, upper], [ownerId, owl]]);
    const { version: _version, ...noVersion } = clear;
    const { pet: _pet, ...noPet } = keep;
    const { gladiatorId: _gladiator, ...noGladiator } = clear;
    for (const bad of [{ ...list, extra: 1 }, { ...list, gladiatorId: reportedPet.gladiatorId }, { ...list, version: reportedPet.version }, { tab: 'pets' },
      { ...clear, action: 'report' }, { ...clear, action: 'delete' }, { ...clear, action: 'publish' }, noVersion, noPet, noGladiator,
      { ...clear, version: null }, { ...clear, version: 5 }, { ...clear, version: 'f'.repeat(63) }, { ...clear, version: 'f'.repeat(65) },
      { ...clear, version: 'F'.repeat(64) }, { ...clear, version: 'g'.repeat(64) }, { ...clear, version: ` ${'f'.repeat(63)}` },
      { ...clear, gladiatorId: 'not-a-uuid' }, { ...clear, gladiatorId: 7 }, { ...clear, gladiatorId: null },
      { ...clear, pet: 'fox' }, { ...clear, pet: 'none' }, { ...clear, pet: null }, { ...clear, extra: true }, { ...keep, name: 'Mochi' },
      { ...keep, actorId: ownerId }]) {
      expect((await send(bad, 'owner-session', origin)).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(pets).toHaveBeenCalledTimes(5);
  });

  it('forbids the MCP credential every pets action before the budget or the store', async () => {
    const { pets, send, consumeRate, consumeMcpRate, verifyOwner, order } = await setup();
    for (const body of [list, clear, keep]) {
      expect(await answerOf(await send(body, mcpToken)), body.action).toEqual([403, { ok: false, code: 'forbidden' }]);
    }
    expect(order).toEqual([]);
    expect(pets).not.toHaveBeenCalled();
    expect(consumeMcpRate).not.toHaveBeenCalled();
    expect(consumeRate).not.toHaveBeenCalled();
    expect(verifyOwner).not.toHaveBeenCalled();
  });

  it("spends the account's command budget before the store, and a 429 budget stops it", async () => {
    const { pets, send, consumeRate, order } = await setup();
    expect((await send(clear, 'owner-session', origin)).status).toBe(200);
    expect(order).toEqual(['verifyOwner', 'consumeRate', 'pets']);
    expect(consumeRate.mock.calls).toEqual([[ownerId]]);
    consumeRate.mockResolvedValueOnce(30_000);
    expect(await answerOf(await send(keep, 'owner-session', origin))).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 30_000 }]);
    consumeRate.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
    expect(pets).toHaveBeenCalledTimes(1);
    expect((await send(list, 'stranger-session', origin)).status).toBe(403);
    expect(consumeRate).toHaveBeenCalledTimes(3);
  });

  it('rebuilds list, clear and keep answers from their expected keys only', async () => {
    const { pets, send } = await setup();
    const leaky = { ...reportedPet, reporterIds: [ownerId], digest: '\\x00', coat: 'ink', updatedAtMs: 1 };
    const silent = { ...reportedPet, gladiatorId: '66666666-6666-4666-8666-666666666666', pet: 'owl', name: null, lines: [], reports: 1 };
    pets.mockResolvedValueOnce({ ok: true, pets: [leaky, silent], audit: 'x' });
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([200, { ok: true, pets: [reportedPet, silent] }]);
    pets.mockResolvedValueOnce({ ok: true, pets: [] });
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([200, { ok: true, pets: [] }]);
    pets.mockResolvedValueOnce({ ok: true, outcome: 'cleared', reports: 2, words: reportedPet.lines });
    expect(await answerOf(await send(clear, 'owner-session', origin))).toEqual([200, { ok: true, outcome: 'cleared', reports: 2 }]);
    pets.mockResolvedValueOnce({ ok: true, outcome: 'kept', reports: 1, messageId: 9 });
    expect(await answerOf(await send(keep, 'owner-session', origin))).toEqual([200, { ok: true, outcome: 'kept', reports: 1 }]);
    // A malformed success, or one of another action, is unavailable, never passed on.
    const malformed: [object, unknown][] = [[list, { ok: true, pets: 'many' }], [list, { ok: true }],
      [list, { ok: true, pets: [{ ...reportedPet, pet: 'fox' }] }], [list, { ok: true, pets: [{ ...reportedPet, gladiatorId: 'x' }] }],
      [list, { ok: true, pets: [{ ...reportedPet, version: 'F'.repeat(64) }] }], [list, { ok: true, pets: [{ ...reportedPet, version: 'f'.repeat(63) }] }],
      [list, { ok: true, pets: [{ ...reportedPet, lines: 'Mrrow.' }] }], [list, { ok: true, pets: [{ ...reportedPet, lines: [5] }] }],
      [list, { ok: true, pets: [{ ...reportedPet, name: 5 }] }], [list, { ok: true, pets: [{ ...reportedPet, ownerName: null }] }],
      [list, { ok: true, pets: [{ ...reportedPet, reports: 0 }] }], [list, { ok: true, pets: [{ ...reportedPet, reports: '3' }] }],
      [list, { ok: true, pets: [null] }], [list, { ok: true, outcome: 'cleared', reports: 1 }],
      [clear, { ok: true, pets: [] }], [clear, { ok: true, outcome: 'kept', reports: 1 }], [keep, { ok: true, outcome: 'cleared', reports: 1 }],
      [clear, { ok: true, outcome: 'cleared', reports: 0 }], [clear, { ok: true, outcome: 'cleared', reports: 1.5 }], [keep, { ok: true, outcome: 'kept' }],
      [keep, { ok: true }]];
    for (const [body, bad] of malformed) {
      pets.mockResolvedValueOnce(bad);
      expect(await answerOf(await send(body, 'owner-session', origin)), JSON.stringify(bad).slice(0, 80)).toEqual([503, { ok: false, code: 'unavailable' }]);
    }
  });

  it('passes a store refusal through with its status, and never a reason', async () => {
    const { pets, send } = await setup();
    const refusals: [unknown, unknown][] = [
      [{ ok: false, code: 'conflict' }, [409, { ok: false, code: 'conflict' }]],
      [{ ok: false, code: 'not-found' }, [404, { ok: false, code: 'not-found' }]],
      [{ ok: false, code: 'forbidden' }, [403, { ok: false, code: 'forbidden' }]],
      [{ ok: false, code: 'invalid' }, [400, { ok: false, code: 'invalid' }]],
      [{ ok: false, code: 'conflict', reason: 'live-cap' }, [409, { ok: false, code: 'conflict' }]],
      [{ ok: false, code: 'secret' }, [503, { ok: false, code: 'unavailable' }]],
      [{ ok: false }, [503, { ok: false, code: 'unavailable' }]],
      [null, [503, { ok: false, code: 'unavailable' }]],
    ];
    for (const [refusal, answer] of refusals) {
      pets.mockResolvedValueOnce(refusal);
      expect(await answerOf(await send(clear, 'owner-session', origin)), JSON.stringify(refusal)).toEqual(answer);
    }
    pets.mockRejectedValueOnce(Error('database detail'));
    expect(await answerOf(await send(list, 'owner-session', origin))).toEqual([503, { ok: false, code: 'unavailable' }]);
  });
});
