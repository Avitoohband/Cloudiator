import { expect, test } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readOwnFeedback } from '../../src/lib/api/reads';

// Patch 1.9 (M34) and 2.0.9 (SQL76): the account's own feedback with its follow-ups, read defensively.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function api(reports: unknown[], followUps: () => Response) {
  const requests: { table: string; query: URLSearchParams }[] = [];
  const client: SupabaseClient = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    requests.push({ table, query: url.searchParams });
    return table === 'feedback_follow_ups' ? followUps() : json(reports);
  } } });
  return { client, requests };
}
const report = (id: number, status: string) => ({ id, category: 'bug', text: `Report ${id}`, status, created_at_ms: id * 100, answered_at_ms: status === 'new' ? null : id * 100 + 1 });
const read = (id: number, status: string) => ({ id, category: 'bug', text: `Report ${id}`, status, createdAtMs: id * 100, answeredAtMs: status === 'new' ? null : id * 100 + 1 });
const followUp = (id: number, feedbackId: number, n: number, over: Record<string, unknown> = {}) =>
  ({ id, feedback_id: feedbackId, n, text: `Follow-up ${n}`, created_at_ms: 1000 + n, answered_at_ms: null, ...over });
const threadRow = (id: number, n: number, over: Record<string, unknown> = {}) => ({ id, n, text: `Follow-up ${n}`, createdAtMs: 1000 + n, answeredAtMs: null, ...over });

test('an escalated report and its follow-ups are read, sorted by n', async () => {
  const { client, requests } = api([report(3, 'escalated'), report(2, 'answered'), report(1, 'new')], () => json([
    followUp(12, 3, 2), followUp(11, 3, 1, { answered_at_ms: 1500 }), followUp(13, 2, 1, { answered_at_ms: '1600' })]));
  expect(await readOwnFeedback(client)).toEqual([
    { ...read(3, 'escalated'), followUps: [threadRow(11, 1, { answeredAtMs: 1500 }), threadRow(12, 2)] },
    { ...read(2, 'answered'), followUps: [threadRow(13, 1, { answeredAtMs: 1600 })] },
    { ...read(1, 'new'), followUps: [] },
  ]);
  expect(requests.map(r => r.table)).toEqual(['feedback', 'feedback_follow_ups']);
  expect(requests[0].query.get('select')).toBe('id,category,text,status,created_at_ms,answered_at_ms');
  expect(requests[1].query.get('select')).toBe('id,feedback_id,n,text,created_at_ms,answered_at_ms');
  expect(requests[1].query.get('feedback_id')).toBe('in.(3,2,1)');
});

test('a malformed follow-up drops alone', async () => {
  const { client } = api([report(3, 'escalated')], () => json([followUp(11, 3, 1), null, followUp(12, 3, 4), followUp(13, 3, 0),
    followUp(14, 3, 2, { text: 5 }), followUp(0, 3, 2), followUp(15, 3, 2, { created_at_ms: null }), followUp(16, 3, 2, { answered_at_ms: 'soon' }),
    followUp(17, 9, 2), followUp(18, 3, 3)]));
  expect((await readOwnFeedback(client))[0].followUps).toEqual([threadRow(11, 1), threadRow(18, 3)]);
});

test('an old server with no follow-up table still lists reports', async () => {
  const { client } = api([report(2, 'answered')], () => json({ code: 'PGRST205', message: 'no such table' }, 404));
  expect(await readOwnFeedback(client)).toEqual([{ ...read(2, 'answered'), followUps: [] }]);
});

test('asks for no follow-ups when there is no report', async () => {
  const { client, requests } = api([], () => json([]));
  expect(await readOwnFeedback(client)).toEqual([]);
  expect(requests.map(r => r.table)).toEqual(['feedback']);
});
