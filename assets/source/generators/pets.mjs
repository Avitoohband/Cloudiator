// Small camp companions. Like the wolves, quadrupeds are built from outlined, shaded shape masks.
// Both source directions face screen-right. The camp mirrors se/ne for sw/nw.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { ANCHOR, FRAME, GROUND, clearBorder } from './rig.mjs';

export const PETS = [
  { id: 'camp-dog', name: 'Camp dog' },
  { id: 'ember-hound', name: 'Ember hound' },
];

const POSES = {
  idle: {
    durations: [260, 220, 260, 220],
    frames: [{ wag: -1 }, { wag: 0.5, breath: 1 }, { wag: 1, breath: 1 }, { wag: -0.5 }],
  },
  walk: {
    durations: [120, 120, 120, 120, 120, 120],
    frames: Array.from({ length: 6 }, (_, i) => {
      const phase = (i / 6) * Math.PI * 2;
      return { stride: Math.sin(phase), bob: i % 3 === 1 ? -1 : 0, wag: Math.cos(phase) * 0.5 };
    }),
  },
  sit: {
    durations: [800, 700],
    frames: [{ seated: true, wag: -0.5 }, { seated: true, wag: 0.5, breath: 1 }],
  },
};

const shade = PixelCanvas.shade;
const FUR = shade('wood1', 'leather1', 'leather2');
const FAR_FUR = shade('leather2', 'leather3', 'wood4');
const CREAM = shade('canvas1', 'sand1', 'sand2');
const EAR = shade('leather1', 'leather2', 'leather3');

export function drawDog(pose, dir, collar = true) {
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => new Mask(FRAME, FRAME);
  const rear = dir === 'ne';
  const by = GROUND - 12 + (pose.bob ?? 0);
  const slope = rear ? -1 : 1;
  const hip = [26, pose.seated ? 51 : by - slope * 1.5];
  const shoulder = [36, pose.seated ? 44 : by + slope * 1.5];
  const wag = pose.wag;
  const tailBase = [hip[0] - 6, hip[1] - 2];
  const tailMid = [tailBase[0] - 5, tailBase[1] - 2 + wag * 2];
  const tailTip = [tailMid[0] - 3 + wag, tailMid[1] - 3 + wag];
  c.stamp(m().limb(...tailBase, ...tailMid, 3.2, 2.8).limb(...tailMid, ...tailTip, 2.8, 1.5), FUR);
  c.paint(m().ellipse(...tailTip, 1.1, 1.1), 'canvas1');

  // Opposite diagonal legs move together, with planted paws at the common ground anchor.
  const leg = (root, stride, far, hind) => {
    const footY = GROUND - 1 - (far ? 1 : 0) - Math.max(0, stride) * 2;
    const footX = root[0] + stride * 3 + (pose.seated && hind ? 3 : 1);
    const knee = [root[0] + stride, (root[1] + 2 + footY) / 2];
    c.stamp(m().limb(root[0], root[1] + 1, ...knee, 3.2, 2.5)
      .limb(...knee, footX, footY, 2.5, 2.2).ellipse(footX + 0.5, footY, 2, 1), far ? FAR_FUR : FUR);
    if (!far) c.paint(m().ellipse(footX + 0.5, footY, 1.5, 0.8), 'sand1');
  };
  const stride = pose.stride ?? 0;
  leg([shoulder[0] + 1, shoulder[1] - 1], -stride, true, false);
  leg([hip[0] + 1, hip[1] - 1], stride, true, true);

  const torso = m().limb(...hip, ...shoulder, pose.seated ? 10 : 11, 10)
    .ellipse(hip[0], hip[1], pose.seated ? 5.5 : 6, 4.5 + (pose.breath ?? 0) * 0.4);
  c.stamp(torso, FUR);
  c.paint(m().ellipse(shoulder[0] + 1, shoulder[1] + 2, 3, 3).intersect(torso), CREAM);
  if (pose.seated) c.stamp(m().ellipse(hip[0], 53, 4.5, 3), FUR);
  leg([hip[0] - 2, hip[1] + 1], -stride, false, true);
  leg([shoulder[0] - 1, shoulder[1] + 1], stride, false, false);

  const hx = pose.seated ? 40 : 42;
  const hy = pose.seated ? 39 : shoulder[1] - (rear ? 4 : 5);
  // The Supporter follower has a red collar and gold tag. Camp wildlife shares the plain rig.
  c.stamp(m().limb(shoulder[0], shoulder[1] - 3, hx - 1, hy + 3, 5, 5), FUR);
  if (collar) {
    c.stamp(m().line(hx - 5, hy + 4, hx, hy + 5, 2), shade('crimson1', 'crimson2', 'crimson3'));
    if (!rear) c.set(hx, hy + 7, 'gold2');
  }
  c.stamp(m().ellipse(hx + 1, hy - 1, 3, 4.2), EAR);
  if (rear) c.stamp(m().ellipse(hx + 4, hy, 3, 2.2), CREAM);
  c.stamp(m().ellipse(hx, hy, 4.8, 4.5), FUR);
  if (!rear) {
    c.paint(m().ellipse(hx + 1.5, hy + 2, 3.3, 2.5), CREAM);
    c.stamp(m().ellipse(hx + 4.5, hy + 1.5, 3.2, 2), CREAM);
    c.set(hx + 6, hy + 1, 'outline');
    c.set(hx + 2, hy - 1, 'outline');
    c.set(hx + 2, hy - 2, 'white');
    c.set(hx + 4, hy + 3, 'leather3');
  } else {
    c.set(hx + 6, hy - 1, 'outline');
    c.paint(m().ellipse(hx - 1, hy - 1, 2, 2.2), 'wood1');
  }
  c.stamp(m().ellipse(hx - 3, hy + 2, 2, 4), EAR);
  clearBorder(c);
  return c;
}

