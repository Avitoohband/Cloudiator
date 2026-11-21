import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { arenaWeaponProfile } from '@domain/arena-weapons.ts';
import { estimateArenaStrength, matchArenaEvening, type ArenaAssignment } from '@domain/arena.ts';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import { makeFighter, simulateBattle } from '@domain/combat.ts';
import { planDungeonRun, type DungeonRunInput, type DungeonRunPlan } from '@domain/dungeon.ts';
import { planExpedition, type ExpeditionPlan } from '@domain/expedition.ts';
import { forgeDamage, forgedDamage } from '@domain/forge.ts';
import { simulateSkirmish, type SkirmishInput } from '@domain/party-combat.ts';
import { participantPotion } from '@domain/potions.ts';
import { RULES_V1 } from '@domain/rules-v1.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { deriveStats } from '@domain/stats.ts';
import { buildBracket, readyBouts, recordBout, runBout, type TournamentGraph } from '@domain/tournament.ts';
import type { BattleInput } from '@domain/types.ts';
import type { BattleLog, BattlePotion, PartyBattleLog } from '@contracts/events.ts';
import { DEFAULT_EXECUTORS, simulateArena, simulateTournamentBout, type ArenaSimulationInput } from '../../supabase/functions/_shared/backend/jobs.ts';
import { arenaInput, buildFor, dungeonFor, entrantFor, held, legacyCases, leaseFor, tripFor } from '../fixtures/v3-items.ts';
import combatGolden from '../fixtures/combat-golden.json';
import dungeonGolden from '../fixtures/dungeon-v2-golden.json';
import legacyDigests from '../fixtures/v3-items-legacy.json';

const drinks = (log: BattleLog | PartyBattleLog, id?: string) => log.events.filter((e): e is BattlePotion => e.kind === 'potion' && (id === undefined || e.drinkerId === id));
const tripDrinks = (plan: ExpeditionPlan) => plan.encounters.flatMap(e => drinks(e.battleLog));
const dungeonDrinks = (plan: DungeonRunPlan, id?: string) => plan.fights.flatMap(f => drinks(f.log, id));
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const allDrinks = (value: unknown): unknown[] => !value || typeof value !== 'object' ? []
  : (value as { kind?: unknown }).kind === 'potion' ? [value] : Object.values(value).flatMap(allDrinks);

it('attaches a health potion only under v3, only while potions are left, and only to human gladiators (v3 items)', async () => {
  const fighter = makeFighter(buildFor(RULES_V3), 'expedition', RULES_V3);
  for (const rules of [RULES_V1, RULES_V2]) expect(participantPotion(fighter, held(2), 2, rules)).toBeUndefined();
  expect(participantPotion(fighter, undefined, 0, RULES_V3)).toBeUndefined();
  expect(participantPotion(fighter, held(0), 0, RULES_V3)).toBeUndefined();
  expect(participantPotion(fighter, held(2), 0, RULES_V3)).toBeUndefined();
  expect(participantPotion(fighter, held(2), 1, RULES_V3)).toEqual({ belowPercent: 60, heal: 40 });
  for (const count of [0, 1, 2]) {
    const input = tripFor(RULES_V3, held(count)), before = JSON.stringify(input);
    const plan = planExpedition(input, 'items-t8', RULES_V3);
    expect(plan.encounters).toHaveLength(3);
    expect(tripDrinks(plan), `expedition count ${count}`).toHaveLength(count);
    expect(plan.encounters.every(e => drinks(e.battleLog).length <= 1)).toBe(true);
    expect(tripDrinks(plan).every(e => e.drinkerId === input.gladiatorId)).toBe(true);
    expect(await DEFAULT_EXECUTORS.v3.simulation!(leaseFor(input, RULES_V3))).toEqual(plan);
    expect(JSON.stringify(input)).toBe(before);
  }
  expect(tripDrinks(planExpedition(tripFor(RULES_V2, held(2)), 'items-t8', RULES_V2))).toEqual([]);

  const bouts = matchArenaEvening(['a', 'b'].map(id => entrantFor(id, RULES_V3, held(1))), [], 'items-arena');
  const human = bouts.find(b => b.kind === 'human')!;
  expect(drinks(simulateArena(arenaInput(human, RULES_V3), 'drink-seed', RULES_V3).log)).toHaveLength(2);
  const npc = bouts.find(b => b.kind === 'npc')!;
  if (npc.kind !== 'npc') throw new Error('Expected sentinel');
  for (const kind of ['npc', 'bot'] as const) {
    const assignment: ArenaAssignment = { ...npc, round: 1, kind,
      opponent: { ...npc.opponent, name: 'Bot', healthPotion: held(99) } } as ArenaAssignment;
    const log = simulateArena(arenaInput(assignment, RULES_V3), 'drink-seed', RULES_V3).log;
    expect(drinks(log, assignment.sides[0].gladiatorId)).toHaveLength(1);
    expect(drinks(log, npc.opponent.id)).toEqual([]);
  }
});

