import { describe, expect, it } from 'vitest';
import { arrangement, cells } from '../../scripts/balance/raids-sim.ts';
import { calibratePartyBoss, rankedPartyFits, type PartyFit } from '../../scripts/balance/raids-party-tuning.ts';

describe('raid party balance protocol', () => {
  it('scales only the final boss and keeps its original fixture immutable', () => {
    const original = arrangement(cells.find(row => row.code === 'aerie-challenge-entry')!);
    const result = calibratePartyBoss(original, { hpBasisPoints: 12_500, damageBasisPoints: 9_000 });
    expect(result.enemies.slice(0, -1)).toEqual(original.enemies.slice(0, -1));
    expect(result.party).toBe(original.party);
    const boss = original.enemies.at(-1)![0].snapshot;
    expect(result.enemies.at(-1)![0].snapshot).toMatchObject({ maxHealth: Math.round(boss.maxHealth * 1.25),
      baseDamage: Math.round(boss.baseDamage * .9), weaponDamage: Math.round(boss.weaponDamage * .9), armor: boss.armor });
    expect(original.enemies.at(-1)![0].snapshot).toBe(boss);
  });

  it('fits Standard and Challenge together before weighting their distances from target centers', () => {
    const data = (standard: number, challenge: number, damageBasisPoints: number, maxBossHit = .24): PartyFit => ({
      tuning: { hpBasisPoints: 10_000, damageBasisPoints }, cohorts: [
        { clearRate: standard, band: [.30, .45], timeouts: 0, maxBossHit },
        { clearRate: challenge, band: [.20, .35], timeouts: 0, maxBossHit },
      ],
    });
    const second = data(.32, .30, 10_000);
    const preferred = data(.38, .27, 11_000);
    const unsafe = data(.375, .275, 12_000, .31);
    const emptyChallenge = data(.38, .18, 15_000);
    expect(rankedPartyFits([emptyChallenge, unsafe, second, preferred])).toEqual([preferred, second, emptyChallenge]);
  });
});
