import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityChoice, Schedule } from '../../supabase/functions/_shared/contracts/commands.ts';
import { advance, completePreparations, coordinatorLease, fighter, resetWorld, SLOT } from '../fixtures/boundary.ts';
import { sql } from '../fixtures/db.ts';

const MORNING = 300;
const NOW = MORNING * SLOT - 1;
const REST = { kind: 'rest' } as const;
const TRAINING = { kind: 'training' } as const;
const ARENA = { kind: 'arena' } as const;
const WOLF_DEN = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const OUTPOST = { kind: 'expedition', expeditionId: 'outpost' } as const;
const ALL_REST = { morning: REST, afternoon: REST, evening: REST } satisfies Schedule;
const TEMPLATE: [Schedule, Schedule, Schedule] = [
  { morning: TRAINING, afternoon: WOLF_DEN, evening: REST },
  { morning: REST, afternoon: OUTPOST, evening: ARENA },
  { morning: OUTPOST, afternoon: REST, evening: TRAINING },
];
type Owner = Awaited<ReturnType<typeof fighter>>;
const rollbackOnly = new Error('rollback rotations fixture');

async function activateFixture(q: TransactionSql) {
  await q`update private.rules_versions set active=false where active`;
  await q`insert into private.rules_versions(version,active) values('v4',true) on conflict(version) do update set active=true`;
  await q`update private.coordinator set rotations_from_slot=${MORNING} where singleton`;
}

async function fixture(run: (q: TransactionSql) => Promise<void>) {
  await sql.begin(async q => {
    await activateFixture(q);
    await clock(q, NOW);
    await run(q);
    throw rollbackOnly;
  }).catch(error => { if (error !== rollbackOnly) throw error; });
}

async function clock(q: TransactionSql, now: number) {
  if (!Number.isSafeInteger(now)) throw new Error('Invalid fixture clock');
  await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${now}::bigint'`);
}

async function eligible(q: TransactionSql, player: Owner, level = 5) {
  await q`update public.gladiators set level=${level} where id=${player.gid}`;
}

async function publish(q: TransactionSql, player: Owner, slot: number) {
  await clock(q, slot * SLOT);
  await q`update private.coordinator set published_slot=${slot} where singleton`;
  await q`update public.gladiators set processed_slot_index=${slot} where id=${player.gid}`;
}

function save(version: number, effectiveSlot = MORNING, days = TEMPLATE) {
  return { kind: 'save-rotation', operationId: randomUUID(), expectedVersion: version, effectiveSlot, days };
}

function enable(version: number, effectiveSlot: number, intent: 'pause' | 'keep' | 'restart' | 'cancel-start') {
  return { kind: 'set-rotation-enabled', operationId: randomUUID(), expectedVersion: version, effectiveSlot, intent };
}

function pin(version: number, slotIndex: number, choice: ActivityChoice | null) {
  return { kind: 'set-day-override', operationId: randomUUID(), expectedVersion: version, slotIndex, choice };
}

async function send<T extends { operationId: string }>(q: TransactionSql, owner: Owner, body: T) {
  return (await q`select public.rotation_command(${owner.id},${body.operationId},${q.json(body)}) as reply`)[0].reply;
}

async function read(q: TransactionSql, owner: Owner) {
  const [{ reply }] = await q`select public.schedule_rotations_read(${owner.id}) as reply`;
  expect(reply.ok).toBe(true);
  return reply.value;
}

async function receipts(q: TransactionSql, operationId: string) {
  return (await q`select count(*)::int as n from public.operation_receipts where operation_id=${operationId}`)[0].n;
}

async function deep(q: TransactionSql, owner: Owner, kind: 'plan-deep' | 'cancel-deep') {
  const operationId = randomUUID();
  const body = { kind, operationId, slotIndex: MORNING + 1, ...(kind === 'plan-deep' ? { depth: 15 } : { expectedVersion: 1 }) };
  return (await q`select public.deep_command(${owner.id},${operationId},${q.json(body)}) as reply`)[0].reply;
}

beforeEach(async () => resetWorld(MORNING - 1));
afterAll(async () => { await resetWorld(null); await sql.end(); });

