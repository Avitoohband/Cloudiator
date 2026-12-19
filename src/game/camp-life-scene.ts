import type * as Phaser from 'phaser';
import { RULES_V1 } from '@domain/rules-v1';
import type { AnimationDef, AssetManifest, Direction } from './assets';
import { ambientEvening, CAMP_ANIMAL_COPY, crowdCivilianIndex, PetReaction, sampleAnimalRoute, selectAmbient, type CampAnimalId, type RoutePose } from './camp-life';
import type { Point, Rect } from './iso';
import type { TalkFrame } from './camp-scene';

export type AnimalControl = { id: CampAnimalId; x: number; y: number; size: number; visible: boolean };

type Sprite = Phaser.GameObjects.Sprite;
type Camera = Phaser.Cameras.Scene2D.Camera;
type Animal = {
  id: CampAnimalId; bit: number; sprite: Sprite; route: AssetManifest['campLife']['routes'][number];
  art: AssetManifest['campLife']['animals'][number]; pose: RoutePose; age: number;
  hit: Rect; control: AnimalControl; controlOK: boolean;
};
type Crowd = { id: string; sprite: Sprite; facing: Direction; x: number; y: number; npcId: string; animation: AnimationDef | null; hit: Rect };
type Options = {
  compact: boolean; reduced: boolean; synced: boolean; blocked: boolean;
  pointer: Point | null; now: number; elapsed: number; delta: number;
};

const HALF_W = 32;
const HALF_H = 16;
const ANIMAL_LIFT = 8;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const inside = (point: Point, x: number, y: number, radius: number) => Math.abs(point.x - x) <= radius && Math.abs(point.y - y) <= radius;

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

/** Fixed scene-local scenery pool. Camera culling and controls share the frame's eligibility, outside world actors. */
export class CampLifeScene {
  private readonly animals: Animal[];
  private readonly crowd: Crowd[];
  private readonly ring: Phaser.GameObjects.Ellipse;
  private readonly reaction = new PetReaction();
  private readonly reactionFrame: TalkFrame = { seq: 0, npcId: '', name: '', line: '', index: 0, count: 0, merchant: null,
    x: 0, top: 0, feet: 0, visible: true, fading: false };
  private announced = false;
  private focusId: CampAnimalId | null = null;
  private ringId: CampAnimalId | null = null;
  private evening: number | null = null;
  private clockSlot: number | null = null;
  private shownAnimals = 0;
  private shownCrowd = 0;
  private blocked = false;

  constructor(scene: Phaser.Scene, private readonly manifest: AssetManifest, private readonly onControl: (control: AnimalControl) => void,
    private readonly onTalk: (frame: TalkFrame | null) => void) {
    const { campLife } = manifest;
    const routes = [...campLife.routes].sort((a, b) => a.priority - b.priority);
    this.animals = routes.map((route, index) => {
      const id = route.id;
      const art = campLife.animals.find(animal => animal.id === id)!;
      const pose: RoutePose = { x: 0, y: 0, facing: 'se', moving: false };
      sampleAnimalRoute(route.points, 0, false, pose);
      const sprite = scene.add.sprite(0, 0, campLife.atlas, manifest.animations[art.animations.idle.se].frames[0]).setVisible(false);
      return { id, bit: 1 << index, sprite, route, art, pose, age: 0, hit: { x: 0, y: 0, width: 24, height: 20 },
        control: { id, x: 0, y: 0, size: 0, visible: false }, controlOK: false };
    });
    this.crowd = campLife.crowdPosts.map((post, index) => {
      const x = (post.x - post.y) * HALF_W, y = (post.x + post.y + 1) * HALF_H;
      const sprite = scene.add.sprite(x, y, 'npcs').setDepth(y).setVisible(false);
      return { id: `crowd-${index}`, sprite, facing: post.facing, x: post.x, y: post.y, npcId: '', animation: null,
        hit: { x: x - 14, y: y - 44, width: 28, height: 46 } };
    });
    this.ring = scene.add.ellipse(0, 0, 26, 10).setStrokeStyle(2, 0xf2c66b).setAlpha(0.95).setVisible(false);
  }

