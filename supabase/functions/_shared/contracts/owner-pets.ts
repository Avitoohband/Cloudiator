import { isPetId, type PetId } from '../domain/pets.ts';

/**
 * Patch 2.0.7 (SQL74 C, M64): the owner's Reported pets in Game Info. A Game Info editor lists the pets with open reports (most reports
 * first) and clears or keeps one pet's words. The MCP credential never. Shared by the game-info Edge function, which parses requests and
 * rebuilds answers with exactly these keys, and the client's list.
 */

/**
 * A reported pet as the list shows it: its words now (a null name and no lines when there are none), the owner's (gladiator's) name and
 * the open reports. `version` names these words (the hex sha256 of {name, lines}; the coat is not words): Clear and Keep send it back.
 */
export type ReportedPet = { gladiatorId: string; pet: PetId; ownerName: string; name: string | null; lines: string[]; version: string;
  reports: number };

/** Clear empties the name and the lines (the coat stays) and tells the owner; Keep leaves them, and kept words cannot be reported again. */
export type PetsRequest = { tab: 'pets'; action: 'list' }
  | { tab: 'pets'; action: 'clear' | 'keep'; gladiatorId: string; pet: PetId; version: string };

export type PetsListAnswer = { ok: true; pets: ReportedPet[] };
/** The answer to a Clear or a Keep: the open reports it closed. */
export type PetCloseAnswer = { ok: true; outcome: 'cleared' | 'kept'; reports: number };
export type PetsAnswer = PetsListAnswer | PetCloseAnswer;

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A words version as the list gives it: exactly 64 lowercase hex characters. */
const VERSION = /^[0-9a-f]{64}$/;

/** Exactly one pets action with exactly its keys and valid values, or null. */
export function parsePetsRequest(raw: unknown): PetsRequest | null {
  if (!object(raw) || raw.tab !== 'pets') return null;
  const { action, gladiatorId, pet, version } = raw;
  const size = Object.keys(raw).length;
  if (action === 'list' && size === 2) return { tab: 'pets', action };
  if ((action === 'clear' || action === 'keep') && size === 5 && typeof gladiatorId === 'string' && UUID.test(gladiatorId) && isPetId(pet)
      && typeof version === 'string' && VERSION.test(version)) {
    return { tab: 'pets', action, gladiatorId, pet, version };
  }
  return null;
}

/** A reported pet from the store, rebuilt from its keys, or null. */
export function reportedPetOf(value: unknown): ReportedPet | null {
  if (!object(value) || typeof value.gladiatorId !== 'string' || !UUID.test(value.gladiatorId) || !isPetId(value.pet)
      || typeof value.ownerName !== 'string' || !(value.name === null || typeof value.name === 'string') || !Array.isArray(value.lines)
      || !value.lines.every(line => typeof line === 'string') || typeof value.version !== 'string' || !VERSION.test(value.version)
      || !whole(value.reports, 1)) return null;
  return { gladiatorId: value.gladiatorId, pet: value.pet, ownerName: value.ownerName, name: value.name, lines: value.lines as string[],
    version: value.version, reports: value.reports };
}

/** The store's answer to a pets action, rebuilt from that action's expected keys only; null when it is not a success of that action. */
export function rebuildPetsAnswer(action: PetsRequest['action'], raw: unknown): PetsAnswer | null {
  if (!object(raw) || raw.ok !== true) return null;
  if (action === 'list') {
    if (!Array.isArray(raw.pets)) return null;
    const pets = raw.pets.map(reportedPetOf);
    return pets.every(pet => pet !== null) ? { ok: true, pets: pets as ReportedPet[] } : null;
  }
  const outcome = action === 'clear' ? 'cleared' : 'kept';
  return raw.outcome === outcome && whole(raw.reports, 1) ? { ok: true, outcome, reports: raw.reports } : null;
}
