// Small camp companions. Like the wolves, quadrupeds are built from outlined, shaded shape masks.
// Both source directions face screen-right. The camp mirrors se/ne for sw/nw.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { ANCHOR, FRAME, GROUND, clearBorder } from './rig.mjs';
import { LATER_PETS, PET_COATS, coatInks } from './pet-coats.mjs';
import { OWL_POSES, owl } from './owl.mjs';
import { drawTabbyCat, drawWingedCat } from './winged-cat.mjs';

export const PETS = [
  { id: 'camp-dog', name: 'Camp dog' },
  { id: 'ember-hound', name: 'Ember hound' },
  { id: 'christmas-deer', name: 'Christmas deer' },
  { id: 'winged-cat', name: 'Winged cat' },
  { id: 'tabby-cat', name: 'Tabby cat' },
  // In an atlas of its own: the `pets` atlas is near its 4096 px limit with the cats (2.0.7).
  { id: 'owl', name: 'Owl', atlas: 'owl' },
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
const CREAM = shade('canvas1', 'sand1', 'sand2');

export function drawDog(pose, dir, collar = true, coat) {
  const { fur: FUR, far: FAR_FUR, ear: EAR, rim } = coatInks(coat);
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
    c.paint(m().ellipse(hx - 1, hy - 1, 2, 2.2), rim);
  }
  c.stamp(m().ellipse(hx - 3, hy + 2, 2, 4), EAR);
  clearBorder(c);
  return c;
}

const HOUND_FLASH = shade('fire2', 'fire3', 'wood2');

