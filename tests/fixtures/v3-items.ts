import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { makeFighter } from '../../supabase/functions/_shared/domain/combat.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { slotAt } from '../../supabase/functions/_shared/domain/clock.ts';
import { matchArena } from '../../supabase/functions/_shared/domain/arena.ts';
import { buildBracket, readyBouts } from '../../supabase/functions/_shared/domain/tournament.ts';
import type { TournamentBoutRead } from '../../supabase/functions/_shared/backend/database.ts';
import type { ArenaAssignment, ArenaEntrant } from '../../supabase/functions/_shared/domain/arena.ts';
import type { ArenaSimulationInput } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { DungeonRunInput, DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { ActivitySnapshot, BuildSnapshot, FrozenHealthPotion, JobLease, Rules } from '../../supabase/functions/_shared/domain/types.ts';
import { baseFiveBuild, itemFixture } from './domain.ts';
import { simulationBuild } from '../../scripts/balance/proposal.ts';
import combatGolden from './combat-golden.json' with { type: 'json' };

export const held = (count: number, belowPercent: FrozenHealthPotion['belowPercent'] = 60): FrozenHealthPotion => ({ belowPercent, count });
export const tournamentSlot = slotAt(Date.parse('2026-11-18T18:40:00Z')).index;

export function buildFor(rules: Rules, weaponId = 'sword:1:uncommon', upgrade?: number): BuildSnapshot {
  return { ...baseFiveBuild, rulesVersion: rules.version,
    equipment: { ...baseFiveBuild.equipment, weapon: { ...itemFixture(CATALOG_V1.items[weaponId]), ...(upgrade ? { upgrade } : {}) } } };
}

export function tripFor(rules: Rules, healthPotion?: FrozenHealthPotion): ActivitySnapshot {
  const build = { ...simulationBuild(1), rulesVersion: rules.version, equipment: baseFiveBuild.equipment };
  const derived = deriveStats(build, rules);
  return { activityId: 'items-trip', gladiatorId: 'human', slotIndex: 300, cutoffMs: 300 * rules.clock.slotMs,
    rulesVersion: rules.version, build, derived, choice: { kind: 'expedition', expeditionId: 'woodland' }, scheduleVersion: 1,
    costs: { training: 5, rest: 0, expedition: 10, arena: 25, tournament: 0 }, trainingPoints: 1,
    starting: { stamina: { current: derived.maxStamina, maximum: derived.maxStamina }, level: 3, xp: 0,
      earnedPoints: 22, unspentPoints: 0, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false },
    ...(healthPotion ? { healthPotion } : {}) };
}

export function entrantFor(id: string, rules: Rules, healthPotion?: FrozenHealthPotion): ArenaEntrant {
  return { gladiatorId: id, activityId: `activity-${id}`, seasonId: 'season', league: 'bronze', slotIndex: tournamentSlot,
    rating: 1000, fighter: makeFighter({ ...simulationBuild(5), rulesVersion: rules.version }, 'arena', rules),
    ...(healthPotion ? { healthPotion } : {}) };
}

export function arenaInput(assignment: ArenaAssignment, rules: Rules): ArenaSimulationInput {
  return { kind: 'arena', battleId: assignment.battleId, slotIndex: assignment.slotIndex, rulesVersion: rules.version,
    startsAtMs: assignment.slotIndex * rules.clock.slotMs,
    revealAtMs: assignment.slotIndex * rules.clock.slotMs + rules.arena.revealAfterMs,
    assignment, names: assignment.sides.map(side => side.gladiatorId),
    ...(assignment.round === undefined ? {} : { round: assignment.round }) };
}

export function dungeonFor(rules: Rules, counts: readonly number[] = [2, 1, 0]): DungeonRunInput {
  const seats: DungeonSeat[] = counts.map((count, index) => ({ seat: index as 0 | 1 | 2, kind: 'human',
    gladiatorId: `human-${index}`, activityId: `dungeon-activity-${index}`, name: `Human ${index}`, level: 3,
    build: { ...simulationBuild(3, 'sword', false, 'guardian'), rulesVersion: rules.version }, healthPotion: held(count) }));
  for (const role of ['guard', 'striker'] as const) if (seats.length < 3) seats.push({ seat: seats.length as 1 | 2, kind: 'hireling', role });
  return { kind: 'dungeon', runId: 'items-dungeon', slotIndex: 300, startsAtMs: 300 * rules.clock.slotMs,
    rulesVersion: rules.version, dungeonId: 'wolf-den', seats };
}

export function leaseFor(snapshot: unknown, rules: Rules, seed = 'items-t8'): JobLease {
  return { id: 'job', token: 'fence', kind: 'simulation', activityId: 'activity', gladiatorId: 'human', slotIndex: 300,
    expiresAtMs: 1_000_000, attempt: 1, rulesVersion: rules.version, seed, snapshot: snapshot as JobLease['snapshot'] };
}

/** Retained executor inputs, using Task 7's frozen duel fighters for Arena/tournaments. */
export function legacyCases(rules: Rules) {
  const fixture = combatGolden.battles.find(f => f.input.rulesVersion === rules.version)!;
  const people: ArenaEntrant[] = fixture.input.fighters.map((p, i) => ({ ...entrantFor(p.id, rules), fighter: {
    ...p.snapshot, equipmentSilhouettes: [...p.snapshot.equipmentSilhouettes],
  } as ArenaEntrant['fighter'], activityId: `golden-activity-${i}` }));
  const assignments = [matchArena(people, [], 'legacy-pair')[0], matchArena(people.slice(0, 1), [], 'legacy-pair')[0]];
  const cases: { name: string; snapshot: JobLease['snapshot']; seed: string; read?: TournamentBoutRead }[] = [
    { name: 'expedition', snapshot: tripFor(rules), seed: 'items-t8' },
    ...assignments.map((a, i) => ({ name: i === 0 ? 'arena-human' : 'arena-npc', snapshot: arenaInput(a, rules), seed: fixture.cases[0].seed })),
  ];
  if (rules.version === 'v2') {
    const npc = assignments[1];
    if (npc.kind !== 'npc') throw new Error('Expected an NPC assignment');
    const bot: ArenaAssignment = { ...npc, kind: 'bot', battleId: `${npc.battleId}:bot`,
      opponent: { id: 'legacy-bot', name: 'Legacy Bot', snapshot: npc.opponent.snapshot } };
    cases.push({ name: 'arena-bot', snapshot: arenaInput(bot, rules), seed: fixture.cases[0].seed });
    const dungeon = dungeonFor(rules);
    cases.push({ name: 'dungeon', snapshot: { ...dungeon, seats: dungeon.seats.map(seat => {
      if (seat.kind !== 'human') return seat;
      const { healthPotion: _potion, ...plain } = seat as typeof seat & { healthPotion?: FrozenHealthPotion };
      return plain;
    }) }, seed: 'items-t8' });
  }
  const graph = buildBracket(people, 'legacy-bracket'), bout = readyBouts(graph)[0];
  cases.push({ name: 'tournament', snapshot: { kind: 'tournament-bout', tournamentId: graph.id, boutId: bout.boutId },
    seed: fixture.cases[0].seed, read: { ok: true, graph, names: Object.fromEntries(people.map(p => [p.gladiatorId, p.gladiatorId])) } });
  return cases;
}
