// The frames of a pet, in its own colors or a worn coat (2.0.7). Pure reading of the manifest: no Phaser, no React.
import type { AssetManifest, Direction } from './assets';

export type PetAction = 'idle' | 'walk' | 'sit';
/** The parts of the manifest a pet's frames are read from (the raw manifest file has them too, so a DOM sprite needs no atlas data). */
export type PetManifest = Pick<AssetManifest, 'pets' | 'directions' | 'animations'>;
/** `frames` are frame names in `atlas`; `frameMs` is the loop's mean frame time (a loop's own timing is in `manifest.animations`). */
export type PetFrames = { atlas: string; frames: string[]; frameMs: number; flipX: boolean };
/** A loop with each frame's own time (the owl's idle is 900/140/700/900 ms), for a sprite that plays it. */
export type PetLoop = { atlas: string; frames: string[]; durationsMs: number[]; flipX: boolean };

/** Null for a pet the manifest does not know. A coat it does not know draws the pet's own colors. */
export function petLoop(manifest: PetManifest, pet: string, coat: string | null, action: PetAction, dir: Direction): PetLoop | null {
  const entry = manifest.pets.find(candidate => candidate.id === pet);
  if (!entry) return null;
  const layer = coat !== null && Object.hasOwn(entry.coats, coat) ? entry.coats[coat].layer : `pet-${entry.id}`;
  const { source, flipX } = manifest.directions[dir];
  const animation = manifest.animations[`${layer}/${action}/${source}`];
  return { atlas: animation.atlas, frames: animation.frames, durationsMs: animation.durationsMs, flipX };
}

/** Null for a pet the manifest does not know. A coat it does not know draws the pet's own colors. */
export function petFrames(manifest: PetManifest, pet: string, coat: string | null, action: PetAction, dir: Direction): PetFrames | null {
  const loop = petLoop(manifest, pet, coat, action, dir);
  if (!loop) return null;
  const frameMs = Math.round(loop.durationsMs.reduce((total, ms) => total + ms, 0) / loop.durationsMs.length);
  return { atlas: loop.atlas, frames: loop.frames, frameMs, flipX: loop.flipX };
}
