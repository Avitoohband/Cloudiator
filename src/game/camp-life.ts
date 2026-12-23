// Camp life: the evening crowd at the rear posts and, since 2.0.7, the pets' reactions and words in camp (spec "In camp"; Avi: "pets in
// the camp should disappear, the only pets are those players owns"; the camp's own cat, dog, rabbit and bird left with their art).
import { slotAt } from '@domain/clock';
import type { CommandResult } from '@contracts/commands';
import { PET_NAMES, PET_REACTIONS, type PetId } from '@domain/pets';
import { RULES_V1 } from '@domain/rules-v1';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';

/** How long a pet's reaction (its hearts, its hop and "Mochi purrs.") lasts, in real time (ms). */
export const PET_REACTION_MS = 2_000;

export function ambientEvening(nowMs: number, synced: boolean): number | null {
  if (!synced || !Number.isFinite(nowMs) || nowMs < 0) return null;
  const slot = slotAt(Math.floor(nowMs));
  return slot.phase === 'evening' ? Math.floor(slot.index / RULES_V1.clock.phases.length) : null;
}

export function crowdCivilianIndex(day: number, post: number, lookCount: number): number {
  return (day + post) % lookCount;
}

/** Ordered masks come from camera eligibility and stable authored priority. Keep visible subjects on small pans. */
export function selectAmbient(eligible: number, previous: number, pinned: number, cap: number): number {
  let selected = 0;
  for (let pass = 0; pass < 3 && cap > 0; pass += 1) {
    let choices = eligible & ~selected;
    if (pass === 0) choices &= pinned;
    if (pass === 1) choices &= previous;
    while (choices && cap > 0) {
      const next = choices & -choices;
      selected |= next;
      choices ^= next;
      cap -= 1;
    }
  }
  return selected;
}

/** A single local reaction (a petted pet, by its owner's id) on real elapsed time, independent of display clock freezes and reconciliation. */
export class PetReaction {
  private id: string | null = null;
  startedAt = 0;
  sequence = 0;

  active(now: number): string | null {
    if (now - this.startedAt >= PET_REACTION_MS) this.dismiss();
    return this.id;
  }

  start(id: string, now: number): boolean {
    if (this.active(now) === id) return false;
    this.id = id;
    this.startedAt = now;
    this.sequence += 1;
    return true;
  }

  dismiss(): boolean {
    if (!this.id) return false;
    this.id = null;
    return true;
  }
}

/** A pet's kind as a sentence says it: "winged cat", "owl", but "Christmas deer" (a proper noun keeps its capital; the Pets screen's `petKind`). */
export const petKindWords = (pet: PetId): string => (pet === 'christmas-deer' ? PET_NAMES[pet] : PET_NAMES[pet].toLowerCase());
/** Whose pet it is, under its name in the bubble and on its keyboard button: "Talia's winged cat". */
export const petOwnerLine = (ownerName: string, pet: PetId): string => `${ownerName}'s ${petKindWords(pet)}`;
/** What a petted pet does, by its name, else by whose it is: "Mochi purrs.", "Talia's owl hoots softly." */
export const petReactionLine = (name: string | null, ownerName: string, pet: PetId): string => `${name ?? petOwnerLine(ownerName, pet)} ${PET_REACTIONS[pet].line}`;
/** Report asks once (spec section 5). */
export const petReportQuestion = (name: string | null): string => `Report ${name ? `${name}'s` : 'these'} words to the crew?`;
export const PET_REPORT_THANKS = 'Thanks. The crew will take a look.';
/** What the reporter reads: thanks, or why not, as `report_pet` (SQL74 C4) and the command function answer. */
export function petReportAnswer(result: CommandResult<unknown>): string {
  if (result.ok) return PET_REPORT_THANKS;
  switch (result.code) {
    case 'already-reported': return 'You have reported these words already. The crew will take a look.';
    case 'nothing-to-report': return 'There is nothing new to report in these words.';
    case 'daily-limit': return 'You can report five pets per game day. Try again later.';
    case 'action-limit': return ACTION_LIMIT_TEXT;
    case 'not-found': return 'This pet is no longer in camp.';
    case 'own-pet': return 'This is your own pet.';
    case 'unauthenticated': return 'Sign in to report a pet.';
    default: return 'The report did not go through. Try again.';
  }
}
