import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import type { TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { admin, anonymous, sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT } from '../fixtures/boundary.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import { createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { CATALOG_V2 } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import type { JobLease } from '../../supabase/functions/_shared/domain/types.ts';
import type { ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import type { DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';

const TARGET = 301;
const REST = { kind: 'rest' } as const;
const DUNGEON = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const EXPEDITION = { kind: 'expedition', expeditionId: 'outpost' } as const;
const slots = { weapon: null, offHand: null, head: null, body: null, feet: null };
const noRole = { roleId: null };
const tank = { roleId: 'tank', abilityId: 'stand-firm', gearMode: 'worn' };
const summoner = { roleId: 'summoner', abilityId: 'call-ember-spirit', gearMode: 'worn' };
const tankRecipe = { version: 'pve-v1', role: { id: 'tank', level: 1, ability: 'stand-firm' } };
const invalid = { ok: false, code: 'invalid' };
const conflict = { ok: false, code: 'conflict' };
type Owner = Awaited<ReturnType<typeof fighter>>;
type Save = ReturnType<typeof selection>;
type Query = typeof sql | TransactionSql;

const selection = (expectedRevision: number, fields: Record<string, unknown>) => ({
  kind: 'save-pve-role', operationId: randomUUID(), expectedRevision, ...fields,
});
const read = async (ownerId: string | null, q: Query = sql) =>
  (await q`select public.pve_roles_read(${ownerId}::uuid) as reply`)[0].reply;
const save = async (owner: Owner, input: Save, q: Query = sql) =>
  (await q`select public.pve_roles_command(${owner.id}::uuid,${input.operationId}::uuid,${q.json(input as never)}) as reply`)[0].reply;
const setRollout = (slot: number | null) => sql`update private.coordinator set pve_roles_from_slot=${slot} where singleton`;
const retainedV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
const complete = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });

/** Override only this test transaction's planning clock; rollback restores its definition. */
async function clock(q: TransactionSql, expression: string) {
  await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
    set search_path='' as 'select ${expression}'`);
}

const rollbackOnly = new Error('roles test fixture rollback');
async function rollback(run: (q: TransactionSql) => Promise<void>) {
  await sql.begin(async q => { await run(q); throw rollbackOnly; })
    .catch(error => { if (error !== rollbackOnly) throw error; });
}

async function adventurer(level = 5, activity: typeof DUNGEON | typeof EXPEDITION | typeof REST = DUNGEON) {
  const owner = await fighter({ firstSlot: TARGET, stamina: 100, schedule: { morning: REST, afternoon: activity, evening: REST } });
  await sql`update public.gladiators set level=${level} where id=${owner.gid}`;
  return owner;
}

async function gear(owner: Owner, template: string, catalog: typeof CATALOG_V1 | typeof CATALOG_V2 = CATALOG_V1) {
  const entry = catalog.items[template];
  const item = { id: randomUUID(), ownerId: owner.gid, catalogId: entry.id, catalogVersion: catalog.version,
    tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 1,
    origin: catalog.version === 'v2' ? 'expedition' : 'shop', binding: entry.binding, reservation: null };
  await sql`insert into public.item_instances(id,gladiator_id,item) values(${item.id},${owner.gid},${sql.json(item as never)})`;
  return item.id;
}

async function inviteParty(leader: Owner, peer: Owner, q: TransactionSql) {
  const requestOperation = randomUUID();
  const [{ sent }] = await q`select public.friends_command(${leader.id},${requestOperation},${q.json({
    kind: 'send-friend-request', operationId: requestOperation, targetGladiatorId: peer.gid,
  })}) as sent`;
  expect(sent).toMatchObject({ ok: true });
  const friendOperation = randomUUID();
  const [{ accepted }] = await q`select public.friends_command(${peer.id},${friendOperation},${q.json({
    kind: 'respond-to-friend-request', operationId: friendOperation, requestId: sent.value.id, decision: 'accept',
  })}) as accepted`;
  expect(accepted).toMatchObject({ ok: true });
  const inviteOperation = randomUUID();
  const [{ invited }] = await q`select public.dungeon_party_command(${leader.id},${inviteOperation},${q.json({
    kind: 'create-dungeon-party', operationId: inviteOperation, slotIndex: TARGET, dungeonId: 'wolf-den', targetGladiatorId: peer.gid,
  })}) as invited`;
  expect(invited).toMatchObject({ ok: true });
}

const readParty = async (owner: Owner, q: TransactionSql) =>
  (await q`select public.dungeon_parties_read(${owner.id}::uuid) as reply`)[0].reply.value;

async function acceptParty(peer: Owner, q: TransactionSql) {
  const [invite] = (await readParty(peer, q)).invites;
  expect(invite).not.toHaveProperty('pveRole');
  const operation = randomUUID();
  const [{ accepted }] = await q`select public.dungeon_party_command(${peer.id},${operation},${q.json({
    kind: 'answer-dungeon-party-invite', operationId: operation, inviteId: invite.id, expectedVersion: invite.version, decision: 'accept',
  })}) as accepted`;
  expect(accepted).toMatchObject({ ok: true });
}

async function saveAt(owner: Owner, input: Save, nowMs = TARGET * SLOT - 1) {
  // The fixture's historical slot must be eligible for the trusted command's real time checks. The save itself is committed.
  await sql.begin(async q => {
    const [{ definition }] = await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`;
    await clock(q, `${nowMs}::bigint`);
    try {
      expect(await save(owner, input, q)).toMatchObject({ ok: true, value: { effectiveSlotIndex: Math.floor(nowMs / SLOT) + 1 } });
    } finally {
      await q.unsafe(definition);
      expect((await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition).toBe(definition);
    }
  });
}

