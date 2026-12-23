import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { JSONValue, Sql, TransactionSql } from 'postgres';
import { account, admin, anonymous, sql } from '../fixtures/db.ts';
import { createGameInfoHandler, createMcpVerifier } from '../../supabase/functions/_shared/backend/game-info.ts';

type Tab = 'wiki' | 'future';
type Reply = { ok: true; version: number; document: Record<string, unknown> } | { ok: false; code: string };
type Entry = { id: string; title: string; body: string; patch?: string; video?: string; videoLength?: string };
const read = (tab: Tab) => ({ action: 'read', tab });
const save = (tab: Tab, expectedVersion: number, document: unknown) => ({ action: 'save', tab, expectedVersion, document });
const publish = (tab: Tab, expectedVersion: number) => ({ action: 'publish', tab, expectedVersion });
const wiki = (body: string) => ({ entries: [{ id: 'guide', title: 'Camp guide', body }] });
const future = (body: string) => ({ entries: [{ id: 'planned', title: 'Future plan', body, patch: '1.9' }] });
const invalid = { ok: false, code: 'invalid' };
const forbidden = { ok: false, code: 'forbidden' };
const conflict = { ok: false, code: 'conflict' };
const users: string[] = [];
let before: { published: JSONValue; drafts: JSONValue } | undefined;

// M32 (`_game_info.sql`) seeded both tabs and gave the Wiki two document-level video slots; M33 (`_game_info_guides.sql`,
// from supabase/sql/27-game-info-guides.sql) moves to one optional guide per Wiki entry and removes the slots.
const migrations = new URL('../../supabase/migrations/', import.meta.url);
function migration(suffix: string) {
  const names = readdirSync(migrations).filter(name => name.endsWith(suffix));
  expect(names, suffix).toHaveLength(1);
  return readFileSync(new URL(names[0], migrations), 'utf8').replace(/\r\n/g, '\n');
}
/** M32's seeded document for one tab (its dollar-quoted JSON). */
const seed = (m32: string, tag: Tab) => JSON.parse(m32.match(new RegExp(`\\$${tag}\\$([^]*?)\\$${tag}\\$`))![1]);
const rows = async (tx: Sql) => [...await tx`select 'draft' as kind, tab, version, document from private.game_info_drafts
  union all select 'published', tab, version, document from public.game_info_reads order by kind, tab`];
const ROLLBACK = new Error('rollback-only');
/** What `run` returns inside a transaction that always rolls back. */
async function rolledBack<T>(run: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await sql.begin(async tx => { value = await run(tx); throw ROLLBACK; });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  return value as T;
}

beforeAll(async () => {
  if (!(await sql`select to_regclass('private.game_info_drafts') as relation`)[0].relation) return;
  const [snapshot] = await sql`select (select jsonb_object_agg(tab, to_jsonb(p)) from public.game_info_reads p) as published,
    (select jsonb_object_agg(tab, to_jsonb(d)) from private.game_info_drafts d) as drafts`;
  before = { published: snapshot.published, drafts: snapshot.drafts };
});

afterEach(async () => {
  for (const id of users.splice(0)) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) throw error;
  }
  const snapshot = before;
  if (!snapshot) return;
  await sql.begin(async tx => {
    await tx`update public.game_info_reads p set version = (data->>'version')::integer, document = data->'document'
      from jsonb_each(${tx.json(snapshot.published)}) as previous(tab, data) where p.tab = previous.tab`;
    await tx`update private.game_info_drafts d set version = (data->>'version')::integer, document = data->'document'
      from jsonb_each(${tx.json(snapshot.drafts)}) as previous(tab, data) where d.tab = previous.tab`;
  });
});
afterAll(() => sql.end());

async function user(owner = false) {
  const result = await account();
  users.push(result.id);
  if (owner) await sql`insert into private.game_info_editors (user_id) values (${result.id})`;
  return result;
}

async function edit(actorId: string | null, mcp: boolean | null, input: Record<string, unknown>) {
  const { data, error } = await admin.rpc('edit_game_info', { actor_id: actorId, mcp, input });
  expect(error).toBeNull();
  return data as Reply;
}

async function published(tab: Tab) {
  const { data, error } = await anonymous.from('game_info_reads').select('*').eq('tab', tab).single();
  expect(error).toBeNull();
  expect(Object.keys(data!).sort()).toEqual(['document', 'tab', 'version']);
  return data!;
}

