import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, resetIdentity, creation, request, directEdge } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';

// 2.0.9 (SQL76 section 1, M66; Avi, 25 Dec 2026: "Any report, not counted"): a player writes back on an answered report of their
// own (the command escalate-feedback, public.escalate_feedback), up to three times, each after the team's answer. A follow-up is a
// row of public.feedback_follow_ups (the player reads six columns of their own); the report is `escalated` until the team answers
// it through public.review_feedback, with one team reply titled "New answer to your ..." (ruling R12). Follow-ups never count toward
// the 5 feedback a game day, and their text never reaches a receipt (S-07).
// Ruling R1: every case here removes its accounts' feedback (and with it their follow-ups) before it ends, so no escalated row is
// left for the SQL30 replay of tests/db/economy.test.ts.
const GAME_DAY = 14_400_000;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
type Answer = { status: number; body: { ok: boolean; code?: string; receiptId?: string; value?: { feedbackId: number; leftToday: number } } };
const send = async (token: string, body: unknown): Promise<Answer> => {
  const response = await handleCommand(request(token, body), deps);
  return { status: response.status, body: await response.json() };
};
const DETAILS = { patch: '2.0.9', screen: 'Arena', device: 'Chrome 131, Windows, desktop', window: '1920 x 1080', sentAtMs: 1_791_590_400_000 };
const feedback = (over: Record<string, unknown> = {}) => ({ kind: 'send-feedback', operationId: randomUUID(), category: 'bug',
  text: 'The Arena timer shows a wrong number.', details: DETAILS, ...over });
const FOLLOW_UP = 'It still happens after the patch.';
const escalation = (feedbackId: unknown, over: Record<string, unknown> = {}) => ({ kind: 'escalate-feedback', operationId: randomUUID(), feedbackId,
  text: FOLLOW_UP, ...over });
type Escalated = { ok: boolean; code?: string; receiptId?: string; value?: { feedbackId: number; followUp: number; left: number } };
/** public.escalate_feedback as the backend calls it (service_role), past the Edge parser: SQL's own checks. */
const escalate = async (actorId: string | null, command: Record<string, unknown>) => {
  const { data, error } = await admin.rpc('escalate_feedback', { actor_id: actorId, operation_id: command.operationId ?? null, input: { command } });
  expect(error).toBeNull();
  return data as Escalated;
};
type Reviewed = Record<string, unknown> & { ok: boolean; code?: string };
const reviewAs = async (actorId: string | null, mcp: boolean, input: unknown) => {
  const { data, error } = await admin.rpc('review_feedback', { actor_id: actorId, mcp, input });
  expect(error).toBeNull();
  return data as Reviewed;
};
const review = (actorId: string, input: Record<string, unknown>) => reviewAs(actorId, false, input);
const asMcp = (input: Record<string, unknown>) => reviewAs(null, true, input);
const answer = (editorId: string, id: number, text = 'Thank you, it is fixed in the next patch.') =>
  review(editorId, { tab: 'feedback', action: 'answer', id, text });
const report = async (id: number) => (await sql`select status, answer, answered_at_ms::float8 as answered_at_ms, answer_message_id::int as message,
  answered_via, suggested_answer, suggested_at_ms::float8 as suggested_at_ms from public.feedback where id=${id}`).map(r => ({ ...r }))[0];
const followUps = async (id: number) => (await sql`select n, text, created_at_ms::float8 as created_at_ms, answer, answered_at_ms::float8 as answered_at_ms,
  answer_message_id::int as answer_message_id, answered_via from public.feedback_follow_ups where feedback_id=${id} order by n`).map(r => ({ ...r }));
