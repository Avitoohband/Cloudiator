import type { SupabaseClient } from '@supabase/supabase-js';
import { isPetId, type PetId, type PetWords } from '@domain/pets';
import { knownPetCoat, petWordsOf } from './looks';
import { RULES_V1 } from '@domain/rules-v1';
import { checked, GatewayReadError, GLADIATOR_ID } from './reads';

/**
 * Patch 2.0.7: the words players wrote for their pets and the pet each trip took, read on demand (spec "Rules for the builder": words never
 * enter the world snapshot; the browser remembers a read for ten minutes). Both tables are public reads (anon and signed-in, SQL74 A4/A5).
 */
export type PetRef = { gladiatorId: string; pet: PetId };
/** The pet a trip started with: `along` false when it stayed in camp; `coat` null for its own colors. */
export type TripPet = { gladiatorId: string; pet: PetId; coat: string | null; along: boolean };
/** How long read words are remembered (ms): a cleared pet shows its kind in every browser within ten minutes. */
export const PET_WORDS_MS = 600_000;
/** The most pets one words read asks for, and the most trips one trip read asks for. */
export const MAX_PET_READ = 16;

/** The key of a pet's words in a read's map: the gladiator id lowercased, then the pet. */
export const petKey = (ref: PetRef): string => `${ref.gladiatorId.toLowerCase()}:${ref.pet}`;
const noWords = (): PetWords => ({ name: null, lines: [], coat: null });
const copy = (words: PetWords): PetWords => ({ ...words, lines: [...words.lines] });
/** A missing table: an older server (before SQL74) answers PostgREST's PGRST205, or 42P01 from an older PostgREST. */
const missingTable = (error: { code?: string } | null): boolean => error?.code === 'PGRST205' || error?.code === '42P01';

/**
 * The pets a words read asks for (the fixture gateway applies the same rule): the first `MAX_PET_READ` distinct refs that name a gladiator
 * id (lowercased) and a known pet. Any other ref (an NPC, a newer server's pet) is not asked for.
 */
export function parsePetWordsRead(refs: readonly PetRef[]): PetRef[] {
  const wanted = new Map<string, PetRef>();
  for (const ref of Array.isArray(refs) ? refs : []) {
    if (wanted.size === MAX_PET_READ) break;
    if (typeof ref?.gladiatorId !== 'string' || !GLADIATOR_ID.test(ref.gladiatorId) || !isPetId(ref.pet)) continue;
    wanted.set(petKey(ref), { gladiatorId: ref.gladiatorId.toLowerCase(), pet: ref.pet });
  }
  return [...wanted.values()];
}
/**
 * The words of up to `MAX_PET_READ` pets (`parsePetWordsRead`) in one public read of `pet_words`, by `petKey`, each as `petWordsOf` reads
 * it. A pet with no row is absent (no words); nothing to ask is no request; an older server without the table answers an empty map. Any
 * other failure is `unavailable` (or `unauthenticated`), as the other public reads.
 */
export async function readPetWords(client: SupabaseClient, refs: readonly PetRef[]): Promise<Map<string, PetWords>> {
  const asked = parsePetWordsRead(refs), wanted = new Set(asked.map(petKey));
  const found = new Map<string, PetWords>();
  if (asked.length === 0) return found;
  const ids = [...new Set(asked.map(ref => ref.gladiatorId))], pets = [...new Set(asked.map(ref => ref.pet))];
  const result = await client.from('pet_words').select('gladiator_id,pet,name,lines,coat').in('gladiator_id', ids).in('pet', pets).limit(ids.length * pets.length);
  if (missingTable(result.error)) return found;
  const rows = checked(result) as unknown as { gladiator_id?: unknown; pet?: unknown }[];
  for (const row of rows) {
    if (typeof row.gladiator_id !== 'string' || !isPetId(row.pet)) continue;
    const key = petKey({ gladiatorId: row.gladiator_id, pet: row.pet });
    if (wanted.has(key)) found.set(key, petWordsOf(row.pet, row));
  }
  return found;
}

/**
 * The options of the trip pets read, checked before any request (the fixture gateway applies the same rule): at most `MAX_PET_READ` activity
 * ids, lowercased and deduped; anything else is `unavailable`.
 */
export function parseTripPetsRead(activityIds: readonly string[]): string[] {
  if (!Array.isArray(activityIds) || activityIds.length > MAX_PET_READ || activityIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))) {
    throw new GatewayReadError('unavailable');
  }
  return [...new Set(activityIds.map(id => id.toLowerCase()))];
}
type TripPetRow = { activity_id?: unknown; gladiator_id?: unknown; pet?: unknown; coat?: unknown; along?: unknown };
/** One `trip_pets` row as a trip pet, or null for a newer server's pet or a malformed row; a coat that pet lacks reads null. */
function tripPetOf(row: TripPetRow): TripPet | null {
  if (typeof row.gladiator_id !== 'string' || !GLADIATOR_ID.test(row.gladiator_id) || !isPetId(row.pet) || typeof row.along !== 'boolean') return null;
  return { gladiatorId: row.gladiator_id.toLowerCase(), pet: row.pet, coat: knownPetCoat(row.pet, row.coat), along: row.along };
}
/**
 * The pets of up to `MAX_PET_READ` trips (expeditions, The Deep, dungeons and raids, as they started: SQL74 A5), by activity id, from the
 * public `trip_pets`. A trip without a row (no pet, before 2.0.7, or a replay past its keep) is absent; so is every trip on an older server
 * without the table. Nothing to ask is no request; too many ids or a malformed one is `unavailable` first. A view draws no pet on a failure.
 */
