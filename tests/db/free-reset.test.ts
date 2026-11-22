import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, creation, request } from '../fixtures/db.ts';
import { resetWorld, rpc, SLOT } from '../fixtures/boundary.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase, prepareBuild, prepareCreation } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { Attributes, GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';

// 2.0 balance Task 15 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 6; plan decision D7, Avi's "one free,
// optional attribute reset per gladiator, available after the 2.0 release, once"). The rules switch grants one reset
// (public.attribute_resets) to every gladiator then in camp but a bot, behind the population fence of the economy switch, so a gladiator
// created after it has none. A queue-build with freeReset (exactly true, with or without the health-potion share, ruling R12) needs v3
// active and the unused grant: the class stays, every attribute may go down to 0, the points stay within those earned; the pending
// build says freeReset. The grant is spent when that build takes effect (private.apply_pending_build); cancelling or revising the
// pending build before then keeps it. The owner read says attributeReset: 'available', 'pending', 'used', or null without a grant.
type Outcome = { ok: boolean; code?: string; receiptId?: string; value?: Record<string, unknown> };
type QueueBuild = Extract<GameCommand, { kind: 'queue-build' }>;
type Grant = { granted: number; used: number | null; slot: number | null };

const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const retainV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
async function activate(version: 'v1' | 'v2' | 'v3') {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}
type SwitchResult = { ok: true; version: 'v3'; switchedAtMs: number; replayed: boolean };
const switchNow = async (): Promise<SwitchResult> => (await sql`select private.switch_to_rules_v3() as r`)[0].r;
/** v2 active with the retained v3 row (the release's state before the switch), then the switch itself. */
async function switchToV3() {
  await retainV3();
  await activate('v2');
  return switchNow();
}
const grantOf = async (gid: string): Promise<Grant | null> => (await sql`select granted_at_ms::float8 as granted,used_at_ms::float8 as used,
  used_slot::float8 as slot from public.attribute_resets where gladiator_id=${gid}`).map(row => ({ ...row }) as Grant)[0] ?? null;
const granted = async () => (await sql`select gladiator_id::text as gid from public.attribute_resets order by gladiator_id`).map(row => row.gid as string);
const ALL_TWO: Attributes = { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 };
/** The approved mockup's reset: 2 from Agility and 2 from Precision taken back, 3 of them placed again (9 of 10). */
const RESET: Attributes = { strength: 4, agility: 0, vitality: 3, endurance: 2, precision: 0 };

