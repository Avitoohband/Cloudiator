import type { Arrangement } from './raids-sim.ts';

export type PartyBossTuning = Readonly<{ hpBasisPoints: number; damageBasisPoints: number }>;
export type PartyFit = Readonly<{
  tuning: PartyBossTuning;
  cohorts: readonly { clearRate: number; band: readonly [number, number]; timeouts: number; maxBossHit: number }[];
}>;

export function calibratePartyBoss(fixture: Arrangement, tuning: PartyBossTuning): Arrangement {
  const { hpBasisPoints, damageBasisPoints } = tuning;
  if (fixture.party.length < 2 || [hpBasisPoints, damageBasisPoints].some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError('Invalid party boss tuning');
  }
  const boss = fixture.enemies.at(-1)![0];
  const roundScale = (value: number, basisPoints: number) => Math.round(value * basisPoints / 10_000);
  const damage = roundScale(boss.snapshot.baseDamage, damageBasisPoints);
  const snapshot = { ...boss.snapshot, maxHealth: roundScale(boss.snapshot.maxHealth, hpBasisPoints), baseDamage: damage, weaponDamage: damage };
  return { ...fixture, enemies: [...fixture.enemies.slice(0, -1), [{ ...boss, snapshot }]] };
}

export function rankedPartyFits(fits: readonly PartyFit[]): PartyFit[] {
  const distanceOutside = ({ clearRate, band }: PartyFit['cohorts'][number]) => Math.max(0, band[0] - clearRate, clearRate - band[1]);
  const score = ({ cohorts, tuning }: PartyFit) => [
    Math.max(...cohorts.map(distanceOutside)),
    cohorts.reduce((sum, { clearRate, band }) => sum + (clearRate - (band[0] + band[1]) / 2) ** 2, 0),
    Math.abs(tuning.hpBasisPoints - 10_000) + Math.abs(tuning.damageBasisPoints - 10_000),
  ];
  return fits.filter(({ cohorts }) => cohorts.every(row => row.timeouts === 0 && row.maxBossHit <= .30)).sort((a, b) => {
    const left = score(a), right = score(b);
    return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
  });
}
