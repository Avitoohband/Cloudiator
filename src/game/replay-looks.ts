// How a battle replay gets its gladiators' looks. The replay finds each gladiator's chosen look by id from the public
// actor reads; the battle scene is built once from whatever has arrived by then and never re-skins, so the replay
// waits for the looks (at most 1.5 s) before it mounts the scene, and on a failure or a timeout draws the legacy look.
// Pure (no React, no Phaser, no network): the viewport host runs `loadLooks`, a gateway supplies the reader.
import type { WornExtras } from '@contracts/reads';
import { validAppearance, type Appearance } from '@domain/appearance';
import { isSkinId, type SkinId } from '@domain/skins';
import { wornExtrasOf } from '../lib/api/looks';

/**
 * The current look for a known gladiator. A null skin draws normal gear. A null appearance uses the legacy body. `extras` (2.0.4)
 * are the worn weapon skin, dyes with their end times and eyes; the stage draws `activeExtras(extras, now)`. Older looks have none.
 */
export type ReplayLook = { appearance: Appearance | null; skin: SkinId | null; extras?: WornExtras };
/** Also accepts appearance-only snapshots from camp, practice and older recorded spar recipes. */
export type ReplayLookValue = Appearance | ReplayLook | null;
export type LookMap = ReadonlyMap<string, ReplayLookValue>;
/** Reads the looks of the given gladiators (one batched public read); an id it cannot find is left out of the answer. */
export type LookReader = (ids: readonly string[]) => Promise<LookMap>;
/** What a replay may be given: the looks its caller already holds, and a reader for the rest. Without a reader the rest are legacy. */
export type LookSource = { known?: LookMap | null; read?: LookReader | null };

/** The longest a replay waits for its fighters' looks before it mounts with the legacy look for the rest. */
export const LOOKS_TIMEOUT_MS = 1500;
/** A battle has two participants; a caller may pass a few more. Anything beyond is not read. */
export const MAX_LOOK_IDS = 16;

/**
 * The gladiators in the given battles (a replay's, an expedition's encounters), once each: an NPC fallback or a creature has no
 * gladiator id and keeps its own art.
 */
export function lookIdsFor(...logs: readonly { participants: readonly { gladiatorId: string | null }[] }[]): string[] {
  const ids = new Set<string>();
  for (const log of logs) for (const p of log.participants) if (p.gladiatorId) ids.add(p.gladiatorId);
  return [...ids];
}

const isCurrentLook = (value: ReplayLookValue | undefined): value is ReplayLook =>
  !!value && typeof value === 'object' && 'appearance' in value;

/** Normalize the current read and appearance-only snapshots before rendering. Extras are kept, parsed like any public look. */
export function replayLookOf(value: ReplayLookValue | undefined): ReplayLook {
  if (isCurrentLook(value)) return {
    appearance: validAppearance(value.appearance) ? value.appearance : null,
    skin: isSkinId(value.skin) ? value.skin : null,
    ...(value.extras !== undefined ? { extras: wornExtrasOf(value.extras) } : {}),
  };
  return { appearance: validAppearance(value) ? value : null, skin: null };
}

/**
 * The looks of world actors a caller already holds. An actor from before M24 (or a cached one) has no `appearance` key, and
 * an invalid one is not drawn from either: both are the legacy look (null), which is also what `lookFor` draws.
 */
export function appearancesOf(actors: readonly { gladiatorId: string; appearance?: unknown }[] | null | undefined): Map<string, Appearance | null> {
  const looks = new Map<string, Appearance | null>();
  for (const actor of actors ?? []) looks.set(actor.gladiatorId, validAppearance(actor.appearance) ? actor.appearance : null);
  return looks;
}

/**
 * Settle once from a bounded read. A fresh skin read includes the ids the caller already has and uses their normal appearance
 * on failure or timeout. A late answer is dropped so the scene holds one look. `cancel` drops the result and clears the timeout.
 */
export function loadLooks({ ids, known, read, timeoutMs = LOOKS_TIMEOUT_MS, refreshSkin = false, onSettled }: LookSource & {
  ids: readonly string[]; timeoutMs?: number; refreshSkin?: boolean; onSettled: (looks: LookMap) => void;
}): { cancel(): void } {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wanted = [...new Set(ids)].slice(0, MAX_LOOK_IDS);
  const have = new Map<string, ReplayLookValue>();
  for (const id of wanted) if (known?.has(id)) {
    const value = known.get(id), look = replayLookOf(value);
    have.set(id, !refreshSkin && isCurrentLook(value) ? look : look.appearance);
  }
  const pending = refreshSkin ? wanted : wanted.filter(id => !have.has(id));
  const settle = (answer?: LookMap) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    const looks = new Map(have);
    if (answer) for (const id of pending) if (answer.has(id)) {
      const value = answer.get(id), look = replayLookOf(value);
      looks.set(id, isCurrentLook(value) ? look : look.appearance);
    }
    onSettled(looks);
  };
  const cancel = () => { done = true; clearTimeout(timer); };
  if (!pending.length || !read) {
    queueMicrotask(() => settle());
    return { cancel };
  }
  timer = setTimeout(() => settle(), timeoutMs);
  // Asked one tick later, so a load cancelled at once (a development remount of the effect) never sends a read.
  Promise.resolve().then(() => (done ? undefined : read(pending))).then(settle, () => settle());
  return { cancel };
}
