// The frames of a pet, in its own colors or a worn coat (2.0.7). Pure reading of the manifest: no Phaser, no React.
import type { AssetManifest, Direction } from './assets';

export type PetAction = 'idle' | 'walk' | 'sit';
/** `frames` are frame names in `atlas`; `frameMs` is the loop's mean frame time (a loop's own timing is in `manifest.animations`). */
export type PetFrames = { atlas: string; frames: string[]; frameMs: number; flipX: boolean };

/** Null for a pet the manifest does not know. A coat it does not know draws the pet's own colors. */
export function petFrames(manifest: AssetManifest, pet: string, coat: string | null, action: PetAction, dir: Direction): PetFrames | null {
  const entry = manifest.pets.find(candidate => candidate.id === pet);
  if (!entry) return null;
  const layer = coat !== null && Object.hasOwn(entry.coats, coat) ? entry.coats[coat].layer : `pet-${entry.id}`;
  const { source, flipX } = manifest.directions[dir];
  const animation = manifest.animations[`${layer}/${action}/${source}`];
  const frameMs = Math.round(animation.durationsMs.reduce((total, ms) => total + ms, 0) / animation.durationsMs.length);
  return { atlas: animation.atlas, frames: animation.frames, frameMs, flipX };
}
