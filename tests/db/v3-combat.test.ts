import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT, type Choices } from '../fixtures/boundary.ts';
import { partyInput } from '../fixtures/dungeon-builds.ts';
import { DEFAULT_EXECUTORS, pairArena, prepareActivity, simulateArena, simulateTournamentBout } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { ArenaSimulationInput, ArenaSimulationResult, PairingInput, TournamentBoutInput, TournamentBoutResult } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { TournamentBoutRead } from '../../supabase/functions/_shared/backend/database.ts';
import { simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { planDungeonRun, type DungeonRunInput, type DungeonRunPlan } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { planExpedition, type ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import { simulateSkirmish } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { potionFor } from '../../supabase/functions/_shared/domain/potions.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { ActivitySnapshot, BattleParticipant, EquipmentSlot, FighterSnapshot, JobLease, PreparationInput, PreparationResult, Rules } from '../../supabase/functions/_shared/domain/types.ts';
import type { BattleLog, PartyBattleLog } from '../../supabase/functions/_shared/contracts/events.ts';

// 2.0 balance Task 11 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 2). Every v3 fighter snapshot carries
// arenaHitBonus, its weapon's Arena aim (RULES_V3.combat.maximumArenaHitBonus: a number from 0 to 0.05; PvE fighters 0), and v1 and
// v2 snapshots and logs never have the key (plan decision D8): private.valid_preparation, the frozen Arena and tournament
// comparisons, both log validators and their public projections. A v3 dungeon result carries the entry boss it froze before room 1,
// and private.accept_dungeon_result checks it against the run's own fights. The v3 boundaries here use the real v3 executors on the
// jobs' own inputs: since SQL35 section 3 (Task 12) a regular Arena entry is an evening of three bouts, each simulated with its round.

type Loose = Record<string, any>;
const ABSENT = Symbol('absent');
const complete = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });
const invalid = { ok: false, code: 'invalid' };
const retainV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
async function activate(version: 'v1' | 'v2' | 'v3') {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}
const ROLLBACK = new Error('rollback-only');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}
/** A copy with `key` set to `value`, or removed for ABSENT. */
function withKey<T extends object>(value: T, key: string, next: unknown): T {
  const copy = structuredClone(value) as Loose;
  if (next === ABSENT) delete copy[key]; else copy[key] = next;
  return copy as T;
}
/** The malformed values every validator refuses for a v3 bonus. */
const MALFORMED: [string, unknown][] = [['missing', ABSENT], ['negative', -0.001], ['over the bound', 0.0501], ['text', '0.0165'],
  ['null', null], ['a boolean', true], ['an object', { value: 0.0165 }]];

/**
 * Operator setup: `gid` equips catalog gear it now owns (bound renown or tradable shop items, reserved as equipment), replacing the
 * build's item in each slot. A renown Bow (tier 1) aims 0.4 + 1.25 points better in the Arena: arenaHitBonus 0.0165.
 */
async function equip(gid: string, gear: Partial<Record<EquipmentSlot, string>>) {
  for (const [slot, catalogId] of Object.entries(gear) as [EquipmentSlot, string][]) {
    const entry = CATALOG_V1.items[catalogId], id = randomUUID();
    const item = { id, ownerId: gid, catalogId, catalogVersion: CATALOG_V1.version, tier: entry.tier, rarity: entry.rarity, stats: entry.stats,
      quantity: 1, origin: entry.renownPrice === null ? 'shop' : 'renown', binding: entry.binding, reservation: { kind: 'equipment', referenceId: gid } };
    await sql`insert into public.item_instances(id,gladiator_id,item) values(${id},${gid},${sql.json(item as never)})`;
    await sql`update public.builds set current_build=jsonb_set(current_build,${sql.array(['equipment', slot])}::text[],to_jsonb(${id}::text))
      where gladiator_id=${gid}`;
  }
}
const ARENA: Choices = { morning: { kind: 'arena' }, afternoon: { kind: 'arena' }, evening: { kind: 'arena' } };
const REST = { kind: 'rest' } as const;
/** A Bronze Arena entrant at `slot` (10 earned points at level 1), optionally with the renown Bow, opted in or out of the tournament. */
async function entrant(slot: number, options: { bow?: boolean; optIn?: boolean } = {}) {
  const owner = await fighter({ firstSlot: slot, schedule: ARENA });
  await sql`update public.gladiators set earned_points=10,unspent_points=0,level=1,tournament_opt_in=${options.optIn ?? false} where id=${owner.gid}`;
  if (options.bow) await equip(owner.gid, { weapon: 'bow:1:renown' });
  return owner;
}
const preparationOf = async (slot: number, gid: string): Promise<PreparationResult> =>
  (await sql`select result from private.jobs where dedupe_key=${`prepare:${slot}:${gid}`} and status='completed'`)[0].result;