it("counts a tournament entrant's potions across its bouts from the stored results (v3 items)", () => {
  for (const size of [5, 8]) {
    let graph = buildBracket(Array.from({ length: size }, (_, i) => entrantFor(`entrant-${i}`, RULES_V3, held(i % 3))), 'items-bracket');
    expect(graph.entries.every(e => e.healthPotion !== undefined)).toBe(true);
    let total = 0, rounds = 0;
    while (readyBouts(graph).length) {
      for (const job of readyBouts(graph)) {
        rounds = Math.max(rounds, job.round);
        for (const side of job.sides) {
          const initial = graph.entries.find(e => e.gladiatorId === side.gladiatorId)!.healthPotion!;
          const used = graph.bouts.flatMap(b => b.result?.log ? drinks(b.result.log, side.gladiatorId) : []).length;
          expect(side.healthPotion).toEqual({ ...initial, count: initial.count - used });
        }
        const input = { kind: 'tournament-bout' as const, tournamentId: graph.id, boutId: job.boutId };
        const seed = `items-bout-${job.boutId}`, names = Object.fromEntries(graph.entries.map(e => [e.gladiatorId, e.gladiatorId]));
        // JSON round-trip is the stored graph read by the actual executor on the next job/retry.
        const read = { ok: true as const, graph: JSON.parse(JSON.stringify(graph)) as TournamentGraph, names };
        const result = simulateTournamentBout(input, read, seed, RULES_V3);
        expect(result.log).toEqual(runBout(job, seed, names));
        expect(simulateTournamentBout(input, read, seed, RULES_V3)).toEqual(result);
        for (const side of job.sides) expect(drinks(result.log, side.gladiatorId)).toHaveLength(side.healthPotion!.count > 0 ? 1 : 0);
        total += drinks(result.log).length;
        graph = recordBout(graph, job.boutId, result.log);
      }
    }
    expect(rounds).toBe(3);
    expect(total).toBeGreaterThan(0);
    for (const entry of graph.entries) {
      const used = graph.bouts.flatMap(b => b.result?.log ? drinks(b.result.log, entry.gladiatorId) : []).length;
      expect(used).toBeLessThanOrEqual(entry.healthPotion!.count);
      expect(entry.healthPotion).toEqual(held(Number(entry.gladiatorId.split('-')[1]) % 3));
    }
  }
});

it('gives each dungeon seat its own count across the four fights (v3 items)', async () => {
  const input = dungeonFor(RULES_V3), before = JSON.stringify(input);
  const plan = planDungeonRun(input, 'items-t8', RULES_V3);
  expect(plan.fights).toHaveLength(4);
  expect([0, 1, 2].map(i => dungeonDrinks(plan, `human-${i}`).length)).toEqual([2, 1, 0]);
  expect(plan.fights.every(f => [0, 1, 2].every(i => drinks(f.log, `human-${i}`).length <= 1))).toBe(true);
  expect(dungeonDrinks(plan).every(e => e.drinkerId.startsWith('human-'))).toBe(true);
  expect(await DEFAULT_EXECUTORS.v3.simulation!(leaseFor(input, RULES_V3))).toEqual(plan);
  expect(JSON.stringify(input)).toBe(before);

  const helpers = dungeonFor(RULES_V3, [2]);
  const withBot: DungeonRunInput = { ...helpers, seats: helpers.seats.map(seat => seat.seat === 1 && seat.kind === 'hireling'
    ? { ...seat, kind: 'bot', gladiatorId: 'bot', activityId: 'bot-activity', name: 'Bot', level: 3, healthPotion: held(99) }
    : { ...seat, ...(seat.kind === 'hireling' ? { healthPotion: held(99) } : {}) }) };
  const helperPlan = planDungeonRun(withBot, 'items-t8', RULES_V3);
  expect(dungeonDrinks(helperPlan).length).toBeGreaterThan(0);
  expect(dungeonDrinks(helperPlan).every(e => e.drinkerId === 'human-0')).toBe(true);
});

