import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_EXECUTORS, executorsFor, handleWorker, prepareActivity, prepareActivityV1, runWorker, WORKER_LIMITS } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { ArenaSimulationInput, ArenaSimulationResult, PairingInput, PairingResult, TournamentBoutResult } from '../../supabase/functions/_shared/backend/jobs.ts';
import { createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import type { ExecutorRegistry, JobOutcome, PreparedGrant, TournamentBoutRead, WorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { buildBracket, isTournamentSlot, partitionTournament, readyBouts, recordBout, runBout, tournamentOutcomes } from '../../supabase/functions/_shared/domain/tournament.ts';
import type { TournamentGraph } from '../../supabase/functions/_shared/domain/tournament.ts';
import { slotAt } from '../../supabase/functions/_shared/domain/clock.ts';
import type { ActivitySnapshot, Attributes, JobKind, JobLease, PreparationInput, PreparationResult, Rules } from '../../supabase/functions/_shared/domain/types.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { RETAINED_RULES } from '../../supabase/functions/_shared/domain/rules.ts';
import { makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import type { ExpeditionPlan } from '../../supabase/functions/_shared/domain/expedition.ts';
import { arenaNpcName, arenaOutcomes, estimateArenaStrength, makeFallback, matchArena } from '../../supabase/functions/_shared/domain/arena.ts';
import type { ArenaAssignment } from '../../supabase/functions/_shared/domain/arena.ts';
import { itemFixture, ownerFixture } from '../fixtures/domain.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { DungeonGroupingInput } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { partyInput } from '../fixtures/dungeon-builds.ts';
import { summarizeWorkerDeferrals } from '../performance/worker-deferrals.ts';

const SECRET = 'unit-worker-secret-0123456789abcdef0123456789';
const gid = '0d5f8471-d919-428f-9ab7-058c95821757';

describe('v3 worker version plumbing', () => {
  it('copies only the frozen known priority from the prepared build', () => {
    const legacy = preparation({ rulesVersion: 'v3', trainingActivitiesEarlierInDay: 0 });
    expect(prepareActivity(legacy, RULES_V3).snapshot).not.toHaveProperty('targetPriority');
    const input = { ...legacy, build: { ...legacy.build, targetPriority: 'hardest-hitter' as const } };
    expect(prepareActivity(input, RULES_V3).snapshot).toHaveProperty('targetPriority', 'hardest-hitter');
    const bad = { ...input, build: { ...input.build, targetPriority: null } } as unknown as PreparationInput;
    expect(() => prepareActivity(bad, RULES_V3)).toThrow(expect.objectContaining({ code: 'invalid-input' }));
  });

  it.each([RULES_V2, RULES_V3])('routes $version preparation to its retained executors', async rules => {
    const input = preparation({ rulesVersion: rules.version, trainingActivitiesEarlierInDay: 0 });
    const job = lease('prepare', { rulesVersion: rules.version, snapshot: input });
    const { database, calls } = port({ prepare: [job] });
    expect(await runWorker({ database, workerId: 'version-test', cpuNow: () => 0 })).toMatchObject({ completed: 1, failed: 0 });
    const result = calls.find(c => c.name === 'complete')!.args[2] as PreparationResult;
    expect(result.rulesVersion).toBe(rules.version);
    expect(result.snapshot.rulesVersion).toBe(rules.version);
    expect(result.trainingAllowed).toBe(true);
  });

  it.each(['pair', 'simulation'] as const)('refuses a v2 dungeon input on a v3 %s lease', kind => {
    const run = partyInput('wolf-den', [{ classId: 'duelist', level: 3 }], 'mixed-run');
    const snapshot = kind === 'pair' ? { kind: 'dungeon-grouping', rulesVersion: 'v2',
      slotIndex: run.slotIndex, dungeonId: run.dungeonId, entrants: [] } : run;
    const job = lease(kind, { rulesVersion: 'v3', slotIndex: run.slotIndex, snapshot });
    expect(() => DEFAULT_EXECUTORS.v3[kind]!(job)).toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
  });

  it('routes matching v3 dungeon grouping and simulation inputs', () => {
    const input = { kind: 'dungeon-grouping' as const, slotIndex: 300, dungeonId: 'wolf-den' as const,
      rulesVersion: 'v3', entrants: [] };
    expect(DEFAULT_EXECUTORS.v3.pair!(lease('pair', { rulesVersion: 'v3', snapshot: input }))).toEqual({ runs: [] });
    // Passing scope validation reaches the dungeon planner's malformed-seats check.
    const run = { kind: 'dungeon', rulesVersion: 'v3', slotIndex: 300, startsAtMs: 300 * RULES_V3.clock.slotMs,
      dungeonId: 'wolf-den', runId: 'v3-run', seats: [] };
    expect(() => DEFAULT_EXECUTORS.v3.simulation!(lease('simulation', { rulesVersion: 'v3', snapshot: run })))
      .toThrow(expect.objectContaining({ code: 'invalid-input' }));
  });
});
function preparation(overrides: Partial<PreparationInput> = {}): PreparationInput {
  return { gladiatorId: gid, slotIndex: 300, rulesVersion: 'v1', level: 1, earnedPoints: 10, items: [],
    build: { version: 1, classId: 'berserker', stance: 'balanced', allocations: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
      equipment: { weapon: null, offHand: null, head: null, body: null, feet: null } }, ...overrides } as PreparationInput;
}
let sequence = 0;
function lease(kind: JobKind, overrides: Partial<JobLease> = {}): JobLease {
  sequence += 1;
  return { id: `job-${sequence}`, token: `token-${sequence}`, expiresAtMs: Date.now() + WORKER_LIMITS.leaseMs, kind,
    activityId: kind === 'settlement' ? `activity-${sequence}` : null, gladiatorId: gid, slotIndex: 300,
    snapshot: kind === 'prepare' ? preparation() : {}, seed: `seed-${sequence}`, rulesVersion: 'v1', attempt: 1, ...overrides } as JobLease;
}
/** In-memory port recording calls; the SQL fencing itself is exercised by tests/db/activities.test.ts. */
function port(queues: Partial<Record<JobKind, JobLease[]>>, outcome: (call: string) => JobOutcome = () => ({ ok: true })) {
  const calls: { name: string; args: unknown[] }[] = [];
  const database: WorkerDatabase = {
    coordinate: async () => { calls.push({ name: 'coordinate', args: [] }); return { ok: true, publishedSlot: 300 }; },
    claim: async (worker, kind, limit) => { calls.push({ name: 'claim', args: [worker, kind, limit] }); return (queues[kind] ?? []).splice(0, limit); },
    renew: async (id, token) => { calls.push({ name: 'renew', args: [id, token] }); return { ok: true, expiresAtMs: Date.now() + WORKER_LIMITS.leaseMs }; },
    complete: async (id, token, result) => { calls.push({ name: 'complete', args: [id, token, result] }); return outcome('complete'); },
    settle: async (id, token) => { calls.push({ name: 'settle', args: [id, token] }); return outcome('settle'); },
    fail: async (id, token, code) => { calls.push({ name: 'fail', args: [id, token, code] }); return { ok: true }; },
    tournamentBoutInput: async (id, token) => { calls.push({ name: 'tournamentBoutInput', args: [id, token] }); return { ok: false, code: 'not-found' }; },
  };
  return { database, calls };
}
const post = (authorization?: string, method = 'POST') => new Request('http://local/game-worker', {
  method, headers: authorization === undefined ? {} : { Authorization: authorization } });

describe('canonical v1 activity preparation', () => {
  it('derives versioned stamina costs and the training reward without a second stats engine', () => {
    const result = prepareActivityV1(preparation());
    expect(result).toMatchObject({ rulesVersion: 'v1', staminaMaximum: 100, trainingPoints: 1,
      costs: { training: 20, rest: 0, expedition: 30, arena: 25, tournament: 25 } });
    expect(result.derived.maxStamina).toBe(100);
    expect(result.snapshot.rulesVersion).toBe('v1');
  });
  it('charges overloaded Training through the canonical activity cost formula', () => {
    const heavy = { ...itemFixture(CATALOG_V1.items['heavy-armor:1:common']), id: '7f6c3cf0-4f43-4d7c-9df6-0a0c3a4a8b11', ownerId: gid,
      reservation: { kind: 'equipment' as const, referenceId: gid } };
    const helmet = { ...itemFixture(CATALOG_V1.items['iron-helmet:1:common']), id: '7f6c3cf0-4f43-4d7c-9df6-0a0c3a4a8b12', ownerId: gid,
      reservation: { kind: 'equipment' as const, referenceId: gid } };
    const input = preparation({ items: [heavy, helmet], build: { ...preparation().build, equipment: { weapon: null, offHand: null, head: helmet.id, body: heavy.id, feet: null } } });
    // Endurance 5 gives capacity 20; 14 load is not overloaded, so add a second heavy item through the boots slot.
    const boots = { ...itemFixture(CATALOG_V1.items['heavy-boots:1:common']), id: '7f6c3cf0-4f43-4d7c-9df6-0a0c3a4a8b13', ownerId: gid,
      reservation: { kind: 'equipment' as const, referenceId: gid } };
    const shield = { ...itemFixture(CATALOG_V1.items['round-shield:1:common']), id: '7f6c3cf0-4f43-4d7c-9df6-0a0c3a4a8b14', ownerId: gid,
      reservation: { kind: 'equipment' as const, referenceId: gid } };
    const overloaded = prepareActivityV1({ ...input, items: [heavy, helmet, boots, shield],
      build: { ...input.build, equipment: { ...input.build.equipment, feet: boots.id, offHand: shield.id } } });
    // Load 23 against capacity 20: overload 0.15, ceil(20 × 1.15) = 23.
    expect(overloaded.derived.overload).toBeCloseTo(0.15, 10);
    expect(overloaded.costs).toMatchObject({ training: 23, rest: 0, expedition: 35, arena: 29 });
  });
  it('fails closed with a sanitized code when the build is no longer legal', () => {
    expect(() => prepareActivityV1(preparation({ earnedPoints: 10, build: { ...preparation().build, allocations: { strength: 11, agility: 0, vitality: 0, endurance: 0, precision: 0 } } })))
      .toThrow(expect.objectContaining({ code: 'invalid-build' }));
    expect(() => prepareActivityV1(preparation({ rulesVersion: 'v2' }))).toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
  });
  it('freezes the arena fighter, its NPC template, the visible strength and the league from the canonical domain', () => {
    const result = prepareActivityV1(preparation({ peakStrength: 28 }));
    const fighter = makeFighter(result.snapshot, 'arena', RULES_V1);
    expect(result.arenaFighter).toEqual(fighter);
    expect(result.npcTemplate).toEqual(makeFallback(fighter));
    expect(result.arenaStrength).toBe(estimateArenaStrength(fighter));
    // Unarmed berserker: 100 HP × 2.75 × .71 hit × 1.0325 critical × 1000 / 952 ms = 211.759…
    expect(result.arenaStrength).toBe(211.76);
    expect(result.league).toBe('bronze');
  });
  it('places banked earned points and historical gear, never the current loadout', () => {
    // 2 × 1 + floor(105 / 5) + floor(28 / 10) = 25: Silver with every extra point still banked.
    expect(prepareActivityV1(preparation({ earnedPoints: 105, peakStrength: 28 })).league).toBe('silver');
    // An unarmed current build keeps the Gold placement of its 560 history: 2 + 2 + 56 = 60.
    const weak = prepareActivityV1(preparation({ peakStrength: 560 }));
    expect(weak.league).toBe('gold');
    expect(weak.arenaStrength).toBe(211.76);
  });
});

describe('regular Arena pairing executor', () => {
  const fighterFor = (allocations: Attributes) => prepareActivityV1(preparation({ earnedPoints: 40,
    build: { ...preparation().build, allocations } })).arenaFighter;
  const entrant = (id: string, allocations: Attributes, rating = 1000) => ({ gladiatorId: id, activityId: `activity-${id}`, seasonId: '0',
    league: 'bronze' as const, slotIndex: 300, rating, fighter: fighterFor(allocations) });
  const input = (): PairingInput => ({ slotIndex: 300, league: 'bronze', seasonId: '0', rulesVersion: 'v1', historyFromSlot: 282, entrants: [
    entrant('a', { strength: 6, agility: 2, vitality: 4, endurance: 0, precision: 2 }),
    entrant('b', { strength: 4, agility: 2, vitality: 2, endurance: 0, precision: 2 }, 1040),
    entrant('c', { strength: 2, agility: 2, vitality: 2, endurance: 0, precision: 2 })],
    recent: [{ slotIndex: 299, gladiatorIds: ['a', 'b'] }] });
  it('pairs one league’s frozen entrants with matchArena under the job’s own private seed', () => {
    const job = lease('pair', { snapshot: input(), seed: 'pair-seed', gladiatorId: null });
    const result = DEFAULT_EXECUTORS.v1.pair!(job);
    expect(result).toEqual({ assignments: matchArena(input().entrants, input().recent, 'pair-seed') });
    expect((result as { assignments: unknown[] }).assignments).toHaveLength(2);
  });
  it('fails a malformed, mixed or unknown-rules pairing input closed with sanitized codes', () => {
    const run = (snapshot: unknown) => () => DEFAULT_EXECUTORS.v1.pair!(lease('pair', { snapshot: snapshot as PairingInput, gladiatorId: null }));
    const valid = input();
    expect(run({ ...valid, entrants: null })).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(run({ ...valid, recent: undefined })).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(run({ ...valid, entrants: [{ ...valid.entrants[0], league: 'silver' }, ...valid.entrants.slice(1)] })).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(run({ ...valid, entrants: [{ ...valid.entrants[0], slotIndex: 301 }] })).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(run({ ...valid, entrants: [{ ...valid.entrants[0], seasonId: '1' }] })).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(run({ ...valid, rulesVersion: 'v2' })).toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
  });
  it('fails closed when SQL passed a history window narrower than the versioned rules window', () => {
    const run = (snapshot: unknown) => () => DEFAULT_EXECUTORS.v1.pair!(lease('pair', { snapshot: snapshot as PairingInput, gladiatorId: null }));
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    // v1 counts slots S − 18 … S − 1, so the bound SQL used must reach back at least to S − 18.
    expect(run({ ...input(), historyFromSlot: 283 })).toThrow(invalid);
    expect(run({ ...input(), historyFromSlot: undefined })).toThrow(invalid);
    expect(run({ ...input(), historyFromSlot: 282.5 })).toThrow(invalid);
    expect(run({ ...input(), historyFromSlot: 282 })).not.toThrow();
    expect(run({ ...input(), historyFromSlot: 200 })).not.toThrow();
  });
});

describe('regular Arena simulation executor', () => {
  const SLOT_MS = RULES_V1.clock.slotMs;
  const zero: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
  const fighter = prepareActivityV1(preparation({ earnedPoints: 40, build: { ...preparation().build, allocations: { ...zero, strength: 6, vitality: 4, precision: 2 } } })).arenaFighter;
  const entrant = (id: string) => ({ gladiatorId: id, activityId: `activity-${id}`, seasonId: '0', league: 'bronze' as const, slotIndex: 300, rating: 1000, fighter });
  const [human] = matchArena([entrant('a'), entrant('b')], [], 'pair-seed');
  const [npc] = matchArena([entrant('solo')], [], 'pair-seed');
  const input = (assignment: ArenaAssignment, overrides: Record<string, unknown> = {}): ArenaSimulationInput => ({ kind: 'arena', battleId: assignment.battleId,
    slotIndex: 300, rulesVersion: 'v1', startsAtMs: 300 * SLOT_MS, revealAtMs: 300 * SLOT_MS + RULES_V1.arena.revealAfterMs, assignment,
    names: assignment.sides.map(side => `Name ${side.gladiatorId}`), ...overrides }) as ArenaSimulationInput;
  const run = (snapshot: unknown, seed = 'battle-seed') =>
    DEFAULT_EXECUTORS.v1.simulation!(lease('simulation', { snapshot: snapshot as ArenaSimulationInput, seed })) as ArenaSimulationResult;

  it('runs one simulateBattle from the frozen fighters and returns the log with both sides’ outcomes', () => {
    expect(human.kind).toBe('human');
    const result = run(input(human));
    const log = simulateBattle({ battleId: human.battleId, rulesVersion: 'v1', rules: RULES_V1, fighters: human.sides.map(side =>
      ({ id: side.gladiatorId, gladiatorId: side.gladiatorId, name: `Name ${side.gladiatorId}`, snapshot: side.fighter })) as never }, 'battle-seed');
    expect(result).toEqual({ battleId: human.battleId, log, outcomes: arenaOutcomes(human, log) });
    // A human participant is logged with its own gladiatorId, in assignment order, and exactly one side wins.
    expect(log.participants.map(p => [p.id, p.gladiatorId])).toEqual(human.sides.map(side => [side.gladiatorId, side.gladiatorId]));
    expect(result.outcomes.filter(o => o.result === 'victory')).toHaveLength(1);
    expect(run(input(human))).toEqual(result);
  });

  it('logs the NPC fallback as npc:<entrant> with a null gladiatorId and its frozen template', () => {
    expect(npc.kind).toBe('npc');
    const result = run(input(npc));
    const [entrantLog, npcLog] = result.log.participants;
    expect(entrantLog).toMatchObject({ id: 'solo', gladiatorId: 'solo', name: 'Name solo', maxHealth: fighter.maxHealth });
    if (npc.kind !== 'npc') throw new Error('expected an NPC assignment');
    expect(npcLog).toMatchObject({ id: 'npc:solo', gladiatorId: null, name: arenaNpcName('bronze'), classId: null, stance: 'balanced',
      maxHealth: npc.opponent.snapshot.maxHealth, attackIntervalMs: npc.opponent.snapshot.attackIntervalMs });
    expect(result.outcomes).toEqual(arenaOutcomes(npc, result.log));
    expect(result.outcomes[0]).toMatchObject({ ratingDelta: 0, ratingAfter: 1000,
      rewards: { renown: result.log.winnerId === 'solo' ? 3 : 0, money: 0, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 } });
    expect(['Bronze Sentinel', 'Silver Sentinel', 'Gold Sentinel', 'Champion Sentinel'])
      .toEqual((['bronze', 'silver', 'gold', 'champion'] as const).map(arenaNpcName));
  });

  it('simulates a v2 unranked opponent with one human outcome for both possible winners', () => {
    const snapshot = prepareActivity(preparation({ rulesVersion: 'v2', trainingActivitiesEarlierInDay: 0 }), RULES_V2).arenaFighter;
    const [fallback] = matchArena([{ ...entrant('solo'), fighter: snapshot }], [], 'pair-seed');
    const assignment = { ...fallback, kind: 'bot', battleId: 'arena:300:solo:bot:nimbus',
      opponent: { id: 'nimbus', name: 'Rufus', snapshot } } as unknown as ArenaAssignment;
    const frozen = input(assignment, { rulesVersion: 'v2' });
    const seen = new Set<string>();
    for (let n = 0; n < 50 && seen.size < 2; n++) {
      const result = DEFAULT_EXECUTORS.v2.simulation!(lease('simulation', { snapshot: frozen, rulesVersion: 'v2', seed: `unranked-${n}` })) as ArenaSimulationResult;
      const won = result.log.winnerId === 'solo';
      seen.add(result.log.winnerId);
      expect(result.log.participants.map(p => [p.id, p.gladiatorId, p.name])).toEqual([
        ['solo', 'solo', 'Name solo'], ['nimbus', 'nimbus', 'Rufus'],
      ]);
      expect(result.outcomes).toEqual([{ gladiatorId: 'solo', activityId: 'activity-solo', result: won ? 'victory' : 'defeat',
        success: won, ratingBefore: 1000, ratingAfter: 1000, ratingDelta: 0,
        rewards: { renown: won ? 2 : 0, money: 0, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 } }]);
    }
    expect([...seen].sort()).toEqual(['nimbus', 'solo']);
  });

  it('simulates the frozen fighter exactly as stored, never a recomputation from a build', () => {
    // A fighter read back from JSONB keeps its own silhouette order; the bout must carry that order unchanged.
    const frozen = structuredClone(human) as unknown as { sides: { fighter: { equipmentSilhouettes: string[] } }[] };
    frozen.sides[0].fighter.equipmentSilhouettes = ['light-armor:1:common', 'sword:1:common'];
    expect(run(input(frozen as unknown as ArenaAssignment)).log.participants[0].equipmentSilhouettes).toEqual(['light-armor:1:common', 'sword:1:common']);
  });

  it('fails a malformed, mismatched or unknown-rules Arena input closed with sanitized codes', () => {
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    expect(() => run(input(human, { battleId: 'arena:300:forged' }))).toThrow(invalid);
    expect(() => run(input(human, { slotIndex: 301 }))).toThrow(invalid);
    expect(() => run(input(human, { names: ['Only one'] }))).toThrow(invalid);
    expect(() => run(input(human, { names: ['', 'Name b'] }))).toThrow(invalid);
    // SQL restates the minute-60 reveal; the versioned executor checks it against its own rules.
    expect(() => run(input(human, { revealAtMs: 300 * SLOT_MS + RULES_V1.arena.revealAfterMs - 1 }))).toThrow(invalid);
    expect(() => run(input(human, { startsAtMs: 301 * SLOT_MS, revealAtMs: 301 * SLOT_MS + RULES_V1.arena.revealAfterMs }))).toThrow(invalid);
    expect(() => run(input(human, { assignment: null }))).toThrow(invalid);
    const broken = structuredClone(human) as unknown as { sides: { fighter: { maxHealth: number } }[] };
    broken.sides[1].fighter.maxHealth = 0;
    expect(() => run(input(broken as unknown as ArenaAssignment))).toThrow(invalid);
    expect(() => run(input(human, { rulesVersion: 'v2' }))).toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
  });

  it('dispatches simulations on an explicit kind and fails an unknown kind with unsupported-executor', async () => {
    const unknown = [{ kind: 'tournament' }, { kind: 'expedition' }, { choice: { kind: 'training' } }, {}, null]
      .map(snapshot => lease('simulation', { snapshot: snapshot as never }));
    const { database, calls } = port({ simulation: unknown });
    const report = await runWorker({ database, workerId: 'worker-k' });
    expect(calls.filter(c => c.name === 'fail').map(c => c.args[2])).toEqual(Array(5).fill('unsupported-executor'));
    expect(report).toMatchObject({ failed: 5, completed: 0 });
  });

  it('keeps an expedition simulation, whose input is its activity snapshot, on the expedition planner', () => {
    const prepared = prepareActivityV1(preparation());
    const snapshot: ActivitySnapshot = { activityId: 'activity-trip', gladiatorId: gid, slotIndex: 300, rulesVersion: 'v1', cutoffMs: 300 * SLOT_MS,
      choice: { kind: 'expedition', expeditionId: 'woodland' }, scheduleVersion: 1, build: prepared.snapshot, derived: prepared.derived,
      costs: prepared.costs, trainingPoints: 1, starting: { stamina: { current: 100, maximum: 100 }, level: 1, xp: 0, earnedPoints: 10,
        unspentPoints: 10, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false } };
    expect(DEFAULT_EXECUTORS.v1.simulation!(lease('simulation', { snapshot, seed: 'trip' }))).toEqual(planExpedition(snapshot, 'trip', RULES_V1));
  });
});

/** Task 19 fixtures: slot 302 starts Saturday 1970-01-17 at 18:40 UTC, an evening tournament slot under v1. */
const TOURNAMENT_SLOT = 302;
const tournamentFighter = (strength: number) => prepareActivityV1(preparation({ earnedPoints: 40,
  build: { ...preparation().build, allocations: { strength, agility: 2, vitality: 2, endurance: 0, precision: 2 } } })).arenaFighter;
const tournamentEntrant = (id: string, strength: number, slotIndex = TOURNAMENT_SLOT) => ({ gladiatorId: id, activityId: `activity-${id}`,
  seasonId: '0', league: 'bronze' as const, slotIndex, rating: 1000, fighter: tournamentFighter(strength) });

describe('tournament partition inside the per-league pairing executor (Task 19)', () => {
  const SLOT_MS = RULES_V1.clock.slotMs;
  const candidate = (id: string, enabled: boolean, stamina = 104, slotIndex = TOURNAMENT_SLOT) => ({ gladiatorId: id,
    choice: { kind: 'arena' as const }, stamina, costs: { arena: 25, tournament: 25 }, optIn: [{ enabled, receivedAtMs: slotIndex * SLOT_MS - 1 }] });
  /** Five opted-in entrants, one opted-out entrant (f) and one Arena request that boundary step 6 replaced with Rest (g). */
  const input = (slotIndex = TOURNAMENT_SLOT, optedIn = ['a', 'b', 'c', 'd', 'e']): PairingInput => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    return { slotIndex, league: 'bronze', seasonId: '0', rulesVersion: 'v1', historyFromSlot: slotIndex - 18, recent: [],
      entrants: ids.map((id, i) => tournamentEntrant(id, i, slotIndex)),
      tournament: { bracketSeed: 'bracket-seed', rested: [tournamentEntrant('g', 3, slotIndex)],
        candidates: [...ids.map(id => candidate(id, optedIn.includes(id), 104, slotIndex)), candidate('g', true, 10, slotIndex)] } };
  };
  const pair = (snapshot: unknown, seed = 'pair-seed') => DEFAULT_EXECUTORS.v1.pair!(lease('pair', { snapshot: snapshot as PairingInput, seed, gladiatorId: null })) as PairingResult;
  const domainCandidates = (value: PairingInput) => value.tournament!.candidates.map(c => ({ ...c,
    entrant: [...value.entrants, ...value.tournament!.rested].find(e => e.gladiatorId === c.gladiatorId)! }));

  it('partitions the league, builds its bracket under the placement seed and pairs every other Arena entrant exactly once', () => {
    expect(isTournamentSlot(slotAt(TOURNAMENT_SLOT * SLOT_MS))).toBe(true);
    const value = input();
    const result = pair(value);
    const partition = partitionTournament(slotAt(TOURNAMENT_SLOT * SLOT_MS), domainCandidates(value));
    expect(partition.brackets.map(b => [b.league, b.entrants.map(e => e.gladiatorId)])).toEqual([['bronze', ['a', 'b', 'c', 'd', 'e']]]);
    const bracket = buildBracket(partition.brackets[0].entrants, 'bracket-seed');
    expect(result).toEqual({ assignments: matchArena(partition.arena, [], 'pair-seed'), tournament: { routes: partition.routes, bracket } });
    expect(result.tournament!.routes.map(r => [r.gladiatorId, r.route, r.reason, r.staminaDebit])).toEqual([
      ['a', 'tournament', 'bracket', 25], ['b', 'tournament', 'bracket', 25], ['c', 'tournament', 'bracket', 25], ['d', 'tournament', 'bracket', 25],
      ['e', 'tournament', 'bracket', 25], ['f', 'arena', 'opted-out', 25], ['g', 'rest', 'insufficient-stamina', 0]]);
    // The opted-out entrant fights regular Arena (here its NPC fallback); the bracket entrants and the Rest fallback never do.
    expect(result.assignments.flatMap(a => a.sides.map(s => s.gladiatorId))).toEqual(['f']);
    // The placement comes from its own seed, never the matcher's.
    expect(buildBracket(partition.brackets[0].entrants, 'pair-seed').entries.map(e => e.gladiatorId))
      .not.toEqual(bracket.entries.map(e => e.gladiatorId));
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('sends a league below the minimum, or any slot that is not a tournament slot, to regular Arena exactly once', () => {
    const lone = input(TOURNAMENT_SLOT, ['a']);
    const alone = pair(lone);
    expect(alone.tournament!.bracket).toBeNull();
    expect(alone.tournament!.routes.filter(r => r.route === 'arena').map(r => [r.gladiatorId, r.reason])).toEqual([
      ['a', 'too-few-entrants'], ['b', 'opted-out'], ['c', 'opted-out'], ['d', 'opted-out'], ['e', 'opted-out'], ['f', 'opted-out']]);
    expect(alone.assignments).toEqual(matchArena(lone.entrants, [], 'pair-seed'));
    const regular = input(300);
    const result = pair(regular);
    expect(isTournamentSlot(slotAt(300 * SLOT_MS))).toBe(false);
    expect(result.tournament!.bracket).toBeNull();
    expect(result.tournament!.routes.map(r => r.reason)).toEqual([...Array(6).fill('not-tournament-slot'), 'insufficient-stamina']);
    expect(result.assignments).toEqual(matchArena(regular.entrants, [], 'pair-seed'));
  });

  it('fails a tournament pairing input closed: no candidates on a tournament slot, unmatched candidates, a reused seed or malformed values', () => {
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    const valid = input();
    const tournament = valid.tournament!;
    const run = (snapshot: unknown, seed?: string) => () => pair(snapshot, seed);
    // A tournament slot must partition, or its bracket would silently become regular Arena.
    expect(run({ ...valid, tournament: undefined })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, candidates: tournament.candidates.slice(1) } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, candidates: [...tournament.candidates, tournament.candidates[0]] } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, candidates: [...tournament.candidates.slice(1), { ...tournament.candidates[0], gladiatorId: 'x' }] } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, rested: [...tournament.rested, valid.entrants[0]] } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, rested: [{ ...tournament.rested[0], league: 'silver' }] } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, bracketSeed: '' } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, bracketSeed: 'pair-seed' } }, 'pair-seed')).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, candidates: [{ ...tournament.candidates[0], stamina: -1 }, ...tournament.candidates.slice(1)] } })).toThrow(invalid);
    expect(run({ ...valid, tournament: { ...tournament, candidates: [{ ...tournament.candidates[0], optIn: null }, ...tournament.candidates.slice(1)] } })).toThrow(invalid);
    expect(run(valid)).not.toThrow();
  });
});

