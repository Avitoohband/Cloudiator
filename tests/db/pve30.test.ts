import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetIdentity, sql } from '../fixtures/db.ts';
import { advance, coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT, TTR } from '../fixtures/boundary.ts';
import type { ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';

type Owner = Awaited<ReturnType<typeof fighter>>;
type DeepInput = { kind: 'plan-deep' | 'cancel-deep'; operationId: string; slotIndex: number; depth?: number; expectedVersion?: number };
type Booking = { depth: number; slotIndex: number; version: number; status: 'planned' | 'started' | 'rested' };
type DeepRead = { ok: true; value: { slotIndex: number; weekStartMs: number; attemptUsed: boolean; booking: Booking | null } };
const CAP = 'v4';

async function retainV4() {
  await sql`insert into private.rules_versions(version,active) values(${CAP},false) on conflict do nothing`;
}
async function activate() {
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`update private.rules_versions set active=true where version=${CAP}`;
  });
}
const nextAfternoon = async () => (await sql`select private.schedule_effective_slot('afternoon',private.planning_now_ms())::int as slot`)[0].slot as number;
const plan = (slotIndex: number, depth: number): DeepInput => ({ kind: 'plan-deep', operationId: randomUUID(), slotIndex, depth });
const cancel = (slotIndex: number, expectedVersion: number): DeepInput => ({ kind: 'cancel-deep', operationId: randomUUID(), slotIndex, expectedVersion });
const request = async (owner: Owner, input: DeepInput) => (await sql`
  select public.deep_command(${owner.id},${input.operationId},${sql.json(input as never)}) as result
`)[0].result;
const read = (owner: Owner) => rpc<DeepRead>('deep_read', { actor_id: owner.id });
async function character(level: number, stamina?: number) {
  const [{ slot }] = await sql`select private.planning_now_ms() / ${SLOT} as slot`;
  const owner = await fighter({ firstSlot: Number(slot) - 1, stamina });
  await sql`update public.gladiators set level=${level} where id=${owner.gid}`;
  return owner;
}

beforeEach(async () => {
  await resetWorld(null);
  await retainV4();
});
afterEach(async () => {
  await sql`update private.coordinator set dungeon_targeting_from_slot=null,pve_roles_from_slot=null where singleton`;
});
afterAll(async () => {
  await resetIdentity();
  await resetWorld(null);
  await retainV4();
  await sql.end();
});

