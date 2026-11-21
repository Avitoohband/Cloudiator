import type { Measurement } from './proposal.ts';
import { wilson } from './sims.ts';

export type SwingInput = Pick<Measurement, 'id' | 'fights' | 'attackTotals' | 'opponentAttackTotals' | 'attackCountSquares'>;

/** Mean counts are not Bernoulli outcomes. Use CLT component intervals and a conservative ratio envelope. */
export function swingComparison(today: SwingInput, proposed: SwingInput, z = 2.25) {
  if (!Number.isFinite(z) || z <= 0) throw new RangeError('Use a positive finite confidence multiplier');
  if (today.id !== proposed.id || today.fights !== proposed.fights || today.fights < 2) throw new RangeError('Compare matching fight samples');
  const n = today.fights;
  return ([0, 1] as const).map(side => {
    const oldTotal = side === 0 ? today.attackTotals.attacks : today.opponentAttackTotals.attacks;
    const newTotal = side === 0 ? proposed.attackTotals.attacks : proposed.opponentAttackTotals.attacks;
    const oldMean = oldTotal / n, newMean = newTotal / n;
    if (!(oldMean > 0)) throw new RangeError('Positive attack baseline required');
    const oldSe = Math.sqrt(Math.max(0, today.attackCountSquares[side] - n * oldMean ** 2) / (n - 1) / n);
    const newSe = Math.sqrt(Math.max(0, proposed.attackCountSquares[side] - n * newMean ** 2) / (n - 1) / n);
    // z=2.25 for each component gives a nominal >=95% joint envelope by Bonferroni, under the CLT approximation.
    if (oldMean - z * oldSe <= 0) throw new RangeError('Too little information for a finite attack ratio interval');
    const low95 = Math.max(0, newMean - z * newSe) / (oldMean + z * oldSe);
    const high95 = (newMean + z * newSe) / (oldMean - z * oldSe);
    return { side, todayMean: oldMean, proposedMean: newMean, ratio: newMean / oldMean, low95, high95,
      inside: newMean / oldMean >= 0.75 };
  });
}

export function medianEnvelope(rows: readonly { wins: number; fights: number; winRate: number }[]) {
  if (rows.length === 0 || rows.length > 729) throw new RangeError('Use one to 729 measured cells');
  const median = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b), middle = Math.floor(values.length / 2);
    return values.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  // Two-sided normal tail outside z=4 is <0.000064. Bonferroni over <=729 component Wilson intervals exceeds 95%.
  const bounds = rows.map(row => wilson(row.wins, row.fights, 4));
  return { count: rows.length, median: median(rows.map(row => row.winRate)),
    minimum: Math.min(...rows.map(row => row.winRate)), maximum: Math.max(...rows.map(row => row.winRate)),
    low95: median(bounds.map(bound => bound[0])), high95: median(bounds.map(bound => bound[1])) };
}