it('adds 1, 2 or 3 damage per upgrade by weapon level under v3 and nothing under v1 and v2 (v3 items)', () => {
  expect(deriveStats(buildFor(RULES_V3, 'sword:1:uncommon', 1), RULES_V3).weaponDamage).toBe(7.9);
  expect(deriveStats(buildFor(RULES_V2, 'sword:1:uncommon', 1), RULES_V2).weaponDamage).toBe(6.9);
  for (const [tier, increment] of [[1, 1], [5, 2], [10, 3]] as const) for (const weapon of ['sword', 'axe', 'spear', 'bow']) {
    for (const rarity of ['common', 'uncommon', 'rare', 'renown']) for (const rules of [RULES_V1, RULES_V2, RULES_V3]) {
      const id = `${weapon}:${tier}:${rarity}`;
      if (!CATALOG_V1.items[id]) continue;
      const original = buildFor(rules, id), base = deriveStats(original, rules);
      for (const upgrade of [1, 2, 3]) {
        const build = buildFor(rules, id, upgrade), expected = rules.version === 'v3' ? increment * upgrade : 0;
        expect(deriveStats(build, rules).weaponDamage).toBeCloseTo(base.weaponDamage + expected, 12);
        expect(forgeDamage(build.equipment.weapon!, rules)).toBe(expected);
        for (const context of ['expedition', 'arena'] as const) {
          const a = makeFighter(original, context, rules), b = makeFighter(build, context, rules);
          expect(b.weaponDamage).toBeCloseTo(a.weaponDamage + expected, 12);
          expect(b.baseDamage).toBeCloseTo(a.baseDamage + expected, 12);
          if (context === 'arena') {
            if (expected) expect(estimateArenaStrength(b)).toBeGreaterThan(estimateArenaStrength(a));
            else expect(estimateArenaStrength(b)).toBe(estimateArenaStrength(a));
          }
        }
        if (rules.version === 'v3') expect(arenaWeaponProfile(build.equipment.weapon!, RULES_V3).damage)
          .toBeCloseTo(arenaWeaponProfile(original.equipment.weapon!, RULES_V3).damage + expected, 12);
      }
    }
  }
  const weapon = buildFor(RULES_V3).equipment.weapon!;
  for (const damage of [1.005, -0]) for (const rules of [RULES_V1, RULES_V2, RULES_V3]) {
    expect(forgedDamage({ ...weapon, stats: { ...weapon.stats, damage } }, rules)).toBe(damage);
  }
});

it('adds forge damage after rounding the unforged v3 Arena profile (R3, v3 items)', () => {
  const plain = buildFor(RULES_V3, 'axe:1:common').equipment.weapon!;
  expect(plain.stats.damage).toBe(8);
  expect(arenaWeaponProfile(plain, RULES_V3).damage).toBe(12);
  const upgraded = { ...plain, upgrade: 1 };
  expect(arenaWeaponProfile(upgraded, RULES_V3).damage).toBe(13);
  expect(upgraded.stats.damage).toBe(8);
});

it('plays v1 and v2 activities byte for byte as before (v3 items)', async () => {
  for (const fixture of combatGolden.battles) {
    const rules = fixture.input.rulesVersion === 'v1' ? RULES_V1 : RULES_V2;
    for (const c of fixture.cases) expect(JSON.stringify(simulateBattle({ ...fixture.input, rules } as unknown as BattleInput, c.seed))).toBe(JSON.stringify(c.log));
  }
  for (const fixture of combatGolden.skirmishes) for (const c of fixture.cases) {
    expect(JSON.stringify(simulateSkirmish({ ...fixture.input, rules: RULES_V2 } as SkirmishInput, c.seed))).toBe(JSON.stringify(c.log));
  }
  for (const rules of [RULES_V1, RULES_V2]) for (const c of legacyCases(rules)) {
    const result = await DEFAULT_EXECUTORS[rules.version].simulation!(leaseFor(c.snapshot, rules, c.seed),
      c.read ? { database: { tournamentBoutInput: async () => c.read! } } : undefined);
    expect(digest(result), `${rules.version}:${c.name}`).toBe(legacyDigests[`${rules.version}:${c.name}` as keyof typeof legacyDigests]);
  }
  for (const c of dungeonGolden) {
    const result = await DEFAULT_EXECUTORS.v2.simulation!(leaseFor(c.input, RULES_V2, c.seed));
    expect(JSON.stringify(result)).toBe(JSON.stringify(c.plan));
  }
});

it('never drinks under RULES_V1 or RULES_V2 in any executor, even with frozen potions (v3 items)', async () => {
  for (const rules of [RULES_V1, RULES_V2]) for (const c of legacyCases(rules)) {
    const snapshot = structuredClone(c.snapshot) as Record<string, unknown>;
    if (c.name === 'expedition') snapshot.healthPotion = held(3);
    else if (c.name.startsWith('arena')) {
      const input = snapshot as unknown as ArenaSimulationInput;
      snapshot.assignment = { ...input.assignment, sides: input.assignment.sides.map(side => ({ ...side, healthPotion: held(3) })) };
    } else if (c.name === 'dungeon') {
      const input = snapshot as unknown as DungeonRunInput;
      snapshot.seats = input.seats.map(seat => ({ ...seat, healthPotion: held(3) }));
    }
    const read = c.read?.ok ? { ...c.read, graph: { ...c.read.graph,
      entries: c.read.graph.entries.map(entry => ({ ...entry, healthPotion: held(3) })) } } : undefined;
    const result = await DEFAULT_EXECUTORS[rules.version].simulation!(leaseFor(snapshot, rules, c.seed),
      read ? { database: { tournamentBoutInput: async () => read } } : undefined);
    expect(allDrinks(result), `${rules.version}:${c.name}`).toEqual([]);
    expect(digest(result), `${rules.version}:${c.name}`).toBe(legacyDigests[`${rules.version}:${c.name}` as keyof typeof legacyDigests]);
  }
  // Dungeons have no v1 executor: keep its fail-closed contract instead of simulating a v1 party.
  expect(() => DEFAULT_EXECUTORS.v1.simulation!(leaseFor(dungeonFor(RULES_V1), RULES_V1)))
    .toThrow(expect.objectContaining({ code: 'unsupported-rules' }));
});
