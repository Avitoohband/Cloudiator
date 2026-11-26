import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { admin, anonymous, sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT } from '../fixtures/boundary.ts';
import { createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { DungeonRunPlan } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { simulatePveExpeditionFight, simulateSkirmish, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { JobLease } from '../../supabase/functions/_shared/domain/types.ts';

const slot = 301;
const rest = { kind: 'rest' } as const;
const wolf = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const cistern = { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge' } as const;
const complete = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });
const tank = { id: 'tank', level: 1, ability: 'stand-firm' } as const;
const summoner = { id: 'summoner', level: 1, ability: 'call-ember-spirit' } as const;

beforeEach(async () => {
  await resetWorld(slot - 1);
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`insert into private.rules_versions(version,active) values('v3',true) on conflict(version) do update set active=true`;
    await q`update private.coordinator set pve_roles_from_slot=${slot} where singleton`;
  });
});
afterAll(async () => {
  await resetWorld(null);
  await sql`update private.coordinator set pve_roles_from_slot=null where singleton`;
  await sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
  await sql.end();
});

function unit(id: string, side: 0 | 1): SkirmishUnit {
  return { id, gladiatorId: side ? null : id, name: id, side, role: side ? 'monster' : 'gladiator', seat: side ? null : 0,
    snapshot: { rulesVersion: 'v3', classId: null, stance: 'balanced', maxHealth: 1000, armor: 0, weaponDamage: 20,
      baseDamage: 20, attackIntervalMs: 1000, efficiency: 1, equipmentSilhouettes: [], arenaHitBonus: 0,
      attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } };
}

it('keeps engine-produced PvE role events and rejects forged HP, elemental sums and unfrozen ability sources', async () => {
  const rules = { ...RULES_V3, combat: { ...RULES_V3.combat, minimumHit: 1, maximumHit: 1, maximumDurationMs: 10_000 } };
  const player = { ...unit('player', 0), pveRole: summoner };
  const foe = unit('enemy', 1);
  const battle = { battleId: 'role-validator', rulesVersion: 'v3', rules, fighters: [player, foe] as const };
  const duel = simulatePveExpeditionFight(battle, 'role-log-sql', player, undefined);
  const party = simulateSkirmish({ battleId: battle.battleId, rulesVersion: 'v3', rules,
    pveVersion: 'pve-v1', units: [player, foe] }, 'role-log-sql');
  const validate = async (log: unknown, roles: Record<string, unknown>, isParty: boolean) => {
    const [row] = await sql`select private.safe_pve_log(${sql.json(log as never)},${sql.json(roles as never)},${isParty}) as log`;
    return row.log;
  };
  expect(await validate(duel, { player: summoner }, false)).toEqual(duel);
  expect(await validate(party, { player: summoner }, true)).toEqual(party);
  const cast = duel.events.find(event => event.kind === 'ability');
  const strike = duel.events.find(event => event.kind === 'attack' && event.elemental);
  if (!cast || !strike || strike.kind !== 'attack') throw new Error('Expected cast and elemental hit fixtures');
  const swap = (sequence: number, patch: Record<string, unknown>) => ({ ...duel,
    events: duel.events.map(event => event.sequence === sequence ? { ...event, ...patch } : event) });
  for (const forged of [swap(cast.sequence, { casterId: 'enemy' }), swap(cast.sequence, { healthAfter: 10 }),
    swap(strike.sequence, { healthBefore: strike.healthBefore + 1 }),
    swap(strike.sequence, { elemental: { element: 'ember', damage: strike.damage + 1 } }),
    swap(strike.sequence, { pveAbility: { ability: 'call-ember-spirit', sourceId: 'enemy' } })]) {
    await expect(validate(forged, { player: summoner }, false)).rejects.toMatchObject({ code: '22023' });
  }
  await expect(validate(duel, { player: tank }, false)).rejects.toMatchObject({ code: '22023' });
  await expect(sql`select private.safe_battle_log(${sql.json(duel as never)})`).rejects.toMatchObject({ code: '22023' });
  await expect(sql`select private.safe_party_log(${sql.json(party as never)})`).rejects.toMatchObject({ code: '22023' });
});

