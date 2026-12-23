import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, anonymous } from '../fixtures/db.ts';
import { resetWorld, fighter, coordinatorLease, runBoundary, SLOT } from '../fixtures/boundary.ts';
import { PET_COATS, PET_IDS, petLineOf, petNameOf } from '../../supabase/functions/_shared/domain/pets.ts';
import type { PetId } from '../../supabase/functions/_shared/domain/pets.ts';

// Patch 2.0.7, SQL74 section A (supabase/sql/74-pets-fox.sql; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 3): each pet's
// own name, lines and coat (public.pet_words, written by set-pet), the gladiator's choice to leave its pet in camp
// (gladiators.look_pet_stays), the pet each trip took or left behind (public.trip_pets, written once by a trigger when the trip is
// published), and the six pets in every look rule (private.pet_coats). The public actor gains only the coat and "in camp while away".
beforeEach(async () => { await resetWorld(299); });
afterAll(() => sql.end());

type Q = Sql | TransactionSql;
type Owner = { id: string; gid: string };
const ROLLBACK = new Error('rollback-only');
/** Runs `run` in a transaction that always rolls back. */
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}
const invalid = { ok: false, code: 'invalid' }, notOwned = { ok: false, code: 'not-owned' };
const TRIP_KINDS = ['expedition', 'deep', 'dungeon', 'raid'] as const;
const REQUESTED: Record<string, Record<string, unknown>> = {
  expedition: { kind: 'expedition', expeditionId: 'woodland' }, deep: { kind: 'deep', depth: 1 },
  dungeon: { kind: 'dungeon', dungeonId: 'wolf-den' }, raid: { kind: 'raid', content: 'cinder-aerie' },
  training: { kind: 'training' }, rest: { kind: 'rest' }, arena: { kind: 'arena' }, tournament: { kind: 'tournament' },
};
const SHOP_LOOK = /^(winged-cat|tabby-cat|owl|coat:.*)$/;

/**
 * Gives an account a look. The camp dog, the Ember hound and the Christmas deer are products today (a code's grant). The cats, the
 * owl and the coats become products in Task 4 (SQL74 section B); until then their entitlement is inserted with the foreign key's
 * trigger off for this one insert, inside a transaction that always rolls back (`q` must be one).
 */
async function grant(q: Q, owner: { id: string }, sku: string) {
  if (SHOP_LOOK.test(sku)) await q`set local session_replication_role = replica`;
  await q`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
    values(${owner.id},${sku},1,'coupon',gen_random_uuid(),0)`;
  if (SHOP_LOOK.test(sku)) await q`set local session_replication_role = origin`;
}
/** Revokes a look as an operator would (Task 4's refund trigger also takes a refunded coat off its pet's words). */
async function revoke(q: Q, owner: { id: string }, sku: string) {
  if (SHOP_LOOK.test(sku)) await q`set local session_replication_role = replica`;
  await q`update public.entitlements set status='revoked',revoked_at_ms=1,revoke_reason='operator' where owner_id=${owner.id} and sku=${sku}`;
  if (SHOP_LOOK.test(sku)) await q`set local session_replication_role = origin`;
}
type PetInput = { pet: string; name?: string | null; lines?: unknown; coat?: string | null; stays?: boolean };
const petCommand = (input: PetInput, operationId = randomUUID()) => ({ kind: 'set-pet', operationId, pet: input.pet,
  name: input.name === undefined ? null : input.name, lines: input.lines === undefined ? [] : input.lines,
  coat: input.coat === undefined ? null : input.coat, stays: input.stays ?? false });