const receipts = async (ownerId: string) => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${ownerId}`)[0].n as number;
const audits = async (id: number) => (await sql`select actor::text, mcp, action, tab, feedback_id::int as feedback from private.game_info_audit
  where feedback_id=${id} order by id`).map(r => ({ ...r }));
const accounts: string[] = [];
/** A signed-in account with a gladiator (created through the adapter, without the HTTP rate limit). */
async function player(name = 'Follow ' + randomUUID().slice(0, 8)) {
  const owner = await account();
  const created = await database.createGladiator({ userId: owner.id }, creation(name));
  if (!created.ok) throw Error('creation failed');
  accounts.push(owner.id);
  return { ...owner, gid: created.value.gladiatorId, name };
}
const editors: string[] = [];
async function editor() {
  const owner = await account();
  await sql`insert into private.game_info_editors(user_id) values(${owner.id})`;
  editors.push(owner.id);
  return owner;
}
/** R1: runs a case and then removes its accounts' feedback, whatever happened. */
async function cleanly(run: () => Promise<void>) {
  try { await run(); } finally { await sql`delete from public.feedback where owner_id = any(${accounts.splice(0)}::uuid[])`; }
}
/** A report the player sent and the editor answered. */
async function answered(me: { token: string }, editorId: string, over: Record<string, unknown> = {}) {
  const id = (await send(me.token, feedback(over))).body.value!.feedbackId;
  expect(await answer(editorId, id)).toMatchObject({ ok: true, status: 'answered' });
  return id;
}

beforeEach(resetIdentity);
afterEach(async () => { await sql`delete from private.game_info_editors where user_id = any(${editors.splice(0)}::uuid[])`; });
afterAll(() => sql.end());
beforeAll(async () => {
  // A run must not straddle a game-day boundary (it resets the daily count); wait out the last two minutes of a game day.
  const remaining = GAME_DAY - (Date.now() % GAME_DAY);
  if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
}, 121_000 + 30_000);

describe('feedback follow-ups', () => {
  it('an answered report can be escalated three times, each after an answer', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const id = await answered(me, owner.id);
    for (const n of [1, 2, 3]) {
      const sent = await escalate(me.id, escalation(id, { text: `Follow-up number ${n}: it still happens.` }));
      expect(sent).toEqual({ ok: true, receiptId: expect.any(String), value: { feedbackId: id, followUp: n, left: 3 - n } });
      expect((await report(id)).status).toBe('escalated');
      // A second one before the team answers: conflict, and nothing is written.
      expect(await escalate(me.id, escalation(id))).toEqual({ ok: false, code: 'conflict' });
      expect(await followUps(id)).toHaveLength(n);
      expect(await answer(owner.id, id, `Answer to follow-up ${n}.`)).toMatchObject({ ok: true, id, status: 'answered' });
    }
    // After the third answer a fourth is conflict.
    const before = await receipts(me.id);
    expect(await escalate(me.id, escalation(id))).toEqual({ ok: false, code: 'conflict' });
    expect(await receipts(me.id)).toBe(before);
    expect((await followUps(id)).map(f => [f.n, f.text, f.answer, f.answered_via])).toEqual([1, 2, 3].map(n =>
      [n, `Follow-up number ${n}: it still happens.`, `Answer to follow-up ${n}.`, 'owner']));
    expect((await report(id)).status).toBe('answered');
  }));

  it('only an answered report of your own', () => cleanly(async () => {
    const me = await player(), other = await player(), owner = await editor();
    const fresh = (await send(me.token, feedback())).body.value!.feedbackId;
    const read = (await send(me.token, feedback({ category: 'idea' }))).body.value!.feedbackId;
    expect(await review(owner.id, { tab: 'feedback', action: 'mark-read', id: read })).toMatchObject({ ok: true, status: 'read' });
    const theirs = await answered(other, owner.id);
    const before = { receipts: await receipts(me.id), statuses: [(await report(fresh)).status, (await report(read)).status, (await report(theirs)).status] };
    expect(await escalate(me.id, escalation(fresh))).toEqual({ ok: false, code: 'conflict' });
    expect(await escalate(me.id, escalation(read))).toEqual({ ok: false, code: 'conflict' });
    expect(await escalate(me.id, escalation(theirs))).toEqual({ ok: false, code: 'not-found' });
    expect(await escalate(me.id, escalation(999_999))).toEqual({ ok: false, code: 'not-found' });
    // A refusal writes nothing: no follow-up, no receipt, no status change.
    expect(await sql`select count(*)::int as n from public.feedback_follow_ups`).toEqual([{ n: 0 }]);
    expect({ receipts: await receipts(me.id), statuses: [(await report(fresh)).status, (await report(read)).status, (await report(theirs)).status] })
      .toEqual(before);
    expect(before.statuses).toEqual(['new', 'read', 'answered']);
    // No account: unauthenticated.
    expect(await escalate(null, escalation(theirs))).toEqual({ ok: false, code: 'unauthenticated' });
  }));

  it('the text rule is the report rule', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const id = await answered(me, owner.id);
    for (const text of ['   nine char   ', 'x'.repeat(1001), '', 42, null])
      expect(await escalate(me.id, escalation(id, { text })), JSON.stringify(text)?.slice(0, 20)).toEqual({ ok: false, code: 'invalid' });
    // Exactly the four keys, the call's own operation id, a whole report id from 1.
    const { text: _text, ...withoutText } = escalation(id);
    for (const bad of [escalation(id, { extra: 1 }), escalation(id, { category: 'bug' }), withoutText, escalation('7'), escalation(0), escalation(1.5),
      escalation(id, { kind: 'send-feedback' })]) expect(await escalate(me.id, bad), JSON.stringify(bad)).toEqual({ ok: false, code: 'invalid' });
    const mismatched = escalation(id);
    const { data } = await admin.rpc('escalate_feedback', { actor_id: me.id, operation_id: randomUUID(), input: { command: mismatched } });
    expect(data).toEqual({ ok: false, code: 'invalid' });
    expect(await followUps(id)).toEqual([]);
    // 10 characters once trimmed save (stored trimmed); after the answer, 1,000 save too.
    expect(await escalate(me.id, escalation(id, { text: '  ten chars!  \n' }))).toMatchObject({ ok: true, value: { followUp: 1 } });
    await answer(owner.id, id);
    expect(await escalate(me.id, escalation(id, { text: 'y'.repeat(1000) }))).toMatchObject({ ok: true, value: { followUp: 2 } });
    expect((await followUps(id)).map(f => f.text)).toEqual(['ten chars!', 'y'.repeat(1000)]);
  }));

  it('follow-ups never use the daily limit', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const ids: number[] = [];
    for (let n = 0; n < 5; n++) {
      const sent = await send(me.token, feedback({ text: `Report number ${n + 1} of the game day.` }));
      expect(sent.body.value!.leftToday).toBe(4 - n);
      ids.push(sent.body.value!.feedbackId);
    }
    await answer(owner.id, ids[0]);
    // Escalating after the fifth report succeeds, and a sixth report is still daily-limit.
    expect(await escalate(me.id, escalation(ids[0]))).toMatchObject({ ok: true, value: { followUp: 1, left: 2 } });
    expect(await send(me.token, feedback({ text: 'A sixth report of the game day.' }))).toEqual({ status: 409, body: { ok: false, code: 'daily-limit' } });
    expect(await sql`select count(*)::int as n from public.feedback where owner_id=${me.id}`).toEqual([{ n: 5 }]);
  }));

  it('the receipt keeps the length, not the text', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const id = await answered(me, owner.id);
    const command = escalation(id, { text: '  The timer is still wrong after the patch.\n' });
    const first = await escalate(me.id, command);
    expect(first).toMatchObject({ ok: true, value: { feedbackId: id, followUp: 1, left: 2 } });
    const [stored] = await sql`select request, request_digest=sha256(convert_to(${sql.json(command as never)}::jsonb::text,'UTF8')) as digest, result
      from public.operation_receipts where receipt_id=${first.receiptId!}`;
    expect({ ...stored }).toEqual({ request: { kind: 'escalate-feedback', operationId: command.operationId, feedbackId: id, textLength: command.text.length },
      digest: true, result: first });
    expect(JSON.stringify(stored.request)).not.toContain('timer');
    // A replay with the same id returns the first answer, even after the team answered; the same id with other text is conflict.
    await answer(owner.id, id);
    expect(await escalate(me.id, command)).toEqual(first);
    expect(await escalate(me.id, { ...command, text: 'Another text under the same operation.' })).toEqual({ ok: false, code: 'conflict' });
    expect(await followUps(id)).toHaveLength(1);
  }));

  it('two escalations at once make one follow-up', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const id = await answered(me, owner.id);
    // Both calls wait on the account lock, held here, and run the moment it is released.
    let locked!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const holder = sql.begin(async tx => { await tx`select pg_advisory_xact_lock(hashtextextended(${me.id}::text,0))`; locked(); await held; });
    await ready;
    const both = Promise.all([escalate(me.id, escalation(id, { text: 'The first of two at once.' })),
      escalate(me.id, escalation(id, { text: 'The second of two at once.' }))]);
    try {
      let waiting = 0;
      for (let n = 0; n < 300 && waiting < 2; n++) {
        waiting = (await sql`select count(*)::int as n from pg_locks where locktype='advisory' and not granted`)[0].n;
        if (waiting < 2) await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(2);
    } finally { release(); await holder; }
    const results = await both;
    expect(results.map(r => r.ok ? r.value!.followUp : r.code).sort()).toEqual([1, 'conflict']);
    expect(await followUps(id)).toHaveLength(1);
  }));

  it('the team answers a follow-up', () => cleanly(async () => {
    const me = await player(), other = await player(), owner = await editor();
    const titles = { bug: 'New answer to your bug report', idea: 'New answer to your idea', balance: 'New answer to your balance report',
      other: 'New answer to your feedback' };
    for (const category of ['bug', 'idea', 'balance', 'other'] as const) {
      const id = await answered(me, owner.id, { category });
      const first = await report(id);
      expect(await escalate(me.id, escalation(id))).toMatchObject({ ok: true, value: { followUp: 1 } });
      const audited = (await audits(id)).length;
      const sent = await answer(owner.id, id, '  Found it this time.\n\nIt is fixed in the next patch.  ');
      expect(sent).toEqual({ ok: true, id, status: 'answered', messageId: expect.any(Number) });
      const [message] = await sql`select kind, title, preview, body, recipient_id::text as recipient, published_at_ms::float8 as at
        from public.game_messages where id=${sent.messageId as number}`;
      expect({ ...message }).toEqual({ kind: 'team-reply', title: titles[category], preview: 'Found it this time. It is fixed in the next patch.',
        body: [{ p: 'Found it this time.' }, { p: 'It is fixed in the next patch.' }], recipient: me.id, at: expect.any(Number) });
      expect(await followUps(id)).toEqual([{ n: 1, text: FOLLOW_UP, created_at_ms: expect.any(Number), answer: 'Found it this time.\n\nIt is fixed in the next patch.',
        answered_at_ms: message.at, answer_message_id: sent.messageId, answered_via: 'owner' }]);
      // The report is answered again, keeps its first answer and its time, and has no suggestion.
      expect(await report(id)).toEqual({ ...first, status: 'answered', suggested_answer: null, suggested_at_ms: null });
      expect(await audits(id)).toHaveLength(audited + 1);
      expect((await audits(id)).at(-1)).toEqual({ actor: owner.id, mcp: false, action: 'answer', tab: 'feedback', feedback: id });
    }
    // To that player only.
    const replies = async (client: typeof me.client) => (await client.from('game_messages').select('id').eq('kind', 'team-reply')).data!.length;
    expect(await replies(me.client)).toBe(8);
    expect(await replies(other.client)).toBe(0);
    // An approved suggestion answers a follow-up too, as claude-approved, and clears the suggestion.
    const id = await answered(me, owner.id);
    await escalate(me.id, escalation(id));
    const suggested = await asMcp({ tab: 'feedback', action: 'suggest', id, text: 'Thanks, we are looking at it again.' });
    expect(suggested).toEqual({ ok: true, id, status: 'escalated', suggestedAtMs: expect.any(Number) });
    expect(await review(owner.id, { tab: 'feedback', action: 'answer', id, text: 'Thanks, we are looking at it again.', fromSuggestion: true,
      suggestedAtMs: suggested.suggestedAtMs })).toMatchObject({ ok: true, status: 'answered' });
    expect((await followUps(id))[0]).toMatchObject({ answer: 'Thanks, we are looking at it again.', answered_via: 'claude-approved' });
    expect(await report(id)).toMatchObject({ status: 'answered', answered_via: 'owner', suggested_answer: null, suggested_at_ms: null });
    // An answered report with no open follow-up stays conflict.
    expect(await answer(owner.id, id, 'A second answer.')).toEqual({ ok: false, code: 'conflict' });
  }));

  it('the team list shows the thread', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const older = await answered(me, owner.id);
    const newer = (await send(me.token, feedback({ category: 'idea', text: 'A way to rename the gladiator.' }))).body.value!.feedbackId;
    await new Promise(resolve => setTimeout(resolve, 10));
    await escalate(me.id, escalation(older));
    type Item = { id: number; status: string; createdAtMs: number; answeredAtMs: number | null; latestAtMs: number;
      followUps: { n: number; text: string; createdAtMs: number; answer: string | null; answeredAtMs: number | null; answeredVia: string | null }[] };
    const list = async (filter: string) => (await review(owner.id, { tab: 'feedback', action: 'list', filter })) as Reviewed & { items: Item[]; newCount: number };
    const fresh = await list('new');
    // New and its count include the escalated report, listed first by its latest time (its follow-up's).
    expect(fresh.newCount).toBe(2);
    expect(fresh.items.map(i => [i.id, i.status])).toEqual([[older, 'escalated'], [newer, 'new']]);
    const [thread, plain] = fresh.items;
    expect(thread.followUps).toEqual([{ n: 1, text: FOLLOW_UP, createdAtMs: expect.any(Number), answer: null, answeredAtMs: null, answeredVia: null }]);
    expect(thread.latestAtMs).toBe(thread.followUps[0].createdAtMs);
    expect(thread.latestAtMs).toBeGreaterThan(plain.createdAtMs);
    expect(plain).toMatchObject({ followUps: [], latestAtMs: plain.createdAtMs });
    expect((await list('all')).items.map(i => i.id)).toEqual([older, newer]);
    // Answered lists the answered ones only.
    expect((await list('answered')).items).toEqual([]);
    // Mark read leaves it escalated; Claude may suggest on it.
    expect(await review(owner.id, { tab: 'feedback', action: 'mark-read', id: older })).toEqual({ ok: true, id: older, status: 'escalated' });
    expect((await report(older)).status).toBe('escalated');
    expect(await asMcp({ tab: 'feedback', action: 'suggest', id: older, text: 'Thanks, we will look again.' }))
      .toEqual({ ok: true, id: older, status: 'escalated', suggestedAtMs: expect.any(Number) });
    // Answered: the follow-up's answer is the latest time, and the report leaves New.
    await answer(owner.id, older, 'Found it.');
    const after = await list('all');
    expect(after.items[0]).toMatchObject({ id: older, status: 'answered', suggestion: null,
      followUps: [{ n: 1, answer: 'Found it.', answeredVia: 'owner', answeredAtMs: expect.any(Number) }] });
    expect(after.items[0].latestAtMs).toBe(after.items[0].followUps[0].answeredAtMs);
    expect((await list('new')).items.map(i => i.id)).toEqual([newer]);
    expect((await list('answered')).items.map(i => i.id)).toEqual([older]);
  }));

  it('a player reads their own follow-ups, six columns', () => cleanly(async () => {
    const me = await player(), other = await player(), owner = await editor();
    const id = await answered(me, owner.id);
    await escalate(me.id, escalation(id));
    const mine = await me.client.from('feedback_follow_ups').select('id,feedback_id,n,text,created_at_ms,answered_at_ms');
    expect(mine.error).toBeNull();
    expect(mine.data).toEqual([{ id: expect.any(Number), feedback_id: id, n: 1, text: FOLLOW_UP, created_at_ms: expect.any(Number), answered_at_ms: null }]);
    for (const column of ['answer', 'owner_id', 'answered_via', 'answer_message_id', '*']) {
      const { error } = await me.client.from('feedback_follow_ups').select(column);
      expect(error?.code, column).toBe('42501');
    }
    expect((await other.client.from('feedback_follow_ups').select('id')).data).toEqual([]);
    const visitor = await anonymous.from('feedback_follow_ups').select('id');
    expect(visitor.data ?? []).toEqual([]);
    // No client writes a follow-up or calls the command's function.
    expect((await me.client.from('feedback_follow_ups').insert({ feedback_id: id, owner_id: me.id, n: 2, text: FOLLOW_UP, created_at_ms: 0 })).error?.code)
      .toBe('42501');
    expect((await me.client.from('feedback_follow_ups').update({ answered_at_ms: 1 }).eq('feedback_id', id)).error?.code).toBe('42501');
    for (const client of [me.client, anonymous]) {
      const { error } = await client.rpc('escalate_feedback', { actor_id: me.id, operation_id: randomUUID(), input: { command: escalation(id) } });
      expect(error).not.toBeNull();
    }
    expect(await followUps(id)).toHaveLength(1);
  }));

  it('the answered checks hold in the table', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const fresh = (await send(me.token, feedback())).body.value!.feedbackId;
    const done = await answered(me, owner.id, { category: 'idea' });
    const [{ message }] = await sql`select answer_message_id::int as message from public.feedback where id=${done}`;
    const refused = (statement: string) => expect(sql.begin(tx => tx.unsafe(statement)), statement.slice(0, 80)).rejects.toMatchObject({ code: '23514' });
    // Escalated without an answer; a follow-up answered without its message, or its message without the rest; a fourth; a short text.
    await refused(`update public.feedback set status='escalated' where id=${fresh}`);
    await refused(`update public.feedback set status='escalated', answered_via=null where id=${done}`);
    const insert = (columns: string, values: string) => `insert into public.feedback_follow_ups(feedback_id,owner_id,n,text,created_at_ms${columns})
      values(${done},'${me.id}',1,'${FOLLOW_UP}',0${values})`;
    await refused(insert(',answer,answered_at_ms,answered_via', `,'An answer.',1,'owner'`));
    await refused(insert(',answer_message_id', `,${message}`));
    await refused(insert(',answer,answered_at_ms,answer_message_id', `,'An answer.',1,${message}`));
    await refused(`insert into public.feedback_follow_ups(feedback_id,owner_id,n,text,created_at_ms) values(${done},'${me.id}',4,'${FOLLOW_UP}',0)`);
    await refused(`insert into public.feedback_follow_ups(feedback_id,owner_id,n,text,created_at_ms) values(${done},'${me.id}',1,'too short',0)`);
    // One follow-up per number.
    await expect(sql.begin(tx => tx.unsafe(`${insert('', '')}; ${insert('', '')}`))).rejects.toMatchObject({ code: '23505' });
    expect(await followUps(done)).toEqual([]);
  }));

  it('escalate goes through the real local Edge runtime', () => cleanly(async () => {
    const me = await player(), owner = await editor();
    const id = await answered(me, owner.id, { category: 'balance' });
    const response = directEdge(me.token, escalation(id));
    expect(response).toMatchObject({ status: 200, origin: 'http://127.0.0.1:3000', body: { ok: true, value: { feedbackId: id, followUp: 1, left: 2 } } });
    expect(directEdge(me.token, escalation(id, { text: 'short' })).status).toBe(400);
    expect(directEdge(me.token, escalation(id))).toMatchObject({ status: 409, body: { ok: false, code: 'conflict' } });
    expect(await followUps(id)).toEqual([expect.objectContaining({ n: 1, text: FOLLOW_UP })]);
  }));
});