describe('tournament bout executor (Task 19)', () => {
  const entrants = ['a', 'b', 'c', 'd', 'e'].map((id, i) => tournamentEntrant(id, i));
  const graph = buildBracket(entrants, 'bracket-seed');
  const names = Object.fromEntries(entrants.map(e => [e.gladiatorId, `Name ${e.gladiatorId}`]));
  const read = (stored: TournamentGraph = graph, overrides: Partial<{ names: Record<string, string> }> = {}): TournamentBoutRead =>
    ({ ok: true, graph: JSON.parse(JSON.stringify(stored)), names, ...overrides });
  const boutLease = (boutId: string, seed = 'bout-seed', extra: Record<string, unknown> = {}) =>
    lease('simulation', { snapshot: { kind: 'tournament-bout', tournamentId: graph.id, boutId, ...extra } as never, seed });
  /** Runs the v1 simulation executor with a port whose fenced read answers `response`. */
  async function execute(job: JobLease, response: TournamentBoutRead) {
    const { database, calls } = port({});
    database.tournamentBoutInput = async (id, token) => { calls.push({ name: 'tournamentBoutInput', args: [id, token] }); return response; };
    const result = await DEFAULT_EXECUTORS.v1.simulation!(job, { database }) as TournamentBoutResult;
    return { result, calls };
  }
  const id = (round: number, position: number) => `${graph.id}:${round}:${position}`;

  it('reads its bout under the lease, then simulates it once from the frozen entries with the bout’s own seed', async () => {
    // Five entrants in eight slots: ranks 1, 2 and 3 have byes, so round 1 fights only 4 v 5 and round 2 pairs the bye winners 2 and 3 at once.
    expect(readyBouts(graph).map(b => b.boutId)).toEqual([id(1, 1), id(2, 1)]);
    const ready = readyBouts(graph)[0];
    const job = boutLease(ready.boutId);
    const { result, calls } = await execute(job, read());
    expect(calls).toEqual([{ name: 'tournamentBoutInput', args: [job.id, job.token] }]);
    expect(result).toEqual({ boutId: ready.boutId, log: runBout(ready, 'bout-seed', names) });
    expect(result.log.participants.map(p => [p.id, p.name, p.initialHealth === p.maxHealth])).toEqual(
      ready.sides.map(side => [side.gladiatorId, names[side.gladiatorId], true]));
    // A retry reuses the same seed and frozen entries and reproduces the log; another seed is another bout.
    expect((await execute(boutLease(ready.boutId), read())).result).toEqual(result);
    expect((await execute(boutLease(ready.boutId, 'other-seed'), read())).result.log).not.toEqual(result.log);
  });

  it('fights a child bout between its parents’ stored winners: two byes at once, a fought parent once its result is recorded', async () => {
    const ranked = graph.entries.map(e => e.gladiatorId);
    const byes = await execute(boutLease(id(2, 1)), read());
    expect(byes.result.log.participants.map(p => p.gladiatorId)).toEqual([ranked[1], ranked[2]]);
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    // Its fought parent is unresolved, so the child is not ready yet.
    await expect(execute(boutLease(id(2, 0)), read())).rejects.toThrow(invalid);
    const parent = readyBouts(graph)[0];
    const recorded = recordBout(graph, parent.boutId, runBout(parent, 'parent-seed', names));
    const child = await execute(boutLease(id(2, 0)), read(recorded));
    expect(child.result.log.participants.map(p => p.gladiatorId)).toEqual([ranked[0], recorded.bouts.find(b => b.id === parent.boutId)!.result!.winnerId]);
  });

  it('fails closed on a bye, a resolved or unknown bout, a refused read, a tampered graph, a missing name or other rules', async () => {
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    const ready = readyBouts(graph)[0];
    const recorded = recordBout(graph, ready.boutId, runBout(ready, 'bout-seed', names));
    const stub = JSON.parse(JSON.stringify(recorded)) as { bouts: { id: string; result: { log: unknown } | null }[] };
    stub.bouts.find(b => b.id === ready.boutId)!.result!.log = { battleId: ready.boutId, winnerId: ready.sides[0].gladiatorId };
    const cases: [string, JobLease, TournamentBoutRead][] = [
      ['a bye', boutLease(id(1, 0)), read()],
      ['an already resolved bout', boutLease(ready.boutId), read(recorded)],
      ['an unknown bout', boutLease(`${graph.id}:9:0`), read()],
      ['another tournament', boutLease(ready.boutId), read({ ...graph, id: 'tournament:302:silver' } as TournamentGraph)],
      ['a refused read', boutLease(ready.boutId), { ok: false, code: 'conflict' }],
      ['a stub stored log', boutLease(id(2, 0)), read(stub as unknown as TournamentGraph)],
      ['a missing name', boutLease(ready.boutId), read(graph, { names: { [ready.sides[0].gladiatorId]: 'Only one' } })],
      ['an extra input key', boutLease(ready.boutId, 'bout-seed', { sides: [] }), read()],
    ];
    for (const [name, job, response] of cases) await expect(execute(job, response), name).rejects.toThrow(invalid);
    await expect(execute(boutLease(ready.boutId), read({ ...graph, rulesVersion: 'v2' } as TournamentGraph)))
      .rejects.toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
  });

  it('completes the final with every entrant’s outcome from the graph it completes, and an earlier bout with none', async () => {
    // Every bout but the final is recorded under its own seed; the final is then the one ready bout.
    let stored = graph;
    for (let jobs = readyBouts(stored); jobs.some(j => j.round < stored.rounds); jobs = readyBouts(stored)) {
      for (const job of jobs.filter(j => j.round < stored.rounds)) stored = recordBout(stored, job.boutId, runBout(job, `seed-${job.boutId}`, names));
    }
    const [final] = readyBouts(stored);
    expect([final.boutId, final.round]).toEqual([id(3, 0), stored.rounds]);
    const { result } = await execute(boutLease(final.boutId, 'final-seed'), read(stored));
    const log = runBout(final, 'final-seed', names);
    // The outcomes are the domain's settlement of the completed bracket: placements, fight renown and round-ordered Elo.
    expect(result).toEqual({ boutId: final.boutId, log, outcomes: tournamentOutcomes(recordBout(stored, final.boutId, log)) });
    expect(result.outcomes!.map(o => o.gladiatorId)).toEqual(graph.entries.map(e => e.gladiatorId));
    const semifinal = readyBouts(graph).find(b => b.round === 2)!;
    expect(Object.keys((await execute(boutLease(semifinal.boutId), read())).result).sort()).toEqual(['boutId', 'log']);
  });

  it('runs inside runWorker as one bounded combat job that completes with the bout id and its log', async () => {
    const ready = readyBouts(graph)[0];
    const job = boutLease(ready.boutId);
    const { database, calls } = port({ simulation: [job] });
    database.tournamentBoutInput = async (jobId, token) => { calls.push({ name: 'tournamentBoutInput', args: [jobId, token] }); return read(); };
    expect(await runWorker({ database, workerId: 'worker-bout' })).toMatchObject({ claimed: 1, completed: 1, failed: 0, byKind: { simulation: 1 } });
    expect(calls.find(c => c.name === 'complete')?.args).toEqual([job.id, job.token, { boutId: ready.boutId, log: runBout(ready, 'bout-seed', names) }]);
  });
});

