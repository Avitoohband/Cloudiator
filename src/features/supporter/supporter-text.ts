import { isSeasonPassSku, isSku, skuName, type CoreSku, type Sku } from '@contracts/payments';
import { isSeasonReward, SEASON_REWARDS, type SeasonRewardSku } from '@/lib/api/season-pass';
import { isDyePackSku, isDyeSku } from '@domain/dyes';
import { isPetCoatSku, isShopPetSku, PET_NAMES } from '@domain/pets';
import { isSkinSku } from '@domain/skins';
import { DYE_RENOWN } from '@domain/dyes';
import { isWeaponSkinSku } from '@domain/weapon-skins';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';
import type { Section } from '../paging/SectionPager';
import type { OwnerState } from '@contracts/reads';

export const SUPPORTER_ITEMS: Record<CoreSku, { name: string; type: string; description: string }> = {
  'supporter-banner': { name: 'Supporter Banner', type: 'Cosmetic · Account-bound', description: 'Shows on your gladiator card and Showoff card. A thank-you for supporting the game. No combat bonus.' },
  'camp-dog': { name: 'Camp dog', type: 'Pet · Cosmetic · Account-bound', description: 'Follows your gladiator around the camp and sits beside it on your Showoff card. No combat bonus.' },
  'bag-slots': { name: '+10 bag slots', type: 'Convenience · Account-bound', description: 'Your bag grows from 60 to 70 slots. Up to 3 times (90 slots). No combat bonus.' },
};
export const SUPPORTER_TEXT = {
  couponHeading: 'Redeem a code', couponPlaceholder: 'For example CAMP-2026-GIFT',
  couponHelp: 'Codes come from giveaways and gifts. Each code works once per account.',
  confirm: (_name: string, price: string) => `${price}, one time. It stays with your account.`,
  checkoutHelp: "You pay on PayPal's own page. A card works without a PayPal account. When you are done, PayPal brings you back here.",
  opening: 'Opening PayPal…', openingHelp: "Taking you to PayPal's page. Keep this tab open.",
  confirming: 'Confirming your payment with PayPal…',
  confirmingHelp: 'This takes a few seconds. You can close the menu: the item arrives anyway, with a receipt in your Messages.',
  confirmed: '✓ Payment confirmed: it is yours. A receipt is in your Messages.', choose: 'Choose it in My gladiator ›',
  cancelled: 'Payment cancelled on PayPal. Nothing was charged.',
  pending: 'PayPal is still checking this payment. The banner arrives when PayPal confirms it; a message will tell you.',
  skinHeading: 'Skins', skinIntro: 'Looks only. No combat bonuses.', skinLooks: 'View in Cosmetics',
  skinPending: 'PayPal is still checking this payment. Your skin arrives when PayPal confirms it.',
  failed: "The payment did not go through, and nothing was charged. Try again, or pay another way on PayPal's page.",
  paused: 'PayPal checkout is paused for now. Renown and coupons still work.',
  unreachable: 'PayPal could not be reached. Nothing was charged. Try again.',
  preview: 'Paying is unavailable in this preview.',
  loading: 'Loading the Supporter shop…', loadError: 'The Supporter shop could not be loaded. Try again.',
  unknownReturn: 'This payment could not be found for your account. Sign in with the account you used.',
  review: 'This payment needs a review. For help, use Send feedback in Messages.',
  commandUnknown: 'This request could not be confirmed. Retry the same request.',
  renownTitle: 'Buy +10 bag slots', renownButton: (price: number) => `Buy for ${price} renown`,
  // Patch 2.0.2: the featured shop and its pages.
  limited: 'Limited time', christmasBack: 'The Christmas skins come back next December.',
  heroEyebrow: 'Support the game', christmasNote: 'December only · back next December', allYear: 'All year',
  petsLead: 'Pets follow your gladiator around the camp. Looks only, no combat bonus.',
  deer: { tag: 'From the Winter pass', line: 'Follows your gladiator around the camp.',
    note: "The Winter pass's final reward, at 25 claimed days.", button: 'See the Winter pass' },
  cosmeticsLead: 'Banners show on your gladiator card and Showoff card.',
  renown: (renown: number) => `Available renown ${renown}`,
  // 2.0.4: the Weapon skins and Dyes pages.
  weaponSkinsLead: 'Weapon skins change how your weapon looks. Looks only, no combat bonus. You keep each one.',
  dyesLead: 'A dye colors your armor or weapon for 30 days from the day you press Use in My gladiator › Cosmetics. Looks only, no combat bonus.',
  dyeChart: 'Dye chart', dyePacks: 'Dye packs', tryLook: 'Try this look',
  // 2.0.7: the cats, the owl and the coats on Pets.
  petLine: 'Follows your gladiator around the camp. Name it and write what it says.',
  owlLine: 'Flies after your gladiator around the camp, blinks and turns its head. Name it and write what it says.',
  coatsHeading: 'Coats', coatsLead: "A coat changes a pet's colors. Looks only. A coat needs its pet.",
  petNeeded: 'This coat needs its pet. Get the pet first.',
  aboutPaying: 'About paying',
  aboutPayingText: 'Paid through PayPal: a card works without a PayPal account. Prices are in US dollars; PayPal may show them in your own currency. Paid items stay with your account and cannot be traded. For help with a payment, use Send feedback in Messages.',
};
/** 2.0.7: a coat whose pet is not the player's: "Needs the Winged cat". */
export const needsPet = (pet: keyof typeof PET_NAMES) => `Needs the ${PET_NAMES[pet]}`;
/** The Christmas deer's price line on Pets: it comes with the Winter pass, at the pass's price. */
export const deerPrice = (price: string) => `With the Winter pass (${price})`;
export function pendingText(sku: Sku): string {
  if (isSkinSku(sku)) return SUPPORTER_TEXT.skinPending;
  if (isWeaponSkinSku(sku)) return 'PayPal is still checking this payment. The weapon skin arrives when PayPal confirms it; a message will tell you.';
  if (isDyeSku(sku) || isDyePackSku(sku)) return 'PayPal is still checking this payment. The dyes arrive in your dye stock when PayPal confirms it; a message will tell you.';
  if (sku === 'supporter-banner') return SUPPORTER_TEXT.pending;
  if (isShopPetSku(sku)) return `PayPal is still checking this payment. The ${PET_NAMES[sku].toLowerCase()} arrives when PayPal confirms it; a message will tell you.`;
  if (isPetCoatSku(sku)) return 'PayPal is still checking this payment. The coat arrives when PayPal confirms it; a message will tell you.';
  return sku === 'camp-dog' ? 'PayPal is still checking this payment. The camp dog arrives when PayPal confirms it; a message will tell you.'
    : 'PayPal is still checking this payment. The bag slots arrive when PayPal confirms it; a message will tell you.';
}
/** Merge-safe: Supporter always follows any Forge section and is never duplicated. */
export function supporterSections(base: readonly Section[]): readonly Section[] {
  return [...base.filter(section => section.id !== 'supporter'), { id: 'supporter', name: 'Supporter shop' }];
}
export const bagSlotsLine = (bought: number, capacity: number) => `Bought ${bought} of 3: your bag has ${capacity} slots.`;
export const renownConfirm = (available: number, capacity: number, price: number) => `${price} renown from your available renown (${available}). Your bag grows from ${capacity} to ${capacity + 10} slots.`;
/** 2.0.4: a dye bought with renown goes to the dye stock; the player presses Use later (30 days from use). */
export const dyeRenownConfirm = (available: number, name: string) => `${DYE_RENOWN} renown from your available renown (${available}). ${name} dye goes to your dye stock; press Use in My gladiator › Cosmetics.`;
/** 2.0.4: what a completed dye order added (one color, or the three of a pack). */
export const dyeAdded = (names: readonly string[]) => `Added to your dye stock: ${names.join(', ')}.`;
/** Payment projections change with ownership/capacity, not with a fresh DTO identity or an equipped choice. */
export function supporterReadKey(owner: OwnerState | null): string {
  return owner ? JSON.stringify([owner.gladiatorId, owner.inventoryCapacity, !!owner.looks, owner.looks?.bagSlotsBought ?? null, [...new Set(owner.looks?.owned ?? [])].sort()]) : 'none';
}
/** What a code can give: a shop item (2.0.2, SQL61) or a season reward (2.0.3, SQL65, idea 190). */
export type CouponSku = Sku | SeasonRewardSku;
export const isCouponSku = (value: unknown): value is CouponSku => isSku(value) || isSeasonReward(value);
export function couponSuccess(sku: CouponSku, capacity: number): string {
  // A code may hold any shop item since 2.0.2 (8 December, SQL61): a Winter pass opens from the gift button, not Looks.
  if (sku === 'winter-supporter') return 'Coupon redeemed: Winter Supporter title.';
  const name = isSku(sku) ? skuName(sku) : SEASON_REWARDS[sku].name;
  if (isDyeSku(sku) || isDyePackSku(sku)) return `Coupon redeemed: ${name}. It is in your dye stock: press Use in My gladiator › Cosmetics.`;
  return sku === 'bag-slots' ? `Coupon redeemed: +10 bag slots. Your bag now has ${capacity} slots.`
    : isSeasonPassSku(sku) ? `Coupon redeemed: ${name}. Open the gift button and choose Season pass.`
    : `Coupon redeemed: ${name}. Choose it in My gladiator ›`;
}
export function couponError(code: string): string {
  if (code === 'action-limit') return ACTION_LIMIT_TEXT;
  if (code === 'redeemed') return 'You already used this code.';
  if (code === 'owned') return 'You already have this, so the code was not used.';
  if (code === 'coupon-wrong-code-limit') return 'Too many wrong codes today. Try again tomorrow.';
  if (code === 'daily-limit') return 'Too many tries today. Try again tomorrow.';
  if (code === 'pet-needed') return 'This code is for a coat, and its pet is not yours yet. Get the pet first, then use the code.';
  if (['not-found', 'invalid', 'expired'].includes(code)) return 'That code is not valid. Check it and try again.';
  return SUPPORTER_TEXT.commandUnknown;
}
export function checkoutError(code?: string): string {
  if (code === 'paused') return SUPPORTER_TEXT.paused;
  if (code === 'not-found') return SUPPORTER_TEXT.unknownReturn;
  if (code === 'action-limit') return ACTION_LIMIT_TEXT;
  if (code === 'owned') return 'You already have this.';
  if (code === 'pet-needed') return SUPPORTER_TEXT.petNeeded;
  if (code === 'daily-limit') return 'Too many checkout attempts today. Try again tomorrow.';
  if (code === 'unauthenticated') return 'Your session has ended. Sign in again to pay.';
  return SUPPORTER_TEXT.unreachable;
}
