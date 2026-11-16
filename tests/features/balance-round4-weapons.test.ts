import { describe, expect, it } from 'vitest';
import { attackRetention, ROUND4_WEAPONS } from '../../scripts/balance/round-four-weapons.ts';
describe('round-four Arena calibration', () => {
    it('reports each fighter’s own attack retention and rejects empty baselines', () => {
        expect(attackRetention([80, 60], [100, 80])).toEqual([0.8, 0.75]);
        expect(() => attackRetention([1, 1], [0, 2])).toThrow(RangeError);
    });
    it('defines distinct whole-damage Arena profiles on 25 ms steps', () => {
        for (const tier of [1, 5, 10] as const) {
            const profiles = Object.values(ROUND4_WEAPONS).map(weapon => weapon[tier]);
            expect(new Set(profiles.map(profile => JSON.stringify(profile))).size).toBe(4);
            for (const profile of profiles) {
                expect(Number.isInteger(profile.damage)).toBe(true);
                expect(profile.intervalMs % 25).toBe(0);
            }
        }
    });
});
it('adds the selected renown hit bonus on top of common weapon accuracy only in Arena', async () => {
    const { ROUND4_ARENA_RESOURCES, ROUND4_RENOWN_HIT_BONUS } = await import('../../scripts/balance/round-four-weapons.ts');
    const { PROPOSED, simulationFighter } = await import('../../scripts/balance/proposal.ts');
    const candidate = { ...PROPOSED, arenaWeapons: ROUND4_WEAPONS, arenaResources: ROUND4_ARENA_RESOURCES, renownHitBonus: ROUND4_RENOWN_HIT_BONUS };
    const common = simulationFighter(5, candidate, { weapon: 'bow' });
    const renown = simulationFighter(5, candidate, { weapon: 'bow', renown: true });
    expect(ROUND4_RENOWN_HIT_BONUS).toBe(.0125);
    expect(renown.arenaHitBonus! - common.arenaHitBonus!).toBeCloseTo(.0125);
    expect(renown.attributes.precision).toBe(common.attributes.precision);
    expect(simulationFighter(5, candidate, { weapon: 'bow', context: 'expedition' }).arenaHitBonus).toBeUndefined();
});