describe('PvE to level 30 policy', () => {
  it('keeps catalog v2 and level 30 dormant beside the existing versions', async () => {
    const [{ version, active }] = await sql`select version,active from private.rules_versions where version=${CAP}`;
    expect({ version, active }).toEqual({ version: CAP, active: false });
    expect((await sql`select private.pve30_expedition_level('slatewater-ford', 'v3') as level`)[0].level).toBeNull();
    expect(Number((await sql`select private.pve30_expedition_level('slatewater-ford', 'v4') as level`)[0].level)).toBe(15);
  });

  it('keeps awarded XP separate from cap progress and preserves exact league thresholds', async () => {
    const [{ below, at, capped, multi, training29, training30, diamond, champion }] = await sql`
      select private.pve30_apply_xp(29, 2898, 1) as below,
        private.pve30_apply_xp(29, 2899, 1) as at,
        private.pve30_apply_xp(30, 0, 2437) as capped,
        private.pve30_apply_xp(28, 2799, 2901) as multi,
        private.pve30_training_allowance(29)::int as "training29",
        private.pve30_training_allowance(30)::int as "training30",
        private.pve30_index_league(30,140,120) as diamond,
        private.pve30_index_league(30,140,200) as champion
    `;
    expect({ below, at, capped, multi, training29, training30, diamond, champion }).toEqual({
      below: { level: 29, xp: 2899 }, at: { level: 30, xp: 0 }, capped: { level: 30, xp: 0 },
      multi: { level: 30, xp: 0 }, training29: 126, training30: 140, diamond: 'diamond', champion: 'champion',
    });
  });

  it('anchors weeks to both UTC Monday and the frozen afternoon slot', async () => {
    const monday = Date.UTC(2026, 10, 30);
    const first = monday / SLOT;
    expect((await sql`select private.pve30_week_start(${first - 1})::text as before,
      private.pve30_week_start(${first})::text as after`)[0]).toMatchObject({
      before: String(monday - 7 * 24 * 60 * 60 * 1000), after: String(monday),
    });
  });

  it('denies a forged drop from an unrelated gear tier', async () => {
    const valid = [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 3, origin: 'expedition' },
      { catalogId: 'slatewater-axe:15:common', catalogVersion: 'v2', quantity: 1, origin: 'expedition' }];
    const wrongTier = [valid[0], { ...valid[1], catalogId: 'cinderstep-axe:20:common' }];
    const [rows] = await sql`select private.pve30_valid_loot(${sql.json(valid)},15,3,1) as valid,
      private.pve30_valid_loot(${sql.json(wrongTier)},15,3,1) as forbidden,
      private.pve30_valid_loot(${sql.json(valid)},15,3,0) as too_many`;
    expect({ ...rows }).toEqual({ valid: true, forbidden: false, too_many: false });
  });

  it('accepts both retained and retuned upper weapon rolls and rejects an unlisted roll', async () => {
    const cases = [
      ['reedstring-bow', 15, 15, 20, 1100, 3], ['canal-pike', 17, 21, 27, 1200, 6],
      ['embercord-bow', 20, 28, 31, 1100, 3], ['ashvault-spear', 22, 27, 33, 1200, 6],
      ['ridgewire-bow', 25, 33, 36, 1100, 3], ['skychain-spear', 27, 31, 40, 1200, 6],
      ['horizon-bow', 30, 29, 41, 1100, 3],
    ] as const;
    const weapons = cases.flatMap(([template, tier, oldDamage, newDamage, intervalMs, weight]) =>
      ([['common', 100], ['uncommon', 115], ['rare', 130]] as const).flatMap(([rarity, factor]) =>
        [[oldDamage * factor / 100, true], [newDamage * factor / 100, true], [newDamage * factor / 100 + 1, false]].map(([damage, valid]) => ({
          valid,
          item: { catalogId: `${template}:${tier}:${rarity}`, catalogVersion: 'v2', tier, rarity, quantity: 1,
            binding: 'bound', origin: 'expedition',
            stats: { damage, intervalMs, weight, armor: 0, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } },
        }))));
    const result = await sql.begin(async q => {
      await q`set local role service_role`;
      return q`select entry->'item'->>'catalogId' as id, entry->'item'->'stats'->>'damage' as damage
        from jsonb_array_elements(${q.json(weapons)}::jsonb) as inputs(entry)
        where private.pve30_item_matches(entry->'item') is distinct from (entry->>'valid')::boolean`;
    });
    expect(result).toEqual([]);
  });

  it('accounts for every bound drop and converted Salvage exactly once', async () => {
    const loot = [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 3, origin: 'expedition' },
      { catalogId: 'slatewater-axe:15:uncommon', catalogVersion: 'v2', quantity: 1, origin: 'expedition' }];
    const plan = {
      retained: [], stacked: [], rejected: [], overflowMoney: 28,
      overflow: [{ catalogId: 'salvage', quantity: 7, unitValue: 4, money: 28 }],
      overflowSalvage: 4, boundOverflow: [{ catalogId: loot[1].catalogId, catalogVersion: 'v2', salvage: 4 }],
    };
    const [row] = await sql`select private.pve30_grant_valid(${sql.json({ plan })},${sql.json(loot)}) as valid,
      private.pve30_grant_valid(${sql.json({ plan: { ...plan, overflowSalvage: 5 } })},${sql.json(loot)}) as mispriced`;
    expect({ ...row }).toEqual({ valid: true, mispriced: false });
  });

  it('validates each member payout for partially cleared rooms, challenge victory and above-band progression', async () => {
    const incomplete = { overLevel: false, rewards: { xp: 630, money: 14, loot: [] } };
    const clear = { overLevel: false, rewards: { xp: 1332, money: 136, loot: [
      { catalogId: 'salvage', catalogVersion: 'v1', quantity: 25, origin: 'expedition' },
      { catalogId: 'chainward-blade:27:rare', catalogVersion: 'v2', quantity: 1, origin: 'expedition' },
    ] } };
    const aboveBand = { overLevel: true, rewards: { xp: 651, money: 60, loot: [
      { catalogId: 'salvage', catalogVersion: 'v1', quantity: 21, origin: 'expedition' },
    ] } };
    const rooms = [1, 2];
    const full = [1, 2, 3, 4];
    const [rows] = await sql`select
      private.pve30_dungeon_reward_valid('skychain-bastion','challenge',27,${sql.json(rooms)},${sql.json(incomplete)}) as partial,
      private.pve30_dungeon_reward_valid('skychain-bastion','challenge',27,${sql.json(full)},${sql.json(clear)}) as clear,
      private.pve30_dungeon_reward_valid('skychain-bastion','standard',27,${sql.json(full)},${sql.json(clear)}) as changed_mode,
      private.pve30_dungeon_reward_valid('siltgate-cistern','challenge',22,${sql.json(full)},${sql.json(aboveBand)}) as halved`;
    expect({ ...rows }).toEqual({ partial: true, clear: true, changed_mode: false, halved: true });
  });

  it('allocates the pooled Arena remainder without dropping a second point at 131 spent', async () => {
    const base = { strength: 40, agility: 18, vitality: 31, endurance: 12, precision: 29 };
    const plus = { ...base, strength: 41 };
    const [row] = await sql`select private.pve30_arena_allocations(${sql.json(base)}) as before,
      private.pve30_arena_allocations(${sql.json(plus)}) as after`;
    expect(row.before).toEqual(base);
    expect(row.after).toEqual(base);
  });
});

