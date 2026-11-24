import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadTargets, verifyDuel, verifyExpedition, verifyDungeon, sourceHashes, rebuildFighter, outcomeDifference,
  informationalRows, verifyDemotion, proposalChanceControl, duelClassification, buildAt, diagnosticExpeditionLogs } from '../../scripts/balance/verify-v3.ts';
import { attackHitProbability, criticalProbability, criticalMultiplier, makeFighter, roundedDamage, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import * as combat from '../../supabase/functions/_shared/domain/combat.ts';
import * as random from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { tripFor } from '../fixtures/v3-items.ts';

const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
const targets = loadTargets(proposal);

it('builds each proposal row from shipped code with the proposal seed', () => {
  expect(sourceHashes()['scripts/balance/verify-v3.ts']).toMatch(/^[a-f0-9]{64}$/);
  const duel = targets.duels.find(row => row.section === 'arenaMatrix')!;
  const expedition = targets.expeditions[0];
  const dungeon = targets.dungeons[0];
  expect(verifyDuel(duel).outcomes).toBe(duel.outcomes);
  expect(verifyExpedition(expedition).outcomes).toBe(expedition.outcomes);
  expect(verifyDungeon(dungeon).outcomes).toBe(dungeon.outcomes);
}, 120_000);

it('selects the complete final combat grid and Round 10 dungeon cells', () => {
  expect(targets.duels).toHaveLength(891);
  expect(targets.expeditions).toHaveLength(48);
  expect(targets.dungeons).toHaveLength(729);
  expect(targets.dungeons.every(row => row.round === 'Round 10')).toBe(true);
  for (const result of proposal.round10.results) {
    const selected = targets.dungeons.filter(row => row.id === result.dungeon);
    expect(selected.map(row => row.outcomes)).toEqual(result.proposed.map((row: { outcomes: string }) => row.outcomes));
  }
});

it('rebuilds neutral fighters with null class and v3 Arena stats', () => {
  for (const row of targets.duels.filter(row => row.section === 'renown')) {
    const rebuilt = rebuildFighter(row.subject, 'arena');
    expect(rebuilt).toEqual({ ...row.subject, rulesVersion: 'v3', arenaHitBonus: row.subject.arenaHitBonus ?? 0 });
    expect(rebuilt.classId).toBeNull();
  }
});

it('detects different seeded outcomes even when win totals agree', () => {
  const difference = outcomeDifference('1010', '0101');
  expect(difference.expected.wins).toBe(difference.actual.wins);
  expect(difference.differentSamples).toBe(4);
  expect(difference.firstDifferentSample).toBe(0);
  expect(difference.expected.sha256).not.toBe(difference.actual.sha256);
});

it('preserves the real engine for neutral expedition diagnostics', () => {
  const row = targets.expeditions.find(row => row.classId === null && row.id === 'mountain')!;
  const actual = verifyExpedition({ ...row, fights: 40 });
  expect(actual.outcomes).toBe(row.outcomes.slice(0, 40));
  expect(actual.timeouts).toBe(0);
});

it.each([
  { id: 'woodland', level: 1 },
  { id: 'outpost', level: 5 },
  { id: 'mountain', level: 10 },
] as const)('matches the shipped expedition planner on $id using diagnostic orchestration', ({ id, level }) => {
  // Keeping the start gear gives the Mountain sample both a first-encounter loss and later losses.
  const build = { ...buildAt(level, 'guardian', 'spear'), equipment: buildAt(1, 'guardian', 'spear').equipment };
  const player = makeFighter(build, 'expedition', RULES_V3);
  const base = tripFor(RULES_V3);
  const snapshot = { ...base, gladiatorId: 'subject', build, derived: deriveStats(build, RULES_V3),
    choice: { kind: 'expedition' as const, expeditionId: id }, starting: { ...base.starting, level } };
  const seeds = Array.from({ length: 4 }, (_, index) => `verify-parity-${id}-${index}`);
  const summarize = (trips: { success: boolean; wins: boolean[] }[]) => ({
    outcomes: trips.map(trip => trip.success ? '1' : '0').join(''),
    encountersReached: [0, 1, 2].map(index => trips.filter(trip => index < trip.wins.length).length),
    encounterWins: [0, 1, 2].map(index => trips.filter(trip => trip.wins[index]).length),
  });

  // Record inputs while running real combat. A changed template or recovery can leave the winners unchanged.
  const simulate = vi.spyOn(combat, 'simulateBattle');
  const encounterInputs = () => simulate.mock.calls.map(([{ fighters }, seed]) => ({
    seed, playerStartingHp: fighters[0].startingHealth, enemy: fighters[1].snapshot,
  }));
  try {
    const diagnostic = seeds.map(seed => diagnosticExpeditionLogs(id, player, seed));
    const diagnosticInputs = encounterInputs();
    expect(diagnosticInputs).toHaveLength(diagnostic.flat().length);
    simulate.mockClear();
    const shipped = seeds.map(seed => planExpedition(snapshot, seed, RULES_V3));

    const actual = summarize(diagnostic.map(logs => {
      const wins = logs.map(log => log.winnerId === snapshot.gladiatorId);
      return { success: wins.length === 3 && wins.every(Boolean), wins };
    }));
    expect(actual).toEqual(summarize(shipped.map(plan => ({ success: plan.success, wins: plan.encounters.map(encounter => encounter.success) }))));
    expect(diagnosticInputs).toEqual(encounterInputs());
    if (id === 'mountain') {
      expect(actual.encountersReached).toEqual([4, 3, 0]);
    }
  } finally {
    simulate.mockRestore();
  }
});

it('uses the shipped potion and forge hooks without an acceptance band', () => {
  const row = targets.duels.find(row => row.section === 'evenings' && row.level === 10)!;
  const [baseline, potion, forge] = informationalRows(row, 40);
  expect(baseline.outcomes).toBe(row.outcomes.slice(0, 40));
  expect(potion.potionsCarried).toBe(1);
  expect(potion.potionsUsed).toBeGreaterThan(0);
  expect(potion.potionsUsed).toBeLessThanOrEqual(40);
  expect(forge.upgrade).toBe(3);
  expect(forge.weaponDamage).toBeGreaterThan(baseline.weaponDamage);
  expect([baseline, potion, forge].every(info => !Object.hasOwn(info, 'band'))).toBe(true);
});

it('reproduces the selected 60-bout demotion policy with the proposal seeds', () => {
  const row = proposal.demotion.find((row: { humanBouts: number }) => row.humanBouts === 60);
  const actual = verifyDemotion({ ...row, seasons: 40 });
  expect(actual.weakOutcomes).toBe(row.weakOutcomes.slice(0, 40));
  expect(actual.peerOutcomes).toBe(row.peerOutcomes.slice(0, 40));
  expect(actual.protectedDemoted).toBe(0);
});

it('hashes both input records, the verifier and every shipped combat dependency', () => {
  const hashes = sourceHashes();
  for (const path of ['docs/balance/2026-11-16-2.0-proposal.json', 'docs/balance/2026-11-17-round-8.json',
    'scripts/balance/verify-v3.ts', 'supabase/functions/_shared/domain/rules-v3.ts',
    'supabase/functions/_shared/domain/combat.ts', 'supabase/functions/_shared/domain/party-combat.ts',
    'supabase/functions/_shared/domain/potions.ts', 'supabase/functions/_shared/domain/forge.ts']) {
    expect(hashes[path]).toMatch(/^[a-f0-9]{64}$/);
  }
});

it.each(targets.duels.filter(row => row.id.startsWith('chance-')
  && row.control.criticalPrecision !== row.subject.attributes.precision))('applies only the proposal critical-chance control for $id', row => {
  const actual = verifyDuel(row);
  expect(actual.outcomes).toBe(row.outcomes);
  expect(actual.attackTotals).toEqual(row.attackTotals);
  expect(actual.opponentAttackTotals).toEqual(row.opponentAttackTotals);
  expect(actual.totalDurationMs).toBe(row.totalDurationMs);
}, 30_000);

it('reproduces the proposal B30 alternative without changing the shipped 60-bout rule', () => {
  const row = proposal.demotion.find((row: { humanBouts: number }) => row.humanBouts === 30);
  const actual = verifyDemotion(row);
  expect(actual.weakOutcomes).toBe(row.weakOutcomes);
  expect(actual.peerOutcomes).toBe(row.peerOutcomes);
  expect(actual.meanDemoted).toBe(row.meanDemoted);
  expect(actual.protectedDemoted).toBe(0);
  expect(RULES_V3.leagueDemotion.minimumBouts).toBe(60);
}, 30_000);

it('changes only critical chance while retaining both Balanced fighters and critical damage', () => {
  const row = targets.duels.find(row => row.id === 'chance-L1-P40')!;
  const subject = rebuildFighter(row.subject, row.context), opponent = rebuildFighter(row.opponent, row.context);
  const controlled = proposalChanceControl(subject, opponent, 47);
  const { criticalChance, ...snapshot } = controlled.subject;
  expect(criticalChance).toBeCloseTo(.0905, 12);
  expect(snapshot).toEqual(subject);
  expect(attackHitProbability(controlled.subject, controlled.opponent, controlled.rules)).toBe(attackHitProbability(subject, opponent, RULES_V3));
  expect(criticalMultiplier(controlled.subject.attributes.precision, controlled.rules)).toBe(1.57);
  expect(roundedDamage(controlled.subject, controlled.opponent, controlled.rules, true)).toBe(roundedDamage(subject, opponent, RULES_V3, true));
  expect(roundedDamage(controlled.subject, controlled.opponent, controlled.rules, false)).toBe(roundedDamage(subject, opponent, RULES_V3, false));
  // Alternate sides, as the real engine does; an opponent must never inherit the subject's control.
  expect(criticalProbability(controlled.subject.attributes.precision, controlled.rules)).toBeCloseTo(.0905, 12);
  expect(criticalProbability(controlled.opponent.attributes.precision, controlled.rules)).toBeCloseTo(.0305, 12);
  expect(criticalProbability(controlled.subject.attributes.precision, controlled.rules)).toBeCloseTo(.0905, 12);
  expect(criticalProbability(7, RULES_V3)).toBeCloseTo(.0305, 12);
});

it.each(['subject first', 'opponent first'])('uses each exact critical chance in the shipped engine (%s)', order => {
  const row = targets.duels.find(row => row.id === 'chance-L1-P40')!;
  const subject = rebuildFighter(row.subject, row.context), opponent = rebuildFighter(row.opponent, row.context);
  const precisionOverride = 47;
  const controlled = proposalChanceControl(subject, opponent, precisionOverride);
  const chances = {
    subject: criticalProbability(precisionOverride, RULES_V3),
    opponent: criticalProbability(opponent.attributes.precision, RULES_V3),
  };

  // Both sides attack in each of two groups so the same checks cover both participant orders.
  const attackIntervalMs = Math.max(subject.attackIntervalMs, opponent.attackIntervalMs);
  const inOrder = [
    { id: 'subject', gladiatorId: 'subject', name: 'Subject', snapshot: { ...controlled.subject, attackIntervalMs } },
    { id: 'opponent', gladiatorId: 'opponent', name: 'Opponent', snapshot: { ...controlled.opponent, attackIntervalMs } },
  ] as const;
  const fighters = order === 'subject first' ? inOrder : [inOrder[1], inOrder[0]] as const;
  const rules = controlled.rules;
  rules.combat.maximumDurationMs = 2 * attackIntervalMs;

  // Each hit roll is zero. The critical rolls are the preceding float, then the exact threshold.
  const thresholds = fighters.map(fighter => chances[fighter.id]);
  const rolls = [
    ...thresholds.flatMap(chance => [0, chance - Number.EPSILON * chance / 2]),
    ...thresholds.flatMap(chance => [0, chance]),
  ];
  const seeded = vi.spyOn(random, 'seededRandom').mockReturnValue(() => rolls.shift() ?? 0);
  try {
    const log = simulateBattle({ battleId: row.id, rulesVersion: 'v3', rules, fighters }, 'critical-chance-boundary');
    const attacks = log.events.filter(event => event.kind === 'attack');
    expect(attacks.map(({ attackerId, hit, critical }) => ({ attackerId, hit, critical }))).toEqual([
      ...fighters.map(fighter => ({ attackerId: fighter.id, hit: true, critical: true })),
      ...fighters.map(fighter => ({ attackerId: fighter.id, hit: true, critical: false })),
    ]);
  } finally {
    seeded.mockRestore();
  }
});

it('labels the whole chance-only control family separately from shipped-rule fights', () => {
  const diagnostics = targets.duels.filter(row => duelClassification(row) === 'diagnostic (proposal construction)');
  expect(diagnostics).toHaveLength(12); // Includes the three zero-extra control anchors.
  expect(diagnostics.every(row => row.id.startsWith('chance-'))).toBe(true);
  expect(duelClassification(targets.duels.find(row => row.section === 'arenaMatrix')!)).toBe('shipped-rule');
  const alternative = proposal.demotion.find((row: { humanBouts: number }) => row.humanBouts === 30);
  expect(verifyDemotion({ ...alternative, seasons: 1 }).classification).toBe('diagnostic (proposal construction)');
});