async function saveThroughMcp(tab: Tab, expectedVersion: number, document: unknown) {
  const token = randomBytes(32).toString('base64url');
  // S-03 (2.0): the MCP credential's own budget is the real RPC; no account is charged for it.
  const handle = createGameInfoHandler({ allowedOrigins: [], verifyMcp: await createMcpVerifier(token),
    verifyOwner: async () => { throw Error('This fixture uses the MCP credential'); }, edit,
    feedback: async () => { throw Error('This fixture saves Game Info documents only'); },
    codes: async () => { throw Error('This fixture saves Game Info documents only'); },
    notices: async () => { throw Error('This fixture saves Game Info documents only'); },
    pets: async () => { throw Error('This fixture saves Game Info documents only'); },
    consumeRate: async () => { throw Error('This fixture uses the MCP credential'); },
    consumeMcpRate: async () => {
      const { data, error } = await admin.rpc('consume_mcp_rate');
      if (error) throw Error('Rate budget unavailable');
      return data as number | null;
    } });
  const server = createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const response = await handle(new Request('http://127.0.0.1/functions/v1/game-info', {
      method: incoming.method, body: Buffer.concat(chunks).toString(), headers: { Authorization: incoming.headers.authorization ?? '' },
    }));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing local fixture address');
    const mcp = spawn(process.execPath, ['scripts/game-info-mcp.mjs'], { stdio: ['pipe', 'pipe', 'ignore'], env: {
      NODE_ENV: 'test', PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      CLOUDIATOR_GAME_INFO_MCP_URL: `http://127.0.0.1:${address.port}/functions/v1/game-info`, CLOUDIATOR_GAME_INFO_MCP_TOKEN: token,
    } });
    const output: string[] = [];
    mcp.stdout.setEncoding('utf8').on('data', (chunk: string) => output.push(chunk));
    const finished = once(mcp, 'close');
    const lines = [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name: 'game_info_save_draft', arguments: { tab, expectedVersion, document } } },
    ];
    mcp.stdin.end(lines.map(line => JSON.stringify({ jsonrpc: '2.0', ...line }) + '\n').join(''));
    expect((await finished)[0]).toBe(0);
    const response = output.join('').trim().split('\n').map(line => JSON.parse(line)).find(message => message.id === 2);
    expect(response?.result?.isError).toBe(false);
    return response.result.structuredContent;
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}

