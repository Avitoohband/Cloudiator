// What this device has seen of the player's party and which invites it put off (2.0.6 Task 21), per gladiator, kept across a reload. The party
// bar (`party-bar.ts`) compares the party read with the seen snapshot to tell news, and skips the invites in the "later" list. The device's storage
// may be missing, blocked or hold garbage: every read and write is guarded; broken storage reads as nothing seen, and where a write is refused the
// page's own memory answers (for the page's life), as `stamina-dismissals.ts` does.
import type { PartySeen } from './party-bar';

export const PARTY_SEEN_KEY = 'cloudiator.party-seen.v1';
export const PARTY_LATER_KEY = 'cloudiator.party-invites-later.v1';
/** The newest invites kept per gladiator. */
const KEEP = 20;

type Kept<T> = { value: T; stored: boolean };
const memory: { seen: Map<string, Kept<PartySeen | null>>; later: Map<string, Kept<string[]>> } = { seen: new Map(), later: new Map() };

function readObject(key: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function writeObject(key: string, value: Record<string, unknown>): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
function validSeen(value: unknown): PartySeen | null {
  if (typeof value !== 'object' || value === null) return null;
  const item = value as Record<string, unknown>;
  if (!isText(item.partyId) || !Number.isSafeInteger(item.slotIndex) || !isText(item.leaderId) || typeof item.leaderName !== 'string' || !Array.isArray(item.accepted)) return null;
  const accepted = item.accepted.flatMap(entry => {
    const one = entry as Record<string, unknown> | null;
    return one && typeof one === 'object' && isText(one.id) && typeof one.name === 'string' ? [{ id: one.id, name: one.name }] : [];
  });
  return { partyId: item.partyId, ...(isText(item.dungeonId) ? { dungeonId: item.dungeonId } : {}), slotIndex: item.slotIndex as number,
    leaderId: item.leaderId, leaderName: item.leaderName, accepted, ...(item.left === true ? { left: true as const } : {}) };
}

/** The party this device last saw for the gladiator, or null (nothing seen, or storage that is broken). */
export function readSeen(gladiatorId: string): PartySeen | null {
  const kept = memory.seen.get(gladiatorId);
  if (kept && !kept.stored) return kept.value;
  return validSeen(readObject(PARTY_SEEN_KEY)?.[gladiatorId]);
}

/** Remembers `seen` (null: no party) as the last thing seen. Never throws. */
export function writeSeen(gladiatorId: string, seen: PartySeen | null): void {
  const rest = { ...readObject(PARTY_SEEN_KEY) };
  if (seen) rest[gladiatorId] = seen; else delete rest[gladiatorId];
  memory.seen.set(gladiatorId, { value: seen, stored: writeObject(PARTY_SEEN_KEY, rest) });
}

const listeners = new Set<() => void>();
/** Calls `listener` when the player's own leave changes what this device has seen (`markLeft`); returns how to stop. */
export function onPartySeen(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The gladiator is leaving the party this device last saw for it (`left`), or is not after all (the server refused): its end is then their own
 * doing, never "… cancelled the party". Marked before the command goes out, because a poll can bring the read without the party before the answer.
 */
export function markLeft(gladiatorId: string, partyId: string, left: boolean): void {
  const seen = readSeen(gladiatorId);
  if (seen?.partyId !== partyId || !!seen.left === left) return;
  const { left: _, ...rest } = seen;
  writeSeen(gladiatorId, left ? { ...rest, left } : rest);
  for (const listener of [...listeners]) listener();
}

/** The invite ids the player put off ("Later") on this device. */
export function readLater(gladiatorId: string): Set<string> {
  const kept = memory.later.get(gladiatorId);
  if (kept && !kept.stored) return new Set(kept.value);
  const list = readObject(PARTY_LATER_KEY)?.[gladiatorId];
  return new Set(Array.isArray(list) ? list.filter(isText).slice(-KEEP) : []);
}

/** Puts `inviteId` off: in memory first, then stored if the device lets it; the newest 20 per gladiator are kept. Never throws. */
export function putOff(gladiatorId: string, inviteId: string): void {
  const list = [...[...readLater(gladiatorId)].filter(id => id !== inviteId), inviteId].slice(-KEEP);
  memory.later.set(gladiatorId, { value: list, stored: writeObject(PARTY_LATER_KEY, { ...readObject(PARTY_LATER_KEY), [gladiatorId]: list }) });
}

/** Tests only: forget this page's memory (a reload). */
export function resetPartySeenMemory(): void { memory.seen.clear(); memory.later.clear(); }
