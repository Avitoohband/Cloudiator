import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous } from '../fixtures/db.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PaymentOutcome, Sku } from '../../supabase/functions/_shared/contracts/payments.ts';
import { resetWorld, fighter, coordinatorLease, runBoundary, SLOT } from '../fixtures/boundary.ts';
import { PET_COATS, PET_IDS, petLineOf, petNameOf } from '../../supabase/functions/_shared/domain/pets.ts';
import type { PetId } from '../../supabase/functions/_shared/domain/pets.ts';

// Patch 2.0.7, SQL74 section A (supabase/sql/74-pets-fox.sql; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 3): each pet's
// own name, lines and coat (public.pet_words, written by set-pet), the gladiator's choice to leave its pet in camp
// (gladiators.look_pet_stays), the pet each trip took or left behind (public.trip_pets, written once by a trigger when the trip is
// published), and the six pets in every look rule (private.pet_coats). The public actor gains only the coat and "in camp while away".
// Section B (Task 4): the two cats, the owl and the 30 coats in the shop (a coat needs its pet: pet-needed), and what a refund or the
// operator's revocation takes off. Every look here is granted and revoked through the real paths, so the entitlement triggers run.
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
/**
 * Gives an account a look the way a player gets one: a code the owner made (private.create_coupon, as the Codes tab makes one) redeemed
 * through public.redeem_coupon, so the entitlement's own triggers run. A coat needs its pet first (SQL74 B, `pet-needed`).
 */