/** public.set_pet with the backend's argument shape (as set_looks: `{ command }`). */
async function setPet(q: Q, owner: { id: string }, command: Record<string, unknown>) {
  const [row] = await q`select public.set_pet(${owner.id}::uuid,${command.operationId as string}::uuid,${q.json({ command } as never)}) as result`;
  return row.result;
}
async function wear(q: Q, owner: { id: string }, pet: string) {
  const operationId = randomUUID();
  const command = { kind: 'set-looks', operationId, pet };
  const [row] = await q`select public.set_looks(${owner.id}::uuid,${operationId}::uuid,${q.json({ command } as never)}) as result`;
  return row.result;
}
/** The public look as the projection wrote it (after projecting `owner` again in `q`). */
async function publicLooks(q: Q, owner: Owner) {
  await q`select private.project_character(${owner.gid})`;
  const [row] = await q`select actor->'looks' as looks from public.world_actors where gladiator_id=${owner.gid}`;
  return row.looks as Record<string, unknown>;
}
/** The owner's own looks, read as the owner through public.owner_state. */
async function ownerLooks(q: TransactionSql, owner: Owner) {
  await q`select set_config('request.jwt.claim.sub',${owner.id},true)`;
  await q`set local role authenticated`;
  const [row] = await q`select state->'looks' as looks from public.owner_state`;
  await q`reset role`;
  return row.looks as Record<string, unknown>;
}
const trips = (q: Q, owner: Owner) => q`select activity_id::text as activity, pet, coat, along from public.trip_pets
  where gladiator_id=${owner.gid} order by activity_id`;
const words = (q: Q, owner: Owner) => q`select pet, name, lines, coat from public.pet_words where gladiator_id=${owner.gid} order by pet`;
/** A trip published the way private.boundary_start publishes one (preparing, then active with its publication time). */
async function publish(q: Q, owner: Owner, kind: string, slot = 300) {
  const [{ id }] = await q`insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status)
    values(${owner.gid},${slot},${slot * SLOT},${(slot + 1) * SLOT},${q.json(REQUESTED[kind] as never)},${kind},'preparing')
    returning id::text`;
  await q`update public.activities set debited=true,status='active',published_at_ms=private.planning_now_ms() where id=${id}`;
  return id as string;
}
const receipts = async (q: Q, owner: Owner) =>
  (await q`select count(*)::int as n from public.operation_receipts where owner_id=${owner.id} and request->>'kind'='set-pet'`)[0].n;
const freeChanges = async (q: Q, owner: Owner) =>
  (await q`select coalesce((select used from private.free_changes where owner_id=${owner.id}),0) as used`)[0].used;

describe('the six pets in every look rule (SQL74 A)', () => {
  it('keeps one list of the six pets and their coats, equal to the game code', async () => {
    const [{ coats }] = await sql`select private.pet_coats() as coats`;
    expect(coats).toEqual(Object.fromEntries(PET_IDS.map(pet => [pet, Object.keys(PET_COATS[pet])])));
    // The stored choice admits the six pets and nothing else.
    const owner = await fighter();
    for (const pet of PET_IDS) await rollback(async tx => { await tx`update public.gladiators set look_pet=${pet} where id=${owner.gid}`; });
    await expect(sql`update public.gladiators set look_pet='fox' where id=${owner.gid}`).rejects.toMatchObject({ code: '23514' });
    expect(await sql`select look_pet_stays from public.gladiators where id=${owner.gid}`).toEqual([{ look_pet_stays: false }]);
  });

  it('set-looks wears a cat or the owl only when the account owns it, and the actor shows it then', () => rollback(async tx => {
    const owner = await fighter();
    for (const pet of ['winged-cat', 'tabby-cat', 'owl']) expect(await wear(tx, owner, pet), pet).toEqual(invalid);
    expect(await wear(tx, owner, 'fox')).toEqual(invalid);
    await grant(tx, owner, 'owl');
    expect(await wear(tx, owner, 'owl')).toMatchObject({ ok: true, value: { pet: 'owl' } });
    expect(await publicLooks(tx, owner)).toMatchObject({ pet: 'owl' });
    expect(await wear(tx, owner, 'winged-cat')).toEqual(invalid);
    await grant(tx, owner, 'winged-cat');
    expect(await wear(tx, owner, 'winged-cat')).toMatchObject({ ok: true, value: { pet: 'winged-cat' } });
    expect(await publicLooks(tx, owner)).toMatchObject({ pet: 'winged-cat' });
    // An older look stays as it was: no coat and no "in camp" key on a pet with its own colors at home.
    expect(await publicLooks(tx, owner)).not.toHaveProperty('petCoat');
    expect(await publicLooks(tx, owner)).not.toHaveProperty('petInCamp');
  }));

  it('shows the worn coat only while the account owns it', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    await grant(tx, owner, 'coat:camp-dog:honey');
    expect(await wear(tx, owner, 'camp-dog')).toMatchObject({ ok: true });
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', coat: 'honey' }))).toMatchObject({ ok: true });
    expect(await publicLooks(tx, owner)).toMatchObject({ pet: 'camp-dog', petCoat: 'honey' });
    expect((await ownerLooks(tx, owner)).pets).toEqual({ 'camp-dog': { name: null, lines: [], coat: 'honey' } });
    // Revoked (Task 4's refund takes the coat off too): the pet shows in its own colors, and the owner read shows no coat.
    await revoke(tx, owner, 'coat:camp-dog:honey');
    const looks = await publicLooks(tx, owner);
    expect(looks).toMatchObject({ pet: 'camp-dog' });
    expect(looks).not.toHaveProperty('petCoat');
    expect((await ownerLooks(tx, owner)).pets).toEqual({ 'camp-dog': { name: null, lines: [], coat: null } });
  }));
});

