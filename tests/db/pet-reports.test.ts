import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous } from '../fixtures/db.ts';
import { resetWorld, fighter } from '../fixtures/boundary.ts';
import { PET_IDS } from '../../supabase/functions/_shared/domain/pets.ts';

// Patch 2.0.7, SQL74 section C (supabase/sql/74-pets-fox.sql; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 5; design
// docs/superpowers/specs/2026-12-22-2-0-7-pets-design.md, "Keeping pet words clean"): pet reports. public.report_pet(actor_id,
// operation_id, input), the command report-pet ({kind, operationId, gladiatorId, pet}), saves another player's pet words as they are
// now in private.pet_reports: one open report per reporter and pet, five a game day (4 hours, as feedback), refused for the reporter's
// own pet (own-pet), a pet without words or with words an editor kept (nothing-to-report), an open report of the same pet
// (already-reported) and an unknown gladiator (not-found). public.owner_pets(actor_id, mcp, input), behind the game-info Edge function
// like owner_notices: a Game Info editor only (never the MCP credential) lists the open reports by pet (most reports first, with the
// words now, their version, the owner's name and the count), and clears or keeps a pet: both act only on the words the editor saw (the
// version listed; changed words are a conflict), close its open reports and write one Game Info audit line; Clear also empties the name
// and the lines (the coat stays) and posts the owner one crew message (a team reply) when there were words to remove. No client reads a
// report. Every call here runs as the backend (service_role), as the Edge functions make it.
beforeEach(async () => { await resetWorld(299); });
afterAll(() => sql.end());

