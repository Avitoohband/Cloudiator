import { describe, expect, it } from 'vitest';
import type * as Phaser from 'phaser';
import type { ApiErrorCode } from '@contracts/commands';
import { RULES_V1 } from '@domain/rules-v1';
import { loadAssetManifest } from '@/game/assets';
import {
  ambientEvening, crowdCivilianIndex, PET_REPORT_THANKS, petOwnerLine, petReactionLine, PetReaction, petReportAnswer, petReportQuestion, selectAmbient,
} from '@/game/camp-life';
import { CampLifeScene, type DrawnPet, type PetControl } from '@/game/camp-life-scene';
import type { TalkFrame } from '@/game/camp-scene';

const slot = RULES_V1.clock.slotMs;

function sprite(x: number, y: number, frame = '') {
  return {
    x, y, visible: true, frame: { name: frame }, depth: 0, flipX: false, alpha: 1,
    setDepth(depth: number) { this.depth = depth; return this; },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setVisible(visible: boolean) { this.visible = visible; return this; },
    setFrame(name: string) { this.frame.name = name; return this; },
    setFlipX(flip: boolean) { this.flipX = flip; return this; },
    setAlpha(alpha: number) { this.alpha = alpha; return this; },
    setOrigin() { return this; },
    setScale() { return this; },
    setTint() { return this; },
    setStrokeStyle() { return this; },
  };
}
const fakeScene = () => ({
  add: { sprite: (x: number, y: number, _atlas: string, frame?: string) => sprite(x, y, frame), ellipse: sprite, image: (x: number, y: number) => sprite(x, y) },
  textures: { exists: () => true },
}) as unknown as Phaser.Scene;
const camera = (zoom = 1) => ({ worldView: { x: -1_000, y: 0, width: 2_000, height: 1_500 }, zoom, width: 2_000 * zoom, height: 1_500 * zoom }) as Phaser.Cameras.Scene2D.Camera;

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

  it('retains present or focused subjects within the cap and replaces them only when ineligible', () => {
    expect(selectAmbient(0b1111, 0, 0, 2)).toBe(0b0011);
    expect(selectAmbient(0b1111, 0b1100, 0, 2)).toBe(0b1100);
    expect(selectAmbient(0b1111, 0b0011, 0b1000, 2)).toBe(0b1001);
    expect(selectAmbient(0b1101, 0b0011, 0b0010, 2)).toBe(0b0101);
    expect(selectAmbient(0b1111, 0b0011, 0, 4)).toBe(0b1111);
  });

  it('keeps one timed reaction, ignores repeat presses and dismisses early', () => {
    const pet = new PetReaction();
    expect(pet.start('a', 50)).toBe(true);
    expect(pet.start('a', 900)).toBe(false);
    expect(pet.active(2049)).toBe('a');
    expect(pet.active(2050)).toBeNull();
    expect(pet.start('a', 3000)).toBe(true);
    expect(pet.start('b', 3100)).toBe(true);
    expect(pet.active(3100)).toBe('b');
    expect(pet.dismiss()).toBe(true);
    expect(pet.dismiss()).toBe(false);
    expect(pet.active(3100)).toBeNull();
  });

  it('says whose pet it is, how it reacts and what a report answers, in player words (2.0.7)', () => {
    expect(petOwnerLine('Talia', 'winged-cat')).toBe("Talia's winged cat");
    expect(petOwnerLine('Dara', 'christmas-deer')).toBe("Dara's Christmas deer");
    expect(petReactionLine('Mochi', 'Talia', 'winged-cat')).toBe('Mochi purrs.');
    expect(petReactionLine(null, 'Talia', 'owl')).toBe("Talia's owl hoots softly.");
    expect(petReportQuestion('Mochi')).toBe("Report Mochi's words to the crew?");
    expect(petReportQuestion(null)).toBe('Report these words to the crew?');
    expect(PET_REPORT_THANKS).toBe('Thanks. The crew will take a look.');
    expect(petReportAnswer({ ok: true, receiptId: 'r', value: { reported: true } })).toBe(PET_REPORT_THANKS);
    const said = (code: ApiErrorCode) => petReportAnswer({ ok: false, code });
    expect(said('already-reported')).toBe('You have reported these words already. The crew will take a look.');
    expect(said('nothing-to-report')).toBe('There is nothing new to report in these words.');
    expect(said('daily-limit')).toBe('You can report five pets per game day. Try again later.');
    expect(said('not-found')).toBe('This pet is no longer in camp.');
    expect(said('unauthenticated')).toBe('Sign in to report a pet.');
    for (const code of ['conflict', 'processing', 'unavailable', 'invalid'] as const) expect(said(code)).toBe('The report did not go through. Try again.');
  });
});