async function readyOwner(level: number, xp: number) {
  const owner = await fighter({ firstSlot: slot, stamina: 100, schedule: { morning: rest, afternoon: wolf, evening: rest } });
  const allocation = { strength: 200, vitality: 100, endurance: 10, agility: 15, precision: 25 };
  await sql.begin(async q => {
    await q`update public.gladiators set level=${level},earned_points=350 where id=${owner.gid}`;
    await q`update public.builds set current_build=jsonb_set(current_build,'{allocations}',${q.json(allocation)}) where gladiator_id=${owner.gid}`;
    await q`insert into private.pve_role_progress(gladiator_id,role_id,xp) values(${owner.gid},'tank',${xp})`;
    const [{ definition }] = await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`;
    await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
      set search_path='' as 'select ${slot * SLOT - 1}::bigint'`);
    try {
      const operationId = randomUUID();
      const input = { kind: 'save-pve-role', operationId, expectedRevision: 0, roleId: 'tank', abilityId: 'stand-firm', gearMode: 'worn' };
      const [{ reply }] = await q`select public.pve_roles_command(${owner.id},${operationId},${q.json(input)}) as reply`;
      expect(reply).toMatchObject({ ok: true, value: { effectiveSlotIndex: slot } });
    } finally {
      await q.unsafe(definition);
      expect((await q`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as definition`)[0].definition).toBe(definition);
    }
  });
  return owner;
}

it('credits 2 XP for each entered room and 4 for the boss, caps at mastery and keeps progress private and exactly once', async () => {
  const owners = [await readyOwner(8, 0), await readyOwner(8, 99), await readyOwner(9, 0)];
  const token = await coordinatorLease();
  expect(await advance(slot, token)).toMatchObject({ phase: 4, wait: 'preparation' });
  await completePreparations();
  expect(await advance(slot, token)).toMatchObject({ phase: 7, wait: 'pairing' });
  const [pair] = await claim('pair');
  const grouping = await DEFAULT_EXECUTORS.v3.pair!(pair) as DungeonGroupingResult;
  expect(grouping.runs).toHaveLength(1);
  expect(await complete(pair, grouping)).toMatchObject({ ok: true });
  expect(await advance(slot, token)).toMatchObject({ phase: 9, status: 'complete' });
  const [simulation] = await claim('simulation');
  expect(simulation.snapshot).toHaveProperty('pveVersion', 'pve-v1');
  const result = await DEFAULT_EXECUTORS.v3.simulation!(simulation) as DungeonRunPlan;
  expect(result.fights.map(fight => fight.won)).toEqual([true, true, true, true]);
  expect(result.outcomes.every(outcome => outcome.won.length === 4)).toBe(true);
  const first = result.fights[0];
  const forged = { ...result, fights: [{ ...first, log: { ...first.log, participants: first.log.participants.map(p =>
    p.role === 'gladiator' ? { ...p, pveRole: summoner } : p) } }, ...result.fights.slice(1)] };
  expect(await complete(simulation, forged)).toMatchObject({ ok: false, code: 'invalid' });
  expect(await sql`select 1 from private.dungeon_results where run_id=${result.runId}`).toEqual([]);
  expect(await complete(simulation, result)).toMatchObject({ ok: true });
  for (let stage = 0; stage < result.stages.length; stage++) {
    const [reveal] = await claim('reveal', 1);
    expect(await complete(reveal, {})).toMatchObject({ ok: true });
  }
  const worker = createWorkerDatabase(admin);
  const settlements = await claim('settlement');
  expect(settlements).toHaveLength(3);
  for (const [index, owner] of owners.entries()) {
    const settlement = settlements.find(job => job.gladiatorId === owner.gid);
    if (!settlement?.activityId) throw new Error('Missing dungeon settlement');
    const response = await worker.settle(settlement.activityId, settlement.token);
    expect(response).toMatchObject({ ok: true, newGrants: 1 });
    if (index===2) {
      expect(response).not.toHaveProperty('summary.roleXp');
      expect(response).toHaveProperty('summary.roleXpTooEasy', true);
    }
    else expect(response).toMatchObject({ summary: { roleXp: { roleId: 'tank', amount: index===0 ? 10 : 1,
      level: index===0 ? 2 : 5, leveledUp: true } } });
    expect(await worker.settle(settlement.activityId, settlement.token)).toMatchObject({ ...response, newGrants: 0, replayed: true });
    expect((await sql`select xp::integer as xp from private.pve_role_progress where gladiator_id=${owner.gid} and role_id='tank'`)[0].xp)
      .toBe([10, 100, 0][index]);
  }
  const visible = await anonymous.from('dungeon_fights').select('log').eq('run_id', result.runId).order('ordinal');
  expect(visible.error).toBeNull();
  expect(visible.data).toHaveLength(4);
  expect(visible.data?.[0]?.log).toMatchObject({ pveVersion: 'pve-v1' });
  expect(JSON.stringify(visible.data)).not.toMatch(/roleXp|gearFallback|healthPotion|activityId/);
  for (const owner of owners) await sql`select private.project_character(${owner.gid}::uuid)`;
  const publicResults = await anonymous.from('recent_results').select('summary').in('gladiator_id', owners.map(owner => owner.gid));
  expect(publicResults.error).toBeNull();
  expect(publicResults.data).toHaveLength(3);
  expect(JSON.stringify(publicResults.data)).not.toContain('roleXp');
});

