// Minimal round-5 pacing search: change only the level-5 Axe; keep round-4 rules elsewhere.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { PROPOSED, PARTY_CLASSES, policyFor, simulationFighter, weaponMatchup, measureDuel, type Candidate, type Measurement, type Weapon } from './proposal.ts';
import { classMatrix, withWeapon } from './round-two.ts';
import { expectedDuel } from './round-four-duel-expectation.ts';
import { swingComparison } from './round-four-metrics.ts';

const baselinePath = 'docs/balance/2026-11-16-2.0-proposal.json';
const paths = [baselinePath, 'scripts/balance/round5-tune-weapons.ts', 'scripts/balance/proposal.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/round-four-weapons.ts', 'scripts/balance/round-four-duel-expectation.ts', 'scripts/balance/round-four-metrics.ts', 'scripts/balance/round-two.ts'];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as { arenaMatrix: (Measurement & { weapon: Weapon; opponentWeapon: Weapon; stance: string })[] };
const today = new Map(baseline.arenaMatrix.filter(row => row.candidate === 'today').map(row => [row.id, row]));
const screened: { damage: number; intervalMs: number; armor: number; hitBonus: number; failed: number; minRetention: number; score: number }[] = [];
for (const damage of [14, 15, 16, 17, 18, 19, 20]) for (const intervalMs of [1200, 1250, 1300, 1350, 1375, 1400, 1425, 1450, 1475, 1500, 1525, 1550, 1600])
  for (const armor of [4.5, 4.75, 5, 5.125, 5.25, 5.5, 6]) for (const hitBonus of [0, .005, .01, .02]) {
  const candidate = withWeapon(PROPOSED, 'axe', 5, damage, intervalMs);
  candidate.arenaWeapons.axe![5] = { ...candidate.arenaWeapons.axe![5], armor, hitBonus };
  let failed = 0, minRetention = Infinity;
  for (const stance of ['balanced', 'offensive'] as const) for (const other of ['sword', 'spear', 'bow', 'axe'] as const) {
    for (const leftClass of PARTY_CLASSES) for (const rightClass of PARTY_CLASSES) {
      const left = simulationFighter(5, candidate, { weapon: 'axe', classId: leftClass, stance });
      const right = simulationFighter(5, candidate, { weapon: other, classId: rightClass, stance });
      const result = expectedDuel([left, right], policyFor(candidate));
      const id = `axe-${leftClass}-vs-${other}-${rightClass}-L5-${stance}`, old = today.get(id)!;
      const ratio = Math.min(result.attacks[0] / (old.attackTotals.attacks / 2000), result.attacks[1] / (old.opponentAttackTotals.attacks / 2000));
      minRetention = Math.min(minRetention, ratio);
      if (ratio < .79) failed++;
      if (other !== 'axe' && (result.winRate < (other === 'sword' ? .455 : .405) || result.winRate > (other === 'sword' ? .545 : .595))) failed++;
    }
  }
  screened.push({ damage, intervalMs, armor, hitBonus, failed, minRetention, score: failed * 100 + Math.abs(damage - 18) + Math.abs(intervalMs - 1550) / 250 + Math.abs(armor - 5) + hitBonus * 100 });
}
screened.sort((a, b) => a.score - b.score);
console.log('screened', JSON.stringify(screened.slice(0, 12)));
const results = [];
for (const choice of screened.slice(0, 10)) {
  const candidate: Candidate = withWeapon(PROPOSED, 'axe', 5, choice.damage, choice.intervalMs);
  candidate.arenaWeapons.axe![5] = { ...candidate.arenaWeapons.axe![5], armor: choice.armor, hitBonus: choice.hitBonus };
  const rows = (['balanced', 'offensive'] as const).flatMap(stance => (['sword', 'spear', 'bow', 'axe'] as const).flatMap(other =>
    classMatrix(5, 'axe', other, candidate, 2000, stance)));
  const swings = rows.flatMap(row => swingComparison(today.get(row.id)!, row).map(result => ({ id: row.id, ...result })));
  const failures = rows.filter(row => row.opponentWeapon !== 'axe' && (row.winRate < (row.opponentWeapon === 'sword' ? .45 : .4)
    || row.winRate > (row.opponentWeapon === 'sword' ? .55 : .6)));
  const renown = weaponMatchup(5, 'axe', candidate, 2000, true, 'confirm-renown');
  const renownClasses = PARTY_CLASSES.map(classId => measureDuel(`renown-axe-${classId}-L5`, 5, candidate,
    simulationFighter(5, candidate, { weapon: 'axe', classId, renown: true }), simulationFighter(5, candidate, { weapon: 'axe', classId }), 2000, 'confirm-renown-class'));
  const passing = failures.length === 0 && swings.every(row => row.low95 >= .75 && row.ratio >= .78)
    && renown.winRate >= .52 && renown.winRate <= .56 && renownClasses.every(row => row.winRate >= .5);
  results.push({ choice, passing, failures: failures.map(row => ({ id: row.id, winRate: row.winRate })),
    minRetention: Math.min(...swings.map(row => row.ratio)), minLow95: Math.min(...swings.map(row => row.low95)), rows, swings, renown, renownClasses });
  console.log('sampled', JSON.stringify({ choice, passing, failures: failures.map(row => ({ id: row.id, rate: row.winRate })),
    minRetention: Math.min(...swings.map(row => row.ratio)), minLow95: Math.min(...swings.map(row => row.low95)), renown: renown.winRate }));
  if (passing) break;
}
for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
writeFileSync('.superpowers/balance-round5-weapons-2000.json', JSON.stringify({ sourceHashes, screened, results }, null, 2));
