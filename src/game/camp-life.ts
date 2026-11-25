import { slotAt } from '@domain/clock';
import { RULES_V1 } from '@domain/rules-v1';
import type { CampAnimalId, Direction, TilePoint } from './assets';
import { facingFor } from './paths';

export type { CampAnimalId } from './assets';

export const CAMP_ANIMAL_COPY = {
  cat: { action: 'Pet cat', line: 'The cat purrs.' },
  dog: { action: 'Pet dog', line: 'The dog wags its tail.' },
  rabbit: { action: 'Pet rabbit', line: 'The rabbit twitches its nose.' },
  bird: { action: 'Pet bird', line: 'The bird chirps.' },
} as const satisfies Record<CampAnimalId, { action: string; line: string }>;
export const CAMP_ANIMAL_IDS = Object.keys(CAMP_ANIMAL_COPY) as CampAnimalId[];

const REST_MS = 1_200;
const STEP_MS = 2_000;
export const PET_REACTION_MS = 2_000;

export function ambientEvening(nowMs: number, synced: boolean): number | null {
  if (!synced || !Number.isFinite(nowMs) || nowMs < 0) return null;
  const slot = slotAt(Math.floor(nowMs));
  return slot.phase === 'evening' ? Math.floor(slot.index / RULES_V1.clock.phases.length) : null;
}

export function crowdCivilianIndex(day: number, post: number, lookCount: number): number {
  return (day + post) % lookCount;
}

export type RoutePose = TilePoint & { facing: Direction; moving: boolean };

/** Take the authored path out and back, resting at both ends. The output belongs to the scene pool. */
export function sampleAnimalRoute(points: readonly TilePoint[], elapsedMs: number, reduced: boolean, out: RoutePose): void {
  const first = points[0], last = points.length - 1;
  const legMs = REST_MS + last * STEP_MS;
  const cycleMs = reduced ? 0 : elapsedMs % (2 * legMs);
  const returning = cycleMs >= legMs;
  const legTime = cycleMs % legMs;
  if (last === 0 || legTime < REST_MS) {
    const end = returning ? points[last] : first;
    const toward = points[returning ? last - 1 : 1] ?? end;
    out.x = end.x;
    out.y = end.y;
    out.facing = facingFor(toward.x - end.x, toward.y - end.y);
    out.moving = false;
    return;
  }
  const step = (legTime - REST_MS) / STEP_MS;
  const index = Math.floor(step);
  const fraction = step - index;
  const a = points[returning ? last - index : index];
  const b = points[returning ? last - index - 1 : index + 1];
  out.x = a.x + (b.x - a.x) * fraction;
  out.y = a.y + (b.y - a.y) * fraction;
  out.facing = facingFor(b.x - a.x, b.y - a.y);
  out.moving = true;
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

/** A single local reaction on real elapsed time, independent of display clock freezes and reconciliation. */
export class PetReaction {
  private id: CampAnimalId | null = null;
  startedAt = 0;
  sequence = 0;

  active(now: number): CampAnimalId | null {
    if (now - this.startedAt >= PET_REACTION_MS) this.dismiss();
    return this.id;
  }

  start(id: CampAnimalId, now: number): boolean {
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
