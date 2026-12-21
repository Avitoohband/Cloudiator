import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { account, admin, anonymous, sql } from '../fixtures/db.ts';

// Patch 2.0.3 (SQL66, idea 145): bug and fix notices. A Game Info editor (private.game_info_editors), never the MCP credential,
// posts a "Known bug" or "Fixed" line for 1-48 hours, lists and ends them through public.owner_notices(actor_id, mcp, input), the
// backend's alone. The notices live in the backend-only private.game_notices; a trigger mirrors the 3 newest live ones into
// public.world_revision_state.notices, and the 30-second read public.world_revision shows those still live at the read, to
// visitors too. At most 3 live and 20 posted a UTC day. Every call here is the backend's (service_role), as the game-info Edge
// function makes it.
// Patch 2.0.5 (SQL73, M63; Avi, 2026-12-21): each post also posts the notice for everyone under Messages › Admin messages
// (public.game_messages, kind admin, title Known bug or Fixed), in the same transaction; the backend's message guard
// (private.guard_team_reply) admits that one copy and nothing else.

const HOUR_MS = 3_600_000;
const forbidden = { ok: false, code: 'forbidden' };
const invalid = { ok: false, code: 'invalid' };
const conflict = { ok: false, code: 'conflict' };
const notFound = { ok: false, code: 'not-found' };
const refused = (reason: string) => ({ ok: false, code: 'invalid', reason });
const liveCap = { ok: false, code: 'conflict', reason: 'live-cap' };
const dailyCap = { ok: false, code: 'rate-limited', reason: 'daily-cap' };
const TEXT = 'A Deep trip is holding changes.';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;
const list = { tab: 'notices', action: 'list' };
const post = (fields: Record<string, unknown> = {}) => ({ tab: 'notices', action: 'post', kind: 'bug', text: TEXT, hours: 6, ...fields });
const end = (id: unknown) => ({ tab: 'notices', action: 'end', id });

/** The backend's call through the Data API, as service_role. */
async function notices(actorId: string | null, input: unknown, mcp: boolean | null = false): Promise<Answer> {
  const { data, error } = await admin.rpc('owner_notices', { actor_id: actorId, mcp, input });
  if (error) throw Error(`owner_notices: ${error.message}`);
  return data as Answer;
}

/** Editors this file allowlisted; removed after each case (other rows of the local allowlist are left alone). */
const editors: string[] = [];
async function editor() {
  const owner = await account();
  await sql`insert into private.game_info_editors(user_id) values(${owner.id})`;
  editors.push(owner.id);
  return owner;
}
/** A notice written directly (an operator's row): created `createdAgoMs` before now, ending `endsInMs` from now. Returns its id. */
const direct = async (kind: string, body: string, createdAgoMs: number, endsInMs: number, ended = false) => (await sql`
  insert into private.game_notices(kind,body,created_at_ms,ends_at_ms,ended_at_ms)
  select ${kind},${body},t.n-${createdAgoMs}::bigint,t.n+${endsInMs}::bigint,case when ${ended}::boolean then t.n end
  from (select floor(extract(epoch from clock_timestamp())*1000)::bigint as n) t returning id::text as id`)[0].id as string;
/** The notices a visitor reads in the 30-second revision read. */
async function visitorNotices() {
  const { data, error } = await anonymous.from('world_revision').select('notices').single();
  expect(error).toBeNull();
  return (data as { notices: unknown }).notices;
}

/** SQL73: removes the Admin copies of the notices (a copy has its notice's text and posting time), before the notices go. */
const removeCopies = () => sql`delete from public.game_messages m using private.game_notices n
  where m.kind='admin' and m.recipient_id is null and m.published_at_ms=n.created_at_ms and m.preview=n.body`;
// Only this file writes notices: start and end every case with none (the trigger empties the mirror too), and without their copies.
beforeAll(async () => { await removeCopies(); await sql`delete from private.game_notices`; });
afterEach(async () => {
  await removeCopies();
  await sql`delete from private.game_notices`;
  await sql`delete from private.game_info_editors where user_id = any(${editors.splice(0)}::uuid[])`;
});