describe('trip pets (SQL74 A)', () => {
  it('a published expedition writes its row before the boundary projects the actor; a rest that fell back writes none', async () => {
    const schedule = { morning: { kind: 'expedition', expeditionId: 'woodland' }, afternoon: { kind: 'rest' }, evening: { kind: 'rest' } };
    const explorer = await fighter({ schedule }), tired = await fighter({ stamina: 10, schedule });
    for (const owner of [explorer, tired]) {
      await grant(sql, owner, 'camp-dog');
      expect(await wear(sql, owner, 'camp-dog')).toMatchObject({ ok: true });
      expect(await setPet(sql, owner, petCommand({ pet: 'camp-dog', name: 'Biscuit', stays: true }))).toMatchObject({ ok: true });
    }
    const token = await coordinatorLease();
    expect(await runBoundary(300, token)).toMatchObject({ status: 'complete' });
    const [trip] = await sql`select id::text from public.activities where gladiator_id=${explorer.gid} and resolved_kind='expedition'`;
    expect(await trips(sql, explorer)).toEqual([{ activity: trip.id, pet: 'camp-dog', coat: null, along: false }]);
    // The boundary's own projection (deferred to its commit) already saw the row: the dog is in camp while its owner is away.
    const [{ looks, activity }] = await sql`select actor->'looks' as looks, actor->>'activityId' as activity from public.world_actors
      where gladiator_id=${explorer.gid}`;
    expect([looks, activity]).toEqual([{ banner: null, pet: 'camp-dog', petInCamp: true, skin: null, weaponSkin: null, showWeapon: false,
      showShield: false }, trip.id]);
    expect(await sql`select resolved_kind, fallback from public.activities where gladiator_id=${tired.gid}`)
      .toEqual([{ resolved_kind: 'rest', fallback: true }]);
    expect(await trips(sql, tired)).toEqual([]);
    const [{ looks: resting }] = await sql`select actor->'looks' as looks from public.world_actors where gladiator_id=${tired.gid}`;
    expect(resting).toMatchObject({ pet: 'camp-dog' });
    expect(resting).not.toHaveProperty('petInCamp');
  });

  it('a published expedition, Deep, dungeon and raid write one row each; training, rest, Arena and tournaments write none', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'ember-hound');
    expect(await wear(tx, owner, 'ember-hound')).toMatchObject({ ok: true });
    const ids: string[] = [];
    for (const [index, kind] of TRIP_KINDS.entries()) ids.push(await publish(tx, owner, kind, 300 + index));
    for (const [index, kind] of ['training', 'rest', 'arena', 'tournament'].entries()) await publish(tx, owner, kind, 310 + index);
    expect(await trips(tx, owner)).toEqual(ids.sort().map(activity => ({ activity, pet: 'ember-hound', coat: null, along: true })));
    // Publishing is once: a later update of the published trip writes nothing new.
    await tx`update public.activities set published_at_ms=published_at_ms+1 where gladiator_id=${owner.gid}`;
    expect(await trips(tx, owner)).toHaveLength(4);
  }));

  it('writes no row without a worn, owned pet, and takes the coat only while it is owned', () => rollback(async tx => {
    const bare = await fighter(), unowned = await fighter(), coated = await fighter();
    await publish(tx, bare, 'expedition');
    // A pet the account does not own (a refund before the trip started) goes nowhere.
    await tx`update public.gladiators set look_pet='camp-dog' where id=${unowned.gid}`;
    await publish(tx, unowned, 'deep');
    expect([...await trips(tx, bare), ...await trips(tx, unowned)]).toEqual([]);
    await grant(tx, coated, 'christmas-deer');
    await grant(tx, coated, 'coat:christmas-deer:pine');
    expect(await wear(tx, coated, 'christmas-deer')).toMatchObject({ ok: true });
    expect(await setPet(tx, coated, petCommand({ pet: 'christmas-deer', coat: 'pine', stays: true }))).toMatchObject({ ok: true });
    const first = await publish(tx, coated, 'dungeon', 300);
    await revoke(tx, coated, 'coat:christmas-deer:pine');
    const second = await publish(tx, coated, 'raid', 301);
    expect(await trips(tx, coated)).toEqual([{ activity: first, pet: 'christmas-deer', coat: 'pine', along: false },
      { activity: second, pet: 'christmas-deer', coat: null, along: false }].sort((a, b) => (a.activity < b.activity ? -1 : 1)));
  }));

  it('changing the pet, its coat and the choice mid-trip changes neither the row nor the pet in camp', () => rollback(async tx => {
    const owner = await fighter();
    for (const sku of ['camp-dog', 'christmas-deer', 'coat:camp-dog:honey', 'coat:camp-dog:ink']) await grant(tx, owner, sku);
    expect(await wear(tx, owner, 'camp-dog')).toMatchObject({ ok: true });
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', coat: 'honey', stays: true }))).toMatchObject({ ok: true });
    const trip = await publish(tx, owner, 'expedition');
    const row = [{ activity: trip, pet: 'camp-dog', coat: 'honey', along: false }];
    expect(await trips(tx, owner)).toEqual(row);
    expect(await publicLooks(tx, owner)).toMatchObject({ pet: 'camp-dog', petCoat: 'honey', petInCamp: true });
    // Mid-trip: another coat, the choice to take the pet along, then another pet.
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', coat: 'ink', stays: false }))).toMatchObject({ ok: true });
    expect(await wear(tx, owner, 'christmas-deer')).toMatchObject({ ok: true });
    await tx`set constraints all immediate`;
    expect(await trips(tx, owner)).toEqual(row);
    expect(await publicLooks(tx, owner)).toMatchObject({ pet: 'camp-dog', petCoat: 'honey', petInCamp: true });
    // The owner sees the new choices at once; the camp shows them from the next activity on.
    expect(await ownerLooks(tx, owner)).toMatchObject({ pet: 'christmas-deer', petStays: false,
      pets: { 'camp-dog': { name: null, lines: [], coat: 'ink' } } });
    await publish(tx, owner, 'rest', 301);
    const home = await publicLooks(tx, owner);
    expect(home).toMatchObject({ pet: 'christmas-deer' });
    expect(home).not.toHaveProperty('petCoat');
    expect(home).not.toHaveProperty('petInCamp');
  }));

  it('a trip published before the source was applied has no row, and the pet is not shown in camp', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    expect(await wear(tx, owner, 'camp-dog')).toMatchObject({ ok: true });
    await tx`update public.gladiators set look_pet_stays=true where id=${owner.gid}`;
    // Published by a slot boundary that ran before SQL74 (inserted active, as no trigger saw it turn published).
    await tx`insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited,published_at_ms)
      values(${owner.gid},300,${300 * SLOT},${301 * SLOT},${tx.json(REQUESTED.expedition as never)},'expedition','active',true,
        private.planning_now_ms()-1000)`;
    expect(await trips(tx, owner)).toEqual([]);
    const looks = await publicLooks(tx, owner);
    expect(looks).toMatchObject({ pet: 'camp-dog' });
    expect(looks).not.toHaveProperty('petInCamp');
  }));

  it('the row is never changed and goes with its replay when the retention job expires it', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    expect(await wear(tx, owner, 'camp-dog')).toMatchObject({ ok: true });
    const trip = await publish(tx, owner, 'expedition');
    await expect(tx.savepoint(sp => sp`update public.trip_pets set along=false where activity_id=${trip}`)).rejects.toThrow('immutable trip_pets');
    expect(await trips(tx, owner)).toEqual([{ activity: trip, pet: 'camp-dog', coat: null, along: true }]);
    // Settled with a replay available for seven days (as the worker settles a trip).
    const settled = 301 * SLOT;
    await tx`update public.activities set status='completed',settled_at_ms=${settled},summary=${tx.json({ result: 'lost', success: false,
      replayExpiry: { state: 'available', expiresAtMs: settled + 604_800_000 } } as never)} where id=${trip}`;
    expect(await trips(tx, owner)).toHaveLength(1);
    const now = settled + 604_800_000 + 3_600_000;
    await tx.unsafe(`set local cloudiator.test_now_ms = '${now}'`);
    const [{ result }] = await tx`select private.cleanup_history(${now}) as result`;
    expect(result.replay.flipped).toBe(1);
    expect(await trips(tx, owner)).toEqual([]);
    expect(await tx`select summary->'replayExpiry' as expiry from public.activities where id=${trip}`)
      .toEqual([{ expiry: { state: 'expired' } }]);
  }));
});