/** Real creation through the handler (a Guardian with 2 in every attribute, 10 points earned); the operator funds the wallet. */
async function gladiator(name = 'Reset ' + randomUUID().slice(0, 8)) {
  const owner = await account();
  const created = await send(owner.token, creation(name));
  expect(created.ok).toBe(true);
  const gid = created.value!.gladiatorId as string;
  await sql`update public.wallets set money=300 where gladiator_id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  return { ...owner, gid, state };
}
type Gladiator = Awaited<ReturnType<typeof gladiator>>;
/** A queue-build on `state`: its current class, gear and stance, with `change` over them. */
const queue = (state: OwnerState, change: Partial<QueueBuild> & Record<string, unknown> = {}): QueueBuild => ({ kind: 'queue-build',
  operationId: randomUUID(), expectedVersion: state.buildVersion, classId: state.currentBuild.classId, stance: state.currentBuild.stance,
  allocation: state.currentBuild.allocations, equipment: state.currentBuild.equipment, ...change } as QueueBuild);
/** The command as the backend would send it past the Edge (its preparation from a command the Edge accepts): SQL alone must refuse. */
async function rawQueue(owner: Gladiator, command: Record<string, unknown>, preparedFrom: QueueBuild) {
  return rpc('queue_build', { actor_id: owner.id, operation_id: command.operationId,
    input: { command, prepared: prepareBuild(preparedFrom, await owner.state()) } });
}
const buildRow = async (gid: string) => (await sql`select version::int as version,current_build as current,pending_build as pending
  from public.builds where gladiator_id=${gid}`).map(row => ({ ...row }))[0];
const apply = async (gid: string, slot: number) => (await sql`select private.apply_pending_build(${gid},${slot}) as applied`)[0].applied as boolean;

// A bot's system identity (as tests/db/bots.test.ts): an Auth account of the bot provider, whose gladiator private.create_bot registers.
const systemIds = new Set<string>();
async function bot(key: string) {
  await sql`delete from auth.users where email=${`${key}@ludus-nimbus.invalid`}`;
  const id = randomUUID();
  await sql`insert into auth.users(id,instance_id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,
      created_at,updated_at,banned_until,confirmation_token,recovery_token,email_change,email_change_token_new)
    values(${id},'00000000-0000-0000-0000-000000000000','authenticated','authenticated',${`${key}@ludus-nimbus.invalid`},'',
      ${sql.json({ provider: 'cloudiator-bot', providers: [], bot_key: key })},'{}',now(),now(),now()+interval '100 years','','','','')`;
  systemIds.add(id);
  await sql`select private.create_bot(${key},${id}::uuid)`;
  return (await sql`select gladiator_id::text as gid from private.bots where member_key=${key}`)[0].gid as string;
}
/** Polls until `ready` holds (a lock wait the database shows), at most 10 s. */
async function until(ready: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) { if (await ready()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error('timed out');
}
/** Sessions waiting for the population fence (advisory lock 1600001,1, as pg_locks shows a two-key lock). */
const fenceWaiters = async () => (await sql`select count(*)::int as n from pg_locks where locktype='advisory' and not granted
  and classid=1600001 and objid=1 and objsubid=2`)[0].n as number;

beforeEach(() => resetWorld(299));
afterEach(async () => {
  // The stored switch references the v3 row, which the next resetWorld deletes: clear it first.
  await sql`truncate private.rules_switches`;
  await activate('v1');
});
// Leave the source's state: the shared reset deletes every version but v1 and v2, so the inactive v3 row is restored. The bots' system
// identities go after the reset has removed their gladiators.
afterAll(async () => {
  await resetWorld(null);
  await retainV3();
  if (systemIds.size) await sql`delete from auth.users where id in ${sql([...systemIds])}`;
  await sql.end();
});

describe('the free attribute reset (2.0)', () => {
  it('grants one reset per existing non-bot gladiator at the switch', async () => {
    const [first, second] = [await gladiator(), await gladiator()];
    const pip = await bot('pip');
    // Nothing is granted before the switch: the owner read says null.
    expect(await granted()).toEqual([]);
    expect((await first.state()).attributeReset).toBeNull();
    await retainV3();
    await activate('v2');

    // The population fence. A creation under way (its transaction holds the fence shared) when the switch starts: the switch waits for
    // it, and its gladiator is granted.
    const early = await account();
    let createdEarly!: (value: Record<string, unknown>) => void, releaseEarly!: () => void;
    const earlyCreated = new Promise<Record<string, unknown>>(resolve => { createdEarly = resolve; });
    const earlyHeld = new Promise<void>(resolve => { releaseEarly = resolve; });
    const earlyCommand = creation('Early ' + randomUUID().slice(0, 8));
    const earlyCreation = sql.begin(async tx => {
      const [{ r }] = await tx`select public.create_gladiator(${early.id},${earlyCommand.operationId},${tx.json(prepareCreation(earlyCommand) as never)}) as r`;
      createdEarly(r);
      await earlyHeld;
    });
    const earlyResult = await earlyCreated;
    expect(earlyResult).toMatchObject({ ok: true });
    // The switch, in a transaction held open after it returns (its fence and grants not yet committed).
    let switchedHeld!: (value: SwitchResult) => void, releaseSwitch!: () => void;
    const switchedResult = new Promise<SwitchResult>(resolve => { switchedHeld = resolve; });
    const switchHeld = new Promise<void>(resolve => { releaseSwitch = resolve; });
    const switching = sql.begin(async tx => {
      const [{ r }] = await tx`select private.switch_to_rules_v3() as r`;
      switchedHeld(r);
      await switchHeld;
    });
    const late = await account();
    const lateCommand = creation('Late ' + randomUUID().slice(0, 8));
    let lateCreation: Promise<unknown> | null = null, result: SwitchResult, lateResult: Record<string, unknown>;
    try {
      await until(async () => await fenceWaiters() === 1);
      releaseEarly();
      await earlyCreation;
      result = await switchedResult;
      expect(result).toEqual({ ok: true, version: 'v3', switchedAtMs: expect.any(Number), replayed: false });
      // A creation that starts while the switch holds the fence waits for its commit: it is created under v3, after the switch, with none.
      lateCreation = sql`select public.create_gladiator(${late.id},${lateCommand.operationId},${sql.json(prepareCreation(lateCommand) as never)}) as r`.execute();
      await until(async () => await fenceWaiters() === 1);
      // Until the switch commits, nothing of it shows: v2 is active and no reset is granted.
      expect(await sql`select private.active_rules_version() as version`).toEqual([{ version: 'v2' }]);
      expect(await granted()).toEqual([]);
      releaseSwitch();
      await switching;
      lateResult = ((await lateCreation) as { r: Record<string, unknown> }[])[0].r;
    } finally {
      // Whatever failed above, the held transactions end (they commit), so the cleanup's truncates never wait on them.
      releaseEarly(); releaseSwitch();
      await Promise.allSettled([earlyCreation, switching, ...(lateCreation ? [lateCreation] : [])]);
    }
    expect(lateResult).toMatchObject({ ok: true });
    const earlyGid = (earlyResult.value as { gladiatorId: string }).gladiatorId, lateGid = (lateResult.value as { gladiatorId: string }).gladiatorId;

    // One grant for each gladiator in camp at the switch but the bot, at the switch's time, unused; none for the bot or the later one.
    expect(await granted()).toEqual([first.gid, second.gid, earlyGid].sort());
    for (const gid of [first.gid, second.gid, earlyGid]) expect(await grantOf(gid)).toEqual({ granted: result.switchedAtMs, used: null, slot: null });
    expect(await grantOf(pip)).toBeNull();
    expect(await grantOf(lateGid)).toBeNull();
    const [{ created }] = await sql`select created_at_ms::float8 as created from public.gladiators where id=${lateGid}`;
    expect(created).toBeGreaterThanOrEqual(result.switchedAtMs);
    // A gladiator created afterwards through the handler has none either, and its owner read says null; a granted one says available.
    const after = await gladiator();
    expect(await grantOf(after.gid)).toBeNull();
    expect((await after.state()).attributeReset).toBeNull();
    expect(await first.state()).toMatchObject({ attributeReset: 'available', attributeResetUsedAtMs: null });
    // A replayed switch grants nothing more.
    expect(await switchNow()).toEqual({ ...result, replayed: true });
    expect(await granted()).toEqual([first.gid, second.gid, earlyGid].sort());

    // Each owner reads its own grant only; a visitor reads none, and no client role writes it.
    expect((await first.client.from('attribute_resets').select('gladiator_id')).data).toEqual([{ gladiator_id: first.gid }]);
    expect((await second.client.from('attribute_resets').select('*').eq('gladiator_id', first.gid)).data).toEqual([]);
    expect((await anonymous.from('attribute_resets').select('*')).error?.code).toBe('42501');
    for (const [who, client] of [['owner', first.client], ['visitor', anonymous]] as const) {
      expect((await client.from('attribute_resets').update({ used_at_ms: 1, used_slot: 1 }).eq('gladiator_id', first.gid)).error?.code, who).toBe('42501');
      expect((await client.from('attribute_resets').insert({ gladiator_id: after.gid, granted_at_ms: 0 })).error?.code, who).toBe('42501');
      expect((await client.from('attribute_resets').delete().eq('gladiator_id', first.gid)).error?.code, who).toBe('42501');
    }
    expect(await grantOf(first.gid)).toEqual({ granted: result.switchedAtMs, used: null, slot: null });
    expect(await grantOf(after.gid)).toBeNull();
  }, 60_000);

  it('lowers points with the reset and spends it when the build takes effect', async () => {
    const owner = await gladiator();
    await switchToV3();
    const initial = await owner.state();
    expect(initial.currentBuild.allocations).toEqual(ALL_TWO);
    expect(initial).toMatchObject({ attributeReset: 'available', attributeResetUsedAtMs: null });
    // The reset build: 4 points taken back (Agility and Precision to 0), 3 placed again, 1 left; no share sent (the current build's).
    const command = queue(initial, { allocation: RESET, freeReset: true });
    const queued = await send(owner.token, command);
    expect(queued).toMatchObject({ ok: true, value: { freeReset: true, reservedMoney: 0, build: { classId: 'guardian', allocations: RESET, healthPotionBelow: 40 } } });
    const effective = queued.value!.effectiveSlotIndex as number;
    const pending = await owner.state();
    expect(pending).toMatchObject({ attributeReset: 'pending', attributeResetUsedAtMs: null,
      pendingBuild: { freeReset: true, build: { allocations: RESET } } });
    expect(pending.currentBuild.allocations).toEqual(ALL_TWO);
    expect(await grantOf(owner.gid)).toMatchObject({ used: null, slot: null });
    // Revised with both optional keys (R12): the zero floor and the share sent.
    const revision = queue(pending, { allocation: { ...RESET, endurance: 3 }, freeReset: true, healthPotionBelow: 60 });
    expect(await send(owner.token, revision)).toMatchObject({ ok: true,
      value: { freeReset: true, build: { allocations: { ...RESET, endurance: 3 }, healthPotionBelow: 60 } } });
    // SQL alone keeps the points within those earned (the Edge refuses 11 first) and the value of freeReset exactly true.
    const revised = await owner.state();
    const lawful = queue(revised, { allocation: { ...RESET, endurance: 3 }, freeReset: true });
    expect(await rawQueue(owner, { ...lawful, allocation: { ...RESET, strength: 5, endurance: 3 } }, lawful)).toEqual({ ok: false, code: 'invalid' });
    for (const freeReset of [false, 1, 'true', null, {}]) {
      expect(await rawQueue(owner, { ...lawful, operationId: randomUUID(), freeReset }, lawful), JSON.stringify(freeReset)).toEqual({ ok: false, code: 'invalid' });
    }
    expect((await owner.state()).pendingBuild).toEqual(revised.pendingBuild);

    // Not before its slot; at it, the build takes effect and the grant is spent, in that slot, once.
    const before = Number((await sql`select private.planning_now_ms()::float8 as now`)[0].now);
    expect(await apply(owner.gid, effective - 1)).toBe(false);
    expect(await grantOf(owner.gid)).toMatchObject({ used: null, slot: null });
    expect(await apply(owner.gid, effective)).toBe(true);
    const spent = await grantOf(owner.gid);
    expect(spent).toMatchObject({ slot: effective });
    expect(spent!.used).toBeGreaterThanOrEqual(before);
    expect(await apply(owner.gid, effective)).toBe(false);
    expect(await grantOf(owner.gid)).toEqual(spent);
    const applied = await owner.state();
    expect(applied).toMatchObject({ attributeReset: 'used', attributeResetUsedAtMs: effective * SLOT, pendingBuild: null,
      currentBuild: { allocations: { ...RESET, endurance: 3 }, healthPotionBelow: 60 },
      progression: { earnedAttributePoints: 10, unspentAttributePoints: 0 } });
    // Endurance 3 for a Guardian (+5%): the stamina maximum the preparation derived for the reset build.
    expect(applied.stamina.maximum).toBe(prepareBuild(lawful, revised)!.staminaMaximum);

    // Spent: a second reset is refused (at the Edge, and by SQL alone), and the new build is the floor again.
    const second = queue(applied, { allocation: { ...RESET, endurance: 2, vitality: 4 }, freeReset: true });
    expect(await send(owner.token, second)).toEqual({ ok: false, code: 'invalid' });
    // SQL alone, with a preparation as if the reset were still there (the Edge's own read says used).
    const again = queue(applied, { allocation: { ...RESET, endurance: 2, vitality: 4 }, freeReset: true });
    expect(await rpc('queue_build', { actor_id: owner.id, operation_id: again.operationId,
      input: { command: again, prepared: prepareBuild(again, { ...applied, attributeReset: 'available' }) } })).toEqual({ ok: false, code: 'invalid' });
    expect(await send(owner.token, queue(applied, { allocation: { ...RESET, endurance: 2, vitality: 4 } }))).toEqual({ ok: false, code: 'invalid' });
    expect(await send(owner.token, queue(applied, { stance: 'offensive' }))).toMatchObject({ ok: true, value: { build: { allocations: { ...RESET, endurance: 3 } } } });
    expect(await grantOf(owner.gid)).toEqual(spent);
  });

  it('keeps the grant when the reset build is cancelled or revised', async () => {
    const owner = await gladiator();
    await switchToV3();
    let state = await owner.state();
    // Queued, then cancelled: the grant stays, available again.
    expect(await send(owner.token, queue(state, { allocation: RESET, freeReset: true }))).toMatchObject({ ok: true });
    state = await owner.state();
    expect(state.attributeReset).toBe('pending');
    expect(await send(owner.token, { kind: 'cancel-build', operationId: randomUUID(), expectedVersion: state.buildVersion })).toMatchObject({ ok: true });
    state = await owner.state();
    expect(state).toMatchObject({ attributeReset: 'available', pendingBuild: null });
    expect(await grantOf(owner.gid)).toMatchObject({ used: null });

    // Queued again, then revised with the reset (as a gear change sends it: the same lower points, other gear): still pending, unspent.
    expect(await send(owner.token, queue(state, { allocation: RESET, freeReset: true }))).toMatchObject({ ok: true });
    state = await owner.state();
    expect(await send(owner.token, queue(state, { allocation: RESET, freeReset: true,
      equipment: { ...state.currentBuild.equipment, body: null } }))).toMatchObject({ ok: true, value: { freeReset: true, build: { allocations: RESET } } });
    state = await owner.state();
    expect(state).toMatchObject({ attributeReset: 'pending', pendingBuild: { freeReset: true, build: { equipment: { body: null } } } });
    expect(await grantOf(owner.gid)).toMatchObject({ used: null });
    // Revised without it: a lower point is locked again (the floor is the current build), and a build at the floor replaces the reset build.
    expect(await send(owner.token, queue(state, { allocation: RESET }))).toEqual({ ok: false, code: 'invalid' });
    expect((await owner.state()).pendingBuild).toEqual(state.pendingBuild);
    expect(await send(owner.token, queue(state, { stance: 'offensive' }))).toMatchObject({ ok: true, value: { build: { stance: 'offensive', allocations: ALL_TWO } } });
    state = await owner.state();
    expect(state.attributeReset).toBe('available');
    expect(state.pendingBuild).not.toHaveProperty('freeReset');
    // That build takes effect: the grant is not spent.
    expect(await apply(owner.gid, state.pendingBuild!.effectiveSlotIndex)).toBe(true);
    expect(await grantOf(owner.gid)).toMatchObject({ used: null, slot: null });
    state = await owner.state();
    expect(state).toMatchObject({ attributeReset: 'available', pendingBuild: null, currentBuild: { stance: 'offensive', allocations: ALL_TWO } });
    // And it can still be used.
    expect(await send(owner.token, queue(state, { allocation: RESET, freeReset: true }))).toMatchObject({ ok: true, value: { freeReset: true } });
  });

  it('refuses a class change, a second reset and a reset before v3', async () => {
    const owner = await gladiator();
    // Before v3 (v1, then v2 with the v3 row retained): a grant row alone does not open it, at the Edge or in SQL.
    await sql`insert into public.attribute_resets(gladiator_id,granted_at_ms) values(${owner.gid},0)`;
    let state = await owner.state();
    expect(state.attributeReset).toBe('available');
    for (const version of ['v1', 'v2'] as const) {
      await retainV3();
      await activate(version);
      const command = queue(state, { allocation: RESET, freeReset: true });
      expect(await send(owner.token, command), version).toEqual({ ok: false, code: 'invalid' });
      expect(await rawQueue(owner, { ...command, operationId: randomUUID() }, command), version).toEqual({ ok: false, code: 'invalid' });
    }
    expect((await owner.state()).pendingBuild).toBeNull();
    await sql`delete from public.attribute_resets where gladiator_id=${owner.gid}`;
    await switchToV3();
    const fresh = await gladiator();
    state = await owner.state();
    expect(state.attributeReset).toBe('available');
    // A class change, with the reset or with it and no lower point: refused at the Edge and by SQL alone.
    for (const change of [{ classId: 'duelist', allocation: RESET }, { classId: 'berserker', allocation: state.currentBuild.allocations }] as const) {
      const command = queue(state, { ...change, freeReset: true });
      expect(await send(owner.token, command), change.classId).toEqual({ ok: false, code: 'invalid' });
      const lawful = queue(state, { allocation: change.allocation, freeReset: true });
      expect(await rawQueue(owner, { ...command, operationId: randomUUID() }, lawful), change.classId).toEqual({ ok: false, code: 'invalid' });
    }
    // A gladiator created after the switch has no reset.
    const freshState = await fresh.state();
    expect(freshState.attributeReset).toBeNull();
    const freshCommand = queue(freshState, { allocation: RESET, freeReset: true });
    expect(await send(fresh.token, freshCommand)).toEqual({ ok: false, code: 'invalid' });
    const freshRaw = { ...freshCommand, operationId: randomUUID() };
    expect(await rpc('queue_build', { actor_id: fresh.id, operation_id: freshRaw.operationId,
      input: { command: freshRaw, prepared: prepareBuild(freshRaw, { ...freshState, attributeReset: 'available' }) } })).toEqual({ ok: false, code: 'invalid' });
    // Used once, a second reset is refused.
    const first = await send(owner.token, queue(state, { allocation: RESET, freeReset: true }));
    expect(first).toMatchObject({ ok: true });
    expect(await apply(owner.gid, first.value!.effectiveSlotIndex as number)).toBe(true);
    state = await owner.state();
    expect(state.attributeReset).toBe('used');
    expect(await send(owner.token, queue(state, { allocation: { ...RESET, strength: 3, agility: 1 }, freeReset: true }))).toEqual({ ok: false, code: 'invalid' });
    expect((await owner.state()).pendingBuild).toBeNull();
    for (const gid of [owner.gid, fresh.gid]) expect((await buildRow(gid)).pending).toBeNull();
  });

  it('replays the reset receipt without spending twice', async () => {
    const owner = await gladiator();
    await switchToV3();
    const command = queue(await owner.state(), { allocation: RESET, freeReset: true });
    const queued = await send(owner.token, command);
    expect(queued).toMatchObject({ ok: true, value: { freeReset: true } });
    const stored = await buildRow(owner.gid);
    // A replay answers the stored receipt and writes nothing; another body under the same operation is a conflict.
    expect(await send(owner.token, command)).toEqual(queued);
    expect(await buildRow(owner.gid)).toEqual(stored);
    expect(await send(owner.token, { ...command, allocation: { ...RESET, endurance: 3 } })).toEqual({ ok: false, code: 'conflict' });
    const effective = queued.value!.effectiveSlotIndex as number;
    expect(await apply(owner.gid, effective)).toBe(true);
    const spent = await grantOf(owner.gid);
    expect(spent).toMatchObject({ slot: effective });
    const applied = await buildRow(owner.gid);
    // After the build took effect, the same operation still answers its stored receipt: no new pending build, nothing spent again.
    expect(await send(owner.token, command)).toEqual(queued);
    expect(await buildRow(owner.gid)).toEqual(applied);
    expect(await apply(owner.gid, effective)).toBe(false);
    expect(await grantOf(owner.gid)).toEqual(spent);
    expect(await sql`select count(*)::int as n from public.operation_receipts where operation_id=${command.operationId}`).toEqual([{ n: 1 }]);
    expect((await owner.state()).attributeReset).toBe('used');
  });

  // Fix round 1 (review Minor 3): a free-reset build must take a point back. One that only adds, or changes nothing, would spend the reset
  // for nothing, so the server refuses it (the client never sends one), at the Edge and in SQL alone; without the flag it is a plain build.
  it('refuses a reset build that takes no point back', async () => {
    const owner = await gladiator();
    await switchToV3();
    await sql`update public.gladiators set earned_points=12,unspent_points=2 where id=${owner.gid}`;
    const state = await owner.state();
    expect(state.attributeReset).toBe('available');
    const added = { ...ALL_TWO, strength: 4 };
    for (const [label, allocation] of [['adds', added], ['unchanged', ALL_TWO]] as const) {
      const command = queue(state, { allocation, freeReset: true, stance: 'offensive' });
      expect(await send(owner.token, command), label).toEqual({ ok: false, code: 'invalid' });
      // SQL alone, with the preparation the same build has without the flag.
      const raw = { ...command, operationId: randomUUID() };
      const { freeReset: _flag, ...plain } = raw;
      expect(await rawQueue(owner, raw, plain), label).toEqual({ ok: false, code: 'invalid' });
    }
    expect((await owner.state()).pendingBuild).toBeNull();
    // The same build without the flag is a plain build, and keeps the reset.
    expect(await send(owner.token, queue(state, { allocation: added, stance: 'offensive' }))).toMatchObject({ ok: true, value: { build: { allocations: added } } });
    const plainPending = await owner.state();
    expect(plainPending.attributeReset).toBe('available');
    expect(plainPending.pendingBuild).not.toHaveProperty('freeReset');
    // Revising it with the reset and one point taken back, as Plan a build or a gear change sends it (R12): accepted, against the CURRENT build.
    const revised = { ...added, agility: 1, precision: 3 };
    expect(await send(owner.token, queue(plainPending, { allocation: revised, freeReset: true, equipment: { ...plainPending.currentBuild.equipment, body: null } })))
      .toMatchObject({ ok: true, value: { freeReset: true, build: { allocations: revised } } });
    // A revision of that reset build that only re-adds the point taken back (nothing below the current build) is refused; the reset build stays.
    const pending = await owner.state();
    expect(await send(owner.token, queue(pending, { allocation: { ...revised, agility: 2, precision: 2 }, freeReset: true }))).toEqual({ ok: false, code: 'invalid' });
    expect((await owner.state()).pendingBuild).toEqual(pending.pendingBuild);
    expect(await grantOf(owner.gid)).toMatchObject({ used: null, slot: null });
  });

  // Fix round 1 (review Minor 2): a grant is set once. Its gladiator and grant time never change, and its use (time and slot together) goes
  // only from none to a value, as private.apply_pending_build writes it; any other update raises, the backend's own key included.
  it('keeps a grant set once: spent together, never re-nulled, never moved', async () => {
    const owner = await gladiator();
    const result = await switchToV3();
    const after = await gladiator();
    const refused = async (label: string, update: Promise<unknown>) => {
      await expect(update, label).rejects.toMatchObject({ message: 'immutable attribute reset' });
    };
    // Unused: half a use, a new owner or a new grant time raise.
    await refused('used_at_ms alone', sql`update public.attribute_resets set used_at_ms=1 where gladiator_id=${owner.gid}`);
    await refused('used_slot alone', sql`update public.attribute_resets set used_slot=1 where gladiator_id=${owner.gid}`);
    await refused('gladiator_id', sql`update public.attribute_resets set gladiator_id=${after.gid} where gladiator_id=${owner.gid}`);
    await refused('granted_at_ms', sql`update public.attribute_resets set granted_at_ms=granted_at_ms+1 where gladiator_id=${owner.gid}`);
    expect(await grantOf(owner.gid)).toEqual({ granted: result.switchedAtMs, used: null, slot: null });
    expect(await grantOf(after.gid)).toBeNull();
    // The normal spend still works (time and slot together, from none).
    const queued = await send(owner.token, queue(await owner.state(), { allocation: RESET, freeReset: true }));
    expect(queued).toMatchObject({ ok: true });
    const effective = queued.value!.effectiveSlotIndex as number;
    expect(await apply(owner.gid, effective)).toBe(true);
    const spent = await grantOf(owner.gid);
    expect(spent).toMatchObject({ slot: effective });
    // Spent: re-nulled (whole or in part) or re-spent, it raises; through the backend's own key too.
    await refused('re-null', sql`update public.attribute_resets set used_at_ms=null,used_slot=null where gladiator_id=${owner.gid}`);
    await refused('re-null the slot', sql`update public.attribute_resets set used_slot=null where gladiator_id=${owner.gid}`);
    await refused('re-spend', sql`update public.attribute_resets set used_at_ms=used_at_ms+1,used_slot=used_slot+1 where gladiator_id=${owner.gid}`);
    const backend = await admin.from('attribute_resets').update({ used_at_ms: null, used_slot: null }).eq('gladiator_id', owner.gid).select();
    expect(backend.error?.message).toBe('immutable attribute reset');
    expect(await grantOf(owner.gid)).toEqual(spent);
    expect((await owner.state()).attributeReset).toBe('used');
  });
});
