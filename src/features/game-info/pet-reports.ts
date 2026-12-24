// Patch 2.0.7 (SQL74 C, M64; spec "Keeping pet words clean"): a Game Info editor's Reported pets through the `game-info` Edge function.
// List (the pets with open reports, most reports first: the words now, their version, the owner's gladiator and how many reported it),
// Clear words (empties the name and lines, closes the reports and tells the owner) and Keep (closes the reports), each of one pet and
// the words version the list gave. A refusal is its code, named by the HTTP status (invoke.ts); the server gives no reason
// (a conflict: the words changed since the list, or the reports are already closed). Answers are read through the contract: unknown keys
// are dropped, and a listed pet this client cannot read (a newer server's pet) is left out rather than failing the list.
import { rebuildPetsAnswer, reportedPetOf, type PetsRequest, type ReportedPet } from '@contracts/owner-pets';
import { invokeGameInfo } from './invoke';

export type PetReportsCode = 'forbidden' | 'invalid' | 'not-found' | 'conflict' | 'rate-limited' | 'unavailable';
export type PetReportsRefusal = { ok: false; code: PetReportsCode };

const unavailable: PetReportsRefusal = { ok: false, code: 'unavailable' };

/** The reported pets in the server's order (most reports first). */
export async function listReportedPets(): Promise<{ ok: true; pets: ReportedPet[] } | PetReportsRefusal> {
  const answer = await invokeGameInfo({ tab: 'pets', action: 'list' } satisfies PetsRequest);
  if (!answer.ok) return answer;
  if (!Array.isArray(answer.data.pets)) return unavailable;
  return { ok: true, pets: answer.data.pets.map(reportedPetOf).filter((pet): pet is ReportedPet => pet !== null) };
}

/** Clear or Keep of one listed pet, naming the words version the list gave; answers how many open reports it closed. */
async function close(action: 'clear' | 'keep', { gladiatorId, pet, version }: ReportedPet): Promise<{ ok: true; reports: number } | PetReportsRefusal> {
  const answer = await invokeGameInfo({ tab: 'pets', action, gladiatorId, pet, version } satisfies PetsRequest);
  if (!answer.ok) return answer;
  const rebuilt = rebuildPetsAnswer(action, answer.data);
  return rebuilt && 'reports' in rebuilt ? { ok: true, reports: rebuilt.reports } : unavailable;
}

/** Empties the pet's name and lines, closes its reports and sends its owner the crew's message. */
export const clearPetWords = (pet: ReportedPet) => close('clear', pet);
/** Closes the pet's reports and leaves its words; kept words cannot be reported again until they change. */
export const keepPetWords = (pet: ReportedPet) => close('keep', pet);
