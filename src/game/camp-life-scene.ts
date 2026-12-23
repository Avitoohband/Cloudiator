// Camp life in the scene: the evening crowd at the rear posts, and since 2.0.7 the pets' side of the camp (approved mockup
// logs/pets-20261222/pet-mockup.html, screen 2): each pet on screen gets a keyboard button the page draws, a hover or a tap opens its
// bubble (the page fills in its words), Pet shows hearts and a little hop for 2 s, and a gold ring marks the pet under the pointer or the
// keyboard. The camp scene draws the pets themselves (src/game/camp-scene.ts `updatePets`) and hands them here each frame.
import type * as Phaser from 'phaser';
import { RULES_V1 } from '@domain/rules-v1';
import type { PetId } from '@domain/pets';
import type { AnimationDef, AssetManifest, Direction } from './assets';
import { ambientEvening, crowdCivilianIndex, PET_REACTION_MS, PetReaction, selectAmbient } from './camp-life';
import type { Point, Rect } from './iso';
import type { TalkFrame } from './camp-scene';

/** A pet's keyboard button over the camp: who it is, and its centre and side in canvas CSS px (the page draws it, src/game/GameViewport.tsx). */
export type PetControl = { gladiatorId: string; pet: PetId; ownerName: string; own: boolean; x: number; y: number; size: number; visible: boolean };
/** A pet the camp drew this frame: whose it is and where its feet are (world px). Its reaction lifts its sprite. */
export type DrawnPet = { gladiatorId: string; pet: PetId; ownerName: string; own: boolean; x: number; y: number;
  sprite: { x: number; y: number; setPosition(x: number, y: number): unknown } };
type Hooks = {
  /** Every frame: the controls of the pets on screen (and once more, hidden, for a pet that has gone). */
  onControls(controls: readonly PetControl[]): void;
  /** The open pet bubble's frame while it changes, then null once it closes. */
  onTalk(frame: TalkFrame | null): void;
  /** A pet's bubble opened: an NPC's bubble closes (one bubble at a time). */
  onOpen(): void;
  /**
   * Whether an NPC's bubble is open. A pet under the pointer then only gets its ring, as an NPC under the pointer does, and never closes
   * it (a merchant's stays until dismissed, 2.0.2); a click, a tap or the keyboard on the pet opens the pet's bubble in its place.
   */
  talking(): boolean;
};

type Sprite = Phaser.GameObjects.Sprite;
type Image = Phaser.GameObjects.Image;
type Camera = Phaser.Cameras.Scene2D.Camera;
type Crowd = { id: string; sprite: Sprite; facing: Direction; x: number; y: number; npcId: string; animation: AnimationDef | null; hit: Rect };
type Options = {
  compact: boolean; reduced: boolean; synced: boolean; blocked: boolean;
  pointer: Point | null; now: number; elapsed: number; delta: number;
};
type Open = { id: string; seq: number; sticky: boolean; closeAt: number | null };

const HALF_W = 32;
const HALF_H = 16;
/** A pet's body centre above its feet, and the top of its head, in art px (the pets are up to 40 art px across). */
const PET_LIFT = 18;
const PET_TOP = 40;
const PET_ART = 40;
/** A pet's tap and hover area: at least 44 CSS px a side (spec: "a pet's tap area is at least 44 px on a phone"). */
const PET_AREA = 44;
/** A bubble the pointer has left closes this long after (ms), unless the pointer reaches the bubble first. */
const CLOSE_MS = 260;
/** The mockup's hearts: three, 8 art px apart, rising 16 art px from 27 above the feet; and the hop, up to 4 art px in the first second. */
const HEART = 'pet-heart';
const HEART_ROWS = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
const HOP = 4;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

function frameAt(animation: AnimationDef, elapsed: number, still: boolean): string {
  if (still) return animation.frames[0];
  let duration = 0;
  for (const time of animation.durationsMs) duration += time;
  let cursor = animation.loop ? elapsed % duration : Math.min(elapsed, duration - 1);
  for (let i = 0; i < animation.frames.length; i += 1) {
    cursor -= animation.durationsMs[i];
    if (cursor < 0) return animation.frames[i];
  }
  return animation.frames[0];
}