describe('Game Info database boundary', () => {
  it('allows visitors to read only the published documents and refuses client writes or RPC calls', async () => {
    const publishedWiki = await published('wiki');
    expect(publishedWiki.document.entries).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'schedule', title: 'Daily schedule' })]));
    expect(publishedWiki.document).not.toHaveProperty('videos');
    const publishedFuture = await published('future');
    expect(publishedFuture.document.entries).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'parties' })]));
    expect(publishedFuture.document).not.toHaveProperty('videos');

    const owner = await user(true);
    for (const client of [anonymous, owner.client]) {
      expect((await client.from('game_info_reads').update({ document: wiki('forged') }).eq('tab', 'wiki')).error?.code).toBe('42501');
      expect((await client.rpc('edit_game_info', { actor_id: owner.id, mcp: false, input: read('wiki') })).error?.code).toBe('42501');
      for (const relation of ['game_info_drafts', 'game_info_editors']) {
        expect((await client.schema('private').from(relation).select('*')).error?.code).toBe('PGRST106');
      }
    }
  });

  it('requires an allowlisted owner or a distinct draft-only MCP identity', async () => {
    const player = await user();
    const owner = await user(true);
    expect(await edit(player.id, false, read('wiki'))).toEqual(forbidden);
    expect(await edit(null, false, read('wiki'))).toEqual(forbidden);
    expect(await edit(owner.id, true, read('wiki'))).toEqual(forbidden);
    expect(await edit(owner.id, null, read('wiki'))).toEqual(forbidden);
    expect(await edit(null, true, publish('wiki', 0))).toEqual(forbidden);
    expect(await edit(owner.id, false, read('wiki'))).toEqual(await edit(null, true, read('wiki')));
  });

  it('validates exact shape, IDs, patch numbers, guide links and lengths, and document size', async () => {
    const publishedWiki = await published('wiki');
    const versions = { wiki: publishedWiki.version as number, future: (await published('future')).version as number };
    const entry = { id: 'guide', title: 'Camp guide', body: 'Read the guide.' };
    const guide = { ...entry, video: 'https://youtu.be/0123456789a' };
    const refused: [Tab, unknown][] = [
      // M32's rules, unchanged by M33.
      ['wiki', { ...wiki('text'), entries: [entry, entry] }], ['wiki', { ...wiki('text'), entries: [{ ...entry, title: '   ' }] }],
      ['wiki', { ...wiki('text'), entries: [{ ...entry, patch: '1.9' }] }], ['wiki', { ...wiki('text'), entries: [false] }],
      ['wiki', { ...wiki('text'), entries: [{ ...entry, id: 'Invalid ID' }] }],
      // M51 (SQL59): over 40,000 bytes of jsonb text (25 bodies of 1,800 UTF-8 bytes each).
      ['wiki', { ...wiki('text'), entries: Array.from({ length: 25 }, (_, i) => ({ ...entry, id: `entry-${i}`, body: '漢'.repeat(600) })) }],
      ['wiki', { ...wiki('text'), entries: [{ ...entry, secret: 'private field' }] }],
      ['future', { entries: [{ ...entry, patch: '1.00' }] }],
      // M33: the document-level video slots are gone on both tabs.
      ['wiki', { ...wiki('text'), videos: [null, null] }], ['wiki', { ...wiki('text'), videos: ['https://youtu.be/0123456789a', null] }],
      ['future', { ...future('text'), videos: [null, null] }],
      // M33: an entry guide is a bare YouTube link (no tracking, no other host), never null or a number.
      ['wiki', { entries: [{ ...entry, video: 'https://www.youtube.com/watch?v=abcdefghijk&si=tracking' }] }],
      ['wiki', { entries: [{ ...entry, video: 'https://youtu.be/0123456789a?si=tracking' }] }],
      ['wiki', { entries: [{ ...entry, video: 'https://example.test/watch?v=abcdefghijk' }] }],
      ['wiki', { entries: [{ ...entry, video: 'http://youtu.be/0123456789a' }] }],
      ['wiki', { entries: [{ ...entry, video: null }] }], ['wiki', { entries: [{ ...entry, video: 42 }] }],
      // M33: a length is m:ss under an hour, only with a guide, never null or a number.
      ['wiki', { entries: [{ ...entry, videoLength: '1:12' }] }], ['wiki', { entries: [{ ...guide, videoLength: null }] }],
      ['wiki', { entries: [{ ...guide, videoLength: '1:2' }] }], ['wiki', { entries: [{ ...guide, videoLength: '60:00' }] }],
      ['wiki', { entries: [{ ...guide, videoLength: '1:60' }] }], ['wiki', { entries: [{ ...guide, videoLength: 72 }] }],
      // M33: no guide on the Future tab.
      ['future', { entries: [{ ...entry, patch: '1.9', video: 'https://youtu.be/0123456789a' }] }],
      ['future', { entries: [{ ...entry, video: 'https://youtu.be/0123456789a', videoLength: '1:12' }] }],
      ['future', { entries: [{ ...entry, videoLength: '1:12' }] }],
    ];
    for (const [tab, document] of refused) {
      expect(await edit(null, true, save(tab, versions[tab], document)), JSON.stringify(document)).toEqual(invalid);
    }
    expect(await edit(null, true, { ...save('wiki', versions.wiki, wiki('valid')), actor_id: null })).toEqual(invalid);
    expect(await edit(null, true, { action: 'read', tab: null })).toEqual(invalid);
    expect(await edit(null, true, read('wiki'))).toMatchObject({ version: versions.wiki, document: publishedWiki.document });
    // A Wiki without any guide (an absent key means no guide) is valid.
    const document = { entries: [entry] };
    expect(await edit(null, true, save('wiki', versions.wiki, document))).toEqual({ ok: true, version: versions.wiki + 1, document });
  });

  // M40 (SQL34 A2, Avi's decision of 2026-11-17) raised the document to 24,000 bytes of jsonb text on both tabs (from 14,000); M51
  // (SQL59, Avi's decision of 2026-12-05) raises it to 40,000. The 40-entry limit, 80-character titles and 4,000-character bodies stay.
  /** A valid ASCII document for `tab` of exactly `bytes` bytes of jsonb text: `count` entries (thirteen unless given), the last body padded; the database measures it. */
  async function sized(tab: Tab, bytes: number, count = 13) {
    const entries: Entry[] = Array.from({ length: count }, (_, i) => ({ id: `entry-${i}`, title: `Entry ${i}`, body: 'a'.repeat(3_000),
      ...(tab === 'future' ? { patch: '2.0' } : {}) }));
    const size = async (document: { entries: Entry[] }) =>
      (await sql`select octet_length(${sql.json(document)}::jsonb::text) as size`)[0].size as number;
    const last = entries[entries.length - 1];
    last.body = 'a'.repeat(last.body.length + bytes - await size({ entries }));
    const document = { entries };
    expect(last.body.length).toBeLessThanOrEqual(4_000);
    expect(await size(document)).toBe(bytes);
    return document;
  }

  it('accepts a document of exactly 40,000 bytes of jsonb text and refuses 40,001, on both tabs (M51)', async () => {
    const owner = await user(true);
    for (const tab of ['wiki', 'future'] as const) {
      const { version } = await edit(owner.id, false, read(tab)) as { version: number };
      const over = await sized(tab, 40_001), fits = await sized(tab, 40_000);
      expect(await edit(null, true, save(tab, version, over)), tab).toEqual(invalid);
      // Compared in two steps so that a refusal prints its code, not the whole document.
      const saved = await edit(null, true, save(tab, version, fits));
      expect(saved, tab).toMatchObject({ ok: true, version: version + 1 });
      expect(saved).toEqual({ ok: true, version: version + 1, document: fits });
      // The published row's check accepts it as well.
      const shown = await edit(owner.id, false, publish(tab, version + 1));
      expect(shown, tab).toMatchObject({ ok: true, version: version + 2 });
      expect(shown).toEqual({ ok: true, version: version + 2, document: fits });
      expect(await published(tab)).toEqual({ tab, version: version + 2, document: fits });
    }
  });

  it('accepts the 2.0.2 Wiki copy, a draft of 24,702 bytes, on both tabs (M51)', async () => {
    // Over M40's 24,000, under M51's 40,000: the size the 2.0.2 Wiki copy measures.
    for (const tab of ['wiki', 'future'] as const) {
      const document = await sized(tab, 24_702, 8);
      const [{ ok }] = await sql.begin('read only', tx => tx`select private.valid_game_info_document(${tab}, ${tx.json(document)}::jsonb) as ok`);
      expect(ok, tab).toBe(true);
    }
  });

  it('ships M51 completed from 59-game-info-limit.sql: the validator, its ACL, then the reload', () => {
    // Would catch: a migration that drifts from the tested source (a second number or rule changed), loses or misplaces the ACL,
    // or adds any other statement.
    const all = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_game_info_limit.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_game_info_limit\.sql$/);
    // The 51st migration, after M50 (the Winter pass and the bigger daily reward).
    expect(all[49]).toMatch(/^\d{14}_winter_pass_daily_reward\.sql$/);
    expect(all[50]).toBe(files[0]);
    const m51 = migration('_game_info_limit.sql');
    expect(m51).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/59-game-info-limit.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m51.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull game_info_limit --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/59-game-info-limit.sql', 'M01-M50']) expect(header, token).toContain(token);
    const set = 'SET local check_function_bodies = off;\n\n';
    expect(m51.startsWith(header + '\n' + set)).toBe(true);
    const rest = m51.slice((header + '\n' + set).length);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    const block = source.match(/\n-- BEGIN SQL59 RESTATEMENTS\n([^]*?)-- END SQL59 RESTATEMENTS\n/)![1];

    // Exactly one function, its body character for character the source's, and no other statement before the ACL.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], end: match.index! + match[0].length }));
    const expected = definitions(block), shipped = definitions(rest);
    expect(expected.map(({ name }) => name)).toEqual(['private.valid_game_info_document']);
    expect(shipped.map(({ name }) => name)).toEqual(['private.valid_game_info_document']);
    expect(shipped[0].body).toBe(expected[0].body);
    expect(shipped[0].body.match(/octet_length\(document::text\) > (\d+)/)![1]).toBe('40000');
    expect(blank(rest).match(/^create (?:or replace )?function /gim)).toHaveLength(1);

    // The source's ACL statements, right after the function, revoke first; then only the schema reload, last.
    const acls = block.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acls).toEqual(['revoke all on function private.valid_game_info_document(text,jsonb) from public,anon,authenticated,service_role;',
      'grant execute on function private.valid_game_info_document(text,jsonb) to service_role;']);
    const tail = blank(rest.slice(shipped[0].end));
    expect(tail.match(/^(?:revoke|grant) [^;]*;/gm)).toEqual(acls);
    expect(tail.replace(/^(?:revoke|grant) [^;]*;/gm, '').trim()).toBe("notify pgrst, 'reload schema';");
    expect(tail.trim().endsWith("notify pgrst, 'reload schema';")).toBe(true);
  });

  it('still refuses a 41st entry on both tabs (M40)', async () => {
    for (const tab of ['wiki', 'future'] as const) {
      const { version } = await edit(null, true, read(tab)) as { version: number };
      const entries: Entry[] = Array.from({ length: 41 }, (_, i) => ({ id: `entry-${i}`, title: `Entry ${i}`, body: 'A short entry.',
        ...(tab === 'future' ? { patch: '2.0' } : {}) }));
      expect(await edit(null, true, save(tab, version, { entries })), tab).toEqual(invalid);
      const forty = { entries: entries.slice(0, 40) };
      expect(await edit(null, true, save(tab, version, forty)), tab).toEqual({ ok: true, version: version + 1, document: forty });
    }
  });

  it('saves and publishes one optional YouTube guide per Wiki entry, with an optional m:ss length', async () => {
    const owner = await user(true);
    const { version } = await published('wiki');
    const document = { entries: [
      { id: 'combat', title: 'Combat', body: 'Watch the guide.', video: 'https://www.youtube.com/watch?v=abcdefghijk', videoLength: '1:12' },
      { id: 'arena', title: 'Arena', body: 'A guide without a length.', video: 'https://youtu.be/0123456789a' },
      { id: 'long', title: 'Long guide', body: 'The longest length.', video: 'https://youtube.com/watch?v=ABCDEFGHI-_', videoLength: '59:59' },
      { id: 'gear', title: 'Gear', body: 'No guide yet.' },
    ] };
    expect(await saveThroughMcp('wiki', version, document)).toEqual({ tab: 'wiki', version: version + 1, document });
    expect(await edit(owner.id, false, publish('wiki', version + 1))).toEqual({ ok: true, version: version + 2, document });
    expect(await published('wiki')).toEqual({ tab: 'wiki', version: version + 2, document });
    expect(await edit(null, true, read('wiki'))).toEqual({ ok: true, version: version + 2, document });
  });

  it('M33 removed the Wiki video slots from both seeded tabs, published and draft, keeping their versions and entries', async () => {
    const m32 = migration('_game_info.sql');
    const seeded = { wiki: seed(m32, 'wiki'), future: seed(m32, 'future') };
    // The M32 shape the replay started from.
    expect(seeded.wiki.videos).toEqual([null, null]);
    expect(seeded.future).not.toHaveProperty('videos');
    const wikiNow = { entries: seeded.wiki.entries };
    expect(await rows(sql)).toEqual([
      { kind: 'draft', tab: 'future', version: 0, document: seeded.future },
      { kind: 'draft', tab: 'wiki', version: 0, document: wikiNow },
      { kind: 'published', tab: 'future', version: 0, document: seeded.future },
      { kind: 'published', tab: 'wiki', version: 0, document: wikiNow },
    ]);
  });

  it('M33 on rows that already hold M32 video slots drops only the slots, keeps versions and entries, and refuses slots after', async () => {
    const m32 = migration('_game_info.sql'), m33 = migration('_game_info_guides.sql');
    const m32Validator = m32.match(/^create or replace function private\.valid_game_info_document\([^]*?^end \$\$;$/m)![0];
    const definition = async () => (await sql`select pg_get_functiondef('private.valid_game_info_document(text,jsonb)'::regprocedure)
      || (select proacl::text from pg_proc where oid = 'private.valid_game_info_document(text,jsonb)'::regprocedure) as text`)[0].text as string;
    const installed = await definition();
    expect(installed).toContain("SET search_path TO ''");
    const publishedWiki = { entries: [{ id: 'combat', title: 'Combat', body: 'Published text.' }], videos: [null, null] };
    const draftWiki = { entries: [...publishedWiki.entries, { id: 'arena', title: 'Arena', body: 'Unpublished draft.' }], videos: [null, null] };
    const seen = await rolledBack(async tx => {
      // A stand-in that never commits: M32's validator, and M32-shaped Wiki rows at versions a later publish would leave.
      await tx.unsafe(m32Validator);
      await tx`update public.game_info_reads set version = 3, document = ${tx.json(publishedWiki)}::jsonb where tab = 'wiki'`;
      await tx`update private.game_info_drafts set version = 4, document = ${tx.json(draftWiki)}::jsonb where tab = 'wiki'`;
      const futureBefore = (await rows(tx)).filter(row => row.tab === 'future');
      await tx.unsafe(m33);
      const after = await rows(tx);
      const [check] = await tx`select private.valid_game_info_document('wiki', ${tx.json(publishedWiki)}::jsonb) as slots,
        private.valid_game_info_document('wiki', ${tx.json({ entries: publishedWiki.entries })}::jsonb) as plain`;
      return { futureBefore, after, check };
    });
    expect(seen.after).toEqual([
      ...seen.futureBefore.filter(row => row.kind === 'draft'),
      { kind: 'draft', tab: 'wiki', version: 4, document: { entries: draftWiki.entries } },
      ...seen.futureBefore.filter(row => row.kind === 'published'),
      { kind: 'published', tab: 'wiki', version: 3, document: { entries: publishedWiki.entries } },
    ]);
    expect(seen.check).toEqual({ slots: false, plain: true });
    // The stand-in rolled back: the installed validator is unchanged, byte for byte.
    expect(await definition()).toEqual(installed);
  });

  it('accepts both local drafts in docs/game-info (a read-only check), the Wiki with its sixteen filmed guides', async () => {
    const draft = (name: string) => JSON.parse(readFileSync(new URL(`../../docs/game-info/${name}.draft.json`, import.meta.url), 'utf8'));
    const wikiDraft = draft('wiki') as { entries: Entry[] }, futureDraft = draft('future-updates') as { entries: Entry[] };
    expect(wikiDraft).not.toHaveProperty('videos');
    expect(futureDraft).not.toHaveProperty('videos');
    // Indigo Labs, public since 2026-11-12 (wiki-video-links.json); lengths rounded to the nearest second.
    expect(Object.fromEntries(wikiDraft.entries.filter(entry => 'video' in entry || 'videoLength' in entry)
      .map(entry => [entry.id, [entry.video, entry.videoLength]]))).toEqual({
      start: ['https://youtu.be/XMefdNAuKmE', '1:10'], schedule: ['https://youtu.be/33XA-hv1ccQ', '1:02'],
      stamina: ['https://youtu.be/yjRkEQtAgGk', '0:54'], training: ['https://youtu.be/SoPHhPdNSik', '0:59'],
      attributes: ['https://youtu.be/gQ1pgAnvMx0', '1:00'], combat: ['https://youtu.be/VOc0GXqjBQs', '0:47'],
      gear: ['https://youtu.be/TqIACM2ANbM', '1:00'], expeditions: ['https://youtu.be/QJlumCBaxEA', '0:47'],
      dungeons: ['https://youtu.be/EA9JzlguHwI', '0:56'], arena: ['https://youtu.be/x6nEEiJNgck', '0:58'],
      tournaments: ['https://youtu.be/E7oSV5-J2oA', '0:39'], economy: ['https://youtu.be/4bONZX-vm-o', '0:44'],
      titles: ['https://youtu.be/055M38AScrM', '0:42'], results: ['https://youtu.be/YHoyi8G6dTI', '0:45'],
      interface: ['https://youtu.be/tQf9CcKcAQc', '1:07'], camp: ['https://youtu.be/r2QIZOsPlAw', '0:47'],
    });
    const checked = await sql.begin('read only', tx => tx`select
      private.valid_game_info_document('wiki', ${tx.json(wikiDraft)}::jsonb) as wiki,
      private.valid_game_info_document('future', ${tx.json(futureDraft)}::jsonb) as future`);
    expect([...checked]).toEqual([{ wiki: true, future: true }]);
  });

  it('shares drafts across editors, detects competing writes and publishes one complete approved snapshot', async () => {
    const owner = await user(true);
    for (const [tab, make] of [['wiki', wiki], ['future', future]] as const) {
      const visible = await published(tab);
      const version: number = visible.version;
      const first = make('An unpublished MCP draft.');
      expect(await saveThroughMcp(tab, version, first)).toEqual({ tab, version: version + 1, document: first });
      expect(await edit(owner.id, false, read(tab))).toEqual({ ok: true, version: version + 1, document: first });
      expect(await published(tab)).toEqual(visible);
      expect(await edit(owner.id, false, publish(tab, version))).toEqual(conflict);
      expect(await edit(null, true, publish(tab, version + 1))).toEqual(forbidden);

      const changes = [make('Owner edit.'), make('MCP edit.')];
      const answers = await Promise.all([
        edit(owner.id, false, save(tab, version + 1, changes[0])),
        edit(null, true, save(tab, version + 1, changes[1])),
      ]);
      const winner = answers.findIndex(answer => answer.ok);
      expect(winner).toBeGreaterThanOrEqual(0);
      expect(answers[1 - winner]).toEqual(conflict);
      expect(await edit(owner.id, false, publish(tab, version + 2))).toEqual({ ok: true, version: version + 3, document: changes[winner] });
      expect(await published(tab)).toEqual({ tab, version: version + 3, document: changes[winner] });
      expect(await edit(null, true, read(tab))).toEqual({ ok: true, version: version + 3, document: changes[winner] });
    }
  });
});