const HOUND_COAT = shade('leather1', 'crimson3', 'leather3');
const HOUND_FLASH = shade('fire2', 'fire3', 'wood2');
const HOUND_SHADE = shade('leather2', 'leather3', 'wood4');

function drawEmberHound(pose, dir) {
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const y = GROUND - 12 + (pose.bob ?? 0);
  const hip = [25, pose.seated ? 51 : y + (rear ? 2 : -1)];
  const chest = [36, pose.seated ? 44 : y + (rear ? -1 : 1)];
  const tail = [hip[0] - 9, hip[1] - 4 + pose.wag * 1.5];
  const tip = [tail[0] + 2, tail[1] - 3 + pose.wag];
  c.stamp(m().limb(hip[0] - 3, hip[1] - 1, ...tail, 4, 3).limb(...tail, ...tip, 3, 2), HOUND_COAT);
  c.paint(m().limb(tail[0] + 1, tail[1] - 2, ...tip, 1.5, 1.5), HOUND_FLASH);

  const stride = pose.stride ?? 0;
  const leg = ([x, y], step, far, bent) => {
    const foot = [x + step * 4 + (bent ? 4 : 1), GROUND - 1 - (far ? 2 : 0) - Math.max(0, step) * 2];
    const knee = [x + (bent ? -2 : step), (y + foot[1]) / 2];
    c.stamp(m().limb(x, y, ...knee, bent ? 5 : 3.5, 3).limb(...knee, ...foot, 3, 2.3)
      .ellipse(foot[0] + 0.5, foot[1], 2.1, 1), far ? HOUND_SHADE : HOUND_COAT);
    if (!far) c.paint(m().ellipse(foot[0] + 0.5, foot[1], 1.5, 0.9), 'wood1');
  };
  leg([chest[0] + 2, chest[1] + 1], -stride, true, false);
  leg([hip[0] + 1, hip[1]], stride, true, pose.seated);

  const torso = m().limb(...hip, ...chest, 9, 11 + (pose.breath ?? 0) * 0.6);
  c.stamp(torso, HOUND_COAT);
  c.paint(m().limb(hip[0], hip[1] - 3.5, chest[0], chest[1] - 3.5, 3, 5).intersect(torso), 'leather3');
  if (!rear) c.paint(m().ellipse(chest[0] + 1, chest[1] + 2, 3, 3).intersect(torso), HOUND_FLASH);
  if (pose.seated) c.stamp(m().ellipse(hip[0], 52, 5, 3.5), HOUND_COAT);
  leg([hip[0] - 2, hip[1] + 2], -stride, false, pose.seated);
  leg([chest[0] - 1, chest[1] + 2], stride, false, false);

  const hx = pose.seated ? 40 : 42;
  const hy = chest[1] - (pose.seated ? 5 : 4);
  c.stamp(m().limb(chest[0], chest[1] - 2, hx - 1, hy + 3, 6, 6), HOUND_COAT);
  // Pricked ears, a copper muzzle and a low, hooked tail distinguish this hound from the camp dog.
  c.stamp(m().polygon([[hx + 1, hy - 1], [hx + 2, hy - 5], [hx + 6, hy - 3], [hx + 5, hy + 1]]), HOUND_SHADE);
  c.stamp(m().ellipse(hx, hy, 4.7, 4.2), HOUND_COAT);
  c.stamp(m().polygon([[hx - 5, hy + 1], [hx - 5, hy - 5], [hx - 1, hy - 3], [hx, hy]]), HOUND_COAT);
  if (rear) c.paint(m().line(hx - 4, hy - 4, hx - 3, hy - 1), 'wood2');
  c.stamp(m().limb(hx + 1, hy + 1, hx + 7, hy + (rear ? 0 : 2), 4, 2.3), rear ? HOUND_COAT : HOUND_FLASH);
  c.set(hx + 7, hy + (rear ? 0 : 2), 'outline');
  if (!rear) {
    c.set(hx + 2, hy - 1, 'outline');
    c.set(hx + 2, hy - 2, 'fire1');
    c.paint(m().line(hx - 6, hy + 4, hx - 2, hy + 6, 2), 'teal3');
    c.set(hx - 2, hy + 7, 'gold2');
  }
  clearBorder(c);
  return c;
}

const renderers = { 'camp-dog': drawDog, 'ember-hound': drawEmberHound };

export function renderPets() {
  const frames = [];
  const animations = {};
  for (const pet of PETS) for (const [action, def] of Object.entries(POSES)) for (const dir of ['se', 'ne']) {
    const key = `pet-${pet.id}/${action}/${dir}`;
    const names = def.frames.map((pose, i) => {
      const name = `${key}/${i}`;
      frames.push({ name, canvas: renderers[pet.id](pose, dir), anchorX: ANCHOR.x, anchorY: ANCHOR.y });
      return name;
    });
    animations[key] = { atlas: 'pets', frames: names, durationsMs: def.durations, loop: true };
  }
  return { frames, animations };
}