describe('set-pet (SQL74 A)', () => {
  it('saves the words, the coat and the choice as one free change and one receipt, replays it and writes nothing unchanged', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    await grant(tx, owner, 'coat:camp-dog:lagoon');
    const command = petCommand({ pet: 'camp-dog', name: 'Biscuit', lines: ['Woof, friend!', 'שלום'], coat: 'lagoon', stays: true });
    const value = { pet: 'camp-dog', name: 'Biscuit', lines: ['Woof, friend!', 'שלום'], coat: 'lagoon', stays: true };
    const saved = await setPet(tx, owner, command);
    expect(saved).toEqual({ ok: true, receiptId: expect.any(String), value });
    expect(await words(tx, owner)).toEqual([{ pet: 'camp-dog', name: 'Biscuit', lines: ['Woof, friend!', 'שלום'], coat: 'lagoon' }]);
    expect(await tx`select look_pet_stays from public.gladiators where id=${owner.gid}`).toEqual([{ look_pet_stays: true }]);
    expect([await receipts(tx, owner), await freeChanges(tx, owner)]).toEqual([1, 1]);
    // The same operation replays its receipt; another request under it is a conflict.
    expect(await setPet(tx, owner, command)).toEqual(saved);
    expect(await setPet(tx, owner, { ...command, name: 'Crumb' })).toEqual({ ok: false, code: 'conflict' });
    // The same words again under a new operation: nothing changes, nothing is written or charged.
    const [{ xmin }] = await tx`select xmin::text from public.pet_words where gladiator_id=${owner.gid}`;
    expect(await setPet(tx, owner, { ...command, operationId: randomUUID() })).toEqual({ ok: true, value });
    expect(await tx`select xmin::text from public.pet_words where gladiator_id=${owner.gid}`).toEqual([{ xmin }]);
    expect([await receipts(tx, owner), await freeChanges(tx, owner)]).toEqual([1, 1]);
    // The receipt counts toward the daily action cap.
    expect((await tx`select private.receipted_command_kinds() as kinds`)[0].kinds).toContain('set-pet');
    // Only the choice changes: one more free change and receipt.
    expect(await setPet(tx, owner, { ...command, operationId: randomUUID(), stays: false })).toMatchObject({ ok: true,
      value: { ...value, stays: false } });
    expect([await receipts(tx, owner), await freeChanges(tx, owner)]).toEqual([2, 2]);
    expect(await ownerLooks(tx, owner)).toMatchObject({ petStays: false,
      pets: { 'camp-dog': { name: 'Biscuit', lines: ['Woof, friend!', 'שלום'], coat: 'lagoon' } } });
    // A name and lines need no coat; clearing them is a change too, and the free changes run out like set-looks'.
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog' }))).toMatchObject({ ok: true,
      value: { pet: 'camp-dog', name: null, lines: [], coat: null, stays: false } });
    await tx`update private.free_changes set used=200 where owner_id=${owner.id}`;
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', name: 'Crumb' }))).toEqual({ ok: false, code: 'daily-limit' });
    expect(await words(tx, owner)).toEqual([{ pet: 'camp-dog', name: null, lines: [], coat: null }]);
  }));

  it('refuses a pet or coat the account does not own, a coat of another pet, four lines and a malformed command', () => rollback(async tx => {
    const owner = await fighter(), lone = await account();
    await grant(tx, owner, 'camp-dog');
    await grant(tx, owner, 'coat:winged-cat:ink');
    for (const pet of PET_IDS.filter(pet => pet !== 'camp-dog')) {
      expect(await setPet(tx, owner, petCommand({ pet, name: 'Mochi' })), pet).toEqual(notOwned);
    }
    // Ink is a dog's coat too, but this account owns only the Winged cat's.
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', coat: 'ink' }))).toEqual(notOwned);
    // Silver is a cat's coat, never a dog's.
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', coat: 'silver' }))).toEqual(invalid);
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', lines: ['One', 'Two', 'Three', 'Four'] }))).toEqual(invalid);
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', lines: ['One', 'Two', 'Three'] }))).toMatchObject({ ok: true });
    const good = petCommand({ pet: 'camp-dog', name: 'Mochi' });
    for (const bad of [{ ...good, pet: 'fox' }, { ...good, pet: 'none' }, { ...good, kind: 'set-looks' }, { ...good, extra: 1 },
      { ...good, operationId: randomUUID(), name: 5 }, { ...good, lines: 'Woof' }, { ...good, lines: [5] }, { ...good, lines: [null] },
      { ...good, stays: 'yes' }, { ...good, stays: null }, { ...good, coat: 5 }, { ...good, coat: '' }]) {
      expect(await setPet(tx, owner, bad), JSON.stringify(bad)).toEqual(invalid);
    }
    for (const key of ['pet', 'name', 'lines', 'coat', 'stays']) {
      const missing: Record<string, unknown> = { ...good, operationId: randomUUID() };
      delete missing[key];
      expect(await setPet(tx, owner, missing), key).toEqual(invalid);
    }
    // The operation in the command is the one called.
    const [{ result }] = await tx`select public.set_pet(${owner.id}::uuid,${randomUUID()}::uuid,${tx.json({ command: good } as never)}) as result`;
    expect(result).toEqual(invalid);
    expect(await setPet(tx, lone, petCommand({ pet: 'camp-dog' }))).toEqual({ ok: false, code: 'not-found' });
    const [{ none }] = await tx`select public.set_pet(null,${randomUUID()}::uuid,${tx.json({ command: good } as never)}) as none`;
    expect(none).toEqual({ ok: false, code: 'unauthenticated' });
    expect(await words(tx, owner)).toEqual([{ pet: 'camp-dog', name: null, lines: ['One', 'Two', 'Three'], coat: null }]);
  }));

  it('applies the game code\'s name and line rules, sent straight to SQL: U+202E and every other unsafe or untrimmed character refused', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    const hebrew = 'ש'.repeat(60);
    const unsafe = ['\u0001', '\t', '\n', '\r', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029', '\u200e', '\u200f',
      '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'];
    const space = [' ', '\t', '\n', '\u000b', '\u000c', '\r', '\u00a0', '\u1680', '\u2000', '\u2005', '\u200a', '\u2028', '\u2029',
      '\u202f', '\u205f', '\u3000', '\ufeff'];
    const lines = [hebrew, hebrew + 'ש', 'Mrrow 😺', '😺'.repeat(60), '😺'.repeat(61), 'كلب\u061cقط', '\u200bhi', 'a', '', '\u202eabc',
      ...unsafe.map(ch => `a${ch}b`), ...space.flatMap(ch => [`${ch}x`, `x${ch}`])];
    for (const line of lines) {
      const allowed = petLineOf(line) === line;
      const result = await setPet(tx, owner, petCommand({ pet: 'camp-dog', lines: [line] }));
      expect(result.ok, JSON.stringify(line)).toBe(allowed);
      if (!allowed) expect(result, JSON.stringify(line)).toEqual(invalid);
    }
    expect(await setPet(tx, owner, petCommand({ pet: 'camp-dog', lines: ['\u202eabc'] }))).toEqual(invalid);
    const names = ['Mochi', 'Bo', 'Bob', 'Mo  chi', 'A'.repeat(20), 'A'.repeat(21), 'Mo😺', 'Möchi', ' Mochi', 'Mochi ', 'Mo-chi_2',
      'Mo\u00a0chi', 'Mo\tchi', 'שלום'];
    for (const name of names) {
      const allowed = petNameOf(name) === name;
      const result = await setPet(tx, owner, petCommand({ pet: 'camp-dog', name }));
      expect(result.ok, JSON.stringify(name)).toBe(allowed);
      if (!allowed) expect(result, JSON.stringify(name)).toEqual(invalid);
    }
    // A lone surrogate or NUL never reaches the function: PostgreSQL refuses it as JSON text.
    for (const line of ['\ud800', 'a\u0000b']) {
      await expect(tx.savepoint(sp => setPet(sp, owner, petCommand({ pet: 'camp-dog', lines: [line] }))), JSON.stringify(line))
        .rejects.toMatchObject({ code: expect.stringMatching(/^22P0[25]$/) });
    }
  }));

  it('answers each pet id the game code knows, and keeps one row per pet', () => rollback(async tx => {
    const owner = await fighter();
    for (const pet of PET_IDS) await grant(tx, owner, pet);
    for (const pet of PET_IDS) {
      const coat = Object.keys(PET_COATS[pet as PetId])[0];
      await grant(tx, owner, `coat:${pet}:${coat}`);
      expect(await setPet(tx, owner, petCommand({ pet, name: 'Pet ' + pet.slice(0, 3), coat })), pet).toMatchObject({ ok: true });
    }
    expect((await words(tx, owner)).map(row => row.pet)).toEqual([...PET_IDS].sort());
    expect(Object.keys((await ownerLooks(tx, owner)).pets as object).sort()).toEqual([...PET_IDS].sort());
  }));
});