describe('rotation planning RPCs', () => {
  it('returns the bounded legacy schedule without leaking a second owner’s plan and protects direct access', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    const neighbor = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    const beginner = await fighter({ firstSlot: MORNING });
    await fixture(async q => {
      await eligible(q, owner);
      await eligible(q, neighbor);
      await q`set local role service_role`;
      expect(await read(q, owner)).toMatchObject({ available: true, unlocked: true, version: 0, dayIndex: 99,
        nextMorningSlot: MORNING, active: null, pending: null, saved: null });
      const unchanged = pin(0, MORNING + 1, null);
      expect(await send(q, owner, unchanged)).toEqual({ ok: true, value: { version: 0, effectiveSlot: MORNING + 1 } });
      expect(await receipts(q, unchanged.operationId)).toBe(0);
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true, value: { version: 1, effectiveSlot: MORNING } });
      expect(await send(q, owner, pin(1, MORNING + 2, REST))).toMatchObject({ ok: true, value: { version: 2 } });
      expect(await send(q, neighbor, save(0, MORNING, [ALL_REST, ALL_REST, ALL_REST]))).toMatchObject({ ok: true, value: { version: 1 } });
      expect(await send(q, neighbor, pin(1, MORNING + 2, ARENA))).toMatchObject({ ok: true, value: { version: 2 } });
      expect(await read(q, owner)).toMatchObject({ saved: TEMPLATE });
      expect((await read(q, owner)).days[1].slots[2]).toMatchObject({ choice: REST, source: 'override' });
      expect(await read(q, neighbor)).toMatchObject({ saved: [ALL_REST, ALL_REST, ALL_REST] });
      expect((await read(q, neighbor)).days[1].slots[2]).toMatchObject({ choice: ARENA, source: 'override' });
      expect((await q`select version::int,rotation_version::int from public.schedules where gladiator_id=${owner.gid}`)[0])
        .toEqual({ version: 1, rotation_version: 2 });
      expect((await q`select count(*)::int as n from public.activities where gladiator_id in (${owner.gid},${neighbor.gid})`)[0].n).toBe(0);
      expect(await send(q, beginner, save(0))).toMatchObject({ ok: false, code: 'level-required' });
      const other = await read(q, beginner);
      expect(other).toMatchObject({ available: true, unlocked: false, version: 0, active: null, pending: null, saved: null });
      expect(other.days.map((day: { dayIndex: number }) => day.dayIndex)).toEqual([99, 100, 101, 102]);
      expect(other.days[1].slots.map((slot: { source: string }) => slot.source)).toEqual(['daily', 'daily', 'daily']);
      await q`reset role`;
      expect((await q`select has_function_privilege('anon','public.schedule_rotations_read(uuid)','EXECUTE') as read,
        has_function_privilege('authenticated','public.rotation_command(uuid,uuid,jsonb)','EXECUTE') as write,
        has_table_privilege('authenticated','private.schedule_rotations','SELECT') as plans,
        has_table_privilege('authenticated','private.schedule_day_overrides','INSERT') as pins`)[0]).toEqual({ read: false, write: false, plans: false, pins: false });
    });
  });

  it('starts at the next game morning and wraps while leaving already-started slots immutable', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner);
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true, value: { version: 1 } });
      const queued = await read(q, owner);
      expect(queued.pending).toMatchObject({ effectiveSlot: MORNING, days: TEMPLATE });
      expect(queued.days.map((day: { rotationDay: number | null }) => day.rotationDay)).toEqual([null, 1, 2, 3]);
      await publish(q, owner, MORNING);
      const running = await read(q, owner);
      expect(running).toMatchObject({ active: TEMPLATE, pending: null });
      expect(running.days.map((day: { rotationDay: number | null }) => day.rotationDay)).toEqual([1, 2, 3, 1]);
      expect(running.days[0].slots[0].choice).toBeNull();
      expect(running.days[3].slots[0]).toMatchObject({ slotIndex: 309, choice: TRAINING, source: 'rotation', status: 'future' });
      expect(await send(q, owner, save(1))).toMatchObject({ ok: false, code: 'conflict' });
      await clock(q, MORNING * SLOT + 1);
      expect(await send(q, owner, pin(1, MORNING, REST))).toMatchObject({ ok: false, code: 'conflict' });
    });
  });

  it('keeps earlier dates read-only when the rollout’s first morning is queued', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner);
      await publish(q, owner, MORNING);
      await q`update private.coordinator set rotations_from_slot=${MORNING + 3} where singleton`;
      await q`set local role service_role`;
      const calendar = await read(q, owner);
      expect(calendar).toMatchObject({ available: true, unlocked: true });
      expect(calendar.days[0].slots[2]).toMatchObject({ choice: REST, editable: false });
      expect(calendar.days[1].slots[2]).toMatchObject({ choice: REST, editable: true });
      expect(await send(q, owner, pin(0, MORNING + 2, ARENA))).toMatchObject({ ok: false, code: 'unavailable' });
      expect(await send(q, owner, save(0, MORNING + 3))).toMatchObject({ ok: true, value: { version: 1 } });
    });
  });

  it('replays the same accepted operation after cutoff and refuses a changed payload or stale version', async () => {
    const owner = await fighter({ firstSlot: MORNING });
    await fixture(async q => {
      await eligible(q, owner);
      const original = save(0);
      const result = await send(q, owner, original);
      expect(result).toMatchObject({ ok: true, value: { version: 1, effectiveSlot: MORNING } });
      const unchanged = save(1);
      expect(await send(q, owner, unchanged)).toMatchObject({ ok: true, value: { version: 1 } });
      expect(await receipts(q, unchanged.operationId)).toBe(0);
      expect(await send(q, owner, pin(0, MORNING + 1, REST))).toMatchObject({ ok: false, code: 'conflict' });
      await publish(q, owner, MORNING);
      expect(await send(q, owner, original)).toEqual(result);
      expect(await send(q, owner, { ...original, days: [ALL_REST, ...TEMPLATE.slice(1)] })).toMatchObject({ ok: false, code: 'conflict' });
      expect(await receipts(q, original.operationId)).toBe(1);
    });
  });

  it('keeps separate phase pins, reveals the underlying day on clear, and counts only meaningful changes', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner);
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(1, MORNING + 1, REST))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(2, MORNING + 2, ARENA))).toMatchObject({ ok: true });
      let upcoming = (await read(q, owner)).days[1].slots;
      expect(upcoming[1]).toMatchObject({ choice: REST, baseChoice: WOLF_DEN, dayChoice: REST, source: 'override' });
      expect(upcoming[2]).toMatchObject({ choice: ARENA, baseChoice: REST, dayChoice: ARENA, source: 'override' });
      expect(await send(q, owner, pin(3, MORNING + 1, null))).toMatchObject({ ok: true, value: { version: 4 } });
      expect(await send(q, owner, pin(4, MORNING + 1, null))).toMatchObject({ ok: true, value: { version: 4 } });
      upcoming = (await read(q, owner)).days[1].slots;
      expect(upcoming[1]).toMatchObject({ choice: WOLF_DEN, dayChoice: null, source: 'rotation' });
      expect(upcoming[2].choice).toEqual(ARENA);
      for (let version = 4; version < 20; version++) {
        expect(await send(q, owner, pin(version, MORNING + 2, version % 2 === 0 ? REST : ARENA)))
          .toMatchObject({ ok: true, value: { version: version + 1 } });
      }
      expect(await send(q, owner, pin(20, MORNING + 2, REST))).toMatchObject({ ok: false, code: 'daily-limit' });
      await publish(q, owner, MORNING);
      expect(await send(q, owner, pin(20, MORNING + 2, REST))).toMatchObject({ ok: true, value: { version: 21 } });
    });
  });

  it('keeps the four-date row cap while publication lags and only prunes completed dates', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner);
      await publish(q, owner, MORNING);
      for (let index = 0; index < 4; index++) {
        expect(await send(q, owner, pin(index, MORNING + 3 * index + 2, REST))).toMatchObject({ ok: true, value: { version: index + 1 } });
      }
      // Once the day advances, the oldest date is eligible only when its final slot was published.
      await clock(q, (MORNING + 3) * SLOT);
      await q`update public.gladiators set processed_slot_index=${MORNING + 3} where id=${owner.gid}`;
      const next = pin(4, MORNING + 14, ARENA);
      expect(await send(q, owner, next)).toMatchObject({ ok: false, code: 'processing' });
      expect((await q`select count(*)::int as n from private.schedule_day_overrides where gladiator_id=${owner.gid}`)[0].n).toBe(4);
      await q`update private.coordinator set published_slot=${MORNING + 2} where singleton`;
      await q`set local role service_role`;
      expect(await send(q, owner, next)).toMatchObject({ ok: true, value: { version: 5 } });
      const rows = await q`select game_day_index::int as day from private.schedule_day_overrides where gladiator_id=${owner.gid} order by day`;
      expect(rows.map(row => row.day)).toEqual([101, 102, 103, 104]);
    });
  });

  it('keeps the anchor after withdrawing a pause and restarts Day 1 after pausing', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner);
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true });
      expect(await send(q, owner, enable(1, MORNING, 'cancel-start'))).toMatchObject({ ok: true });
      expect(await read(q, owner)).toMatchObject({ saved: TEMPLATE, pending: null, active: null });
      expect(await send(q, owner, enable(2, MORNING, 'restart'))).toMatchObject({ ok: true });
      await publish(q, owner, MORNING);
      expect(await send(q, owner, enable(3, MORNING + 3, 'pause'))).toMatchObject({ ok: true });
      expect(await read(q, owner)).toMatchObject({ pending: { effectiveSlot: MORNING + 3, days: null } });
      expect(await send(q, owner, enable(4, MORNING + 3, 'keep'))).toMatchObject({ ok: true });
      expect((await read(q, owner)).days[1].rotationDay).toBe(2);
      expect(await send(q, owner, enable(5, MORNING + 3, 'pause'))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(6, MORNING + 5, ARENA))).toMatchObject({ ok: true });
      await publish(q, owner, MORNING + 3);
      const paused = await read(q, owner);
      expect(paused).toMatchObject({ active: null, pending: null, saved: TEMPLATE });
      expect(paused.days[0].slots[2]).toMatchObject({ choice: ARENA, source: 'override' });
      expect(await send(q, owner, enable(7, MORNING + 6, 'restart'))).toMatchObject({ ok: true });
      expect((await read(q, owner)).days[1].rotationDay).toBe(1);
    });
  });

  it('honors Deep booked after a pin, refuses later pin changes, and reveals the retained pin after cancellation', async () => {
    const owner = await fighter({ firstSlot: MORNING });
    await fixture(async q => {
      await eligible(q, owner, 15);
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(1, MORNING + 1, OUTPOST))).toMatchObject({ ok: true });
      expect(await deep(q, owner, 'plan-deep')).toMatchObject({ ok: true });
      expect((await read(q, owner)).days[1].slots[1]).toMatchObject({ choice: { kind: 'deep', depth: 15 }, baseChoice: WOLF_DEN,
        dayChoice: OUTPOST, source: 'deep' });
      expect(await send(q, owner, pin(2, MORNING + 1, REST))).toMatchObject({ ok: false, code: 'conflict' });
      expect(await send(q, owner, pin(2, MORNING + 1, null))).toMatchObject({ ok: false, code: 'conflict' });
      expect(await deep(q, owner, 'cancel-deep')).toMatchObject({ ok: true });
      expect((await read(q, owner)).days[1].slots[1]).toMatchObject({ choice: OUTPOST, baseChoice: WOLF_DEN, source: 'override' });
    });
  });

  it('shows both Ironwake reservations over personal pins and reveals the unchanged pins after cancellation', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner, 27);
      await q`update private.coordinator set raids_from_slot=${MORNING + 1},pve_roles_from_slot=${MORNING} where singleton`;
      expect(await send(q, owner, save(0))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(1, MORNING + 1, OUTPOST))).toMatchObject({ ok: true });
      expect(await send(q, owner, pin(2, MORNING + 2, ARENA))).toMatchObject({ ok: true });

      const booking = { kind: 'plan-solo-raid', operationId: randomUUID(), slotIndex: MORNING + 1 };
      const [{ planned }] = await q`select public.raids_command(${owner.id},${booking.operationId},${q.json(booking)}) as planned`;
      expect(planned).toMatchObject({ ok: true, value: { version: 1 } });
      const [, afternoon, evening] = (await read(q, owner)).days[1].slots;
      expect(afternoon).toMatchObject({ choice: { kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment: 1 },
        baseChoice: WOLF_DEN, dayChoice: OUTPOST, source: 'raid', editable: false, restReason: null });
      expect(evening).toMatchObject({ choice: { kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment: 2 },
        baseChoice: REST, dayChoice: ARENA, source: 'raid', editable: false, restReason: null });
      expect(await send(q, owner, pin(3, MORNING + 1, REST))).toMatchObject({ ok: false, code: 'conflict' });
      expect(await send(q, owner, pin(3, MORNING + 2, null))).toMatchObject({ ok: false, code: 'conflict' });

      const cancel = { kind: 'cancel-raid', operationId: randomUUID(), slotIndex: MORNING + 1, expectedVersion: 1 };
      const [{ cancelled }] = await q`select public.raids_command(${owner.id},${cancel.operationId},${q.json(cancel)}) as cancelled`;
      expect(cancelled).toMatchObject({ ok: true });
      const after = await read(q, owner);
      expect(after.version).toBe(3);
      expect(after.days[1].slots[1]).toMatchObject({ choice: OUTPOST, source: 'override', editable: true });
      expect(after.days[1].slots[2]).toMatchObject({ choice: ARENA, source: 'override', editable: true });
    });
  });

  it('reads an already-started Deep from an older boundary without inventing a rotation or underlying choice', async () => {
    const owner = await fighter({ firstSlot: MORNING });
    await fixture(async q => {
      await eligible(q, owner, 15);
      const requested = { kind: 'deep', depth: 15 };
      const slot = MORNING + 1;
      await q`insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status)
        values(${owner.gid},${slot},${slot * SLOT},${(slot + 1) * SLOT},${q.json(requested)},'deep','active')`;
      await publish(q, owner, slot);
      await q`set local role service_role`;
      expect((await read(q, owner)).days[0].slots[1]).toEqual({ slotIndex: slot, phase: 'afternoon', choice: requested,
        baseChoice: null, dayChoice: null, source: 'deep', status: 'running', restReason: null, resolvedKind: 'deep' });
    });
  });

  it('projects a booked Deep lockout without changing the personal plan or opening a second attempt', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await fixture(async q => {
      await eligible(q, owner, 15);
      expect(await deep(q, owner, 'plan-deep')).toMatchObject({ ok: true });
      await q`insert into private.deep_attempts(owner_id,gladiator_id,week_start_ms,slot_index,depth,started_at_ms)
        select ${owner.id},${owner.gid},b.week_start_ms,${MORNING + 1},15,${(MORNING + 1) * SLOT}
        from private.deep_bookings b where b.owner_id=${owner.id}`;
      await q`set local role service_role`;
      expect((await read(q, owner)).days[1].slots[1]).toMatchObject({ status: 'future', choice: { kind: 'deep', depth: 15 },
        source: 'deep', restReason: 'lockout', baseChoice: REST });
      expect((await q`select count(*)::int as n from private.deep_attempts where owner_id=${owner.id}`)[0].n).toBe(1);
    });
  });

  it('ignores an unaccepted party invitation and uses an accepted dated choice before either personal plan', async () => {
    const owner = await fighter({ firstSlot: MORNING });
    const leader = await fighter({ firstSlot: MORNING });
    await fixture(async q => {
      await eligible(q, owner);
      await eligible(q, leader);
      expect(await send(q, owner, pin(0, MORNING + 1, OUTPOST))).toMatchObject({ ok: true });
      const [{ id }] = await q`insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms)
        values(${leader.gid},${leader.id},'wolf-den',${MORNING + 1},${NOW}) returning id`;
      await q`insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms)
        values(${id},${owner.gid},${owner.id},${MORNING + 1},'pending',${NOW})`;
      expect((await read(q, owner)).days[1].slots[1]).toMatchObject({ choice: OUTPOST, source: 'override' });
      await q`update private.dungeon_party_members set status='accepted',accepted_at_ms=${NOW} where party_id=${id}`;
      expect((await read(q, owner)).days[1].slots[1]).toMatchObject({ choice: WOLF_DEN, dayChoice: OUTPOST, source: 'party' });
      expect(await send(q, owner, pin(1, MORNING + 1, REST))).toMatchObject({ ok: false, code: 'conflict' });
    });
  });

  it('freezes an eligible ordinary choice once and reports an actual level fallback without changing the rotation', async () => {
    const owner = await fighter({ firstSlot: MORNING, schedule: ALL_REST });
    await sql.begin(async q => {
      await activateFixture(q);
      await eligible(q, owner);
      const [{ definition }] = await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`;
      await clock(q, NOW);
      await q`set local role service_role`;
      expect(await send(q, owner, save(0, MORNING, [TEMPLATE[2], TEMPLATE[0], TEMPLATE[1]]))).toMatchObject({ ok: true });
      await q`reset role`;
      await q.unsafe(definition);
      expect((await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition).toBe(definition);
      await eligible(q, owner, 4);
    });
    try {
      const lease = await coordinatorLease();
      expect(await advance(MORNING, lease)).toMatchObject({ ok: true });
      await completePreparations();
      expect(await advance(MORNING, lease)).toMatchObject({ ok: true, status: 'complete' });
      const [{ requested, resolved_kind, rest_reason, plan_origin, snapshot }] = await sql`select a.requested,a.resolved_kind,a.rest_reason,s.plan_origin,s.snapshot
        from public.activities a join private.activity_snapshots s on s.activity_id=a.id where a.gladiator_id=${owner.gid} and a.slot_index=${MORNING}`;
      expect(requested).toEqual(OUTPOST);
      expect(resolved_kind).toBe('rest');
      expect(rest_reason).toBe('level');
      expect(plan_origin).toMatchObject({ source: 'rotation', rotationDay: 1 });
      expect(snapshot).not.toHaveProperty('planOrigin');
      expect(await advance(MORNING, lease)).toMatchObject({ ok: true, replayed: true });
    } finally {
      await sql`update private.coordinator set rotations_from_slot=null where singleton`;
    }
  });
});
