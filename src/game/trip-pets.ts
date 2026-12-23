// The pets that come along on a trip, drawn in a trip's scene (2.0.7, plan Task 11): the expedition and Deep scene, the dungeon scene
// and the whole-trip replay's camp chapters. The scene says where each pet is this frame (its feet in screen px, from the pure trail,
// src/game/pet-trail.ts); this layer draws it from the atlas its manifest record names, loading that atlas the first time a trip draws
// such a pet, once (ruling R3: the owl's own `owl`, the others' `pets`), and draws nothing for a pet whose atlas cannot load (the trip
// itself never breaks). Frames run on each frame's own time from the manifest (the owl blinks 900/140/700/900 ms). With reduced motion
// a pet holds its first frame. The pets' bubbles, buttons, ring, hearts and hop are the camp's own (src/game/camp-life-scene.ts,
// without its evening crowd): a hover, a tap or a pet's keyboard button opens its bubble, as in the camp (Task 10).
import type * as PhaserNS from 'phaser';
import type { PetId } from '@domain/pets';
import type { AssetManifest, Direction } from './assets';
import { CampLifeScene, type DrawnPet, type PetControl } from './camp-life-scene';
import type { TalkFrame } from './camp-scene';
import type { Point } from './iso';
import { loadPetAtlas } from './look-art';
import { petLoop, type PetAction } from './pet-art';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;

/** Whose pet comes along on the trip, as its trip row started it (the pet and coat of that moment), and whose name it carries. */
export type TripPetLook = { gladiatorId: string; pet: PetId; coat: string | null; ownerName: string; own: boolean };
/** A pet where the scene puts it this frame: its feet in screen px, where it faces, what it does, its hop (art px) and its opacity. */
export type PlacedPet = TripPetLook & { feet: Point; facing: Direction; action: PetAction; hop: number; alpha: number };
export type TripPetHooks = { onControls(controls: readonly PetControl[]): void; onTalk(frame: TalkFrame | null): void };
export type TripPetDebug = {
  gladiatorId: string; pet: PetId; coat: string | null; atlas: string; frame: string; action: PetAction; facing: Direction;
  x: number; y: number; hop: number; alpha: number; visible: boolean; depth: number; flipX: boolean;
};

/** A drag longer than this (CSS px) is no tap. */
const TAP_SLOP = 8;

function loopFrame(durations: readonly number[], t: number): number {
  const total = durations.reduce((sum, ms) => sum + ms, 0);
  let local = total > 0 ? ((t % total) + total) % total : 0;
  for (let i = 0; i < durations.length; i += 1) {
    if (local < durations[i]) return i;
    local -= durations[i];
  }
  return durations.length - 1;
}

