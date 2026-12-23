// Patch 2.0.7 Task 9: the rules behind My gladiator › Cosmetics › Pets (approved mockup logs/pets-20261222/pet-mockup.html, screen 1):
// the save order, a pet's draft and its checks, the coats and the six pets' cards. No React: `PetEditor.tsx` draws it.
// The server keeps the last word: `set-looks` checks the pet is the account's, `set-pet` the coat and the words (SQL74 A6).
import type { GameCommand, SetLooksCommand, SetPetCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { isPetCoatSku, PET_COATS, PET_IDS, PET_NAMES, petLineOf, petNameOf, type PetId, type PetWords } from '@domain/pets';
import manifest from '../../../public/assets/manifest.json';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT } from '@/lib/api/command-attempt';
import type { PetRef } from '@/lib/api/pets';
import { SEASON_REWARDS } from '@/lib/api/season-pass';

/** What one Save stands for: the worn pet, then the chosen pet's words, coat and whether it stays in camp on a trip. */
export type PetSave = { pet: PetId | null; name: string | null; lines: string[]; coat: string | null; stays: boolean };
/** A pet's form as typed: the name and three lines untrimmed (empty for none), the coat tried on. */
export type PetDraft = { name: string; lines: [string, string, string]; coat: string | null };
export type PetCommand = SetLooksCommand | SetPetCommand;

/** The shop's prices, shown on the Pets screen (the shop's own cards read the catalog). */
export const PET_PRICE = '$3.99';
export const COAT_PRICE = '$1.99';
/** Most characters of a name and of a line, as the server counts them. */
export const NAME_MAX = 20;
export const LINE_MAX = 60;

const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((line, index) => line === b[index]);

/**
 * The commands of one Save, in order: `set-looks` first, only when the worn pet changes (it carries the pet alone: the coat and the place in
 * camp are `set-pet`'s), then `set-pet`, only when the chosen pet's words, coat or choice change. `before` holds the worn pet and the
 * chosen pet's saved words; nothing to save is no command.
 */
export function petSave(before: PetSave, after: PetSave, newId: () => string = () => crypto.randomUUID()): PetCommand[] {
  const pet = after.pet;
  if (pet === null) return [];
  const commands: PetCommand[] = [];
  if (before.pet !== pet) commands.push({ kind: 'set-looks', operationId: newId(), pet });
  if (before.name !== after.name || !sameLines(before.lines, after.lines) || before.coat !== after.coat || before.stays !== after.stays) {
    commands.push({ kind: 'set-pet', operationId: newId(), pet, name: after.name, lines: [...after.lines], coat: after.coat, stays: after.stays });
  }
  return commands;
}

const sameBody = (a: GameCommand, b: GameCommand) => {
  const { operationId: _a, ...left } = a, { operationId: _b, ...right } = b as typeof a;
  return JSON.stringify(left) === JSON.stringify(right);
};
/** A retry of the same command keeps its operation (the server may have taken it); another body keeps its new one. */
export function withAttempt(previous: readonly PetCommand[] | null, fresh: readonly PetCommand[]): PetCommand[] {
  return fresh.map(command => {
    const same = previous?.find(earlier => earlier.kind === command.kind && sameBody(earlier, command));
    return same ? { ...command, operationId: same.operationId } : command;
  });
}

/** A pet's saved words as the form starts them: no name is an empty field, and always three line fields. */
export function draftOf(words: PetWords | undefined | null): PetDraft {
  const lines = words?.lines ?? [];
  return { name: words?.name ?? '', lines: [lines[0] ?? '', lines[1] ?? '', lines[2] ?? ''], coat: words?.coat ?? null };
}
/** What a draft saves: the trimmed name (null for none) and the trimmed lines, empty ones skipped. */
export function savedWords(draft: PetDraft): PetWords {
  const name = draft.name.trim();
  return { name: name || null, lines: draft.lines.map(line => line.trim()).filter(Boolean), coat: draft.coat };
}
/** Characters as the server counts them (code points), so an emoji counts once. */
export const characters = (text: string) => Array.from(text).length;

export type DraftCheck = { name: boolean; lines: (string | null)[]; ok: boolean };
/** The draft against the server's rules (`@domain/pets`): an empty name or line is allowed; each problem in player words. */
export function checkDraft(draft: PetDraft): DraftCheck {
  const name = !draft.name.trim() || petNameOf(draft.name) !== null;
  const lines = draft.lines.map((raw, index) => {
    const line = raw.trim();
    if (!line || petLineOf(line) !== null) return null;
    return characters(line) > LINE_MAX ? `Line ${index + 1} is longer than ${LINE_MAX} characters.`
      : `Line ${index + 1} has a character that can't be shown, such as a tab or a text-direction mark. Remove it to save.`;
  });
  return { name, lines, ok: name && lines.every(problem => problem === null) };
}

