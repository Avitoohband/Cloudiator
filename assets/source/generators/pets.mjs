// Small camp companions. Like the wolves, quadrupeds are built from outlined, shaded shape masks.
// Both source directions face screen-right. The camp mirrors se/ne for sw/nw.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { ANCHOR, FRAME, GROUND, clearBorder } from './rig.mjs';

export const PETS = [{ id: 'camp-dog', name: 'Camp dog' }];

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

export function renderPets() {
  const frames = [];
  const animations = {};
  for (const pet of PETS) for (const [action, def] of Object.entries(POSES)) for (const dir of ['se', 'ne']) {
    const key = `pet-${pet.id}/${action}/${dir}`;
    const names = def.frames.map((pose, i) => {
      const name = `${key}/${i}`;
      frames.push({ name, canvas: drawDog(pose, dir), anchorX: ANCHOR.x, anchorY: ANCHOR.y });
      return name;
    });
    animations[key] = { atlas: 'pets', frames: names, durationsMs: def.durations, loop: true };
  }
  return { frames, animations };
}
