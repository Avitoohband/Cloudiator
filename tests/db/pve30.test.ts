import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetIdentity, sql } from '../fixtures/db.ts';
import { advance, completePreparations, coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT, TTR } from '../fixtures/boundary.ts';
import type { ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { CATALOG_V2, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { applyXp, planInventoryGrant, type Progression } from '../../supabase/functions/_shared/domain/inventory.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';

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

  it('accepts every PvE drop exactly as the worker grants it', async () => {
    // Hotfix 2026-12-04: the worker's float rounding gave stormglass-shield:25:uncommon armor 9.77 where SQL expects 9.78, so
    // settlement refused the grant on every attempt. Each drop goes through the worker's own grant planner, as at settlement.
    const drops = Object.values(CATALOG_V2.items).filter(item => (PVE_TEMPLATES as Record<number, readonly string[]>)[item.tier]?.includes(item.templateId));
    expect(drops).toHaveLength(126);
    const granted = drops.map(item => planInventoryGrant([], [{ catalogId: item.id, catalogVersion: 'v2', quantity: 1, origin: 'expedition' }],
      CATALOG_V1, RULES_V4).retained[0]);
    const rejected = await sql.begin(async q => {
      await q`set local role service_role`;
      return q`select entry->>'catalogId' as id from jsonb_array_elements(${q.json(granted)}::jsonb) as inputs(entry)
        where private.pve30_item_matches(entry) is not true`;
    });
    expect(rejected.map(row => row.id)).toEqual([]);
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

// Shared by the level 30 (SQL67) and level 17 (SQL69) armor cases.
const RARITIES = ['common', 'uncommon', 'rare'] as const;
const piece = (template: string, tier: number, rarity: string, weight: number, armor: number) => ({
  catalogId: `${template}:${tier}:${rarity}`, catalogVersion: 'v2', tier, rarity, quantity: 1, binding: 'bound', origin: 'expedition',
  stats: { damage: 0, intervalMs: 0, weight, armor, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } },
});
const insert = (q: TransactionSql, owner: Owner, item: ReturnType<typeof piece> & { reservation?: unknown }) => q<{ item: { stats: { armor: number } } }[]>`
  insert into public.item_instances(id,gladiator_id,item) select ids.id,${owner.gid},
    ${q.json({ reservation: null, ...item } as never)}::jsonb||jsonb_build_object('id',ids.id,'ownerId',${owner.gid}::text)
  from (select gen_random_uuid() as id) ids returning id,item`;
const armorDataStep = (file: string, number: number) => {
  const source = readFileSync(new URL(`../../supabase/sql/${file}`, import.meta.url), 'utf8');
  const parts = source.split(new RegExp(`^-- (?:BEGIN|END) SQL${number} DATA STEP$`, 'm'));
  expect(parts).toHaveLength(3);
  return parts[1];
};

describe('level 30 armor (2.0.3)', () => {
  // Avi, 11 Dec 2026: "the level 30 shield has the same stats as the level 27, should be better". Summit Shield 9 → 9.5, Summit Plate
  // 14 → 15, Crest Boots 5 → 5.5 (Common; Uncommon ×1.15, Rare ×1.30, rounded half away from zero), and owned pieces rise too.
  const ARMOR = [
    ['summit-shield', 5, [9, 10.35, 11.7], [9.5, 10.93, 12.35]],
    ['summit-plate', 11, [14, 16.1, 18.2], [15, 17.25, 19.5]],
    ['crest-boots', 4, [5, 5.75, 6.5], [5.5, 6.33, 7.15]],
  ] as const;
  const dataStep = () => armorDataStep('67-level-30-armor.sql', 67);
  const rollback = new Error('rollback level 30 armor fixture');

  it('accepts both the original and the raised level 30 armor and rejects any other value', async () => {
    const items = ARMOR.flatMap(([template, weight, original, raised]) => RARITIES.flatMap((rarity, r) => [
      { valid: true, item: piece(template, 30, rarity, weight, original[r]) },
      { valid: true, item: piece(template, 30, rarity, weight, raised[r]) },
      { valid: false, item: piece(template, 30, rarity, weight, raised[r] + 0.01) },
    ]));
    const wrong = await sql.begin(async q => {
      await q`set local role service_role`;
      return q`select entry->'item'->>'catalogId' as id, entry->'item'->'stats'->>'armor' as armor
        from jsonb_array_elements(${q.json(items as never)}::jsonb) as inputs(entry)
        where private.pve30_item_matches(entry->'item') is distinct from (entry->>'valid')::boolean`;
    });
    expect(wrong).toEqual([]);
  });

  it('stores a late grant of the original level 30 armor with the raised armor, and leaves level 27 alone', async () => {
    const owner = await character(30);
    await expect(sql.begin(async q => {
      for (const [template, weight, original, raised] of ARMOR) {
        for (const [r, rarity] of RARITIES.entries()) {
          const [row] = await insert(q, owner, piece(template, 30, rarity, weight, original[r]));
          expect(row.item.stats.armor, `${template}:${rarity}`).toBe(raised[r]);
        }
      }
      const [bastion] = await insert(q, owner, piece('bastion-shield', 27, 'common', 5, 9));
      expect(bastion.item.stats.armor).toBe(9);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('raises owned level 30 pieces once, worn ones too, and changes nothing else', async () => {
    const owner = await character(30);
    await expect(sql.begin(async q => {
      // Rows from before SQL67: the insert trigger is off while they are made.
      await q`alter table public.item_instances disable trigger raise_level_30_armor`;
      const [worn] = await insert(q, owner, { ...piece('summit-plate', 30, 'rare', 11, 18.2), reservation: { kind: 'equipment', referenceId: owner.gid } });
      const [boots] = await insert(q, owner, piece('crest-boots', 30, 'uncommon', 4, 5.75));
      const [raisedAlready] = await insert(q, owner, piece('summit-shield', 30, 'common', 5, 9.5));
      const [bastion] = await insert(q, owner, piece('bastion-shield', 27, 'rare', 5, 11.7));
      await q`set constraints public.project_changed_character immediate`;
      await q`alter table public.item_instances enable trigger raise_level_30_armor`;
      const ids = [worn, boots, raisedAlready, bastion].map(row => (row as unknown as { id: string }).id);
      const read = async () => (await q<{ id: string; item: { stats: { armor: number } } }[]>`
        select id,item from public.item_instances where id = any(${ids}::uuid[])`).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      const before = await read();
      await q.unsafe(dataStep());
      const after = await read();
      expect(after.map(row => row.item.stats.armor)).toEqual([19.5, 6.33, 9.5, 11.7]);
      const withoutArmor = (item: { stats: { armor: number } }) => ({ ...item, stats: { ...item.stats, armor: null } });
      expect(after.map(row => withoutArmor(row.item))).toEqual(before.map(row => withoutArmor(row.item)));
      await q.unsafe(dataStep());
      expect(await read()).toEqual(after);
      // The guards are back on: even a change back to the (still valid) original armor is refused.
      await q`savepoint guard`;
      await expect(q`update public.item_instances set item=jsonb_set(item,'{stats,armor}','5.75') where id=${ids[1]}`).rejects.toThrow('immutable item');
      await q`rollback to savepoint guard`;
      throw rollback;
    })).rejects.toBe(rollback);
  });
});

describe('level 17 armor (2.0.4)', () => {
  // Avi, 16 Dec 2026: "make sure level 30 is better. check for all items". Level 17 Sluiceplate and Mooring Boots had the level 10 Heavy
  // armor's and Heavy boots' armor; he chose 12 → 12.5 and 4 → 4.25 (Common; Uncommon ×1.15, Rare ×1.30), owned pieces too.
  const ARMOR = [
    ['sluiceplate', 11, [12, 13.8, 15.6], [12.5, 14.38, 16.25]],
    ['mooring-boots', 4, [4, 4.6, 5.2], [4.25, 4.89, 5.53]],
  ] as const;
  const dataStep = () => armorDataStep('69-level-17-armor.sql', 69);
  const rollback = new Error('rollback level 17 armor fixture');

  it('accepts both the original and the raised level 17 armor, still accepts both level 30 values, and rejects any other value', async () => {
    const items = ARMOR.flatMap(([template, weight, original, raised]) => RARITIES.flatMap((rarity, r) => [
      { valid: true, item: piece(template, 17, rarity, weight, original[r]) },
      { valid: true, item: piece(template, 17, rarity, weight, raised[r]) },
      { valid: false, item: piece(template, 17, rarity, weight, raised[r] + 0.01) },
    ]));
    items.push({ valid: true, item: piece('summit-plate', 30, 'rare', 11, 18.2) }, { valid: true, item: piece('summit-plate', 30, 'rare', 11, 19.5) },
      { valid: false, item: piece('ashvault-plate', 22, 'common', 11, 12.5) });
    const wrong = await sql.begin(async q => {
      await q`set local role service_role`;
      return q`select entry->'item'->>'catalogId' as id, entry->'item'->'stats'->>'armor' as armor
        from jsonb_array_elements(${q.json(items as never)}::jsonb) as inputs(entry)
        where private.pve30_item_matches(entry->'item') is distinct from (entry->>'valid')::boolean`;
    });
    expect(wrong).toEqual([]);
  });

  it('stores a late grant of the original level 17 armor with the raised armor, leaves level 22 alone and still raises level 30', async () => {
    const owner = await character(17);
    await expect(sql.begin(async q => {
      for (const [template, weight, original, raised] of ARMOR) {
        for (const [r, rarity] of RARITIES.entries()) {
          const [row] = await insert(q, owner, piece(template, 17, rarity, weight, original[r]));
          expect(row.item.stats.armor, `${template}:${rarity}`).toBe(raised[r]);
        }
      }
      const [ashvault] = await insert(q, owner, piece('ashvault-plate', 22, 'common', 11, 13));
      expect(ashvault.item.stats.armor).toBe(13);
      const [summit] = await insert(q, owner, piece('summit-plate', 30, 'common', 11, 14));
      expect(summit.item.stats.armor).toBe(15);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('raises owned level 17 pieces once, worn ones too, and changes nothing else', async () => {
    const owner = await character(17);
    await expect(sql.begin(async q => {
      // Rows from before SQL69: the insert trigger is off while they are made.
      await q`alter table public.item_instances disable trigger raise_level_17_armor`;
      const [worn] = await insert(q, owner, { ...piece('sluiceplate', 17, 'rare', 11, 15.6), reservation: { kind: 'equipment', referenceId: owner.gid } });
      const [boots] = await insert(q, owner, piece('mooring-boots', 17, 'uncommon', 4, 4.6));
      const [raisedAlready] = await insert(q, owner, piece('sluiceplate', 17, 'common', 11, 12.5));
      const [helm] = await insert(q, owner, piece('cistern-helm', 17, 'rare', 4, 8.45));
      await q`set constraints public.project_changed_character immediate`;
      await q`alter table public.item_instances enable trigger raise_level_17_armor`;
      const ids = [worn, boots, raisedAlready, helm].map(row => (row as unknown as { id: string }).id);
      const read = async () => (await q<{ id: string; item: { stats: { armor: number } } }[]>`
        select id,item from public.item_instances where id = any(${ids}::uuid[])`).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      const before = await read();
      await q.unsafe(dataStep());
      const after = await read();
      expect(after.map(row => row.item.stats.armor)).toEqual([16.25, 4.89, 12.5, 8.45]);
      const withoutArmor = (item: { stats: { armor: number } }) => ({ ...item, stats: { ...item.stats, armor: null } });
      expect(after.map(row => withoutArmor(row.item))).toEqual(before.map(row => withoutArmor(row.item)));
      await q.unsafe(dataStep());
      expect(await read()).toEqual(after);
      // The guards are back on: even a change back to the (still valid) original armor is refused.
      await q`savepoint guard`;
      await expect(q`update public.item_instances set item=jsonb_set(item,'{stats,armor}','4.6') where id=${ids[1]}`).rejects.toThrow('immutable item');
      await q`rollback to savepoint guard`;
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('ships M60 generated by db pull and completed verbatim from 69-level-17-armor.sql, its data step included, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, loses an ACL, the replay block or the data step, adds any other
    // statement, or loses its place after M59.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_level_17_armor.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_level_17_armor\.sql$/);
    expect(all[58]).toBe('20261211175950_potions_place.sql');
    expect(all[59]).toBe(files[0]);
    const m60 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m60).not.toContain('\r');
    const header = m60.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull level_17_armor --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/69-level-17-armor.sql', 'M01-M59']) expect(header, token).toContain(token);
    const source = readFileSync(new URL('../../supabase/sql/69-level-17-armor.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const armor = source.match(/\nbegin;\n\n(-- BEGIN SQL69 RESTATEMENTS\n[^]*?\n)\ncommit;\n$/)![1];
    for (const token of ['-- BEGIN SQL69 DATA STEP', 'set constraints public.project_changed_character immediate;',
      'grant execute on function private.level_17_armor(jsonb) to service_role;',
      'revoke all on function private.raise_level_17_armor() from public,anon,authenticated,service_role;']) expect(armor, token).toContain(token);
    expect(m60.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 69-level-17-armor.sql's sections 1-5, verbatim, its data step included.\n" + armor
      + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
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

// Patch 2.0.1, M47 (supabase/sql/55-pve30-in-flight.sql). Production, 2026-12-02: each of the last 18 slots had 3-15 Training,
// expedition or dungeon activities still in progress (players plan PvE in every phase; bots train every evening), so M46's
// private.activate_pve30(), which refused while any such activity was not completed, could never run at release step 8b. Avi chose
// "fix the switch": work already running finishes under its own frozen rules version, then is capped at level 30 and 140 base points,
// so the v4 progression guard (private.guard_pve30_progression, 23514) never refuses its settlement. Each case names the change it
// would catch.
describe('level-30 activation with work in progress', () => {
  /** A historical morning: the published slot whose work is still in progress at the switch. */
  const S = 300;
  const ROLLBACK = new Error('rollback in-progress fixture');
  const clockDefinition = async () => (await sql`
    select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition as string;
  /** A test-only clock stand-in inside `q`; each caller restores the captured definition and checks it byte for byte. */
  const setClock = (q: TransactionSql, ms: number) => q.unsafe(`create or replace function private.planning_now_ms() returns bigint
    language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  /** Inside `q`: `version` active, v3 retained beside the inactive v4 of beforeEach. The SQL21 mirror trigger is deferred: run it now. */
  async function rules(q: TransactionSql, version: 'v3' | 'v4') {
    await q`set constraints all immediate`;
    await q`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
    await q`update private.rules_versions set active=false where active`;
    await q`update private.rules_versions set active=true where version=${version}`;
  }
  type Kind = 'training' | 'expedition' | 'dungeon';
  const requested = (kind: Kind) => kind === 'training' ? { kind }
    : kind === 'expedition' ? { kind, expeditionId: 'woodland' } : { kind, dungeonId: 'wolf-den' };
  /** One activity of slot S for `gid`, still in progress (status active, debited), as its boundary published it. */
  const inProgress = (q: TransactionSql, gid: string, kind: Kind) => q<{ id: string }[]>`
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited)
    values(${gid},${S},${S * SLOT},${(S + 1) * SLOT},${q.json(requested(kind) as never)},${kind},'active',true) returning id`;
  const gladiators = (q: Sql, ids: string[]) => q`select id,level::int,xp::int,earned_points::int as earned,
    unspent_points::int as unspent from public.gladiators where id in ${q(ids)}`;

  it('activates while a v3 Training and a v3 expedition of the published slot are still in progress', async () => {
    // Would catch: M46's refusal (55000) while any Training, expedition, dungeon or Deep activity was not completed.
    const trainer = await character(35);
    const traveler = await character(31);
    const before = await clockDefinition();
    await expect(sql.begin(async q => {
      await rules(q, 'v3');
      await setClock(q, S * SLOT + 60_000);
      await q`update private.coordinator set published_slot=${S} where singleton`;
      await q`update public.gladiators set earned_points=141 where id=${trainer.gid}`;
      await inProgress(q, trainer.gid, 'training');
      await inProgress(q, traveler.gid, 'expedition');
      const [{ receipt }] = await q`select private.activate_pve30() as receipt`;
      expect(receipt).toMatchObject({ ok: true, version: 'v4', activationSlot: S + 1, adjusted: 2, adjustedBots: 0, replayed: false });
      expect(await q`select version from private.rules_versions where active`).toEqual([{ version: 'v4' }]);
      // The work in progress is left as it is: the next boundary settles it under its own frozen version.
      expect(await q`select resolved_kind as kind,status from public.activities where slot_index=${S} order by resolved_kind`)
        .toEqual([{ kind: 'expedition', status: 'active' }, { kind: 'training', status: 'active' }]);
      const clamped = await gladiators(q, [trainer.gid, traveler.gid]);
      expect(clamped.map(({ level, xp, earned }) => ({ level, xp, earned })).sort((a, b) => a.earned - b.earned))
        .toEqual([{ level: 30, xp: 0, earned: 10 }, { level: 30, xp: 0, earned: 140 }]);
      throw ROLLBACK;
    })).rejects.toBe(ROLLBACK);
    expect(await clockDefinition()).toBe(before);
  });

  it('still refuses while a boundary is open', async () => {
    // Would catch: dropping the settled-boundary refusal together with the in-progress one.
    const trainer = await character(35);
    const before = await clockDefinition();
    await expect(sql.begin(async q => {
      await rules(q, 'v3');
      await setClock(q, S * SLOT + 60_000);
      await q`update private.coordinator set published_slot=${S} where singleton`;
      await inProgress(q, trainer.gid, 'training');
      await q`insert into private.boundaries(slot_index,cutoff_ms,rules_version,status,opened_at_ms,updated_at_ms)
        values(${S + 1},${(S + 1) * SLOT},'v3','running',${S * SLOT},${S * SLOT})`;
      await q`select private.activate_pve30()`;
    })).rejects.toMatchObject({ code: '55000', message: 'level-30 activation requires a settled boundary' });
    expect(await clockDefinition()).toBe(before);
    expect(await sql`select version from private.rules_versions where active`).toEqual([{ version: 'v1' }]);
  });

  it.each(([
    // Would catch: M46 credited a v3 snapshot's points uncapped (1000000000 - earned) after the switch, above 140 (23514).
    // A real v3 snapshot holds 0 or 1 point; 3 shows the cap is what is left of 140, not the frozen points.
    { label: 'grants a v3 Training settled after the switch only what is left of 140', frozen: 'v3', active: 'v4', level: 30, earned: 138, points: 3, granted: 2 },
    { label: 'grants nothing to a v3 Training whose gladiator is at 140 after the switch', frozen: 'v3', active: 'v4', level: 30, earned: 140, points: 1, granted: 0 },
    // Unchanged: a v4 Training keeps its level allowance (126 at level 29); a v3 Training before the switch is not capped here.
    { label: 'keeps the v4 Training level allowance', frozen: 'v4', active: 'v4', level: 29, earned: 125, points: 3, granted: 1 },
    { label: 'keeps a v3 Training uncapped before the switch', frozen: 'v3', active: 'v3', level: 35, earned: 141, points: 1, granted: 1 },
  ] as const).map(training => [training.label, training] as const))('%s', async (_label, { frozen, active, level, earned, points, granted }) => {
    const owner = await character(level);
    await expect(sql.begin(async q => {
      await q`update public.gladiators set earned_points=${earned},unspent_points=4 where id=${owner.gid}`;
      await rules(q, active);
      const [{ id }] = await inProgress(q, owner.gid, 'training');
      await q`insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version)
        values(${id},${q.json({ trainingPoints: points })},'seed',${frozen})`;
      const [{ result }] = await q`select private.settle_rewards(${id}) as result`;
      expect(result.rewards.attributePoints).toBe(granted);
      expect(await gladiators(q, [owner.gid])).toEqual([{ id: owner.gid, level, xp: 0, earned: earned + granted, unspent: 4 + granted }]);
      throw ROLLBACK;
    })).rejects.toBe(ROLLBACK);
  });

  /**
   * Inside `q`: a frozen trip for `gid` at S whose plan is `plan` (null: an unversioned v1 plan), awarding `award` XP and no loot.
   * An expedition plan, or a one-member Wolf Den result with its run and jobs. Catalog v1, so no v2 grant check applies.
   */
  async function frozenTrip(q: TransactionSql, kind: 'expedition' | 'dungeon', gid: string, plan: 'v3' | 'v4' | null, award: number) {
    const [{ id }] = await inProgress(q, gid, kind);
    const rewards = { money: 4, xp: award, loot: [] };
    const versioned = { ...(plan ? { rulesVersion: plan } : {}), catalogVersion: 'v1' };
    if (kind === 'expedition') {
      await q`insert into private.expedition_plans(activity_id,plan) values(${id},${q.json({ ...versioned, success: true, rewards } as never)})`;
      return { id, rewards };
    }
    const run = `dungeon:${S}:wolf-den:1`;
    const [{ grouping }] = await q`insert into private.jobs(kind,dedupe_key,slot_index,input,rules_version,due_at_ms)
      values('pair',${'pve30-in-flight:pair:' + id},${S},'{}'::jsonb,${plan ?? 'v1'},${S * SLOT}) returning id as grouping`;
    const [{ simulation }] = await q`insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,input,rules_version,due_at_ms)
      values('simulation',${'pve30-in-flight:simulation:' + id},${S},${gid},'{}'::jsonb,${plan ?? 'v1'},${S * SLOT}) returning id as simulation`;
    await q`insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms,dungeon_mode)
      values(${run},${grouping},${S},'wolf-den','seed','{}'::jsonb,${S * SLOT},'standard')`;
    await q`insert into private.dungeon_run_members(activity_id,run_id,seat) values(${id},${run},0)`;
    await q`insert into private.dungeon_results(run_id,simulation_job_id,plan,created_at_ms) values(${run},${simulation},${q.json({
      ...versioned, fights: [{ ordinal: 4, won: true }],
      outcomes: [{ activityId: id, gladiatorId: gid, result: 'victory', success: true, rewards }] } as never)},${S * SLOT})`;
    return { id, rewards };
  }
  /** The worker's settlement input (database.ts settle): the reward, the current progression as its baseline, an empty grant. */
  async function prepared(q: TransactionSql, gid: string, rewards: object, progression: Progression) {
    const [{ value }] = await q`select jsonb_build_object('progressionBaseline',jsonb_build_object('level',g.level,'xp',g.xp),
      'grant',jsonb_build_object('baseline',jsonb_build_object('items',(select coalesce(jsonb_object_agg(i.id::text,i.item->'quantity'),'{}'::jsonb)
          from public.item_instances i where i.gladiator_id=g.id),'peakStrength',g.peak_strength),
        'plan',jsonb_build_object('retained','[]'::jsonb,'stacked','[]'::jsonb,'rejected','[]'::jsonb,'overflowMoney',0,'overflow','[]'::jsonb),
        'peakStrength',g.peak_strength)) as value from public.gladiators g where g.id=${gid}`;
    return { ...value, rewards, progression };
  }
  const settleTrip = async (q: TransactionSql, kind: 'expedition' | 'dungeon', id: string, input: object) => (kind === 'expedition'
    ? await q`select private.expedition_rewards(${id},${q.json(input as never)}) as result`
    : await q`select private.dungeon_rewards(${id},${q.json(input as never)}) as result`)[0].result;
  const RULES = { v1: RULES_V1, v3: RULES_V3, v4: RULES_V4 } as const;
  const trips = [
    // Would catch: M46 wrote a pre-switch trip's level 31, or level 30 with XP, after the switch: the v4 guard refused it (23514).
    { label: 'caps a v3 trip that passes level 30 after the switch', plan: 'v3', active: 'v4', from: { level: 30, xp: 0 }, award: 3050, written: { level: 30, xp: 0 } },
    { label: 'caps a v3 trip that ends at level 30 with XP after the switch', plan: 'v3', active: 'v4', from: { level: 29, xp: 2850 }, award: 100, written: { level: 30, xp: 0 } },
    { label: 'caps an unversioned plan after the switch', plan: null, active: 'v4', from: { level: 30, xp: 0 }, award: 40, written: { level: 30, xp: 0 } },
    // Unchanged: below the cap, before the switch, and a v4 plan.
    { label: 'writes a low-level v3 trip as prepared after the switch', plan: 'v3', active: 'v4', from: { level: 10, xp: 50 }, award: 120, written: { level: 10, xp: 170 } },
    { label: 'writes a v3 trip as prepared before the switch', plan: 'v3', active: 'v3', from: { level: 30, xp: 0 }, award: 3050, written: { level: 31, xp: 50 } },
    { label: 'writes a v4 trip as prepared', plan: 'v4', active: 'v4', from: { level: 29, xp: 2850 }, award: 100, written: { level: 30, xp: 0 } },
  ] as const;
  it.each((['expedition', 'dungeon'] as const).flatMap(kind => trips.map(trip => [`${kind}: ${trip.label}`, { ...trip, kind }] as const)))(
    '%s', async (_label, { kind, plan, active, from, award, written }) => {
      const owner = await character(from.level);
      // The worker prepares progression under the plan's own rules from the current level and XP (database.ts settle).
      const progression = applyXp(from.level, from.xp, award, RULES[plan ?? 'v1']);
      await expect(sql.begin(async q => {
        await q`update public.gladiators set xp=${from.xp} where id=${owner.gid}`;
        await rules(q, active);
        const trip = await frozenTrip(q, kind, owner.gid, plan, award);
        const result = await settleTrip(q, kind, trip.id, await prepared(q, owner.gid, trip.rewards, progression));
        // The settlement still reports the XP the trip awarded.
        expect(result.rewards.xp).toBe(award);
        const [row] = await gladiators(q, [owner.gid]);
        expect({ level: row.level, xp: row.xp }).toEqual(written);
        throw ROLLBACK;
      })).rejects.toBe(ROLLBACK);
    },
  );

  it.each(['expedition', 'dungeon'] as const)('%s: still refuses a v4 plan whose progression is not capped', async kind => {
    // Would catch: the in-progress cap also overwriting (and so accepting) a v4 plan's uncapped progression.
    const owner = await character(29);
    await expect(sql.begin(async q => {
      await q`update public.gladiators set xp=2850 where id=${owner.gid}`;
      await rules(q, 'v4');
      const trip = await frozenTrip(q, kind, owner.gid, 'v4', 100);
      await settleTrip(q, kind, trip.id, await prepared(q, owner.gid, trip.rewards, { level: 30, xp: 50 }));
    })).rejects.toMatchObject({ message: 'invalid capped progression' });
  });

  it('settles the switched slot end to end: v3 Training and expeditions in progress finish under v3, then are capped', async () => {
    // Would catch, with the real v3 executors and worker: M46's refusal at the switch, and the v4 guard refusing (23514) a settlement
    // job of the switched slot, which leaves the job to the operator and the next boundary waiting.
    await resetWorld(S - 1);
    await retainV4();
    await sql.begin(q => rules(q, 'v3'));
    const morning = (choice: Record<string, unknown>) => ({ morning: choice, afternoon: { kind: 'rest' }, evening: { kind: 'rest' } });
    const trainer = await fighter({ firstSlot: S, schedule: morning({ kind: 'training' }) });
    const over = await fighter({ firstSlot: S, schedule: morning({ kind: 'expedition', expeditionId: 'woodland' }) });
    const near = await fighter({ firstSlot: S, schedule: morning({ kind: 'expedition', expeditionId: 'woodland' }) });
    // Over the cap (Training at level 35 still earns a point below 10 + 4 × 35), over it by level, and 1 XP below level 30.
    const setups = [[trainer, 35, 0, 141], [over, 31, 0, 140], [near, 29, 2899, 126]] as const;
    for (const [owner, level, xp, earned] of setups) {
      await sql`update public.gladiators set level=${level},xp=${xp},earned_points=${earned},unspent_points=0 where id=${owner.gid}`;
      await sql`update public.builds set current_build=jsonb_set(current_build,'{allocations}',${sql.json({
        strength: 60, agility: 15, vitality: 30, endurance: 15, precision: earned - 120 })}) where gladiator_id=${owner.gid}`;
    }
    const ids = [trainer.gid, over.gid, near.gid];
    const token = await coordinatorLease();
    expect(await advance(S, token)).toMatchObject({ wait: 'preparation' });
    await completePreparations();
    expect(await advance(S, token)).toMatchObject({ status: 'complete' });
    const work = () => sql`select a.gladiator_id as gid,a.resolved_kind as kind,a.status,s.rules_version as frozen,a.summary
      from public.activities a join private.activity_snapshots s on s.activity_id=a.id where a.slot_index=${S}`;
    expect((await work()).map(({ kind, status, frozen }) => `${kind} ${status} ${frozen}`).sort())
      .toEqual(['expedition active v3', 'expedition active v3', 'training active v3']);

    const original = await clockDefinition();
    try {
      // The switch at minute 1 of the published slot S. The clock stand-in is restored inside the same transaction.
      const receipt = await sql.begin(async q => {
        await setClock(q, S * SLOT + 60_000);
        const [{ receipt: activation }] = await q`select private.activate_pve30() as receipt`;
        await q.unsafe(original);
        return activation;
      });
      expect(await clockDefinition()).toBe(original);
      expect(receipt).toMatchObject({ ok: true, version: 'v4', activationSlot: S + 1, adjusted: 2, replayed: false });

      // The next boundary opens under v4 and the worker drains the switched slot under its frozen v3.
      await runBoundary(S + 1, token);
      let rows = await work();
      for (let wave = 0; wave < 16 && rows.some(row => row.status !== 'completed'); wave++) {
        expect(await settleDue(S + 1, token)).toMatchObject({ failed: 0, conflicts: 0, unrecorded: 0 });
        rows = await work();
      }
      expect(await advance(S + 1, token)).toMatchObject({ status: 'complete' });
      expect(await sql`select rules_version from private.boundaries where slot_index=${S + 1}`).toEqual([{ rules_version: 'v4' }]);
      expect(await sql`select kind,status from private.jobs where slot_index=${S} and status<>'completed'`).toEqual([]);
      const byGladiator = Object.fromEntries(rows.map(row => [row.gid, row]));
      expect(byGladiator[trainer.gid]).toMatchObject({ status: 'completed', summary: { resolvedKind: 'training', rewards: { attributePoints: 0 } } });
      for (const traveler of [over, near]) {
        expect(byGladiator[traveler.gid]).toMatchObject({ status: 'completed',
          summary: { resolvedKind: 'expedition', success: true, rewards: { xp: RULES_V3.expeditionRewards.woodland.xp } } });
      }
      // Caps held: level 30 with no XP, at most 140 base points, nothing unspent beyond what was earned.
      expect(Object.fromEntries((await gladiators(sql, ids)).map(({ id, level, xp, earned, unspent }) => [id, { level, xp, earned, unspent }])))
        .toEqual({ [trainer.gid]: { level: 30, xp: 0, earned: 140, unspent: 0 }, [over.gid]: { level: 30, xp: 0, earned: 140, unspent: 0 },
          [near.gid]: { level: 30, xp: 0, earned: 126, unspent: 0 } });
    } finally {
      // The committed activation belongs to this fixture only; resetWorld does not clear it.
      await sql`delete from private.pve30_activation`;
    }
  }, 180_000);

  it('ships M47 completed from 55-pve30-in-flight.sql: the four functions as the source states them, each with its source ACL, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, loses or misplaces an ACL statement, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_pve30_in_flight.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_pve30_in_flight\.sql$/);
    // The 47th migration, after M46 (2.0.1's Quality Evaluation Lead).
    expect(all[45]).toBe('20261202135417_quality_title.sql');
    expect(all[46]).toBe(files[0]);
    const m47 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m47).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/55-pve30-in-flight.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m47.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull pve30_in_flight --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/55-pve30-in-flight.sql', 'M01-M46']) expect(header, token).toContain(token);
    const topLevel = m47.replace(/(\$\w*\$)[^]*?\1/g, '$body$').replace(/--[^\n]*/g, '');
    expect(topLevel).not.toMatch(/^\s*(?:begin|commit|rollback|end)\s*;/im);
    expect(topLevel).not.toMatch(/^\s*(?:insert|update|delete|truncate|call|perform|select|alter|drop|create table|create trigger)\b/im);

    // The source's four functions, each body character for character, in the generated order, and no other.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], start: match.index!, end: match.index! + match[0].length }));
    const expected = Object.fromEntries(definitions(source).map(({ name, body }) => [name, body]));
    expect(Object.keys(expected).sort()).toEqual(['private.activate_pve30', 'private.dungeon_rewards', 'private.expedition_rewards', 'private.settle_rewards']);
    const shipped = definitions(m47);
    expect(shipped.map(({ name }) => name)).toEqual(['private.activate_pve30', 'private.dungeon_rewards', 'private.expedition_rewards', 'private.settle_rewards']);
    for (const { name, body } of shipped) expect(body, name).toBe(expected[name]);
    const code = m47.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    expect(code.match(/^create (?:or replace )?function /gim)).toHaveLength(4);
    expect(code.slice(0, shipped[0].start).replace(/\s+/g, ' ').trim()).toBe('SET local check_function_bodies = off;');

    // Each function's ACL statements from the source, right after it, revoke first; seven in all and no other.
    const acls = source.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acls).toHaveLength(7);
    expect(code.match(/^(?:revoke|grant)\b/gim)).toHaveLength(7);
    shipped.forEach(({ name, end }, i) => {
      const own = acls.filter(statement => statement.includes(` ${name}(`));
      expect(own.length, name).toBeGreaterThan(0);
      expect(code.slice(end, shipped[i + 1]?.start ?? code.length).match(/^(?:revoke|grant) [^;]*;/gm), name).toEqual(own);
    });
    // The schema reload, last.
    const reload = code.indexOf("notify pgrst, 'reload schema';");
    expect(reload).toBeGreaterThan(shipped.at(-1)!.end);
    expect(code.slice(reload + "notify pgrst, 'reload schema';".length).trim()).toBe('');
  });
});