describe('fenced worker orchestration', () => {
  it('claims at most twenty simple jobs, settles before preparing and coordinates between batches', async () => {
    const settlements = Array.from({ length: 12 }, () => lease('settlement'));
    const prepares = Array.from({ length: 30 }, () => lease('prepare'));
    const { database, calls } = port({ settlement: settlements, prepare: prepares, simulation: [lease('simulation')] });
    const report = await runWorker({ database, workerId: 'worker-a' });
    const claims = calls.filter(c => c.name === 'claim').map(c => c.args.slice(1));
    expect(claims).toEqual([['settlement', 20], ['prepare', 8]]);
    expect(report).toMatchObject({ claimed: 20, completed: 20, failed: 0, conflicts: 0, byKind: { settlement: 12, prepare: 8, simulation: 0 } });
    expect(calls.filter(c => c.name === 'settle')).toHaveLength(12);
    expect(calls.filter(c => c.name === 'complete')).toHaveLength(8);
    expect(calls.filter(c => c.name === 'coordinate').length).toBeGreaterThanOrEqual(3);
  });
  it('claims pairing as simple work after preparation and before reveals, within one twenty-job budget', async () => {
    const pairing: PairingInput = { slotIndex: 300, league: 'bronze', seasonId: '0', rulesVersion: 'v1', historyFromSlot: 282, recent: [], entrants: [
      { gladiatorId: 'solo', activityId: 'activity-solo', seasonId: '0', league: 'bronze', slotIndex: 300, rating: 1000,
        fighter: prepareActivityV1(preparation()).arenaFighter }] };
    const { database, calls } = port({ prepare: [lease('prepare')], pair: [lease('pair', { snapshot: pairing, gladiatorId: null })], reveal: [lease('reveal')] });
    const report = await runWorker({ database, workerId: 'worker-p' });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['prepare', 20], ['pair', 19], ['reveal', 18]]);
    expect(report).toMatchObject({ claimed: 3, completed: 3, failed: 0, byKind: { prepare: 1, pair: 1, reveal: 1, simulation: 0 } });
    const completedPair = calls.find(c => c.name === 'complete' && (c.args[2] as { assignments?: unknown }).assignments);
    expect(completedPair?.args[2]).toMatchObject({ assignments: [{ kind: 'npc', battleId: 'arena:300:solo:npc' }] });
  });
  /** A port whose boundary waits on preparation until `preparations` completed, then on pairing until 2 pairings completed. */
  function pairingBoundary(queues: Partial<Record<JobKind, JobLease[]>>, preparations = 20) {
    const { database, calls } = port(queues);
    database.coordinate = async () => {
      calls.push({ name: 'coordinate', args: [] });
      const done = (kind: JobKind) => calls.filter(c => c.name === 'complete' && c.args[2] && (c.args[2] as { kind?: string }).kind === kind).length;
      const boundary = done('prepare') < preparations ? { ok: true, slotIndex: 300, phase: 4, status: 'waiting' as const, wait: 'preparation' as const }
        : done('pair') < 2 ? { ok: true, slotIndex: 300, phase: 7, status: 'waiting' as const, wait: 'pairing' as const }
        : { ok: true, slotIndex: 300, phase: 9, status: 'complete' as const };
      return { ok: true, publishedSlot: boundary.phase === 9 ? 300 : 299, currentSlot: 300, boundaries: [boundary] };
    };
    const executors: ExecutorRegistry = { v1: { prepare: () => ({ kind: 'prepare' }), pair: () => ({ kind: 'pair' }) } };
    return { database, calls, executors };
  }
  it('drains a blocked settlement wave in fenced claims of twenty, up to one hundred per invocation', async () => {
    const settlements = Array.from({ length: 108 }, () => lease('settlement'));
    const expected = settlements.slice(0, 100).map(job => [job.activityId, job.token]);
    const { database, calls } = port({ settlement: settlements });
    database.coordinate = async () => ({ ok: true, publishedSlot: 299,
      boundaries: [{ ok: true, slotIndex: 300, phase: 1, status: 'waiting', wait: 'settlement' }] });

    const report = await runWorker({ database, workerId: 'cutoff', cpuNow: () => 0 });

    expect(report).toMatchObject({ completed: 100, byKind: { settlement: 100 } });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual(Array.from({ length: 5 }, () => ['settlement', 20]));
    expect(calls.filter(c => c.name === 'settle').map(c => c.args)).toEqual(expected);
    expect(settlements).toHaveLength(8);
  });
  it('drains due settlement work when the coordinator is busy and reveal bundles leave spare claim slots', async () => {
    const settlements = Array.from({ length: 18 }, () => [lease('reveal'), lease('settlement')]).flat();
    const expected = settlements.map(job => [job.kind === 'reveal' ? job.id : job.activityId, job.token]);
    const { database, calls } = port({ settlement: settlements });
    const claim = database.claim;
    database.claim = (worker, kind, limit) => claim(worker, kind, Math.min(limit, 18));
    database.coordinate = async () => ({ ok: true, busy: true, publishedSlot: 299 });

    const report = await runWorker({ database, workerId: 'busy-cutoff', cpuNow: () => 0, sleep: async () => {} });

    expect(report).toMatchObject({ completed: 36, byKind: { settlement: 18, reveal: 18 } });
    expect(calls.filter(c => c.name === 'complete' || c.name === 'settle').map(c => c.args.slice(0, 2))).toEqual(expected);
    expect(settlements).toHaveLength(0);
  });
  it('finishes a leased settlement bundle when its refill reveal spends the compute budget', async () => {
    let cpu = 0;
    const reveal = lease('reveal');
    const settlement = lease('settlement');
    const next = lease('settlement');
    const settlements = [...Array.from({ length: 20 }, () => lease('settlement')), reveal, settlement, next];
    const { database, calls } = port({ settlement: settlements });
    const claim = database.claim;
    database.claim = (worker, kind, limit) => claim(worker, kind, settlements.length === 3 ? 2 : limit);
    database.coordinate = async () => ({ ok: true, publishedSlot: 299,
      boundaries: [{ ok: true, slotIndex: 300, phase: 1, status: 'waiting', wait: 'settlement' }] });
    const executors: ExecutorRegistry = { v1: { reveal: () => { cpu += WORKER_LIMITS.cpuMs; return {}; } } };

    const report = await runWorker({ database, workerId: 'compute-cutoff', executors, cpuNow: () => cpu });

    expect(report).toMatchObject({ claimed: 22, completed: 22 });
    expect(report.deferred).toBeUndefined();
    expect(calls.filter(c => c.name === 'complete' || c.name === 'settle').slice(-2).map(c => c.args.slice(0, 2)))
      .toEqual([[reveal.id, reveal.token], [settlement.activityId, settlement.token]]);
    expect(settlements).toEqual([next]);
  });
  it('finishes a blocked preparation wave and coordinates the pairing it releases in the same invocation', async () => {
    const preparations = Array.from({ length: 65 }, () => lease('prepare'));
    const prepareIds = preparations.map(p => p.id);
    const pairs = [lease('pair'), lease('pair')];
    const pairIds = pairs.map(p => p.id);
    const { database, calls, executors } = pairingBoundary({ prepare: preparations, pair: pairs }, 65);

    const report = await runWorker({ database, workerId: 'prepare-wave', executors, cpuNow: () => 0 });

    expect(report).toMatchObject({ completed: 67, byKind: { prepare: 65, pair: 2 }, coordination: { publishedSlot: 300 } });
    expect(calls.filter(c => c.name === 'complete').map(c => c.args[0])).toEqual([...prepareIds, ...pairIds]);
  });
  it('leaves remaining preparations unleased when a refill job spends the compute budget', async () => {
    let cpu = 0;
    const preparations = Array.from({ length: 25 }, () => lease('prepare'));
    const last = preparations[20];
    const left = preparations.slice(21);
    const { database, executors } = pairingBoundary({ prepare: preparations }, 25);
    const timed: ExecutorRegistry = { v1: { ...executors.v1, prepare: job => {
      if (job.id === last.id) cpu += WORKER_LIMITS.cpuMs;
      return executors.v1.prepare!(job);
    } } };

    const report = await runWorker({ database, workerId: 'compute-wave', executors: timed, cpuNow: () => cpu });

    expect(report).toMatchObject({ claimed: 21, completed: 21 });
    expect(report.deferred).toBeUndefined();
    expect(preparations).toEqual(left);
  });
  it('keeps the normal budget for a small preparation claim left over after settlements', async () => {
    const preparations = Array.from({ length: 25 }, () => lease('prepare'));
    const { database, executors } = pairingBoundary({ settlement: Array.from({ length: 10 }, () => lease('settlement')),
      prepare: preparations }, 25);

    const report = await runWorker({ database, workerId: 'ordinary-cutoff', executors, cpuNow: () => 0 });

    expect(report.byKind).toMatchObject({ settlement: 10, prepare: 10, pair: 0 });
    expect(preparations).toHaveLength(15);
  });
  it('finishes the current settlement claim when the refill time limit passes and leaves the tail unleased', async () => {
    let elapsed = 0;
    const settlements = Array.from({ length: 65 }, () => lease('settlement'));
    const left = settlements.slice(40);
    const { database, calls } = port({ settlement: settlements }, () => {
      elapsed += 400;
      return { ok: true };
    });
    database.coordinate = async () => ({ ok: true, publishedSlot: 299,
      boundaries: [{ ok: true, slotIndex: 300, phase: 1, status: 'waiting', wait: 'settlement' }] });

    const report = await runWorker({ database, workerId: 'timed-wave', cpuNow: () => elapsed });

    expect(report).toMatchObject({ claimed: 40, completed: 40 });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['settlement', 20]]);
    expect(settlements).toEqual(left);
  });
  it('claims the pairing jobs its own coordination released after spending its simple budget, one at a time', async () => {
    // The invocation that completes a boundary's last preparation has usually spent its twenty simple jobs; without this
    // claim the released pairing would wait a whole scheduled minute for the next dispatch.
    const pairs = [lease('pair', { gladiatorId: null }), lease('pair', { gladiatorId: null })], pairIds = pairs.map(p => p.id);
    const { database, calls, executors } = pairingBoundary({ prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: pairs,
      simulation: [lease('simulation')] });
    const report = await runWorker({ database, workerId: 'worker-q', executors });
    // The third claim finds no pairing job left.
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['prepare', 20], ['pair', 1], ['pair', 1], ['pair', 1]]);
    expect(calls.filter(c => c.name === 'complete').slice(-2).map(c => c.args[0])).toEqual(pairIds);
    // It coordinates once more after pairing, which publishes; simulations still wait for an invocation without simple work.
    expect(calls.at(-1)?.name).toBe('coordinate');
    expect(report).toMatchObject({ claimed: 22, completed: 22, failed: 0, byKind: { prepare: 20, pair: 2, simulation: 0 },
      coordination: { publishedSlot: 300 } });
  });
  it('claims no pairing beyond the simple budget once the compute budget is spent', async () => {
    let cpu = 0;
    const { database, calls, executors } = pairingBoundary({ prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: [lease('pair')] });
    const timed: ExecutorRegistry = { v1: { ...executors.v1, prepare: job => { cpu += WORKER_LIMITS.cpuMs / 20; return executors.v1.prepare!(job); } } };
    const report = await runWorker({ database, workerId: 'worker-r', executors: timed, cpuNow: () => cpu });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args[1])).toEqual(['settlement', 'prepare']);
    expect(report).toMatchObject({ claimed: 20, byKind: { prepare: 20, pair: 0 } });
  });
  it('checks the compute budget before each pairing claim, so a spent budget never leaves a pairing job leased and unrun', async () => {
    let cpu = 0;
    const queues = { prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: [lease('pair', { gladiatorId: null }), lease('pair', { gladiatorId: null })] };
    const second = queues.pair[1];
    const { database, calls, executors } = pairingBoundary(queues);
    const timed: ExecutorRegistry = { v1: { ...executors.v1, pair: job => { cpu += WORKER_LIMITS.cpuMs; return executors.v1.pair!(job); } } };
    const report = await runWorker({ database, workerId: 'worker-s', executors: timed, cpuNow: () => cpu });
    // The first pairing job spends the budget, so the second is never claimed: it stays pending for the next invocation
    // instead of waiting out a lease this invocation would only defer.
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['prepare', 20], ['pair', 1]]);
    expect(queues.pair).toEqual([second]);
    expect(report.deferred).toBeUndefined();
    expect(report).toMatchObject({ claimed: 21, completed: 21, byKind: { prepare: 20, pair: 1 } });
  });
  it('claims at most five pairing jobs after the simple loop, one at a time', async () => {
    const queues = { prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: Array.from({ length: 7 }, () => lease('pair', { gladiatorId: null })) };
    const left = queues.pair.slice(WORKER_LIMITS.combat);
    const { database, calls, executors } = pairingBoundary(queues);
    const report = await runWorker({ database, workerId: 'worker-t', executors });
    expect(calls.filter(c => c.name === 'claim' && c.args[1] === 'pair').map(c => c.args[2])).toEqual(Array(WORKER_LIMITS.combat).fill(1));
    expect(queues.pair).toEqual(left);
    expect(report).toMatchObject({ claimed: 25, completed: 25, byKind: { prepare: 20, pair: WORKER_LIMITS.combat } });
  });
  it('stops refilling when the unfinished preparations are held by other workers', async () => {
    // The boundary waits on five preparations that this port cannot claim. Pairing and simulation stay untouched.
    const queues = { prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: [lease('pair', { gladiatorId: null })], simulation: [lease('simulation')] };
    const { database, calls, executors } = pairingBoundary(queues, 25);
    const report = await runWorker({ database, workerId: 'worker-u', executors });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['prepare', 20], ['prepare', 1]]);
    expect([queues.prepare.length, queues.pair.length, queues.simulation.length]).toEqual([0, 1, 1]);
    expect(report).toMatchObject({ claimed: 20, byKind: { prepare: 20, pair: 0, simulation: 0 },
      coordination: { boundaries: [{ status: 'waiting', wait: 'preparation' }] } });
  });
  it('retries coordination three times when busy, then reports deferred', async () => {
    // Task 23.2 Decision 4 (C2): after this invocation's settlement another invocation holds the coordinator. After the first
    // answer and three retries at least 250 ms apart the coordination is left to the next scheduled tick and counted as
    // deferred, in the existing report shape. The opening coordination, before any work, is asked once: the invocations a
    // tick dispatches start together, and retrying them in step would only queue them behind each other.
    const job = lease('settlement');
    const { database, calls } = port({ settlement: [job] });
    database.coordinate = async () => { calls.push({ name: 'coordinate', args: [] }); return { ok: true, busy: true, publishedSlot: 299 }; };
    const sleeps: number[] = [];
    const report = await runWorker({ database, workerId: 'worker-busy', sleep: async ms => { sleeps.push(ms); }, random: () => 0 });
    expect(calls.map(c => c.name)).toEqual(['coordinate', 'claim', 'settle', 'coordinate', 'coordinate', 'coordinate', 'coordinate',
      'claim', 'claim', 'claim']);
    expect(sleeps).toEqual([250, 250, 250]);
    expect(report).toMatchObject({ claimed: 1, completed: 1, deferred: 1, coordination: { ok: true, busy: true } });
    expect(summarizeWorkerDeferrals([report])).toEqual({ coordinatorBusy: 1, unprocessedJobs: 0 });
  });
  it('adds up to 250 ms of random jitter to each retry, so invocations that finished together do not retry in step', async () => {
    // Observed in Task 23.2: five invocations of one tick finished their simulations together; with fixed 250 ms waits each
    // round admitted one of them, and the fifth exhausted its retries although every coordination took milliseconds.
    const { database } = port({ settlement: [lease('settlement')] });
    database.coordinate = async () => ({ ok: true, busy: true, publishedSlot: 299 });
    const draws = [0, 0.5, 0.999_999], sleeps: number[] = [];
    await runWorker({ database, workerId: 'worker-jitter', sleep: async ms => { sleeps.push(ms); }, random: () => draws.shift()! });
    expect(sleeps).toEqual([250, 375, 499]);
  });
  it('asks the opening coordination once and defers nothing when only it finds the coordinator busy', async () => {
    const { database, calls } = port({});
    database.coordinate = async () => { calls.push({ name: 'coordinate', args: [] }); return { ok: true, busy: true, publishedSlot: 299 }; };
    const sleeps: number[] = [];
    const report = await runWorker({ database, workerId: 'worker-opening', sleep: async ms => { sleeps.push(ms); }, random: () => 0 });
    expect(calls.filter(c => c.name === 'coordinate')).toHaveLength(1);
    expect(sleeps).toEqual([]);
    expect(report.deferred).toBeUndefined();
    expect(report).toMatchObject({ claimed: 0, coordination: { ok: true, busy: true } });
  });
  it('retries a busy coordination after the last preparation and claims the pairing that coordination released', async () => {
    // C2, observed in the production-cadence timing test: the invocation that completed the boundary's last preparation found
    // the coordinator busy with another invocation's coordination, which had begun before that completion and so still waited
    // on preparation. Neither invocation saw the released pairing jobs, and publication waited a whole scheduled minute.
    const pairs = [lease('pair', { gladiatorId: null }), lease('pair', { gladiatorId: null })];
    const { database, calls, executors } = pairingBoundary({ prepare: Array.from({ length: 20 }, () => lease('prepare')), pair: pairs });
    const coordinate = database.coordinate;
    let busy = 2;
    database.coordinate = async () => {
      if (calls.filter(c => c.name === 'complete').length === 20 && busy > 0) {
        busy -= 1;
        calls.push({ name: 'coordinate', args: [] });
        return { ok: true, busy: true, publishedSlot: 299 };
      }
      return coordinate();
    };
    const sleeps: number[] = [];
    const report = await runWorker({ database, workerId: 'worker-race', executors, sleep: async ms => { sleeps.push(ms); }, random: () => 0 });
    expect(sleeps).toEqual([250, 250]);
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1))).toEqual([['settlement', 20], ['prepare', 20], ['pair', 1], ['pair', 1], ['pair', 1]]);
    expect(report.deferred).toBeUndefined();
    expect(report).toMatchObject({ claimed: 22, completed: 22, byKind: { prepare: 20, pair: 2 }, coordination: { publishedSlot: 300 } });
  });
  it('waits on the real timer between coordination attempts and stops retrying once the coordinator is free', async () => {
    vi.useFakeTimers();
    try {
      const { database } = port({ settlement: [lease('settlement')] });
      const attempts: number[] = [];
      // Busy for the opening coordination and the first two after the settlement, then free.
      database.coordinate = async () => { attempts.push(Date.now()); return { ok: true, busy: attempts.length <= 3, publishedSlot: 299 }; };
      const run = runWorker({ database, workerId: 'worker-timer', random: () => 0 });
      await vi.advanceTimersByTimeAsync(1_000);
      const report = await run;
      expect(attempts.map(t => t - attempts[0])).toEqual([0, 0, 250, 500]);
      expect(report.deferred).toBeUndefined();
      expect(report.coordination).toEqual({ ok: true, busy: false, publishedSlot: 299 });
    } finally {
      vi.useRealTimers();
    }
  });
  it('processes at most five combat jobs only when no simple work exists', async () => {
    const simulations = Array.from({ length: 9 }, () => lease('simulation'));
    let executed = 0;
    const executors: ExecutorRegistry = { v1: { simulation: () => { executed += 1; return { outcome: 'private' }; } } };
    const { database, calls } = port({ simulation: simulations });
    const report = await runWorker({ database, workerId: 'worker-b', executors });
    expect(calls.filter(c => c.name === 'claim').map(c => c.args.slice(1)).at(-1)).toEqual(['simulation', 5]);
    expect(executed).toBe(5);
    expect(report).toMatchObject({ claimed: 5, completed: 5 });
  });
  it('dispatches by the job’s persisted rules version and keeps an older executor available', async () => {
    const seen: string[] = [];
    const executors: ExecutorRegistry = {
      v0: { prepare: job => { seen.push(`v0:${job.id}`); return { retained: true }; } },
      v1: { prepare: job => { seen.push(`v1:${job.id}`); return { current: true }; } },
    };
    const old = lease('prepare', { rulesVersion: 'v0' }), current = lease('prepare');
    const { database, calls } = port({ prepare: [old, current] });
    await runWorker({ database, workerId: 'worker-c', executors });
    expect(seen).toEqual([`v0:${old.id}`, `v1:${current.id}`]);
    expect(calls.find(c => c.name === 'complete' && c.args[0] === old.id)?.args[2]).toEqual({ retained: true });
  });
  it('fails unknown rules versions and missing executors closed with sanitized codes only', async () => {
    const unknown = lease('prepare', { rulesVersion: 'v9' }), missing = lease('reveal');
    const leaking = lease('prepare');
    const executors: ExecutorRegistry = { v1: { prepare: () => { throw new Error('postgres://user:secret@host leaked'); } } };
    const { database, calls } = port({ prepare: [unknown, leaking], reveal: [missing] });
    const report = await runWorker({ database, workerId: 'worker-d', executors });
    expect(calls.filter(c => c.name === 'fail').map(c => c.args)).toEqual([
      [unknown.id, unknown.token, 'unsupported-rules'], [leaking.id, leaking.token, 'execution-failed'], [missing.id, missing.token, 'unsupported-executor']]);
    expect(report).toMatchObject({ failed: 3, completed: 0 });
    expect(JSON.stringify(report)).not.toContain('secret');
  });
  it('renews a lease that is close to expiry before executing and stops when renewal is fenced', async () => {
    const soon = lease('settlement', { expiresAtMs: Date.now() + 1_000 });
    const stale = lease('settlement', { expiresAtMs: Date.now() + 1_000 });
    const { database, calls } = port({ settlement: [soon, stale] });
    let renewals = 0;
    database.renew = async (id, token) => {
      calls.push({ name: 'renew', args: [id, token] });
      renewals += 1;
      return renewals === 1 ? { ok: true, expiresAtMs: Date.now() + WORKER_LIMITS.leaseMs } : { ok: false, code: 'conflict' };
    };
    const report = await runWorker({ database, workerId: 'worker-e' });
    expect(calls.filter(c => c.name === 'renew').map(c => c.args[0])).toEqual([soon.id, stale.id]);
    expect(calls.filter(c => c.name === 'settle').map(c => c.args[0])).toEqual([soon.activityId]);
    expect(report).toMatchObject({ completed: 1, conflicts: 1 });
  });
  it('counts fenced completions and replayed settlements without inventing grants', async () => {
    const jobs = [lease('settlement'), lease('settlement'), lease('settlement')];
    const outcomes: JobOutcome[] = [{ ok: true, newGrants: 1 }, { ok: true, newGrants: 0, replayed: true }, { ok: false, code: 'conflict' }];
    const { database } = port({ settlement: jobs }, () => outcomes.shift()!);
    expect(await runWorker({ database, workerId: 'worker-f' })).toMatchObject({ completed: 1, replayed: 1, conflicts: 1, failed: 0 });
  });
  it('uses the authoritative renewed expiry and renews again after long execution before completion', async () => {
    let clock = 1_000;
    const job = lease('simulation', { expiresAtMs: 2_000 });
    const { database, calls } = port({ simulation: [job] });
    database.renew = async (id, token) => { calls.push({ name: 'renew', args: [id, token] }); return { ok: true, expiresAtMs: clock + 120_000 }; };
    const executors: ExecutorRegistry = { v1: { simulation: observed => {
      expect(observed.expiresAtMs).toBe(121_000); clock = 100_000; return {};
    } } };
    expect(await runWorker({ database, executors, workerId: 'renew', now: () => clock })).toMatchObject({ completed: 1 });
    expect(calls.filter(c => c.name === 'renew')).toHaveLength(2);
  });
  it('stops execution at the two-second compute budget and leaves unprocessed leases reclaimable', async () => {
    let cpu = 0;
    const { database, calls } = port({ simulation: [lease('simulation'), lease('simulation')] });
    const executors: ExecutorRegistry = { v1: { simulation: () => { cpu += 2_001; return {}; } } };
    const result = await runWorker({ database, executors, workerId: 'budget', cpuNow: () => cpu });
    expect(result).toMatchObject({ claimed: 2, completed: 1, deferred: 1 });
    expect(calls.filter(c => c.name === 'complete')).toHaveLength(1);
    expect(summarizeWorkerDeferrals([result])).toEqual({ coordinatorBusy: 0, unprocessedJobs: 1 });
  });
  it('still claims and runs due jobs when coordination itself is unavailable', async () => {
    const job = lease('settlement');
    const { database, calls } = port({ settlement: [job] });
    database.coordinate = async () => { calls.push({ name: 'coordinate', args: [] }); throw new Error('worker-database-unavailable'); };
    const report = await runWorker({ database, workerId: 'worker-h' });
    expect(calls.filter(c => c.name === 'settle').map(c => c.args[0])).toEqual([job.activityId]);
    expect(report).toMatchObject({ claimed: 1, completed: 1, coordination: { ok: false, code: 'coordinator-unavailable', publishedSlot: null } });
  });
  it('does not count a failure as recorded when the fail RPC itself is unreachable', async () => {
    const job = lease('prepare', { rulesVersion: 'v9' });
    const { database } = port({ prepare: [job] });
    database.fail = async () => { throw new Error('worker-database-unavailable'); };
    expect(await runWorker({ database, workerId: 'worker-i' })).toMatchObject({ claimed: 1, failed: 0, unrecorded: 1, completed: 0 });
  });
  it('counts a settlement the database retained for operator action as failed, never as a grant or a conflict', async () => {
    const job = lease('settlement');
    const { database, calls } = port({ settlement: [job] }, () => ({ ok: false, code: 'operator' }));
    expect(await runWorker({ database, workerId: 'worker-o' })).toMatchObject({ claimed: 1, failed: 1, conflicts: 0, completed: 0 });
    // The database already retained the job; the worker no longer owns a lease it could fail.
    expect(calls.filter(c => c.name === 'fail')).toEqual([]);
  });
  it('fails a job whose prepared result the database rejects as invalid', async () => {
    const job = lease('prepare');
    const { database, calls } = port({ prepare: [job] }, () => ({ ok: false, code: 'invalid' }));
    expect(await runWorker({ database, workerId: 'worker-g' })).toMatchObject({ failed: 1, completed: 0 });
    expect(calls.find(c => c.name === 'fail')?.args).toEqual([job.id, job.token, 'invalid-result']);
  });
});

