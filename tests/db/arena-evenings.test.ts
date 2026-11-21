import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { sql } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT, type Choices } from '../fixtures/boundary.ts';
import { DEFAULT_EXECUTORS, pairArena, prepareActivity, simulateArena } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { ArenaSimulationInput, ArenaSimulationResult, PairingInput, PairingResult } from '../../supabase/functions/_shared/backend/jobs.ts';
import { estimateArenaStrength, estimateArenaStrengthCents, makeFallback } from '../../supabase/functions/_shared/domain/arena.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { FighterSnapshot, JobLease, PreparationInput } from '../../supabase/functions/_shared/domain/types.ts';

// 2.0 balance Task 12 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 3): a v3 Arena entry is an evening of
// three bouts (plan decisions D4, D5). private.arena_assignment_sides holds one row per bout of an activity (key activity and battle),
// private.arena_assignments its round; private.pairing_input sends the job version's history window (v3: the 54 slots before the
// target); private.accept_pairing (v3) takes every regular entrant exactly once in each of the rounds 1-3, the v3 battle ids, no pair
// twice in an evening, the frozen sides and NPC templates, and substitutes an eligible bot for an NPC sentinel at most once a round
// and never twice against one human. Phase 8 gives each bout its own simulation, carrying its round and every human side's frozen
// health potion (batch-2 ruling R2: the worker allows a drink in round r while the frozen count is at least r); the acceptance takes
// a drink only within that allowance. An evening freezes and sets aside up to 3 health potions, and its drinks are counted over all
// its bouts (R16). The pairings are the real v3 executor's (domain arena.ts matchArenaEvening). Results, settlement and history of
// an evening are Task 13's.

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
/** The domain's own result for a bout under another seed whose log satisfies `wanted` (SQL never re-simulates a bout). */
function resultWhere(job: JobLease, wanted: (result: ArenaSimulationResult) => boolean): ArenaSimulationResult {
  for (let n = 0; n < 400; n++) {
    const result = simulateArena(job.snapshot as ArenaSimulationInput, `${job.seed}:${n}`, RULES_V3);
    if (wanted(result)) return result;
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

    // Each bot bout's simulation input is the stored assignment with the human's frozen potion on its side; both are accepted (the bot
    // winning, so Task 13's v3 bot renown is not needed here).
    expect(await advance(T, token)).toMatchObject({ status: 'complete' });
    const botJobs = (await claimSimulations()).filter(sim => (sim.snapshot as Loose).assignment.kind === 'bot');
    expect(botJobs).toHaveLength(2);
    for (const sim of botJobs) {
      const input = sim.snapshot as Loose;
      const stored = bouts.find(bout => bout.battleId === input.battleId)!;
      const { healthPotion, ...side } = input.assignment.sides[0];
      if (side.gladiatorId === holder.gid) expect(healthPotion).toEqual({ belowPercent: 40, count: 3 });
      else expect(Object.hasOwn(input.assignment.sides[0], 'healthPotion')).toBe(false);
      expect({ ...input.assignment, sides: [side] }).toEqual(stored.assignment);
      expect(input.round).toBe(stored.round);
      const won = resultWhere(sim, result => result.log.winnerId === bot);
      expect(await complete(sim, won), side.gladiatorId === holder.gid ? 'holder' : 'plain').toMatchObject({ ok: true });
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
