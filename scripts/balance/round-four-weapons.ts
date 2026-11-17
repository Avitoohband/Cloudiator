import type { Tier, Weapon, WeaponStats } from './proposal.ts';
// Offline Arena-only calibration, retained separately from live rules and catalog.
export const ROUND4_RENOWN_HIT_BONUS = .0125;
export const ROUND4_ARENA_RESOURCES = { healthBase: 123, healthPerVitality: 3.25 };
export const ROUND4_WEAPONS: Record<Weapon, Record<Tier, WeaponStats>> = {
    sword: { 1: { damage: 6, intervalMs: 1025, armor: 5 }, 5: { damage: 9, intervalMs: 950, armor: 5 }, 10: { damage: 13, intervalMs: 1000, armor: 7.5 } },
    axe: { 1: { damage: 12, intervalMs: 1550, armor: 5 }, 5: { damage: 18, intervalMs: 1550, armor: 5 }, 10: { damage: 20, intervalMs: 1450, armor: 9.5 } },
    spear: { 1: { damage: 8, intervalMs: 1300, armor: 12, hitBonus: .0005 }, 5: { damage: 16, intervalMs: 1250, armor: 6, hitBonus: .0005 }, 10: { damage: 24, intervalMs: 1475, armor: 13.5, hitBonus: .0005 } },
    bow: { 1: { damage: 6, intervalMs: 1000, armor: 8, hitBonus: .004 }, 5: { damage: 13, intervalMs: 1075, armor: 6, hitBonus: .004 }, 10: { damage: 13, intervalMs: 975, armor: 13.5, hitBonus: .004 } },
};
export function attackRetention(candidate: readonly [
    number,
    number
], today: readonly [
    number,
    number
]): [
    number,
    number
] {
    if (today.some(value => !Number.isFinite(value) || value <= 0))
        throw new RangeError('Attack baselines must be positive');
    return [candidate[0] / today[0], candidate[1] / today[1]];
}