export async function readTripPets(client: SupabaseClient, activityIds: readonly string[]): Promise<Map<string, TripPet>> {
  const ids = parseTripPetsRead(activityIds);
  const found = new Map<string, TripPet>();
  if (ids.length === 0) return found;
  const result = await client.from('trip_pets').select('activity_id,gladiator_id,pet,coat,along').in('activity_id', ids).limit(ids.length);
  if (missingTable(result.error)) return found;
  for (const row of checked(result) as unknown as TripPetRow[]) {
    const trip = tripPetOf(row), id = typeof row.activity_id === 'string' ? row.activity_id.toLowerCase() : null;
    if (trip && id && ids.includes(id)) found.set(id, trip);
  }
  return found;
}

/**
 * A finished party run as its view knows it (2.0.7, Task 11 fix round 0b): its end (the members' dungeon activities all end there, one slot
 * after the start), the server time the view reads at, and its run id when a fight stage names it.
 */
export type PartyRun = { endsAtMs: number; nowMs: number; runId: string | null };
/**
 * The options of a party run read, checked before any request (the fixture gateway applies the same rule): at most `MAX_PET_READ` gladiator
 * ids, lowercased, deduped and sorted; an end that is a whole, non-negative time whose replay keep (`RULES_V1.retention.replayMs`) stays a safe
 * integer; a finite server time, read as whole milliseconds. Anything else is `unavailable`.
 */
export function parsePartyTripsRead(gladiatorIds: readonly string[], run: PartyRun): { ids: string[]; endsAtMs: number; expiresAtMs: number; nowMs: number } {
  const endsAtMs = run?.endsAtMs, nowMs = run?.nowMs;
  if (!Array.isArray(gladiatorIds) || gladiatorIds.length > MAX_PET_READ || gladiatorIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))
    || typeof endsAtMs !== 'number' || !Number.isSafeInteger(endsAtMs) || endsAtMs < 0 || !Number.isSafeInteger(endsAtMs + RULES_V1.retention.replayMs)
    || typeof nowMs !== 'number' || !Number.isFinite(nowMs) || !Number.isSafeInteger(Math.floor(nowMs))) throw new GatewayReadError('unavailable');
  return { ids: [...new Set(gladiatorIds.map(id => id.toLowerCase()))].sort(), endsAtMs, expiresAtMs: endsAtMs + RULES_V1.retention.replayMs,
    nowMs: Math.floor(nowMs) };
}
type PartyResultRow = { activity_id?: unknown; gladiator_id?: unknown; summary?: unknown; reveal_at_ms?: unknown };
/** The run id a result summary names, if any (the public summary names none today): a string, or `false` for a malformed one. */
function namedRunId(summary: Record<string, unknown>): string | null | false {
  const dungeon = summary.dungeon !== null && typeof summary.dungeon === 'object' ? summary.dungeon as Record<string, unknown> : {};
  const named = summary.runId ?? dungeon.runId;
  return named === undefined ? null : typeof named === 'string' ? named : false;
}
/**
 * Each other member's own trip on a finished party run, by lowercase gladiator id (2.0.7, Task 11 fix round 0b). Once a run is over the world no
 * longer shows its members on it, so each member's dungeon activity is found in the public results (`recent_results`, through its gladiator
 * index): one gladiator has only one activity ending at a given moment, and a dungeon result keeps its replay to its activity's end plus seven
 * days (SQL24 onward), so the dungeon row with that expiry is the member's activity on this run. Each member settles on its own, so the
 * settlement time is no match. One read, at most a row per member, revealed by `nowMs`. A row of another kind or end, revealed later or settled
 * before the end, naming another activity or run (or one this view cannot match), or malformed adds nothing; two rows for one member add
 * neither. Nothing to ask is no request; a malformed ask is `unavailable` first; a failed read rejects, and the view then adds no ids.
 */