describe('v4 dungeon schedule commands', () => {
  it.each(['edit-schedule', 'edit-day-schedule'] as const)('saves dungeon modes through %s and rejects invalid choice keys', async kind => {
    const afternoon = 301;
    const owner = await fighter({ firstSlot: afternoon });
    const dungeon = { kind: 'dungeon', dungeonId: 'siltgate-cistern' };
    const choices = [{ ...dungeon, dungeonMode: 'challenge' }, { ...dungeon, dungeonMode: 'standard' }, dungeon];
    const clockDefinition = async () => (await sql`
      select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition;
    const originalClock = await clockDefinition();
    const rollback = new Error('rollback dungeon schedule fixture');

    await expect(sql.begin(async q => {
      await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile
        security invoker set search_path='' as 'select ${(afternoon - 1) * SLOT + 1}::bigint'`);
      await q`update public.gladiators set level=17 where id=${owner.gid}`;
      await q`update private.rules_versions set active=false where active`;
      await q`update private.rules_versions set active=true where version=${CAP}`;

      const save = async (choice: Record<string, unknown>, expectedVersion: number) => {
        const operationId = randomUUID();
        const command = kind === 'edit-schedule'
          ? { kind, operationId, expectedVersion, phase: 'afternoon', choice }
          : { kind, operationId, expectedVersion, day: { ...TTR, afternoon: choice } };
        const input = q.json({ command, prepared: null } as never);
        const [row] = kind === 'edit-schedule'
          ? await q`select public.edit_schedule(${owner.id},${operationId},${input}) as result`
          : await q`select public.edit_day_schedule(${owner.id},${operationId},${input}) as result`;
        return row.result;
      };

      for (const invalid of [
        { ...dungeon, dungeonMode: 'hard' },
        { ...dungeon, dungeonMode: null },
        { ...choices[0], extra: true },
      ]) {
        expect(await save(invalid, 1)).toMatchObject({ ok: false, code: 'invalid' });
      }
      for (const [index, choice] of choices.entries()) {
        expect(await save(choice, index + 1)).toMatchObject({ ok: true, value: { version: index + 2 } });
      }
      expect(await q`select version::int as version,schedule->'afternoon' as choice from public.schedules where gladiator_id=${owner.gid}`)
        .toEqual([{ version: 4, choice: dungeon }]);
      expect(await q`select version::int as version,phase,choice,effective_slot_index::int as slot
        from public.schedule_revisions where gladiator_id=${owner.gid} and version>1 order by version`)
        .toEqual(choices.map((choice, index) => ({ version: index + 2, phase: 'afternoon', choice, slot: afternoon })));
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await clockDefinition()).toBe(originalClock);
  });
});

