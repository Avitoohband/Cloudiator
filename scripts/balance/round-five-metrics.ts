import { swingComparison, type SwingInput } from './round-four-metrics.ts';

/** Nominal simultaneous 95% CLT envelope for a selected minimum over <=1,080 sides. */
export function minimumSwingRetention(rows: readonly { today: SwingInput; proposed: SwingInput }[]) {
  if (rows.length === 0 || rows.length > 540) throw new RangeError('Use one to 540 two-fighter matchups');
  // Two-sided normal tail at z4.25 is about0.0000214. Bonferroni over <=2,160 component means is <0.05.
  const z = 4.25;
  const sides = rows.flatMap(({ today, proposed }) => swingComparison(today, proposed, z).map(row => ({ ...row, id: today.id })));
  const worst = [...sides].sort((a, b) => a.ratio - b.ratio || a.id.localeCompare(b.id) || a.side - b.side)[0];
  return { estimate: worst.ratio, low95: Math.min(...sides.map(row => row.low95)), high95: Math.min(...sides.map(row => row.high95)),
    sides: sides.length, z, worst: { id: worst.id, side: worst.side }, pointAtLeast78: worst.ratio >= .78,
    confidenceAtLeast75: Math.min(...sides.map(row => row.low95)) >= .75 };
}