describe('the pets in camp (2.0.7)', () => {
  const setup = (compact = true) => {
    const controls = new Map<string, PetControl>();
    const frames: (TalkFrame | null)[] = [];
    let opened = 0, npcTalking = false;
    const life = new CampLifeScene(fakeScene(), loadAssetManifest(), {
      onControls: list => { for (const c of list) controls.set(c.gladiatorId, { ...c }); },
      onTalk: frame => frames.push(frame && { ...frame, pet: frame.pet && { ...frame.pet } }),
      // The scene closes an NPC's bubble when a pet's opens.
      onOpen: () => { opened += 1; npcTalking = false; },
      talking: () => npcTalking,
    });
    const talia: DrawnPet = { gladiatorId: 'talia', pet: 'winged-cat', ownerName: 'Talia', own: false, x: 0, y: 300, sprite: sprite(0, 300) as never };
    const dara: DrawnPet = { gladiatorId: 'dara', pet: 'tabby-cat', ownerName: 'Dara', own: false, x: 40, y: 300, sprite: sprite(40, 300) as never };
    const options = { compact, reduced: false, synced: true, blocked: false, pointer: null as { x: number; y: number } | null, now: slot * 2, elapsed: 1_000, delta: 16 };
    const step = (elapsed: number, more: Partial<typeof options> = {}, occluded = () => false, cam = camera()) =>
      life.update(cam, { ...options, ...more, elapsed }, () => false, occluded, [talia, dara]);
    return { life, controls, frames, talia, dara, step, opened: () => opened, talk: (on: boolean) => { npcTalking = on; }, talking: () => npcTalking };
  };

  it('keeps the evening crowd within the device limits, and has no animals of its own', () => {
    const { life, step } = setup();
    step(1_000);
    expect(life.debug(1_000).crowd).toHaveLength(2);
    expect(life.debug(1_000)).not.toHaveProperty('animals');
  });

  it('gives each pet on screen a control at least 44 px wide on a phone, and a tap the nearest pet whose area holds it', () => {
    const { life, controls, step } = setup();
    step(1_000);
    const talia = controls.get('talia')!, dara = controls.get('dara')!;
    expect(talia).toMatchObject({ visible: true, pet: 'winged-cat', ownerName: 'Talia', own: false });
    expect(talia.size).toBeGreaterThanOrEqual(44);
    expect(talia.y).toBeLessThan(300);
    // Between the two, nearer Dara's tabby; far from both, nobody.
    expect(life.petAt({ x: dara.x - 5, y: dara.y }, true)).toBe('dara');
    expect(life.petAt({ x: talia.x + 3, y: talia.y + 2 }, true)).toBe('talia');
    expect(life.petAt({ x: talia.x, y: talia.y + 200 }, true)).toBeNull();
    // A pet a prop covers is not drawn for the eyes, so it has no control.
    step(1_100, {}, () => true);
    expect(controls.get('talia')!.visible).toBe(false);
    expect(life.petAt({ x: talia.x, y: talia.y }, true)).toBeNull();
  });

  it('while an NPC talks, a pet under the pointer only gets its ring and leaves the NPC\'s bubble open; a click or the keyboard opens the pet\'s in its place (fix round 1, finding 5)', () => {
    const { life, controls, frames, step, opened, talk, talking } = setup(false);
    step(1_000);
    const at = { x: controls.get('talia')!.x, y: controls.get('talia')!.y };
    // A merchant's bubble is open (it stays until dismissed). The pointer rests on Talia's cat, leaves and comes back.
    talk(true);
    for (const [elapsed, pointer] of [[1_016, at], [1_500, at], [1_600, null], [2_000, at], [9_000, at]] as const) {
      step(elapsed, { pointer });
      expect(talking(), `${elapsed}`).toBe(true);
      expect(opened(), `${elapsed}`).toBe(0);
      expect(life.debug(elapsed).talk, `${elapsed}`).toBeNull();
      expect(life.debug(elapsed).ring, `${elapsed}`).toBe(pointer ? 'talia' : null);
    }
    expect(frames.filter(Boolean)).toHaveLength(0);
    // A click or tap on the cat answers instead: its bubble opens and the merchant's closes, as a click on another NPC replaces it.
    expect(life.tap('talia', false)).toBe(true);
    step(9_016, { pointer: at });
    expect(opened()).toBe(1);
    expect(talking()).toBe(false);
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('talia');
    // So does the keyboard on a pet's button.
    life.dismiss();
    talk(true);
    life.focus('dara');
    step(9_100, { pointer: null });
    expect(opened()).toBe(2);
    expect(talking()).toBe(false);
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('dara');
    // With no NPC talking, the pointer opens a pet's bubble as before.
    life.focus(null);
    life.dismiss();
    step(9_500, { pointer: null });
    step(9_600, { pointer: at });
    expect(opened()).toBe(3);
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('talia');
  });

  it('opens a pet\'s bubble on hover, closes it 260 ms after the pointer leaves unless the bubble holds it, and says the next line each time', () => {
    const { life, controls, frames, step, opened } = setup(false);
    step(1_000);
    const at = { x: controls.get('talia')!.x, y: controls.get('talia')!.y };
    step(1_016, { pointer: at });
    const first = frames.at(-1)!;
    expect(first.pet).toEqual({ gladiatorId: 'talia', pet: 'winged-cat', ownerName: 'Talia', own: false, petted: false });
    expect(opened()).toBe(1);
    step(1_032, { pointer: null });
    step(1_290, { pointer: null });
    expect(frames.at(-1)).not.toBeNull();
    step(1_300, { pointer: null });
    expect(frames.at(-1)).toBeNull();
    step(1_400, { pointer: at });
    expect(frames.at(-1)!.seq).toBeGreaterThan(first.seq);
    // On the bubble itself (pointer or keyboard focus), it stays.
    life.hold(true);
    step(1_500, { pointer: null });
    step(3_000, { pointer: null });
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('talia');
    life.hold(false);
    step(3_100, { pointer: null });
    step(3_400, { pointer: null });
    expect(frames.at(-1)).toBeNull();
    // A tap opens it until a tap elsewhere; tapping the open pet again is its next line.
    expect(life.tap('dara', true)).toBe(true);
    step(3_500);
    const tapped = frames.at(-1)!;
    expect(tapped.pet?.gladiatorId).toBe('dara');
    step(9_000);
    expect(frames.at(-1)?.seq).toBe(tapped.seq);
    life.tap('dara', true);
    step(9_100);
    expect(frames.at(-1)!.seq).toBeGreaterThan(tapped.seq);
    expect(life.dismiss()).toBe(true);
    expect(frames.at(-1)).toBeNull();
    // Escape (or a press elsewhere) under a still pointer: the bubble stays closed until the pointer leaves the pet and comes back.
    step(9_200, { pointer: at });
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('talia');
    life.dismiss();
    step(9_300, { pointer: at });
    step(9_400, { pointer: at });
    expect(frames.at(-1)).toBeNull();
    step(9_500, { pointer: null });
    step(9_600, { pointer: at });
    expect(frames.at(-1)?.pet?.gladiatorId).toBe('talia');
  });

  it('pets with hearts and the reaction for 2 s, holds a keyboard-focused pet, and closes everything when a menu covers the camp', () => {
    const { life, controls, frames, step, talia } = setup();
    step(1_000);
    life.focus('talia');
    step(1_016);
    expect(frames.at(-1)?.pet).toMatchObject({ gladiatorId: 'talia', petted: false });
    expect(life.debug(1_016).ring).toBe('talia');
    expect(life.pet('talia', 1_020)).toBe(true);
    // The hearts rise one after another: a third of the way in, all three are up and the pet is mid-hop.
    step(1_720);
    expect(frames.at(-1)?.pet?.petted).toBe(true);
    expect(life.debug(1_720)).toMatchObject({ reacting: 'talia', hearts: 3 });
    expect(talia.sprite.y).toBeLessThan(300);
    step(3_100);
    expect(frames.at(-1)?.pet?.petted).toBe(false);
    expect(life.debug(3_100)).toMatchObject({ reacting: null, hearts: 0 });
    // Reduced motion: hearts that do not rise, and no hop.
    life.pet('talia', 3_200);
    step(3_300, { reduced: true });
    expect(life.debug(3_300).hearts).toBe(3);
    expect(talia.sprite.y).toBe(300);
    life.setBlocked(true);
    expect([...controls.values()].every(control => !control.visible)).toBe(true);
    expect(frames.at(-1)).toBeNull();
    expect(life.pet('talia', 3_400)).toBe(false);
  });
});