/**
 * Patch 1.6 (spec "Worker"): every executor is written once over `rules`, and the worker runs each job with the executors of
 * the job's own version, so an activity is paid by the version of the boundary that froze it.
 */
describe('v2 jobs beside v1 (patch 1.6)', () => {
  const SLOT_MS = RULES_V1.clock.slotMs;
  const refused = expect.objectContaining({ code: 'unsupported-rules' });
  const COPY = 'Rules must be the retained constants, never a copy';
  const unchanged = (result: PreparationResult) => ({ derived: result.derived, costs: { ...result.costs, tournament: undefined, dungeon: undefined }, league: result.league,
    arenaStrength: result.arenaStrength });

  it('v2 daily allowance is independent of point cap', () => {
    for (const [slotIndex, counts] of [[300, [0]], [301, [0, 1]], [302, [0, 1, 2]]] as const) {
      for (const count of counts) {
        const result = prepareActivity(preparation({ rulesVersion: 'v2', slotIndex, trainingActivitiesEarlierInDay: count }), RULES_V2);
        expect(result.trainingAllowed, `${slotIndex}/${count}`).toBe(count < 2);
        expect(result.trainingPoints).toBe(1);
        expect(result.costs.training).toBe(20);
      }
    }
    for (const count of [0, 1, 2]) {
      for (const [earnedPoints, points] of [[13, 1], [14, 0], [94, 0]]) {
        const result = prepareActivity(preparation({ rulesVersion: 'v2', slotIndex: 302, trainingActivitiesEarlierInDay: count, earnedPoints }), RULES_V2);
        expect(result.trainingAllowed, `${count}/${earnedPoints}`).toBe(count < 2);
        expect(result.trainingPoints).toBe(points);
        expect(result.costs.training).toBe(20);
      }
      for (const [earnedPoints, points] of [[49, 1], [50, 0]]) {
        const result = prepareActivity(preparation({ rulesVersion: 'v2', slotIndex: 302, trainingActivitiesEarlierInDay: count, earnedPoints, level: 10 }), RULES_V2);
        expect(result.trainingAllowed).toBe(count < 2);
        expect(result.trainingPoints).toBe(points);
        expect(result.costs.training).toBe(20);
      }
    }
  });

  it('rejects invalid v2 daily input', () => {
    const invalid = expect.objectContaining({ code: 'invalid-input' });
    const bad = [undefined, null, '0', -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1];
    for (const slotIndex of bad) {
      expect(() => prepareActivity(preparation({ rulesVersion: 'v2', slotIndex: slotIndex as number,
        trainingActivitiesEarlierInDay: 0 }), RULES_V2), `slot ${String(slotIndex)}`).toThrow(invalid);
    }
    for (const count of bad) {
      expect(() => prepareActivity(preparation({ rulesVersion: 'v2', slotIndex: 302,
        trainingActivitiesEarlierInDay: count as number }), RULES_V2), `count ${String(count)}`).toThrow(invalid);
    }
    for (const [slotIndex, count] of [[300, 1], [301, 2], [302, 3]]) {
      expect(() => prepareActivity(preparation({ rulesVersion: 'v2', slotIndex,
        trainingActivitiesEarlierInDay: count }), RULES_V2), `${slotIndex}/${count}`).toThrow(invalid);
    }
    const missing = { ...preparation({ rulesVersion: 'v2', slotIndex: 302 }) };
    expect(() => prepareActivity(missing, RULES_V2)).toThrow(invalid);
    const { slotIndex: _slot, ...noSlot } = missing;
    expect(() => prepareActivity(noSlot as PreparationInput, RULES_V2)).toThrow(invalid);
  });

  it('retains historical v1 preparation', () => {
    const historical = preparation({ slotIndex: 302, earnedPoints: 94 });
    const result = prepareActivityV1(historical);
    expect(result).not.toHaveProperty('trainingAllowed');
    expect(result.trainingPoints).toBe(1);
    expect(result.costs).toEqual({ training: 20, rest: 0, expedition: 30, arena: 25, tournament: 25 });
    // No v2 phase/count requirement is retrofitted to jobs already frozen under v1, including a third Training.
    expect(prepareActivityV1({ ...historical, trainingActivitiesEarlierInDay: 2 })).toEqual(result);
    const { slotIndex: _slot, ...withoutSlot } = historical;
    expect(prepareActivityV1(withoutSlot as PreparationInput)).toEqual(result);
  });

  function v2Preparation(overloaded = false): PreparationResult {
    const input = preparation({ rulesVersion: 'v2', slotIndex: 302, trainingActivitiesEarlierInDay: 2, earnedPoints: 13 });
    if (!overloaded) return prepareActivity(input, RULES_V2);
    const body = itemFixture(CATALOG_V1.items['heavy-armor:1:common']);
    const head = itemFixture(CATALOG_V1.items['iron-helmet:1:common']);
    const feet = itemFixture(CATALOG_V1.items['heavy-boots:1:common']);
    const offHand = itemFixture(CATALOG_V1.items['round-shield:1:common']);
    return prepareActivity({ ...input, items: [body, head, feet, offHand], build: { ...input.build,
      equipment: { weapon: null, body: body.id, head: head.id, feet: feet.id, offHand: offHand.id } } }, RULES_V2);
  }

  it('emits exactly the six v2 costs and keeps the frozen Training allowance', () => {
    const result = v2Preparation();
    expect(result.costs).toEqual({ training: 20, rest: 0, expedition: 30, arena: 25, tournament: 0, dungeon: 40 });
    expect(result.trainingAllowed).toBe(false);
  });

  it('prices a dungeon from the v2 overload of the frozen build', () => {
    const result = v2Preparation(true);
    expect(result.derived.overload).toBeCloseTo(0.15, 10);
    expect(result.costs.dungeon).toBe(46); // Load 23 over capacity 20, so 40 × 1.15.
  });

  it.each([false, true])('pairs free v2 brackets from the full candidate pool (overload %s)', overloaded => {
    const prepared = v2Preparation(overloaded);
    expect(prepared.trainingAllowed).toBe(false);
    expect(prepared.trainingPoints).toBe(1);
    expect(prepared.costs.training).toBe(overloaded ? 23 : 20);
    expect(prepared.costs.arena).toBe(overloaded ? 29 : 25);
    expect(prepared.costs.tournament).toBe(0);
    const candidates = [0, 24, 25].map(stamina => ({ gladiatorId: `s${stamina}`, choice: { kind: 'arena' as const }, stamina,
      costs: { arena: prepared.costs.arena, tournament: prepared.costs.tournament },
      optIn: [{ enabled: true, receivedAtMs: 302 * SLOT_MS - 1 }] }));
    const entrants = candidates.map(c => ({ gladiatorId: c.gladiatorId, activityId: `activity-${c.gladiatorId}`, seasonId: '0',
      league: 'bronze' as const, slotIndex: 302, rating: 1000, fighter: prepared.arenaFighter }));
    const input: PairingInput = { slotIndex: 302, league: 'bronze', seasonId: '0', rulesVersion: 'v2', historyFromSlot: 284, recent: [],
      entrants: entrants.filter((_, i) => candidates[i].stamina >= prepared.costs.arena), tournament: { bracketSeed: 'v2-bracket-seed',
        rested: entrants.filter((_, i) => candidates[i].stamina < prepared.costs.arena), candidates } };
    const before = structuredClone(input);
    const pair = (value: PairingInput) => DEFAULT_EXECUTORS.v2.pair!(lease('pair', { snapshot: value, rulesVersion: 'v2',
      seed: 'v2-pair-seed', gladiatorId: null })) as PairingResult;
    const result = pair(input);
    expect(result.assignments).toEqual([]);
    expect(result.tournament!.routes.map(r => [r.gladiatorId, r.route, r.staminaDebit]))
      .toEqual([['s0', 'tournament', 0], ['s24', 'tournament', 0], ['s25', 'tournament', 0]]);
    expect(result.tournament!.bracket!.rulesVersion).toBe('v2');
    expect(result.tournament!.bracket!.entries.map(e => e.gladiatorId).sort()).toEqual(['s0', 's24', 's25']);
    expect(pair(input)).toEqual(result);
    expect(input).toEqual(before);
    expect(Object.isFrozen(input.entrants)).toBe(false);
    // Both candidates were preliminary Rest: the worker can form the bracket even with no ordinary Arena entrants.
    const allRested: PairingInput = { ...input, entrants: [], tournament: { ...input.tournament!, rested: entrants.slice(0, 2), candidates: candidates.slice(0, 2) } };
    expect(pair(allRested)).toMatchObject({ assignments: [], tournament: { bracket: { rulesVersion: 'v2' },
      routes: [{ gladiatorId: 's0', route: 'tournament', staminaDebit: 0 }, { gladiatorId: 's24', route: 'tournament', staminaDebit: 0 }] } });
    expect(() => pair({ ...allRested, tournament: { ...allRested.tournament!, candidates: candidates.slice(0, 1) } }))
      .toThrow(expect.objectContaining({ code: 'invalid-input' }));
  });

  it('prepares a v2 member with the cap', () => {
    const v2 = (earnedPoints: number, level = 1) => prepareActivity(preparation({ rulesVersion: 'v2', trainingActivitiesEarlierInDay: 0, earnedPoints, level }), RULES_V2);
    // Level 1 allows 10 + 4 × 1 = 14 earned points: 13 still trains; 14, and 94 far above the cap, credit nothing.
    expect([13, 14, 94].map(points => v2(points).trainingPoints)).toEqual([1, 0, 0]);
    // Level 10 allows 50.
    expect([v2(49, 10).trainingPoints, v2(50, 10).trainingPoints]).toEqual([1, 0]);
    const result = v2(13);
    expect([result.rulesVersion, result.snapshot.rulesVersion, result.arenaFighter.rulesVersion, result.npcTemplate.rulesVersion])
      .toEqual(['v2', 'v2', 'v2', 'v2']);
    // Stats, all other stamina costs, the league and visible strength are v1's; v2 tournaments are free.
    expect(result.costs.tournament).toBe(0);
    expect(unchanged(result)).toEqual(unchanged(prepareActivity(preparation({ earnedPoints: 13 }), RULES_V1)));
    expect(unchanged(v2(94))).toEqual(unchanged(prepareActivityV1(preparation({ earnedPoints: 94 }))));
    // v1 has no cap.
    expect(prepareActivity(preparation({ earnedPoints: 94 }), RULES_V1).trainingPoints).toBe(1);
    expect(prepareActivityV1(preparation({ earnedPoints: 94 })).trainingPoints).toBe(1);
  });

  it('refuses a job of another version', () => {
    expect(() => prepareActivity(preparation(), RULES_V2)).toThrow(refused);
    expect(() => prepareActivity(preparation({ rulesVersion: 'v2' }), RULES_V1)).toThrow(refused);
    // Through the registry: a v2 job carrying a v1 input, and the reverse.
    expect(() => DEFAULT_EXECUTORS.v2.prepare!(lease('prepare', { rulesVersion: 'v2' }))).toThrow(refused);
    expect(() => DEFAULT_EXECUTORS.v1.prepare!(lease('prepare', { snapshot: preparation({ rulesVersion: 'v2' }) }))).toThrow(refused);
  });

  it('registers every retained version', () => {
    expect(Object.keys(DEFAULT_EXECUTORS)).toEqual(['v1', 'v2', 'v3', 'v4']);
    expect(Object.keys(DEFAULT_EXECUTORS)).toEqual(Object.keys(RETAINED_RULES));
    expect(Object.isFrozen(DEFAULT_EXECUTORS)).toBe(true);
    for (const version of ['v1', 'v2', 'v3', 'v4']) {
      expect(Object.keys(DEFAULT_EXECUTORS[version]).sort(), version).toEqual(['pair', 'prepare', 'reveal', 'simulation']);
      expect(Object.isFrozen(DEFAULT_EXECUTORS[version]), version).toBe(true);
    }
    expect(DEFAULT_EXECUTORS.v2.prepare!(lease('prepare', { snapshot: preparation({ rulesVersion: 'v2', trainingActivitiesEarlierInDay: 0 }), rulesVersion: 'v2' })))
      .toEqual(prepareActivity(preparation({ rulesVersion: 'v2', trainingActivitiesEarlierInDay: 0 }), RULES_V2));
  });

  it('builds executors over the retained constants only, never a copy', () => {
    // An equal or frozen copy is refused with its own message, at registration and in each generic executor.
    for (const copy of [{ ...RULES_V2 }, structuredClone(RULES_V1), Object.freeze({ ...RULES_V1 })] as Rules[]) {
      expect(() => executorsFor(copy)).toThrow(RangeError);
      expect(() => executorsFor(copy)).toThrow(COPY);
      expect(() => prepareActivity(preparation({ rulesVersion: copy.version }), copy)).toThrow(COPY);
    }
    expect(() => executorsFor({ ...RULES_V2, version: 'v9' } as unknown as Rules)).toThrow('Unsupported rules version');
    expect(Object.keys(executorsFor(RULES_V2)).sort()).toEqual(['pair', 'prepare', 'reveal', 'simulation']);
  });

  /** One gladiator's Ruined Outpost trip, prepared under `rules` (its build stamped with that version), as the boundary freezes it. */
  function trip(rules: Rules): ActivitySnapshot {
    const prepared = prepareActivity(preparation({ rulesVersion: rules.version, ...(rules.version === 'v2' ? { trainingActivitiesEarlierInDay: 0 } : {}), level: 10, earnedPoints: 200,
      build: { ...preparation().build, allocations: { strength: 150, agility: 5, vitality: 30, endurance: 5, precision: 5 } } }), rules);
    return { activityId: 'activity-trip', gladiatorId: gid, slotIndex: 300, rulesVersion: rules.version, cutoffMs: 300 * SLOT_MS,
      choice: { kind: 'expedition', expeditionId: 'outpost' }, scheduleVersion: 1, build: prepared.snapshot, derived: prepared.derived,
      costs: prepared.costs, trainingPoints: prepared.trainingPoints, ...(rules.version === 'v2' ? { trainingAllowed: prepared.trainingAllowed } : {}), starting: { stamina: { current: 100, maximum: 100 }, level: 10, xp: 0,
        earnedPoints: 200, unspentPoints: 5, league: prepared.league, rating: 1000, peakStrength: 0, tournamentOptIn: false } };
  }

  it('runs each job with its own version', async () => {
    const v1Job = lease('simulation', { snapshot: trip(RULES_V1), seed: 'success' });
    const v2Job = lease('simulation', { snapshot: trip(RULES_V2), seed: 'success', rulesVersion: 'v2' });
    // A v1 trip on a v2 job is mixed: it is refused, never planned under either version.
    const mixed = lease('simulation', { snapshot: trip(RULES_V1), seed: 'success', rulesVersion: 'v2' });
    const { database, calls } = port({ simulation: [v1Job, v2Job, mixed] });
    expect(await runWorker({ database, workerId: 'worker-v2' })).toMatchObject({ claimed: 3, completed: 2, failed: 1 });
    const plan = (job: JobLease) => calls.find(c => c.name === 'complete' && c.args[0] === job.id)?.args[2] as ExpeditionPlan;
    expect(plan(v1Job)).toEqual(planExpedition(trip(RULES_V1), 'success', RULES_V1));
    expect(plan(v2Job)).toEqual(planExpedition(trip(RULES_V2), 'success', RULES_V2));
    expect([plan(v1Job).rulesVersion, plan(v1Job).success, plan(v1Job).rewards.xp, plan(v1Job).rewards.money]).toEqual(['v1', true, 250, 60]);
    expect([plan(v2Job).rulesVersion, plan(v2Job).success, plan(v2Job).rewards.xp, plan(v2Job).rewards.money]).toEqual(['v2', true, 75, 10]);
    // The same build and seed fight the same bouts; the version changes the pay only.
    expect(plan(v2Job).encounters.map(e => e.battleLog.winnerId)).toEqual(plan(v1Job).encounters.map(e => e.battleLog.winnerId));
    expect(calls.filter(c => c.name === 'fail').map(c => c.args)).toEqual([[mixed.id, mixed.token, 'unsupported-rules']]);
  });

  it('pairs, fights and runs a tournament bout of a v2 boundary under v2', async () => {
    const v2Fighter = (strength: number) => prepareActivity(preparation({ rulesVersion: 'v2', trainingActivitiesEarlierInDay: 0, earnedPoints: 40,
      build: { ...preparation().build, allocations: { strength, agility: 2, vitality: 2, endurance: 0, precision: 2 } } }), RULES_V2).arenaFighter;
    const entrant = (id: string, strength: number, slotIndex = 300) => ({ gladiatorId: id, activityId: `activity-${id}`, seasonId: '0',
      league: 'bronze' as const, slotIndex, rating: 1000, fighter: v2Fighter(strength) });
    const pairing: PairingInput = { slotIndex: 300, league: 'bronze', seasonId: '0', rulesVersion: 'v2', historyFromSlot: 282, recent: [],
      entrants: [entrant('a', 6), entrant('b', 6), entrant('c', 2)] };
    const pairLease = (snapshot: PairingInput, rulesVersion = 'v2') => lease('pair', { snapshot, seed: 'pair-seed', gladiatorId: null, rulesVersion });
    expect(DEFAULT_EXECUTORS.v2.pair!(pairLease(pairing))).toEqual({ assignments: matchArena(pairing.entrants, [], 'pair-seed') });
    expect(() => DEFAULT_EXECUTORS.v1.pair!(pairLease(pairing, 'v1'))).toThrow(refused);
    // A v2 pairing of fighters frozen under v1 is mixed: it is corrupt, never paired under the fighters' version.
    const v1Fighters = { ...pairing, entrants: pairing.entrants.map(e => ({ ...e, fighter: tournamentFighter(6) })) };
    expect(() => DEFAULT_EXECUTORS.v2.pair!(pairLease(v1Fighters))).toThrow(expect.objectContaining({ code: 'invalid-input' }));

    const [human] = matchArena([entrant('a', 6), entrant('b', 6)], [], 'pair-seed');
    expect(human.kind).toBe('human');
    const arena = { kind: 'arena', battleId: human.battleId, slotIndex: 300, rulesVersion: 'v2', startsAtMs: 300 * SLOT_MS,
      revealAtMs: 300 * SLOT_MS + RULES_V2.arena.revealAfterMs, assignment: human, names: human.sides.map(side => `Name ${side.gladiatorId}`) } as ArenaSimulationInput;
    const fought = DEFAULT_EXECUTORS.v2.simulation!(lease('simulation', { snapshot: arena, seed: 'battle-seed', rulesVersion: 'v2' })) as ArenaSimulationResult;
    expect(fought.log.rulesVersion).toBe('v2');
    expect(fought.outcomes).toEqual(arenaOutcomes(human, fought.log));
    expect(() => DEFAULT_EXECUTORS.v1.simulation!(lease('simulation', { snapshot: arena, seed: 'battle-seed' }))).toThrow(refused);

    const entrants = ['a', 'b', 'c', 'd', 'e'].map((id, i) => entrant(id, i, TOURNAMENT_SLOT));
    const bracket = buildBracket(entrants, 'bracket-seed');
    expect(bracket.rulesVersion).toBe('v2');
    const names = Object.fromEntries(entrants.map(e => [e.gladiatorId, `Name ${e.gladiatorId}`]));
    const [ready] = readyBouts(bracket);
    const io = { database: { tournamentBoutInput: async (): Promise<TournamentBoutRead> => ({ ok: true, graph: JSON.parse(JSON.stringify(bracket)), names }) } };
    const bout = (rulesVersion: string) => lease('simulation', { snapshot: { kind: 'tournament-bout', tournamentId: bracket.id, boutId: ready.boutId } as never,
      seed: 'bout-seed', rulesVersion });
    expect(await DEFAULT_EXECUTORS.v2.simulation!(bout('v2'), io)).toEqual({ boutId: ready.boutId, log: runBout(ready, 'bout-seed', names) });
    await expect(DEFAULT_EXECUTORS.v1.simulation!(bout('v1'), io)).rejects.toThrow(refused);
  });

  /**
   * A fake service-role client for `createWorkerDatabase().settle`: the fenced settlement input is a full inventory (60 tier-1
   * swords, no salvage stack with room) and a trip's loot of 2 salvage under `rulesVersion`.
   */
  function settlementClient(rulesVersion: string) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const sword = itemFixture(CATALOG_V1.items['sword:1:common']);
    const state = { ...ownerFixture, inventory: Array.from({ length: 60 }, (_, i) => ({ ...sword, id: `item-${String(i).padStart(2, '0')}` })) };
    const rewards = { xp: 75, money: 10, loot: [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 2, origin: 'expedition' }] };
    const answers: Record<string, unknown> = { expedition_settlement_input: { state, rewards, rulesVersion, jobId: 'job-trip' },
      renew_job: { ok: true, expiresAtMs: 1 }, settle_expedition: { ok: true } };
    const client = { rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return Object.hasOwn(answers, name) ? { data: answers[name], error: null } : { data: null, error: { message: 'unexpected' } };
    } } as unknown as SupabaseClient;
    return { client, calls };
  }

  it('settles a trip with its own salvage value', async () => {
    for (const [version, unitValue] of [['v1', 10], ['v2', 4], ['v4', 4]] as const) {
      const { client, calls } = settlementClient(version);
      expect(await createWorkerDatabase(client).settle('activity-trip', 'token-trip'), version).toEqual({ ok: true });
      const prepared = calls.find(c => c.name === 'settle_expedition')?.args.prepared as { grant: PreparedGrant };
      expect(prepared.grant.plan.overflow, version).toEqual([{ catalogId: 'salvage', quantity: 2, unitValue, money: 2 * unitValue }]);
      expect(prepared.grant.plan.overflowMoney, version).toBe(2 * unitValue);
    }
    // An unknown version is refused before anything is renewed or settled.
    const { client, calls } = settlementClient('v5');
    await expect(createWorkerDatabase(client).settle('activity-trip', 'token-trip')).rejects.toThrow('unsupported-rules');
    await expect(createWorkerDatabase(client).settle('activity-trip', 'token-trip')).rejects.toMatchObject({ code: 'unsupported-rules' });
    expect(calls.map(c => c.name)).toEqual(['expedition_settlement_input', 'expedition_settlement_input']);
  });

  it('records unsupported-rules, never execution-failed, for a trip or a settlement of another version', async () => {
    // The runbook and the release health check look for `unsupported-rules`: a version this worker cannot pay needs a deploy,
    // not a retry. A trip whose build was stamped under another version is as mixed as a snapshot of another version.
    const v2Trip = trip(RULES_V2), v1Trip = trip(RULES_V1);
    const v1Build = lease('simulation', { snapshot: { ...v2Trip, build: { ...v2Trip.build, rulesVersion: 'v1' } }, seed: 'success', rulesVersion: 'v2' });
    const v2Build = lease('simulation', { snapshot: { ...v1Trip, build: { ...v1Trip.build, rulesVersion: 'v2' } }, seed: 'success' });
    const settlement = lease('settlement');
    const { database, calls } = port({ settlement: [settlement] });
    const unknown = createWorkerDatabase(settlementClient('v5').client);
    expect(await runWorker({ database: { ...database, settle: unknown.settle }, workerId: 'worker-v3' })).toMatchObject({ claimed: 1, failed: 1 });
    const simulations = port({ simulation: [v1Build, v2Build] });
    expect(await runWorker({ database: simulations.database, workerId: 'worker-mixed' })).toMatchObject({ claimed: 2, failed: 2, completed: 0 });
    expect([...calls, ...simulations.calls].filter(c => c.name === 'fail').map(c => c.args)).toEqual([
      [settlement.id, settlement.token, 'unsupported-rules'], [v1Build.id, v1Build.token, 'unsupported-rules'],
      [v2Build.id, v2Build.token, 'unsupported-rules']]);
  });
});