/** The participants of a stored, projected log, by id. */
const byId = (participants: Loose[]) => Object.fromEntries(participants.map(p => [p.id, p]));
/** Completes every due reveal (all are historical), each after the one it depends on; other kinds a claim may bundle are left. */
async function revealDue() {
  for (let round = 0; round < 16; round++) {
    const reveals = (await claim('reveal')).filter(job => job.kind === 'reveal');
    if (reveals.length === 0) return;
    for (const job of reveals) expect(await complete(job, {})).toMatchObject({ ok: true });
  }
}

beforeEach(async () => { await resetWorld(299); await retainV3(); });
afterEach(() => activate('v1'));
// The shared reset deletes every version but v1 and v2: restore the source's inactive v3 row afterwards.
afterAll(async () => { await resetWorld(null); await retainV3(); await sql.end(); });

describe('v3 fighters carry Arena aim (arenaHitBonus)', () => {
  it('accepts a valid v3 bonus and refuses missing, negative, over-bound, non-number or altered ones (preparation)', async () => {
    await activate('v3');
    const archer = await entrant(300, { bow: true }), plain = await entrant(300);
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    const jobs = await claim('prepare');
    expect(jobs.map(job => job.gladiatorId).sort()).toEqual([archer.gid, plain.gid].sort());
    for (const job of jobs) {
      expect(job.rulesVersion).toBe('v3');
      const prep = prepareActivity(job.snapshot as PreparationInput, RULES_V3);
      const bonus = job.gladiatorId === archer.gid ? 0.0165 : 0;
      expect(prep.arenaFighter.arenaHitBonus).toBe(bonus);
      expect(prep.npcTemplate.arenaHitBonus).toBe(bonus);
      for (const key of ['arenaFighter', 'npcTemplate'] as const) {
        for (const [label, value] of MALFORMED) {
          expect(await complete(job, { ...prep, [key]: withKey(prep[key], 'arenaHitBonus', value) }), `${key}: ${label}`).toMatchObject(invalid);
        }
      }
      // The bounds themselves are numbers from 0 to 0.05.
      for (const edge of [0, 0.05]) {
        expect((await sql`select private.valid_preparation(${job.id},${sql.json({ ...prep,
          arenaFighter: { ...prep.arenaFighter, arenaHitBonus: edge }, npcTemplate: { ...prep.npcTemplate, arenaHitBonus: edge } } as never)}) as ok`)[0].ok).toBe(true);
      }
      expect(await complete(job, prep)).toMatchObject({ ok: true });
      expect((await preparationOf(300, job.gladiatorId!)).arenaFighter.arenaHitBonus).toBe(bonus);
    }
    expect(await advance(300, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
  }, 60_000);

  it('accepts a valid v3 bonus and refuses missing, negative, over-bound, non-number or altered ones (Arena bouts and an expedition)', async () => {
    await activate('v3');
    const a = await entrant(300, { bow: true }), b = await entrant(300), c = await entrant(300, { bow: true });
    const traveler = await fighter({ firstSlot: 300, schedule: { morning: { kind: 'expedition', expeditionId: 'woodland' }, afternoon: REST, evening: REST } });
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    expect(await advance(300, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });

    // The real v3 pairing (SQL35 section 3) of the frozen preparations: three rounds, each with one human bout and one NPC sentinel,
    // every pair meeting once. Its sides and NPC templates carry the frozen aim; a missing or altered one is refused.
    const [pair] = await claim('pair');
    expect(pair.rulesVersion).toBe('v3');
    const input = pair.snapshot as PairingInput;
    expect(input.historyFromSlot).toBe(300 - RULES_V3.matchmaking.recentPairingSlots);
    const aim: Record<string, number> = {};
    for (const gid of [a.gid, b.gid, c.gid]) {
      const prep = await preparationOf(300, gid);
      aim[gid] = prep.arenaFighter.arenaHitBonus!;
      aim[`npc:${gid}`] = prep.npcTemplate.arenaHitBonus!;
    }
    expect([aim[a.gid], aim[b.gid], aim[c.gid], aim[`npc:${c.gid}`]]).toEqual([0.0165, 0, 0.0165, 0.0165]);
    const paired = pairArena(input, pair.seed, RULES_V3);
    for (const round of [1, 2, 3]) expect(paired.assignments.filter(bout => bout.round === round).map(bout => bout.kind).sort()).toEqual(['human', 'npc']);
    const humanAt = paired.assignments.findIndex(bout => bout.kind === 'human' && bout.sides.some(side => side.gladiatorId === a.gid));
    const npcAt = paired.assignments.findIndex(bout => bout.kind === 'npc' && bout.sides[0].gladiatorId === c.gid);
    const changed = (index: number, change: (bout: Loose) => Loose) => ({ ...paired,
      assignments: paired.assignments.map((bout, i) => i === index ? change(structuredClone(bout) as Loose) : bout) });
    for (const [label, value] of [['missing', ABSENT], ['altered', 0.02]] as const) {
      expect(await complete(pair, changed(humanAt, bout => ({ ...bout, sides: bout.sides.map((side: Loose) => side.gladiatorId === a.gid
        ? { ...side, fighter: withKey(side.fighter, 'arenaHitBonus', value) } : side) }))), `side: ${label}`).toMatchObject(invalid);
      expect(await complete(pair, changed(npcAt, bout => ({ ...bout, opponent: { ...bout.opponent, snapshot: withKey(bout.opponent.snapshot, 'arenaHitBonus', value) } }))),
        `NPC: ${label}`).toMatchObject(invalid);
    }
    expect(await complete(pair, paired)).toMatchObject({ ok: true });
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });

    // Every bout's simulation, as phase 8 wrote it (with its round), under the real v3 executor: the full set of malformed and altered
    // values for one human bout and one sentinel bout, the clean result for every bout.
    const sims: JobLease[] = [];
    for (let batch = await claim('simulation'); batch.length; batch = await claim('simulation')) sims.push(...batch);
    expect(sims.map(job => (job.snapshot as Loose).kind ?? 'expedition').sort()).toEqual([...Array(6).fill('arena'), 'expedition']);
    const arenaJobs = sims.filter(job => (job.snapshot as Loose).kind === 'arena');
    const probed = new Set([arenaJobs.find(job => (job.snapshot as ArenaSimulationInput).assignment.kind === 'human'),
      arenaJobs.find(job => (job.snapshot as ArenaSimulationInput).assignment.kind === 'npc')]);
    for (const job of arenaJobs) {
      const sim = job.snapshot as ArenaSimulationInput;
      expect(sim.round).toBe(sim.assignment.round);
      const valid = simulateArena(sim, job.seed, RULES_V3) as ArenaSimulationResult;
      const logged = valid.log.participants.map(p => p.arenaHitBonus);
      expect(logged).toEqual(valid.log.participants.map(p => aim[p.id]));
      const variant = (index: number, value: unknown) => {
        const copy = structuredClone(valid) as Loose;
        copy.log.participants[index] = withKey(copy.log.participants[index], 'arenaHitBonus', value);
        return copy;
      };
      if (probed.has(job)) for (const index of [0, 1]) {
        // Altered within the bound: the log validator passes it, the frozen comparison refuses it.
        for (const [label, value] of [...MALFORMED, ['altered', logged[index] === 0 ? 0.001 : 0.02] as [string, unknown]]) {
          expect(await complete(job, variant(index, value)), `${sim.assignment.kind} participant ${index}: ${label}`).toMatchObject(invalid);
        }
      }
      expect(await sql`select count(*)::int as n from private.arena_results where battle_id=${valid.battleId}`).toEqual([{ n: 0 }]);
      expect(await complete(job, valid)).toMatchObject({ ok: true });
      const [{ log }] = await sql`select log from private.arena_results where battle_id=${valid.battleId}`;
      expect(log).toEqual(JSON.parse(JSON.stringify(valid.log)));
    }

    // The expedition's v3 logs: the player and the beasts aim 0; a missing or out-of-range bonus is refused before any write.
    const [expedition] = sims.filter(job => (job.snapshot as Loose).kind === undefined);
    expect(expedition.gladiatorId).toBe(traveler.gid);
    const plan = planExpedition(expedition.snapshot as ActivitySnapshot, expedition.seed, RULES_V3) as ExpeditionPlan;
    const fights = plan.stages.filter(stage => stage.battleLog);
    expect(fights.length).toBeGreaterThan(0);
    for (const stage of fights) for (const p of stage.battleLog!.participants) expect(p.arenaHitBonus).toBe(0);
    const at = plan.stages.indexOf(fights[0]);
    for (const [label, value] of MALFORMED) {
      const copy = structuredClone(plan) as Loose;
      copy.stages[at].battleLog.participants[1] = withKey(copy.stages[at].battleLog.participants[1], 'arenaHitBonus', value);
      await expect(complete(expedition, copy), label).rejects.toThrow('invalid battle log');
    }
    expect(await sql`select 1 from private.expedition_plans`).toEqual([]);
    expect(await complete(expedition, plan)).toMatchObject({ ok: true });

    // Revealed: every public stage log keeps each participant's aim (the expedition's projection and the bouts' frozen logs).
    await revealDue();
    const stages = await sql`select a.gladiator_id::text as gid, s.stage->'battleLog' as log from public.activity_stages s
      join public.activities a on a.id=s.activity_id where a.slot_index=300 and s.stage ? 'battleLog'
      order by a.gladiator_id, s.ordinal` as unknown as { gid: string; log: Loose }[];
    const ofGid = (gid: string) => stages.filter(row => row.gid === gid).map(row => row.log);
    expect(ofGid(traveler.gid)).toEqual(fights.map(stage => JSON.parse(JSON.stringify(stage.battleLog))));
    // Each entrant's three bouts are revealed, one stage a round, each with its own frozen log (SQL35 section 4, Task 13); each revealed
    // participant keeps its aim.
    for (const gid of [a.gid, b.gid, c.gid]) {
      const bouts = ofGid(gid);
      expect(bouts, gid).toEqual((await sql`select r.log from private.arena_assignment_sides s join private.arena_assignments x on x.battle_id=s.battle_id
        join private.arena_results r on r.battle_id=x.battle_id join public.activities a on a.id=s.activity_id
        where a.gladiator_id=${gid} and x.slot_index=300 order by x.round`).map(row => row.log));
      for (const bout of bouts) {
        expect(byId(bout.participants)[gid].arenaHitBonus).toBe(aim[gid]);
        for (const p of bout.participants) expect(p.arenaHitBonus, p.id).toBe(aim[p.id]);
      }
    }
  }, 120_000);

  it('accepts a valid v3 bonus and refuses missing, negative, over-bound, non-number or altered ones (tournament)', async () => {
    const T = 302;
    await resetWorld(T - 1);
    await retainV3();
    await activate('v3');
    const archer = await entrant(T, { bow: true, optIn: true }), plain = await entrant(T, { optIn: true });
    const token = await coordinatorLease();
    expect(await advance(T, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    expect(await advance(T, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
    // The real v3 executor on the job's own input: SQL35 section 3 sends the v3 history window (both entrants enter the bracket, so no
    // bout of the regular Arena is paired).
    const [pair] = await claim('pair');
    const input = pair.snapshot as PairingInput;
    expect(input.historyFromSlot).toBe(T - RULES_V3.matchmaking.recentPairingSlots);
    const paired = pairArena(input, pair.seed, RULES_V3);
    expect(paired.assignments).toEqual([]);
    const bracket = paired.tournament!.bracket!;
    expect(bracket.entries.map(entry => entry.fighter.arenaHitBonus).sort()).toEqual([0, 0.0165]);
    for (const [label, value] of [['missing', ABSENT], ['altered', 0.02]] as const) {
      const entries = bracket.entries.map((entry, index) => index === 0 ? { ...entry, fighter: withKey(entry.fighter, 'arenaHitBonus', value) } : entry);
      expect(await complete(pair, { ...paired, tournament: { ...paired.tournament, bracket: { ...bracket, entries } } }), `entry: ${label}`)
        .toMatchObject(invalid);
    }
    expect(await complete(pair, paired)).toMatchObject({ ok: true });
    expect(await advance(T, token)).toMatchObject({ phase: 9, status: 'complete' });

    const [job] = await claim('simulation');
    expect(job.rulesVersion).toBe('v3');
    const read = await rpc<TournamentBoutRead>('tournament_bout_input', { job_id: job.id, lease_token: job.token });
    const valid = simulateTournamentBout(job.snapshot as TournamentBoutInput, read, job.seed, RULES_V3);
    const logged = byId(valid.log.participants as unknown as Loose[]);
    expect([logged[archer.gid].arenaHitBonus, logged[plain.gid].arenaHitBonus]).toEqual([0.0165, 0]);
    for (const index of [0, 1]) {
      const own = valid.log.participants[index].arenaHitBonus;
      for (const [label, value] of [...MALFORMED, ['altered', own === 0 ? 0.001 : 0.02] as [string, unknown]]) {
        const copy = structuredClone(valid) as Loose;
        copy.log.participants[index] = withKey(copy.log.participants[index], 'arenaHitBonus', value);
        expect(await complete(job, copy as TournamentBoutResult), `participant ${index}: ${label}`).toMatchObject(invalid);
      }
    }
    expect(await complete(job, valid)).toMatchObject({ ok: true });
    const [{ log }] = await sql`select result->'log' as log from private.tournament_bouts where id=${valid.boutId}`;
    expect(log).toEqual(JSON.parse(JSON.stringify(valid.log)));
  }, 120_000);

  it('accepts a valid v3 bonus and refuses missing, negative, over-bound, non-number or altered ones (both log validators)', async () => {
    const duel = v3Duel(), party = v3PartyLog();
    expect(duel.participants.map(p => p.arenaHitBonus)).toEqual([0.0165, 0]);
    expect(party.participants.every(p => p.arenaHitBonus === 0)).toBe(true);
    // A clean v3 log projects to itself: the aim is kept, fractional or 0.
    expect(await battle(duel)).toEqual(JSON.parse(JSON.stringify(duel)));
    expect(await sanitized(party)).toEqual(JSON.parse(JSON.stringify(party)));
    for (const edge of [0, 0.05]) {
      const log = { ...duel, participants: [withKey(duel.participants[0], 'arenaHitBonus', edge), duel.participants[1]] };
      expect((await battle(log)).participants[0].arenaHitBonus).toBe(edge);
      const units = { ...party, participants: party.participants.map((p, i) => i === 0 ? withKey(p, 'arenaHitBonus', edge) : p) };
      expect((await sanitized(units)).participants[0].arenaHitBonus).toBe(edge);
    }
    for (const index of [0, 1]) {
      for (const [label, value] of MALFORMED) {
        const log = { ...duel, participants: duel.participants.map((p, i) => i === index ? withKey(p, 'arenaHitBonus', value) : p) };
        await expect(battle(log), `duel ${index}: ${label}`).rejects.toThrow('invalid battle log');
        const units = { ...party, participants: party.participants.map((p, i) => i === index ? withKey(p, 'arenaHitBonus', value) : p) };
        await expect(sanitized(units), `party ${index}: ${label}`).rejects.toThrow('invalid party log');
      }
    }
  });

  it('refuses arenaHitBonus in a v2 snapshot or log', async () => {
    for (const [version, rules] of [['v1', RULES_V1], ['v2', RULES_V2]] as const) {
      await resetWorld(299);
      await activate(version);
      await entrant(300, { bow: true });
      const token = await coordinatorLease();
      expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
      const [job] = await claim('prepare');
      const prep = prepareActivity(job.snapshot as PreparationInput, rules);
      expect(Object.hasOwn(prep.arenaFighter, 'arenaHitBonus')).toBe(false);
      for (const key of ['arenaFighter', 'npcTemplate'] as const) {
        for (const value of [0, 0.0165]) {
          expect(await complete(job, { ...prep, [key]: { ...prep[key], arenaHitBonus: value } }), `${version} ${key} ${value}`).toMatchObject(invalid);
        }
      }
      expect(await complete(job, prep)).toMatchObject({ ok: true });
    }
    // Logs: a v1 or v2 participant with the key is refused, even 0; without it, the log projects to itself.
    for (const log of [duelLog(RULES_V1), duelLog(RULES_V2)]) {
      expect(await battle(log)).toEqual(JSON.parse(JSON.stringify(log)));
      for (const index of [0, 1]) {
        const marked = { ...log, participants: log.participants.map((p, i) => i === index ? { ...p, arenaHitBonus: 0 } : p) };
        await expect(battle(marked), `${log.rulesVersion} ${index}`).rejects.toThrow('invalid battle log');
      }
    }
    const party = v2PartyLog();
    expect(await sanitized(party)).toEqual(JSON.parse(JSON.stringify(party)));
    for (const index of [0, party.participants.length - 1]) {
      const marked = { ...party, participants: party.participants.map((p, i) => i === index ? { ...p, arenaHitBonus: 0 } : p) };
      await expect(sanitized(marked), `v2 party ${index}`).rejects.toThrow('invalid party log');
    }
    // A v3-labelled participant does not make a v2 log v3: the log's own version decides.
    const relabelled = { ...duelLog(RULES_V2), participants: v3Duel().participants };
    await expect(battle(relabelled)).rejects.toThrow('invalid battle log');
  }, 60_000);

  it('keeps v2 replay projections byte-equal', async () => {
    // 34-items.sql's own validators (the M40 statements), as temporary functions beside the restated ones, in a rolled-back
    // transaction: every v1 and v2 log projects to the same bytes, with and without private extra keys.
    const source = readFileSync(new URL('../../supabase/sql/34-items.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const statement = (name: string) => {
      const match = new RegExp(`create or replace function private\\.${name}\\(value jsonb\\)[^]*?\\nend \\$\\$;`).exec(source);
      expect(match, name).not.toBeNull();
      return match![0].replace(`private.${name}(`, `pg_temp.${name}_m40(`);
    };
    // (A potion event takes exactly its own keys, in both versions of the validators.)
    const withExtras = <L extends { participants: readonly object[]; events: readonly { kind: string }[] }>(log: L) => ({ ...log,
      seed: 'private-canary', participants: log.participants.map(p => ({ ...p, ownerId: 'private-canary' })),
      events: log.events.map(e => e.kind === 'potion' ? e : { ...e, rng: 0.5 }) });
    const duels = [duelLog(RULES_V1), duelLog(RULES_V2), potionDuel(RULES_V1), potionDuel(RULES_V2)];
    const parties = [v2PartyLog(), ...v2DungeonFights()];
    let compared = 0;
    await rollback(async tx => {
      await tx.unsafe(statement('safe_battle_log'));
      await tx.unsafe(statement('safe_party_log'));
      for (const log of [...duels, ...duels.map(withExtras)]) {
        const [row] = await tx`select private.safe_battle_log(${tx.json(log as never)})::text as now, pg_temp.safe_battle_log_m40(${tx.json(log as never)})::text as before`;
        expect(row.now).toBe(row.before);
        compared += 1;
      }
      for (const log of [...parties, ...parties.map(withExtras)]) {
        const [row] = await tx`select private.safe_party_log(${tx.json(log as never)})::text as now, pg_temp.safe_party_log_m40(${tx.json(log as never)})::text as before`;
        expect(row.now).toBe(row.before);
        compared += 1;
      }
    });
    expect(compared).toBe(2 * (duels.length + parties.length));
    // And a clean retained log is its own projection, byte for byte as PostgreSQL stores it.
    for (const log of duels) {
      const [row] = await sql`select private.safe_battle_log(${sql.json(log as never)})::text as now, ${sql.json(log as never)}::jsonb::text as stored`;
      expect(row.now).toBe(row.stored);
    }
    for (const log of parties) {
      const [row] = await sql`select private.safe_party_log(${sql.json(log as never)})::text as now, ${sql.json(log as never)}::jsonb::text as stored`;
      expect(row.now).toBe(row.stored);
    }
  });
});

describe('v3 dungeon results freeze the entry boss', () => {
  const TARGET = 301;
  /** A dungeon afternoon at TARGET under v3, run to its leased simulation job (the real v3 preparation and grouping executors). */
  async function leasedRun(dungeonId: 'wolf-den' | 'troll-hall', members: number, setup: (gid: string, index: number) => Promise<void> = async () => {}) {
    await resetWorld(TARGET - 1);
    await retainV3();
    await activate('v3');
    for (let index = 0; index < members; index++) {
      const owner = await fighter({ firstSlot: TARGET, stamina: 100, schedule: { morning: REST, afternoon: { kind: 'dungeon', dungeonId }, evening: REST } });
      await sql`update public.gladiators set level=${dungeonId === 'troll-hall' ? 12 : 3} where id=${owner.gid}`;
      await setup(owner.gid, index);
    }
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await completePreparations();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
    const [grouping] = await claim('pair');
    const grouped = await DEFAULT_EXECUTORS.v3.pair!(grouping) as DungeonGroupingResult;
    expect(grouped.runs).toHaveLength(1);
    expect(await complete(grouping, grouped)).toMatchObject({ ok: true });
    expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
    const [sim] = await claim('simulation');
    expect(sim.rulesVersion).toBe('v3');
    return sim;
  }
  /** The worker's own plan for the run's input under a seed whose party reaches (or not) the major in fight 4. */
  function planReaching(sim: JobLease, reached: boolean): DungeonRunPlan {
    for (let n = 0; n < 400; n++) {
      const plan = planDungeonRun(sim.snapshot as DungeonRunInput, `${sim.seed}:${n}`, RULES_V3);
      if ((plan.fights.length === 4) === reached) return plan;
    }
    throw new Error(`no seed ${reached ? 'reaches' : 'stops before'} fight 4`);
  }
  const entryOf = (plan: DungeonRunPlan) => plan.fights[0].log.participants.filter(p => p.side === 0).sort((x, y) => x.seat! - y.seat!);
  const sumMean = (values: readonly number[]) => values.reduce((sum, value) => sum + Math.min(35, value), 0) / values.length;

  it('accepts a v3 dungeon result whose boss matches its fights and refuses an altered entry armor or boss', async () => {
    const sim = await leasedRun('wolf-den', 2);
    const plan = planReaching(sim, true);
    const boss = plan.boss!;
    const entry = entryOf(plan);
    expect(entry.map(p => p.role)).toEqual(['gladiator', 'gladiator', 'hireling']);
    expect(boss.entryArmor).toEqual(entry.map(p => p.armor));
    expect(boss.averageArmor).toBe(sumMean(boss.entryArmor));
    expect(Number.isInteger(boss.averageArmor)).toBe(false);
    const major = plan.fights[3].log.participants.find(p => p.role === 'major')!;
    expect([major.maxHealth, major.weaponDamage]).toEqual([boss.maxHp, boss.damage]);
    const swapped = [...boss.entryArmor].reverse();
    expect(swapped).not.toEqual(boss.entryArmor);
    const next = (value: number) => value + Number.EPSILON * Math.max(1, value) * 4;
    const bad: [string, unknown][] = [
      ['no boss', withKey(plan, 'boss', ABSENT)],
      ['a null boss', withKey(plan, 'boss', null)],
      ['a boss array', withKey(plan, 'boss', [boss])],
      ['an extra boss key', withKey(plan, 'boss', { ...boss, intervalMs: 1300 })],
      ['a missing boss key', withKey(plan, 'boss', withKey(boss, 'damage', ABSENT))],
      ['an altered entry armor', withKey(plan, 'boss', { ...boss, entryArmor: [boss.entryArmor[0] + 1, ...boss.entryArmor.slice(1)] })],
      ['entry armor in another order', withKey(plan, 'boss', { ...boss, entryArmor: swapped })],
      ['two entry seats', withKey(plan, 'boss', { ...boss, entryArmor: boss.entryArmor.slice(0, 2) })],
      ['entry armor as text', withKey(plan, 'boss', { ...boss, entryArmor: boss.entryArmor.map(String) })],
      ['an altered average', withKey(plan, 'boss', { ...boss, averageArmor: boss.averageArmor + 0.5 })],
      ['an average one step off', withKey(plan, 'boss', { ...boss, averageArmor: next(boss.averageArmor) })],
      ['an average as text', withKey(plan, 'boss', { ...boss, averageArmor: String(boss.averageArmor) })],
      ['an altered boss health', withKey(plan, 'boss', { ...boss, maxHp: boss.maxHp + 5 })],
      ['an altered boss damage', withKey(plan, 'boss', { ...boss, damage: boss.damage + 1 })],
      ['a fractional boss health', withKey(plan, 'boss', { ...boss, maxHp: boss.maxHp + 0.5 })],
      ['a zero boss damage', withKey(plan, 'boss', { ...boss, damage: 0 })],
    ];
    for (const [label, result] of bad) {
      expect(await complete(sim, result), label).toMatchObject(invalid);
      expect(await sql`select count(*)::int as n from private.dungeon_results`, label).toEqual([{ n: 0 }]);
    }
    expect(await complete(sim, plan)).toMatchObject({ ok: true });
    const [{ stored }] = await sql`select plan->'boss' as stored from private.dungeon_results`;
    expect(stored).toEqual(boss);
    // The revealed fight logs keep every unit's aim, 0 in a dungeon.
    await revealDue();
    const fights = await sql`select ordinal::int, log from public.dungeon_fights order by ordinal` as unknown as { ordinal: number; log: PartyBattleLog }[];
    expect(fights.map(f => f.ordinal)).toEqual([1, 2, 3, 4]);
    for (const fight of fights) {
      expect(fight.log).toEqual(JSON.parse(JSON.stringify(plan.fights[fight.ordinal - 1].log)));
      for (const p of fight.log.participants) expect(p.arenaHitBonus).toBe(0);
    }
  }, 120_000);

  it('averages the capped entry armor of the gladiators\' seats only in Troll Hall, and checks the boss only in a reached fight 4', async () => {
    // One gladiator in a rare tier-10 heavy kit (armor above the cap of 35), one in starter gear, one hireling.
    const sim = await leasedRun('troll-hall', 2, (gid, index) => index === 0 ? equip(gid, { weapon: 'sword:10:common',
      offHand: 'round-shield:10:rare', head: 'iron-helmet:10:rare', body: 'heavy-armor:10:rare', feet: 'heavy-boots:10:rare' }) : Promise.resolve());
    const plan = planReaching(sim, false);
    const boss = plan.boss!;
    const entry = entryOf(plan);
    expect(entry.map(p => p.role)).toEqual(['gladiator', 'gladiator', 'hireling']);
    const gladiators = entry.filter(p => p.role === 'gladiator').map(p => p.armor);
    expect(Math.max(...gladiators)).toBeGreaterThan(35);
    expect(boss.averageArmor).toBe(sumMean(gladiators));
    const allSeats = sumMean(boss.entryArmor), uncapped = gladiators.reduce((sum, value) => sum + value, 0) / gladiators.length;
    expect(new Set([boss.averageArmor, allSeats, uncapped]).size).toBe(3);
    expect(plan.fights.length).toBeLessThan(4);
    expect(await complete(sim, withKey(plan, 'boss', { ...boss, averageArmor: allSeats })), 'all seats').toMatchObject(invalid);
    expect(await complete(sim, withKey(plan, 'boss', { ...boss, averageArmor: uncapped })), 'uncapped').toMatchObject(invalid);
    expect(await complete(sim, withKey(plan, 'boss', { ...boss, damage: 0 })), 'zero damage').toMatchObject(invalid);
    // Fight 4 was never fought: its health and damage are not compared with a log (still positive integers).
    expect(await complete(sim, withKey(plan, 'boss', { ...boss, maxHp: boss.maxHp + 5 }))).toMatchObject({ ok: true });
  }, 120_000);
});

// Real v1/v2/v3 logs from the engines.
function unit(rules: Rules, id: string, patch: Partial<FighterSnapshot> = {}, extra: Partial<BattleParticipant> = {}): BattleParticipant {
  return { id, gladiatorId: null, name: id, snapshot: { rulesVersion: rules.version, classId: null, stance: 'balanced',
    attributes: { strength: 3, agility: 3, vitality: 3, endurance: 3, precision: 3 }, maxHealth: 134, armor: 2.5, weaponDamage: 6.5, baseDamage: 8,
    attackIntervalMs: 1000, efficiency: 1, equipmentSilhouettes: ['sword:1:common'], ...(rules.version === 'v3' ? { arenaHitBonus: 0 } : {}), ...patch },
  ...extra };
}
function duelLog(rules: Rules): BattleLog {
  return simulateBattle({ battleId: `duel-${rules.version}`, rulesVersion: rules.version, rules, fighters: [unit(rules, 'left'), unit(rules, 'right')] }, 'duel');
}
function v3Duel(): BattleLog {
  return simulateBattle({ battleId: 'duel-v3', rulesVersion: 'v3', rules: RULES_V3,
    fighters: [unit(RULES_V3, 'archer', { arenaHitBonus: 0.0165 }), unit(RULES_V3, 'plain')] }, 'duel');
}
/** A duel with one health-potion drink (tests/db/health-potions.test.ts's scenario: 134 falls to 80, below 60%, and drinks back). */
function potionDuel(rules: Rules): BattleLog {
  const certain = { ...rules, combat: { ...rules.combat, minimumHit: 1, maximumHit: 1, minimumCritical: 0, maximumCritical: 0, maximumDurationMs: 4000 } } as Rules;
  const log = simulateBattle({ battleId: `potion-${rules.version}`, rulesVersion: rules.version, rules: certain, fighters: [
    unit(certain, 'attacker', { maxHealth: 1000, baseDamage: 54, armor: 0 }),
    unit(certain, 'drinker', { attackIntervalMs: 6000, armor: 0 }, { potion: potionFor(134, 60, 0.4) })] }, 'health-potion');
  expect(log.events.some(event => event.kind === 'potion')).toBe(true);
  return log;
}
function party(rules: Rules): PartyBattleLog {
  const units = [unit(rules, 'monster', { maxHealth: 300 }), unit(rules, 'hero'), unit(rules, 'helper', { armor: 7 })];
  return simulateSkirmish({ battleId: `party-${rules.version}`, rulesVersion: rules.version, rules,
    units: units.map((u, i) => ({ ...u, side: (i === 0 ? 1 : 0) as 0 | 1, role: i === 0 ? 'monster' as const : i === 1 ? 'gladiator' as const : 'hireling' as const,
      seat: i === 0 ? null : i - 1 })) }, 'party');
}
const v2PartyLog = () => party(RULES_V2);
const v3PartyLog = () => party(RULES_V3);
/** Every fight of a real v2 Wolf Den run (tests/fixtures/dungeon-builds.ts). */
function v2DungeonFights(): PartyBattleLog[] {
  const input = partyInput('wolf-den', [{ classId: 'duelist', level: 3 }, { classId: 'guardian', level: 7 }], 'dungeon:301:wolf-den:1');
  return planDungeonRun({ ...input, slotIndex: TARGET_SLOT, startsAtMs: TARGET_SLOT * SLOT }, 'replay', RULES_V2).fights.map(fight => fight.log as PartyBattleLog);
}
const TARGET_SLOT = 301;
const battle = async (value: unknown) => (await sql`select private.safe_battle_log(${sql.json(value as never)}::jsonb) as log`)[0].log;
const sanitized = async (value: unknown) => (await sql`select private.safe_party_log(${sql.json(value as never)}::jsonb) as log`)[0].log;
