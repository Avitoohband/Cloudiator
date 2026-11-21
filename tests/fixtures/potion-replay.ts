import type { BattleAction, BattleLog, BattlePotion, PartyBattleLog, RevealedCombatant } from '@contracts/events';

const fighter = (id: string, name: string, maxHealth: number, classId: RevealedCombatant['classId']): RevealedCombatant => ({
  id, gladiatorId: id, name, classId, stance: 'balanced',
  attributes: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 },
  maxHealth, initialHealth: maxHealth, armor: 0, weaponDamage: 12, attackIntervalMs: 3_000,
  efficiencyBasisPoints: 10_000, equipmentSilhouettes: ['sword:1:common'],
});
const hit = (sequence: number, elapsedMs: number, attackerId: string, defenderId: string,
  healthBefore: number, healthAfter: number): BattleAction => ({
  kind: 'attack', sequence, elapsedMs, attackerId, defenderId, healthBefore, healthAfter, damage: healthBefore - healthAfter,
  hit: true, critical: false, defend: false, evade: false,
});

export const POTION_DRINK: BattlePotion = {
  kind: 'potion', sequence: 3, elapsedMs: 9_060, drinkerId: 'aster', belowPercent: 60, healthBefore: 74, healthAfter: 128,
};
/** The approved drink: Aster (134 maximum) falls from 86 to 74, then drinks to 128 at 9.06 s. */
export const POTION_REPLAY: BattleLog = {
  battleId: 'health-potion-bout', rulesVersion: 'v3',
  participants: [fighter('aster', 'Aster', 134, 'guardian'), fighter('varro', 'Varro', 130, 'berserker')],
  events: [hit(0, 3_000, 'varro', 'aster', 134, 86), hit(1, 6_000, 'aster', 'varro', 130, 67),
    hit(2, 9_060, 'varro', 'aster', 86, 74), POTION_DRINK, hit(4, 17_000, 'aster', 'varro', 67, 0),
    { kind: 'victory', sequence: 5, elapsedMs: 17_000, winnerId: 'aster', loserId: 'varro', reason: 'defeat' }],
  durationMs: 17_000, winnerId: 'aster', victoryReason: 'defeat', finalHp: [128, 0], tieBreakReason: null,
};

/** A hurt party member can finish above its encounter's initial health, but never above its maximum. */
export const POTION_PARTY_REPLAY: PartyBattleLog = {
  battleId: 'dungeon:301:wolf-den:1:fight:1', rulesVersion: 'v3',
  participants: [
    { ...POTION_REPLAY.participants[0], initialHealth: 86, side: 0, role: 'gladiator', seat: 0 },
    { ...POTION_REPLAY.participants[1], gladiatorId: null, side: 1, role: 'major', seat: null },
  ],
  events: [...POTION_REPLAY.events.slice(1, -1).map((event, sequence) => event.kind === 'attack'
    ? { ...event, sequence, sweep: false } : { ...POTION_DRINK, sequence }),
    { kind: 'victory', sequence: 4, elapsedMs: 17_000, winnerSide: 0, reason: 'defeat' }],
  durationMs: 17_000, winnerSide: 0, victoryReason: 'defeat', finalHp: [128, 0], tieBreakReason: null,
};