describe('private worker HTTP boundary', () => {
  const run = async () => ({ claimed: 0, completed: 0, replayed: 0, failed: 0, conflicts: 0, unrecorded: 0,
    byKind: { prepare: 0, pair: 0, simulation: 0, reveal: 0, settlement: 0 }, coordination: null });
  it('rejects missing, publishable and near-miss credentials before any database work', async () => {
    for (const authorization of [undefined, 'Bearer publishable-key', `Bearer ${SECRET}x`, SECRET, `Bearer ${SECRET.slice(0, -1)}`]) {
      const response = await handleWorker(post(authorization), { secret: SECRET, run: async () => { throw new Error('must not run'); } });
      expect(response.status, String(authorization)).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: 'unauthenticated' });
    }
    const unconfigured = await handleWorker(post('Bearer '), { secret: '', run: async () => { throw new Error('must not run'); } });
    expect(unconfigured.status).toBe(401);
  });
  it('accepts only POST with the server secret and returns an uncached report without CORS', async () => {
    expect((await handleWorker(post(`Bearer ${SECRET}`, 'GET'), { secret: SECRET, run })).status).toBe(405);
    const response = await handleWorker(post(`Bearer ${SECRET}`), { secret: SECRET, run });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await response.json()).toMatchObject({ claimed: 0, coordination: null });
  });
  it('masks unexpected worker failures', async () => {
    const response = await handleWorker(post(`Bearer ${SECRET}`), { secret: SECRET, run: async () => { throw new Error('service key abc'); } });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('service key');
  });
});

