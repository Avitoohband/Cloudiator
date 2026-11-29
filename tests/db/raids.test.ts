import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import type { TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cells } from '../../scripts/balance/raids-sim.ts';
import { planRaidSegment, type RaidSegmentInput } from '../../supabase/functions/_shared/domain/raids.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { anonymous, sql } from '../fixtures/db.ts';
import { advance, claim, coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT } from '../fixtures/boundary.ts';

const TARGET = 301;
const CUTOFF = TARGET * SLOT;
const REST = { kind: 'rest' } as const;
const RAID = 'ironwake-redoubt';
const AERIE = 'cinder-aerie';
const QUEST = 'save-prince-tavin';
type Owner = Awaited<ReturnType<typeof fighter>>;
type Query = typeof sql | TransactionSql;
type Operation = { operationId: string; kind: string } & Record<string, unknown>;
type Reply = { ok: true; receiptId?: string; value: Record<string, unknown> }
  | { ok: false; code: string; retryAfterMs?: number };
type PartyRead = { ok: true; value: {
  party: { id: string; version: number; dungeonId: string; dungeonMode?: string } | null;
  invites: { id: string; version: number; dungeonId: string; dungeonMode?: string }[];
  departure: { status: string; slotIndex: number } | null;
} };

const operation = (kind: string, fields: Record<string, unknown> = {}): Operation => ({ kind, operationId: randomUUID(), ...fields });
const plan = (slotIndex = TARGET) => operation('plan-solo-raid', { slotIndex });
const command = async (q: Query, owner: Owner, input: Operation): Promise<Reply> =>
  (await q`select public.raids_command(${owner.id},${input.operationId},${q.json(input as never)}) as reply`)[0].reply;
const partyCommand = async (q: Query, owner: Owner, input: Operation): Promise<Reply> =>
  (await q`select public.dungeon_party_command(${owner.id},${input.operationId},${q.json(input as never)}) as reply`)[0].reply;
const friendCommand = async (q: Query, owner: Owner, input: Operation): Promise<Reply> =>
  (await q`select public.friends_command(${owner.id},${input.operationId},${q.json(input as never)}) as reply`)[0].reply;
const readParty = async (q: Query, owner: Owner): Promise<PartyRead['value']> =>
  (await q`select public.dungeon_parties_read(${owner.id}) as reply`)[0].reply.value;
const claims = (q: Query, owner: Owner) => q`select slot_index::int as slot from private.raid_slot_claims
  where gladiator_id=${owner.gid} order by slot_index`;

function accepted(reply: Reply) {
  expect(reply).toMatchObject({ ok: true });
  if (!reply.ok) throw new Error(reply.code);
  return reply.value;
}

async function makeFriends(q: Query, leader: Owner, peer: Owner) {
  const asked = accepted(await friendCommand(q, leader, operation('send-friend-request', { targetGladiatorId: peer.gid })));
  accepted(await friendCommand(q, peer, operation('respond-to-friend-request', { requestId: asked.id, decision: 'accept' })));
}

async function player(level = 30, stamina = 100) {
  const owner = await fighter({ firstSlot: TARGET, stamina, schedule: { morning: REST, afternoon: REST, evening: REST } });
  await sql`update public.gladiators set level=${level} where id=${owner.gid}`;
  return owner;
}

/** Use the same clock in the fixture and its commands, then restore the exact installed definition. */
async function withPlanningClock<T>(q: Query, time: number, run: () => Promise<T>): Promise<T> {
  const [{ definition }] = await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`;
  try {
    await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile
      security invoker set search_path='' as 'select ${time}::bigint'`);
    return await run();
  } finally {
    await q.unsafe(definition);
    expect((await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition).toBe(definition);
  }
}

function at<T>(time: number, run: (q: TransactionSql) => Promise<T>): Promise<T> {
  return sql.begin(q => withPlanningClock(q, time, () => run(q))) as Promise<T>;
}