  update(camera: Camera, options: Options, occupied: (box: Rect) => boolean, occluded: (x: number, y: number) => boolean) {
    this.setBlocked(options.blocked);
    const active = this.reaction.active(options.elapsed);
    const cap = options.compact ? 2 : 4;
    const { worldView: view, zoom } = camera;
    let eligible = 0;
    let pinned = 0;
    for (const animal of this.animals) {
      const { pose, sprite, hit, control } = animal;
      const held = animal.id === active || animal.id === this.focusId;
      if (!held) {
        if (!options.reduced) animal.age += options.delta;
        sampleAnimalRoute(animal.route.points, animal.age, options.reduced, pose);
      }
      // Routes use map tile indices, so their feet share the actors' centre anchors.
      const x = (pose.x - pose.y) * HALF_W, y = (pose.x + pose.y + 1) * HALF_H;
      hit.x = x - hit.width / 2;
      hit.y = y - hit.height + 2;
      const visible = overlaps(hit, view) && !occupied(hit);
      if (visible) eligible |= animal.bit;
      if (held) pinned |= animal.bit;
      if (visible) {
        sprite.setPosition(x, y);
        if (sprite.depth !== y) sprite.setDepth(y);
      }
      control.x = (x - view.x) * zoom;
      control.y = (y - ANIMAL_LIFT - view.y) * zoom;
      control.size = options.compact ? Math.max(44, 18 * zoom) : Math.max(18, 22 * zoom);
      animal.controlOK = visible && !this.blocked && control.x >= 0 && control.y >= 0 && control.x < camera.width && control.y < camera.height && !occluded(x, y);
    }
    this.shownAnimals = selectAmbient(eligible, this.shownAnimals, pinned, cap);
    let heldRing: Animal | null = null;
    let talking: Animal | null = null;
    for (const animal of this.animals) {
      const { sprite, control, pose } = animal;
      const selected = (this.shownAnimals & animal.bit) !== 0;
      if (sprite.visible !== selected) sprite.setVisible(selected);
      control.visible = selected && animal.controlOK;
      this.onControl(control);
      if (control.visible) {
        if (animal.id === this.focusId) heldRing = animal;
        if (animal.id === active) talking = animal;
      } else if (animal.id === this.focusId) this.focusId = null;
      if (!selected) continue;
      const reacting = animal.id === active;
      const direction = this.manifest.directions[pose.facing];
      const moving = pose.moving && animal.id !== this.focusId;
      const action = reacting ? 'react' : moving ? 'move' : 'idle';
      const keys = animal.art.animations[action];
      const animation = this.manifest.animations[direction.source === 'se' ? keys.se : keys.ne ?? keys.se];
      const elapsed = reacting ? options.elapsed - this.reaction.startedAt : animal.age;
      const frame = frameAt(animation, elapsed, options.reduced);
      if (sprite.frame.name !== frame) sprite.setFrame(frame);
      if (sprite.flipX !== direction.flipX) sprite.setFlipX(direction.flipX);
    }
    if (active && !talking) this.dismiss();
    if (talking) this.showLine(talking, view, zoom);
    else if (this.announced) this.clearLine();

    const hover = options.pointer ? this.hitAnimal(options.pointer, false) : null;
    const ring = heldRing ?? hover;
    this.ringId = ring?.id ?? null;
    if (this.ring.visible !== !!ring) this.ring.setVisible(!!ring);
    if (ring) {
      this.ring.setPosition(ring.sprite.x, ring.sprite.y);
      if (this.ring.depth !== ring.sprite.y - 0.4) this.ring.setDepth(ring.sprite.y - 0.4);
    }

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

  private hitAnimal(point: Point, touch: boolean): Animal | null {
    for (const animal of this.animals) {
      const c = animal.control;
      const radius = touch ? Math.max(22, c.size / 2) : c.size / 2;
      if (c.visible && inside(point, c.x, c.y, radius)) return animal;
    }
    return null;
  }

  /** Whether a press at `point` lands on a visible animal (a touch has a wider reach). */
  hasAnimalAt(point: Point, touch: boolean): boolean {
    return this.hitAnimal(point, touch) !== null;
  }

  petAt(point: Point, touch: boolean, now: number): boolean {
    const animal = this.hitAnimal(point, touch);
    if (!animal) return false;
    this.pet(animal.id, now);
    return true;
  }

  pet(id: CampAnimalId, now: number): boolean {
    return !this.blocked && this.animals.some(animal => animal.id === id && animal.control.visible) && this.reaction.start(id, now);
  }

  focus(id: CampAnimalId | null) {
    this.focusId = this.blocked ? null : id;
  }

  setBlocked(blocked: boolean) {
    if (blocked === this.blocked) return;
    this.blocked = blocked;
    if (!blocked) return;
    this.dismiss();
    this.focusId = null;
    for (const animal of this.animals) {
      animal.control.visible = false;
      this.onControl(animal.control);
    }
  }

  dismiss(): boolean {
    const ended = this.reaction.dismiss();
    if (this.announced) this.clearLine();
    return ended;
  }

  private showLine(animal: Animal, view: Rect, zoom: number) {
    const frame = this.reactionFrame;
    const x = animal.control.x;
    const top = (animal.sprite.y - 21 - view.y) * zoom;
    const feet = (animal.sprite.y - view.y) * zoom;
    if (this.announced && frame.seq === this.reaction.sequence && frame.x === x && frame.top === top && frame.feet === feet) return;
    frame.seq = this.reaction.sequence;
    frame.npcId = animal.id;
    frame.line = CAMP_ANIMAL_COPY[animal.id].line;
    frame.x = x;
    frame.top = top;
    frame.feet = feet;
    this.onTalk(frame);
    this.announced = true;
  }

  private clearLine() {
    this.onTalk(null);
    this.announced = false;
  }

  screenOf(id: string): Point | null {
    const animal = this.animals.find(animal => animal.id === id && animal.control.visible);
    return animal ? { x: animal.control.x, y: animal.control.y } : null;
  }

  debug(now: number) {
    const active = this.reaction.active(now);
    return {
      animals: this.animals.filter(animal => animal.sprite.visible).map(({ id, pose, sprite, control }) => ({ id, x: pose.x, y: pose.y,
        frame: sprite.frame.name, reacting: id === active, interactive: control.visible, screen: { x: control.x, y: control.y } })),
      crowd: this.crowd.filter(guest => guest.sprite.visible).map(({ id, x, y, npcId, sprite }) => ({ id, x, y, npcId, frame: sprite.frame.name })),
      ring: this.ringId,
    };
  }
}

export type CampLifeDebug = ReturnType<CampLifeScene['debug']>;