// S-06 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 11-12): a
// save or publish by an editor or the MCP credential keeps only the current draft; nothing records who changed what. Avi's decision
// of 2026-11-16: an append-only private audit table, private.game_info_audit, gets one row per save, publish and feedback answer in
// the same transaction (actor, MCP flag, action, tab, version or feedback id, time, SHA-256 digest of the content; never the
// content), with no client access.
/** Every row of private.game_info_audit as its jsonb text (a bytea digest reads as \x and hex), to tell the rows a step added. */
const auditRows = async () => (await sql`select to_jsonb(a)::text as row from private.game_info_audit a`).map(r => r.row as string);
/** The rows in `after` that `before` does not hold (a multiset difference), parsed. */
function added(before: string[], after: string[]) {
  const left = new Map<string, number>();
  for (const row of before) left.set(row, (left.get(row) ?? 0) + 1);
  return after.filter(row => { const n = left.get(row) ?? 0; if (n > 0) { left.set(row, n - 1); return false; } return true; })
    .map(row => JSON.parse(row) as Record<string, unknown>);
}
const hex = (digest: unknown) => String(digest).replace(/^\\x/, '');
const draftDigest = async (tab: Tab) => (await sql`select encode(sha256(convert_to(document::text,'UTF8')),'hex') as digest
  from private.game_info_drafts where tab=${tab}`)[0].digest as string;

