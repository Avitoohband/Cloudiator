import type { SetLooksCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { PET_NAMES, type ShopPetSku } from '@domain/pets';
import { isEventSkinSku, isSkinId, SKINS } from '@domain/skins';
import { isSeasonBanner, isSeasonPet, SEASON_REWARDS, type SeasonPass, type SeasonRewardSku } from '@/lib/api/season-pass';
import { tabForSku, type ShopTab } from '../supporter/shop-tabs';
import { looksFor } from './looks';

/**
 * Every banner, pet and skin a player can wear, own or get (2.0.3, idea 189): the gift menu's Wear, My gladiator's Cosmetics tab and the
 * Inventory's Cosmetics chip all read this one list. Saving still goes through `looksCommand`, so the server keeps the last word.
 */
export type LookKind = 'banner' | 'pet' | 'skin';
export type LooksChoice = Pick<SetLooksCommand, 'banner' | 'pet' | 'skin' | 'weaponSkin' | 'armorDye' | 'weaponDye' | 'showWeapon' | 'showShield'>;
/** Where a look comes from: the Normal look (always yours), the 1.6 Arena banner, the Supporter shop (and its page), or the season pass (its day and what the player can do now). */
export type LookSource = { from: 'base' } | { from: 'arena' } | { from: 'shop'; tab: ShopTab } | { from: 'pass'; day: number; state: 'claim' | 'later' | 'track' };
export type LookEntry = { key: string; kind: LookKind; name: string; choice: LooksChoice; owned: boolean; worn: boolean; source: LookSource };

const skinIds = Object.keys(SKINS).filter(isSkinId);
const passShows = (pass: SeasonPass | null) => !!pass?.season && (pass.phase === 'sale' || pass.phase === 'active');

function passSource(pass: SeasonPass | null, sku: SeasonRewardSku): LookSource {
  const milestone = pass?.progress?.rewards.find(reward => reward.sku === sku), day = SEASON_REWARDS[sku].requiredDays;
  const state = milestone?.claimable ? 'claim' : (pass?.progress?.claimedDays ?? 0) < day ? 'later' : 'track';
  return { from: 'pass', day, state };
}

/** The pass reward's look, or null for a title (nothing to wear). */
export function lookForReward(sku: SeasonRewardSku): string | null {
  const reward = SEASON_REWARDS[sku];
  return reward.kind === 'title' ? null : reward.kind === 'skin' ? sku.replace(/^skin:/, '') : sku;
}
export const takeOffChoice = (kind: LookKind): LooksChoice => kind === 'banner' ? { banner: 'none' } : kind === 'pet' ? { pet: 'none' } : { skin: null };
export const lookByKey = (looks: readonly LookEntry[], key: string) => looks.find(look => look.key === key);

const rank = (look: LookEntry) => look.worn ? 0 : look.owned ? 1 : look.source.from === 'pass' ? (look.source.state === 'claim' ? 2 : 3) : 4;

const NO_SALE: ReadonlySet<string> = new Set();
/** 2.0.7: the pets the Supporter shop sells for money besides the camp dog. */
export const SHOP_PETS: readonly ShopPetSku[] = ['winged-cat', 'tabby-cat', 'owl'];

/**
 * Every look the player can see: owned ones, the shop's, and the season pass rewards while the pass shows. An event skin the player does not
 * own is listed only while its event sells it (`onSale`: the SKUs of the event Featured shows); otherwise no page offers it (final review).
 */
export function lookCatalog(owner: OwnerState, pass: SeasonPass | null, onSale: ReadonlySet<string> = NO_SALE): LookEntry[] {
  const looks = looksFor(owner), owned = owner.looks?.owned ?? [], showPass = passShows(pass);
  const entries: LookEntry[] = [];
  const add = (entry: LookEntry) => { if (entry.owned || entry.source.from === 'shop' || (entry.source.from === 'pass' && showPass)) entries.push(entry); };
  if (looks.arena) add({ key: 'arena-banner', kind: 'banner', name: 'Arena banner', choice: { banner: 'arena' }, owned: true, worn: looks.banner === 'arena', source: { from: 'arena' } });
  add({ key: 'supporter-banner', kind: 'banner', name: 'Supporter Banner', choice: { banner: 'supporter' }, owned: looks.supporter,
    worn: looks.banner === 'supporter', source: { from: 'shop', tab: tabForSku('supporter-banner') } });
  add({ key: 'camp-dog', kind: 'pet', name: 'Camp dog', choice: { pet: 'camp-dog' }, owned: looks.dog, worn: looks.pet === 'camp-dog',
    source: { from: 'shop', tab: tabForSku('camp-dog') } });
  for (const sku of Object.keys(SEASON_REWARDS) as SeasonRewardSku[]) {
    const name = SEASON_REWARDS[sku].name, mine = owned.includes(sku), source = passSource(pass, sku);
    if (isSeasonBanner(sku)) add({ key: sku, kind: 'banner', name, choice: { banner: sku }, owned: mine, worn: looks.banner === sku, source });
    if (isSeasonPet(sku)) add({ key: sku, kind: 'pet', name, choice: { pet: sku }, owned: mine, worn: looks.pet === sku, source });
  }
  for (const pet of SHOP_PETS) add({ key: pet, kind: 'pet', name: PET_NAMES[pet], choice: { pet }, owned: looks.pets.includes(pet),
    worn: looks.pet === pet, source: { from: 'shop', tab: tabForSku(pet) } });
  for (const id of skinIds) {
    const sku = SKINS[id].sku, reward = sku in SEASON_REWARDS ? sku as SeasonRewardSku : null, mine = looks.skins.includes(id);
    const source: LookSource = reward && showPass ? passSource(pass, reward) : { from: 'shop', tab: tabForSku(sku) };
    if (!mine && source.from === 'shop' && isEventSkinSku(sku) && !onSale.has(sku)) continue;
    add({ key: id, kind: 'skin', name: SKINS[id].name, choice: { skin: id }, owned: mine, worn: looks.skin === id, source });
  }
  return sortLooks(entries);
}

/** Banners, then pets, then skins; in each kind: worn, owned, a pass reward to claim, one for later, then the shop's (a stable sort). */
export function sortLooks(entries: readonly LookEntry[]): LookEntry[] {
  const kinds: LookKind[] = ['banner', 'pet', 'skin'];
  return kinds.flatMap(kind => entries.filter(entry => entry.kind === kind).map((entry, index) => ({ entry, index }))
    .sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index).map(({ entry }) => entry));
}

/** The Normal look: the skin slot's own look, always owned, worn whenever no skin is. My gladiator's Cosmetics lists it; Inventory does not. */
export function normalLook(owner: OwnerState): LookEntry {
  return { key: 'normal', kind: 'skin', name: 'Normal look', choice: { skin: null }, owned: true, worn: looksFor(owner).skin === null, source: { from: 'base' } };
}