describe('who reads and writes the pets (SQL74 A)', () => {
  it('visitors and players read the words and the trips; no client writes them or calls set-pet', async () => {
    const owner = await fighter(), other = await account();
    await grant(sql, owner, 'camp-dog');
    expect(await wear(sql, owner, 'camp-dog')).toMatchObject({ ok: true });
    expect(await setPet(sql, owner, petCommand({ pet: 'camp-dog', name: 'Biscuit', lines: ['Woof!'] }))).toMatchObject({ ok: true });
    const trip = await publish(sql, owner, 'expedition');
    const stored = await words(sql, owner), stored2 = await trips(sql, owner);
    expect(stored2).toEqual([{ activity: trip, pet: 'camp-dog', coat: null, along: true }]);
    for (const client of [anonymous, other.client]) {
      expect((await client.from('pet_words').select('pet,name,lines,coat').eq('gladiator_id', owner.gid)).data)
        .toEqual([{ pet: 'camp-dog', name: 'Biscuit', lines: ['Woof!'], coat: null }]);
      expect((await client.from('trip_pets').select('activity_id,pet,along').eq('gladiator_id', owner.gid)).data)
        .toEqual([{ activity_id: trip, pet: 'camp-dog', along: true }]);
      const row = { gladiator_id: owner.gid, pet: 'ember-hound', name: 'Evil', lines: [], coat: null, updated_at_ms: 0 };
      expect((await client.from('pet_words').insert(row)).error?.code).toBe('42501');
      expect((await client.from('pet_words').update({ name: 'Evil' }).eq('gladiator_id', owner.gid)).error?.code).toBe('42501');
      expect((await client.from('pet_words').delete().eq('gladiator_id', owner.gid)).error?.code).toBe('42501');
      expect((await client.from('trip_pets').insert({ activity_id: randomUUID(), gladiator_id: owner.gid, pet: 'owl', along: true }))
        .error?.code).toBe('42501');
      expect((await client.from('trip_pets').update({ along: false }).eq('activity_id', trip)).error?.code).toBe('42501');
      expect((await client.from('trip_pets').delete().eq('activity_id', trip)).error?.code).toBe('42501');
      const called = await client.rpc('set_pet', { actor_id: owner.id, operation_id: randomUUID(),
        input: { command: petCommand({ pet: 'camp-dog', name: 'Evil' }) } });
      expect(called.error).not.toBeNull();
    }
    for (const role of ['anon', 'authenticated']) {
      for (const statement of [`update public.gladiators set look_pet_stays=true`, `select private.pet_coats()`,
        `insert into public.pet_words(gladiator_id,pet,lines,updated_at_ms) values('${owner.gid}','owl','[]',0)`]) {
        await expect(sql.begin(async tx => {
          await tx.unsafe(`set local role ${role}`);
          await tx.unsafe(statement);
        }), `${role}: ${statement}`).rejects.toMatchObject({ code: '42501' });
      }
    }
    expect(await words(sql, owner)).toEqual(stored);
    expect(await trips(sql, owner)).toEqual(stored2);
  });
});