async function grant(q: Q, owner: { id: string }, sku: string) {
  const code = 'PETS-' + randomBytes(10).toString('hex').toUpperCase();
  await q`select coupon_id from private.create_coupon(${code},${sku},1,
    floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Pets test code')`;
  const operationId = randomUUID();
  const [{ result }] = await q`select public.redeem_coupon(${owner.id}::uuid,${operationId}::uuid,
    ${q.json({ command: { kind: 'redeem-coupon', operationId, code } } as never)}) as result`;
  expect(result, sku).toMatchObject({ ok: true, value: { sku } });
}
/** Revokes a look as the operator does (private.revoke_entitlement), so the entitlement's triggers run as on a refund. */
async function revoke(q: Q, owner: { id: string }, sku: string) {
  const [{ id }] = await q`select id::text from public.entitlements where owner_id=${owner.id} and sku=${sku} and status='active'`;
  await q`select private.revoke_entitlement(${id}::uuid)`;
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
    // Revoked (SQL74 B's trigger takes the coat off the pet's words, as a refund does): the pet shows in its own colors, and the owner
    // read shows no coat.
    await revoke(tx, owner, 'coat:camp-dog:honey');
    const looks = await publicLooks(tx, owner);
    expect(looks).toMatchObject({ pet: 'camp-dog' });
    expect(looks).not.toHaveProperty('petCoat');
    expect((await ownerLooks(tx, owner)).pets).toEqual({ 'camp-dog': { name: null, lines: [], coat: null } });
    expect(await words(tx, owner)).toEqual([{ pet: 'camp-dog', name: null, lines: [], coat: null }]);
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
    // The Winged cat's Ink coat stays owned, unused, after the cat itself is revoked (SQL74 B).
    await grant(tx, owner, 'winged-cat');
    await grant(tx, owner, 'coat:winged-cat:ink');
    await revoke(tx, owner, 'winged-cat');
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

// SQL74 B: the two cats, the owl and the 30 coats in the shop, and what a refund or the operator's revocation takes off.
const store = createPaymentStore(admin);
const SHOP_PETS = ['winged-cat', 'tabby-cat', 'owl'];
const COAT_SKUS = PET_IDS.flatMap(pet => Object.keys(PET_COATS[pet]).map(coat => `coat:${pet}:${coat}`));
/** A PayPal purchase as the payment Edge functions make one (tests/db/weapon-skins-dyes.test.ts's recipe), completed. */
async function buy(owner: { id: string }, sku: string): Promise<PaymentOutcome> {
  const reservation = await store.reserve(owner.id, sku as Sku);
  if (!reservation.ok) throw Error(`reservation of ${sku} refused: ${reservation.code}`);
  const order = reservation.order, providerOrderId = randomUUID();
  expect(await store.attach(order.id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`)).toEqual({ ok: true });
  expect(await store.beginCapture(order.id, owner.id)).toMatchObject({ status: 'capturing' });
  const outcome: PaymentOutcome = { orderId: order.id, environment: order.environment, providerOrderId, captureId: randomUUID(),
    amountMinor: order.amountMinor, currency: order.currency, kind: 'completed', eventId: null, eventType: null };
  expect(await store.apply(outcome)).toEqual({ ok: true, orderId: order.id, status: 'paid' });
  return outcome;
}
const refund = async (outcome: PaymentOutcome) =>
  expect(await store.apply({ ...outcome, kind: 'full-refund' })).toEqual({ ok: true, orderId: outcome.orderId, status: 'refunded' });
const entitled = (q: Q, owner: Owner) => q`select sku, status from public.entitlements where owner_id=${owner.id} order by sku collate "C"`;
const lookPet = (q: Q, owner: Owner) => q`select look_pet, look_pet_stays from public.gladiators where id=${owner.gid}`;

describe('the cats, the owl and the coats in the shop, and what a refund takes off (SQL74 B)', () => {
  let settings: { checkout_enabled: boolean; environment: string } | undefined;
  beforeAll(async () => {
    [settings] = await sql<{ checkout_enabled: boolean; environment: string }[]>`
      select checkout_enabled,environment from public.payment_settings where singleton`;
  });
  beforeEach(async () => { await sql`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`; });
  afterAll(async () => {
    if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled},
      environment=${settings.environment} where singleton`;
  });

  it('sells both cats and the owl at 3.99 and the 30 coats at 1.99, one each and PayPal only, every name and price pinned', async () => {
    expect(await sql`select sku,amount_minor,currency,renown_price,max_per_account,sort from public.paid_catalog where sort>=70 order by sort`)
      .toEqual([...SHOP_PETS, ...COAT_SKUS].map((sku, i) => ({ sku, amount_minor: i < 3 ? 399 : 199, currency: 'USD', renown_price: null,
        max_per_account: 1, sort: 70 + i })));
    expect(await sql`select product_type, array_agg(sku order by sku collate "C") as skus from private.entitlement_products
      where product_type in ('shop-pet','pet-coat') group by product_type order by product_type`).toEqual([
      { product_type: 'pet-coat', skus: [...COAT_SKUS].sort() }, { product_type: 'shop-pet', skus: [...SHOP_PETS].sort() }]);
    // Each probe runs in a transaction that always rolls back, so a check that let one through fails here without changing the price list.
    const refused = (statement: (tx: TransactionSql) => Promise<unknown>) =>
      expect(sql.begin(async tx => { await statement(tx); throw ROLLBACK; })).rejects.toMatchObject({ code: '23514' });
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('fox','shop-pet')`);
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('coat:owl:pearl','pet-coat')`);
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('coat:winged-cat:honey','pet-coat')`);
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('coat:fox:ink','pet-coat')`);
    await refused(tx => tx`update public.paid_catalog set amount_minor=299 where sku='owl'`);
    await refused(tx => tx`update public.paid_catalog set amount_minor=399 where sku='coat:owl:rose'`);
    await refused(tx => tx`update public.paid_catalog set renown_price=200 where sku='coat:owl:rose'`);
    await refused(tx => tx`update public.paid_catalog set renown_price=200 where sku='tabby-cat'`);
    await refused(tx => tx`update public.paid_catalog set max_per_account=2 where sku='winged-cat'`);
    await refused(tx => tx`update public.paid_catalog set max_per_account=2 where sku='coat:camp-dog:ink'`);
  });

  it('refuses a coat without its pet before any order or provider order is written, and sells it once the pet is owned', async () => {
    const owner = await fighter();
    const orders = () => sql`select o.sku, p.order_id is not null as provider from public.payment_orders o
      left join private.payment_provider_orders p on p.order_id=o.id where o.owner_id=${owner.id} order by o.sku collate "C"`;
    for (const sku of ['coat:winged-cat:ink', 'coat:tabby-cat:rose', 'coat:owl:snowy', 'coat:camp-dog:pearl', 'coat:ember-hound:moss',
      'coat:christmas-deer:pine']) {
      expect(await store.reserve(owner.id, sku as Sku), sku).toEqual({ ok: false, code: 'pet-needed' });
    }
    expect(await orders()).toEqual([]);
    const cat = await buy(owner, 'winged-cat');
    expect(await store.reserve(owner.id, 'winged-cat')).toEqual({ ok: false, code: 'owned' });
    expect(await store.reserve(owner.id, 'coat:winged-cat:ink')).toMatchObject({ ok: true,
      order: { sku: 'coat:winged-cat:ink', amountMinor: 199, currency: 'USD', status: 'created' } });
    // Another pet's coat still needs that pet; the camp dog by a code is a pet as the cat is.
    expect(await store.reserve(owner.id, 'coat:tabby-cat:ink')).toEqual({ ok: false, code: 'pet-needed' });
    await grant(sql, owner, 'camp-dog');
    expect(await store.reserve(owner.id, 'coat:camp-dog:ink')).toMatchObject({ ok: true, order: { sku: 'coat:camp-dog:ink', amountMinor: 199 } });
    // A refunded cat is no pet for a new coat.
    await refund(cat);
    expect(await store.reserve(owner.id, 'coat:winged-cat:rose')).toEqual({ ok: false, code: 'pet-needed' });
    expect(await orders()).toEqual([{ sku: 'coat:camp-dog:ink', provider: true }, { sku: 'coat:winged-cat:ink', provider: true },
      { sku: 'winged-cat', provider: true }]);
  });

  it('cancels an unpaid coat order once its pet is gone: the next reserve answers pet-needed and the capture step cancelled (SQL74 C)', async () => {
    const owner = await fighter();
    const status = async (id: string) => (await sql`select status from public.payment_orders where id=${id}`)[0].status;
    await grant(sql, owner, 'winged-cat');
    await grant(sql, owner, 'tabby-cat');
    // An order still being made (no PayPal order yet), and one the buyer is approving at PayPal (open).
    const made = await store.reserve(owner.id, 'coat:winged-cat:ink');
    const approving = await store.reserve(owner.id, 'coat:tabby-cat:rose');
    if (!made.ok || !approving.ok) throw Error('coat reservations refused');
    expect(made.order.status).toBe('created');
    const providerOrderId = randomUUID();
    expect(await store.attach(approving.order.id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`)).toEqual({ ok: true });
    expect(await status(approving.order.id)).toBe('open');
    // Both pets go (the operator's revocation, as a refund): neither coat may be bought now.
    await revoke(sql, owner, 'winged-cat');
    await revoke(sql, owner, 'tabby-cat');
    // Reserving again cancels the order being made and refuses, writing no new order.
    expect(await store.reserve(owner.id, 'coat:winged-cat:ink')).toEqual({ ok: false, code: 'pet-needed' });
    expect(await status(made.order.id)).toBe('cancelled');
    // The capture step, the buyer's or the server's, cancels the open order instead of capturing it.
    expect(await store.beginCapture(approving.order.id, owner.id)).toEqual({ status: 'cancelled' });
    expect(await status(approving.order.id)).toBe('cancelled');
    expect(await store.beginCapture(approving.order.id, null)).toEqual({ status: 'cancelled' });
    expect(await store.reserve(owner.id, 'coat:tabby-cat:rose')).toEqual({ ok: false, code: 'pet-needed' });
    // Nothing granted, and no other order written.
    expect(await entitled(sql, owner)).toEqual([{ sku: 'tabby-cat', status: 'revoked' }, { sku: 'winged-cat', status: 'revoked' }]);
    expect(await sql`select sku, status from public.payment_orders where owner_id=${owner.id} order by sku collate "C"`).toEqual([
      { sku: 'coat:tabby-cat:rose', status: 'cancelled' }, { sku: 'coat:winged-cat:ink', status: 'cancelled' }]);
  });

  it('a refunded cat comes off the gladiator and keeps its words and coats; the trip it took keeps its row; bought again, all come back', async () => {
    const owner = await fighter();
    const cat = await buy(owner, 'winged-cat');
    await buy(owner, 'coat:winged-cat:rose');
    expect(await wear(sql, owner, 'winged-cat')).toMatchObject({ ok: true });
    expect(await setPet(sql, owner, petCommand({ pet: 'winged-cat', name: 'Mochi', lines: ['Mrrp?'], coat: 'rose' }))).toMatchObject({ ok: true });
    const trip = await publish(sql, owner, 'expedition');
    const took = [{ activity: trip, pet: 'winged-cat', coat: 'rose', along: true }];
    expect(await trips(sql, owner)).toEqual(took);
    expect(await publicLooks(sql, owner)).toMatchObject({ pet: 'winged-cat', petCoat: 'rose' });
    await refund(cat);
    expect(await lookPet(sql, owner)).toEqual([{ look_pet: null, look_pet_stays: false }]);
    const looks = await publicLooks(sql, owner);
    expect(looks).toMatchObject({ pet: null });
    expect(looks).not.toHaveProperty('petCoat');
    expect(await words(sql, owner)).toEqual([{ pet: 'winged-cat', name: 'Mochi', lines: ['Mrrp?'], coat: 'rose' }]);
    expect(await entitled(sql, owner)).toEqual([{ sku: 'coat:winged-cat:rose', status: 'active' }, { sku: 'winged-cat', status: 'revoked' }]);
    expect(await trips(sql, owner)).toEqual(took);
    expect(await wear(sql, owner, 'winged-cat')).toEqual(invalid);
    await buy(owner, 'winged-cat');
    expect(await wear(sql, owner, 'winged-cat')).toMatchObject({ ok: true });
    expect(await publicLooks(sql, owner)).toMatchObject({ pet: 'winged-cat', petCoat: 'rose' });
    expect(await words(sql, owner)).toEqual([{ pet: 'winged-cat', name: 'Mochi', lines: ['Mrrp?'], coat: 'rose' }]);
  });

  it('a refunded coat leaves only its own pet\'s words: the same coat on another pet stays, and the worn pet stays worn', async () => {
    const owner = await fighter();
    await grant(sql, owner, 'camp-dog');
    await buy(owner, 'coat:camp-dog:ink');
    await buy(owner, 'tabby-cat');
    const catInk = await buy(owner, 'coat:tabby-cat:ink');
    const tabby = petCommand({ pet: 'tabby-cat', name: 'Tigger', lines: ['Purr.'], coat: 'ink' });
    expect(await setPet(sql, owner, petCommand({ pet: 'camp-dog', name: 'Biscuit', coat: 'ink' }))).toMatchObject({ ok: true });
    expect(await setPet(sql, owner, tabby)).toMatchObject({ ok: true });
    expect(await wear(sql, owner, 'tabby-cat')).toMatchObject({ ok: true });
    expect(await publicLooks(sql, owner)).toMatchObject({ pet: 'tabby-cat', petCoat: 'ink' });
    const [{ before }] = await sql`select updated_at_ms::float8 as before from public.pet_words where gladiator_id=${owner.gid} and pet='tabby-cat'`;
    await refund(catInk);
    expect(await words(sql, owner)).toEqual([{ pet: 'camp-dog', name: 'Biscuit', lines: [], coat: 'ink' },
      { pet: 'tabby-cat', name: 'Tigger', lines: ['Purr.'], coat: null }]);
    const [{ after }] = await sql`select updated_at_ms::float8 as after from public.pet_words where gladiator_id=${owner.gid} and pet='tabby-cat'`;
    expect(after).toBeGreaterThanOrEqual(before);
    expect(await lookPet(sql, owner)).toEqual([{ look_pet: 'tabby-cat', look_pet_stays: false }]);
    const looks = await publicLooks(sql, owner);
    expect(looks).toMatchObject({ pet: 'tabby-cat' });
    expect(looks).not.toHaveProperty('petCoat');
    // The coat is chosen again only once it is bought again; the dog still wears its Ink.
    expect(await setPet(sql, owner, { ...tabby, operationId: randomUUID() })).toEqual(notOwned);
    expect(await wear(sql, owner, 'camp-dog')).toMatchObject({ ok: true });
    expect(await publicLooks(sql, owner)).toMatchObject({ pet: 'camp-dog', petCoat: 'ink' });
  });

  it('the operator\'s revocation takes off a coat and then the owl as a refund does, and leaves the trip the owl took', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'owl');
    await grant(tx, owner, 'coat:owl:barn');
    expect(await wear(tx, owner, 'owl')).toMatchObject({ ok: true });
    expect(await setPet(tx, owner, petCommand({ pet: 'owl', name: 'Hoot', coat: 'barn', stays: true }))).toMatchObject({ ok: true });
    const trip = await publish(tx, owner, 'raid');
    await revoke(tx, owner, 'coat:owl:barn');
    expect(await words(tx, owner)).toEqual([{ pet: 'owl', name: 'Hoot', lines: [], coat: null }]);
    expect(await lookPet(tx, owner)).toEqual([{ look_pet: 'owl', look_pet_stays: true }]);
    await revoke(tx, owner, 'owl');
    expect(await lookPet(tx, owner)).toEqual([{ look_pet: null, look_pet_stays: true }]);
    expect(await words(tx, owner)).toEqual([{ pet: 'owl', name: 'Hoot', lines: [], coat: null }]);
    expect(await trips(tx, owner)).toEqual([{ activity: trip, pet: 'owl', coat: 'barn', along: false }]);
    expect(await entitled(tx, owner)).toEqual([{ sku: 'coat:owl:barn', status: 'revoked' }, { sku: 'owl', status: 'revoked' }]);
  }));

  it('saves every one of the 30 pet and coat pairs through set-pet and takes each on a trip', () => rollback(async tx => {
    const owner = await fighter();
    for (const pet of PET_IDS) await grant(tx, owner, pet);
    for (const sku of COAT_SKUS) await grant(tx, owner, sku);
    const expected: { activity: string; pet: string; coat: string; along: boolean }[] = [];
    for (const [index, sku] of COAT_SKUS.entries()) {
      const [, pet, coat] = sku.split(':');
      expect(await wear(tx, owner, pet), sku).toMatchObject({ ok: true });
      expect(await setPet(tx, owner, petCommand({ pet, coat })), sku).toMatchObject({ ok: true, value: { pet, coat } });
      expect((await words(tx, owner)).find(row => row.pet === pet)?.coat, sku).toBe(coat);
      expected.push({ activity: await publish(tx, owner, TRIP_KINDS[index % TRIP_KINDS.length], 300 + index), pet, coat, along: true });
    }
    expect(await trips(tx, owner)).toEqual(expected.sort((a, b) => (a.activity < b.activity ? -1 : 1)));
  }));

  it('supporter_shop_v2 and v3 hide the cats, the owl and the coats and their orders from older clients; supporter_shop_v4 lists them', async () => {
    const owner = await fighter();
    await buy(owner, 'owl');
    const coat = await store.reserve(owner.id, 'coat:owl:night');
    if (!coat.ok) throw Error(coat.code);
    const legacy = await store.reserve(owner.id, 'supporter-banner');
    if (!legacy.ok) throw Error(legacy.code);
    const args = { actor_id: owner.id };
    const [v2, v3, v4, caller, visitor] = await Promise.all([admin.rpc('supporter_shop_v2', args), admin.rpc('supporter_shop_v3', args),
      admin.rpc('supporter_shop_v4', args), owner.client.rpc('supporter_shop_v4', args), anonymous.rpc('supporter_shop_v4', args)]);
    expect([v2.error, v3.error, v4.error]).toEqual([null, null, null]);
    expect(caller.error).not.toBeNull();
    expect(visitor.error).not.toBeNull();
    const skus = (rows: { sku: string }[]) => rows.map(row => row.sku);
    const isNew = (sku: string) => SHOP_PETS.includes(sku) || sku.startsWith('coat:');
    for (const read of [v2.data, v3.data]) {
      expect(skus(read.catalog).filter(isNew)).toEqual([]);
      expect(skus(read.orders)).toEqual(['supporter-banner']);
    }
    expect(skus(v4.data.catalog).filter(isNew)).toEqual([...SHOP_PETS, ...COAT_SKUS]);
    expect(skus(v4.data.catalog).filter(sku => !isNew(sku))).toEqual(skus(v3.data.catalog));
    expect(v4.data.catalog).toContainEqual({ sku: 'owl', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1 });
    expect(v4.data.orders.map((order: { id: string }) => order.id).sort()).toEqual([coat.order.id, legacy.order.id,
      ...(await sql`select id::text from public.payment_orders where owner_id=${owner.id} and sku='owl'`).map(row => row.id)].sort());
    expect(Object.keys(v4.data).sort()).toEqual(Object.keys(v3.data).sort());
    expect(v4.data.checkout_enabled).toBe(true);
  });
});

describe('M64', () => {
  it('ships M64 generated by db pull and completed verbatim from 74-pets-fox.sql, its price-list rows included, then the reload', () => {
    // Would catch: a migration that drifts from the tested source (or names another), loses an ACL, a policy, a trigger, the 33 + 33
    // price-list rows (data the diff cannot see), the replay block or the Game Info audit check swap, puts the lines CHECK before the
    // function it calls, drops and re-creates owner_state (its grants), adds any other statement, or loses its place after M63.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_pets_fox.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_pets_fox\.sql$/);
    expect(all[62]).toBe('20261221132241_gifts.sql');
    expect(all[63]).toBe(files[0]);
    const m64 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m64).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/74-pets-fox.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m64.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull pets_fox --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/74-pets-fox.sql', `SHA-256 ${createHash('sha256').update(source).digest('hex')}`, 'M01-M63'])
      expect(header, token).toContain(token);
    const sections = source.match(/\nbegin;\n\n(-- A1\. The six pets and their coats: [^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    for (const token of ['-- BEGIN SQL74 RESTATEMENTS\n', '-- END SQL74 RESTATEMENTS\n',
      'create policy player_read on public.pet_words for select to anon,authenticated using (true);',
      'grant select,insert on public.trip_pets to service_role;',
      'create policy backend_only on private.pet_reports for all to service_role using (true) with check (true);',
      'insert into private.entitlement_products(sku,product_type) values\n',
      'insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort) values\n',
      'drop constraint if exists game_info_audit_answer_version_check,',
      'create or replace view public.owner_state with (security_invoker=true) as',
      'create constraint trigger project_pet_words after insert or update on public.pet_words',
    ]) expect(sections, token).toContain(token);
    expect(sections.indexOf('create or replace function private.valid_pet_lines('))
      .toBeLessThan(sections.indexOf('check (private.valid_pet_lines(lines))'));
    expect(m64).not.toMatch(/drop view|drop function/i);
    expect(m64.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 74-pets-fox.sql's sections, verbatim, its price-list rows included.\n" + sections
      + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});