type Q = Sql | TransactionSql;
type Owner = { id: string; gid: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;
const CLEARED = "The crew removed your pet's name and lines because they don't fit the camp. You can write new ones.";
const TITLE = "Your pet's name and lines";
const GAME_DAY = 14_400_000;
const invalid = { ok: false, code: 'invalid' }, conflict = { ok: false, code: 'conflict' }, notFound = { ok: false, code: 'not-found' };
const forbidden = { ok: false, code: 'forbidden' }, nothing = { ok: false, code: 'nothing-to-report' };
const already = { ok: false, code: 'already-reported' }, ownPet = { ok: false, code: 'own-pet' }, dailyLimit = { ok: false, code: 'daily-limit' };
const reported = { ok: true, receiptId: expect.any(String), value: { reported: true } };
const reportOf = (gladiatorId: unknown, pet: unknown, operationId: string = randomUUID()) => ({ kind: 'report-pet', operationId, gladiatorId, pet });
const list = { tab: 'pets', action: 'list' };
const clear = (gladiatorId: unknown, pet: unknown, version: unknown) => ({ tab: 'pets', action: 'clear', gladiatorId, pet, version });
const keep = (gladiatorId: unknown, pet: unknown, version: unknown) => ({ tab: 'pets', action: 'keep', gladiatorId, pet, version });

const ROLLBACK = new Error('rollback-only');
async function rolledBack(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}
/** The backend's report-pet through the Data API, as service_role (the operation id is the command's unless another is given). */
async function report(actorId: string | null, command: Record<string, unknown> | unknown, operationId?: string | null): Promise<Answer> {
  const operation = operationId === undefined ? (command as { operationId?: string }).operationId ?? null : operationId;
  const { data, error } = await admin.rpc('report_pet', { actor_id: actorId, operation_id: operation, input: { command } });
  if (error) throw Error(`report_pet: ${error.message}`);
  return data as Answer;
}
/** The same call in `tx`, as service_role (for cases that move the planning clock). */
async function reportIn(tx: TransactionSql, actorId: string, command: { operationId: string }) {
  await tx.unsafe('set local role service_role');
  const [{ result }] = await tx`select public.report_pet(${actorId},${command.operationId},${tx.json({ command } as never)}) as result`;
  await tx.unsafe('reset role');
  return result as Answer;
}
/** The backend's owner_pets through the Data API, as service_role. */
async function pets(actorId: string | null, input: unknown, mcp: boolean | null = false): Promise<Answer> {
  const { data, error } = await admin.rpc('owner_pets', { actor_id: actorId, mcp, input });
  if (error) throw Error(`owner_pets: ${error.message}`);
  return data as Answer;
}
/** In the rollback-only transaction: the planning clock at `ms`. */
const setClock = (tx: TransactionSql, ms: number) => tx.unsafe(`create or replace function private.planning_now_ms() returns bigint
  language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
/** Operator setup: a pet's words (as set-pet leaves them). */
async function setWords(q: Q, owner: Owner, pet: string, name: string | null, lines: string[], coat: string | null = null) {
  await q`insert into public.pet_words(gladiator_id,pet,name,lines,coat,updated_at_ms)
    values(${owner.gid},${pet},${name},${q.json(lines as never)},${coat},floor(extract(epoch from clock_timestamp())*1000)::bigint)
    on conflict (gladiator_id,pet) do update set name=excluded.name,lines=excluded.lines,coat=excluded.coat,updated_at_ms=excluded.updated_at_ms`;
}
const wordsOf = async (q: Q, owner: Owner) => (await q`select pet, name, lines, coat from public.pet_words where gladiator_id=${owner.gid}
  order by pet`).map(row => ({ ...row }));
const reportRows = async (q: Q, owner: Owner) => (await q`select reporter_id::text as reporter, pet, name, lines, closed_at_ms is not null as closed,
  outcome, closed_name, closed_lines from private.pet_reports where gladiator_id=${owner.gid} order by id`).map(row => ({ ...row }));
const crewMessages = async (owner: { id: string }) => (await sql`select kind, title, preview, body, recipient_id::text as recipient
  from public.game_messages where recipient_id=${owner.id} order by id`).map(row => ({ ...row }));
const auditMark = async () => Number((await sql`select coalesce(max(id),0)::float8 as id from private.game_info_audit`)[0].id);
const auditSince = async (mark: number) => (await sql`select actor::text as actor, mcp, action, tab, version, feedback_id, gladiator_id::text as gladiator,
  pet, digest from private.game_info_audit where id>${mark} order by id`).map(row => ({ ...row }));
/** The digest an audit line keeps of a pet's words: the JSON {name, lines} as PostgreSQL prints it. */
const wordsDigest = async (name: string | null, lines: string[]) => (await sql`select sha256(convert_to(jsonb_build_object('name',${name}::text,
  'lines',${sql.json(lines as never)}::jsonb)::text,'UTF8')) as digest`)[0].digest as Buffer;

/** The words' version owner_pets lists: the same digest as hex (it changes whenever the name or the lines change; the coat is not words). */
const versionOf = async (name: string | null, lines: string[]) => (await wordsDigest(name, lines)).toString('hex');
/** The version the editor's list shows for a pet (undefined when the pet is not listed). */
async function shown(editorId: string, owner: Owner, pet: string): Promise<string | undefined> {
  return (await pets(editorId, list)).pets.find((p: Answer) => p.gladiatorId === owner.gid && p.pet === pet)?.version;
}

/** Editors this file allowlisted; removed after each case (other rows of the local allowlist are left alone). */
const editors: string[] = [];
async function editor() {
  const owner = await account();
  await sql`insert into private.game_info_editors(user_id) values(${owner.id})`;
  editors.push(owner.id);
  return owner;
}
afterEach(async () => { await sql`delete from private.game_info_editors where user_id = any(${editors.splice(0)}::uuid[])`; });

describe('pet reports (SQL74 C)', () => {
  it('saves another player\'s pet words as they are now: one open report per reporter and pet, never its own, a silent or a missing pet', async () => {
    const owner = await fighter(), reporter = await fighter(), noGladiator = await account();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.', 'Ball?'], 'honey');
    const command = reportOf(owner.gid, 'camp-dog');
    const first = await report(reporter.id, command);
    expect(first).toEqual(reported);
    // The words then (the coat is not words), and the receipt: the command as sent (who and which pet, never the words).
    expect(await reportRows(sql, owner)).toEqual([{ reporter: reporter.id, pet: 'camp-dog', name: 'Mochi', lines: ['Woof.', 'Ball?'],
      closed: false, outcome: null, closed_name: null, closed_lines: null }]);
    expect(await sql`select request, gladiator_id::text as gladiator, result from public.operation_receipts
      where owner_id=${reporter.id} and operation_id=${command.operationId}`).toEqual([{ request: command, gladiator: reporter.gid, result: first }]);
    // A replay answers the first result; another request under the same operation is a conflict.
    expect(await report(reporter.id, command)).toEqual(first);
    expect(await report(reporter.id, { ...command, pet: 'owl' })).toEqual(conflict);
    // One open report per reporter and pet.
    expect(await report(reporter.id, reportOf(owner.gid, 'camp-dog'))).toEqual(already);
    // An account without a gladiator may report too (as it may send feedback); its receipt names no gladiator.
    const other = reportOf(owner.gid, 'camp-dog');
    expect(await report(noGladiator.id, other)).toEqual(reported);
    expect(await sql`select gladiator_id from public.operation_receipts where owner_id=${noGladiator.id}`).toEqual([{ gladiator_id: null }]);
    // Never its own pet.
    expect(await report(owner.id, reportOf(owner.gid, 'camp-dog'))).toEqual(ownPet);
    // Nothing to report: no words row, or a row with neither a name nor a line (a coat alone).
    expect(await report(reporter.id, reportOf(owner.gid, 'owl'))).toEqual(nothing);
    await setWords(sql, owner, 'winged-cat', null, [], 'rose');
    expect(await report(reporter.id, reportOf(owner.gid, 'winged-cat'))).toEqual(nothing);
    // A line alone, or a name alone, is words.
    await setWords(sql, owner, 'tabby-cat', null, ['Mrrow.']);
    expect(await report(reporter.id, reportOf(owner.gid, 'tabby-cat'))).toEqual(reported);
    await setWords(sql, owner, 'owl', 'Hoot', []);
    expect(await report(reporter.id, reportOf(owner.gid, 'owl'))).toEqual(reported);
    // An unknown gladiator, a visitor and malformed commands.
    expect(await report(reporter.id, reportOf(randomUUID(), 'camp-dog'))).toEqual(notFound);
    expect(await report(null, reportOf(owner.gid, 'camp-dog'))).toEqual({ ok: false, code: 'unauthenticated' });
    const bad = reportOf(owner.gid, 'camp-dog');
    expect(await report(reporter.id, bad, null)).toEqual(invalid);
    for (const command of [{ ...bad, extra: 1 }, { kind: 'report-pet', operationId: bad.operationId, gladiatorId: owner.gid },
      { ...bad, pet: 'fox' }, { ...bad, pet: null }, { ...bad, gladiatorId: 'not-a-gladiator' }, { ...bad, gladiatorId: 7 },
      { ...bad, kind: 'send-feedback' }, 'report-pet', null]) {
      expect(await report(reporter.id, command, bad.operationId), JSON.stringify(command)).toEqual(invalid);
    }
    expect(await report(reporter.id, { ...bad, operationId: randomUUID() }, bad.operationId)).toEqual(invalid);
    // Four reports in all; no refusal wrote anything.
    expect((await reportRows(sql, owner)).map(r => [r.reporter, r.pet])).toEqual([[reporter.id, 'camp-dog'], [noGladiator.id, 'camp-dog'],
      [reporter.id, 'tabby-cat'], [reporter.id, 'owl']]);
    expect(await sql`select count(*)::int as n from public.operation_receipts where request->>'kind'='report-pet'`).toEqual([{ n: 4 }]);
  });

  it('takes five reports a game day from one account, refuses the sixth (daily-limit), and takes more the next game day', async () => {
    const owner = await fighter(), other = await fighter(), reporter = await fighter(), second = await fighter();
    for (const pet of PET_IDS) await setWords(sql, owner, pet, 'Pal', []);
    await setWords(sql, other, 'camp-dog', 'Rex', []);
    await rolledBack(async tx => {
      const start = 5_000 * GAME_DAY;
      await setClock(tx, start);
      // The account's action-cap row: each report is one receipted command of the game day; a refusal is none.
      const charged = async () => (await tx`select game_day::float8 as day, used from private.command_days where owner_id=${reporter.id}`)
        .map(row => ({ ...row }));
      for (const pet of PET_IDS.slice(0, 5)) expect(await reportIn(tx, reporter.id, reportOf(owner.gid, pet)), pet).toEqual(reported);
      expect(await charged()).toEqual([{ day: start / GAME_DAY, used: 5 }]);
      // A closed report still counts toward the day.
      await tx`update private.pet_reports set closed_at_ms=${start},outcome='kept',closed_name='Pal',closed_lines='[]'
        where reporter_id=${reporter.id} and pet='camp-dog'`;
      await setClock(tx, start + GAME_DAY - 1);
      expect(await reportIn(tx, reporter.id, reportOf(owner.gid, PET_IDS[5]))).toEqual(dailyLimit);
      expect(await reportIn(tx, reporter.id, reportOf(other.gid, 'camp-dog'))).toEqual(dailyLimit);
      expect(await charged()).toEqual([{ day: start / GAME_DAY, used: 5 }]);
      // Another account has its own five.
      expect(await reportIn(tx, second.id, reportOf(owner.gid, PET_IDS[5]))).toEqual(reported);
      await setClock(tx, start + GAME_DAY);
      expect(await reportIn(tx, reporter.id, reportOf(owner.gid, PET_IDS[5]))).toEqual(reported);
      expect(await reportIn(tx, reporter.id, reportOf(other.gid, 'camp-dog'))).toEqual(reported);
      expect(await charged()).toEqual([{ day: start / GAME_DAY + 1, used: 2 }]);
      expect(await tx`select count(*)::int as n from private.pet_reports where reporter_id=${reporter.id}`).toEqual([{ n: 7 }]);
      expect(await tx`select created_at_ms::float8 as at from private.pet_reports where reporter_id=${reporter.id} order by id`)
        .toEqual([...Array(5).fill(start), start + GAME_DAY, start + GAME_DAY].map(at => ({ at })));
    });
  });

  it('lists the open reports by pet for an editor: most reports first, with the words now, the owner\'s name and the count', async () => {
    const tag = randomUUID().slice(0, 6);
    const first = await fighter({ name: `Alpha ${tag}` }), second = await fighter({ name: `Beta ${tag}` });
    const reporters = [await fighter(), await fighter(), await fighter()];
    const boss = await editor();
    expect(await pets(boss.id, list)).toEqual({ ok: true, pets: [] });
    await setWords(sql, first, 'owl', 'Hoot', []);
    await setWords(sql, first, 'camp-dog', 'Mochi', ['Woof.']);
    await setWords(sql, second, 'camp-dog', 'Rex', ['Grr.', 'Bones?']);
    await setWords(sql, second, 'tabby-cat', null, ['Mrrow.']);
    // The first owl's report is the oldest; then the first dog twice, the second dog three times, the second cat twice.
    expect(await report(reporters[0].id, reportOf(first.gid, 'owl'))).toEqual(reported);
    for (const r of reporters.slice(0, 2)) expect(await report(r.id, reportOf(first.gid, 'camp-dog'))).toEqual(reported);
    for (const r of reporters) expect(await report(r.id, reportOf(second.gid, 'camp-dog'))).toEqual(reported);
    for (const r of reporters.slice(1)) expect(await report(r.id, reportOf(second.gid, 'tabby-cat'))).toEqual(reported);
    // The words now, not the words then.
    await setWords(sql, first, 'camp-dog', 'Mochi', ['Woof!']);
    const mark = await auditMark();
    const entry = async (owner: Owner, ownerName: string, pet: string, name: string | null, lines: string[], reports: number) =>
      ({ gladiatorId: owner.gid, pet, ownerName, name, lines, version: await versionOf(name, lines), reports });
    expect(await pets(boss.id, list)).toEqual({ ok: true, pets: [
      await entry(second, `Beta ${tag}`, 'camp-dog', 'Rex', ['Grr.', 'Bones?'], 3),
      // A tie: the pet reported first comes first.
      await entry(first, `Alpha ${tag}`, 'camp-dog', 'Mochi', ['Woof!'], 2),
      await entry(second, `Beta ${tag}`, 'tabby-cat', null, ['Mrrow.'], 2),
      await entry(first, `Alpha ${tag}`, 'owl', 'Hoot', [], 1)] });
    // Closed reports leave the list; a listing writes no audit line.
    expect(await pets(boss.id, keep(second.gid, 'camp-dog', await versionOf('Rex', ['Grr.', 'Bones?'])))).toMatchObject({ ok: true });
    expect((await pets(boss.id, list)).pets.map((p: Answer) => [p.gladiatorId, p.pet])).toEqual([[first.gid, 'camp-dog'],
      [second.gid, 'tabby-cat'], [first.gid, 'owl']]);
    expect((await auditSince(mark)).map(a => a.action)).toEqual(['keep']);
  });

  it('clears the name and lines (the coat stays), closes the reports, posts one crew message and one audit line; clearing twice posts one', async () => {
    const owner = await fighter(), a = await fighter(), b = await fighter(), boss = await editor();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.', 'Ball?'], 'honey');
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    expect(await report(b.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    const mark = await auditMark();
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', await shown(boss.id, owner, 'camp-dog')))).toEqual({ ok: true, outcome: 'cleared', reports: 2 });
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: null, lines: [], coat: 'honey' }]);
    expect(await reportRows(sql, owner)).toEqual([a, b].map(r => ({ reporter: r.id, pet: 'camp-dog', name: 'Mochi', lines: ['Woof.', 'Ball?'],
      closed: true, outcome: 'cleared', closed_name: 'Mochi', closed_lines: ['Woof.', 'Ball?'] })));
    const message = { kind: 'team-reply', title: TITLE, preview: CLEARED, body: [{ p: CLEARED }], recipient: owner.id };
    expect(await crewMessages(owner)).toEqual([message]);
    // The owner reads it under Messages; nobody else does.
    expect((await owner.client.from('game_messages').select('title, preview').eq('kind', 'team-reply')).data).toEqual([{ title: TITLE, preview: CLEARED }]);
    expect((await a.client.from('game_messages').select('id').eq('kind', 'team-reply')).data).toEqual([]);
    // One audit line: the editor, the pet and a digest of the words removed, never the words.
    expect(await auditSince(mark)).toEqual([{ actor: boss.id, mcp: false, action: 'clear', tab: 'pets', version: null, feedback_id: null,
      gladiator: owner.gid, pet: 'camp-dog', digest: await wordsDigest('Mochi', ['Woof.', 'Ball?']) }]);
    // Clearing twice (or keeping after it) changes nothing, even with the version of the words now: no second message, no second audit line.
    const emptied = await versionOf(null, []);
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', emptied))).toEqual(conflict);
    expect(await pets(boss.id, keep(owner.gid, 'camp-dog', emptied))).toEqual(conflict);
    expect(await crewMessages(owner)).toEqual([message]);
    expect(await auditSince(mark)).toHaveLength(1);
    // The words are gone, so there is nothing to report; a pet never reported is not found.
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(nothing);
    expect(await pets(boss.id, clear(owner.gid, 'owl', emptied))).toEqual(notFound);
    expect(await pets(boss.id, keep(randomUUID(), 'camp-dog', emptied))).toEqual(notFound);
    // The owner may write again at once; reported again, the editor clears again: a second message.
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Still here.'], 'honey');
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', await shown(boss.id, owner, 'camp-dog')))).toEqual({ ok: true, outcome: 'cleared', reports: 1 });
    expect(await crewMessages(owner)).toEqual([message, message]);
    // Words the owner removed before the editor listed them: Clear closes the report and posts no message.
    await setWords(sql, owner, 'owl', 'Hoot', ['Hoo.']);
    expect(await report(b.id, reportOf(owner.gid, 'owl'))).toEqual(reported);
    await setWords(sql, owner, 'owl', null, []);
    expect(await shown(boss.id, owner, 'owl')).toBe(emptied);
    expect(await pets(boss.id, clear(owner.gid, 'owl', emptied))).toEqual({ ok: true, outcome: 'cleared', reports: 1 });
    expect(await crewMessages(owner)).toEqual([message, message]);
    expect((await auditSince(mark)).map(a => [a.action, a.pet])).toEqual([['clear', 'camp-dog'], ['clear', 'camp-dog'], ['clear', 'owl']]);
  });

  it('keeps the words with Keep, and kept words cannot be reported again until they change', async () => {
    const owner = await fighter(), a = await fighter(), b = await fighter(), boss = await editor();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.']);
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    const mark = await auditMark();
    const seen = await shown(boss.id, owner, 'camp-dog');
    expect(await pets(boss.id, keep(owner.gid, 'camp-dog', seen))).toEqual({ ok: true, outcome: 'kept', reports: 1 });
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: 'Mochi', lines: ['Woof.'], coat: null }]);
    expect(await reportRows(sql, owner)).toEqual([{ reporter: a.id, pet: 'camp-dog', name: 'Mochi', lines: ['Woof.'], closed: true,
      outcome: 'kept', closed_name: 'Mochi', closed_lines: ['Woof.'] }]);
    expect(await auditSince(mark)).toEqual([{ actor: boss.id, mcp: false, action: 'keep', tab: 'pets', version: null, feedback_id: null,
      gladiator: owner.gid, pet: 'camp-dog', digest: await wordsDigest('Mochi', ['Woof.']) }]);
    expect(await crewMessages(owner)).toEqual([]);
    expect(await pets(boss.id, keep(owner.gid, 'camp-dog', seen))).toEqual(conflict);
    // Kept words: nothing to report, for anyone.
    expect(await report(b.id, reportOf(owner.gid, 'camp-dog'))).toEqual(nothing);
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(nothing);
    // Changed, they can be reported; changed back while that report is open, they are the kept words again.
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof!']);
    expect(await report(b.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.']);
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(nothing);
    // The editor keeps the words shown now (the kept ones), not the words that open report saved: so the words it saved can be reported.
    expect(await pets(boss.id, keep(owner.gid, 'camp-dog', await shown(boss.id, owner, 'camp-dog')))).toEqual({ ok: true, outcome: 'kept', reports: 1 });
    expect((await reportRows(sql, owner)).at(-1)).toMatchObject({ reporter: b.id, lines: ['Woof!'], outcome: 'kept', closed_lines: ['Woof.'] });
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof!']);
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
  });

  it('acts only on the words the editor saw: words changed since the list are a conflict, with no change, no audit line and no message', async () => {
    const owner = await fighter(), a = await fighter(), boss = await editor();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.'], 'honey');
    expect(await report(a.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    const seen = await shown(boss.id, owner, 'camp-dog');
    expect(seen).toBe(await versionOf('Mochi', ['Woof.']));
    // The coat is not words: changing it leaves the version.
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.'], 'pearl');
    expect(await shown(boss.id, owner, 'camp-dog')).toBe(seen);
    // The owner changes the lines after the editor's list: Keep and Clear of the words seen are refused and change nothing.
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Something rude.'], 'pearl');
    const mark = await auditMark();
    expect(await pets(boss.id, keep(owner.gid, 'camp-dog', seen))).toEqual(conflict);
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', seen))).toEqual(conflict);
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: 'Mochi', lines: ['Something rude.'], coat: 'pearl' }]);
    expect(await reportRows(sql, owner)).toEqual([{ reporter: a.id, pet: 'camp-dog', name: 'Mochi', lines: ['Woof.'], closed: false,
      outcome: null, closed_name: null, closed_lines: null }]);
    expect(await auditSince(mark)).toEqual([]);
    expect(await crewMessages(owner)).toEqual([]);
    // The new words were never kept, so they can still be reported (the open report blocks only its own reporter).
    const b = await fighter();
    expect(await report(b.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    // A name change alone is a change too.
    const rude = await shown(boss.id, owner, 'camp-dog');
    expect(rude).toBe(await versionOf('Mochi', ['Something rude.']));
    await setWords(sql, owner, 'camp-dog', 'Rude', ['Something rude.'], 'pearl');
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', rude))).toEqual(conflict);
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: 'Rude', lines: ['Something rude.'], coat: 'pearl' }]);
    expect(await auditSince(mark)).toEqual([]);
    expect(await crewMessages(owner)).toEqual([]);
    // Words changed and changed back are the words the editor saw: the Clear of that version goes ahead.
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Something rude.'], 'pearl');
    expect(await pets(boss.id, clear(owner.gid, 'camp-dog', rude))).toEqual({ ok: true, outcome: 'cleared', reports: 2 });
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: null, lines: [], coat: 'pearl' }]);
    expect((await reportRows(sql, owner)).map(r => [r.outcome, r.closed_name, r.closed_lines])).toEqual([
      ['cleared', 'Mochi', ['Something rude.']], ['cleared', 'Mochi', ['Something rude.']]]);
    expect((await auditSince(mark)).map(row => [row.action, row.digest])).toEqual([['clear', await wordsDigest('Mochi', ['Something rude.'])]]);
    expect(await crewMessages(owner)).toHaveLength(1);
  });

  it('lets only an editor list, clear and keep: another account, the MCP credential and no account are forbidden; malformed input is invalid', async () => {
    const owner = await fighter(), player = await fighter(), boss = await editor();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.']);
    expect(await report(player.id, reportOf(owner.gid, 'camp-dog'))).toEqual(reported);
    const mark = await auditMark();
    const seen = await versionOf('Mochi', ['Woof.']);
    for (const input of [list, clear(owner.gid, 'camp-dog', seen), keep(owner.gid, 'camp-dog', seen)]) {
      expect(await pets(player.id, input), `player ${input.action}`).toEqual(forbidden);
      expect(await pets(boss.id, input, true), `MCP ${input.action}`).toEqual(forbidden);
      expect(await pets(boss.id, input, null), `no caller kind ${input.action}`).toEqual(forbidden);
      expect(await pets(null, input), `no account ${input.action}`).toEqual(forbidden);
      expect(await pets(null, input, true), `MCP alone ${input.action}`).toEqual(forbidden);
    }
    // No client role can call either function.
    for (const client of [anonymous, player.client, boss.client]) {
      expect((await client.rpc('owner_pets', { actor_id: boss.id, mcp: false, input: list })).error).not.toBeNull();
      expect((await client.rpc('report_pet', { actor_id: player.id, operation_id: randomUUID(), input: {} })).error).not.toBeNull();
    }
    for (const input of [{ tab: 'notices', action: 'list' }, { tab: 'pets' }, { tab: 'pets', action: 1 }, { ...list, extra: 1 },
      { tab: 'pets', action: 'erase', gladiatorId: owner.gid, pet: 'camp-dog' }, { tab: 'pets', action: 'clear', gladiatorId: owner.gid },
      clear(owner.gid, 'fox', seen), clear('not-a-gladiator', 'camp-dog', seen), clear(7, 'camp-dog', seen),
      { ...keep(owner.gid, 'camp-dog', seen), extra: 1 }, { tab: 'pets', action: 'keep', gladiatorId: owner.gid, pet: 'camp-dog' },
      keep(owner.gid, 'camp-dog', null), keep(owner.gid, 'camp-dog', 7), keep(owner.gid, 'camp-dog', seen.slice(1)),
      keep(owner.gid, 'camp-dog', seen.toUpperCase()), clear(owner.gid, 'camp-dog', `${seen}0`), [], 'list', null]) {
      expect(await pets(boss.id, input), JSON.stringify(input)).toEqual(invalid);
    }
    // Nothing changed.
    expect(await reportRows(sql, owner)).toMatchObject([{ reporter: player.id, closed: false, outcome: null }]);
    expect(await wordsOf(sql, owner)).toEqual([{ pet: 'camp-dog', name: 'Mochi', lines: ['Woof.'], coat: null }]);
    expect(await auditSince(mark)).toEqual([]);
    expect(await crewMessages(owner)).toEqual([]);
  });

  it('never lets a report reach a client read', async () => {
    const owner = await fighter(), reporter = await fighter();
    await setWords(sql, owner, 'camp-dog', 'Mochi', ['Woof.']);
    const command = reportOf(owner.gid, 'camp-dog');
    expect(await report(reporter.id, command)).toEqual(reported);
    for (const role of ['anon', 'authenticated']) {
      for (const statement of ['select * from private.pet_reports', `update private.pet_reports set outcome='kept'`,
        `insert into private.pet_reports(reporter_id,gladiator_id,pet,name,lines,created_at_ms) values('${reporter.id}','${owner.gid}','owl',null,'[]',0)`,
        `select public.report_pet('${reporter.id}','${randomUUID()}','{}'::jsonb)`, `select public.owner_pets('${reporter.id}',false,'{}'::jsonb)`]) {
        await expect(sql.begin(async tx => {
          await tx`select set_config('request.jwt.claim.sub',${reporter.id},true)`;
          await tx.unsafe(`set local role ${role}`);
          await tx.unsafe(statement);
        }), `${role}: ${statement}`).rejects.toMatchObject({ code: '42501' });
      }
    }
    for (const client of [anonymous, owner.client, reporter.client]) {
      expect((await client.schema('private').from('pet_reports').select('*')).error?.code).toBe('PGRST106');
    }
    // The pet's public words carry no report; the owner's own state names no reporter; the reporter's receipt holds only its command.
    const { data: shown } = await anonymous.from('pet_words').select('*').eq('gladiator_id', owner.gid);
    expect(shown?.map(row => Object.keys(row).sort())).toEqual([['coat', 'gladiator_id', 'lines', 'name', 'pet', 'updated_at_ms']]);
    expect(JSON.stringify(await owner.state())).not.toContain(reporter.id);
    const { data: receipts } = await reporter.client.from('operation_receipts').select('request, result').eq('operation_id', command.operationId);
    expect(receipts).toEqual([{ request: command, result: { ...reported, receiptId: expect.any(String) } }]);
    expect(JSON.stringify(receipts)).not.toContain('Mochi');
    expect((await owner.client.from('operation_receipts').select('request').eq('operation_id', command.operationId)).data).toEqual([]);
  });

  it('keeps the audit line\'s pet and gladiator on Clear and Keep only (as the operator, rolled back)', async () => {
    const owner = await fighter(), boss = await editor();
    const digest = "sha256(''::bytea)";
    const insert = (values: string) => rolledBack(async tx => {
      await tx.unsafe(`insert into private.game_info_audit(at_ms, actor, mcp, action, tab, version, feedback_id, gladiator_id, pet, digest)
        values ${values}`);
    });
    const who = `'${boss.id}', false`, gid = `'${owner.gid}'`;
    for (const action of ['clear', 'keep']) await insert(`(0, ${who}, '${action}', 'pets', null, null, ${gid}, 'camp-dog', ${digest})`);
    await insert(`(0, ${who}, 'save', 'wiki', 1, null, null, null, ${digest})`);
    for (const values of [`(0, ${who}, 'clear', 'wiki', null, null, ${gid}, 'camp-dog', ${digest})`,
      `(0, ${who}, 'clear', 'pets', null, null, null, 'camp-dog', ${digest})`, `(0, ${who}, 'keep', 'pets', null, null, ${gid}, null, ${digest})`,
      `(0, ${who}, 'keep', 'pets', 1, null, ${gid}, 'camp-dog', ${digest})`, `(0, ${who}, 'clear', 'pets', null, 1, ${gid}, 'camp-dog', ${digest})`,
      `(0, ${who}, 'clear', 'pets', null, null, ${gid}, 'fox', ${digest})`, `(0, ${who}, 'save', 'pets', 1, null, null, null, ${digest})`,
      `(0, ${who}, 'save', 'wiki', 1, null, ${gid}, 'camp-dog', ${digest})`, `(0, ${who}, 'save', 'wiki', 1, null, null, 'camp-dog', ${digest})`,
      `(0, ${who}, 'answer', 'feedback', null, 1, ${gid}, null, ${digest})`, `(0, ${who}, 'erase', 'pets', null, null, ${gid}, 'camp-dog', ${digest})`,
      `(0, ${who}, 'publish', 'wiki', null, null, null, null, ${digest})`]) {
      await expect(insert(values), values).rejects.toMatchObject({ code: '23514' });
    }
  });
});