it('accepts a v4 challenge simulation with frozen roles and keeps challenge rewards and fighting logs', async () => {
  const owners = await Promise.all([fighter({ firstSlot: slot, stamina: 100, schedule: { morning: rest, afternoon: cistern, evening: rest } }),
    fighter({ firstSlot: slot, stamina: 100, schedule: { morning: rest, afternoon: cistern, evening: rest } })]);
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`insert into private.rules_versions(version,active) values('v4',true) on conflict(version) do update set active=true`;
    await q`update public.gladiators set level=17 where id in ${q(owners.map(owner => owner.gid))}`;
    for (const owner of owners) {
      await q`insert into private.pve_role_selection(gladiator_id,revision,effective_slot_index,choice)
        values(${owner.gid},1,${slot},${q.json({ roleId: 'tank', abilityId: 'stand-firm', gearMode: 'worn' })})`;
    }
  });
  const token = await coordinatorLease();
  expect(await advance(slot, token)).toMatchObject({ phase: 4, wait: 'preparation' });
  await completePreparations();
  expect(await advance(slot, token)).toMatchObject({ phase: 7, wait: 'pairing' });
  const [pair] = await claim('pair');
  const grouping = await DEFAULT_EXECUTORS.v4.pair!(pair) as DungeonGroupingResult;
  expect(grouping.runs).toHaveLength(1);
  expect(await complete(pair, grouping)).toMatchObject({ ok: true });
  expect(await advance(slot, token)).toMatchObject({ phase: 9, status: 'complete' });
  const [simulation] = await claim('simulation');
  expect(simulation.snapshot).toMatchObject({ dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', pveVersion: 'pve-v1', seats: [
    { kind: 'human', pve: { role: tank } }, { kind: 'human', pve: { role: tank } }, { kind: 'hireling' },
  ] });
  const result = await DEFAULT_EXECUTORS.v4.simulation!(simulation) as DungeonRunPlan;
  expect(result).toMatchObject({ rulesVersion: 'v4', catalogVersion: 'v2', dungeonMode: 'challenge' });
  expect(await complete(simulation, { ...result, dungeonMode: 'standard' })).toMatchObject({ ok: false, code: 'invalid' });
  expect(await complete(simulation, result)).toMatchObject({ ok: true });
  for (const _stage of result.stages) {
    const [reveal] = await claim('reveal', 1);
    expect(await complete(reveal, {})).toMatchObject({ ok: true });
  }
  const worker = createWorkerDatabase(admin);
  const settlements = await claim('settlement');
  expect(settlements).toHaveLength(2);
  for (const job of settlements) {
    const outcome = result.outcomes.find(outcome => outcome.activityId === job.activityId);
    if (!outcome || !job.activityId) throw new Error('Missing challenge member outcome');
    const xp = outcome.won.reduce((total, milestone) => total + (milestone === 4 ? 4 : 2), 0);
    const reply = await worker.settle(job.activityId, job.token);
    expect(reply).toMatchObject({ ok: true, summary: { rewards: { xp: outcome.rewards.xp, money: outcome.rewards.money } } });
    if (xp) expect(reply).toHaveProperty('summary.roleXp.amount', xp);
    else expect(reply).not.toHaveProperty('summary.roleXp');
  }
  const visible = await anonymous.from('dungeon_fights').select('log').eq('run_id', result.runId).order('ordinal');
  expect(visible.error).toBeNull();
  expect(visible.data).toHaveLength(result.fights.length);
  expect(visible.data?.[0].log).toMatchObject({ rulesVersion: 'v4', pveVersion: 'pve-v1' });
});