const sameWords = (draft: PetDraft, words: PetWords | undefined) => {
  const saved = savedWords(draft), server = words ?? { name: null, lines: [], coat: null };
  return saved.name === server.name && sameLines(saved.lines, server.lines) && saved.coat === server.coat;
};
/**
 * The drafts still worth keeping after an owner read: one the server now has is dropped (the form shows the server's words), any other is
 * the player's typing and stays, whatever order the save's answer and a background read arrive in. Nothing dropped is the same object.
 */
export function pruneEdits<T extends Partial<Record<PetId, PetDraft>>>(edits: T, owner: OwnerState): T {
  const kept = Object.entries(edits).filter(([pet, draft]) => draft && !sameWords(draft, owner.looks?.pets?.[pet as PetId]));
  return kept.length === Object.keys(edits).length ? edits : Object.fromEntries(kept) as T;
}

type ManifestPet = { id: string; coats: Record<string, { name: string; swatch: string }> };
const MANIFEST_PETS = (manifest as unknown as { pets: ManifestPet[] }).pets;
/** The swatch of a pet's own colors (the Natural coat): its fur as the camp draws it. */
const NATURAL: Record<PetId, string> = {
  'camp-dog': '#a5622b', 'ember-hound': '#c23b2e', 'christmas-deer': '#a5622b', 'winged-cat': '#ff8b21', 'tabby-cat': '#ff8b21', owl: '#c47d3e',
};
export type CoatChoice = { id: string | null; name: string; swatch: string; owned: boolean };
/** Natural (the pet's own colors, always the player's), then the pet's five coats as the manifest names them, each owned or not. */
export function coatChoices(pet: PetId, owned: readonly string[]): CoatChoice[] {
  const coats = MANIFEST_PETS.find(entry => entry.id === pet)?.coats ?? {};
  return [{ id: null, name: 'Natural', swatch: NATURAL[pet], owned: true },
    ...Object.keys(PET_COATS[pet]).map(id => ({ id, name: PET_COATS[pet][id], swatch: coats[id]?.swatch ?? NATURAL[pet],
      owned: owned.includes(`coat:${pet}:${id}`) }))];
}
export const ownsPet = (pet: PetId, owned: readonly string[]) => owned.includes(pet);
export const ownsCoat = (pet: PetId, coat: string | null, owned: readonly string[]) => {
  const sku = `coat:${pet}:${coat}`;
  return coat === null || (isPetCoatSku(sku) && owned.includes(sku));
};
/** The line under the coats: the coat shown, and whether it is yours, its price, or the pet it needs (a coat needs its pet). */
export function coatLine(pet: PetId, coat: string | null, owned: readonly string[]): string {
  if (coat === null || !Object.hasOwn(PET_COATS[pet], coat)) return 'Natural';
  const name = PET_COATS[pet][coat];
  if (ownsCoat(pet, coat, owned)) return `${name} · yours`;
  if (!ownsPet(pet, owned)) return `${name} · Needs the ${PET_NAMES[pet]}. You are only trying it on.`;
  return `${name} · ${COAT_PRICE} in the Supporter shop. You are only trying it on.`;
}

export type PetCard = { pet: PetId; name: string; owned: boolean; worn: boolean; chosen: boolean; source: string; season: number | null };
const seasonDay = (pet: PetId) => pet === 'ember-hound' || pet === 'christmas-deer' ? SEASON_REWARDS[pet].requiredDays : null;
/** All six pets in the game's order, each with where it comes from ("New · $3.99" for a cat or the owl that is not the player's yet). */
export function petCards(owner: OwnerState, chosen: PetId | null): PetCard[] {
  const owned = owner.looks?.owned ?? [], worn = owner.looks?.pet ?? null;
  return PET_IDS.map(pet => {
    const mine = ownsPet(pet, owned), day = seasonDay(pet);
    const source = day !== null ? `Season pass · day ${day}` : mine ? 'From the Supporter shop'
      : pet === 'camp-dog' ? `Supporter shop · ${PET_PRICE}` : `New · ${PET_PRICE}`;
    return { pet, name: PET_NAMES[pet], owned: mine, worn: mine && worn === pet, chosen: pet === chosen, source, season: day };
  });
}
/** The pet the screen opens on: the worn one, else the first the player owns, else the camp dog to try on. */
export function defaultPet(owner: OwnerState): PetId {
  const owned = owner.looks?.owned ?? [], worn = owner.looks?.pet ?? null;
  if (worn && ownsPet(worn, owned)) return worn;
  return PET_IDS.find(pet => ownsPet(pet, owned)) ?? 'camp-dog';
}