function drawEmberHound(pose, dir, coat) {
  const { fur: HOUND_COAT, far: HOUND_SHADE, saddle } = coatInks(coat, true);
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
  c.paint(m().limb(hip[0], hip[1] - 3.5, chest[0], chest[1] - 3.5, 3, 5).intersect(torso), saddle);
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

const SCARF = shade('crimson1', 'crimson2', 'crimson3');

/** Antler beams and tines as [x0, y0, x1, y1] from the base, two points each (the approved concept, 2026-12-03). */
const NEAR_ANTLER = [[0, 0, -2, -8], [-1, -3, -4, -5], [-2, -8, -5, -11], [-2, -8, 0, -12], [-1, -6, 1, -8]];
const FAR_ANTLER = [[3, 0, 5, -7], [4, -3, 7, -5], [5, -7, 4, -10], [5, -7, 7, -9]];

// The Winter pass deer: the camp dog's outline and browns, long legs, antlers, a red scarf with a gold bell and a red nose.
function drawChristmasDeer(pose, dir, coat) {
  const { fur: FUR, far: FAR_FUR, ear: EAR, rim, low, deep } = coatInks(coat);
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const seated = pose.seated ?? false;
  const wag = pose.wag ?? 0;
  const breath = pose.breath ?? 0;
  // Walking away, the rump is nearer the viewer and the shoulders sit higher, as with the dog.
  const tilt = rear ? 1 : 0;
  const y = seated ? 50 : GROUND - 17 + (pose.bob ?? 0);
  const hip = [19.5, y - 0.5 + tilt];
  const chest = [34.5, y - 0.5 - tilt];

  const antlers = (beams, x, top) => beams.reduce((mask, [x0, y0, x1, y1]) => mask.line(x + x0, top + y0, x + x1, top + y1), m());
  const stride = pose.stride ?? 0;
  // Thin legs with dark hooves. Opposite diagonal legs move together, as the dog's do.
  const leg = (x, step, far) => {
    const footY = GROUND - 1 - (far ? 1 : 0) - Math.round(Math.max(0, step) * 2);
    const footX = x + Math.round(step * 2.5);
    const knee = [x + Math.round(step), Math.round((y + 2 + footY) / 2)];
    // A 2px line covers its end row and the row below, so the hoof row ends on footY.
    c.stamp(m().line(x, y + 2, ...knee, 2).line(...knee, footX, footY - 1, 2), far ? FAR_FUR : FUR);
    c.paint(m().rect(footX, footY, 2, 1), 'wood4');
    c.set(footX + (far ? 1 : 0), footY - 1, far ? deep : rim);
  };
  // Resting, the deer folds its legs under it: a foreleg tucked forward and a hind hoof showing under the haunch.
  const foldedLeg = (from, to, far) => {
    c.stamp(m().line(...from, ...to, 2).rect(to[0] + 1, to[1], 2, 2), far ? FAR_FUR : FUR);
    c.paint(m().rect(to[0] + 2, to[1], 1, 2), 'wood4');
  };
  if (seated) {
    foldedLeg([36, 52], [39, 55], true);
  } else {
    leg(chest[0] - 2, -stride, true);
    leg(hip[0] - 1, stride, true);
    leg(hip[0] + 1.5, -stride, false);
    leg(chest[0] + 0.5, stride, false);
  }

  // The head dips on the dog's breathing frames.
  const hy = y - 15 - tilt + breath;
  const hx = 43;
  // The neck joins the torso in one outlined silhouette, as in the concept.
  const neck = m().limb(chest[0] - 1, chest[1], hx - 3, hy + 3, 6, 5.5);
  const torso = m().ellipse(27, y + 0.5, 11, 6.2 + breath * 0.4).ellipse(...hip, 5.8, 5.8).ellipse(...chest, 5.6, 5.8);
  // The far antler stands behind the head.
  c.stamp(antlers(FAR_ANTLER, hx - 1, hy - 4), 'wood1');
  const body = torso.clone().union(neck);
  c.stamp(body, FUR);
  c.paint(m().rect(14, y + 4, 28, 3).intersect(torso), low);
  c.paint(m().line(23, y + 5, 32, y + 5).intersect(torso), 'sand1');
  if (!rear) c.paint(m().line(chest[0] + 4, chest[1] - 2, hx - 1, hy + 4).intersect(body), rim);
  if (rear) c.paint(m().ellipse(hip[0] - 3, hip[1] - 1, 2.8, 3.6).intersect(torso), CREAM);
  if (seated) {
    c.stamp(m().ellipse(hip[0] + 1, 52, 5, 3.6), FUR);
    foldedLeg([hip[0] + 4, 54], [hip[0] + 7, 55], false);
    foldedLeg([chest[0], 53], [chest[0] + 4, 55], false);
  }
  // A white-tipped tail tuft that flicks with the dog's wag.
  const tail = [hip[0] - 5.5, hip[1] - 3.5 - Math.round(wag)];
  c.stamp(m().ellipse(...tail, 2, 2.4), FUR);
  c.paint(m().ellipse(tail[0] - 0.5, tail[1] - 1, 1.5, 1.4), rear ? 'canvas1' : CREAM);

  // Scarf around the neck, its ends hanging back over the shoulder. From the front the gold bell hangs on the chest;
  // from behind the knot and both ends show.
  const knot = [chest[0], y - 7 - tilt];
  c.stamp(m().line(...knot, knot[0] - 3, knot[1] + 4, 2), 'crimson3');
  if (rear) c.stamp(m().line(...knot, knot[0] - 1, knot[1] + 5, 2), 'crimson3');
  c.stamp(m().line(...knot, knot[0] + 5, knot[1] + 2, 3), SCARF);
  if (rear) {
    c.paint(m().rect(knot[0] - 1, knot[1] - 1, 2, 2), 'crimson3');
  } else {
    c.stamp(m().rect(knot[0] + 4, knot[1] + 3, 2, 2), 'gold2');
    c.set(knot[0] + 5, knot[1] + 4, 'gold3');
    c.set(knot[0] + 4, knot[1] + 2, 'gold1');
  }

  // Ears: a leaf pointing up and back, flicking on the idle's widest wag. From behind the far ear shows too.
  const flick = wag >= 1 ? 1 : 0;
  c.stamp(m().polygon([[hx - 2, hy], [hx - 9, hy - 4 - flick], [hx - 7, hy - 6 - flick], [hx - 1, hy - 4]]), EAR);
  c.paint(m().line(hx - 7, hy - 5 - flick, hx - 3, hy - 3), 'sand1');
  if (rear) {
    c.stamp(m().polygon([[hx + 2, hy - 4], [hx + 8, hy - 6 - flick], [hx + 8, hy - 4 - flick], [hx + 4, hy - 1]]), EAR);
    c.paint(m().line(hx + 4, hy - 4, hx + 7, hy - 5 - flick), 'sand1');
  }

  // Head, muzzle and the red nose in one outlined shape.
  const muzzle = rear ? m().ellipse(hx + 3.5, hy + 0.8, 2.6, 2) : m().ellipse(hx + 4.5, hy + 1.8, 3.4, 2.4);
  const nose = rear ? m().rect(hx + 5, hy, 1, 2) : m().rect(hx + 7, hy + 1, 2, 2);
  const head = m().ellipse(hx, hy, 5, 4).union(muzzle).union(nose);
  c.stamp(head, FUR);
  // The warm root of the far antler overlaps the forehead by one pixel.
  c.set(hx + 1, hy - 4, 'wood1');
  if (rear) {
    c.paint(m().ellipse(hx - 1, hy - 1, 2.4, 2.2), rim);
  } else {
    c.paint(muzzle, CREAM);
    c.paint(m().line(hx + 3, hy + 3, hx + 5, hy + 3), 'sand2');
    c.set(hx + 1, hy - 1, 'outline');
    c.set(hx + 1, hy, 'outline');
    c.set(hx + 2, hy - 1, 'canvas1');
  }
  c.paint(nose, 'crimson1');
  if (!rear) c.set(hx + 8, hy + 1, 'fire1');
  c.stamp(antlers(NEAR_ANTLER, hx - 1, hy - 4), 'sand2');
  clearBorder(c);
  return c;
}

const renderers = {
  'camp-dog': (pose, dir, coat) => drawDog(pose, dir, true, coat),
  'ember-hound': drawEmberHound,
  'christmas-deer': drawChristmasDeer,
  'winged-cat': drawWingedCat,
  'tabby-cat': drawTabbyCat,
};

const coatsOf = id => Object.values(PET_COATS[id] ?? {}).map(({ name, layer }) => ({ id, layer, coat: name }));

export function renderPets() {
  // Keep every original in its existing cell, then use the same poses and
  // timing to paint each companion's own coats.
  // Pets added later (LATER_PETS) follow every earlier cell, originals and coats together.
  const companions = PETS.filter(({ atlas }) => !atlas);
  const earlier = companions.filter(({ id }) => !LATER_PETS.has(id));
  const layers = [
    ...earlier.map(({ id }) => ({ id, layer: `pet-${id}` })),
    ...earlier.flatMap(({ id }) => coatsOf(id)),
    ...companions.filter(({ id }) => LATER_PETS.has(id)).flatMap(({ id }) => [{ id, layer: `pet-${id}` }, ...coatsOf(id)]),
  ];
  return renderLayers('pets', layers, POSES, (id, pose, dir, coat) => renderers[id](pose, dir, coat));
}

/** The owl and its coats, in their own atlas, with the study's own poses and timing. */
export function renderOwl() {
  const poses = Object.fromEntries(Object.entries(OWL_POSES).map(([action, { d, f }]) => [action, { durations: d, frames: f }]));
  return renderLayers('owl', [{ id: 'owl', layer: 'pet-owl' }, ...coatsOf('owl')], poses, (id, pose, dir, coat) => owl(pose, dir, coat));
}

function renderLayers(atlas, layers, poses, draw) {
  const frames = [];
  const animations = {};
  for (const { id, layer, coat } of layers) for (const [action, def] of Object.entries(poses)) for (const dir of ['se', 'ne']) {
    const key = `${layer}/${action}/${dir}`;
    const names = def.frames.map((pose, i) => {
      const name = `${key}/${i}`;
      frames.push({ name, canvas: draw(id, pose, dir, coat), anchorX: ANCHOR.x, anchorY: ANCHOR.y });
      return name;
    });
    animations[key] = { atlas, frames: names, durationsMs: def.durations, loop: true };
  }
  return { frames, animations };
}
