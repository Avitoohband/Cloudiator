// Camp wildlife, with anchored east-facing drawings and the shared west-facing mirrors.
import { PixelCanvas } from '../tools/canvas.mjs';
import { drawDog } from './pets.mjs';
import { FRAME, GROUND, clearBorder } from './rig.mjs';

const shade = PixelCanvas.shade;
const tabby = shade('wood1', 'leather1', 'leather2');
const ochre = shade('canvas2', 'sand2', 'wood2');
const ivory = shade('canvas1', 'canvas2', 'canvas3');
const bunny = shade('steel2', 'fur1', 'fur2');
const feathers = shade('wood1', 'wood2', 'wood3');

function cat(action, i, dir) {
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const purr = action === 'react';
  const step = action === 'move' ? [2, -1, -2, 1][i] : 0;
  const lift = action === 'move' && i % 2 ? -1 : 0;
  const backY = GROUND - (purr ? 6 : 10) + lift;
  const headY = backY - (rear ? 6 : 4);
  const tail = purr
    ? [[22, backY], [18, backY + 3], [13, backY + 2], [13 + i, backY - 1], [16, backY - 2 - i]]
    : [[22, backY], [19, backY - 1], [15, backY - 5], [14, backY - 9], [16 + i % 2, backY - 12]];

  c.stamp(m().curve(tail, 2), tabby);
  const leg = (x, offset, far) => {
    const y = GROUND - 2 - (far ? 2 : 0) - Math.max(0, offset - 1);
    c.stamp(m().limb(x, backY + 1, x + offset, y, 3, 2).ellipse(x + offset + 1, y, 1.6, 1), far ? ochre : tabby);
  };
  leg(25, step, true);
  leg(35, -step, true);
  const torso = m().ellipse(28.5, backY + 1, 9, purr ? 4.2 : 4.8);
  c.stamp(torso, tabby);
  c.paint(m().ellipse(32, backY + 3, 5, 2).intersect(torso), 'canvas2');
  for (const x of [25, 29, 33]) c.paint(m().line(x, backY - 3, x + (rear ? 2 : 1), backY, 2).intersect(torso), 'leather3');
  if (!purr) {
    leg(24, -step, false);
    leg(34, step, false);
  } else {
    c.stamp(m().ellipse(25, GROUND - 2, 4, 1), tabby);
    c.stamp(m().ellipse(36, GROUND - 2, 3.5, 1), ivory);
  }

  const ears = m().polygon([[33, headY], [33, headY - 7], [38, headY - 3]])
    .polygon([[38, headY - 2], [42, headY - 7], [43, headY]]);
  c.stamp(ears, tabby);
  c.paint(m().polygon([[34, headY - 1], [34, headY - 5], [37, headY - 2]]), rear ? 'leather2' : 'skin3');
  c.stamp(m().ellipse(38, headY, 5.3, 4.3), tabby);
  if (rear) c.paint(m().line(39, headY - 3, 41, headY - 1), 'leather3');
  else {
    c.paint(m().ellipse(41, headY + 2, 3, 1.8), 'canvas1');
    c.set(43, headY + 1, 'leather3');
    c.set(40, headY - 1, 'outline');
    if (!purr && (action !== 'idle' || i === 0)) c.set(40, headY - 2, 'grass1');
    else c.set(39, headY - 1, 'outline');
    c.set(44, headY + 3, 'canvas2');
  }
  return c;
}

function rabbit(action, i, dir) {
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const hop = action === 'move' ? [0, -2, -5, -2][i] : 0;
  const crouch = action === 'react';
  const earTilt = action === 'idle' && i === 1 ? -2 : 0;
  const stretch = action === 'move' ? [-1, 1, 2, 0][i] : 0;
  const base = GROUND + hop;
  const head = base - (crouch ? 15 : 12) - (rear ? 3 : 0);

  c.stamp(m().ellipse(23 - stretch, base - 7, 3, 2.8), ivory);
  c.stamp(m().ellipse(28, base - 7, 7 + stretch / 2, 5.5), bunny);
  c.stamp(m().ellipse(28 - stretch, base - 2, 5.6, 2), bunny);
  c.stamp(m().ellipse(35 + stretch, base - 2, 3, 1.8), ivory);
  c.stamp(m().limb(34, head - 1, 29 + earTilt - stretch, head - (crouch ? 8 : 11), 3.8, 3.1), bunny);
  c.stamp(m().limb(37, head - 1, 34 + earTilt - stretch, head - 13, 4.4, 3.3), bunny);
  if (!rear) c.paint(m().line(37, head - 4, 35 + earTilt - stretch, head - 11), 'skin2');
  c.stamp(m().ellipse(36 + stretch / 2, head + 1, 5, 4.3), bunny);
  c.paint(m().ellipse(39 + stretch / 2, head + 3, 2.6, 1.8), rear ? 'fur2' : 'canvas1');
  if (!rear) {
    c.set(38 + stretch / 2, head, 'outline');
    c.set(38 + stretch / 2, head - 1, 'white');
  }
  c.set(41 + stretch / 2, head + (crouch && i ? 1 : 2), 'skin3');
  return c;
}

