import type { BattleAction } from '../contracts/events.ts';
import { criticalMultiplier, roundedDamage } from './combat.ts';
import { decimal, multiply, type Fraction } from './combat-math.ts';
import type { ElementAttack, ElementProfile } from './pve-profile.ts';
import type { FighterSnapshot, Rules } from './types.ts';

const BASIS = 10_000;
const points = (bp: number): Fraction => ({ numerator: BigInt(bp), denominator: BigInt(BASIS) });
const plus = (left: Fraction, right: Fraction): Fraction => ({
  numerator: left.numerator * right.denominator + right.numerator * left.denominator,
  denominator: left.denominator * right.denominator,
});
const round = ({ numerator, denominator }: Fraction): number => Number((2n * numerator + denominator) / (2n * denominator));

type HitModifiers = Readonly<{ factor: number; attack?: ElementAttack; defender?: ElementProfile;
  protectionBasisPoints?: number; major: boolean }>;

export function pveHit(attacker: FighterSnapshot, defender: FighterSnapshot, rules: Rules, critical: boolean,
  modifiers: HitModifiers): { damage: number; prevented: number; elemental?: BattleAction['elemental'] } {
  const { factor, attack, defender: elements, protectionBasisPoints = 0, major } = modifiers;
  const upper = major ? Number(BigInt(defender.maxHealth) * 30n / 100n) : Number.MAX_SAFE_INTEGER;
  if (!attack && protectionBasisPoints === 0) {
    return { damage: Math.min(upper, roundedDamage(attacker, defender, rules, critical, factor)), prevented: 0 };
  }
  const armor = multiply(decimal(rules.combat.armorReductionPerPoint), decimal(defender.armor));
  const cap = decimal(rules.combat.maximumArmorReduction);
  const reduction = armor.numerator * cap.denominator < cap.numerator * armor.denominator ? armor : cap;
  const mitigatedPhysical = multiply(points(BASIS - (attack?.basisPoints ?? 0)),
    { numerator: reduction.denominator - reduction.numerator, denominator: reduction.denominator });
  const resistance = attack ? elements?.resistances?.[attack.element] ?? 0 : 0;
  const mitigatedElement = multiply(points(attack?.basisPoints ?? 0), points(BASIS - resistance));
  const mix = plus(mitigatedPhysical, mitigatedElement);
  const base = [attacker.baseDamage, attacker.efficiency, critical ? criticalMultiplier(attacker.attributes.precision, rules) : 1,
    rules.stances[attacker.stance].outgoing, rules.stances[defender.stance].incoming, factor].map(decimal).reduce(multiply);
  const raw = multiply(base, mix);
  const finish = (value: Fraction) => Math.min(upper, Math.max(rules.combat.minimumDamage, round(value)));
  const damage = finish(protectionBasisPoints ? multiply(raw, points(BASIS - protectionBasisPoints)) : raw);
  const prevented = protectionBasisPoints ? finish(raw) - damage : 0;
  const elemental = attack && { element: attack.element, damage: mix.numerator === 0n ? 0 : round({
    numerator: BigInt(damage) * mitigatedElement.numerator * mix.denominator,
    denominator: mitigatedElement.denominator * mix.numerator,
  }) };
  return { damage, prevented, ...(elemental ? { elemental } : {}) };
}
