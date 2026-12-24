import { dailyGold } from './daily-reward.ts';

/**
 * Patch 2.0.7: the players' pets, their coats, the words written for them and the fox's gold. Ids and names match
 * `public/assets/manifest.json` (pets). SQL restates the word limits and is the authority.
 */
export const PET_IDS = ['camp-dog', 'ember-hound', 'christmas-deer', 'winged-cat', 'tabby-cat', 'owl'] as const;
export type PetId = (typeof PET_IDS)[number];
export const PET_NAMES: Record<PetId, string> = {
  'camp-dog': 'Camp dog', 'ember-hound': 'Ember hound', 'christmas-deer': 'Christmas deer',
  'winged-cat': 'Winged cat', 'tabby-cat': 'Tabby cat', owl: 'Owl',
};

const CAT_COATS = { silver: 'Silver', ink: 'Ink', sorrel: 'Sorrel', rose: 'Rose', amethyst: 'Amethyst' };
/** Coat id to coat name, per pet; a pet's own colors are no coat. */
export const PET_COATS: Record<PetId, Record<string, string>> = {
  'camp-dog': { pearl: 'Pearl', ink: 'Ink', honey: 'Honey', lagoon: 'Lagoon', amethyst: 'Amethyst' },
  'ember-hound': { glacier: 'Glacier', moss: 'Moss', plum: 'Plum', ink: 'Ink', maple: 'Maple' },
  'christmas-deer': { pearl: 'Pearl', pine: 'Pine', chestnut: 'Chestnut', azure: 'Azure', amethyst: 'Amethyst' },
  'winged-cat': CAT_COATS,
  'tabby-cat': CAT_COATS,
  owl: { snowy: 'Snowy', night: 'Night', barn: 'Barn', rose: 'Rose', amethyst: 'Amethyst' },
};

/** The pets the shop sells for money; the camp dog keeps its own older item and the other two are season rewards. */
export type ShopPetSku = 'winged-cat' | 'tabby-cat' | 'owl';
export type PetCoatSku = `coat:${PetId}:${string}`;
export const isPetId = (value: unknown): value is PetId => typeof value === 'string' && (PET_IDS as readonly string[]).includes(value);
export const isShopPetSku = (value: unknown): value is ShopPetSku => value === 'winged-cat' || value === 'tabby-cat' || value === 'owl';
export function isPetCoatSku(value: unknown): value is PetCoatSku {
  if (typeof value !== 'string') return false;
  const [kind, pet, coat, ...rest] = value.split(':');
  return kind === 'coat' && rest.length === 0 && isPetId(pet) && coat !== undefined && Object.hasOwn(PET_COATS[pet], coat);
}
export function petCoatOf(sku: PetCoatSku): { pet: PetId; coat: string } {
  const [, pet, coat] = sku.split(':');
  return { pet: pet as PetId, coat };
}

/** At most this many lines a pet (SQL's private.valid_pet_lines). */
export const PET_LINES_MAX = 3;

/** The gladiator name rule, on the trimmed text: the trimmed name, or null when it is not allowed. */
export function petNameOf(raw: string): string | null {
  const name = raw.trim();
  return /^[A-Za-z0-9 _-]{3,20}$/.test(name) ? name : null;
}
/** Control characters, lone surrogates, line and paragraph separators, and the text-direction marks, embeddings, overrides and isolates. */
const UNSAFE_IN_LINE = /[\p{Cc}\p{Cs}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
/**
 * 2.0.8: four or more marks (Unicode category M) in a row, which stack into a tower over the camp. One to three on a letter stay
 * (Hebrew niqqud, Thai, Devanagari). SQL's private.stacked_marks lists the same ranges (tests/domain/pets.test.ts keeps them equal).
 */
export const STACKED_MARKS = /\p{M}{4,}/u;
/** The trimmed line of 1 to 60 code points (as SQL's char_length), in any language, with no stacked marks, or null. */
export function petLineOf(raw: string): string | null {
  const line = raw.trim();
  const length = Array.from(line).length;
  return length >= 1 && length <= 60 && !UNSAFE_IN_LINE.test(line) && !STACKED_MARKS.test(line) ? line : null;
}

/** `line` follows the pet's name when it is petted ("Mochi purrs."); `own` are said when its owner wrote no lines. */
export const PET_REACTIONS: Record<PetId, { line: string; own: string[] }> = {
  'camp-dog': { line: 'wags its tail.', own: ['Woof!', 'Did someone say supper?', 'I guard the campfire.'] },
  'ember-hound': { line: 'wags its tail.', own: ['Warm paws, warm heart.', 'Sparks? What sparks?', 'I sleep closest to the fire.'] },
  'christmas-deer': { line: 'twitches its nose.', own: ['Is it snowing yet?', 'My bells are on.', 'Any carrots in camp?'] },
  'winged-cat': { line: 'purrs.', own: ['Mrrow.', 'I could fly. I choose to nap.', 'The high tent is mine.'] },
  'tabby-cat': { line: 'purrs.', own: ['Mrrow.', 'That was my seat.', 'Feed me first.'] },
  owl: { line: 'hoots softly.', own: ['Hoo.', 'I saw that.', 'Wake me at night.'] },
};

/** What a player wrote for one pet and the coat it wears; null name and no lines until written, null coat for its own colors. */
export type PetWords = { name: string | null; lines: string[]; coat: string | null };

/** The fox's gold: the daily reward's fifth day, 20 x (1 + level / 10) rounded half up. */
export function foxGold(level: number): number {
  return dailyGold(20, level);
}