describe('bug and fix notices (SQL66, idea 145)', () => {
  it('lets only an editor post, list and end; the MCP credential and other accounts are forbidden', async () => {
    const player = await account();
    for (const input of [list, post(), end(randomUUID())]) expect(await notices(player.id, input)).toEqual(forbidden);
    const owner = await editor();
    expect(await notices(owner.id, list, true)).toEqual(forbidden);
    expect(await notices(owner.id, list, null)).toEqual(forbidden);
    expect(await notices(null, list)).toEqual(forbidden);
    // No client role can call it at all.
    expect((await anonymous.rpc('owner_notices', { actor_id: owner.id, mcp: false, input: list })).error).not.toBeNull();

    expect(await notices(owner.id, list)).toEqual({ ok: true, live: [], ended: [], postedToday: 0 });
    const posted = await notices(owner.id, post());
    expect(posted).toEqual({ ok: true, notice: { id: expect.any(String), kind: 'bug', text: TEXT, createdAtMs: expect.any(Number),
      endsAtMs: posted.notice.createdAtMs + 6 * HOUR_MS, endedAtMs: null } });
    expect(await notices(owner.id, list)).toEqual({ ok: true, live: [posted.notice], ended: [], postedToday: 1 });
    const ended = await notices(owner.id, end(posted.notice.id));
    expect(ended).toEqual({ ok: true, notice: { ...posted.notice, endedAtMs: expect.any(Number) } });
    expect(ended.notice.endedAtMs).toBeGreaterThanOrEqual(posted.notice.createdAtMs);
    expect(await notices(owner.id, list)).toEqual({ ok: true, live: [], ended: [ended.notice], postedToday: 1 });
    // Who posted is kept, never answered.
    expect((await sql`select created_by::text as by from private.game_notices where id=${posted.notice.id}`)[0].by).toBe(owner.id);
  });

  it('trims the text and keeps 1-140 characters on one line, 1-48 whole hours and a known kind', async () => {
    const owner = await editor();
    const ok = async (fields: Record<string, unknown>) => {
      const answer = await notices(owner.id, post(fields));
      expect(answer.ok, JSON.stringify(fields).slice(0, 80)).toBe(true);
      expect(await notices(owner.id, end(answer.notice.id))).toMatchObject({ ok: true });
      return answer.notice;
    };
    expect((await ok({ text: '  Fixed the Deep.  ', kind: 'fixed' }))).toMatchObject({ kind: 'fixed', text: 'Fixed the Deep.' });
    expect((await ok({ text: 'x'.repeat(140) })).text).toHaveLength(140);
    // 140 characters, not 140 UTF-16 units.
    expect([...(await ok({ text: '\u{1F525}'.repeat(140) })).text]).toHaveLength(140);
    const one = await ok({ hours: 1 });
    expect(one.endsAtMs - one.createdAtMs).toBe(HOUR_MS);
    const most = await ok({ hours: 48 });
    expect(most.endsAtMs - most.createdAtMs).toBe(48 * HOUR_MS);

    for (const text of ['x'.repeat(141), '', '   ', 'a\nb', 'a\rb']) expect(await notices(owner.id, post({ text }))).toEqual(refused('text'));
    for (const hours of [0, 49, 1.5, -6]) expect(await notices(owner.id, post({ hours }))).toEqual(refused('hours'));
    expect(await notices(owner.id, post({ kind: 'info' }))).toEqual(refused('kind'));
    // Wrong types, missing or extra keys, an unknown action or tab, and a non-object are plain invalid.
    for (const input of [post({ kind: 1 }), post({ text: null }), post({ hours: '6' }), post({ extra: 1 }),
      { tab: 'notices', action: 'post', kind: 'bug', text: TEXT }, { tab: 'notices', action: 'delete' }, { tab: 'codes', action: 'list' },
      { ...list, extra: true }, [list], 'list']) {
      expect(await notices(owner.id, input), JSON.stringify(input)).toEqual(invalid);
    }
    expect((await sql`select count(*)::int as n from private.game_notices where ended_at_ms is null`)[0].n).toBe(0);
  });

  it('refuses a 4th live notice and a 21st post of the UTC day, counting ended posts but not yesterday\'s', async () => {
    const owner = await editor();
    const first = await notices(owner.id, post({ text: 'First' }));
    await notices(owner.id, post({ text: 'Second' }));
    await notices(owner.id, post({ text: 'Third' }));
    expect(await notices(owner.id, post({ text: 'Fourth' }))).toEqual(liveCap);
    await notices(owner.id, end(first.notice.id));
    expect(await notices(owner.id, post({ text: 'Fourth' }))).toMatchObject({ ok: true });
    // Yesterday's post does not count; 16 ended posts of today make 20 with the 4 above.
    await sql`insert into private.game_notices(kind,body,created_at_ms,ends_at_ms,ended_at_ms)
      select 'bug','Yesterday',d-1000,d+${HOUR_MS}::bigint,d from (select floor(extract(epoch from clock_timestamp())*1000)::bigint/86400000*86400000 as d) t`;
    for (let i = 0; i < 16; i += 1) await direct('fixed', `Ended ${i}`, 0, HOUR_MS, true);
    expect((await notices(owner.id, list)).postedToday).toBe(20);
    const live = (await notices(owner.id, list)).live as Answer[];
    await notices(owner.id, end(live[0].id));
    expect(await notices(owner.id, post({ text: 'One too many' }))).toEqual(dailyCap);
    // Another editor shares the day's 20.
    expect(await notices((await editor()).id, post({ text: 'Another editor' }))).toEqual(dailyCap);
  });

  it('ends a live notice once; a second end and an expired notice are conflicts; an unknown id is not-found', async () => {
    const owner = await editor();
    const posted = await notices(owner.id, post());
    expect(await notices(owner.id, end(posted.notice.id))).toMatchObject({ ok: true });
    expect(await notices(owner.id, end(posted.notice.id))).toEqual(conflict);
    expect(await notices(owner.id, end(await direct('bug', 'Expired', 10 * HOUR_MS, -HOUR_MS)))).toEqual(conflict);
    expect(await notices(owner.id, end(randomUUID()))).toEqual(notFound);
    for (const input of [end('not-a-uuid'), end(7), { ...end(posted.notice.id), extra: 1 }]) {
      expect(await notices(owner.id, input)).toEqual(invalid);
    }
  });

  it('lists every live notice newest first and the 10 most recently ended or expired', async () => {
    const owner = await editor();
    const expired = await direct('bug', 'Expired', 10 * HOUR_MS, -HOUR_MS);
    const ids: string[] = [];
    for (let i = 0; i < 11; i += 1) ids.push(await direct('fixed', `Ended ${i}`, (20 - i) * 60_000, HOUR_MS, true));
    const live = await direct('bug', 'Live', 60_000, HOUR_MS);
    const answer = await notices(owner.id, list);
    expect(answer.live.map((n: Answer) => n.id)).toEqual([live]);
    expect(answer.ended).toHaveLength(10);
    expect(answer.ended.map((n: Answer) => n.id)).not.toContain(expired);
    expect(answer.ended[0]).toEqual({ id: expect.any(String), kind: 'fixed', text: expect.stringMatching(/^Ended /), createdAtMs: expect.any(Number),
      endsAtMs: expect.any(Number), endedAtMs: expect.any(Number) });
  });

  it('shows visitors the 3 newest live notices as {id, kind, text, endsAtMs} in the revision read', async () => {
    const a = await direct('bug', 'Notice A', 4 * 60_000, HOUR_MS);
    const b = await direct('fixed', 'Notice B', 3 * 60_000, 2 * HOUR_MS);
    const c = await direct('bug', 'Notice C <b>x</b>', 2 * 60_000, HOUR_MS);
    const d = await direct('fixed', 'Notice D', 60_000, HOUR_MS);
    await direct('bug', 'Ended', 30_000, HOUR_MS, true);
    await direct('bug', 'Expired', 10 * HOUR_MS, -HOUR_MS);
    const ends = async (id: string) => Number((await sql`select ends_at_ms from private.game_notices where id=${id}`)[0].ends_at_ms);
    expect(await visitorNotices()).toEqual([
      { id: d, kind: 'fixed', text: 'Notice D', endsAtMs: await ends(d) },
      { id: c, kind: 'bug', text: 'Notice C <b>x</b>', endsAtMs: await ends(c) },
      { id: b, kind: 'fixed', text: 'Notice B', endsAtMs: await ends(b) },
    ]);
    // Ending one brings the next live one in.
    const owner = await editor();
    await notices(owner.id, end(d));
    expect((await visitorNotices() as Answer[]).map(n => n.id)).toEqual([c, b, a]);
    // Signed-in players read the same column; every other revision column is unchanged.
    const { data, error } = await anonymous.from('world_revision').select('*').single();
    expect(error).toBeNull();
    expect(Object.keys(data!).sort()).toEqual(['latest_patch', 'notices', 'published_slot_index', 'revision', 'rules_version',
      'server_now_ms', 'slot_index']);
  });

  it('hides a mirrored notice once its end passes at the read, without a write', async () => {
    // In a rolled-back transaction: a mirror holding one notice that has ended by the clock and one still live.
    const read = await sql.begin(async q => {
      await q`update public.world_revision_state set notices=jsonb_build_array(
        jsonb_build_object('id',${randomUUID()}::text,'kind','bug','text','Gone','endsAtMs',floor(extract(epoch from clock_timestamp())*1000)::bigint-1),
        jsonb_build_object('id','b0000000-0000-4000-8000-000000000001','kind','fixed','text','Still here','endsAtMs',floor(extract(epoch from clock_timestamp())*1000)::bigint+${HOUR_MS}::bigint))
        where singleton`;
      await q`set local role anon`;
      const [row] = await q`select notices from public.world_revision`;
      await q`reset role`;
      throw Object.assign(Error('rollback only'), { row });
    }).catch((error: { row?: Answer }) => { if (!error.row) throw error; return error.row; });
    expect((read.notices as Answer[]).map(n => n.text)).toEqual(['Still here']);
  });

  it('lets an editor who posted delete their account: the notice stays, without its author', async () => {
    // Found by the first run of tests/db/game-info.test.ts on SQL66: the account deletion (as supabase_auth_admin) sets created_by
    // null, and a mirror trigger firing on that update was refused the revision row, so every account deletion failed.
    const owner = await editor();
    const posted = await notices(owner.id, post());
    const before = await visitorNotices();
    const { error } = await admin.auth.admin.deleteUser(owner.id);
    expect(error).toBeNull();
    editors.splice(editors.indexOf(owner.id), 1);
    expect((await sql`select created_by from private.game_notices where id=${posted.notice.id}`)[0].created_by).toBeNull();
    expect(await visitorNotices()).toEqual(before);
  });

  it('keeps the notices backend-only: no client role reads the table or runs its functions', async () => {
    const [row] = await sql`select
      has_table_privilege('anon','private.game_notices','select') as anon_read,
      has_table_privilege('authenticated','private.game_notices','select') as player_read,
      has_table_privilege('service_role','private.game_notices','select') as backend_read,
      has_table_privilege('service_role','private.game_notices','insert') as backend_insert,
      has_table_privilege('service_role','private.game_notices','update') as backend_update,
      has_table_privilege('service_role','private.game_notices','delete') as backend_delete,
      (select relrowsecurity from pg_class where oid='private.game_notices'::regclass) as row_security,
      has_function_privilege('anon','public.owner_notices(uuid,boolean,jsonb)','execute') as anon_call,
      has_function_privilege('authenticated','public.owner_notices(uuid,boolean,jsonb)','execute') as player_call,
      has_function_privilege('service_role','public.owner_notices(uuid,boolean,jsonb)','execute') as backend_call`;
    expect({ ...row }).toEqual({ anon_read: false, player_read: false, backend_read: true, backend_insert: true, backend_update: true,
      backend_delete: false, row_security: true, anon_call: false, player_call: false, backend_call: true });
  });
  it('ships M58 generated by db pull and completed verbatim from 66-bug-notices.sql and 67-level-30-armor.sql, then the reload', () => {
    // Would catch: a migration that drifts from either tested source, loses an ACL, the policy, the replay blocks or the armor data
    // step, adds any other statement, or loses its place after M57.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_bug_notices.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_bug_notices\.sql$/);
    expect(all[56]).toBe('20261210122330_codes_season_rewards.sql');
    expect(all[57]).toBe(files[0]);
    const m58 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m58).not.toContain('\r');
    const header = m58.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull bug_notices --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/66-bug-notices.sql', 'supabase/sql/67-level-30-armor.sql', 'M01-M57']) expect(header, token).toContain(token);
    const read = (name: string) => readFileSync(new URL(`../../supabase/sql/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const notices = read('66-bug-notices.sql').match(/\nbegin;\n\n(-- 1\. The notices, backend-only\.\n[^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    const armor = read('67-level-30-armor.sql').match(/\nbegin;\n\n(-- BEGIN SQL67 RESTATEMENTS\n[^]*?\n)\ncommit;\n$/)![1];
    for (const token of ['create policy backend_only on private.game_notices to service_role',
      'grant select,insert,update on private.game_notices to service_role;', '-- BEGIN SQL66 RESTATEMENTS',
      'grant execute on function public.owner_notices(uuid,boolean,jsonb) to service_role;']) expect(notices, token).toContain(token);
    for (const token of ['-- BEGIN SQL67 DATA STEP', 'set constraints public.project_changed_character immediate;',
      'grant execute on function private.level_30_armor(jsonb) to service_role;']) expect(armor, token).toContain(token);
    expect(m58.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 66-bug-notices.sql's sections 1-4, verbatim.\n" + notices
      + "\n-- Completion 3: 67-level-30-armor.sql's sections 1-5, verbatim, its data step included.\n" + armor
      + "\n-- Completion 4.\nnotify pgrst, 'reload schema';\n");
  });
});

describe('notices in Messages › Admin messages (SQL73, 2.0.5)', () => {
  const REFUSED = '42501 backend may insert only a current team reply';
  const ROLLBACK = new Error('rollback-only');
  const lastMessageId = async () => Number((await sql`select coalesce(max(id),0)::int as n from public.game_messages`)[0].n);
  /** Every message posted after message `id`, oldest first, as the table holds it. */
  const messagesAfter = async (id: number) => (await sql`select kind, title, preview, body, action, recipient_id as recipient,
    published_at_ms::float8 as at, hidden from public.game_messages where id>${id} order by id`).map(row => ({ ...row }));

  it('copies each post once, for everyone: title Known bug or Fixed, preview the text, body [{p: text}], at the posting time', async () => {
    const owner = await editor();
    const last = await lastMessageId();
    const bug = await notices(owner.id, post());
    const fixed = await notices(owner.id, post({ kind: 'fixed', text: '  The Deep trip is moving again.  ' }));
    const moving = 'The Deep trip is moving again.';
    expect(fixed.notice.text).toBe(moving);
    expect(await messagesAfter(last)).toEqual([
      { kind: 'admin', title: 'Known bug', preview: TEXT, body: [{ p: TEXT }], action: null, recipient: null, at: bug.notice.createdAtMs, hidden: false },
      { kind: 'admin', title: 'Fixed', preview: moving, body: [{ p: moving }], action: null, recipient: null, at: fixed.notice.createdAtMs, hidden: false }]);
    // Visitors and every signed-in player read both, as any Admin message.
    for (const [who, client] of [['visitor', anonymous], ['player', (await account()).client]] as const) {
      const { data, error } = await client.from('game_messages').select('kind,title,preview').gt('id', last).order('id');
      expect(error, who).toBeNull();
      expect(data, who).toEqual([{ kind: 'admin', title: 'Known bug', preview: TEXT }, { kind: 'admin', title: 'Fixed', preview: moving }]);
    }
  });

  it('keeps the message when the notice ends, and posts none for a refused or forbidden post', async () => {
    const owner = await editor();
    const player = await account();
    const last = await lastMessageId();
    const first = await notices(owner.id, post());
    expect(await notices(owner.id, end(first.notice.id))).toMatchObject({ ok: true });
    for (const input of [post({ text: '' }), post({ text: 'x'.repeat(141) }), post({ hours: 0 }), post({ kind: 'info' }), post({ extra: 1 })]) {
      expect((await notices(owner.id, input)).ok, JSON.stringify(input).slice(0, 80)).toBe(false);
    }
    expect(await notices(player.id, post({ text: 'Not an editor' }))).toEqual(forbidden);
    expect(await notices(owner.id, post({ text: 'From the MCP' }), true)).toEqual(forbidden);
    for (const text of ['Second', 'Third', 'Fourth']) expect((await notices(owner.id, post({ text }))).ok).toBe(true);
    expect(await notices(owner.id, post({ text: 'Fifth' }))).toEqual(liveCap);
    expect((await messagesAfter(last)).map(m => [m.title, m.preview, m.hidden])).toEqual([['Known bug', TEXT, false],
      ['Known bug', 'Second', false], ['Known bug', 'Third', false], ['Known bug', 'Fourth', false]]);
  });

  it("lets the backend insert a notice's one Admin copy at its posting time and nothing else", async () => {
    // In a rolled-back transaction with the clock at T: one bug notice posted at T (as the operator), then the backend's own inserts
    // (service_role, as owner_notices makes them), in order. Only the first exact copy passes the guard.
    const T = 1_900_000_000_000;
    const reader = await account();
    const copy = { title: 'Known bug', preview: TEXT, body: [{ p: TEXT }] as unknown[], at: T, recipient: null as string | null };
    const attempts: [string, typeof copy][] = [['the copy', copy], ['a second copy', copy], ['another title', { ...copy, title: 'Fixed' }],
      ['another text', { ...copy, preview: 'Something else.', body: [{ p: 'Something else.' }] }],
      ['another body', { ...copy, body: [{ p: TEXT }, { li: 'More.' }] }], ['another time', { ...copy, at: T + 1 }],
      ['for one account', { ...copy, recipient: reader.id }]];
    const answers: Record<string, string> = {};
    await sql.begin(async tx => {
      await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${T}::bigint'`);
      await tx`insert into private.game_notices(kind,body,created_at_ms,ends_at_ms) values('bug',${TEXT},${T},${T + HOUR_MS})`;
      for (const [label, c] of attempts) {
        answers[label] = await tx.savepoint(async sp => {
          await sp.unsafe('set local role service_role');
          await sp`insert into public.game_messages(kind,title,preview,body,published_at_ms,recipient_id)
            values('admin',${c.title},${c.preview},${sp.json(c.body as never)},${c.at},${c.recipient})`;
          await sp.unsafe('reset role');
          return 'inserted';
        }).catch((error: { code?: string; message?: string }) => `${error.code} ${error.message}`);
      }
      throw ROLLBACK;
    }).catch(error => { if (error !== ROLLBACK) throw error; });
    expect(answers).toEqual({ 'the copy': 'inserted', 'a second copy': REFUSED, 'another title': REFUSED, 'another text': REFUSED,
      'another body': REFUSED, 'another time': REFUSED, 'for one account': REFUSED });
  });

  it('gives no client role anything new: the copy uses the backend\'s existing message columns', async () => {
    const columns = await sql`select a.attname as name, has_column_privilege('anon', a.attrelid, a.attnum, 'INSERT') as anon,
      has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT') as player,
      has_column_privilege('service_role', a.attrelid, a.attnum, 'INSERT') as backend
      from pg_attribute a where a.attrelid='public.game_messages'::regclass and a.attnum>0 and not a.attisdropped order by 1`;
    expect(columns.filter(c => c.anon || c.player).map(c => c.name)).toEqual([]);
    expect(columns.filter(c => c.backend).map(c => c.name)).toEqual(['body', 'kind', 'preview', 'published_at_ms', 'recipient_id', 'title']);
    const acl = async (fn: string) => (await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl
      from pg_proc p where p.oid=to_regprocedure(${fn})`).map(row => ({ ...row }));
    expect(await acl('public.owner_notices(uuid,boolean,jsonb)')).toEqual([{ definer: false, config: ['search_path=""'],
      acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
    expect(await acl('private.guard_team_reply()')).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
  });
});