const PET_NOT_SAVED = 'Your pet could not be saved. Try again.';
/** A refused save in player words. `set-looks` answers `invalid` for a pet the account does not own (SQL74 A7). */
export function petRefusal(kind: PetCommand['kind'], code: string): string {
  if (code === 'action-limit') return ACTION_LIMIT_TEXT;
  if (code === 'daily-limit') return DAILY_CHANGES_TEXT;
  if (kind === 'set-looks' && (code === 'invalid' || code === 'not-found')) return 'This pet is no longer yours. Choose another pet.';
  if (code === 'not-owned') return 'This pet or coat is no longer yours.';
  if (code === 'invalid') return 'Its name or a line was not accepted. Change it and try again.';
  return PET_NOT_SAVED;
}
/** A pet's kind as a sentence says it, after "your" or "the": "camp dog", "owl", but "Christmas deer" (a proper noun keeps its capital). */
const PROPER: ReadonlySet<PetId> = new Set<PetId>(['christmas-deer']);
export const petKind = (pet: PetId): string => PROPER.has(pet) ? PET_NAMES[pet] : PET_NAMES[pet].toLowerCase();

/** When `set-looks` went through and `set-pet` did not: the pet is worn, its words are not saved (and why, when the server said). */
export function wornNotSaved(pet: PetId, code: string): string {
  const reason = petRefusal('set-pet', code);
  return `Your ${petKind(pet)} is worn, but its name and lines were not saved. ${reason === PET_NOT_SAVED ? 'Try again.' : reason}`;
}

/** The preview: the mockup's 96 x 84 box of grass, each pet at twice its 64 px frames with its feet (every pet's anchor, 32,58) at 48,76. */
export const PREVIEW_BOX = { width: 96, height: 84 } as const;
const PREVIEW_FEET = { x: 48, y: 76 }, PET_ANCHOR = { x: 32, y: 58 }, PREVIEW_SCALE = 2;
type Bounds = readonly [x0: number, y0: number, x1: number, y1: number];
/**
 * Each pet's drawn bounds in its 64 x 64 frames, [x0, x1) by [y0, y1), over every frame the preview shows (idle, sit and walk to the
 * south-east, in every coat). tests/features/pet-editor.test.ts measures them in the atlases, so art that grows a pet fails there first.
 */
export const PET_BOUNDS: Readonly<Record<PetId, Bounds>> = {
  'camp-dog': [9, 33, 51, 59], 'ember-hound': [13, 33, 51, 59], 'christmas-deer': [11, 8, 53, 59],
  'winged-cat': [6, 23, 51, 59], 'tabby-cat': [6, 27, 51, 59], owl: [15, 21, 47, 59],
};
/**
 * Where the preview draws a pet's frame (its top-left corner in the box, whole px) and at what size: twice size with the feet at the
 * mockup's place; a pet that would reach past an edge moves in just enough (the cats' tails), and one too big for the box at twice size
 * is drawn smaller, in half steps (the Christmas deer's antlers: 1.5).
 */
export function previewFit([x0, y0, x1, y1]: Bounds): { scale: number; left: number; top: number } {
  const { width, height } = PREVIEW_BOX;
  const scale = Math.min(PREVIEW_SCALE, Math.floor(Math.min(width / (x1 - x0), height / (y1 - y0)) * 2) / 2);
  const within = (want: number, low: number, high: number) => Math.min(Math.max(want, Math.ceil(low)), Math.floor(high));
  const feetX = within(PREVIEW_FEET.x, (PET_ANCHOR.x - x0) * scale, width - (x1 - PET_ANCHOR.x) * scale);
  const feetY = within(PREVIEW_FEET.y, (PET_ANCHOR.y - y0) * scale, height - (y1 - PET_ANCHOR.y) * scale);
  return { scale, left: feetX - PET_ANCHOR.x * scale, top: feetY - PET_ANCHOR.y * scale };
}
/** What the fixture preview says: it takes no commands. */
export const PET_PREVIEW = 'Pet changes are unavailable in this preview. Your pet is unchanged.';

/** The memory of pets' words the camp reads (`createPetWords`). */
export type PetWordsMemory = { get(ref: PetRef): PetWords | null; load(ref: PetRef): Promise<PetWords | null>; forget(ref: PetRef): void };
/**
 * After the owner saved a pet's words: forget them and read them again. A read that started before the save never lands over this one
 * (`createPetWords` keeps only the newest load of a pet), so the camp shows the new words.
 */
export function refreshPetWords(memory: PetWordsMemory, ref: PetRef): Promise<PetWords | null> {
  memory.forget(ref);
  return memory.load(ref);
}