beforeEach(async () => {
  await resetWorld(TARGET - 1);
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`insert into private.rules_versions(version,active) values('v4',true) on conflict(version) do update set active=true`;
    await q`update private.coordinator set raids_from_slot=${TARGET},pve_roles_from_slot=${TARGET},dungeon_targeting_from_slot=${TARGET} where singleton`;
    await q`set constraints all immediate`;
  });
});

afterEach(async () => {
  await sql`update private.coordinator set raids_from_slot=null,pve_roles_from_slot=null,dungeon_targeting_from_slot=null where singleton`;
});

afterAll(async () => { await resetWorld(null); await sql.end(); });

describe('Raids booking and privacy', () => {
  it('claims both slots atomically, preserves repeating choices, and releases both on cancellation', async () => {
    const owner = await player(27);
    const old = await sql`select schedule,version from public.schedules where gladiator_id=${owner.gid}`;
    await at(CUTOFF - 1, async q => {
      const create = plan();
      const booked = await command(q, owner, create);
      const value = accepted(booked);
      expect(value).toMatchObject({ slotIndex: TARGET, status: 'planned', version: 1 });
      expect(await claims(q, owner)).toEqual([{ slot: TARGET }, { slot: TARGET + 1 }]);
      expect(await command(q, owner, create)).toEqual(booked);
      expect(await command(q, owner, { ...create, slotIndex: TARGET + 3 })).toEqual({ ok: false, code: 'conflict' });
      const cancel = operation('cancel-raid', { slotIndex: TARGET, expectedVersion: value.version });
      const cancelled = await command(q, owner, cancel);
      expect(accepted(cancelled)).toMatchObject({ slotIndex: TARGET, status: 'cancelled' });
      expect(await command(q, owner, cancel)).toEqual(cancelled);
      expect(await claims(q, owner)).toEqual([]);
    });
    expect(await sql`select schedule,version from public.schedules where gladiator_id=${owner.gid}`).toEqual(old);
    expect(await sql`select count(*)::int as count from private.raid_weeks`).toEqual([{ count: 0 }]);
  });

  it('rejects an ineligible level or wrong afternoon, and replays only a committed receipt after cutoff', async () => {
    const low = await player(26);
    const owner = await player(27);
    const input = plan();
    const saved = await at(CUTOFF - 1, async q => {
      expect(await command(q, low, plan())).toEqual({ ok: false, code: 'level-required' });
      expect(await command(q, owner, plan(TARGET + 3))).toMatchObject({ ok: false });
      expect(await claims(q, low)).toEqual([]);
      const reply = await command(q, owner, input);
      accepted(reply);
      return reply;
    });
    await at(CUTOFF, async q => {
      expect(await command(q, owner, input)).toEqual(saved);
      expect(await command(q, owner, plan())).toEqual({ ok: false, code: 'afternoon-started' });
      expect(await claims(q, owner)).toEqual([{ slot: TARGET }, { slot: TARGET + 1 }]);
    });
  });

  it('uses existing accepted Friends and exact invite revisions, with only the owner seeing claims', async () => {
    const leader = await player(27), peer = await player(27), outsider = await player(30);
    await at(CUTOFF - 1, async q => {
      const invite = () => operation('create-dungeon-party', { dungeonId: RAID, slotIndex: TARGET, targetGladiatorId: peer.gid });
      expect(await partyCommand(q, leader, invite())).toMatchObject({ ok: false, code: 'player-unavailable' });
      await makeFriends(q, leader, peer);
      accepted(await partyCommand(q, leader, invite()));
      const [notice] = (await readParty(q, peer)).invites;
      expect(notice).toMatchObject({ dungeonId: RAID, version: 1 });
      expect((await readParty(q, outsider)).invites).toEqual([]);
      expect(await claims(q, peer)).toEqual([]);
      const answer = () => operation('answer-dungeon-party-invite', { inviteId: notice.id, expectedVersion: notice.version, decision: 'accept' });
      expect(await partyCommand(q, outsider, answer())).toMatchObject({ ok: false });
      accepted(await partyCommand(q, peer, answer()));
      expect(await claims(q, leader)).toEqual([{ slot: TARGET }, { slot: TARGET + 1 }]);
      expect(await claims(q, peer)).toEqual([{ slot: TARGET }, { slot: TARGET + 1 }]);
      expect(await claims(q, outsider)).toEqual([]);
      accepted(await friendCommand(q, peer, operation('block-player', { targetGladiatorId: leader.gid })));
      expect(await claims(q, leader)).toEqual([]);
      expect(await claims(q, peer)).toEqual([]);
    });
  });

  it('serializes a same-slot solo booking and a party creation for one account', async () => {
    const owner = await player(27), peer = await player(27);
    // Commit the clock override so both concurrent commands see it on separate connections.
    const replies = await withPlanningClock(sql, CUTOFF - 1, async () => {
      await makeFriends(sql, owner, peer);
      return (await Promise.allSettled([
        command(sql, owner, plan()),
        partyCommand(sql, owner, operation('create-dungeon-party', { dungeonId: RAID, slotIndex: TARGET, targetGladiatorId: peer.gid })),
      ])).map(reply => {
        if (reply.status === 'rejected') throw reply.reason;
        return reply.value;
      });
    });
    expect(replies.filter(reply => reply.ok)).toHaveLength(1);
    expect(replies.filter(reply => !reply.ok)).toEqual([{ ok: false, code: 'already-in-party' }]);
    expect(await claims(sql, owner)).toEqual([{ slot: TARGET }, { slot: TARGET + 1 }]);
    expect(await sql`select count(*)::int as count from private.raid_bookings where owner_id=${owner.id} and slot_index=${TARGET}`)
      .toEqual([{ count: 1 }]);
  });

  it('exposes neither the owner listing nor run lookup directly through client roles', async () => {
    const owner = await player();
    const other = await player();
    for (const client of [anonymous, owner.client, other.client]) {
      expect((await client.rpc('raids_read', { actor_id: owner.id })).error?.code).toBe('42501');
      expect((await client.rpc('raid_run_read', { actor_id: owner.id, activity_id: randomUUID() })).error?.code).toBe('42501');
      const input = plan();
      expect((await client.rpc('raids_command', { actor_id: owner.id, operation_id: input.operationId, input })).error?.code).toBe('42501');
    }
  });
});

