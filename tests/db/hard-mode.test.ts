import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT } from '../fixtures/boundary.ts';
import { sql } from '../fixtures/db.ts';
import type { DeepCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { HardModeReadResult } from '../../supabase/functions/_shared/contracts/hard-mode.ts';

type Owner = Awaited<ReturnType<typeof fighter>>;
const REST = { kind: 'rest' } as const;
const WOLF = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const SILTGATE = { kind: 'dungeon', dungeonId: 'siltgate-cistern' } as const;
const unlock = (owner: Owner, content: string) =>
  sql`insert into private.hard_mode_unlocks(gladiator_id,content_key) values(${owner.gid},${content})`;

async function activate(slot = 1) {
  await sql.begin(async q => {
    await q`insert into private.rules_versions(version,active) values('v4',false) on conflict do nothing`;
    await q`update private.rules_versions set active=false where active`;
    await q`update private.rules_versions set active=true where version='v4'`;
    await q`update private.coordinator set pve_roles_from_slot=${slot} where singleton`;
  });
}

async function adventurer(level: number, firstSlot?: number, afternoon: unknown = REST) {
  const owner = await fighter({ firstSlot, stamina: 100, schedule: { morning: REST, afternoon, evening: REST } });
  await sql`update public.gladiators set level=${level} where id=${owner.gid}`;
  return owner;
}

async function priorAfternoon() {
  const [{ current }] = await sql`select (private.planning_now_ms()/${SLOT})::int as current`;
  return current - ((current - 1) % 3) - 3;
}

async function postDeep(q: typeof sql | TransactionSql, owner: Owner, input: DeepCommand) {
  const [{ result }] = await q`select public.deep_command(${owner.id},${input.operationId},${q.json(input)}) as result`;
  return result;
}

async function drain(target: number, token: string, owner: Owner) {
  const row = async () => (await sql`select id,status,receipt_id,summary from public.activities
    where gladiator_id=${owner.gid} and slot_index=${target}`)[0];
  let activity = await row();
  for (let wave = 0; wave < 16 && activity.status !== 'completed'; wave++) {
    expect(await settleDue(target, token)).toMatchObject({ failed: 0, conflicts: 0, unrecorded: 0 });
    activity = await row();
  }
  expect(activity).toMatchObject({ status: 'completed', receipt_id: expect.any(String) });
  return activity;
}

beforeEach(() => resetWorld(null));
afterEach(async () => {
  await sql`update private.coordinator set pve_roles_from_slot=null where singleton`;
});
afterAll(async () => {
  await resetWorld(null);
  await sql.end();
});

describe('Hard admission and settlement (SQL51)', () => {
  it('requires that owner’s unlock, keeps booking receipts, and shares the Normal attempt', async () => {
    const owner = await adventurer(30);
    const peer = await adventurer(30);
    await activate();
    const [{ slot }] = await sql`select private.schedule_effective_slot('afternoon',private.planning_now_ms())::int as slot`;
    const plan: DeepCommand = { kind: 'plan-deep', operationId: randomUUID(), slotIndex: slot, depth: 15, difficulty: 'hard' };
    expect(await postDeep(sql, owner, plan)).toMatchObject({ ok: false, code: 'unavailable' });
    await unlock(peer, '15');
    expect(await postDeep(sql, owner, plan)).toMatchObject({ ok: false, code: 'unavailable' });
    await unlock(owner, '15');
    const rollback = new Error('rollback Hard booking fixture');
    await expect(sql.begin(async q => {
      await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
        set search_path='' as 'select ${slot * SLOT - 1}::bigint'`);
      await q`set local role service_role`;
      const saved = await postDeep(q, owner, plan);
      expect(saved).toMatchObject({ ok: true, value: { depth: 15, difficulty: 'hard', version: 1, status: 'planned' } });
      const [{ deep }] = await q`select public.deep_read(${owner.id}) as deep`;
      expect(deep).toMatchObject({ ok: true, value: { attemptUsed: false, booking: { difficulty: 'hard' } } });
      const undo = await postDeep(q, owner, { kind: 'cancel-deep', operationId: randomUUID(), slotIndex: slot, expectedVersion: 1 });
      expect(undo).toMatchObject({ ok: true, value: { status: 'cancelled', difficulty: 'hard' } });
      expect(await postDeep(q, owner, plan)).toEqual(saved);
      const [state] = await q`select public.hard_mode_read(${owner.id}) as result`;
      expect(state.result).toEqual({ ok: true, value: { unlockedDepths: [15], unlockedDungeons: [], dungeonBonusWeekStartMs: null } });
      throw rollback;
    })).rejects.toBe(rollback);
    await sql`insert into private.deep_attempts(owner_id,gladiator_id,slot_index,week_start_ms,depth,started_at_ms)
      values(${owner.id},${owner.gid},${slot},private.pve30_week_start(${slot}),20,${slot * SLOT})`;
    expect(await postDeep(sql, owner, { ...plan, operationId: randomUUID() })).toMatchObject({ ok: false, code: 'daily-limit' });
    expect(await postDeep(sql, owner, { ...plan, operationId: randomUUID(), difficulty: undefined }))
      .toMatchObject({ ok: false, code: 'daily-limit' });
  });

  it('freezes an admitted Hard Deep booking through settlement and privately rests a locked one', async () => {
    const slot = await priorAfternoon();
    await resetWorld(slot - 1);
    const ready = await adventurer(15, slot);
    const locked = await adventurer(15, slot);
    await activate(slot);
    await unlock(ready, '15');
    for (const owner of [ready, locked]) await sql`insert into private.deep_bookings(
        owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms,difficulty)
      values(${owner.id},${owner.gid},${slot},private.pve30_week_start(${slot}),15,${slot * SLOT - 1},'hard')`;
    const token = await coordinatorLease();
    expect(await runBoundary(slot, token)).toMatchObject({ status: 'complete' });
    const [{ snapshot }] = await sql`select s.snapshot from private.activity_snapshots s
      join public.activities a on a.id=s.activity_id where a.gladiator_id=${ready.gid} and a.slot_index=${slot}`;
    expect(snapshot).toMatchObject({ choice: { kind: 'deep', depth: 15, difficulty: 'hard' }, hardModeEligible: true });
    expect(await locked.state()).toMatchObject({ currentActivity: { kind: 'rest', restReason: 'hard-locked' } });
    expect((await sql`select actor from public.world_actors where gladiator_id=${locked.gid}`)[0].actor)
      .not.toHaveProperty('restReason');
    expect(await sql`select owner_id from private.deep_attempts where slot_index=${slot}`).toEqual([{ owner_id: ready.id }]);
    const settled = await drain(slot, token, ready);
    expect(settled.summary).toMatchObject({ resolvedKind: 'deep', deep: { depth: 15, difficulty: 'hard' } });
    const [recent] = await sql`select summary from public.recent_results where activity_id=${settled.id}`;
    expect(recent.summary).toMatchObject({ deep: { depth: 15, difficulty: 'hard' } });
    expect(await sql`select status from private.deep_bookings where owner_id=${locked.id}`).toEqual([{ status: 'rested' }]);
  });

  it('separates Standard by difficulty and falls a lone Hard Party challenge back within Hard', async () => {
    const slot = await priorAfternoon();
    await resetWorld(slot - 1);
    const normal = await adventurer(17, slot, SILTGATE);
    const challenge = await adventurer(17, slot, { ...SILTGATE, dungeonMode: 'challenge', difficulty: 'hard' });
    await activate(slot);
    await unlock(challenge, SILTGATE.dungeonId);
    const token = await coordinatorLease();
    expect(await runBoundary(slot, token)).toMatchObject({ status: 'complete' });
    const groups = await sql`select r.run_id,r.assignment,r.dungeon_mode,m.activity_id,a.gladiator_id,a.dungeon_challenge_fallback
      from private.dungeon_runs r join private.dungeon_run_members m using(run_id)
      join public.activities a on a.id=m.activity_id where r.slot_index=${slot} order by r.run_id`;
    expect(groups).toMatchObject([
      { run_id: `dungeon:${slot}:siltgate-cistern:1`, gladiator_id: normal.gid, dungeon_mode: 'standard', dungeon_challenge_fallback: false },
      { run_id: `dungeon:${slot}:siltgate-cistern:hard:1`, gladiator_id: challenge.gid, dungeon_mode: 'standard',
        dungeon_challenge_fallback: true, assignment: { difficulty: 'hard' } },
    ]);
    expect(groups[0].assignment).not.toHaveProperty('difficulty');
    const first = await drain(slot, token, challenge);
    const ordinary = await drain(slot, token, normal);
    expect(first.summary.dungeon).toMatchObject({ difficulty: 'hard', dungeonMode: 'standard', challengeFallback: true });
    expect(ordinary.summary.dungeon).not.toHaveProperty('difficulty');
    const [{ lease_token }] = await sql`select lease_token from private.jobs where activity_id=${first.id} and kind='settlement'`;
    expect(await rpc('settle_activity', { activity_id: first.id, lease_token })).toMatchObject({
      ok: true, receiptId: first.receipt_id, newGrants: 0, replayed: true,
    });
  });

  it('freezes the difficulty accepted by each dated party member', async () => {
    const [{ now, slot }] = await sql`select (private.planning_now_ms()/${SLOT})::int as now,
      private.schedule_effective_slot('afternoon',private.planning_now_ms())::int as slot`;
    const leader = await adventurer(17, now - 3);
    const friend = await adventurer(17, now - 3);
    await activate();
    await unlock(leader, SILTGATE.dungeonId);
    const send = async (endpoint: string, owner: Owner, kind: string, fields: Record<string, unknown>) => {
      const operationId = randomUUID();
      return rpc<{ ok: boolean; value: { id: string } }>(endpoint, {
        actor_id: owner.id, operation_id: operationId, input: { kind, operationId, ...fields },
      });
    };
    const request = await send('friends_command', leader, 'send-friend-request', { targetGladiatorId: friend.gid });
    expect(request).toMatchObject({ ok: true });
    expect(await send('friends_command', friend, 'respond-to-friend-request', { requestId: request.value.id, decision: 'accept' }))
      .toMatchObject({ ok: true });
    const invited = await send('dungeon_party_command', leader, 'create-dungeon-party', {
      slotIndex: slot, dungeonId: SILTGATE.dungeonId, dungeonMode: 'challenge', difficulty: 'hard', targetGladiatorId: friend.gid,
    });
    expect(invited).toMatchObject({ ok: true, value: { difficulty: 'hard', status: 'pending' } });
    const { value: { invites: [invite] } } = await rpc<{ value: { invites: { id: string; version: number }[] } }>('dungeon_parties_read', {
      actor_id: friend.id,
    });
    expect(invite).toMatchObject({ difficulty: 'hard', dungeonMode: 'challenge' });
    const accept = () => send('dungeon_party_command', friend, 'answer-dungeon-party-invite', {
      inviteId: invite.id, expectedVersion: invite.version, decision: 'accept',
    });
    expect(await accept()).toMatchObject({ ok: false, code: 'unavailable' });
    await unlock(friend, SILTGATE.dungeonId);
    expect(await accept()).toMatchObject({ ok: true, value: { difficulty: 'hard', status: 'accepted' } });
  });

  it('requires a Normal boss win and allows Hard unlock and bonus reads only through service role', async () => {
    const owner = await adventurer(12);
    const peer = await adventurer(12);
    await activate();
    const victory = { result: 'victory', success: true, dungeon: { id: WOLF.dungeonId, terminalFight: 4, partyWon: true } };
    const loss = { ...victory, success: false, result: 'defeat' };
    const hard = { ...victory, dungeon: { ...victory.dungeon, difficulty: 'hard' } };
    const [{ normal_key, loss_key, hard_key }] = await sql`select
      private.hard_mode_content_key('dungeon',${sql.json(victory)}) as normal_key,
      private.hard_mode_content_key('dungeon',${sql.json(loss)}) as loss_key,
      private.hard_mode_content_key('dungeon',${sql.json(hard)}) as hard_key`;
    expect({ normal_key, loss_key, hard_key }).toEqual({ normal_key: WOLF.dungeonId, loss_key: null, hard_key: null });
    await unlock(owner, WOLF.dungeonId);
    expect(await rpc<HardModeReadResult>('hard_mode_read', { actor_id: peer.id })).toEqual({
      ok: true, value: { unlockedDepths: [], unlockedDungeons: [], dungeonBonusWeekStartMs: null },
    });
    expect((await peer.client.rpc('hard_mode_read', { actor_id: owner.id })).error).not.toBeNull();
    expect((await owner.client.rpc('hard_mode_read', { actor_id: owner.id })).error).not.toBeNull();
  });

  it('caps the full Hard bonus across sites and uses the scheduled week when a catch-up result settles', async () => {
    const owner = await adventurer(17);
    const peer = await adventurer(17);
    const slot = Date.UTC(2026, 10, 30) / SLOT;
    const loot = [
      { catalogId: 'salvage', catalogVersion: 'v1', origin: 'expedition', quantity: 18 },
      { catalogId: 'canal-pike:17:common', catalogVersion: 'v2', origin: 'expedition', quantity: 1 },
    ];
    const better = [loot[0], { ...loot[1], catalogId: 'canal-pike:17:rare' }];
    const ordinary = { loot, xp: 1195, money: 120 };
    const outcome = { success: true, overLevel: false, hardLoot: better, rewards: ordinary };
    await sql.begin(async q => {
      await q`set local role service_role`;
      const [{ good, equal_roll, forfeit, forged, missing }] = await q`select
        private.hard_mode_dungeon_loot_valid(${q.json(outcome)},'"hard"') as good,
        private.hard_mode_dungeon_loot_valid(${q.json({ ...outcome, hardLoot: loot })},'"hard"') as equal_roll,
        private.hard_mode_dungeon_loot_valid(${q.json({ ...outcome, overLevel: true })},'"hard"') as forfeit,
        private.hard_mode_dungeon_loot_valid(${q.json({ ...outcome, hardLoot: [loot[0], { ...better[1], quantity: 2 }] })},'"hard"') as forged,
        private.hard_mode_dungeon_loot_valid(${q.json({ success: true, overLevel: false, rewards: ordinary })},'"hard"') as missing`;
      expect({ good, equal_roll, forfeit, forged, missing }).toEqual({ good: true, equal_roll: true, forfeit: false, forged: false, missing: false });
      const selected = async (player: Owner, at: number) =>
        (await q`select private.hard_mode_dungeon_rewards(${player.id},${at},${q.json(outcome)}) as rewards`)[0].rewards;
      expect(await selected(owner, slot - 2)).toEqual({ ...ordinary, loot: better });
      for (const at of [slot - 2, slot - 5]) await q`insert into private.hard_mode_dungeon_claims(owner_id,week_start_ms)
        values(${owner.id},private.pve30_week_start(${at})) on conflict do nothing`;
      expect(await q`select 1 from private.hard_mode_dungeon_claims where owner_id=${owner.id}`).toHaveLength(1);
      expect(await selected(owner, slot - 5)).toEqual(ordinary);
      expect(await selected(owner, slot + 1)).toEqual({ ...ordinary, loot: better });
      expect(await selected(peer, slot - 2)).toEqual({ ...ordinary, loot: better });
    });
  });
});