describe('dungeon jobs beside retained Arena jobs', () => {
  const run = partyInput('wolf-den', [{ classId: 'duelist', level: 3 }], 'dungeon:1:wolf-den:1');
  const human = run.seats.find(seat => seat.kind === 'human')!;
  const grouping: DungeonGroupingInput = {
    kind: 'dungeon-grouping', slotIndex: run.slotIndex, dungeonId: run.dungeonId, rulesVersion: 'v2',
    entrants: [{ gladiatorId: human.gladiatorId, activityId: human.activityId,
      name: human.name, level: human.level, build: human.build }],
  };
  const claimed = (kind: 'pair' | 'simulation', snapshot: JobLease['snapshot'], rulesVersion = 'v2') =>
    lease(kind, {
      snapshot, rulesVersion, slotIndex: run.slotIndex,
      seed: kind === 'pair' ? 'party-seed' : 'run-seed',
      activityId: kind === 'pair' ? null : human.activityId,
      gladiatorId: kind === 'pair' ? null : human.gladiatorId,
    });
  const workerId = 'worker-dungeon';

  it('completes a v2 dungeon pair lease with the frozen run assignment', async () => {
    const job = claimed('pair', grouping);
    const { database, calls } = port({ pair: [job] });
    expect(await runWorker({ database, workerId, cpuNow: () => 0 })).toMatchObject({ completed: 1, failed: 0 });
    expect(calls.filter(c => c.name === 'complete').map(c => c.args)).toEqual([[job.id, job.token, {
      runs: [{ runId: run.runId, seats: [
        human,
        { seat: 1, kind: 'hireling', role: 'guard' },
        { seat: 2, kind: 'hireling', role: 'striker' },
      ] }],
    }]]);
  });

  it('completes a retained v3 lease with a pinned duo and an independent automatic run', async () => {
    const entrants = ['a', 'b', 'c'].map((suffix, i) => ({ ...grouping.entrants[0],
      gladiatorId: `human-${suffix}`, activityId: `activity-${suffix}`, name: `Fighter ${i + 1}`,
      build: { ...human.build, rulesVersion: 'v3' as const },
    }));
    const [member, automatic, leader] = entrants;
    const job = claimed('pair', { ...grouping, rulesVersion: 'v3', entrants,
      pinnedParties: { version: 1, groups: [{ activityIds: [member.activityId, leader.activityId], leaderActivityId: leader.activityId }] },
    }, 'v3');
    const { database, calls } = port({ pair: [job] });
    expect(await runWorker({ database, workerId, cpuNow: () => 0 })).toMatchObject({ completed: 1, failed: 0 });
    expect(calls.filter(c => c.name === 'complete').map(c => c.args)).toEqual([[job.id, job.token, {
      runs: [
        { runId: run.runId, seats: [{ ...leader, kind: 'human', seat: 0 }, { ...member, kind: 'human', seat: 1 },
          { seat: 2, kind: 'hireling', role: 'guard' }] },
        { runId: 'dungeon:1:wolf-den:2', seats: [{ ...automatic, kind: 'human', seat: 0 },
          { seat: 1, kind: 'hireling', role: 'guard' }, { seat: 2, kind: 'hireling', role: 'striker' }] },
      ],
    }]]);
  });

  it('completes a v2 dungeon simulation lease with the plan from its private run seed', async () => {
    const job = claimed('simulation', run);
    const { database, calls } = port({ simulation: [job] });
    expect(await runWorker({ database, workerId, cpuNow: () => 0 })).toMatchObject({ completed: 1, failed: 0 });
    expect(calls.filter(c => c.name === 'complete').map(c => c.args))
      .toEqual([[job.id, job.token, planDungeonRun(run, 'run-seed', RULES_V2)]]);
  });

  it.each([
    { reason: 'grouping on a v1 lease', kind: 'pair', version: 'v1', snapshot: grouping, code: 'unsupported-rules' },
    { reason: 'simulation on a v1 lease', kind: 'simulation', version: 'v1', snapshot: run, code: 'unsupported-rules' },
    { reason: 'a v1 grouping snapshot on a v2 lease', kind: 'pair', version: 'v2',
      snapshot: { ...grouping, rulesVersion: 'v1' }, code: 'unsupported-rules' },
    { reason: 'a v1 simulation snapshot on a v2 lease', kind: 'simulation', version: 'v2',
      snapshot: { ...run, rulesVersion: 'v1' }, code: 'unsupported-rules' },
    { reason: 'a malformed grouping snapshot', kind: 'pair', version: 'v2',
      snapshot: { ...grouping, entrants: null }, code: 'invalid-input' },
    { reason: 'an unsupported pinned party payload', kind: 'pair', version: 'v2',
      snapshot: { ...grouping, pinnedParties: { version: 2, groups: [] } }, code: 'invalid-input' },
    { reason: 'a malformed simulation snapshot', kind: 'simulation', version: 'v2',
      snapshot: { ...run, seats: [] }, code: 'invalid-input' },
    { reason: 'a run with a start that disagrees with its slot', kind: 'simulation', version: 'v2',
      snapshot: { ...run, startsAtMs: run.startsAtMs + 1 }, code: 'invalid-input' },
  ] as const)('fails $reason before completion', async ({ kind, version, snapshot, code }) => {
    const job = claimed(kind, snapshot, version);
    const { database, calls } = port({ [kind]: [job] });
    expect(await runWorker({ database, workerId, cpuNow: () => 0 })).toMatchObject({ failed: 1, completed: 0 });
    expect(calls.filter(c => c.name === 'complete')).toEqual([]);
    expect(calls.filter(c => c.name === 'fail').map(c => c.args)).toEqual([[job.id, job.token, code]]);
  });
});
