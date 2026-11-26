import type { Attributes } from '../../supabase/functions/_shared/domain/types.ts';

export const ARENA_UNPRORATED_POINTS = 130;
const prorated = ['strength', 'vitality', 'precision'] as const;

export function prorateArenaAllocation(allocation: Attributes): Attributes {
  const assigned = Object.values(allocation).reduce((sum, value) => sum + value, 0);
  if (assigned <= ARENA_UNPRORATED_POINTS) return allocation;

  const projected = { ...allocation };
  // Round the shared total once. Rounding each attribute independently can remove points when Training adds one.
  let numeratorTotal = 0;
  let floorTotal = 0;
  const shares = prorated.map(attribute => {
    const numerator = allocation[attribute] * ARENA_UNPRORATED_POINTS;
    const whole = Math.floor(numerator / assigned);
    projected[attribute] = whole;
    numeratorTotal += numerator;
    floorTotal += whole;
    return { attribute, remainder: numerator % assigned };
  });
  const available = Math.floor(numeratorTotal / assigned) - floorTotal;
  shares.sort((left, right) => right.remainder - left.remainder);
  for (const { attribute } of shares.slice(0, available)) {
    projected[attribute] += 1;
  }
  return projected;
}