describe('The Deep reservation and boundary', () => {
  it('rejects disabled, locked and malformed plans without holding an attempt', async () => {
    const owner = await character(14);
    const slot = await nextAfternoon();
    const input = plan(slot, 15);
    expect(await request(owner, input)).toMatchObject({ ok: false, code: 'unavailable' });
    await activate();
    expect(await request(owner, input)).toMatchObject({ ok: false, code: 'level-required' });
    expect(await request(owner, plan(slot, 16))).toMatchObject({ ok: false, code: 'invalid' });
    expect((await read(owner)).value).toMatchObject({ slotIndex: slot, attemptUsed: false, booking: null });
  });

  it('keeps an immutable receipt through cancel, and edits never consume the weekly attempt', async () => {
    const owner = await character(25);
    const slot = await nextAfternoon();
    await activate();
    const input = plan(slot, 20);
    const saved = await request(owner, input);
    expect(saved).toMatchObject({ ok: true, receiptId: expect.any(String), value: { depth: 20, version: 1, status: 'planned' } });
    expect(await request(owner, { ...input, depth: 25 })).toMatchObject({ ok: false, code: 'conflict' });
    expect(await request(owner, { ...plan(slot, 25), expectedVersion: 2 })).toMatchObject({ ok: false, code: 'conflict' });
    expect(await request(owner, cancel(slot, 1))).toMatchObject({ ok: true, value: { status: 'cancelled' } });
    expect(await request(owner, input)).toEqual(saved);
    expect((await read(owner)).value).toMatchObject({ attemptUsed: false, booking: null });
    expect(await request(owner, plan(slot, 25))).toMatchObject({ ok: true, value: { depth: 25, status: 'planned' } });
    expect(await sql`select 1 from private.deep_attempts where owner_id=${owner.id}`).toHaveLength(0);
  });

  it('preserves the previously accepted dated party when a player tries to book The Deep', async () => {
    const leader = await character(17);
    const member = await character(17);
    const slot = await nextAfternoon();
    const acceptedAt = slot * SLOT - 60_000;
    await activate();
    const [{ id }] = await sql`insert into private.dungeon_parties(
      leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms
    ) values(${leader.gid},${leader.id},'siltgate-cistern',${slot},${acceptedAt}) returning id`;
    await sql`insert into private.dungeon_party_members(
      party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms,accepted_at_ms
    ) values (${id},${leader.gid},${leader.id},${slot},'accepted',${acceptedAt},${acceptedAt}),
      (${id},${member.gid},${member.id},${slot},'accepted',${acceptedAt},${acceptedAt})`;

    expect(await request(member, plan(slot, 15))).toMatchObject({ ok: false, code: 'already-in-party' });
    expect((await read(member)).value).toMatchObject({ attemptUsed: false, booking: null });
    expect(await sql`select m.status,p.status as party_status from private.dungeon_party_members m
      join private.dungeon_parties p on p.id=m.party_id where m.party_id=${id} and m.owner_id=${member.id}`)
      .toEqual([{ status: 'accepted', party_status: 'open' }]);
  });

  it('accepts a Deep edit 1 ms before cutoff, refuses a fresh write at cutoff and replays the older receipt', async () => {
    const owner = await character(25);
    const slot = await nextAfternoon();
    const cutoff = slot * SLOT;
    await activate();
    const original = plan(slot, 15);
    const receipt = await request(owner, original);
    expect(receipt).toMatchObject({ ok: true, receiptId: expect.any(String), value: { depth: 15, version: 1 } });
    const clockDefinition = async () => (await sql`
      select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition;
    const before = await clockDefinition();
    const rollback = new Error('rollback Deep cutoff fixture');
    await expect(sql.begin(async tx => {
      const clock = (ms: number) => tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile
        security invoker set search_path='' as 'select ${ms}::bigint'`);
      const send = async (input: DeepInput) => (await tx`select public.deep_command(
        ${owner.id},${input.operationId},${tx.json(input as never)}) as result`)[0].result;

      await clock(cutoff - 1);
      const edit = { ...plan(slot, 20), expectedVersion: 1 };
      expect(await send(edit)).toMatchObject({ ok: true, value: { depth: 20, version: 2 } });

      await clock(cutoff);
      const refused = { ...plan(slot, 25), expectedVersion: 2 };
      expect(await send(refused)).toMatchObject({ ok: false, code: 'afternoon-started' });
      expect(await send(original)).toEqual(receipt);
      expect(await tx`select depth,version::int,created_at_ms::float8 from private.deep_bookings
        where owner_id=${owner.id} and slot_index=${slot}`).toEqual([{ depth: 20, version: 2, created_at_ms: cutoff - 1 }]);
      expect(await tx`select 1 from public.operation_receipts where owner_id=${owner.id} and operation_id=${refused.operationId}`)
        .toHaveLength(0);
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await clockDefinition()).toBe(before);
  });

  it('holds a used attempt across depths in a week, without changing the repeating choice', async () => {
    const owner = await character(30);
    const slot = await nextAfternoon();
    await activate();
    const before = (await owner.state()).schedule;
    await sql`insert into private.deep_attempts(owner_id,gladiator_id,week_start_ms,slot_index,depth,started_at_ms)
      values(${owner.id},${owner.gid},private.pve30_week_start(${slot}),${slot},15,${slot * SLOT})`;
    expect(await request(owner, plan(slot, 30))).toMatchObject({ ok: false, code: 'daily-limit' });
    expect((await read(owner)).value).toMatchObject({ attemptUsed: true, booking: null });
    expect((await owner.state()).schedule).toEqual(before);
  });

  it.each([{ stamina: 60, kind: 'deep', debit: 45, attempt: 1 }, { stamina: 0, kind: 'rest', debit: 0, attempt: 0 }])(
    'atomically starts or rests a booked afternoon with $stamina stamina',
    async ({ stamina, kind, debit, attempt }) => {
      const [{ current }] = await sql`select (private.planning_now_ms()/${SLOT})::int as current`;
      const slot = current - ((current - 1) % 3) - 3;
      await resetWorld(slot - 1);
      await retainV4();
      const owner = await fighter({ firstSlot: slot, stamina });
      await sql`update public.gladiators set level=15 where id=${owner.gid}`;
      await activate();
      // Seed the booking as committed before the cutoff. Separate command tests exercise its authorization.
      await sql`insert into private.deep_bookings(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms)
        values(${owner.id},${owner.gid},${slot},private.pve30_week_start(${slot}),15,${slot * SLOT - 1})`;
      const token = await coordinatorLease();
      expect(await runBoundary(slot, token)).toMatchObject({ status: 'complete' });
      const [activity] = await sql`select id,resolved_kind,stamina_debit::int as debit,debited
        from public.activities where gladiator_id=${owner.gid} and slot_index=${slot}`;
      expect(activity).toMatchObject({ resolved_kind: kind, debit, debited: true });
      const tries = await sql`select activity_id from private.deep_attempts where owner_id=${owner.id}`;
      expect(tries).toHaveLength(attempt);
      if (attempt) expect(tries[0].activity_id).toBe(activity.id);
      expect(await advance(slot, token)).toMatchObject({ replayed: true, status: 'complete' });
      expect(await sql`select 1 from private.deep_attempts where owner_id=${owner.id}`).toHaveLength(attempt);
    },
  );

  it.each([false, true])('drains the frozen Deep simulation and settles once with roles enabled=%s', async rolesEnabled => {
    const [{ current }] = await sql`select (private.planning_now_ms()/${SLOT})::int as current`;
    const slot = current - ((current - 1) % 3) - 3;
    await resetWorld(slot - 1);
    await retainV4();
    const owner = await fighter({ firstSlot: slot, stamina: 60 });
    await sql`update public.gladiators set level=15 where id=${owner.gid}`;
    await activate();
    const role = { id: 'tank', level: 1, ability: 'stand-firm' };
    if (rolesEnabled) {
      await sql`update private.coordinator set pve_roles_from_slot=${slot} where singleton`;
      await sql`insert into private.pve_role_selection(gladiator_id,revision,effective_slot_index,choice)
        values(${owner.gid},1,${slot},${sql.json({ roleId: role.id, abilityId: role.ability, gearMode: 'worn' })})`;
    }
    await sql`insert into private.deep_bookings(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms)
      values(${owner.id},${owner.gid},${slot},private.pve30_week_start(${slot}),15,${slot * SLOT - 1})`;
    const token = await coordinatorLease();
    expect(await runBoundary(slot, token)).toMatchObject({ status: 'complete' });
    const [{ id }] = await sql`select id from public.activities where gladiator_id=${owner.gid} and slot_index=${slot}`;
    const [{ snapshot }] = await sql`select snapshot from private.activity_snapshots where activity_id=${id}`;
    expect(snapshot.choice).toEqual({ kind: 'deep', depth: 15 });
    if (rolesEnabled) expect(snapshot.pve).toEqual({ version: 'pve-v1', role });
    else expect(snapshot).not.toHaveProperty('pve');

    // Claims drain reveals in dependency order. Allow all four fights and their travel stages to become due.
    const activity = async () => (await sql`select status,receipt_id,summary from public.activities where id=${id}`)[0];
    let settled = await activity();
    for (let wave = 0; wave < 12 && settled.status !== 'completed'; wave++) {
      expect(await settleDue(slot, token)).toMatchObject({ failed: 0, conflicts: 0, unrecorded: 0 });
      settled = await activity();
    }
    expect(settled).toMatchObject({ status: 'completed', receipt_id: expect.any(String),
      summary: { resolvedKind: 'deep', deep: { depth: 15 }, replayExpiry: { state: 'available' } } });
    const [{ plan: result }] = await sql<{ plan: ExpeditionPlan }[]>`select plan from private.expedition_plans where activity_id=${id}`;
    expect(settled.summary.rewards).toMatchObject({ xp: result.rewards.xp, money: result.rewards.money });
    const visibleFights = await sql`select stage->'battleLog' as log from public.activity_stages
      where activity_id=${id} and stage->>'kind'='encounter' order by ordinal`;
    expect(visibleFights).toEqual(result.encounters.map(encounter => ({ log: encounter.battleLog })));
    const xp = rolesEnabled ? result.encounters.filter(encounter => encounter.success).length : 0;
    if (rolesEnabled) expect(visibleFights[0].log).toMatchObject({ pveVersion: 'pve-v1', participants: [{ pveRole: role }, expect.anything()] });
    else expect(visibleFights[0].log).not.toHaveProperty('pveVersion');
    if (xp) expect(settled.summary.roleXp).toEqual({ roleId: 'tank', amount: xp, level: 1, leveledUp: false });
    else expect(settled.summary).not.toHaveProperty('roleXp');
    const jobs = await sql`select kind,status,lease_token from private.jobs where activity_id=${id}`;
    expect(jobs.filter(job => job.kind === 'simulation')).toMatchObject([{ status: 'completed' }]);
    const reveals = jobs.filter(job => job.kind === 'reveal');
    expect(reveals).toHaveLength(result.stages.length);
    expect(reveals.every(job => job.status === 'completed')).toBe(true);
    const settlement = jobs.find(job => job.kind === 'settlement');
    expect(settlement).toMatchObject({ status: 'completed', lease_token: expect.any(String) });
    expect(await rpc('settle_activity', { activity_id: id, lease_token: settlement!.lease_token })).toMatchObject({
      ok: true, receiptId: settled.receipt_id, newGrants: 0, replayed: true,
    });
    expect(await sql`select xp::int as xp from private.pve_role_progress where gladiator_id=${owner.gid}`).toEqual(xp ? [{ xp }] : []);
    expect(await sql`select reason from public.wallet_ledger where receipt_id=${settled.receipt_id}`).toEqual([{ reason: 'deep' }]);
  });
});

