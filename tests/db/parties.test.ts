import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { admin, anonymous, resetIdentity, sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT, TTR } from '../fixtures/boundary.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { DungeonGroupingInput, DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import type { JobLease } from '../../supabase/functions/_shared/domain/types.ts';

type Fighter = Awaited<ReturnType<typeof fighter>>;
type Operation = { kind: string; operationId: string } & Record<string, unknown>;
type Reply = { ok: true; receiptId: string; value: { id: string; status: string } } | { ok: false; code: string };
type PartyRead = {
  slotIndex: number;
  party: { id: string; version: number; members: { inviteId: string; gladiatorId: string; status: string }[] } | null;
  invites: { id: string; partyId: string; version: number }[];
  friends: { gladiatorId: string }[];
  departure: { dungeonId: string; slotIndex: number; status: string; activityId?: string | null } | null;
};

const operation = (kind: string, fields: Record<string, unknown>): Operation => ({ kind, operationId: randomUUID(), ...fields });
const command = async (actor: Fighter, input: Operation): Promise<Reply> => {
  const { data, error } = await admin.rpc('dungeon_party_command', { actor_id: actor.id, operation_id: input.operationId, input });
  if (error?.code === 'CLCAP') return { ok: false, code: 'action-limit' };
  if (error) throw Error(`dungeon_party_command: ${error.message}`);
  return data;
};
const friendCommand = (actor: Fighter, input: Operation) => rpc<Reply>('friends_command', {
  actor_id: actor.id, operation_id: input.operationId, input,
});
const read = async (actor: Fighter) => {
  const result = await rpc<{ ok: true; value: PartyRead } | { ok: false; code: string }>('dungeon_parties_read', { actor_id: actor.id });
  if (!result.ok) throw Error(result.code);
  return result.value;
};

function success(reply: Reply, status?: string) {
  expect(reply).toMatchObject({ ok: true, receiptId: expect.any(String), value: { id: expect.any(String), ...(status ? { status } : {}) } });
  if (!reply.ok) throw Error(reply.code);
  return reply.value.id;
}

async function makeFriends(leader: Fighter, friend: Fighter) {
  const requestId = success(await friendCommand(leader, operation('send-friend-request', { targetGladiatorId: friend.gid })), 'pending');
  success(await friendCommand(friend, operation('respond-to-friend-request', { requestId, decision: 'accept' })), 'accepted');
}

const create = (slotIndex: number, target: Fighter) => operation('create-dungeon-party', {
  dungeonId: 'wolf-den', slotIndex, targetGladiatorId: target.gid,
});
const answer = (invite: PartyRead['invites'][number], decision: 'accept' | 'decline') => operation('answer-dungeon-party-invite', {
  inviteId: invite.id, expectedVersion: invite.version, decision,
});
const inviteFriend = (party: NonNullable<PartyRead['party']>, target: Fighter) => operation('invite-to-dungeon-party', {
  partyId: party.id, expectedVersion: party.version, targetGladiatorId: target.gid,
});
const partyAction = (kind: string, party: NonNullable<PartyRead['party']>) => operation(kind, {
  partyId: party.id, expectedVersion: party.version,
});
const commandIn = async (tx: TransactionSql, actor: Fighter, input: Operation): Promise<Reply> =>
  (await tx`select public.dungeon_party_command(${actor.id},${input.operationId},${tx.json(input as never)}) as reply`)[0].reply;
const rollbackOnly = new Error('rollback-only fixture');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw rollbackOnly; })
    .catch(error => { if (error !== rollbackOnly) throw error; });
}