describe('Game Info audit trail (S-06)', () => {
  // Task 11 reproduced it (RED); Task 12 adds private.game_info_audit (supabase/sql/32-security-fixes.sql, section S-06).
  it('records one audit row for each save and publish, by an editor or the MCP credential, with a digest and no content (S-06)', async () => {
    expect((await sql`select to_regclass('private.game_info_audit') as relation`)[0].relation).not.toBeNull();
    const owner = await user(true), marker = 'audit-' + randomBytes(6).toString('hex');
    const v = (await edit(owner.id, false, read('wiki')) as { version: number }).version;
    const w = (await edit(null, true, read('future')) as { version: number }).version;
    const before = await auditRows();
    expect(await edit(owner.id, false, save('wiki', v, wiki(`An audited Wiki draft ${marker}.`)))).toMatchObject({ ok: true, version: v + 1 });
    const wikiDigest = await draftDigest('wiki');
    expect(await edit(owner.id, false, publish('wiki', v + 1))).toMatchObject({ ok: true, version: v + 2 });
    expect(await edit(null, true, save('future', w, future(`An audited Future draft ${marker}.`)))).toMatchObject({ ok: true, version: w + 1 });
    const futureDigest = await draftDigest('future');
    const rows = added(before, await auditRows());
    expect(rows.map(row => ({ actor: row.actor, mcp: row.mcp, action: row.action, tab: row.tab, version: row.version, digest: hex(row.digest) }))
      .sort((a, b) => String(a.tab).localeCompare(String(b.tab)) || Number(a.version) - Number(b.version))).toEqual([
      { actor: null, mcp: true, action: 'save', tab: 'future', version: w + 1, digest: futureDigest },
      { actor: owner.id, mcp: false, action: 'save', tab: 'wiki', version: v + 1, digest: wikiDigest },
      { actor: owner.id, mcp: false, action: 'publish', tab: 'wiki', version: v + 2, digest: wikiDigest },
    ]);
    expect(JSON.stringify(rows)).not.toContain(marker);
  });

  it('records nothing for a refused save, publish or answer: conflict, invalid or forbidden (S-06)', async () => {
    const owner = await user(true), player = await user();
    const v = (await edit(owner.id, false, read('wiki')) as { version: number }).version;
    // An unanswered feedback item of the player's, inserted as the operator (this file makes no gladiator); it goes with the account.
    const [{ id }] = await sql`insert into public.feedback(owner_id,category,text,created_at_ms) values(${player.id},'bug','An item to answer.',0)
      returning id::int`;
    const review = async (actorId: string | null, mcp: boolean | null, input: Record<string, unknown>) => {
      const { data, error } = await admin.rpc('review_feedback', { actor_id: actorId, mcp, input });
      expect(error).toBeNull();
      return data as Record<string, unknown>;
    };
    const answer = (text: string, more: Record<string, unknown> = {}) => ({ tab: 'feedback', action: 'answer', id, text, ...more });
    const before = await auditRows();
    // Saves: a stale version, an invalid document, a player, an editor presented as the MCP credential.
    expect(await edit(owner.id, false, save('wiki', v + 1, wiki('A stale save.')))).toEqual(conflict);
    expect(await edit(owner.id, false, save('wiki', v, { entries: [false] }))).toEqual(invalid);
    expect(await edit(player.id, false, save('wiki', v, wiki('A player save.')))).toEqual(forbidden);
    expect(await edit(owner.id, true, save('wiki', v, wiki('An editor as MCP.')))).toEqual(forbidden);
    // Publishes: a stale version, an extra key, the MCP credential, a player.
    expect(await edit(owner.id, false, publish('wiki', v + 1))).toEqual(conflict);
    expect(await edit(owner.id, false, { ...publish('wiki', v), document: wiki('Extra.') })).toEqual(invalid);
    expect(await edit(null, true, publish('wiki', v))).toEqual(forbidden);
    expect(await edit(player.id, false, publish('wiki', v))).toEqual(forbidden);
    // Answers: an approval with no suggestion to approve, blank text, the MCP credential, a player, an unknown item.
    expect(await review(owner.id, false, answer('Approved words.', { fromSuggestion: true, suggestedAtMs: 1 }))).toEqual(conflict);
    expect(await review(owner.id, false, answer('   '))).toEqual(invalid);
    expect(await review(null, true, answer('Claude may not send.'))).toEqual(forbidden);
    expect(await review(player.id, false, answer('A player may not send.'))).toEqual(forbidden);
    expect(await review(owner.id, false, { ...answer('Nobody.'), id: id + 1_000_000 })).toEqual({ ok: false, code: 'not-found' });
    // Nor is a read, a list, a mark-read or a suggestion audited.
    expect(await edit(owner.id, false, read('wiki'))).toMatchObject({ ok: true, version: v });
    expect(await review(owner.id, false, { tab: 'feedback', action: 'list', filter: 'all' })).toMatchObject({ ok: true });
    expect(await review(null, true, { tab: 'feedback', action: 'mark-read', id })).toMatchObject({ ok: true, status: 'read' });
    expect(await review(null, true, { tab: 'feedback', action: 'suggest', id, text: 'A suggestion.' })).toMatchObject({ ok: true });
    expect(added(before, await auditRows())).toEqual([]);
    expect([...await sql`select status, answer from public.feedback where id=${id}`]).toEqual([{ status: 'read', answer: null }]);
    // The trail is not simply empty: the save the refusals left open is audited, once.
    expect(await edit(owner.id, false, save('wiki', v, wiki('The accepted save.')))).toMatchObject({ ok: true, version: v + 1 });
    expect(added(before, await auditRows())).toEqual([expect.objectContaining({ actor: owner.id, mcp: false, action: 'save', tab: 'wiki', version: v + 1 })]);
  });

  it('keeps the audit append-only and out of every client\'s and the backend\'s reads (S-06)', async () => {
    const owner = await user(true);
    const v = (await edit(owner.id, false, read('future')) as { version: number }).version;
    expect(await edit(owner.id, false, save('future', v, future('An audited draft.')))).toMatchObject({ ok: true, version: v + 1 });
    const [{ last }] = await sql`select max(id)::int as last from private.game_info_audit`;
    const change = [`update private.game_info_audit set mcp = mcp where id = ${last}`, `delete from private.game_info_audit where id = ${last}`];
    // The backend (service_role) only inserts: it cannot read, change or remove a row; a visitor or a player cannot even insert one.
    const insert = `insert into private.game_info_audit(at_ms, actor, mcp, action, tab, version, digest)
      values (0, null, true, 'save', 'wiki', 1, sha256(''::bytea))`;
    for (const [role, statements] of [['service_role', ['select * from private.game_info_audit', ...change]],
      ['anon', ['select * from private.game_info_audit', insert, ...change]], ['authenticated', ['select * from private.game_info_audit', insert, ...change]]] as const) {
      for (const statement of statements) {
        await expect(sql.begin(async tx => { await tx.unsafe(`set local role ${role}`); await tx.unsafe(statement); }), `${role}: ${statement}`)
          .rejects.toMatchObject({ code: '42501' });
      }
    }
    for (const client of [anonymous, owner.client, admin]) {
      expect((await client.schema('private').from('game_info_audit').select('*')).error?.code).toBe('PGRST106');
    }
    // Not even the operator (postgres, the owner) changes or removes a row: guard_frozen, before update or delete.
    for (const statement of change) {
      await expect(rolledBack(tx => tx.unsafe(statement)), statement).rejects.toThrow('immutable game_info_audit');
    }
    expect(await sql`select pg_get_triggerdef(t.oid) as definition from pg_trigger t where t.tgrelid='private.game_info_audit'::regclass
      and not t.tgisinternal`).toEqual([{ definition:
      'CREATE TRIGGER guard_frozen BEFORE DELETE OR UPDATE ON private.game_info_audit FOR EACH ROW EXECUTE FUNCTION private.guard_frozen()' }]);
    // Its columns: who, how, what and when, and a 32-byte digest; no column can hold a document or an answer. No foreign key: the trail
    // outlives the accounts and the feedback it names. 2.0.7 (SQL74 C): the gladiator and the pet a Clear or a Keep of reported pet words
    // names (tests/db/pet-reports.test.ts), never the words.
    expect(await sql`select a.attname as name, format_type(a.atttypid, a.atttypmod) as type from pg_attribute a
      where a.attrelid='private.game_info_audit'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`).toEqual([['id', 'bigint'],
      ['at_ms', 'bigint'], ['actor', 'uuid'], ['mcp', 'boolean'], ['action', 'text'], ['tab', 'text'], ['version', 'integer'], ['feedback_id', 'bigint'],
      ['digest', 'bytea'], ['gladiator_id', 'uuid'], ['pet', 'text']].map(([name, type]) => ({ name, type })));
    expect(await sql`select conname from pg_constraint where conrelid='private.game_info_audit'::regclass and contype='f'`).toEqual([]);
    // Its checks refuse a row that mixes the caller kinds, a save without its version, an answer without its item or on a document tab,
    // and a digest that is not 32 bytes (as the operator, rolled back).
    const digest = "sha256(''::bytea)";
    for (const values of [`(0, '${owner.id}', true, 'save', 'wiki', 1, null, ${digest})`, `(0, null, false, 'save', 'wiki', 1, null, ${digest})`,
      `(0, null, true, 'save', 'wiki', null, null, ${digest})`, `(0, '${owner.id}', false, 'answer', 'feedback', null, null, ${digest})`,
      `(0, '${owner.id}', false, 'answer', 'wiki', null, 1, ${digest})`, `(0, '${owner.id}', false, 'publish', 'feedback', 1, null, ${digest})`,
      `(0, '${owner.id}', false, 'answer', 'feedback', 1, 1, ${digest})`, `(-1, null, true, 'save', 'wiki', 1, null, ${digest})`,
      `(0, null, true, 'save', 'wiki', 1, null, substring(${digest} from 1 for 31))`]) {
      await expect(rolledBack(tx => tx.unsafe(`insert into private.game_info_audit(at_ms, actor, mcp, action, tab, version, feedback_id, digest)
        values ${values}`)), values).rejects.toMatchObject({ code: '23514' });
    }
  });
});
