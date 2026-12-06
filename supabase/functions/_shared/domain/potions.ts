import { freezeDomain, type FighterSnapshot, type FrozenHealthPotion, type ParticipantPotion, type Rules } from './types.ts';
import { decimal, multiply } from './combat-math.ts';
import { isRulesV3 } from './rules.ts';
export type { FrozenHealthPotion } from './types.ts';

export const POTION_IDS = ['stamina-potion', 'health-potion'] as const;
export type PotionId = typeof POTION_IDS[number];
/** A potion stack's most units: 999, like salvage, so each kind takes one bag slot (Avi, 2026-12-06; SQL60, M52). */
export const POTION_STACK = 999;
/** The most potions one shop purchase buys (the stack held 10 until SQL60; one purchase stays 1 to 10). */
export const POTION_BUY_LIMIT = 10;
export const STAMINA_POTION = freezeDomain({ restore: 30, perGameDay: 2, gameDayMs: 14_400_000 });
export type HealthPotionBelow = 0 | 25 | 40 | 60;
export const HEALTH_POTION_SHARES: readonly HealthPotionBelow[] = [0, 25, 40, 60];
export const DEFAULT_HEALTH_POTION_BELOW = 40;
export const HEALTH_POTION_HEAL_SHARE = 0.4;

export function isPotion(catalogId: unknown): catalogId is PotionId {
  return typeof catalogId === 'string' && (POTION_IDS as readonly string[]).includes(catalogId);
}

/** Older builds and unrecognized shares use the default. Zero explicitly means never. */
export function healthPotionBelowOf(build: { healthPotionBelow?: unknown } | null | undefined): HealthPotionBelow {
  return HEALTH_POTION_SHARES.find(share => share === build?.healthPotionBelow) ?? DEFAULT_HEALTH_POTION_BELOW;
}

export function staminaGain(current: number, maximum: number): number {
  return Math.min(STAMINA_POTION.restore, Math.max(0, maximum - current));
}

/** A frozen one-fight allowance; the caller supplies the retained rules' heal share. */
export function potionFor(maxHealth: number, belowPercent: HealthPotionBelow, healShare: number): ParticipantPotion | undefined {
  if (belowPercent === 0) return undefined;
  const total = multiply(decimal(maxHealth), decimal(healShare));
  const heal = Math.max(1, Number((2n * total.numerator + total.denominator) / (2n * total.denominator)));
  return freezeDomain({ belowPercent, heal });
}

/** Human-only callers supply a frozen count and an allowance (R2: one if count >= evening round, else zero). */
export function participantPotion(snapshot: FighterSnapshot, frozen: FrozenHealthPotion | undefined, left: number,
  rules: Rules): ParticipantPotion | undefined {
  if (!isRulesV3(rules) || frozen === undefined) return undefined;
  if (!frozen || typeof frozen !== 'object' || Array.isArray(frozen) || ![25, 40, 60].includes(frozen.belowPercent)
    || !Number.isSafeInteger(frozen.count) || frozen.count < 0 || !Number.isSafeInteger(left) || left < 0 || left > frozen.count) {
    throw new RangeError('Invalid frozen health potion');
  }
  return left < 1 ? undefined : potionFor(snapshot.maxHealth, frozen.belowPercent, rules.potions.healthHealShare);
}