/** The 7 x 6 pixel heart (the mockup's colours), made once per game. */
function ensureHeart(scene: Phaser.Scene) {
  if (scene.textures.exists(HEART)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 7; canvas.height = 6;
  const g = canvas.getContext('2d')!;
  HEART_ROWS.forEach((row, y) => [...row].forEach((cell, x) => {
    if (cell !== '#') return;
    g.fillStyle = y < 2 && x < 3 ? '#ff9aa8' : '#e8475f';
    g.fillRect(x, y, 1, 1);
  }));
  scene.textures.addCanvas(HEART, canvas);
}

/** Fixed scene-local scenery pool and the pets' controls, bubble and reaction. */
export class CampLifeScene {
  private readonly crowd: Crowd[];
  private readonly ring: Phaser.GameObjects.Ellipse;
  private readonly hearts: Image[];
  private readonly reaction = new PetReaction();
  private readonly pool = new Map<string, PetControl>();
  private readonly list: PetControl[] = [];
  private pets: readonly DrawnPet[] = [];
  private open: Open | null = null;
  private seq = 0;
  private focusId: string | null = null;
  private held = false;
  private hover: string | null = null;
  /** The pet under the pointer when its bubble was closed (Escape, a press elsewhere): it opens again only once the pointer has left it. */
  private hushed: string | null = null;
  private ringId: string | null = null;
  private announced: string | null = null;
  private evening: number | null = null;
  private clockSlot: number | null = null;
  private shownCrowd = 0;
  private blocked = false;

  /**
   * `crowd` false (2.0.7, plan Task 11): only the pets' side, for a trip's scene (an expedition, the Deep, a dungeon and the whole-trip
   * replay's camp chapters), where no evening crowd stands.
   */
  constructor(private readonly scene: Phaser.Scene, private readonly manifest: AssetManifest, private readonly hooks: Hooks, { crowd = true }: { crowd?: boolean } = {}) {
    const { campLife } = manifest;
    this.crowd = !crowd ? [] : campLife.crowdPosts.map((post, index) => {
      const x = (post.x - post.y) * HALF_W, y = (post.x + post.y + 1) * HALF_H;
      const sprite = scene.add.sprite(x, y, 'npcs').setDepth(y).setVisible(false);
      return { id: `crowd-${index}`, sprite, facing: post.facing, x: post.x, y: post.y, npcId: '', animation: null,
        hit: { x: x - 14, y: y - 44, width: 28, height: 46 } };
    });
    this.ring = scene.add.ellipse(0, 0, 26, 10).setStrokeStyle(2, 0xf2c66b).setAlpha(0.95).setVisible(false);
    ensureHeart(scene);
    this.hearts = [0, 1, 2].map(() => scene.add.image(0, 0, HEART).setVisible(false));
  }

  update(camera: Camera, options: Options, occupied: (box: Rect) => boolean, occluded: (x: number, y: number) => boolean, pets: readonly DrawnPet[]) {
    this.setBlocked(options.blocked);
    const cap = options.compact ? 2 : 4;
    const { worldView: view, zoom } = camera;
    this.updatePets(camera, options, occluded, pets);

    // Consider clock corrections and missed slots immediately without allocating a slot window every frame.
    const clockSlot = options.synced ? Math.floor(options.now / RULES_V1.clock.slotMs) : null;
    if (clockSlot !== this.clockSlot) {
      this.clockSlot = clockSlot;
      const day = ambientEvening(options.now, options.synced);
      if (day !== this.evening) this.setEvening(day);
    }
    const day = this.evening;
    let crowdEligible = 0;
    if (day !== null) for (let i = 0; i < this.crowd.length; i += 1) {
      const guest = this.crowd[i];
      if (guest.animation && overlaps(guest.hit, view) && !occupied(guest.hit)) crowdEligible |= 1 << i;
    }
    this.shownCrowd = selectAmbient(crowdEligible, this.shownCrowd, 0, cap);
    for (let i = 0; i < this.crowd.length; i += 1) {
      const guest = this.crowd[i];
      const selected = (this.shownCrowd & (1 << i)) !== 0;
      if (guest.sprite.visible !== selected) guest.sprite.setVisible(selected);
      if (!selected || !guest.animation) continue;
      const frame = frameAt(guest.animation, options.elapsed + i * 751, options.reduced);
      if (guest.sprite.frame.name !== frame) guest.sprite.setFrame(frame);
    }
    void zoom;
  }

  /** The pets' controls, the hovered or focused pet's ring, the open bubble and the reaction, for the pets drawn this frame. */
  private updatePets(camera: Camera, options: Options, occluded: (x: number, y: number) => boolean, pets: readonly DrawnPet[]) {
    const { worldView: view, zoom } = camera;
    this.pets = pets;
    const list = this.list;
    list.length = 0;
    for (const pet of pets) {
      let control = this.pool.get(pet.gladiatorId);
      if (!control) {
        control = { gladiatorId: pet.gladiatorId, pet: pet.pet, ownerName: pet.ownerName, own: pet.own, x: 0, y: 0, size: 0, visible: false };
        this.pool.set(pet.gladiatorId, control);
      }
      control.pet = pet.pet; control.ownerName = pet.ownerName; control.own = pet.own;
      control.x = (pet.x - view.x) * zoom;
      control.y = (pet.y - PET_LIFT - view.y) * zoom;
      control.size = Math.max(PET_AREA, PET_ART * zoom);
      control.visible = !this.blocked && control.x >= 0 && control.y >= 0 && control.x < camera.width && control.y < camera.height && !occluded(pet.x, pet.y);
      list.push(control);
    }
    // A pet that has gone (its owner left, or it walked out of the 40 drawn) hides its control once more, then is forgotten.
    for (const [id, control] of this.pool) {
      if (pets.some(pet => pet.gladiatorId === id)) continue;
      control.visible = false;
      list.push(control);
      this.pool.delete(id);
    }
    this.hooks.onControls(list);

    const shown = (id: string | null) => (id !== null && this.pool.get(id)?.visible ? id : null);
    if (this.focusId !== null && !shown(this.focusId)) this.focusId = null;
    this.hover = options.pointer && !this.blocked ? this.petAt(options.pointer, false) : null;
    if (this.hover !== this.hushed) this.hushed = null;
    if (this.hover && this.hover !== this.hushed && this.open?.id !== this.hover && !this.hooks.talking()) this.openPet(this.hover, false);
    const open = this.open;
    if (open) {
      if (!shown(open.id)) this.close();
      else if (open.sticky || this.hover === open.id || this.focusId === open.id || this.held) open.closeAt = null;
      else if (open.closeAt === null) open.closeAt = options.elapsed + CLOSE_MS;
      else if (options.elapsed >= open.closeAt) this.close();
    }

    const active = this.reaction.active(options.elapsed);
    const reacting = active !== null ? pets.find(pet => pet.gladiatorId === active && shown(active)) ?? null : null;
    if (active !== null && !reacting) this.reaction.dismiss();
    const progress = reacting ? Math.min(1, (options.elapsed - this.reaction.startedAt) / PET_REACTION_MS) : 0;
    let hop = 0;
    if (reacting) {
      hop = options.reduced || progress >= 0.5 ? 0 : Math.abs(Math.sin(progress * Math.PI * 4)) * HOP;
      reacting.sprite.setPosition(reacting.x, reacting.y - hop);
    }
    this.hearts.forEach((heart, k) => {
      const rise = options.reduced ? 0.25 : progress * 1.5 - k * 0.22;
      const on = !!reacting && rise > 0 && rise < 1;
      if (heart.visible !== on) heart.setVisible(on);
      if (!on || !reacting) return;
      heart.setPosition(reacting.x - 8 + k * 8, reacting.y - 27 - rise * 16).setAlpha(options.reduced ? 0.9 : 1 - rise).setDepth(reacting.y + 1);
    });

    const ringId = shown(this.focusId) ?? this.hover ?? shown(this.open?.id ?? null);
    this.ringId = ringId;
    const ringPet = ringId ? pets.find(pet => pet.gladiatorId === ringId) : undefined;
    if (this.ring.visible !== !!ringPet) this.ring.setVisible(!!ringPet);
    if (ringPet) {
      this.ring.setPosition(ringPet.x, ringPet.y);
      if (this.ring.depth !== ringPet.y - 0.4) this.ring.setDepth(ringPet.y - 0.4);
    }

    this.emit(view, zoom, reacting !== null && reacting.gladiatorId === this.open?.id, hop);
  }

  /** The open bubble's frame, told to the page when it changes (it follows a walking pet); null once when it closes. */
  private emit(view: Rect, zoom: number, petted: boolean, hop: number) {
    const open = this.open;
    const pet = open ? this.pets.find(candidate => candidate.gladiatorId === open.id) : undefined;
    const control = open ? this.pool.get(open.id) : undefined;
    if (!open || !pet || !control) {
      if (this.announced !== null) { this.announced = null; this.hooks.onTalk(null); }
      return;
    }
    const top = (pet.y - PET_TOP - hop - view.y) * zoom, feet = (pet.y - view.y) * zoom;
    const said = `${open.seq}|${control.x}|${top}|${feet}|${control.visible}|${petted}`;
    if (said === this.announced) return;
    this.announced = said;
    this.hooks.onTalk({ seq: open.seq, npcId: `pet:${pet.gladiatorId}`, name: '', line: '', index: 0, count: 0, merchant: null,
      x: control.x, top, feet, visible: control.visible, fading: false,
      pet: { gladiatorId: pet.gladiatorId, pet: pet.pet, ownerName: pet.ownerName, own: pet.own, petted } });
  }

  private openPet(id: string, sticky: boolean): boolean {
    if (this.blocked || !this.pool.get(id)?.visible) return false;
    if (this.open?.id !== id) this.hooks.onOpen();
    this.seq += 1;
    this.open = { id, seq: this.seq, sticky, closeAt: null };
    return true;
  }

  private close() {
    this.open = null;
  }

  private setEvening(day: number | null) {
    this.evening = day;
    this.shownCrowd = 0;
    if (day === null) return;
    const looks = this.manifest.campLife.crowdNpcIds;
    for (let i = 0; i < this.crowd.length; i += 1) {
      const guest = this.crowd[i];
      guest.npcId = looks[crowdCivilianIndex(day, i, looks.length)];
      const npc = this.manifest.actors.npcs.find(art => art.id === guest.npcId);
      const direction = this.manifest.directions[guest.facing];
      const key = direction.source === 'ne' ? npc?.animations.idle?.ne ?? npc?.animations.idle?.se : npc?.animations.idle?.se;
      guest.animation = key ? this.manifest.animations[key] : null;
      guest.sprite.setFlipX(direction.flipX);
      guest.sprite.setTint([0xffeddd, 0xe7efff, 0xfff4dc][(day + i) % 3]);
    }
  }

  /**
   * The pet a press or the pointer at `point` (canvas CSS px) is on: of the pets on screen whose area (`PET_AREA` or the drawn pet, whichever
   * is larger) holds it, the nearest. A gladiator's or camp person's own box comes first: the scene asks only when none answered.
   */
  petAt(point: Point, _touch: boolean): string | null {
    let best: { id: string; distance: number } | null = null;
    for (const control of this.pool.values()) {
      const half = control.size / 2;
      if (!control.visible || Math.abs(point.x - control.x) > half || Math.abs(point.y - control.y) > half) continue;
      const distance = Math.hypot(point.x - control.x, point.y - control.y);
      if (!best || distance < best.distance) best = { id: control.gladiatorId, distance };
    }
    return best?.id ?? null;
  }

  /** A click or tap on a pet (or Enter on its button): its bubble opens, or says its next line when open. A tap keeps it until a tap elsewhere. */
  tap(id: string, sticky: boolean): boolean {
    if (this.open?.id !== id) return this.openPet(id, sticky);
    if (this.blocked) return false;
    this.seq += 1;
    this.open = { ...this.open, seq: this.seq, sticky: this.open.sticky || sticky, closeAt: null };
    return true;
  }

  /**
   * Keyboard focus on a pet's button: the ring marks it and its bubble opens and stays while the focus is there (or in the bubble); null
   * when it leaves. `open` false: the focus came back from its closed bubble (Escape), which stays closed.
   */
  focus(id: string | null, open = true) {
    this.focusId = this.blocked ? null : id;
    if (open && this.focusId !== null && this.open?.id !== this.focusId) this.openPet(this.focusId, false);
  }

  /** The pointer is on the open bubble, or the keyboard is in it: it stays open. */
  hold(held: boolean) {
    this.held = held;
  }

  /** Pet: hearts and the reaction for `PET_REACTION_MS`, its bubble open. Only a picture on this screen: nothing is sent or kept. */
  pet(id: string, now: number): boolean {
    if (this.blocked || !this.pool.get(id)?.visible) return false;
    if (this.open?.id !== id) this.openPet(id, false);
    return this.reaction.start(id, now);
  }

  setBlocked(blocked: boolean) {
    if (blocked === this.blocked) return;
    this.blocked = blocked;
    if (!blocked) return;
    this.dismiss();
    this.focusId = null;
    this.held = false;
    for (const control of this.pool.values()) control.visible = false;
    this.hooks.onControls([...this.pool.values()]);
  }

  /** Closes the pet bubble and ends a reaction (Escape, a click elsewhere, an NPC who talks); true when one was open. */
  dismiss(): boolean {
    const ended = this.reaction.dismiss();
    const was = this.open !== null;
    this.hushed = this.hover;
    this.close();
    for (const heart of this.hearts) if (heart.visible) heart.setVisible(false);
    if (this.announced !== null) { this.announced = null; this.hooks.onTalk(null); }
    return was || ended;
  }

  screenOf(id: string): Point | null {
    const control = this.pool.get(id);
    return control?.visible ? { x: control.x, y: control.y } : null;
  }

  debug(now: number) {
    return {
      crowd: this.crowd.filter(guest => guest.sprite.visible).map(({ id, x, y, npcId, sprite }) => ({ id, x, y, npcId, frame: sprite.frame.name })),
      ring: this.ringId,
      talk: this.open ? { gladiatorId: this.open.id, seq: this.open.seq } : null,
      reacting: this.reaction.active(now),
      hearts: this.hearts.filter(heart => heart.visible).length,
      controls: [...this.pool.values()].filter(control => control.visible).map(({ gladiatorId, x, y, size }) => ({ gladiatorId, x, y, size })),
    };
  }
}

export type CampLifeDebug = ReturnType<CampLifeScene['debug']>;