function bird(action, i, dir) {
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const hop = action === 'move' ? [0, -3, -1][i] : 0;
  const chirp = action === 'react';
  const peck = action === 'idle' && i === 1;
  const base = GROUND + hop;
  const headX = peck ? 38 : 36;
  const headY = base - (peck ? 5 : chirp ? 13 + i : 11) - (rear ? 2 : 0);

  c.paint(m().line(30, base - 4, 30 + i % 2, base - 1).line(34, base - 4, 34, base - 1), 'wood3');
  c.paint(m().rect(30 + i % 2, base - 2, 3, 1).rect(34, base - 1, 3, 1), 'gold3');
  c.stamp(m().polygon([[28, base - 5], [22, base - 9], [23, base - 11], [31, base - 8]]), feathers);
  c.stamp(m().ellipse(31.5, base - 7, 6, 4.2), feathers);
  c.paint(m().ellipse(35, base - 6, 2.3, 2.8), rear ? 'wood2' : 'skin2');
  c.stamp(m().ellipse(30, base - 8, 3.7, 2.1), shade('sand2', 'wood2', 'wood3'), 'wood3');
  c.paint(m().line(27, base - 8, 31, base - 7), 'wood1');
  if (rear) c.paint(m().polygon([[headX + 1, headY], [headX + 6, headY - 1], [headX + 2, headY + 2]]), 'gold3');
  c.stamp(m().ellipse(headX, headY, 3.7, 3.3), feathers);
  if (!rear) {
    c.paint(m().polygon([[headX + 2, headY], [headX + 6, headY + (peck ? 3 : 0)], [headX + 2, headY + 2]]), 'gold2');
    c.set(headX + 1, headY - 1, 'outline');
    c.set(headX + 1, headY - 2, 'white');
    if (chirp && i === 0) c.paint(m().line(headX + 3, headY + 2, headX + 5, headY + 3), 'gold3');
  }
  return c;
}

function dog(action, i, dir) {
  const stride = action === 'move' ? [0.4, 1, -0.4, -1][i] : 0;
  const wag = action === 'react' ? [-1.4, 1.4][i] : i % 2 ? 0.55 : -0.55;
  return drawDog({ stride, wag, seated: action === 'react', bob: action === 'move' && i % 2 ? -1 : 0, breath: i % 2 }, dir, false);
}

const painters = { cat, dog, rabbit, bird };
export const CAMP_ANIMAL_IDS = Object.keys(painters);
export const CAMP_ANIMAL_ACTIONS = ['idle', 'move', 'react'];
const ATLAS = 'camp-animals';

export function renderCampAnimals() {
  const frames = [];
  const animations = {};
  for (const [id, paint] of Object.entries(painters)) for (const action of CAMP_ANIMAL_ACTIONS) for (const dir of ['se', 'ne']) {
    const durationsMs = action === 'idle' ? [730, 240] : action === 'react' ? [180, 1820]
      : id === 'bird' ? [190, 150, 190] : [140, 140, 140, 140];
    const key = `camp-animal-${id}/${action}/${dir}`;
    const names = durationsMs.map((_, i) => {
      const name = `${key}/${i}`;
      const canvas = paint(action, i, dir);
      clearBorder(canvas);
      frames.push({ name, canvas });
      return name;
    });
    animations[key] = { atlas: ATLAS, frames: names, durationsMs, loop: action !== 'react' };
  }
  return { frames, animations };
}
