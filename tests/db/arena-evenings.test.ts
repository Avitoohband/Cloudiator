import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { anonymous, sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, settleDue, SLOT, type Choices } from '../fixtures/boundary.ts';
import { DEFAULT_EXECUTORS, pairArena, prepareActivity, simulateArena } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { ArenaSimulationInput, ArenaSimulationResult, PairingInput, PairingResult } from '../../supabase/functions/_shared/backend/jobs.ts';
import { arenaOutcomes, estimateArenaStrength, estimateArenaStrengthCents, eveningRating, makeFallback } from '../../supabase/functions/_shared/domain/arena.ts';
import type { ArenaAssignment } from '../../supabase/functions/_shared/domain/arena.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { FighterSnapshot, JobLease, PreparationInput } from '../../supabase/functions/_shared/domain/types.ts';
import { readBouts, readHistory, readHistoryCounts, readTimeline } from '../../src/lib/api/reads.ts';

// 2.0 balance Task 12 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 3): a v3 Arena entry is an evening of
// three bouts (plan decisions D4, D5). private.arena_assignment_sides holds one row per bout of an activity (key activity and battle),
// private.arena_assignments its round; private.pairing_input sends the job version's history window (v3: the 54 slots before the
// target); private.accept_pairing (v3) takes every regular entrant exactly once in each of the rounds 1-3, the v3 battle ids, no pair
// twice in an evening, the frozen sides and NPC templates, and substitutes an eligible bot for an NPC sentinel at most once a round
// and never twice against one human. Phase 8 gives each bout its own simulation, carrying its round and every human side's frozen
// health potion (batch-2 ruling R2: the worker allows a drink in round r while the frozen count is at least r); the acceptance takes
// a drink only within that allowance. An evening freezes and sets aside up to 3 health potions, and its drinks are counted over all
// its bouts (R16). The pairings are the real v3 executor's (domain arena.ts matchArenaEvening).
// Task 13 (SQL35 section 4): a v3 bout's result is accepted only with the evening's renown (human 5/1, bot 1/0, NPC 1 or 2 by the
// bout's frozen reward seed and 0) and, for a human bout, the K-12 change from both sides' frozen ratings (zero-sum, ratingAfter
// floored at 0); one reveal at minute 60 writes one bout stage a round, each with its own log; settlement adds the three bouts
// (renown, the summed rating change floored once at 0, human wins and losses per human bout) and keeps each bout in the owner's
// summary and in the public history (one row a bout); retention removes all three bouts' detail. The domain (arena.ts
// arenaOutcomes and eveningRating) is the oracle.

type Loose = Record<string, any>;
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
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Bot fixtures (tests/db/bots.test.ts): a banned system identity, the registered catalog member, active and placed at `slot`. */
const systemIds = new Set<string>();
async function cleanSystemFixtures() {
  if (systemIds.size) await sql`delete from auth.users where id in ${sql([...systemIds])}`;
  systemIds.clear();
}
async function oldBot(key: string, slot: number) {
  const id = randomUUID();
  await sql`insert into auth.users(id,instance_id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,
      created_at,updated_at,banned_until,confirmation_token,recovery_token,email_change,email_change_token_new)
    values(${id},'00000000-0000-0000-0000-000000000000','authenticated','authenticated',${`${key}@ludus-nimbus.invalid`},'',
      ${sql.json({ provider: 'cloudiator-bot', providers: [], bot_key: key })},'{}',now(),now(),now()+interval '100 years','','','','')`;
  systemIds.add(id);
  await sql`select private.create_bot(${key},${id}::uuid)`;
  const [{ gid }] = await sql`select gladiator_id::text as gid from private.bots where member_key=${key}`;
  await sql`update public.gladiators set created_at_ms=${(slot - 30 * 18) * SLOT},orientation_end_ms=${slot * SLOT},
    processed_slot_index=${slot - 1},stamina_current=100 where id=${gid}`;
  expect((await sql`select private.activate_bot(${key}) as result`)[0].result).toEqual({ changed: true, active: true });
  return gid as string;
}

// A bot's system identity goes after the reset has removed its gladiator (as tests/db/bots.test.ts).
beforeEach(async () => { await resetWorld(299); await cleanSystemFixtures(); await retainV3(); });
afterEach(() => activate('v1'));
// The shared reset deletes every version but v1 and v2: restore the source's inactive v3 row afterwards.
afterAll(async () => { await resetWorld(null); await cleanSystemFixtures(); await retainV3(); await sql.end(); });