describe('level-30 item ownership history', () => {
  // A level-30 drop (catalog v2 tiers 15-30) is inserted for its gladiator; the ownership trigger (SQL22) records its first.
  // Observed 2026-11-26: the SQL22 check admitted only tiers 1, 5 and 10, so a v2 drop failed its settlement job.
  it('admits every v2 item tier as an item first and still rejects an unknown tier', async () => {
    const owner = await character(17);
    const rollback = new Error('rollback item firsts fixture');
    await expect(sql.begin(async q => {
      for (const tier of [15, 17, 20, 22, 25, 27, 30]) {
        await q`insert into public.item_firsts(gladiator_id,catalog_id,first_at_ms) values(${owner.gid},${`cistern-helm:${tier}:uncommon`},0)`;
      }
      expect(await q`select catalog_id from public.item_firsts where gladiator_id=${owner.gid} and catalog_id like 'cistern-helm:%'`).toHaveLength(7);
      await q`savepoint unknown_tier`;
      await expect(q`insert into public.item_firsts(gladiator_id,catalog_id,first_at_ms) values(${owner.gid},'cistern-helm:16:uncommon',0)`)
        .rejects.toMatchObject({ code: '23514' });
      await q`rollback to savepoint unknown_tier`;
      throw rollback;
    })).rejects.toBe(rollback);
  });
});

