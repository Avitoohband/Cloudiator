import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous } from '../fixtures/db.ts';
import { resetWorld, fighter, SLOT } from '../fixtures/boundary.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createGameInfoHandler, createMcpVerifier } from '../../supabase/functions/_shared/backend/game-info.ts';

// Patch 2.0.7 (SQL74, M64; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 7): the Edge's pet commands against the real
// SQL. game-command's parser and adapter (handleCommand with createDatabase, as supabase/functions/game-command/index.ts builds them)
// send set-pet, report-pet, find-fox and the version 4 shop read to public.set_pet, public.report_pet, public.find_fox and
// public.supporter_shop_v4 in the shapes they accept (an uppercase operation or gladiator id sent lowercase, so a replay answers its
// receipt); game-info's handler sends the Reported pets actions to public.owner_pets and rebuilds its real answers. A refusal keeps its
// code and status. The handlers run in this process through the local Data API, as service_role, with the real Auth verifier.
beforeEach(async () => { await resetWorld(299); });
afterAll(() => sql.end());

const ORIGIN = 'http://127.0.0.1:3000';
const commands = { verifyActor: makeVerifier(anonymous), database: createDatabase(admin), allowedOrigins: [ORIGIN] };
const command = async (token: string, body: unknown) => {
  const response = await handleCommand(new Request('http://local/game-command', { method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: ORIGIN } }), commands);
  return [response.status, await response.json()];
};
async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw Error(`${name}: ${error.message}`);
  return data;
}
const gameInfo = createGameInfoHandler({ allowedOrigins: [ORIGIN], verifyMcp: await createMcpVerifier(undefined), verifyOwner: makeVerifier(anonymous),
  edit: async () => { throw Error('Game Info documents are not part of this test'); },
  feedback: async () => { throw Error('Feedback is not part of this test'); },
  codes: async () => { throw Error('Redeem codes are not part of this test'); },
  notices: async () => { throw Error('Notices are not part of this test'); },
  pets: (actorId, input) => rpc('owner_pets', { actor_id: actorId, mcp: false, input }),
  consumeRate: async actorId => await rpc('consume_command_rate', { actor_id: actorId, is_creation: false }) as number | null,
  consumeMcpRate: async () => { throw Error('The MCP credential is not part of this test'); } });
const info = async (token: string, body: unknown) => {
  const response = await gameInfo(new Request('http://local/game-info', { method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: ORIGIN } }));
  return [response.status, await response.json()];
};

/** Gives an account a pet the way a player gets one: an owner's code redeemed through public.redeem_coupon (as tests/db/pets.test.ts). */
async function grant(owner: { id: string }, sku: string) {
  const code = 'PETS-' + randomBytes(10).toString('hex').toUpperCase();
  await sql`select coupon_id from private.create_coupon(${code},${sku},1,
    floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Pets edge test code')`;
  const operationId = randomUUID();
  const [{ result }] = await sql`select public.redeem_coupon(${owner.id}::uuid,${operationId}::uuid,
    ${sql.json({ command: { kind: 'redeem-coupon', operationId, code } } as never)}) as result`;
  expect(result, sku).toMatchObject({ ok: true, value: { sku } });
}
/** Editors this file allowlisted; removed after each case (other rows of the local allowlist are left alone). */
const editors: string[] = [];
afterEach(async () => { await sql`delete from private.game_info_editors where user_id = any(${editors.splice(0)}::uuid[])`; });
async function editor() {
  const owner = await account();
  await sql`insert into private.game_info_editors(user_id) values(${owner.id})`;
  editors.push(owner.id);
  return owner;
}
const upper = () => randomUUID().toUpperCase();
const HEBREW = '\u05e9\u05dc\u05d5\u05dd \u05d7\u05d1\u05e8\u05d9\u05dd', CAT_FACE = '\u{1F63A}';