describe('Raid departures and quest gates', () => {
  it('keeps the seed independent of revealed raid identifiers and freezes it across retries', async () => {
    const owner = await player(27), stranger = await player();
    await at(CUTOFF - 1, async q => { accepted(await command(q, owner, plan())); });
    expect(await runBoundary(TARGET)).toMatchObject({ status: 'complete' });
    const [{ id, seed, activityId }] = await sql`select r.id,r.seed,m.afternoon_activity_id as "activityId"
      from private.raid_runs r join private.raid_run_members m on m.run_id=r.id where m.gladiator_id=${owner.gid}`;
    await at(CUTOFF, async q => {
      const [{ reply }] = await q`select public.raid_run_read(${owner.id},${activityId}) as reply`;
      const live = accepted(reply);
      expect(live).toMatchObject({ runId: id, stage: 'active' });
      expect(live).not.toHaveProperty('seed');
      const oldSeed = createHash('sha256').update(`raid:${live.runId}`).digest('hex');
      expect(seed === oldSeed).toBe(false);
      const [other] = await q`select public.raid_run_read(${stranger.id},${activityId}) as reply`;
      expect(other.reply).toEqual({ ok: false, code: 'not-found' });
    });
    const take = async () => {
      const job = (await claim('simulation')).find(candidate => candidate.activityId === activityId);
      if (!job) throw Error('The frozen raid job was not claimable');
      return job;
    };
    const first = await take();
    expect(first.seed === seed && (first.snapshot as RaidSegmentInput).seed === seed).toBe(true);
    await sql`update private.jobs set lease_until_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint-1 where id=${first.id}`;
    const retry = await take();
    expect(retry.id).toEqual(first.id);
    expect(retry.token).not.toEqual(first.token);
    expect(retry.seed === first.seed).toBe(true);
    expect(planRaidSegment(retry.snapshot as RaidSegmentInput, retry.seed, RULES_V4))
      .toEqual(planRaidSegment(first.snapshot as RaidSegmentInput, first.seed, RULES_V4));
  });

  it('publishes a solo afternoon, debits 60 once, and waits for its checkpoint before continuing the evening', async () => {
    const owner = await player(27);
    const rotated = [{ morning: REST, afternoon: { kind: 'training' }, evening: REST },
      { morning: REST, afternoon: REST, evening: REST }, { morning: REST, afternoon: REST, evening: REST }];
    const pin = { evening: { choice: { kind: 'arena' }, version: 2 } };
    await at(CUTOFF - 1, async q => {
      await q`update private.coordinator set rotations_from_slot=${TARGET - 1} where singleton`;
      await q`insert into private.schedule_rotations(gladiator_id,version,active_days,active_anchor,active_version,changes_day,changes_used)
        values(${owner.gid},2,${q.json(rotated)},${Math.floor(TARGET / 3)},1,${Math.floor(TARGET / 3)},2)`;
      await q`insert into private.schedule_day_overrides(gladiator_id,game_day_index,pins)
        values(${owner.gid},${Math.floor(TARGET / 3)},${q.json(pin)})`;
      accepted(await command(q, owner, plan()));
    });
    const token = await coordinatorLease();
    try {
      expect(await runBoundary(TARGET, token)).toMatchObject({ status: 'complete' });
      const [{ activityId, cost, resolved, origin }] = await sql`select a.id as "activityId",a.stamina_debit::int as cost,
        a.resolved_kind as resolved,s.plan_origin as origin from public.activities a join private.activity_snapshots s on s.activity_id=a.id
        where a.gladiator_id=${owner.gid} and a.slot_index=${TARGET}`;
      expect({ cost, resolved, origin }).toMatchObject({ cost: 60, resolved: 'raid',
        origin: { source: 'raid', baseChoice: { kind: 'training' }, dayChoice: null } });
      expect((await owner.row()).stamina).toBe(40);
      expect((await owner.state()).currentActivity).toMatchObject({ kind: 'raid', label: 'Raid' });
      expect(await advance(TARGET + 1, token)).toMatchObject({ wait: 'settlement' });
      expect(await runBoundary(TARGET + 1, token)).toMatchObject({ status: 'complete' });
      expect(await sql`select a.stamina_debit::int as cost,a.resolved_kind as resolved,s.plan_origin as origin
        from public.activities a join private.activity_snapshots s on s.activity_id=a.id
        where a.gladiator_id=${owner.gid} and a.slot_index=${TARGET + 1}`).toMatchObject([{ cost: 0, resolved: 'raid',
        origin: { source: 'raid', baseChoice: REST, dayChoice: { kind: 'arena' } } }]);
      expect((await owner.row()).stamina).toBe(40);
      const outsider = await player();
      expect(await rpc('raid_run_read', { actor_id: outsider.id, activity_id: activityId })).toMatchObject({ ok: false, code: 'not-found' });
    } finally {
      await sql`update private.coordinator set rotations_from_slot=null where singleton`;
    }
  });

  it.each([RAID, AERIE])('leaves a short %s roster in Rest without starting a run', async dungeonId => {
    const leader = await player(), pending = await player();
    await at(CUTOFF - 1, async q => {
      await makeFriends(q, leader, pending);
      accepted(await partyCommand(q, leader, operation('create-dungeon-party', {
        dungeonId, slotIndex: TARGET, targetGladiatorId: pending.gid, ...(dungeonId === AERIE ? { dungeonMode: 'challenge' } : {}),
      })));
    });
    expect(await runBoundary(TARGET)).toMatchObject({ status: 'complete' });
    expect(await sql`select resolved_kind as kind,stamina_debit::int as cost
      from public.activities where gladiator_id=${leader.gid} and slot_index=${TARGET}`).toEqual([{ kind: 'rest', cost: 0 }]);
    expect(await sql`select count(*)::int as count from private.raid_runs`).toEqual([{ count: 0 }]);
    expect(await sql`select count(*)::int as count from private.raid_weeks`).toEqual([{ count: 0 }]);
    expect(await claims(sql, leader)).toEqual([]);
  });

  it('allows reading the note at 27 and never turns in the quest without combat evidence', async () => {
    const low = await player(26), owner = await player(27);
    await at(CUTOFF - 1, async q => {
      const note = operation('accept-quest', { questId: QUEST });
      expect(await command(q, low, note)).toEqual({ ok: false, code: 'level-required' });
      const read = await command(q, owner, note);
      accepted(read);
      expect(await command(q, owner, note)).toEqual(read);
      expect(await command(q, owner, operation('finish-quest', { questId: QUEST }))).toMatchObject({ ok: false });
      expect(await q`select 1 from public.gladiator_titles where gladiator_id=${owner.gid} and title_id='aerie-rescuer'`).toEqual([]);
    });
  });

  it('validates a real Challenge breath and carry, reveals only reached events, and preserves settled rewards after replay expiry', async () => {
    const lead = await player(), peer = await player(), stranger = await player();
    await at(CUTOFF - 1, async q => {
      await makeFriends(q, lead, peer);
      accepted(await command(q, lead, operation('accept-quest', { questId: QUEST })));
      // Represent a previously retained Skychain clear. The new boss proof must come from the real run below.
      await q`update private.raid_quest_progress set skychain_activity_id=${randomUUID()} where gladiator_id=${lead.gid}`;
      accepted(await partyCommand(q, lead, operation('create-dungeon-party', {
        dungeonId: AERIE, dungeonMode: 'challenge', slotIndex: TARGET, targetGladiatorId: peer.gid,
      })));
      const [invite] = (await readParty(q, peer)).invites;
      accepted(await partyCommand(q, peer, operation('answer-dungeon-party-invite', {
        inviteId: invite.id, expectedVersion: invite.version, decision: 'accept',
      })));
    });
    const token = await coordinatorLease();
    expect(await runBoundary(TARGET, token)).toMatchObject({ status: 'complete' });
    const [base] = await sql`select r.id,r.seats from private.raid_runs r where r.content=${AERIE}`;
    const profile = cells.find(cell => cell.code === 'aerie-challenge-entry')!.seats;
    // Keep the real admitted IDs and exercise the validator with a reproducible funded entry roster.
    // This fixture replaces only the run's frozen combat profiles and seed, before any job is claimed.
    const humans = profile.map((seat, index) => ({ ...seat, gladiatorId: base.seats[index].gladiatorId,
      activityId: base.seats[index].activityId, name: base.seats[index].name }));
    const seats = [...humans, { kind: 'hireling', seat: 2, role: 'skirmisher' }] as RaidSegmentInput['seats'];
    const search = Array.from({ length: 64 }, (_, seed) => {
      const hash = seed.toString(16).padStart(64, '0');
      return planRaidSegment({ kind: 'raid-segment', recipeVersion: 1, runId: base.id, rulesVersion: 'v4',
        startSlotIndex: TARGET, slotIndex: TARGET, content: AERIE, mode: 'challenge', segment: 1, seed: hash, seats }, hash, RULES_V4);
    });
    const candidate = search.findIndex(result => result.outcomes?.every(member => member.bossEntered && member.rewards.money === 60)
      && result.stages[3].log.events.some(event => event.kind === 'attack' && event.attackerId === 'enemy:3:0' && event.elemental?.element === 'ember'));
    expect(candidate).toBeGreaterThanOrEqual(0);
    const seeded = candidate.toString(16).padStart(64, '0'), result = search[candidate], boss = result.stages[3];
    const jobId = await sql.begin(async q => {
      // Fixture only: the guard_job trigger keeps a job's seed and input immutable (as arena-evenings.test.ts does).
      await q`set local session_replication_role = replica`;
      await q`update private.raid_runs set seed=${seeded},seats=${q.json(seats as never)} where id=${base.id}`;
      const [{ id }] = await q<{ id: string }[]>`update private.jobs j set seed=${seeded},input=private.raid_segment_input(r,1)
        from private.raid_runs r where r.id=${base.id} and j.dedupe_key=('raid:'||r.id||':1') returning j.id`;
      return id;
    });
    const claimChallenge = async () => {
      const lease = (await claim('simulation')).find(candidate => candidate.id === jobId);
      if (!lease) throw new Error('The Challenge simulation job was not claimable');
      expect(lease).toMatchObject({ seed: seeded, snapshot: { runId: base.id, mode: 'challenge' } });
      return lease;
    };
    const soonExpired = await claimChallenge();
    let contender: ReturnType<typeof rpc> | undefined;
    await sql.begin(async q => {
      const [{ pid }] = await q`select pg_backend_pid() as pid`;
      await q`select id from private.raid_runs where id=${base.id} for update`;
      const [{ expiry }] = await sql`update private.jobs set lease_until_ms=private.planning_now_ms()+3000 where id=${soonExpired.id}
        returning lease_until_ms::text as expiry`;
      contender = rpc('complete_job', { job_id: soonExpired.id, lease_token: soonExpired.token, result });
      let waiting = false;
      while (Date.now() < Number(expiry) - 100 && !waiting) {
        [{ waiting }] = await sql`select exists(select 1 from pg_stat_activity a where ${pid}::int=any(pg_blocking_pids(a.pid))) as waiting`;
        if (!waiting) await pause(20);
      }
      expect(waiting).toBe(true);
      await pause(Math.max(0, Number(expiry) - Date.now()) + 50);
    });
    expect(await contender).toMatchObject({ ok: false });
    expect(await sql`select afternoon from private.raid_runs where id=${base.id}`).toEqual([{ afternoon: null }]);
    const job = await claimChallenge();
    expect(await rpc('complete_job', { job_id: job.id, lease_token: job.token, result })).toMatchObject({ ok: true });
    const activityId = humans[0].activityId;
    const early = CUTOFF + boss.offsetMs + boss.cues.find(cue => cue.cue === 'breath-warning')!.elapsedMs;
    await at(early, async q => {
      const [seen] = await q`select public.raid_run_read(${lead.id},${activityId}) as reply`;
      expect(seen.reply).toMatchObject({ ok: true, value: { stage: 'active' } });
      const live = seen.reply.value.stages.at(-1);
      expect(live).toMatchObject({ ordinal: 4, won: null });
      expect(live.log).not.toHaveProperty('winnerSide');
      expect(live.log).not.toHaveProperty('finalHp');
      expect(live.cues.map((cue: { cue: string }) => cue.cue)).toEqual(['breath-warning']);
      const [privateRead] = await q`select public.raid_run_read(${stranger.id},${activityId}) as reply`;
      expect(privateRead.reply).toEqual({ ok: false, code: 'not-found' });
      const [owner] = await q`select public.raids_read(${lead.id}) as reply`;
      expect(owner.reply).toMatchObject({ ok: true, value: { aerie: { chestTaken: false }, questStep: 2, results: [] } });
    });

    await settleDue(TARGET, token);
    const settled = await rpc('raids_read', { actor_id: lead.id });
    expect(settled).toMatchObject({ ok: true, value: { questStep: 3, results: [{ activityId, chestStatus: 'opened',
      result: 'victory', rewards: { xp: 0, money: 60, loot: expect.any(Array) }, replayExpiresAtMs: CUTOFF + SLOT + 604_800_000 }] } });
    expect(await rpc('raid_run_read', { actor_id: lead.id, activity_id: activityId })).toMatchObject({ ok: false, code: 'replay-expired' });
    const turnIn = operation('finish-quest', { questId: QUEST });
    const turnedIn = await command(sql, lead, turnIn);
    expect(accepted(turnedIn)).toEqual({ questStep: 4 });
    expect(await command(sql, lead, turnIn)).toEqual(turnedIn);
    expect(accepted(await command(sql, lead, operation('finish-quest', { questId: QUEST })))).toEqual({ questStep: 4 });
    expect(await sql`select activity_id,source from public.gladiator_titles where gladiator_id=${lead.gid} and title_id='aerie-rescuer'`)
      .toEqual([{ activity_id: activityId, source: 'result' }]);
    const before = await sql`select money from public.wallets where gladiator_id=${lead.gid}`;
    await settleDue(TARGET, token);
    expect(await sql`select money from public.wallets where gladiator_id=${lead.gid}`).toEqual(before);
  });
});