async function replaceClock(tx: TransactionSql, expression: string) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
    set search_path='' as $$ select ${expression} $$`);
}

async function players(count: number) {
  const [{ current }] = await sql`select floor(extract(epoch from clock_timestamp())*1000/${SLOT})::int as current`;
  const owners = await Promise.all(Array.from({ length: count }, () => fighter({ firstSlot: current - 3 })));
  await sql`update public.gladiators set level=3 where id in ${sql(owners.map(owner => owner.gid))}`;
  return owners;
}

beforeEach(async () => {
  const [{ current }] = await sql`select floor(extract(epoch from clock_timestamp())*1000/${SLOT})::int as current`;
  await resetWorld(current);
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    await tx`update private.rules_versions set active=true where version='v2'`;
  });
});
afterAll(async () => {
  await resetIdentity();
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    await tx`update private.rules_versions set active=true where version='v1'`;
  });
  await sql.end();
});

describe('dated dungeon party commands', () => {
  it('requires an accepted friend, exposes only the recipient invite, and replays the committed operation', async () => {
    const [leader, friend, outsider] = await players(3);
    const { slotIndex } = await read(leader);
    const input = create(slotIndex, friend);
    expect(await command(leader, input)).toMatchObject({ ok: false, code: 'player-unavailable' });
    await makeFriends(leader, friend);
    const sent = create(slotIndex, friend);
    const first = await command(leader, sent);
    const firstId = success(first, 'pending');
    expect(await command(leader, sent)).toEqual(first);
    expect(success(await command(leader, create(slotIndex, friend)), 'pending')).toBe(firstId);
    expect((await read(leader)).party?.members).toMatchObject([{ gladiatorId: leader.gid, status: 'leader' }, { gladiatorId: friend.gid, status: 'pending' }]);
    const [invitation] = (await read(friend)).invites;
    expect(invitation).toMatchObject({ id: expect.any(String), partyId: expect.any(String) });
    expect((await read(outsider)).invites).toEqual([]);
    expect((await read(outsider)).party).toBeNull();
    expect(await command(outsider, answer(invitation, 'accept'))).toMatchObject({ ok: false });
    const repeatingBefore = await sql`select version,schedule from public.schedules where gladiator_id=${friend.gid}`;
    const joined = answer(invitation, 'accept');
    const accepted = await command(friend, joined);
    success(accepted, 'accepted');
    expect(await command(friend, joined)).toEqual(accepted);
    expect(await command(friend, { ...joined, decision: 'decline' })).toMatchObject({ ok: false, code: 'conflict' });
    expect((await read(friend)).party).toMatchObject({ id: invitation.partyId });
    expect(await sql`select version,schedule from public.schedules where gladiator_id=${friend.gid}`).toEqual(repeatingBefore);

    // The live party fixture is several slots behind. Schedule writes require catch-up, while a receipt can replay either way.
    const change = operation('edit-day-schedule', { expectedVersion: 1, day: { ...TTR, afternoon: { kind: 'rest' } } });
    const currentSlot = slotIndex - 1;
    await rollback(async tx => {
      await replaceClock(tx, `${currentSlot * SLOT + 1}::bigint`);
      const input = tx.json({ command: change, prepared: null } as never);
      const save = async () => (await tx`select public.edit_day_schedule(${friend.id},${change.operationId},${input}) as r`)[0].r;
      expect(await save()).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      expect(await tx`select receipt_id from public.operation_receipts where owner_id=${friend.id} and operation_id=${change.operationId}`)
        .toEqual([]);

      await tx`update public.gladiators set processed_slot_index=${currentSlot} where id=${friend.gid}`;
      const saved = await save();
      expect(saved).toMatchObject({ ok: true, value: { version: 2 } });
      expect(await tx`select version::int as version,schedule->'afternoon' as afternoon from public.schedules where gladiator_id=${friend.gid}`)
        .toEqual([{ version: 2, afternoon: { kind: 'rest' } }]);
      const [{ r }] = await tx`select public.dungeon_parties_read(${friend.id}) as r`;
      expect(r).toMatchObject({ ok: true, value: { party: { id: invitation.partyId } } });

      await tx`update public.gladiators set processed_slot_index=${currentSlot - 1} where id=${friend.gid}`;
      expect(await save()).toEqual(saved);
    });
  });

  it('validates the exact afternoon, dungeon level, and active participation before sending', async () => {
    const [leader, friend] = await players(2);
    await makeFriends(leader, friend);
    const { slotIndex } = await read(leader);
    for (const wrong of [slotIndex - 1, slotIndex + 3]) {
      expect(await command(leader, create(wrong, friend))).toMatchObject({ ok: false });
    }
    await sql`update public.gladiators set level=2 where id=${friend.gid}`;
    expect(await command(leader, create(slotIndex, friend))).toMatchObject({ ok: false });
    await sql`update public.gladiators set level=3 where id=${friend.gid}`;
    expect(await command(leader, { ...create(slotIndex, friend), dungeonId: 'troll-hall' })).toMatchObject({ ok: false });
    expect((await read(friend)).invites).toEqual([]);
    await sql`update public.gladiators set orientation_end_ms=${(slotIndex + 1) * SLOT} where id=${friend.gid}`;
    expect(await command(leader, create(slotIndex, friend))).toMatchObject({ ok: false });
  });

  it('enforces open seats and revisions through withdrawal, decline, leave, reinvitation and party cancellation', async () => {
    const [leader, first, second, third] = await players(4);
    for (const peer of [first, second, third]) await makeFriends(leader, peer);
    const { slotIndex } = await read(leader);
    success(await command(leader, create(slotIndex, first)), 'pending');
    const initial = (await read(leader)).party!;
    success(await command(leader, inviteFriend(initial, second)), 'pending');
    const full = (await read(leader)).party!;
    expect(await command(leader, inviteFriend(initial, third))).toMatchObject({ ok: false, code: 'conflict' });
    expect(await command(leader, inviteFriend(full, third))).toMatchObject({ ok: false });
    const [firstInvite] = (await read(first)).invites;
    success(await command(leader, operation('cancel-dungeon-party-invite', {
      partyId: full.id, inviteId: firstInvite.id, expectedVersion: full.version,
    })), 'closed');
    expect(await command(first, answer(firstInvite, 'accept'))).toMatchObject({ ok: false });
    const [secondInvite] = (await read(second)).invites;
    success(await command(second, answer(secondInvite, 'decline')), 'closed');
    expect((await read(second)).party).toBeNull();
    success(await command(leader, inviteFriend((await read(leader)).party!, third)), 'pending');
    const [thirdInvite] = (await read(third)).invites;
    success(await command(third, answer(thirdInvite, 'accept')), 'accepted');
    success(await command(third, partyAction('leave-dungeon-party', (await read(third)).party!)), 'closed');
    expect((await read(third)).party).toBeNull();
    success(await command(leader, inviteFriend((await read(leader)).party!, third)), 'pending');
    const [newInvite] = (await read(third)).invites;
    expect(newInvite.id).not.toBe(thirdInvite.id);
    success(await command(third, answer(newInvite, 'accept')), 'accepted');
    success(await command(leader, partyAction('cancel-dungeon-party', (await read(leader)).party!)), 'cancelled');
    expect((await read(third)).party).toBeNull();
    expect((await read(leader)).party).toBeNull();
  });

  it('serializes opposing accepts into exactly one dated seat', async () => {
    const [first, second, peer] = await players(3);
    await makeFriends(first, peer);
    await makeFriends(second, peer);
    const { slotIndex } = await read(peer);
    success(await command(first, create(slotIndex, peer)), 'pending');
    success(await command(second, create(slotIndex, peer)), 'pending');
    const { invites } = await read(peer);
    expect(invites).toHaveLength(2);
    const outcomes = await Promise.all(invites.map(invitation => command(peer, answer(invitation, 'accept'))));
    expect(outcomes.filter(result => result.ok)).toHaveLength(1);
    expect(outcomes.filter(result => !result.ok)).toEqual([{ ok: false, code: 'already-in-party' }]);
    expect(await sql`select party_id from private.dungeon_party_members where gladiator_id=${peer.gid} and status='accepted'`)
      .toEqual([{ party_id: (await read(peer)).party!.id }]);
  });

  it('serializes an accept against a cancellation at the same revision', async () => {
    const [leader, peer] = await players(2);
    await makeFriends(leader, peer);
    const { slotIndex } = await read(leader);
    success(await command(leader, create(slotIndex, peer)), 'pending');
    const [invitation] = (await read(peer)).invites;
    const party = (await read(leader)).party!;
    const [accepted, cancelled] = await Promise.all([
      command(peer, answer(invitation, 'accept')), command(leader, partyAction('cancel-dungeon-party', party)),
    ]);
    expect(Number(accepted.ok) + Number(cancelled.ok)).toBe(1);
    if (accepted.ok) {
      expect(cancelled).toMatchObject({ ok: false, code: 'conflict' });
      expect((await read(peer)).party?.id).toBe(party.id);
    } else {
      expect(accepted).toMatchObject({ ok: false, code: 'expired' });
      expect((await read(peer)).party).toBeNull();
    }
  });

  it('closes an unaccepted invite on removal, preserves recorded consent, and cancels on a block', async () => {
    const [leader, invited, accepted] = await players(3);
    await makeFriends(leader, invited);
    await makeFriends(leader, accepted);
    const { slotIndex } = await read(leader);
    success(await command(leader, create(slotIndex, invited)), 'pending');
    success(await command(leader, inviteFriend((await read(leader)).party!, accepted)), 'pending');
    const [toAccept] = (await read(accepted)).invites;
    success(await command(accepted, answer(toAccept, 'accept')), 'accepted');
    success(await friendCommand(leader, operation('remove-friend', { targetGladiatorId: invited.gid })));
    expect((await read(invited)).invites).toEqual([]);
    success(await friendCommand(leader, operation('remove-friend', { targetGladiatorId: accepted.gid })));
    expect((await read(accepted)).party?.id).toBe(toAccept.partyId);
    success(await friendCommand(accepted, operation('block-player', { targetGladiatorId: leader.gid })));
    expect((await read(accepted)).party).toBeNull();
    expect((await read(leader)).party).toBeNull();
    expect((await read(accepted)).departure).toMatchObject({ status: 'cancelled', slotIndex });
  });

  it('enforces six sends per game day and the shared action cap while preserving a retry', async () => {
    const [leader, ...friends] = await players(8);
    for (const peer of friends) await makeFriends(peer, leader);
    const { slotIndex } = await read(leader);
    const original = create(slotIndex, friends[0]);
    const receipt = await command(leader, original);
    success(receipt, 'pending');
    for (const [index, peer] of friends.slice(0, 6).entries()) {
      if (index > 0) success(await command(leader, inviteFriend((await read(leader)).party!, peer)), 'pending');
      const [invitation] = (await read(peer)).invites;
      success(await command(peer, answer(invitation, 'decline')), 'closed');
    }
    const current = (await read(leader)).party!;
    expect(await command(leader, inviteFriend(current, friends[6]))).toMatchObject({ ok: false, code: 'daily-limit' });
    await sql`update private.command_days set used=1000 where owner_id=${leader.id}`;
    expect(await command(leader, partyAction('cancel-dungeon-party', current))).toMatchObject({ ok: false, code: 'action-limit' });
    expect((await read(leader)).party).toEqual(current);
    expect(await command(leader, original)).toEqual(receipt);
  });

  it('bounds an invite inbox and frees a place when a recipient declines', async () => {
    const [peer, ...leaders] = await players(12);
    const { slotIndex } = await read(peer);
    for (const leader of leaders) await makeFriends(leader, peer);
    for (const leader of leaders.slice(0, 10)) success(await command(leader, create(slotIndex, peer)), 'pending');
    const overQuota = create(slotIndex, peer);
    expect(await command(leaders[10], overQuota)).toMatchObject({ ok: false, code: 'daily-limit' });
    const { invites } = await read(peer);
    expect(invites).toHaveLength(10);
    success(await command(peer, answer(invites[0], 'decline')), 'closed');
    success(await command(leaders[10], overQuota), 'pending');
    expect((await read(peer)).invites).toHaveLength(10);
  }, 30_000);

  it('expires at the exact cutoff even before the boundary publishes', async () => {
    const [leader, peer] = await players(2);
    await makeFriends(leader, peer);
    const { slotIndex } = await read(leader);
    const input = create(slotIndex, peer);
    const receipt = await command(leader, input);
    success(receipt, 'pending');
    const [invitation] = (await read(peer)).invites;
    await rollback(async tx => {
      await replaceClock(tx, `${slotIndex * SLOT}::bigint`);
      expect(await commandIn(tx, peer, answer(invitation, 'accept'))).toMatchObject({ ok: false, code: 'afternoon-started' });
      expect(await commandIn(tx, leader, input)).toEqual(receipt);
      const [{ reply }] = await tx`select public.dungeon_parties_read(${peer.id},${invitation.id}) as reply`;
      expect(reply).toMatchObject({ ok: false, code: 'expired' });
    });
  });

  it('rechecks the clock after waiting for the boundary slot guard', async () => {
    const [leader, peer] = await players(2);
    await makeFriends(leader, peer);
    const { slotIndex } = await read(leader);
    success(await command(leader, create(slotIndex, peer)), 'pending');
    const [invitation] = (await read(peer)).invites;
    let contender: Promise<void> | undefined;
    let verdict: Reply | undefined;
    let contenderPid = 0;
    const cutoff = slotIndex * SLOT;
    try {
      await sql.begin(async guard => {
        await guard`select private.lock_dungeon_party_slot(${slotIndex})`;
        contender = rollback(async tx => {
          contenderPid = (await tx`select pg_backend_pid() as pid`)[0].pid;
          const [{ now }] = await tx`select private.planning_now_ms()::float8 as now`;
          await replaceClock(tx, `floor(extract(epoch from clock_timestamp())*1000)::bigint + (${cutoff - now - 2500})`);
          verdict = await commandIn(tx, peer, answer(invitation, 'accept'));
        });
        for (let attempt = 0; attempt < 40; attempt++) {
          const [{ waiting }] = await guard`select exists(select 1 from pg_locks where pid=${contenderPid}
            and locktype='advisory' and not granted) as waiting`;
          if (waiting) break;
          if (attempt === 39) throw Error('The command did not wait for the slot guard');
          await delay(25);
        }
        await delay(2600);
      });
    } finally {
      await contender;
    }
    expect(verdict).toMatchObject({ ok: false, code: 'afternoon-started' });
    expect((await read(peer)).invites).toHaveLength(1);
  }, 10_000);

  it('denies generic client access to private party data and the service RPCs', async () => {
    const [actor] = await players(1);
    for (const client of [anonymous, actor.client]) {
      for (const table of ['dungeon_parties', 'dungeon_party_members']) {
        expect((await client.schema('private').from(table).select('*')).error?.code).toBe('PGRST106');
      }
      expect((await client.rpc('dungeon_parties_read', { actor_id: actor.id })).error?.code).toBe('42501');
      expect((await client.rpc('dungeon_party_command', { actor_id: actor.id, operation_id: randomUUID(), input: {} })).error?.code).toBe('42501');
    }
  });

  it('leaves party actions unavailable under legacy v1 rules', async () => {
    const [leader, peer] = await players(2);
    await makeFriends(leader, peer);
    const { slotIndex } = await read(leader);
    await rollback(async tx => {
      await tx`update private.rules_versions set active=false where active`;
      await tx`update private.rules_versions set active=true where version='v1'`;
      expect(await commandIn(tx, leader, create(slotIndex, peer))).toMatchObject({ ok: false, code: 'unavailable' });
      const [{ reply }] = await tx`select public.dungeon_parties_read(${leader.id}) as reply`;
      expect(reply).toMatchObject({ ok: false, code: 'unavailable' });
    });
  });
});

const HISTORICAL = 301;
const WOLF_DEN = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const restoreAudit = readFileSync(new URL('../../scripts/restore-invariants.sql', import.meta.url), 'utf8');

async function historicalFighter(options: { stamina?: number; auto?: boolean; level?: number } = {}) {
  const owner = await fighter({ firstSlot: HISTORICAL, stamina: options.stamina ?? 100,
    schedule: options.auto ? { ...TTR, afternoon: WOLF_DEN } : TTR });
  await sql`update public.gladiators set level=${options.level ?? 3} where id=${owner.gid}`;
  return owner;
}

async function historicalParty(accepted: Fighter[]) {
  const [leader] = accepted;
  const created = HISTORICAL * SLOT - 1000;
  const [{ id }] = await sql`insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,status,version,created_at_ms)
    values(${leader.gid},${leader.id},'wolf-den',${HISTORICAL},'open',1,${created}) returning id`;
  for (const member of accepted) {
    await sql`insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms,accepted_at_ms)
      values(${id},${member.gid},${member.id},${HISTORICAL},'accepted',${created},${created})`;
  }
  return id as string;
}

const finish = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });

describe('dated party at the dungeon boundary', () => {
  beforeEach(async () => {
    await sql`update private.coordinator set published_slot=${HISTORICAL - 1} where singleton`;
  });

  it('freezes the current repeating revision and commits eligible duo and trio rosters before debit', async () => {
    const leader = await historicalFighter();
    const friend = await historicalFighter();
    const poor = await historicalFighter({ stamina: 1 });
    const trio = [await historicalFighter(), await historicalFighter(), await historicalFighter()];
    const solo = await historicalFighter();
    const automatic = await historicalFighter({ auto: true });
    const inactive = await fighter({ firstSlot: HISTORICAL + 1 });
    const underLevel = await historicalFighter({ level: 2 });
    const bot = await historicalFighter({ level: 12 });
    await sql`insert into private.bots(member_key,team,gladiator_id,role,active)
      values('tullia','ludus-nimbus',${bot.gid},'guard',true)`;
    const id = await historicalParty([leader, friend, poor]);
    await historicalParty(trio);
    await historicalParty([solo, inactive, underLevel]);
    const nextDay = { ...TTR, afternoon: { kind: 'rest' } };
    await sql`update public.schedules set version=2,schedule=${sql.json(nextDay as never)} where gladiator_id=${leader.gid}`;
    await sql`insert into public.schedule_revisions(gladiator_id,version,phase,choice,received_at_ms,effective_slot_index)
      values(${leader.gid},2,'afternoon',${sql.json(nextDay.afternoon)},${HISTORICAL * SLOT - 500},${HISTORICAL})`;
    const token = await coordinatorLease();
    expect(await advance(HISTORICAL, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await completePreparations();
    expect(await advance(HISTORICAL, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });

    const frozen = (await sql`select a.id,a.gladiator_id,a.schedule_version::int as version,a.requested,a.resolved_kind,a.fallback,
      a.stamina_debit::int as debit,s.snapshot->>'dungeonPartyId' as party
      from public.activities a join private.activity_snapshots s on s.activity_id=a.id where a.slot_index=${HISTORICAL}`);
    const activity = (owner: Fighter) => frozen.find(row => row.gladiator_id === owner.gid)!;
    expect(activity(leader)).toMatchObject({ version: 2, requested: WOLF_DEN, resolved_kind: 'dungeon', party: id, debit: 40 });
    expect(activity(poor)).toMatchObject({ requested: WOLF_DEN, resolved_kind: 'rest', fallback: true, debit: 0 });
    expect(activity(underLevel)).toMatchObject({ requested: WOLF_DEN, resolved_kind: 'rest', fallback: true, debit: 0 });
    expect(activity(inactive)).toBeUndefined();
    expect(await sql`select schedule from public.schedules where gladiator_id=${leader.gid}`).toEqual([{ schedule: nextDay }]);
    const currentDeparture = async (tx: TransactionSql, owner: Fighter) => {
      const [{ reply }] = await tx`select public.dungeon_parties_read(${owner.id}) as reply`;
      return reply.value.departure;
    };
    await rollback(async tx => {
      await replaceClock(tx, `${HISTORICAL * SLOT + 1}::bigint`);
      expect(await currentDeparture(tx, leader)).toMatchObject({ status: 'preparing', slotIndex: HISTORICAL });
    });
    const [job] = await claim('pair');
    const input = job.snapshot as DungeonGroupingInput;
    const pinned = input.pinnedParties!;
    expect(pinned).toMatchObject({ version: 1, groups: expect.arrayContaining([
      { activityIds: [activity(leader).id, activity(friend).id].sort(), leaderActivityId: activity(leader).id },
      { activityIds: trio.map(member => activity(member).id).sort(), leaderActivityId: activity(trio[0]).id },
    ]) });
    expect(pinned.groups).toHaveLength(2);
    expect(input.bots).toMatchObject([{ gladiatorId: bot.gid }]);
    const proposed = await DEFAULT_EXECUTORS.v2.pair!(job) as DungeonGroupingResult;
    const duo = proposed.runs.find(run => run.seats.some(seat => seat.kind === 'human' && seat.activityId === activity(leader).id))!;
    const auto = proposed.runs.find(run => run.seats.some(seat => seat.kind === 'human' && seat.activityId === activity(automatic).id))!;
    expect(duo.seats).toMatchObject([{ kind: 'human', activityId: activity(leader).id }, { kind: 'human', activityId: activity(friend).id }, { kind: 'hireling' }]);
    expect(auto.seats).toMatchObject([{ kind: 'human' }, { kind: 'human' }, { kind: 'bot', gladiatorId: bot.gid }]);
    const split = proposed.runs.map(run => run === duo
      ? { ...run, seats: [duo.seats[0], { ...auto.seats[1], seat: 1 }, duo.seats[2]] }
      : run === auto ? { ...run, seats: [auto.seats[0], { ...duo.seats[1], seat: 1 }, auto.seats[2]] }
        : run);
    expect(await finish(job, { runs: split })).toMatchObject({ ok: false, code: 'invalid' });
    const intruder = proposed.runs.map(run => run === duo
      ? { ...run, seats: [...duo.seats.slice(0, 2), { ...auto.seats[0], seat: 2 }] }
      : run === auto ? { ...run, seats: [{ ...auto.seats[1], seat: 0 }, { ...auto.seats[2], seat: 1 }, duo.seats[2]] } : run);
    expect(await finish(job, { runs: intruder })).toMatchObject({ ok: false, code: 'invalid' });
    const botInDuo = proposed.runs.map(run => run === duo ? { ...run, seats: [...duo.seats.slice(0, 2), auto.seats[2]] }
      : run === auto ? { ...run, seats: [...auto.seats.slice(0, 2), duo.seats[2]] } : run);
    expect(await finish(job, { runs: botInDuo })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await sql`select 1 from private.dungeon_runs`).toHaveLength(0);
    expect(await finish(job, proposed)).toMatchObject({ ok: true });
    expect(await advance(HISTORICAL, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await advance(HISTORICAL, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select run_id from private.dungeon_run_members where activity_id in (${activity(leader).id},${activity(friend).id})`)
      .toEqual([{ run_id: duo.runId }, { run_id: duo.runId }]);
    expect(await sql`select count(*)::int as debited from public.activities where slot_index=${HISTORICAL} and debited`).toEqual([{ debited: 10 }]);
    await rollback(async tx => {
      await replaceClock(tx, `${HISTORICAL * SLOT + 1}::bigint`);
      expect(await currentDeparture(tx, leader)).toMatchObject({ status: 'entering', activityId: activity(leader).id });
      expect(await currentDeparture(tx, solo)).toMatchObject({ status: 'regrouped', activityId: activity(solo).id });
      expect(await currentDeparture(tx, poor)).toMatchObject({ status: 'rest', activityId: null });
    });
  });

  it('does not add a party rule-version holder and checks consent in the restore audit', async () => {
    const [leader, peer] = [await historicalFighter(), await historicalFighter()];
    const id = await historicalParty([leader, peer]);
    const audit = async (tx: TransactionSql) => {
      const [{ restore_check }] = await tx.unsafe(restoreAudit);
      return JSON.parse(restore_check).invariants.dungeonPartiesConsistent;
    };
    await rollback(async tx => {
      expect(await audit(tx)).toEqual({ ok: true, violations: 0 });
      await tx`delete from private.dungeon_party_members where party_id=${id} and gladiator_id=${leader.gid}`;
      expect(await audit(tx)).toMatchObject({ ok: false });
    });
    expect(await sql`select table_name from information_schema.columns where table_schema='private'
      and table_name in ('dungeon_parties','dungeon_party_members') and column_name='rules_version'`).toEqual([]);
  });

  it('keeps consent through a coordinator backlog and ages out the old party after publication', async () => {
    const [leader, peer] = [await historicalFighter(), await historicalFighter()];
    const id = await historicalParty([leader, peer]);
    await rollback(async tx => {
      await tx`select private.prune_friend_social()`;
      expect(await tx`select id from private.dungeon_parties where id=${id}`).toEqual([{ id }]);
      await tx`update private.coordinator set published_slot=${HISTORICAL} where singleton`;
      await tx`select private.prune_friend_social()`;
      expect(await tx`select id from private.dungeon_parties where id=${id}`).toEqual([]);
      expect(await tx`select id from private.dungeon_party_members where party_id=${id}`).toEqual([]);
    });
  });
});