describe('level-30 activation cutover', () => {
  it('uses largest remainders with the agreed order and preserves already valid allocations', async () => {
    const points = { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 };
    await sql.begin(async q => {
      const [row] = await q`select private.pve30_normalize_allocations(${q.json(points)}, 7) as normalized,
        private.pve30_normalize_allocations(${q.json(points)}, 11) as retained`;
      expect(row.normalized).toEqual({ strength: 2, agility: 2, vitality: 1, endurance: 1, precision: 1 });
      expect(row.retained).toEqual(points);
    });
  });

  it('activates once at a settled boundary, clamps old owners and records their private adjustment', async () => {
    const owner = await character(31);
    const points = { strength: 60, agility: 15, vitality: 30, endurance: 15, precision: 30 };
    const rollback = new Error('rollback activation fixture');
    await expect(sql.begin(async q => {
      // The rules-version mirror (SQL21) is a deferred constraint trigger that runs at commit; this fixture rolls back,
      // so run deferred triggers immediately to let the owner state read the activated version inside the transaction.
      await q`set constraints all immediate`;
      await q`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
      await q`update private.rules_versions set active=false where active`;
      await q`update private.rules_versions set active=true where version='v3'`;
      await q`update public.gladiators set xp=40,earned_points=150,unspent_points=0,peak_strength=135,league='gold',
        look_skin_refund='ashroad-ronin' where id=${owner.gid}`;
      await q`update public.builds set current_build=jsonb_set(current_build,'{allocations}',${q.json(points)}) where gladiator_id=${owner.gid}`;
      await q`update private.coordinator set dungeon_targeting_from_slot=(
        select processed_slot_index+1 from public.gladiators where id=${owner.gid}
      ) where singleton`;
      const [first] = await q`select private.activate_pve30() as receipt`;
      const [again] = await q`select private.activate_pve30() as receipt`;
      expect(first.receipt).toMatchObject({ ok: true, version: 'v4', adjusted: 1, replayed: false });
      expect(again.receipt).toEqual({ ...first.receipt, replayed: true });
      const [gladiator] = await q`select level::int,xp::int,earned_points::int,unspent_points::int,league,peak_strength::int
        from public.gladiators where id=${owner.gid}`;
      expect(gladiator).toEqual({ level: 30, xp: 0, earned_points: 140, unspent_points: 0, league: 'gold', peak_strength: 135 });
      const [adjustment] = await q`select adjustment from public.pve30_adjustments where gladiator_id=${owner.gid}`;
      expect(adjustment.adjustment).toEqual({ oldLevel: 31, oldEarned: 150, adjustedAllocation: true, removedGear: false, canceledBuild: false });
      expect(await q`select 1 from public.attribute_resets where gladiator_id=${owner.gid}`).toHaveLength(1);
      await q`select set_config('request.jwt.claim.sub',${owner.id},true)`;
      await q`set local role authenticated`;
      const [{ state }] = await q`select state from public.owner_state where owner_id=${owner.id}`;
      expect(state).toMatchObject({ rulesVersion: 'v4', dungeonTargetingAvailable: true,
        progression: { level: 30, xp: 0, earnedAttributePoints: 140 },
        progressionCapAdjustment: adjustment.adjustment, looks: {
          banner: null, pet: null, owned: [], bagSlotsBought: 0, skin: null, refundedSkin: 'ashroad-ronin',
        } });
      throw rollback;
    })).rejects.toBe(rollback);
  });
});

describe('v4 dungeon grouping and rewards', () => {
  it.each([
    { humans: 4, expected: [2, 2], mode: 'challenge', targeting: false },
    { humans: 1, expected: [1], mode: 'standard', targeting: false },
    { humans: 2, expected: [2], mode: 'challenge', targeting: true },
  ])(
    'groups $humans challenge entrants and settles each member under the frozen $mode (strategy $targeting)',
    async ({ humans, expected, mode, targeting }) => {
      const [{ current }] = await sql`select (private.planning_now_ms()/${SLOT})::int as current`;
      const slot = current - ((current - 1) % 3) - 3;
      await resetWorld(slot - 1);
      await retainV4();
      const choice = { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge' };
      const owners = await Promise.all(Array.from({ length: humans }, () => fighter({ firstSlot: slot,
        schedule: { morning: { kind: 'rest' }, afternoon: choice, evening: { kind: 'rest' } },
      })));
      await sql`update public.gladiators set level=17 where id in ${sql(owners.map(owner => owner.gid))}`;
      await activate();
      if (targeting) {
        const priority = 'hardest-hitter';
        await sql`update private.coordinator set dungeon_targeting_from_slot=${slot} where singleton`;
        await sql`update public.builds set current_build=current_build||${sql.json({ targetPriority: priority })}
          where gladiator_id=${owners[0].gid}`;
      }
      const token = await coordinatorLease();
      expect(await runBoundary(slot, token)).toMatchObject({ status: 'complete' });
      const groups = await sql`select r.dungeon_mode,r.assignment,(select count(*)::int from private.dungeon_run_members m where m.run_id=r.run_id) as humans
        from private.dungeon_runs r where r.slot_index=${slot} order by r.run_id`;
      expect(groups.map(row => row.humans)).toEqual(expected);
      expect(groups.every(row => row.dungeon_mode === mode)).toBe(true);
      if (targeting) {
        expect(groups[0].assignment).toMatchObject({ dungeonTargetingVersion: 1, dungeonMode: 'challenge',
          seats: expect.arrayContaining([
            expect.objectContaining({ gladiatorId: owners[0].gid, targetPriority: 'hardest-hitter' }),
            expect.objectContaining({ gladiatorId: owners[1].gid, targetPriority: 'lowest-health' }),
          ]) });
      } else for (const group of groups) expect(group.assignment).not.toHaveProperty('dungeonTargetingVersion');
      const activities = await sql`select dungeon_challenge_fallback from public.activities where slot_index=${slot}`;
      expect(activities.every(row => row.dungeon_challenge_fallback === (humans === 1))).toBe(true);

      const results = () => sql`select a.id,a.status,a.summary,outcome.value as outcome
        from public.activities a
        join private.dungeon_run_members m on m.activity_id=a.id
        left join private.dungeon_results d on d.run_id=m.run_id
        left join lateral jsonb_array_elements(d.plan->'outcomes') outcome(value)
          on outcome.value->>'activityId'=a.id::text
        where a.slot_index=${slot}`;
      let settled = await results();
      for (let wave = 0; wave < 16 && settled.some(row => row.status !== 'completed'); wave++) {
        expect(await settleDue(slot, token)).toMatchObject({ failed: 0, conflicts: 0, unrecorded: 0 });
        settled = await results();
      }
      expect(settled).toHaveLength(humans);
      for (const member of settled) {
        expect(member).toMatchObject({ status: 'completed', outcome: { activityId: member.id },
          summary: { resolvedKind: 'dungeon', dungeon: { id: 'siltgate-cistern',
            dungeonMode: mode, challengeFallback: humans === 1 } } });
        expect(member.summary.rewards).toMatchObject({ xp: member.outcome.rewards.xp, money: member.outcome.rewards.money });
      }
    },
  );
});