describe('pets at the edge against SQL74', () => {
  it('saves a pet\'s words through set-pet, reports them through report-pet and keeps them through Game Info', async () => {
    const owner = await fighter(), reporter = await fighter(), crew = await editor();
    await grant(owner, 'winged-cat');
    // set-pet: a receipted change, a replay of its uppercase operation answers the receipt, the same words again are free.
    const words = { kind: 'set-pet', operationId: upper(), pet: 'winged-cat', name: 'Mochi', lines: [HEBREW, `Nap time ${CAT_FACE}`],
      coat: null, stays: true };
    const value = { pet: 'winged-cat', name: 'Mochi', lines: words.lines, coat: null, stays: true };
    const [status, saved] = await command(owner.token, words);
    expect([status, saved]).toEqual([200, { ok: true, receiptId: expect.any(String), value }]);
    expect(await command(owner.token, words)).toEqual([200, saved]);
    expect(await command(owner.token, { ...words, operationId: upper() })).toEqual([200, { ok: true, value }]);
    expect(await sql`select name, lines, coat from public.pet_words where gladiator_id=${owner.gid}`)
      .toEqual([{ name: 'Mochi', lines: words.lines, coat: null }]);
    // A pet or a coat the account does not own; an untrimmed name never reaches SQL.
    expect(await command(owner.token, { ...words, operationId: upper(), pet: 'owl' })).toEqual([409, { ok: false, code: 'not-owned' }]);
    expect(await command(owner.token, { ...words, operationId: upper(), coat: 'ink' })).toEqual([409, { ok: false, code: 'not-owned' }]);
    expect(await command(owner.token, { ...words, operationId: upper(), name: 'Mochi ' })).toEqual([400, { ok: false, code: 'invalid' }]);

    // report-pet: the uppercase gladiator id is sent lowercase, so its replay answers the receipt.
    const report = { kind: 'report-pet', operationId: upper(), gladiatorId: owner.gid.toUpperCase(), pet: 'winged-cat' };
    const [reportStatus, reported] = await command(reporter.token, report);
    expect([reportStatus, reported]).toEqual([200, { ok: true, receiptId: expect.any(String), value: { reported: true } }]);
    expect(await command(reporter.token, report)).toEqual([200, reported]);
    expect(await sql`select request from public.operation_receipts where owner_id=${reporter.id}
      and operation_id=${report.operationId.toLowerCase()}`)
      .toEqual([{ request: { ...report, operationId: report.operationId.toLowerCase(), gladiatorId: owner.gid } }]);
    expect(await command(reporter.token, { ...report, operationId: upper() })).toEqual([409, { ok: false, code: 'already-reported' }]);
    expect(await command(owner.token, { ...report, operationId: upper() })).toEqual([409, { ok: false, code: 'own-pet' }]);
    expect(await command(reporter.token, { ...report, operationId: upper(), pet: 'owl' })).toEqual([409, { ok: false, code: 'nothing-to-report' }]);
    expect(await command(reporter.token, { ...report, operationId: upper(), gladiatorId: randomUUID() }))
      .toEqual([404, { ok: false, code: 'not-found' }]);

    // Game Info: the editor's list as the Edge rebuilds it, then Keep with the version it gave; a second Keep finds nothing open.
    const [listStatus, listed] = await info(crew.token, { tab: 'pets', action: 'list' });
    expect(listStatus).toBe(200);
    const shown = listed.pets.find((pet: { gladiatorId: string }) => pet.gladiatorId === owner.gid);
    const [{ name: ownerName }] = await sql`select name from public.gladiators where id=${owner.gid}`;
    expect(shown).toEqual({ gladiatorId: owner.gid, pet: 'winged-cat', ownerName, name: 'Mochi', lines: words.lines,
      version: expect.stringMatching(/^[0-9a-f]{64}$/), reports: 1 });
    const keep = { tab: 'pets', action: 'keep', gladiatorId: owner.gid, pet: 'winged-cat', version: shown.version };
    expect(await info(crew.token, { ...keep, version: 'f'.repeat(64) })).toEqual([409, { ok: false, code: 'conflict' }]);
    expect(await info(crew.token, keep)).toEqual([200, { ok: true, outcome: 'kept', reports: 1 }]);
    expect(await info(crew.token, keep)).toEqual([409, { ok: false, code: 'conflict' }]);
    expect(await info(crew.token, { ...keep, action: 'clear', pet: 'owl' })).toEqual([404, { ok: false, code: 'not-found' }]);
    // Kept words cannot be reported again; a player who is not an editor is forbidden the list.
    expect(await command(reporter.token, { ...report, operationId: upper() })).toEqual([409, { ok: false, code: 'nothing-to-report' }]);
    expect(await info(reporter.token, { tab: 'pets', action: 'list' })).toEqual([403, { ok: false, code: 'forbidden' }]);
  });

  it('finds the fox once a UTC day through find-fox, and reads the version 4 shop', async () => {
    const me = await fighter();
    const now = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as ms`)[0].ms);
    // The UTC day must not turn during the case.
    const left = 86_400_000 - (await now()) % 86_400_000;
    if (left < 60_000) await new Promise(resolve => setTimeout(resolve, left + 1_000));
    await sql`update public.gladiators set processed_slot_index=${Math.floor(await now() / SLOT) + 1} where id=${me.gid}`;
    const find = { kind: 'find-fox', operationId: upper() };
    const [status, found] = await command(me.token, find);
    expect([status, found]).toEqual([200, { ok: true, receiptId: expect.any(String),
      value: { prize: expect.stringMatching(/^(gold|stamina-potion|health-potion)$/), gold: expect.any(Number), soldFor: expect.any(Number) } }]);
    expect(await command(me.token, find)).toEqual([200, found]);
    expect(await command(me.token, { ...find, operationId: upper() })).toEqual([409, { ok: false, code: 'already-found' }]);

    const shop = async (body: object) => { const [code, answer] = await command(me.token, { kind: 'read-supporter-shop', ...body });
      expect(code).toBe(200); return (answer.value.catalog as { sku: string }[]).map(row => row.sku); };
    const [v4, v3] = [await shop({ version: 4 }), await shop({ version: 3 })];
    expect(v4).toEqual(expect.arrayContaining(['winged-cat', 'tabby-cat', 'owl', 'coat:owl:night']));
    expect(v3.filter(sku => ['winged-cat', 'tabby-cat', 'owl'].includes(sku) || sku.startsWith('coat:'))).toEqual([]);
    expect(await command(me.token, { kind: 'read-supporter-shop', version: 5 })).toEqual([400, { ok: false, code: 'invalid' }]);
    // Up to 61 s waiting for the UTC day to turn, then the case itself (final review: the 20 s default timed out near 00:00 UTC).
  }, 90_000);
});
