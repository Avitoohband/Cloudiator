import { describe, expect, it } from 'vitest';
import type * as Phaser from 'phaser';
import { RULES_V1 } from '@domain/rules-v1';
import { loadAssetManifest } from '@/game/assets';
import { ambientEvening, crowdCivilianIndex, PetReaction, sampleAnimalRoute, selectAmbient, type RoutePose } from '@/game/camp-life';
import { CampLifeScene, type AnimalControl } from '@/game/camp-life-scene';

const slot = RULES_V1.clock.slotMs;

function sprite(x: number, y: number, frame = '') {
  return {
    x, y, visible: true, frame: { name: frame }, depth: 0, flipX: false,
    setDepth(depth: number) { this.depth = depth; return this; },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setVisible(visible: boolean) { this.visible = visible; return this; },
    setFrame(name: string) { this.frame.name = name; return this; },
    setFlipX(flip: boolean) { this.flipX = flip; return this; },
    setTint() { return this; },
    setStrokeStyle() { return this; },
    setAlpha() { return this; },
  };
}

describe('camp life', () => {
  it('finds the current game evening directly from the synced clock', () => {
    expect(ambientEvening(slot * 2, false)).toBeNull();
    expect(ambientEvening(slot * 2 - 0.5, true)).toBeNull();
    expect(ambientEvening(slot * 2, true)).toBe(0);
    expect(ambientEvening(slot * 3 - 0.5, true)).toBe(0);
    expect(ambientEvening(slot * 3, true)).toBeNull();
    expect(ambientEvening(slot * 29, true)).toBe(9);
  });

  it('rotates distinct civilian looks across posts and preserves them within an evening', () => {
    const crowd = (day: number) => Array.from({ length: 4 }, (_, post) => crowdCivilianIndex(day, post, 5));
    expect(new Set(crowd(80)).size).toBe(4);
    expect(crowd(80)).toEqual(crowd(80));
    expect(crowd(81)).not.toEqual(crowd(80));
  });

  it('samples a short route out and back and uses the first point for reduced motion', () => {
    const points = [{ x: 2, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 4 }];
    const pose: RoutePose = { x: 0, y: 0, facing: 'se', moving: false };
    sampleAnimalRoute(points, 2_200, false, pose);
    expect(pose).toEqual({ x: 2.5, y: 3, facing: 'se', moving: true });
    sampleAnimalRoute(points, 7_400, false, pose);
    expect(pose).toEqual({ x: 3, y: 3.5, facing: 'ne', moving: true });
    sampleAnimalRoute(points, 7_400, true, pose);
    expect(pose).toEqual({ x: 2, y: 3, facing: 'se', moving: false });
  });

  it('retains present or focused subjects within the cap and replaces them only when ineligible', () => {
    expect(selectAmbient(0b1111, 0, 0, 2)).toBe(0b0011);
    expect(selectAmbient(0b1111, 0b1100, 0, 2)).toBe(0b1100);
    expect(selectAmbient(0b1111, 0b0011, 0b1000, 2)).toBe(0b1001);
    expect(selectAmbient(0b1101, 0b0011, 0b0010, 2)).toBe(0b0101);
    expect(selectAmbient(0b1111, 0b0011, 0, 4)).toBe(0b1111);
  });

  it('keeps one timed reaction, ignores repeat presses and dismisses early', () => {
    const pet = new PetReaction();
    expect(pet.start('cat', 50)).toBe(true);
    expect(pet.start('cat', 900)).toBe(false);
    expect(pet.active(2049)).toBe('cat');
    expect(pet.active(2050)).toBeNull();
    expect(pet.start('cat', 3000)).toBe(true);
    expect(pet.start('dog', 3100)).toBe(true);
    expect(pet.active(3100)).toBe('dog');
    expect(pet.dismiss()).toBe(true);
    expect(pet.dismiss()).toBe(false);
    expect(pet.active(3100)).toBeNull();
  });

  it('keeps one reaction and keyboard ring in the rendered pool until their control is occluded', () => {
    const add = { sprite: (x: number, y: number, _atlas: string, frame?: string) => sprite(x, y, frame), ellipse: sprite };
    const scene = { add } as unknown as Phaser.Scene;
    const camera = { worldView: { x: -1_000, y: 0, width: 2_000, height: 1_500 }, zoom: 1, width: 2_000, height: 1_500 } as Phaser.Cameras.Scene2D.Camera;
    const controls = new Map<string, AnimalControl>();
    let line: string | null = null;
    const life = new CampLifeScene(scene, loadAssetManifest(), control => controls.set(control.id, { ...control }), frame => { line = frame?.line ?? null; });
    const options = { compact: true, reduced: false, synced: true, blocked: false, pointer: null, now: slot * 2, elapsed: 1600, delta: 1600 };
    life.update(camera, options, () => false, () => false);
    expect(life.debug(1600).animals).toHaveLength(2);
    expect(life.debug(1600).crowd).toHaveLength(2);
    const cat = life.debug(1600).animals.find(animal => animal.id === 'cat')!;
    expect(controls.get('cat')).toMatchObject({ visible: true, size: 44 });
    life.focus('cat');
    expect(life.pet('cat', 1600)).toBe(true);
    life.update(camera, { ...options, elapsed: 1700 }, () => false, () => false);
    expect(life.debug(1700)).toMatchObject({ ring: 'cat', animals: expect.arrayContaining([expect.objectContaining({ id: 'cat', x: cat.x, y: cat.y, reacting: true })]) });
    expect(line).toBe('The cat purrs.');
    life.update(camera, { ...options, elapsed: 1800 }, box => Math.abs(box.x - (cat.x - cat.y) * 32) < 13, () => false);
    expect(controls.get('cat')?.visible).toBe(false);
    expect(life.debug(1800).ring).toBeNull();
    expect(line).toBeNull();
    life.setBlocked(true);
    expect([...controls.values()].every(control => !control.visible)).toBe(true);
  });
});