/** Slot 300 is a morning and no tournament slot: every Arena entrant fights the regular evening. */
const S = 300;
const ARENA: Choices = { morning: { kind: 'arena' }, afternoon: { kind: 'arena' }, evening: { kind: 'arena' } };
/** A health-potion stack as the Healer sells it. */
async function addPotion(gid: string, quantity: number) {
  const entry = CATALOG_V1.potions['health-potion'], id = randomUUID();
  const value = { id, ownerId: gid, catalogId: 'health-potion', catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats,
    quantity, origin: 'shop', binding: entry.binding, reservation: null };
  await sql`insert into public.item_instances values(${id},${gid},${sql.json(value as never)})`;
}
/** A Bronze Arena entrant at `slot` (10 earned points at level 1), optionally holding health potions (the default share, 40%). */
async function entrant(slot: number, options: { potions?: number; schedule?: Choices } = {}) {
  const owner = await fighter({ firstSlot: slot, schedule: options.schedule ?? ARENA });
  await sql`update public.gladiators set earned_points=10,unspent_points=0,level=1,tournament_opt_in=false where id=${owner.gid}`;
  if (options.potions) await addPotion(owner.gid, options.potions);
  return owner;
}
/** Phases 1-6 under the real v3 preparation executor, stopping where phase 7 waits for the pairing. */
async function toPairing(slot: number) {
  const token = await coordinatorLease();
  expect(await advance(slot, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
  await completePreparations();
  expect(await advance(slot, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
  return token;
}
type Bout = { battleId: string; kind: string; round: number; assignment: Loose };
const boutsAt = async (slot: number) => (await sql`select battle_id as "battleId",kind,round::int as round,assignment
  from private.arena_assignments where slot_index=${slot} order by round,battle_id`) as unknown as Bout[];
type Seat = { gid: string; activityId: string; battleId: string; side: number; round: number };
const seatsAt = async (slot: number) => (await sql`select a.gladiator_id::text as gid,s.activity_id::text as "activityId",s.battle_id as "battleId",
  s.side::int as side,x.round::int as round from private.arena_assignment_sides s join private.arena_assignments x on x.battle_id=s.battle_id
  join public.activities a on a.id=s.activity_id where x.slot_index=${slot} order by a.gladiator_id,x.round`) as unknown as Seat[];
/** Who `gid` fights in `bout`: the other human's id, 'npc', or 'bot:<id>'. */
function opponentOf(bout: Bout, gid: string): string {
  if (bout.kind === 'human') return bout.assignment.sides.find((side: Loose) => side.gladiatorId !== gid).gladiatorId;
  return bout.kind === 'npc' ? 'npc' : `bot:${bout.assignment.opponent.id}`;
}
/** The v3 battle id of a proposed bout (domain arena.ts matchArenaEvening, plus SQL's bot form). */
function v3BattleId(slot: number, bout: Loose) {
  const [first, second] = bout.sides.map((side: Loose) => side.gladiatorId);
  const tail = bout.kind === 'human' ? second : bout.kind === 'npc' ? 'npc' : `bot:${bout.opponent.id}`;
  return `arena:${slot}:r${bout.round}:${first}:${tail}`;
}
type Simulation = { key: string; input: ArenaSimulationInput & Loose };
const simulationsAt = async (slot: number) => (await sql`select dedupe_key as key,input from private.jobs where kind='simulation'
  and slot_index=${slot} order by dedupe_key`) as unknown as Simulation[];
/** Claims every due simulation (the claim takes five at a time). */
async function claimSimulations() {
  const jobs: JobLease[] = [];
  for (let batch = await claim('simulation'); batch.length; batch = await claim('simulation')) jobs.push(...batch);
  return jobs;
}
/**
 * The domain's own result for a bout under another seed whose log satisfies `wanted` (SQL never re-simulates a bout). Its outcomes
 * are the domain's for that log under the job's own seed, the bout's frozen reward seed (an NPC win's 1 or 2 renown, Task 13).
 */
function resultWhere(job: JobLease, wanted: (result: ArenaSimulationResult) => boolean): ArenaSimulationResult {
  const input = job.snapshot as ArenaSimulationInput;
  for (let n = 0; n < 400; n++) {
    const result = simulateArena(input, `${job.seed}:${n}`, RULES_V3);
    if (wanted(result)) return { ...result, outcomes: arenaOutcomes(input.assignment, result.log, job.seed) };
  }
  throw new Error('no seed gives the wanted bout');
}
const drinks = (result: ArenaSimulationResult, gid: string) => result.log.events.filter(event => event.kind === 'potion' && event.drinkerId === gid);

describe('v3 Arena evenings: three bouts per entrant (pairing)', () => {
  it('stores three bouts for every v3 Arena entrant', async () => {
    await activate('v3');
    const holder = await entrant(S, { potions: 5 });
    const others = [await entrant(S), await entrant(S), await entrant(S), await entrant(S)];
    const everyone = [holder, ...others].map(owner => owner.gid).sort();
    const token = await toPairing(S);

    const [job] = await claim('pair');
    expect(job.rulesVersion).toBe('v3');
    expect(JSON.stringify(job.snapshot)).not.toContain('healthPotion');
    const proposal = await DEFAULT_EXECUTORS.v3.pair!(job) as PairingResult;
    // Five equal starters: each round two human bouts and one sentinel.
    expect(proposal.assignments).toHaveLength(9);
    expect(await complete(job, proposal)).toMatchObject({ ok: true });
    expect(await complete(job, proposal)).toMatchObject({ ok: true, replayed: true });

    // One row a bout, stored exactly as proposed, its round in the column too.
    const bouts = await boutsAt(S);
    expect(bouts).toHaveLength(9);
    expect(bouts.map(bout => bout.assignment)).toEqual(expect.arrayContaining(json(proposal.assignments)));
    for (const bout of bouts) {
      expect([bout.round, bout.kind, bout.battleId]).toEqual([bout.assignment.round, bout.assignment.kind, bout.assignment.battleId]);
      expect(bout.battleId).toBe(v3BattleId(S, bout.assignment as never));
    }
    for (const round of [1, 2, 3]) expect(bouts.filter(bout => bout.round === round).map(bout => bout.kind).sort()).toEqual(['human', 'human', 'npc']);
    // Three side rows for every entrant, one in each round, all of its one activity; never the same human twice.
    const seats = await seatsAt(S);
    expect(seats).toHaveLength(15);
    expect([...new Set(seats.map(seat => seat.gid))].sort()).toEqual(everyone);
    for (const gid of everyone) {
      const own = seats.filter(seat => seat.gid === gid);
      expect(own.map(seat => seat.round)).toEqual([1, 2, 3]);
      expect(new Set(own.map(seat => seat.activityId)).size).toBe(1);
      const humans = own.map(seat => opponentOf(bouts.find(bout => bout.battleId === seat.battleId)!, gid)).filter(other => other !== 'npc');
      expect(new Set(humans).size).toBe(humans.length);
    }
    // The evening froze 3 of the holder's 5 health potions (one a bout) and set them aside.
    const [{ potion }] = await sql`select s.snapshot->'healthPotion' as potion from private.activity_snapshots s join public.activities a
      on a.id=s.activity_id where a.gladiator_id=${holder.gid} and a.slot_index=${S}`;
    expect(potion).toEqual({ belowPercent: 40, count: 3 });
    expect(await sql`select units from public.potion_set_asides where gladiator_id=${holder.gid}`).toEqual([{ units: 3 }]);

    // Phase 8: one simulation a bout, carrying its round (R2); the holder's side carries its frozen potion in each of its bouts; every
    // entrant's reveal and settlement wait for all three of its bouts.
    expect(await advance(S, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await sql`select units from public.potion_set_asides where gladiator_id=${holder.gid}`).toEqual([{ units: 3 }]);
    const sims = await simulationsAt(S);
    expect(sims.map(sim => sim.key).sort()).toEqual(bouts.map(bout => `arena:${bout.battleId}`).sort());
    for (const sim of sims) {
      const bout = bouts.find(candidate => `arena:${candidate.battleId}` === sim.key)!;
      expect(sim.input).toMatchObject({ kind: 'arena', battleId: bout.battleId, rulesVersion: 'v3', round: bout.round });
      const sides = sim.input.assignment.sides as unknown as Loose[];
      for (const side of sides) {
        if (side.gladiatorId === holder.gid) expect(side.healthPotion).toEqual({ belowPercent: 40, count: 3 });
        else expect(Object.hasOwn(side, 'healthPotion')).toBe(false);
      }
      expect({ ...sim.input.assignment, sides: sides.map(({ healthPotion: _potion, ...side }) => side) }).toEqual(bout.assignment);
    }
    const waits = await sql`select w.kind,w.activity_id::text as activity,count(*)::int as n from private.job_dependencies d
      join private.jobs w on w.id=d.job_id join private.jobs p on p.id=d.prerequisite_id
      where w.slot_index=${S} and p.kind='simulation' group by w.kind,w.activity_id order by w.kind,w.activity_id`;
    expect(waits.map(row => [row.kind, row.n])).toEqual([...everyone.map(() => ['reveal', 3]), ...everyone.map(() => ['settlement', 3])]);
  }, 120_000);

  it('refuses a v3 pairing with a repeated pair, a missing round, an entrant twice in a round, or a v2 battle id', async () => {
    await activate('v3');
    const owners = [await entrant(S), await entrant(S), await entrant(S), await entrant(S)];
    await toPairing(S);
    const [job] = await claim('pair');
    const proposal = await DEFAULT_EXECUTORS.v3.pair!(job) as PairingResult;
    // Four equal starters meet each other once: two human bouts a round.
    const valid = json(proposal.assignments) as Loose[];
    expect(valid.map(bout => [bout.round, bout.kind])).toEqual([[1, 'human'], [1, 'human'], [2, 'human'], [2, 'human'], [3, 'human'], [3, 'human']]);
    const inRound = (round: number) => valid.filter(bout => bout.round === round);
    const asRound = (bout: Loose, round: number) => ({ ...bout, round, battleId: v3BattleId(S, { ...bout, round }) });
    const [a] = valid[0].sides;
    const extraSentinel = { kind: 'npc', battleId: `arena:${S}:r1:${a.gladiatorId}:npc`, seasonId: valid[0].seasonId, league: valid[0].league,
      slotIndex: S, round: 1, sides: [a], opponent: { id: `npc:${a.gladiatorId}`, snapshot: makeFallback(a.fighter) } };
    const withoutRound = (bout: Loose) => { const { round: _round, ...rest } = bout; return rest; };
    const forged: [string, Loose[]][] = [
      ['a repeated pair', [...inRound(1), ...inRound(2), ...inRound(1).map(bout => asRound(bout, 3))]],
      ['a missing round', [...inRound(1), ...inRound(2)]],
      ['an entrant twice in a round', [...valid, extraSentinel]],
      ['a v2 battle id', valid.map((bout, i) => i === 0 ? { ...bout, battleId: `arena:${S}:${bout.sides[0].gladiatorId}:${bout.sides[1].gladiatorId}` } : bout)],
      ['a v2 bout (no round)', valid.map((bout, i) => i === 0 ? { ...withoutRound(bout), battleId: `arena:${S}:${bout.sides[0].gladiatorId}:${bout.sides[1].gladiatorId}` } : bout)],
      ['a fourth round', valid.map((bout, i) => i === valid.length - 1 ? asRound(bout, 4) : bout)],
      ['a round as text', valid.map((bout, i) => i === 0 ? { ...bout, round: '1' } : bout)],
      ['the round of another bout in its battle id', valid.map((bout, i) => i === 0 ? { ...bout, battleId: v3BattleId(S, { ...bout, round: 2 }) } : bout)],
      ['a side with a health potion', valid.map((bout, i) => i === 0 ? { ...bout, sides: [{ ...bout.sides[0], healthPotion: { belowPercent: 40, count: 1 } }, bout.sides[1]] } : bout)],
      ['an altered side', valid.map((bout, i) => i === 2 ? { ...bout, sides: [{ ...bout.sides[0], rating: bout.sides[0].rating + 1 }, bout.sides[1]] } : bout)],
      ['no bout at all', []],
    ];
    for (const [label, assignments] of forged) {
      expect(await complete(job, { ...proposal, assignments }), label).toMatchObject(invalid);
      expect(await sql`select count(*)::int as n from private.arena_assignments`, label).toEqual([{ n: 0 }]);
    }
    // The valid pairing is accepted, whatever the order of its bouts.
    expect(await complete(job, { ...proposal, assignments: [...valid].reverse() })).toMatchObject({ ok: true });
    const bouts = await boutsAt(S);
    expect(bouts.map(bout => bout.assignment)).toEqual(expect.arrayContaining(valid));
    expect(bouts).toHaveLength(6);
    const pairs = bouts.map(bout => bout.assignment.sides.map((side: Loose) => side.gladiatorId).sort().join(':'));
    expect(new Set(pairs).size).toBe(6);
    expect((await seatsAt(S)).filter(seat => seat.gid === owners[0].gid).map(seat => seat.round)).toEqual([1, 2, 3]);
  }, 120_000);

  it('substitutes bots once per round and never twice for one human', async () => {
    const MONDAY = Date.UTC(2026, 0, 5) / SLOT;
    const T = MONDAY + 8; // Monday's first on-duty evening schedules Rufus for Arena (tests/db/bots.test.ts).
    await resetWorld(T - 1);
    await retainV3();
    await activate('v3');
    const bot = await oldBot('rufus', T);
    const evening = { morning: { kind: 'rest' }, afternoon: { kind: 'rest' }, evening: { kind: 'arena' } };
    const holder = await entrant(T, { schedule: evening, potions: 3 }), plain = await entrant(T, { schedule: evening });
    // The humans' real v3 preparations (equal starters: they pair in round 1). Rufus keeps his kit and only his base damage is tuned
    // to the humans' strength estimate (bots.test.ts's tuning, at a realistic strength), so he is eligible for both.
    const tuned = (fighter: FighterSnapshot, cents: number) => {
      let low = 0, high = 100_000_000, best = fighter;
      while (low <= high) {
        const damage = Math.floor((low + high) / 2);
        const candidate = { ...fighter, baseDamage: damage / 100_000 };
        const strength = estimateArenaStrengthCents(candidate);
        if (Math.abs(strength - cents) < Math.abs(estimateArenaStrengthCents(best) - cents)) best = candidate;
        if (strength === cents) return candidate;
        if (strength < cents) low = damage + 1; else high = damage - 1;
      }
      return best;
    };
    const token = await coordinatorLease();
    expect(await advance(T, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    const prepared: JobLease[] = [];
    for (let jobs = await claim('prepare'); jobs.length; jobs = await claim('prepare')) prepared.push(...jobs);
    expect(prepared.map(job => job.gladiatorId).sort()).toEqual([bot, holder.gid, plain.gid].sort());
    const preps = Object.fromEntries(prepared.map(job => [job.gladiatorId!, prepareActivity(job.snapshot as PreparationInput, RULES_V3)]));
    const humanCents = estimateArenaStrengthCents(preps[holder.gid].arenaFighter);
    expect(estimateArenaStrengthCents(preps[plain.gid].arenaFighter)).toBe(humanCents);
    const fighters: Record<string, FighterSnapshot> = {};
    for (const job of prepared) {
      const prep = preps[job.gladiatorId!];
      const arenaFighter = job.gladiatorId === bot ? tuned(prep.arenaFighter, humanCents) : prep.arenaFighter;
      fighters[job.gladiatorId!] = arenaFighter;
      expect(await complete(job, job.gladiatorId === bot ? { ...prep, arenaFighter, npcTemplate: makeFallback(arenaFighter),
        arenaStrength: estimateArenaStrength(arenaFighter) } : prep)).toMatchObject({ ok: true });
    }
    const botCents = estimateArenaStrengthCents(fighters[bot]);
    expect(4 * botCents).toBeGreaterThanOrEqual(3 * humanCents);
    expect(4 * botCents).toBeLessThanOrEqual(5 * humanCents);
    expect(await advance(T, token)).toMatchObject({ phase: 7, wait: 'pairing' });
    const [job] = await claim('pair');
    expect(JSON.stringify(job.snapshot)).not.toContain(bot);
    const proposal = await DEFAULT_EXECUTORS.v3.pair!(job) as PairingResult;
    expect(proposal.assignments.map(bout => [bout.round, bout.kind])).toEqual([[1, 'human'], [2, 'npc'], [2, 'npc'], [3, 'npc'], [3, 'npc']]);
    expect(await complete(job, proposal)).toMatchObject({ ok: true });

    // In proposal order, a sentinel becomes Rufus unless Rufus already fights this round or already met this human this evening.
    const usedRounds = new Set<number>(), met = new Set<string>();
    const expected = (json(proposal.assignments) as Loose[]).map(bout => {
      const gid = bout.sides[0].gladiatorId;
      if (bout.kind !== 'npc' || usedRounds.has(bout.round) || met.has(gid)) return bout;
      usedRounds.add(bout.round); met.add(gid);
      const opponent = { id: bot, name: 'Rufus', snapshot: fighters[bot] };
      return { ...bout, kind: 'bot', opponent, battleId: v3BattleId(T, { ...bout, kind: 'bot', opponent }) };
    });
    const bouts = await boutsAt(T);
    expect(bouts.map(bout => bout.assignment)).toEqual(expect.arrayContaining(json(expected)));
    expect(bouts).toHaveLength(5);
    expect(bouts.map(bout => [bout.round, bout.kind]).sort()).toEqual([[1, 'human'], [2, 'bot'], [2, 'npc'], [3, 'bot'], [3, 'npc']]);
    for (const gid of [holder.gid, plain.gid]) {
      const own = bouts.filter(bout => bout.assignment.sides.some((side: Loose) => side.gladiatorId === gid)).map(bout => opponentOf(bout, gid));
      expect(own.filter(other => other === `bot:${bot}`), gid).toHaveLength(1);
      expect(own, gid).toHaveLength(3);
    }
    for (const bout of bouts.filter(candidate => candidate.kind === 'bot')) {
      expect(bout.battleId).toBe(`arena:${T}:r${bout.round}:${bout.assignment.sides[0].gladiatorId}:bot:${bot}`);
    }
    // The database keeps one Rufus a round, whatever writes the row; another round of the same evening may hold it again.
    await rollback(async tx => {
      const copy = (q: TransactionSql, battle: string, round: number) => q`insert into private.arena_assignments
        (battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms,round)
        select ${battle},pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms,${round}::smallint
        from private.arena_assignments where slot_index=${T} and kind='bot' and round=2 returning battle_id`;
      await expect(tx.savepoint(sp => copy(sp, 'copy:2', 2))).rejects.toMatchObject({ code: '23505', constraint_name: 'arena_one_bot_per_round' });
      expect(await copy(tx, 'copy:1', 1)).toEqual([{ battle_id: 'copy:1' }]);
    });

    // Each bot bout's simulation input is the stored assignment with the human's frozen potion on its side. Task 13: a v3 bot bout pays
    // 1 renown for the human's win (v2's 2, a fifth of 10, is refused) and 0 for its loss, and never moves a rating. The holder's bout
    // is accepted with the holder winning, the other with Rufus winning.
    expect(await advance(T, token)).toMatchObject({ status: 'complete' });
    const botJobs = (await claimSimulations()).filter(sim => (sim.snapshot as Loose).assignment.kind === 'bot');
    expect(botJobs).toHaveLength(2);
    for (const sim of botJobs) {
      const input = sim.snapshot as Loose;
      const stored = bouts.find(bout => bout.battleId === input.battleId)!;
      const { healthPotion, ...side } = input.assignment.sides[0];
      const holding = side.gladiatorId === holder.gid, label = holding ? 'holder' : 'plain';
      if (holding) expect(healthPotion).toEqual({ belowPercent: 40, count: 3 });
      else expect(Object.hasOwn(input.assignment.sides[0], 'healthPotion')).toBe(false);
      expect({ ...input.assignment, sides: [side] }).toEqual(stored.assignment);
      expect(input.round).toBe(stored.round);
      const result = resultWhere(sim, candidate => candidate.log.winnerId === (holding ? holder.gid : bot));
      const [outcome] = result.outcomes as Loose[];
      expect([outcome.rewards.renown, outcome.ratingDelta, outcome.ratingAfter], label).toEqual([holding ? 1 : 0, 0, side.rating]);
      const forged = (change: Loose) => ({ ...result, outcomes: [{ ...outcome, ...change }] });
      expect(await complete(sim, forged({ rewards: { ...outcome.rewards, renown: holding ? 2 : 1 } })), `${label}: renown`).toMatchObject(invalid);
      expect(await complete(sim, forged({ ratingDelta: 1, ratingAfter: side.rating + 1 })), `${label}: rating`).toMatchObject(invalid);
      expect(await complete(sim, result), label).toMatchObject({ ok: true });
    }
  }, 120_000);

  it('passes a 54-slot history for v3 and 18 for v2', async () => {
    await activate('v3');
    const [first, second] = [await entrant(S), await entrant(S)];
    const token = await coordinatorLease();
    expect(await advance(S, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    await completePreparations();
    // Earlier bouts between the two (regular and tournament), just inside and just outside each window.
    const meet = async (slot: number) => {
      const [{ id }] = await sql`insert into private.jobs(kind,dedupe_key,slot_index,input,rules_version,due_at_ms,status)
        values('pair',${`history-pair:${slot}`},${slot},'{}','v2',0,'completed') returning id`;
      await sql`insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms)
        values(${`history:${slot}`},${id},${slot},'bronze',0,'human','seed',${sql.json({ sides: [{ gladiatorId: first.gid }, { gladiatorId: second.gid }] })},0)`;
      return id as string;
    };
    const bracket = async (slot: number, pairJob: string) => sql.begin(async tx => {
      await tx`set local session_replication_role = replica`;
      const tid = `tournament:${slot}:bronze`;
      await tx`insert into private.tournaments(id,pairing_job_id,slot_index,league,season_index,rules_version,starts_at_ms,settles_at_ms,size,rounds,reveal_at_ms,created_at_ms)
        values(${tid},${pairJob},${slot},'bronze',0,'v2',0,0,2,1,'[0]',0)`;
      await tx`insert into private.tournament_bouts(id,tournament_id,round,position,parent_bout_ids,placed,bye,reveal_at_ms,seed,result)
        values(${`${tid}:1:0`},${tid},1,0,'[]',${tx.json([second.gid, first.gid])},false,0,'seed',null)`;
    });
    for (const slot of [S - 55, S - 54, S - 19, S - 18, S - 1]) {
      const id = await meet(slot);
      if (slot === S - 55 || slot === S - 54) await bracket(slot, id);
    }
    expect(await advance(S, token)).toMatchObject({ phase: 7, wait: 'pairing' });
    const [job] = await claim('pair');
    const input = job.snapshot as PairingInput;
    expect(input.historyFromSlot).toBe(S - 54);
    expect(input.recent).toEqual([S - 54, S - 54, S - 19, S - 18, S - 1].map((slotIndex, i) =>
      ({ slotIndex, gladiatorIds: i === 1 ? [second.gid, first.gid] : [first.gid, second.gid] })));
    // The v3 worker refuses a narrower window (Task 10's finding: the 18-slot v2 window failed every v3 pairing as invalid-input).
    expect(() => pairArena({ ...input, historyFromSlot: S - 53 }, job.seed, RULES_V3)).toThrow();
    expect(() => pairArena({ ...input, historyFromSlot: S - 18 }, job.seed, RULES_V3)).toThrow();
    const proposal = pairArena(input, job.seed, RULES_V3);
    expect(proposal.assignments.map(bout => [bout.round, bout.kind])).toEqual([[1, 'human'], [2, 'npc'], [2, 'npc'], [3, 'npc'], [3, 'npc']]);
    expect(await complete(job, proposal)).toMatchObject({ ok: true });

    // v1 and v2 keep 18 slots, byte for byte as 24-dungeons.sql's statement (created as pg_temp.pairing_input_m40, rolled back).
    const source = readFileSync(new URL('../../supabase/sql/24-dungeons.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const match = /create or replace function private\.pairing_input\(target bigint[^]*?\n\$\$;/.exec(source);
    expect(match).not.toBeNull();
    let compared = 0;
    await rollback(async tx => {
      await tx.unsafe(match![0].replace('private.pairing_input(', 'pg_temp.pairing_input_m40('));
      for (const version of ['v1', 'v2'] as const) {
        const [row] = await tx`select private.pairing_input(${S},'bronze',0,${version})::text as now,
          pg_temp.pairing_input_m40(${S},'bronze',0,${version})::text as before,private.pairing_input(${S},'bronze',0,${version}) as value`;
        expect(row.now, version).toBe(row.before);
        expect(row.value.historyFromSlot, version).toBe(S - 18);
        expect(row.value.recent.map((pairing: Loose) => pairing.slotIndex), version).toEqual([S - 18, S - 1]);
        compared += 1;
      }
      // v3 differs only in its window.
      const [{ v3, v2 }] = await tx`select private.pairing_input(${S},'bronze',0,'v3') as v3,private.pairing_input(${S},'bronze',0,'v2') as v2`;
      expect({ ...v3, rulesVersion: 'v2', historyFromSlot: S - 18, recent: v2.recent }).toEqual(v2);
    });
    expect(compared).toBe(2);
  }, 120_000);
});

describe('v3 Arena evenings: each bout\'s potion allowance (R2, R16)', () => {
  it('accepts a bout\'s potion drink only within its round\'s allowance, from the side that holds it (R2)', async () => {
    await activate('v3');
    // Two potions held: the frozen count is 2, so the holder may drink in rounds 1 and 2, not in round 3.
    const holder = await entrant(S, { potions: 2 }), other = await entrant(S);
    const token = await toPairing(S);
    const [job] = await claim('pair');
    expect(await complete(job, await DEFAULT_EXECUTORS.v3.pair!(job))).toMatchObject({ ok: true });
    expect(await advance(S, token)).toMatchObject({ phase: 9, status: 'complete' });
    const sims = await claimSimulations();
    expect(sims).toHaveLength(5);
    const holderBout = (round: number) => sims.find(sim => (sim.snapshot as Loose).round === round
      && (sim.snapshot as Loose).assignment.sides.some((side: Loose) => side.gladiatorId === holder.gid))!;
    for (const sim of sims) expect((sim.snapshot as Loose).round).toBe((sim.snapshot as Loose).assignment.round);

    // Round 2 (a sentinel): the worker under some seed drinks one; it is accepted. The same drink at another share is not.
    const second = holderBout(2);
    expect((second.snapshot as Loose).assignment.kind).toBe('npc');
    const drank = resultWhere(second, result => drinks(result, holder.gid).length === 1);
    const [drink] = drinks(drank, holder.gid) as Loose[];
    expect(drink.belowPercent).toBe(40);
    const atShare = (share: number) => ({ ...drank, log: { ...drank.log, events: drank.log.events.map(event => event === drink ? { ...event, belowPercent: share } : event) } });
    expect(drink.healthBefore * 100).toBeLessThan(40 * drank.log.participants[0].maxHealth);
    expect(await complete(second, atShare(60)), 'another share').toMatchObject(invalid);
    expect(await complete(second, drank)).toMatchObject({ ok: true });

    // Round 3: the worker never lets the holder drink (count 2 < round 3); the same drink placed in its log is refused, as is the NPC
    // drinking it. The real result is accepted.
    const third = holderBout(3);
    const real = await DEFAULT_EXECUTORS.v3.simulation!(third) as ArenaSimulationResult;
    for (let n = 0; n < 40; n++) expect(drinks(simulateArena(third.snapshot as ArenaSimulationInput, `${third.seed}:${n}`, RULES_V3), holder.gid)).toEqual([]);
    const placed = (drinkerId: string) => ({ ...real, log: { ...real.log, events: [{ ...drink, sequence: 0, elapsedMs: 0, drinkerId,
      healthBefore: 1, healthAfter: 2 }, ...real.log.events] } });
    expect(await complete(third, placed(holder.gid)), 'over the allowance').toMatchObject(invalid);
    expect(await complete(third, placed(`npc:${holder.gid}`)), 'the NPC').toMatchObject(invalid);
    expect(await sql`select count(*)::int as n from private.arena_results where battle_id=${(third.snapshot as Loose).battleId}`).toEqual([{ n: 0 }]);
    expect(await complete(third, real)).toMatchObject({ ok: true });

    // Round 1 (the two humans): the side without potions never drinks; the holder's drink there is within its allowance.
    const first = holderBout(1);
    expect((first.snapshot as Loose).assignment.kind).toBe('human');
    const firstReal = await DEFAULT_EXECUTORS.v3.simulation!(first) as ArenaSimulationResult;
    expect(drinks(firstReal, other.gid)).toEqual([]);
    const otherDrinks = { ...firstReal, log: { ...firstReal.log, events: [{ ...drink, sequence: 0, elapsedMs: 0, drinkerId: other.gid,
      healthBefore: 1, healthAfter: 2 }, ...firstReal.log.events] } };
    expect(await complete(first, otherDrinks), 'a side without potions').toMatchObject(invalid);
    expect(await complete(first, firstReal)).toMatchObject({ ok: true });
  }, 120_000);

  it('counts an evening\'s drinks over all its bouts and sets aside up to three for it (R16)', async () => {
    expect(await sql`select k as kind,private.health_potion_most(k,null) as most from unnest(array['arena','expedition','dungeon','tournament','rest']) k`)
      .toEqual([{ kind: 'arena', most: 3 }, { kind: 'expedition', most: 3 }, { kind: 'dungeon', most: 4 }, { kind: 'tournament', most: 30 },
        { kind: 'rest', most: 0 }]);
    const owner = await fighter(), rival = await fighter();
    const drink = (drinkerId: string) => ({ kind: 'potion', sequence: 1, elapsedMs: 1000, drinkerId, belowPercent: 40, healthBefore: 40, healthAfter: 94 });
    const log = (...events: object[]) => ({ events: [{ kind: 'attack', sequence: 0, elapsedMs: 500 }, ...events, { kind: 'victory', sequence: 9, elapsedMs: 2000 }] });
    await rollback(async tx => {
      // Fixture rows only: the replica role skips the foreign keys and guards, never the keys and checks.
      await tx`set local session_replication_role = replica`;
      const activity = async (gid: string) => {
        const [{ id }] = await tx`insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status)
          values(${gid},${S},${S * SLOT},${(S + 1) * SLOT},'{"kind":"arena"}','arena','active') returning id`;
        return id as string;
      };
      const mine = await activity(owner.gid), theirs = await activity(rival.gid);
      const bout = async (round: number, kind: string, sides: string[], events: object[]) => {
        const battle = `arena:${S}:r${round}:fixture`;
        await tx`insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms,round)
          values(${battle},${randomUUID()},${S},'bronze',0,${kind},'seed','{}',0,${round})`;
        for (const [side, activityId] of sides.entries()) {
          await tx`insert into private.arena_assignment_sides(activity_id,battle_id,side) values(${activityId},${battle},${side})`;
        }
        await tx`insert into private.arena_results(battle_id,simulation_job_id,log,outcomes,created_at_ms)
          values(${battle},${randomUUID()},${tx.json(log(...events) as never)},'[]',0)`;
      };
      // Round 1 against the rival (both drink), round 2 a sentinel (no drink), round 3 a sentinel (a drink).
      await bout(1, 'human', [mine, theirs], [drink(rival.gid), drink(owner.gid)]);
      await bout(2, 'npc', [mine], []);
      await bout(3, 'npc', [mine], [drink(owner.gid)]);
      expect(await tx`select count(*)::int as n from private.arena_assignment_sides where activity_id=${mine}`).toEqual([{ n: 3 }]);
      const drunk = async (id: string) => (await tx`select private.activity_potions_drunk(${id}::uuid) as n`)[0].n;
      expect({ mine: await drunk(mine), theirs: await drunk(theirs) }).toEqual({ mine: 2, theirs: 1 });
    });
  });
});

// ---------------------------------------------------------------- Task 13: an evening's results, reveal, settlement, history, retention

const REVEAL_MS = 3_600_000;
/** `gid`'s Bronze rating of season 0 (slot 300's) as phase 5 keeps it, set before the evening freezes it. */
async function rated(gid: string, rating: number) {
  await sql`insert into private.arena_ratings(gladiator_id,league,season_index,rating) values(${gid},'bronze',0,${rating})`;
  await sql`update public.gladiators set rating=${rating} where id=${gid}`;
}
/** Pairs slot S with the real v3 executor and runs phase 8; the coordinator token and the stored bouts. */
async function pairEvening() {
  const token = await toPairing(S);
  const [job] = await claim('pair');
  expect(await complete(job, await DEFAULT_EXECUTORS.v3.pair!(job))).toMatchObject({ ok: true });
  expect(await advance(S, token)).toMatchObject({ phase: 9, status: 'complete' });
  return { token, bouts: await boutsAt(S) };
}
/** Completes every due reveal (all are historical) with the worker's empty result. */
async function revealAll() {
  for (let n = 0; n < 10; n++) {
    const reveals = (await claim('reveal')).filter(job => job.kind === 'reveal');
    if (reveals.length === 0) return;
    for (const job of reveals) expect(await complete(job, {})).toMatchObject({ ok: true });
  }
}
/** Runs the worker for slot S until every activity of the slot has settled (its reveals and settlements are historical, so due). */
async function drain(token: string) {
  for (let round = 0; round < 40; round++) {
    const report = await settleDue(S, token);
    expect(report.failed, `round ${round}`).toBe(0);
    const [{ open }] = await sql`select count(*)::int as open from public.activities where slot_index=${S} and status<>'completed'`;
    if (open === 0) return;
  }
  throw new Error('the evening did not settle');
}
type EveningBout = { round: number; battleId: string; kind: string; side: number; activityId: string; assignment: Loose; seed: string; log: Loose; outcome: Loose };
/** `gid`'s bouts of the evening at slot S in round order, each with its stored log and this side's accepted outcome. */
const eveningOf = async (gid: string, q: Sql | TransactionSql = sql) => (await q`select x.round::int as round,x.battle_id as "battleId",x.kind,
    s.side::int as side,s.activity_id::text as "activityId",x.assignment,x.seed,r.log,r.outcomes->(s.side::integer) as outcome
  from private.arena_assignment_sides s join private.arena_assignments x on x.battle_id=s.battle_id
  join public.activities a on a.id=s.activity_id join private.arena_results r on r.battle_id=x.battle_id
  where a.gladiator_id=${gid} and x.slot_index=${S} order by x.round`) as unknown as EveningBout[];
/** What the domain pays for an evening (arena.ts): each bout's arenaOutcomes under its frozen seed, the rating by eveningRating once. */
function domainEvening(bouts: EveningBout[], before: number) {
  const outcomes = bouts.map(bout => arenaOutcomes(bout.assignment as ArenaAssignment, bout.log as never, bout.seed)[bout.side]);
  const human = outcomes.filter((_, i) => bouts[i].kind === 'human');
  return {
    outcomes, renown: outcomes.reduce((sum, outcome) => sum + outcome.rewards.renown, 0),
    after: eveningRating(before, outcomes.filter((_, i) => bouts[i].kind !== 'bot').map(outcome => outcome.ratingDelta), RULES_V3),
    wins: human.filter(outcome => outcome.success).length, losses: human.filter(outcome => !outcome.success).length,
    won: outcomes.filter(outcome => outcome.success).length,
    bouts: outcomes.map((outcome, i) => ({ round: bouts[i].round, kind: bouts[i].kind, result: outcome.result, renown: outcome.rewards.renown,
      ratingDelta: outcome.ratingDelta })),
  };
}
const ratingOf = async (gid: string) => ({ ...(await sql`select r.rating::int as rating,r.human_wins::int as wins,r.human_losses::int as losses,
  g.rating::int as public from private.arena_ratings r join public.gladiators g on g.id=r.gladiator_id
  where r.gladiator_id=${gid} and r.league='bronze' and r.season_index=0`)[0] });
const renownOf = async (gid: string) => Number((await sql`select renown::text from public.wallets where gladiator_id=${gid}`)[0].renown);
/**
 * `gid`'s settled evening against the domain (domainEvening from its frozen pre-evening rating `before`): every accepted outcome, its
 * rating row (rating, human wins and losses) and public rating, the wallet's renown since `renownBefore`, its summary and its public
 * bouts in result_details, all exactly.
 */
async function expectSettledAsDomain(gid: string, before: number, renownBefore: number, label: string) {
  const evening = await eveningOf(gid);
  expect(evening.map(bout => bout.round), label).toEqual([1, 2, 3]);
  const expected = domainEvening(evening, before);
  expect(evening.map(bout => bout.outcome), label).toEqual(JSON.parse(JSON.stringify(expected.outcomes)));
  expect(await ratingOf(gid), label).toEqual({ rating: expected.after, wins: expected.wins, losses: expected.losses, public: expected.after });
  expect(await renownOf(gid) - renownBefore, label).toBe(expected.renown);
  const [activity] = await sql`select id::text,summary from public.activities where gladiator_id=${gid} and slot_index=${S}`;
  expect(activity.summary, label).toMatchObject({ result: 2 * expected.won > 3 ? 'victory' : 'defeat', success: 2 * expected.won > 3,
    ratingDelta: expected.after - before, rewards: { money: 0, renown: expected.renown }, bouts: expected.bouts });
  expect(await sql`select bouts from public.result_details where activity_id=${activity.id}`, label).toEqual([{ bouts: expected.bouts.map(bout =>
    ({ round: bout.round, result: bout.result, ...(bout.kind === 'bot' ? { arenaMode: 'unranked' } : {}) })) }]);
  return { evening, expected };
}

describe('v3 Arena evenings: results, reveal, settlement and history (Task 13)', () => {
  it('accepts a v3 bout result only with the evening\'s renown and the K-12 change from both frozen ratings', async () => {
    await activate('v3');
    // Two starters rated 4 before the evening: they meet in round 1 (equal ratings: the winner +6, the loser -6, whose bout projection
    // is floored at 0) and each fights its own sentinel in rounds 2 and 3.
    const [a, b] = [await entrant(S), await entrant(S)];
    for (const owner of [a, b]) await rated(owner.gid, 4);
    const { bouts } = await pairEvening();
    expect(bouts.map(bout => [bout.round, bout.kind])).toEqual([[1, 'human'], [2, 'npc'], [2, 'npc'], [3, 'npc'], [3, 'npc']]);
    const sims = await claimSimulations();
    expect(sims).toHaveLength(5);
    const human = sims.find(sim => (sim.snapshot as Loose).assignment.kind === 'human')!;
    expect(((human.snapshot as Loose).assignment.sides as Loose[]).map(side => side.rating)).toEqual([4, 4]);
    const stored = async (sim: JobLease) => (await sql`select count(*)::int as n from private.arena_results where battle_id=${(sim.snapshot as Loose).battleId}`)[0].n;

    // The human bout, as the real v3 executor returns it, and the same bout with each forged payment.
    const real = await DEFAULT_EXECUTORS.v3.simulation!(human) as ArenaSimulationResult;
    const sides = real.outcomes as Loose[];
    const winner = sides.find(outcome => outcome.success)!, loser = sides.find(outcome => !outcome.success)!;
    expect([winner.rewards.renown, winner.ratingDelta, winner.ratingAfter, loser.rewards.renown, loser.ratingDelta, loser.ratingAfter])
      .toEqual([5, 6, 10, 1, -6, 0]);
    const paying = (change: (outcome: Loose, won: boolean) => Loose) => ({ ...real,
      outcomes: sides.map(outcome => change(structuredClone(outcome), outcome.success)) });
    const renown = (outcome: Loose, value: number) => ({ ...outcome, rewards: { ...outcome.rewards, renown: value } });
    const forgedHuman: [string, unknown][] = [
      ['v2 renown 10 and 2', paying((outcome, won) => renown(outcome, won ? 10 : 2))],
      ['renown swapped', paying((outcome, won) => renown(outcome, won ? 1 : 5))],
      ['no renown for the loss', paying((outcome, won) => won ? outcome : renown(outcome, 0))],
      ['K 24 (+12 and -12)', paying((outcome, won) => ({ ...outcome, ratingDelta: won ? 12 : -12, ratingAfter: won ? 16 : 0 }))],
      ['not zero-sum (+6 and -5)', paying((outcome, won) => won ? outcome : { ...outcome, ratingDelta: -5 })],
      ['the applied change as the delta (-4)', paying((outcome, won) => won ? outcome : { ...outcome, ratingDelta: -4 })],
      ['the loser keeps its rating', paying((outcome, won) => won ? outcome : { ...outcome, ratingDelta: 0, ratingAfter: 4 })],
      ['the winner after without the gain', paying((outcome, won) => won ? { ...outcome, ratingAfter: 4 } : outcome)],
    ];
    for (const [label, result] of forgedHuman) expect(await complete(human, result), label).toMatchObject(invalid);
    expect(await stored(human)).toBe(0);
    expect(await complete(human, real)).toMatchObject({ ok: true });

    // The K-12 gain SQL checks is the domain's for every rating gap from -4000 to 4000 (the real bout's assignment and log, its sides'
    // frozen ratings moved: the logged winner rated 4000-d against 4000).
    const assignment = (human.snapshot as Loose).assignment as Loose;
    const won = (assignment.sides as Loose[]).findIndex(side => side.gladiatorId === real.log.winnerId);
    const domainGains = Array.from({ length: 8001 }, (_, i) => i - 4000).map(d => {
      const moved = { ...assignment, sides: assignment.sides.map((side: Loose, i: number) => ({ ...side, rating: i === won ? 4000 - d : 4000 })) };
      return arenaOutcomes(moved as ArenaAssignment, real.log)[won].ratingDelta;
    });
    const sqlGains = (await sql`select private.evening_rating_gain(4000-d,4000) as gain from generate_series(-4000,4000) d order by d`).map(row => row.gain);
    expect(sqlGains).toEqual(domainGains);
    expect([...new Set(domainGains)].sort((x, y) => x - y)).toEqual(Array.from({ length: 13 }, (_, i) => i));

    // A sentinel bout pays a win 1 or 2 renown, drawn from the bout's frozen reward seed (seededRandom(`${seed}:renown-rounding`)),
    // a loss 0, and never moves a rating. Every forged payment is refused.
    const npcs = sims.filter(sim => (sim.snapshot as Loose).assignment.kind === 'npc');
    const draws: number[] = [];
    for (const [n, sim] of npcs.entries()) {
      const side = (sim.snapshot as Loose).assignment.sides[0] as Loose;
      const [{ seed }] = await sql`select seed from private.arena_assignments where battle_id=${(sim.snapshot as Loose).battleId}`;
      expect(sim.seed).toBe(seed);
      const humanWins = n % 2 === 0;
      const result = resultWhere(sim, candidate => (candidate.log.winnerId === side.gladiatorId) === humanWins);
      const [outcome] = result.outcomes as Loose[];
      const draw = seededRandom(`${seed}:renown-rounding`)();
      draws.push(draw);
      expect(outcome.rewards.renown).toBe(humanWins ? (draw < 0.5 ? 2 : 1) : 0);
      expect([outcome.ratingDelta, outcome.ratingAfter]).toEqual([0, side.rating]);
      const one = (change: Loose) => ({ ...result, outcomes: [{ ...outcome, ...change }] });
      const forged: [string, unknown][] = humanWins
        ? [['the other draw', one({ rewards: { ...outcome.rewards, renown: 3 - outcome.rewards.renown } })],
          ['v2 renown 3', one({ rewards: { ...outcome.rewards, renown: 3 } })], ['no renown', one({ rewards: { ...outcome.rewards, renown: 0 } })]]
        : [['renown for a loss', one({ rewards: { ...outcome.rewards, renown: 1 } })]];
      forged.push(['a rating change', one({ ratingDelta: 1, ratingAfter: side.rating + 1 })]);
      for (const [label, value] of forged) expect(await complete(sim, value), `${label} (${n})`).toMatchObject(invalid);
      expect(await stored(sim)).toBe(0);
      expect(await complete(sim, result), String(n)).toMatchObject({ ok: true });
    }
    // The seeded draw SQL computes is the domain's first seededRandom value, for these seeds and 2,000 others: both are a whole number
    // of 2^-32 (mulberry32), compared exactly as that whole number.
    const seeds = [...npcs.map(sim => `${sim.seed}:renown-rounding`),
      ...Array.from({ length: 2000 }, (_, i) => `${randomUUID().replace(/-/g, '')}${i}:renown-rounding`), 'a', ':', 'Z~ !'];
    const sqlDraws = (await sql`select (private.seeded_first_draw(s)*4294967296)::bigint::text as draw from unnest(${seeds}::text[]) with ordinality u(s,n)
      order by n`).map(row => Number(row.draw));
    expect(sqlDraws).toEqual(seeds.map(seed => seededRandom(seed)() * 4294967296));
    expect(draws.map(draw => draw * 4294967296)).toEqual(sqlDraws.slice(0, npcs.length));
    expect(sqlDraws.every(Number.isSafeInteger)).toBe(true);
  }, 120_000);

  it('reveals each bout with its own replay at minute 60', async () => {
    await activate('v3');
    // Five equal starters: each round two human bouts and one sentinel, every entrant three bouts.
    const owners = [await entrant(S), await entrant(S), await entrant(S), await entrant(S), await entrant(S)];
    const renownBefore = new Map<string, number>();
    for (const owner of owners) renownBefore.set(owner.gid, await renownOf(owner.gid));
    const { token, bouts } = await pairEvening();
    expect(bouts).toHaveLength(9);
    for (const sim of await claimSimulations()) expect(await complete(sim, await DEFAULT_EXECUTORS.v3.simulation!(sim))).toMatchObject({ ok: true });
    await revealAll();
    const minute60 = S * SLOT + REVEAL_MS;
    for (const owner of owners) {
      const evening = await eveningOf(owner.gid);
      expect(evening.map(bout => bout.round)).toEqual([1, 2, 3]);
      const activityId = evening[0].activityId;
      // The staging stage, then one bout stage a round, all revealed at minute 60, each with its own bout's frozen log.
      const stages = await sql`select ordinal::int,reveal_at_ms::float8 as reveal,stage from public.activity_stages where activity_id=${activityId} order by ordinal`;
      expect(stages.map(row => [row.ordinal, row.stage.kind])).toEqual([[0, 'staging'], [1, 'bout'], [2, 'bout'], [3, 'bout']]);
      for (const bout of evening) {
        const { reveal, stage } = stages[bout.round];
        const won = bout.log.winnerId === owner.gid;
        expect(reveal).toBe(minute60);
        expect(stage).toEqual({ id: `${activityId}:${bout.round}`, kind: 'bout', revealedAtMs: minute60, startedAtMs: minute60,
          endsAtMs: minute60 + bout.log.durationMs, label: `Bout ${bout.round} of 3: ${won ? 'victory' : 'defeat'}`, battleLog: bout.log });
        expect(bout.log.battleId).toBe(bout.battleId);
        expect(bout.battleId).toMatch(new RegExp(`^arena:${S}:r${bout.round}:`));
      }
      // Anyone reads the three replays through the public timeline.
      const timeline = await readTimeline(anonymous, activityId, { ownerSummary: false });
      expect(timeline.stages.filter(stage => stage.kind === 'bout').map(stage => stage.battleLog!.battleId)).toEqual(evening.map(bout => bout.battleId));
    }
    // A human bout's two sides reveal the same log.
    for (const bout of bouts.filter(candidate => candidate.kind === 'human')) {
      const logs = await sql`select s.stage->'battleLog' as log from public.activity_stages s join private.arena_assignment_sides d on d.activity_id=s.activity_id
        where d.battle_id=${bout.battleId} and s.ordinal=${bout.round}`;
      expect(logs).toHaveLength(2);
      expect(logs[0].log).toEqual(logs[1].log);
    }
    // Settled at minute 80: the results stage follows the three bouts (ordinal 4), and every entrant's evening (two human bouts and a
    // sentinel, or three human bouts) settles exactly as the domain adds it up from the frozen 1000 (Task 13 review, Important 1).
    await drain(token);
    for (const [n, owner] of owners.entries()) {
      const [{ id, ends }] = await sql`select id::text,ends_at_ms::float8 as ends from public.activities where gladiator_id=${owner.gid} and slot_index=${S}`;
      expect(await sql`select ordinal::int,stage->>'kind' as kind,stage->>'label' as label,reveal_at_ms::float8 as reveal from public.activity_stages
        where activity_id=${id} and ordinal>3`).toEqual([{ ordinal: 4, kind: 'return', label: 'Results credited', reveal: ends }]);
      const { evening, expected } = await expectSettledAsDomain(owner.gid, 1000, renownBefore.get(owner.gid)!, `entrant ${n}`);
      expect(expected.wins + expected.losses, `entrant ${n}`).toBe(evening.filter(bout => bout.kind === 'human').length);
    }
    // Five entrants: two human bouts a round, so the five evenings hold 12 human sides and 3 sentinel bouts in all.
    const sides = await Promise.all(owners.map(owner => eveningOf(owner.gid)));
    expect(sides.flat().filter(bout => bout.kind === 'human')).toHaveLength(12);
  }, 120_000);

  it('settles several human bouts: the nominal changes summed, one floor at 0, a human win or loss a bout', async () => {
    await activate('v3');
    // Four starters rated 4 meet each other once: three human bouts each, two a round (Task 13 review, Important 1). The riser loses
    // round 1 (-6 nominal: its bout's own projection floors at 0) and wins rounds 2 and 3 (+6 each, the gain from the frozen 4 against
    // 4). Summed and floored once, 4 - 6 + 6 + 6 = 10; floored after every bout it would be 12. Every other bout goes to its first side.
    const owners = [await entrant(S), await entrant(S), await entrant(S), await entrant(S)];
    for (const owner of owners) await rated(owner.gid, 4);
    const renownBefore = new Map<string, number>();
    for (const owner of owners) renownBefore.set(owner.gid, await renownOf(owner.gid));
    const [riser] = owners;
    const { token, bouts } = await pairEvening();
    expect(bouts.map(bout => [bout.round, bout.kind])).toEqual([[1, 'human'], [1, 'human'], [2, 'human'], [2, 'human'], [3, 'human'], [3, 'human']]);
    for (const sim of await claimSimulations()) {
      const input = sim.snapshot as Loose, ids = (input.assignment.sides as Loose[]).map(side => side.gladiatorId as string);
      const winner = ids.includes(riser.gid) ? (input.round === 1 ? ids.find(id => id !== riser.gid)! : riser.gid) : ids[0];
      const result = resultWhere(sim, candidate => candidate.log.winnerId === winner);
      expect(await complete(sim, result)).toMatchObject({ ok: true });
    }
    await drain(token);

    // Every bout is zero-sum: +6 for its winner and -6 for its loser, from both frozen ratings.
    for (const bout of bouts) {
      const [{ outcomes }] = await sql`select outcomes from private.arena_results where battle_id=${bout.battleId}`;
      expect(outcomes.map((outcome: Loose) => outcome.ratingDelta).sort((x: number, y: number) => x - y), bout.battleId).toEqual([-6, 6]);
    }
    // Every entrant settles as the domain adds its three human bouts up, with three human wins and losses counted.
    for (const [n, owner] of owners.entries()) {
      const { evening, expected } = await expectSettledAsDomain(owner.gid, 4, renownBefore.get(owner.gid)!, `entrant ${n}`);
      expect(evening.map(bout => bout.kind), `entrant ${n}`).toEqual(['human', 'human', 'human']);
      expect(expected.wins + expected.losses, `entrant ${n}`).toBe(3);
    }
    // The riser: -6, +6, +6 nominal (its bouts' own projections 0, 10, 10); the rating is the sum floored once, 10, not the chain of
    // floors (12) nor any one bout's change; two human wins and one loss; renown 1 + 5 + 5.
    const rise = await eveningOf(riser.gid);
    expect(rise.map(bout => [bout.outcome.result, bout.outcome.ratingDelta, bout.outcome.ratingAfter])).toEqual([['defeat', -6, 0], ['victory', 6, 10],
      ['victory', 6, 10]]);
    expect(rise.reduce((rating, bout) => Math.max(0, rating + bout.outcome.ratingDelta), 4)).toBe(12);
    expect(await ratingOf(riser.gid)).toEqual({ rating: 10, wins: 2, losses: 1, public: 10 });
    expect(await renownOf(riser.gid) - renownBefore.get(riser.gid)!).toBe(11);
    // Task 16 fix round 1 (A3): the summary also keeps the rating before the evening (the frozen 4), so the Arena card can say 4 → 10.
    expect((await sql`select summary from public.activities where gladiator_id=${riser.gid} and slot_index=${S}`)[0].summary)
      .toMatchObject({ result: 'victory', success: true, ratingDelta: 6, ratingBefore: 4, rewards: { renown: 11 } });
    // Task 16 fix round 1 (review Important 1): Won and Lost list every evening that holds a bout of their result, through the real Data API
    // read: the riser's evening, won 2–1, is under Lost too (for its one lost bout) and under Won.
    for (const filter of ['lost', 'won'] as const) {
      const listed = await readBouts(riser.client, filter);
      expect(listed.rows.map(row => row.evening?.bouts.map(bout => bout.result)), filter).toEqual([['defeat', 'victory', 'victory']]);
    }
    // My bouts carries the evening's rating before it.
    expect((await readBouts(riser.client, 'all')).rows.map(row => row.ratingBefore)).toEqual([4]);
  }, 120_000);

  it('settles a v3 evening: renown and rating add up, counters count human bouts', async () => {
    await activate('v3');
    // Two starters rated 4. The loser loses every bout (-6 in round 1, two sentinel losses): its evening's sum floors at 0 once, at
    // settlement. The winner wins every bout (+6, 5 renown, and each sentinel win's seeded 1 or 2).
    const [loser, winner] = [await entrant(S), await entrant(S)];
    for (const owner of [loser, winner]) await rated(owner.gid, 4);
    const renownBefore = { loser: await renownOf(loser.gid), winner: await renownOf(winner.gid) };
    const { token } = await pairEvening();
    for (const sim of await claimSimulations()) {
      const ids = ((sim.snapshot as Loose).assignment.sides as Loose[]).map(side => side.gladiatorId);
      const result = resultWhere(sim, candidate => (ids.includes(winner.gid) ? candidate.log.winnerId === winner.gid : candidate.log.winnerId !== loser.gid));
      expect(await complete(sim, result)).toMatchObject({ ok: true });
    }
    await drain(token);

    for (const [name, owner, wins] of [['loser', loser, 0], ['winner', winner, 3]] as const) {
      const evening = await eveningOf(owner.gid);
      expect(evening.map(bout => [bout.round, bout.kind]), name).toEqual([[1, 'human'], [2, 'npc'], [3, 'npc']]);
      const expected = domainEvening(evening, 4);
      expect(expected.won, name).toBe(wins);
      // Each accepted outcome is the domain's.
      expect(evening.map(bout => bout.outcome), name).toEqual(JSON.parse(JSON.stringify(expected.outcomes)));
      expect(expected.after, name).toBe(name === 'loser' ? 0 : 10);
      expect([expected.wins, expected.losses], name).toEqual(name === 'loser' ? [0, 1] : [1, 0]);
      // The rating row, its public copy and the wallet add the evening up; the ledger and the receipt carry the evening's renown once.
      expect(await ratingOf(owner.gid), name).toEqual({ rating: expected.after, wins: expected.wins, losses: expected.losses, public: expected.after });
      expect(await renownOf(owner.gid) - renownBefore[name], name).toBe(expected.renown);
      const [activity] = await sql`select id::text,summary,receipt_id::text as receipt from public.activities where gladiator_id=${owner.gid} and slot_index=${S}`;
      expect(await sql`select money_delta::int as money,renown_delta::int as renown,reason from public.wallet_ledger where receipt_id=${activity.receipt}`, name)
        .toEqual([{ money: 0, renown: expected.renown, reason: 'arena' }]);
      // The owner's summary: the evening's totals, its result by most bouts won, the applied rating change, and every bout.
      expect(activity.summary, name).toEqual({ activityId: activity.id, resolvedKind: 'arena', receiptId: activity.receipt, settledAtMs: expect.any(Number),
        result: wins >= 2 ? 'victory' : 'defeat', success: wins >= 2, ratingDelta: expected.after - 4, ratingBefore: 4, replayExpiry: { state: 'expired' },
        rewards: { money: 0, renown: expected.renown, xp: 0, attributePoints: 0, overflowMoney: 0, items: [] }, bouts: expected.bouts });
      // The public history: one row a bout, in round order, each with its own result; the chips count bouts.
      const history = await readHistory(anonymous, owner.gid, 'arena');
      expect(history.rows.map(row => [row.entryId, row.activityId, row.result, row.success, row.league, row.foughtAtMs]), name).toEqual(evening.map(bout =>
        [`${activity.id}:${bout.round}`, activity.id, bout.outcome.result, bout.outcome.success, 'bronze', S * SLOT + REVEAL_MS]));
      expect(await readHistoryCounts(anonymous, owner.gid), name)
        .toEqual({ arena: { total: 3, won: wins }, tournament: { total: 0, won: 0 }, expedition: { total: 0, won: 0 } });
      expect(await sql`select bouts from public.result_details where activity_id=${activity.id}`, name)
        .toEqual([{ bouts: expected.bouts.map(bout => ({ round: bout.round, result: bout.result })) }]);
      // My bouts: the evening's row with each of its bouts (renown and rating change per bout; the replays have expired by now).
      const mine = await readBouts(owner.client, 'all');
      expect(mine.rows, name).toHaveLength(1);
      // Fix round 1 (review Important 1): the chip of a result the evening never had lists nothing (the loser won no bout, the winner lost none).
      expect((await readBouts(owner.client, name === 'loser' ? 'won' : 'lost')).rows, name).toEqual([]);
      expect((await readBouts(owner.client, name === 'loser' ? 'lost' : 'won')).rows.map(row => row.activityId), name).toEqual([activity.id]);
      expect(mine.rows[0], name).toMatchObject({ activityId: activity.id, kind: 'arena', result: wins >= 2 ? 'victory' : 'defeat', renown: expected.renown,
        ratingDelta: expected.after - 4, opponent: null, evening: { bouts: expected.bouts.map(bout => ({ ...bout, opponent: null, tieBreak: false })) } });
    }
  }, 120_000);

  // Task 16 fix round 1 (A3): the settlement summary's validator keeps an evening's ratingBefore, a whole number beside its bouts only.
  it('keeps a v3 evening\'s ratingBefore in the settlement summary only as a whole number beside its bouts', async () => {
    const base = { result: 'victory', success: true, ratingDelta: 1, rewards: { money: 0, renown: 8, xp: 0, attributePoints: 0, overflowMoney: 0, items: [] },
      replayExpiry: { state: 'expired' }, bouts: [{ round: 1, kind: 'human', result: 'victory', renown: 5, ratingDelta: 6 },
        { round: 2, kind: 'human', result: 'defeat', renown: 1, ratingDelta: -5 }, { round: 3, kind: 'npc', result: 'victory', renown: 2, ratingDelta: 0 }] };
    const safe = async (value: object) => (await sql`select private.safe_settlement(${sql.json(value as never)}) as value`)[0].value as Record<string, unknown>;
    expect(await safe({ ...base, ratingBefore: 1015 })).toMatchObject({ ratingDelta: 1, ratingBefore: 1015, bouts: base.bouts });
    expect(await safe(base)).not.toHaveProperty('ratingBefore');
    const { bouts: _bouts, ...single } = base;
    for (const bad of [{ ...single, ratingBefore: 1015 }, { ...base, ratingBefore: '1015' }, { ...base, ratingBefore: 1015.5 }, { ...base, ratingBefore: -1 }])
      await expect(sql`select private.safe_settlement(${sql.json(bad as never)})`, JSON.stringify(bad.ratingBefore)).rejects.toThrow('invalid settlement outcome');
  });

  it('cleans all three bouts at retention', async () => {
    await activate('v3');
    const owners = [await entrant(S), await entrant(S)];
    const { token, bouts } = await pairEvening();
    expect(bouts).toHaveLength(5);
    for (const sim of await claimSimulations()) expect(await complete(sim, await DEFAULT_EXECUTORS.v3.simulation!(sim))).toMatchObject({ ok: true });
    await drain(token);
    const details = async (q: Sql | TransactionSql) => (await q`select activity_id::text,bouts from public.result_details
      where gladiator_id in ${q(owners.map(owner => owner.gid))} order by activity_id`).map(row => ({ ...row }));
    const kept = await details(sql);
    expect(kept.map(row => row.bouts.length)).toEqual([3, 3]);
    await rollback(async tx => {
      // Seven days after the evening, with the checkpoint 19 slots past it, one cleanup removes every bout's detail of both evenings.
      await tx`update private.coordinator set published_slot=${S + 19} where singleton`;
      await tx`update public.gladiators set processed_slot_index=${S + 19}`;
      const nowMs = (S + 1) * SLOT + 604_800_000;
      await tx.unsafe(`set local cloudiator.test_now_ms = '${nowMs}'`);
      const [{ result }] = await tx`select private.cleanup_history(${nowMs}) as result`;
      expect(result.detail).toMatchObject({ fromSlot: 0, throughSlot: S, more: false, blockedSlot: null });
      expect(result.detail.deleted).toMatchObject({ arenaAssignments: 5, arenaAssignmentSides: 6, arenaResults: 5, activityStages: 10 });
      for (const owner of owners) expect(await eveningOf(owner.gid, tx)).toEqual([]);
      expect(await tx`select count(*)::int as n from private.arena_assignments where slot_index=${S}`).toEqual([{ n: 0 }]);
      // The history keeps one row a bout, by result, with no replay and no opponent.
      expect(await details(tx)).toEqual(kept);
      for (const owner of owners) {
        const rows = await tx`select entry_id,result,replay_expires_at_ms,opponent from public.gladiator_history_page(${owner.gid}::uuid,'arena')`;
        expect(rows.map(row => [row.replay_expires_at_ms, row.opponent])).toEqual([[null, null], [null, null], [null, null]]);
        const [{ id }] = await tx`select id::text from public.activities where gladiator_id=${owner.gid}`;
        expect(rows.map(row => row.entry_id)).toEqual([1, 2, 3].map(round => `${id}:${round}`));
      }
    });
  }, 120_000);
});