export async function readPartyTrips(client: SupabaseClient, gladiatorIds: readonly string[], run: PartyRun): Promise<Map<string, string>> {
  const ask = parsePartyTripsRead(gladiatorIds, run);
  const found = new Map<string, string>();
  if (ask.ids.length === 0) return found;
  const rows = checked(await client.from('recent_results').select('activity_id,gladiator_id,summary,reveal_at_ms').in('gladiator_id', ask.ids)
    .eq('summary->>resolvedKind', 'dungeon').eq('summary->replayExpiry->>expiresAtMs', String(ask.expiresAtMs))
    .lte('reveal_at_ms', ask.nowMs).limit(ask.ids.length)) as unknown as PartyResultRow[];
  const twice = new Set<string>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const summary = row?.summary !== null && typeof row?.summary === 'object' && !Array.isArray(row.summary) ? row.summary as Record<string, unknown> : null;
    const activityId = typeof row?.activity_id === 'string' && GLADIATOR_ID.test(row.activity_id) ? row.activity_id.toLowerCase() : null;
    const gladiatorId = typeof row?.gladiator_id === 'string' ? row.gladiator_id.toLowerCase() : null;
    const revealAtMs = row?.reveal_at_ms;
    if (!summary || !activityId || !gladiatorId || !ask.ids.includes(gladiatorId)) continue;
    if (typeof revealAtMs !== 'number' || !Number.isSafeInteger(revealAtMs) || revealAtMs > ask.nowMs || revealAtMs < ask.endsAtMs) continue;
    const expiry = summary.replayExpiry !== null && typeof summary.replayExpiry === 'object' ? summary.replayExpiry as Record<string, unknown> : null;
    if (summary.resolvedKind !== 'dungeon' || expiry?.state !== 'available' || expiry.expiresAtMs !== ask.expiresAtMs) continue;
    if (typeof summary.activityId !== 'string' || summary.activityId.toLowerCase() !== activityId) continue;
    const named = namedRunId(summary);
    if (named === false || (named !== null && named !== run.runId)) continue;
    if (found.has(gladiatorId) || twice.has(gladiatorId)) { found.delete(gladiatorId); twice.add(gladiatorId); continue; }
    found.set(gladiatorId, activityId);
  }
  return found;
}

/**
 * Pet words on demand, remembered for at most `PET_WORDS_MS` from when their read started (`now`). `load` asks `read` once for a pet asked
 * twice at once, and pets asked in the same moment share one read (at most `MAX_PET_READ` each); a pet the read does not answer has no words
 * (its kind shows). A failed read answers null, remembers nothing and may be asked again. `forget` drops a pet at once (the owner saved its
 * words): a read that started before it is never remembered over the next one. Every answer is the caller's own copy.
 */
export function createPetWords(read: (refs: PetRef[]) => Promise<Map<string, PetWords>>, now: () => number) {
  const remembered = new Map<string, { words: PetWords; atMs: number }>();
  /** The newest load of each pet still waiting for its read; its answer is shared, never handed out uncopied. */
  const loading = new Map<string, Promise<PetWords | null>>();
  let queue: { ref: PetRef; key: string; settle: (words: PetWords | null) => void; pending: Promise<PetWords | null> }[] = [];
  function send(batch: typeof queue) {
    const atMs = now();
    const done = (answer: (key: string) => PetWords | null) => {
      for (const { key, settle, pending } of batch) {
        const words = answer(key);
        // Only the newest load of a pet lands: `forget` (or a later load after it) has replaced an older one.
        if (loading.get(key) === pending) {
          loading.delete(key);
          if (words) remembered.set(key, { words: copy(words), atMs });
        }
        settle(words);
      }
    };
    // A read that throws, fails or answers something unreadable is a failure: every pet of the batch answers null.
    Promise.resolve().then(() => read(batch.map(item => item.ref)))
      .then(found => done(key => found.get(key) ?? noWords())).catch(() => done(() => null));
  }
  function flush() {
    const batch = queue;
    queue = [];
    for (let start = 0; start < batch.length; start += MAX_PET_READ) send(batch.slice(start, start + MAX_PET_READ));
  }
  function get(ref: PetRef): PetWords | null {
    const key = petKey(ref), entry = remembered.get(key);
    if (!entry) return null;
    if (now() - entry.atMs > PET_WORDS_MS) { remembered.delete(key); return null; }
    return copy(entry.words);
  }
  return {
    get,
    load(ref: PetRef): Promise<PetWords | null> {
      const known = get(ref);
      if (known) return Promise.resolve(known);
      const key = petKey(ref);
      let pending = loading.get(key);
      if (!pending) {
        let settle!: (words: PetWords | null) => void;
        pending = new Promise<PetWords | null>(resolve => { settle = resolve; });
        if (queue.length === 0) queueMicrotask(flush);
        queue.push({ ref: { gladiatorId: ref.gladiatorId.toLowerCase(), pet: ref.pet }, key, settle, pending });
        loading.set(key, pending);
      }
      return pending.then(words => words && copy(words));
    },
    forget(ref: PetRef): void {
      const key = petKey(ref);
      remembered.delete(key);
      loading.delete(key);
    },
  };
}

export type PetWordsMemory = ReturnType<typeof createPetWords>;
const memories = new WeakMap<object, PetWordsMemory>();
/**
 * The one memory of pets' words per gateway (2.0.7 Task 9): the camp's bubbles and the Pets screen share it, so a save's `forget` and fresh
 * read reach every surface. Null for a gateway without the words read (an older or a test gateway).
 */
export function petWordsFor(gateway: { petWords?(refs: readonly PetRef[]): Promise<Map<string, PetWords>> }): PetWordsMemory | null {
  const read = gateway.petWords;
  if (!read) return null;
  let memory = memories.get(gateway);
  if (!memory) {
    memory = createPetWords(refs => read.call(gateway, refs), () => Date.now());
    memories.set(gateway, memory);
  }
  return memory;
}
