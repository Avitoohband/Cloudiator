import { describe, expect, it } from 'vitest';
import { simulateWallets, medianAffordDay } from '../../scripts/balance/homes-sim.ts';

describe('housing wallet simulation', () => {
  it('leaves an unspent weapon and potion reserve before buying either upgrade', () => {
    const result = simulateWallets(100, [15, 150], 55);
    expect(result).toEqual({
      none: { gold: 265, firstDay: null, secondDay: null },
      first: { gold: 205, firstDay: 1, secondDay: null },
      both: { gold: 55, firstDay: 1, secondDay: 2 },
    });
  });

  it('recognizes immediate affordability while keeping a no-spend wallet intact', () => {
    expect(simulateWallets(210, [0, 6], 0)).toEqual({
      none: { gold: 216, firstDay: null, secondDay: null },
      first: { gold: 156, firstDay: 0, secondDay: null },
      both: { gold: 6, firstDay: 0, secondDay: 0 },
    });
  });

  it('includes right-censored wallets when finding the affordability median', () => {
    expect(medianAffordDay([0, 1, null, null, null])).toBeNull();
    expect(medianAffordDay([0, 1, 2, null, null])).toBe(2);
  });
});
