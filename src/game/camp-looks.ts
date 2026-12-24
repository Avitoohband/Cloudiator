// 2.0.8 (plan Task 5, ruling R5): the cut the camp draws a woman in armor in. Her sheet is not in the camp's bootstrap; the camp asks
// for it the first time someone it draws wears her cut (`campNeedsHer`), draws the shared cut while it loads, and keeps the shared
// cut for the visit when it fails. A man's look, and a woman's without armor, are the same in both cuts.
import type { PublicActor } from '@contracts/reads';
import { planActorRoutine, spriteLayers, type ActorRoutine, type Cut } from './actors';
import type { AssetManifest } from './assets';
import { layerAtlas } from './gear-looks';
import type { AtlasState } from './on-demand-atlases';

/** Her cut once her sheet is in; the shared cut while it is absent, loading or failed. */
export function campCut(sheet: AtlasState): Cut {
  return sheet === 'in' ? 'her' : 'shared';
}

/** A gladiator's camp routine with the look in the cut her sheet allows (only the look depends on it). */
export function campRoutine(actor: PublicActor, slotIndex: number, manifest: AssetManifest, nowMs: number, sheet: AtlasState): ActorRoutine {
  return planActorRoutine(actor, slotIndex, manifest, nowMs, campCut(sheet));
}

/** Whether someone the camp draws (not away, not resting at home) wears her cut, awake or asleep, so the camp needs her sheet. */
export function campNeedsHer(actors: readonly PublicActor[], slotIndex: number, manifest: AssetManifest, nowMs: number): boolean {
  const her = manifest.actors.gladiator.her.atlas;
  return actors.some(actor => {
    if (actor.resting) return false;
    const routine = planActorRoutine(actor, slotIndex, manifest, nowMs, 'her');
    return routine.zone !== null && spriteLayers(routine).some(id => layerAtlas(id, manifest) === her);
  });
}