beforeEach(async () => {
  await resetWorld(TARGET - 1);
  await retainedV3();
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`update private.rules_versions set active=true where version='v3'`;
  });
});
afterEach(async () => {
  const [{ installed }] = await sql`select to_jsonb(c) ? 'pve_roles_from_slot' as installed from private.coordinator c where singleton`;
  if (installed) await setRollout(null);
});
afterAll(async () => { await resetWorld(null); await retainedV3(); await sql.end(); });

describe('SQL46 role authority', () => {
  it('projects bounded default progress to the existing owner and denies direct client reads and writes', async () => {
    const owner = await adventurer();
    const another = await adventurer();
    await setRollout(TARGET);
    expect(await read(null)).toEqual({ ok: false, code: 'unauthenticated' });
    expect(await read(randomUUID())).toEqual({ ok: false, code: 'not-found' });
    const initial = { revision: 0, level: 5, roleId: null, effectiveSlotIndex: null, presets: {}, progress: {
      tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 },
    } };
    expect(await read(owner.id)).toEqual({ ok: true, value: initial });
    for (const client of [anonymous, owner.client, another.client]) {
      expect((await client.rpc('pve_roles_read', { actor_id: owner.id })).error?.code).toBe('42501');
      const input = selection(0, tank);
      expect((await client.rpc('pve_roles_command', { actor_id: owner.id, operation_id: input.operationId, input })).error?.code).toBe('42501');
    }
  });

  it('replays the same receipt, rejects stale revisions and preserves the saved preset on a clear', async () => {
    const owner = await adventurer();
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      const input = selection(0, tank);
      const output = await save(owner, input, q);
      expect(output).toMatchObject({ ok: true, receiptId: expect.any(String), value: {
        revision: 1, roleId: 'tank', effectiveSlotIndex: TARGET, presets: { tank: { abilityId: 'stand-firm', gearMode: 'worn' } },
      } });
      expect(await save(owner, input, q)).toEqual(output);
      expect(await save(owner, { ...input, ...summoner }, q)).toEqual(conflict);
      expect(await save(owner, selection(0, summoner), q)).toEqual(conflict);
      expect(await save(owner, selection(1, tank), q)).toEqual({ ok: true, value: output.value });
      expect(await save(owner, selection(1, noRole), q)).toMatchObject({ ok: true, value: {
        revision: 2, roleId: null, presets: { tank: { abilityId: 'stand-firm', gearMode: 'worn' } },
      } });
      expect(await q`select operation_id from public.operation_receipts where owner_id=${owner.id} and request->>'kind'='save-pve-role'`).toHaveLength(2);
    });
  });

  it('requires gladiator level 3 and rank 3 for the second ability, with XP scoped to that role', async () => {
    const novice = await adventurer(2), eligible = await adventurer(5);
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      expect(await save(novice, selection(0, tank), q)).toEqual(invalid);
      const shieldLine = { ...tank, abilityId: 'shield-line' };
      expect(await save(eligible, selection(0, shieldLine), q)).toEqual(invalid);
      await q`insert into private.pve_role_progress(gladiator_id,role_id,xp) values(${eligible.gid},'tank',30)`;
      expect(await save(eligible, selection(0, { ...summoner, abilityId: 'call-frost-spirit' }), q)).toEqual(invalid);
      expect(await save(eligible, selection(0, shieldLine), q)).toMatchObject({ ok: true, value: {
        progress: { tank: { xp: 30, level: 3 }, summoner: { xp: 0, level: 1 } },
      } });
    });
  });

  it('rejects cross-owner, wrong-slot, duplicated and two-handed plus off-hand equipment', async () => {
    const owner = await adventurer(), peer = await adventurer();
    const bow = await gear(owner, 'bow:1:common'), shield = await gear(owner, 'round-shield:1:common');
    const foreign = await gear(peer, 'sword:1:common');
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      const custom = { ...tank, gearMode: 'custom', stance: 'defensive' };
      for (const equipment of [
        { ...slots, weapon: foreign }, { ...slots, offHand: bow }, { ...slots, weapon: bow, offHand: bow },
        { ...slots, weapon: bow, offHand: shield },
      ]) expect(await save(owner, selection(0, { ...custom, equipment }), q)).toEqual(invalid);
      const equipment = { ...slots, weapon: bow };
      expect(await save(owner, selection(0, { ...custom, equipment }), q)).toMatchObject({ ok: true, value: {
        presets: { tank: { stance: 'defensive', equipment } },
      } });
      expect((await q`select item->'reservation' as reservation from public.item_instances where id=${bow}`)[0].reservation).toBeNull();
      expect((await read(peer.id, q)).value.presets).toEqual({});
    });
  });

  it('keeps the last custom kit when selecting worn gear and refuses pending bag equipment', async () => {
    const owner = await adventurer();
    const bow = await gear(owner, 'bow:1:common');
    const equipment = { ...slots, weapon: bow };
    const custom = { ...tank, gearMode: 'custom', stance: 'defensive', equipment };
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      await q`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${bow},${owner.gid},${randomUUID()})`;
      expect(await save(owner, selection(0, custom), q)).toEqual(invalid);
      await q`delete from public.pending_build_items where item_id=${bow}`;
      expect(await save(owner, selection(0, custom), q)).toMatchObject({ ok: true, value: { revision: 1 } });
      const worn = await save(owner, selection(1, tank), q);
      expect(worn).toMatchObject({ ok: true, value: { revision: 2, presets: { tank: {
        abilityId: 'stand-firm', gearMode: 'worn', stance: 'defensive', equipment,
      } } } });
      const staged = await q`select private.pve_snapshot(${owner.gid},${TARGET}::bigint,5,'{}'::jsonb,'v3') as value`;
      expect(staged[0].value).toEqual(tankRecipe);
    });
  });

  it('freezes a mixed-catalog custom kit only in v4 and enforces the v2 weapon hand rule', async () => {
    const owner = await adventurer(15);
    const bow = await gear(owner, 'reedstring-bow:15:common', CATALOG_V2);
    const shield = await gear(owner, 'round-shield:1:common');
    const body = await gear(owner, 'light-armor:1:common');
    const custom = { ...tank, gearMode: 'custom', stance: 'defensive' };
    const equipment = { ...slots, weapon: bow, body };
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      expect(await save(owner, selection(0, { ...custom, equipment }), q)).toEqual(invalid);
      await q`update private.rules_versions set active=false where active`;
      await q`insert into private.rules_versions(version,active) values('v4',true) on conflict(version) do update set active=true`;
      expect(await save(owner, selection(0, { ...custom, equipment: { ...equipment, offHand: shield } }), q)).toEqual(invalid);
      expect(await save(owner, selection(0, { ...custom, equipment }), q)).toMatchObject({ ok: true });
      const [staged] = await q`select
        private.pve_snapshot(${owner.gid},${TARGET}::bigint,15,'{}'::jsonb,'v3') as legacy,
        private.pve_snapshot(${owner.gid},${TARGET}::bigint,15,'{}'::jsonb,'v4') as current`;
      expect(staged.legacy).toEqual({ ...tankRecipe, gearFallback: true });
      expect(staged.current).toMatchObject({ ...tankRecipe, build: { stance: 'defensive', equipment: {
        weapon: { id: bow, catalogVersion: 'v2' }, body: { id: body, catalogVersion: 'v1' },
      } } });
    });
  });

  it('retains the departed choice while replacing multiple edits for the same future slot', async () => {
    const owner = await adventurer();
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      expect(await save(owner, selection(0, tank), q)).toMatchObject({ ok: true, value: { effectiveSlotIndex: TARGET } });
      await q`update public.gladiators set processed_slot_index=${TARGET} where id=${owner.gid}`;
      await clock(q, `${TARGET * SLOT + 1}::bigint`);
      expect(await save(owner, selection(1, summoner), q)).toMatchObject({ ok: true, value: { effectiveSlotIndex: TARGET + 1 } });
      expect(await save(owner, selection(1, noRole), q)).toEqual(conflict);
      expect(await save(owner, selection(2, noRole), q)).toMatchObject({ ok: true, value: { effectiveSlotIndex: TARGET + 1, roleId: null } });
      const chosen = await q`select
        private.pve_choice_for_slot(${owner.gid},${TARGET}::bigint) as departed,
        private.pve_choice_for_slot(${owner.gid},${TARGET + 1}::bigint) as next`;
      expect(chosen[0]).toEqual({ departed: tank, next: noRole });
    });
  });

  it.each([-1, 0, 1])('queues only for the next slot at %i ms from cutoff', async offset => {
    const owner = await adventurer();
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT + offset}::bigint`);
      const input = selection(0, tank);
      if (offset >= 0) {
        expect(await save(owner, input, q)).toMatchObject({ ok: false, code: 'processing' });
        expect(await q`select operation_id from public.operation_receipts where operation_id=${input.operationId}`).toEqual([]);
        await q`update public.gladiators set processed_slot_index=${TARGET} where id=${owner.gid}`;
      }
      expect(await save(owner, input, q)).toMatchObject({ ok: true, value: { effectiveSlotIndex: offset < 0 ? TARGET : TARGET + 1 } });
    });
  });

  it('samples time after the account lock waits across cutoff', async () => {
    const owner = await adventurer();
    await setRollout(TARGET);
    let contender: Promise<void> | undefined;
    let reply: unknown;
    let pid = 0;
    try {
      await sql.begin(async guard => {
        await guard`select pg_advisory_xact_lock(hashtextextended(${owner.id}::text,0))`;
        contender = rollback(async q => {
          const [{ now, backend }] = await q`select private.planning_now_ms()::float8 as now,pg_backend_pid() as backend`;
          pid = backend;
          await clock(q, `floor(extract(epoch from clock_timestamp())*1000)::bigint + (${TARGET * SLOT - now - 2500})`);
          reply = await save(owner, selection(0, tank), q);
        });
        for (let attempt = 0; attempt < 40; attempt++) {
          const [{ waiting }] = await guard`select exists(select 1 from pg_locks where pid=${pid} and locktype='advisory' and not granted) as waiting`;
          if (waiting) break;
          if (attempt === 39) throw Error('The role command did not wait for the account guard');
          await pause(25);
        }
        await pause(2600);
      });
    } finally {
      await contender;
    }
    expect(reply).toMatchObject({ ok: false, code: 'processing' });
  }, 10_000);

  it('shows only accepted members\' role previews and keeps the underlying preset private', async () => {
    const leader = await adventurer(), peer = await adventurer(), outsider = await adventurer();
    await setRollout(TARGET);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      expect(await save(leader, selection(0, tank), q)).toMatchObject({ ok: true });
      expect(await save(peer, selection(0, summoner), q)).toMatchObject({ ok: true });
      await inviteParty(leader, peer, q);
      const party = (owner: Owner) => readParty(owner, q);
      expect((await party(leader)).ownPveRole).toEqual({ id: 'tank',level: 1 });
      expect((await party(leader)).party.members).toMatchObject([
        { gladiatorId: leader.gid,status: 'leader',pveRole: { id: 'tank',level: 1 } }, { gladiatorId: peer.gid,status: 'pending' },
      ]);
      expect((await party(leader)).party.members[1]).not.toHaveProperty('pveRole');
      await acceptParty(peer, q);
      expect((await party(leader)).party.members[1]).toMatchObject({ status: 'accepted',pveRole: { id: 'summoner',level: 1 } });
      expect((await party(leader)).party.members[1].pveRole).toEqual({ id: 'summoner',level: 1 });
      expect((await party(outsider)).party).toBeNull();
      expect((await party(outsider)).ownPveRole).toBeNull();
    });
  });
});

async function dungeonJob(token: string) {
  await completePreparations();
  expect(await advance(TARGET, token)).toMatchObject({ phase: 7, wait: 'pairing' });
  const [grouping] = await claim('pair');
  const result = await DEFAULT_EXECUTORS.v3.pair!(grouping) as DungeonGroupingResult;
  expect(result.runs).toHaveLength(1);
  expect(await complete(grouping, result)).toMatchObject({ ok: true });
  expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
  const [job] = await claim('simulation');
  return job;
}

describe('SQL46 immutable activity and result scope', () => {
  it('does not turn a previously opened v3 boundary into the role recipe after rollout', async () => {
    await adventurer();
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await setRollout(TARGET);
    const job = await dungeonJob(token);
    expect(job.snapshot).not.toHaveProperty('pveVersion');
    expect(job.snapshot).not.toHaveProperty('seats.0.pve');
  });

  it('shows only the frozen human roles on a published departure after the owner edits the next one', async () => {
    const leader = await adventurer(), peer = await adventurer(), outsider = await adventurer(5, REST);
    await setRollout(TARGET);
    await sql.begin(async q => {
      const [{ definition }] = await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`;
      await clock(q, `${TARGET * SLOT - 1}::bigint`);
      try {
        await inviteParty(leader, peer, q);
        await acceptParty(peer, q);
        expect(await save(leader, selection(0, tank), q)).toMatchObject({ ok: true });
        expect(await save(peer, selection(0, summoner), q)).toMatchObject({ ok: true });
      } finally {
        await q.unsafe(definition);
        expect((await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition).toBe(definition);
      }
    });
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    const job = await dungeonJob(token);
    expect(job.snapshot).toMatchObject({ pveVersion: 'pve-v1', seats: [
      { gladiatorId: leader.gid, pve: tankRecipe },
      { gladiatorId: peer.gid, pve: { role: { id: 'summoner', level: 1, ability: 'call-ember-spirit' } } },
      { kind: 'hireling' },
    ] });
    await saveAt(leader, selection(1, noRole), TARGET * SLOT + 1);
    await rollback(async q => {
      await clock(q, `${TARGET * SLOT + 1}::bigint`);
      const view = await readParty(leader, q);
      expect(view.ownPveRole).toBeNull();
      expect(view.departure).toMatchObject({ slotIndex: TARGET, status: 'entering', members: [
        { gladiatorId: leader.gid, pveRole: { id: 'tank', level: 1 } },
        { gladiatorId: peer.gid, pveRole: { id: 'summoner', level: 1 } },
      ] });
      expect(view.departure.members.map((member: { pveRole: unknown }) => member.pveRole)).toEqual([
        { id: 'tank', level: 1 }, { id: 'summoner', level: 1 },
      ]);
      expect((await readParty(outsider, q)).departure).toBeNull();
    });
  });

  it('freezes the selected role, Battle plan and sold-gear fallback without repricing worn stamina', async () => {
    const owner = await adventurer();
    const bow = await gear(owner, 'bow:1:common');
    await setRollout(TARGET);
    await sql`update private.coordinator set dungeon_targeting_from_slot=${TARGET} where singleton`;
    try {
      await saveAt(owner, selection(0, { ...tank, gearMode: 'custom', stance: 'defensive', equipment: { ...slots, weapon: bow } }));
      await sql`update public.builds set current_build=current_build||${sql.json({ targetPriority: 'hardest-hitter' })} where gladiator_id=${owner.gid}`;
      await sql`delete from public.item_instances where id=${bow}`;
      const token = await coordinatorLease();
      expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
      const job = await dungeonJob(token);
      expect(job.snapshot).toMatchObject({ pveVersion: 'pve-v1', dungeonTargetingVersion: 1,
        seats: [{ targetPriority: 'hardest-hitter', pve: { ...tankRecipe, gearFallback: true } }, expect.anything(), expect.anything()],
      });
      expect(job.snapshot).not.toHaveProperty('seats.0.pve.build');
      expect(job.snapshot).not.toHaveProperty('seats.1.pve');
      expect((await sql`select stamina_debit::int as debit from public.activities where gladiator_id=${owner.gid}`)[0].debit).toBe(40);
    } finally {
      await sql`update private.coordinator set dungeon_targeting_from_slot=null where singleton`;
    }
  });

  it('rejects an expedition plan whose private encounter log disagrees with its revealed stage', async () => {
    const owner = await adventurer(5, EXPEDITION);
    await setRollout(TARGET);
    await saveAt(owner, selection(0, tank));
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await completePreparations();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
    const [job] = await claim('simulation');
    expect(job.snapshot).toHaveProperty('pve', tankRecipe);
    const plan = await DEFAULT_EXECUTORS.v3.simulation!(job) as ExpeditionPlan;
    const forged = structuredClone(plan);
    const changed = { ...forged.encounters[0], battleLog: { ...forged.encounters[0].battleLog, winnerId: randomUUID() } };
    expect(await complete(job, { ...forged, encounters: [changed, ...forged.encounters.slice(1)] })).toEqual(invalid);
    expect(await sql`select 1 from private.expedition_plans where activity_id=${job.activityId}`).toEqual([]);
    expect(await complete(job, plan)).toMatchObject({ ok: true });
  });

  it('credits one XP to the frozen role after a partial trip and preserves it on settlement replay', async () => {
    const owner = await adventurer(5, EXPEDITION), outsider = await adventurer(5, REST);
    const weapon = await gear(owner, 'sword:1:common');
    const alternate = await gear(owner, 'axe:1:common');
    await sql.begin(async q => {
      await q`update public.item_instances set item=jsonb_set(item,'{reservation}',${q.json({ kind: 'equipment',referenceId: owner.gid })}) where id=${weapon}`;
      await q`update public.builds set current_build=jsonb_set(current_build,'{equipment,weapon}',to_jsonb(${weapon}::text)) where gladiator_id=${owner.gid}`;
    });
    await setRollout(TARGET);
    await saveAt(owner, selection(0, { ...tank, gearMode: 'custom', stance: 'balanced', equipment: { ...slots, weapon: alternate } }));
    await sql`delete from public.item_instances where id=${alternate}`;
    await sql`insert into private.pve_role_progress(gladiator_id,role_id,xp) values(${owner.gid},'tank',9)`;
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await completePreparations();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
    const [job] = await claim('simulation');
    expect(job.snapshot).toHaveProperty('pve', { ...tankRecipe, gearFallback: true });
    const activityId = job.activityId;
    if (!activityId) throw Error('Expected an expedition activity');
    // Probe a bounded set of named seeds on these real frozen inputs, then use the first matching seed as the job seed.
    // The observable fixture is a trip with one entered win followed by a loss, not a fabricated worker verdict.
    let partial: { seed: string; plan: ExpeditionPlan } | undefined;
    for (let sample = 0; sample < 128 && !partial; sample++) {
      const seed = `role-quest-${sample}`;
      const plan = await DEFAULT_EXECUTORS.v3.simulation!({ ...job, seed }) as ExpeditionPlan;
      if (plan.encounters.length === 2 && plan.encounters[0].success && !plan.encounters[1].success) partial = { seed, plan };
    }
    if (!partial) throw Error('Expected a deterministic partial expedition fixture');
    const { seed, plan } = partial;
    await sql.begin(async q => {
      // Change only this fixture's actual frozen seed. DDL and data roll back together on error.
      await q`alter table private.jobs disable trigger guard_job`;
      await q`alter table private.activity_snapshots disable trigger guard_frozen`;
      await q`update private.jobs set seed=${seed} where id=${job.id}`;
      await q`update private.activity_snapshots set seed=${seed} where activity_id=${activityId}`;
      await q`alter table private.activity_snapshots enable trigger guard_frozen`;
      await q`alter table private.jobs enable trigger guard_job`;
    });
    expect(await complete(job, plan)).toMatchObject({ ok: true });
    await saveAt(owner, selection(1, summoner), TARGET * SLOT + 1);
    for (let ordinal = 0; ordinal < 8; ordinal++) {
      const reveals = await claim('reveal');
      if (!reveals.length) break;
      for (const reveal of reveals) expect(await complete(reveal, {})).toMatchObject({ ok: true });
    }
    const settlement = (await claim('settlement')).find(candidate => candidate.activityId === activityId);
    if (!settlement) throw Error('Expected a due expedition settlement');
    const worker = createWorkerDatabase(admin);
    const first = await worker.settle(activityId, settlement.token);
    expect(first).toMatchObject({ ok: true, newGrants: 1, summary: { success: false,
      roleXp: { roleId: 'tank', amount: 1, level: 2, leveledUp: true }, pveGearFallback: true, rewards: { xp: 0, money: 0 } } });
    expect(await worker.settle(activityId, settlement.token)).toMatchObject({ ok: true, newGrants: 0, replayed: true,
      summary: { roleXp: { roleId: 'tank', amount: 1, level: 2, leveledUp: true }, pveGearFallback: true } });
    expect((await read(owner.id)).value).toMatchObject({ roleId: 'summoner', progress: { tank: { xp: 10, level: 2 }, summoner: { xp: 0, level: 1 } } });
    expect(await sql`select activity_id from private.settled_slots where activity_id=${activityId}`).toHaveLength(1);
    const own = await owner.client.from('activities').select('summary').eq('id', activityId).single();
    expect(own.data?.summary).toMatchObject({ roleXp: { roleId: 'tank', amount: 1 } });
    const others = await outsider.client.from('activities').select('summary').eq('id', activityId);
    expect(others.error).toBeNull();
    expect(others.data).toEqual([]);
  });
});
