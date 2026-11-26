import type { Attributes } from './types.ts';

const arenaAttributes = ['strength', 'vitality', 'precision'] as const;

/** Keep the fractional pool intact across the 130-point boundary, with stable Strength/Vitality/Precision ties. */
export function prorateArenaAllocation(allocation: Attributes, unprorated: number): Attributes {
  const assigned = Object.values(allocation).reduce((total, value) => total + value, 0);
  if (assigned <= unprorated) return allocation;
  const projected = { ...allocation };
  let numeratorTotal = 0;
  let floorTotal = 0;
  const shares = arenaAttributes.map(attribute => {
    const numerator = allocation[attribute] * unprorated;
    const whole = Math.floor(numerator / assigned);
    projected[attribute] = whole;
    numeratorTotal += numerator;
    floorTotal += whole;
    return { attribute, remainder: numerator % assigned };
  });
  shares.sort((left, right) => right.remainder - left.remainder);
  for (const { attribute } of shares.slice(0, Math.floor(numeratorTotal / assigned) - floorTotal)) projected[attribute]++;
  return projected;
}
