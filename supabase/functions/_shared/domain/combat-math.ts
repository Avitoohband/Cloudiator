/** Engine-free exact arithmetic shared by retained combat and potion preparation. */
export type Fraction = { numerator: bigint; denominator: bigint };

/** Exact decimal factors prevent e.g. 50 × 1.15 rounding 57.499999… down. */
export function decimal(value: number): Fraction {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) throw new RangeError('Invalid combat coefficient');
  const [significand, exponent = '0'] = value.toString().split('e');
  const decimalPlaces = significand.split('.')[1]?.length ?? 0;
  const scale = decimalPlaces - Number(exponent);
  const numerator = BigInt(significand.replace('.', ''));
  return scale >= 0 ? { numerator, denominator: 10n ** BigInt(scale) }
    : { numerator: numerator * 10n ** BigInt(-scale), denominator: 1n };
}
export function multiply(a: Fraction, b: Fraction): Fraction {
  return { numerator: a.numerator * b.numerator, denominator: a.denominator * b.denominator };
}
export const fractionValue = (fraction: Fraction) => Number(fraction.numerator) / Number(fraction.denominator);