export function createTripPetLayer(P: Phaser, scene: PhaserNS.Scene, deps: {
  manifest: AssetManifest; atlasData: Record<string, unknown>; assetBase: string;
  /** The scene can still draw (not destroyed, not failed): a load that finishes later is kept only then. */
  live(): boolean;
  hooks?: TripPetHooks | null;
}) {
  const { manifest } = deps;
  const sprites = new Map<string, { sprite: Sprite; placed: PlacedPet; atlas: string; frame: string; flipX: boolean }>();
  /** Atlases being loaded or that failed: a failed one draws none of its pets, and is never asked again. */
  const loads = new Map<string, 'loading' | 'failed'>();
  let pointer: Point | null = null;
  let inGame = true;
  let blocked = false;
  const life = deps.hooks ? new CampLifeScene(scene, manifest, {
    onControls: controls => deps.hooks?.onControls(controls),
    onTalk: frame => deps.hooks?.onTalk(frame),
    onOpen: () => undefined,
    talking: () => false,
  }, { crowd: false }) : null;
  const options = { compact: false, reduced: false, synced: false, blocked: false, pointer: null as Point | null, now: 0, elapsed: 0, delta: 0 };
  const none = () => false;

  const input = scene.input;
  input.on(P.Input.Events.GAME_OUT, () => { inGame = false; });
  input.on(P.Input.Events.GAME_OVER, () => { inGame = true; });
  input.on(P.Input.Events.POINTER_MOVE, (p: PhaserNS.Input.Pointer) => { pointer = p.wasTouch || p.isDown ? null : { x: p.x, y: p.y }; });
  input.on(P.Input.Events.POINTER_UP, (p: PhaserNS.Input.Pointer) => {
    if (!life || blocked || P.Math.Distance.Between(p.downX, p.downY, p.upX, p.upY) > TAP_SLOP) return;
    // A press on a pet opens its bubble (a tap keeps it until a tap elsewhere) or says its next line; a press elsewhere closes it.
    const id = life.petAt({ x: p.x, y: p.y }, p.wasTouch);
    if (id) life.tap(id, p.wasTouch);
    else life.dismiss();
  });

  /** Whether an atlas is in; one that is not is fetched the first time it is needed, once. */
  function ready(key: string): boolean {
    if (scene.textures.exists(key)) return true;
    if (loads.has(key)) return false;
    loads.set(key, 'loading');
    loadPetAtlas(scene, manifest, deps.atlasData, deps.assetBase, key)
      .then(() => { if (deps.live()) loads.delete(key); }, () => { loads.set(key, 'failed'); });
    return false;
  }

  return {
    /** Draws this frame's pets (none: every pet goes), then the bubbles' side for the ones drawn. */
    update(placed: readonly PlacedPet[], frame: { reduced: boolean; now: number; delta: number; camera: PhaserNS.Cameras.Scene2D.Camera; hidden?: boolean }) {
      const wanted = new Set<string>();
      const drawn: DrawnPet[] = [];
      for (const pet of placed) {
        const loop = petLoop(manifest, pet.pet, pet.coat, pet.action, pet.facing);
        if (!loop || !ready(loop.atlas) || pet.alpha <= 0 || frame.hidden) continue;
        wanted.add(pet.gladiatorId);
        const name = loop.frames[frame.reduced ? 0 : loopFrame(loop.durationsMs, frame.now)];
        let entry = sprites.get(pet.gladiatorId);
        if (!entry) {
          entry = { sprite: scene.add.sprite(0, 0, loop.atlas, name), placed: pet, atlas: loop.atlas, frame: name, flipX: loop.flipX };
          sprites.set(pet.gladiatorId, entry);
        } else if (entry.sprite.texture.key !== loop.atlas) entry.sprite.setTexture(loop.atlas, name);
        const anchor = manifest.atlases[loop.atlas].frames[name];
        const y = pet.feet.y - (frame.reduced ? 0 : pet.hop);
        entry.sprite.setFrame(name).setOrigin(anchor.anchorX / anchor.w, anchor.anchorY / anchor.h).setFlipX(loop.flipX)
          .setPosition(pet.feet.x, y).setDepth(pet.feet.y + 0.01).setAlpha(pet.alpha).setVisible(true);
        entry.placed = pet; entry.atlas = loop.atlas; entry.frame = name; entry.flipX = loop.flipX;
        if (pet.alpha >= 0.5) drawn.push({ gladiatorId: pet.gladiatorId, pet: pet.pet, ownerName: pet.ownerName, own: pet.own, x: pet.feet.x, y: pet.feet.y, sprite: entry.sprite });
      }
      for (const [id, entry] of sprites) if (!wanted.has(id)) { entry.sprite.destroy(); sprites.delete(id); }
      if (!life) return;
      options.reduced = frame.reduced;
      options.now = frame.now;
      options.elapsed = performance.now();
      options.delta = document.hidden ? 0 : Math.min(50, frame.delta);
      options.compact = frame.camera.width <= 640;
      options.blocked = blocked || document.hidden || !!frame.hidden;
      options.pointer = inGame && pointer ? pointer : null;
      life.update(frame.camera, options, none, none, drawn);
    },
    focus(id: string | null, open = true) { life?.focus(id, open); },
    tap(id: string) { life?.tap(id, true); },
    pet(id: string) { life?.pet(id, performance.now()); },
    hold(held: boolean) { life?.hold(held); },
    dismiss(): boolean { return life?.dismiss() ?? false; },
    /** A scene that sleeps (the other scene of the replay runs) or a paused trip: no buttons and no bubble. */
    setBlocked(next: boolean) { blocked = next; life?.setBlocked(next); },
    debug(): { pets: TripPetDebug[]; failed: string[]; life: ReturnType<CampLifeScene['debug']> | null } {
      return {
        pets: [...sprites.values()].map(({ sprite, placed, atlas, frame, flipX }) => ({ gladiatorId: placed.gladiatorId, pet: placed.pet, coat: placed.coat, atlas, frame,
          action: placed.action, facing: placed.facing, x: placed.feet.x, y: placed.feet.y, hop: placed.hop, alpha: sprite.alpha, visible: sprite.visible, depth: sprite.depth, flipX })),
        failed: [...loads].filter(([, state]) => state === 'failed').map(([key]) => key),
        life: life?.debug(performance.now()) ?? null,
      };
    },
    destroy() {
      for (const entry of sprites.values()) entry.sprite.destroy();
      sprites.clear();
    },
  };
}

export type TripPetLayer = ReturnType<typeof createTripPetLayer>;
