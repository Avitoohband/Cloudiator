// The winged cat (Supporter shop pet, idea 158; moved up from 2.1 by Avi, 17 Dec 2026). Our own design from the approved
// 15 Dec fitting-room concept "Kite tabby": an orange-and-cream tabby with feathered cream wings, a white chest, muzzle and
// paws, teal eyes and a striped tail with a cream tip. Not blue, no bundle on its back, no fish.
// The tabby cat (Avi, 17 Dec: "a wing cat and a regular cat. I want both") is the same cat without wings, with the
// Supporter followers' red collar and gold bell, so it reads apart from the camp's small brown wild cats.
// Built on the camp dog's rig (same 64px frame, ground anchor and idle/walk/sit poses); both source directions face
// screen-right and the camp mirrors se/ne for sw/nw. Coats swap the four fur inks only; wings, white and eyes stay.
import { PixelCanvas } from '../tools/canvas.mjs';
import { FRAME, GROUND, clearBorder } from './rig.mjs';

const { shade } = PixelCanvas;

/** Fur inks [rim, base, low, stripe] per coat, read from the concept's six variants. */
export const CAT_RAMPS = {
  Original: ['gold1', 'fire3', 'wood2', 'wood3'],
  Silver: ['steel1', 'steel2', 'steel3', 'steel4'],
  Ink: ['steel3', 'gray4', 'shadow', 'shadow'],
  Sorrel: ['canvas1', 'sand2', 'sand4', 'leather3'],
  Rose: ['skin1', 'crimson1', 'crimson2', 'crimson3'],
  Amethyst: ['snow2', 'violet1', 'violet2', 'shadow'],
};

const WHITE = shade('white', 'canvas1', 'sand2');
const NEAR_WING = shade('white', 'canvas1', 'sand1');
const FAR_WING = shade('snow1', 'snow2', 'steel2');

const at = (root, degrees, length) => {
  const angle = (degrees * Math.PI) / 180;
  return [root[0] + Math.cos(angle) * length, root[1] - Math.sin(angle) * length];
};

/** One wing sweeping back over the body: open, four layered feather rows fanning up and back from the shoulder; folded,
 * one smooth shape along the back with a single feather line. */
function wing(c, root, flap, folded, ink, tipInk, lineInk) {
  const m = () => c.mask();
  if (folded) {
    const shape = m().limb(...root, ...at(root, 172 + flap, 12), 6, 3).limb(...root, ...at(root, 160 + flap, 10), 5, 2.6);
    c.stamp(shape, ink);
    c.paint(m().line(...at(root, 166 + flap, 3), ...at(root, 168 + flap, 10)).intersect(shape), lineInk);
    return;
  }
  // One outlined silhouette from four feather rows, then thin lines between the rows and lighter tips, so the wing
  // reads as one soft shape (the concept's look) rather than separate sticks.
  const rows = [[132, 15], [146, 15], [160, 13], [174, 11]];
  const shape = m();
  for (const [degrees, length] of rows) shape.limb(...root, ...at(root, degrees + flap, length), 7, 3.4);
  shape.ellipse(root[0] - 1, root[1], 4.5, 3.5);
  c.stamp(shape, ink);
  for (const [degrees, length] of rows) c.paint(m().ellipse(...at(root, degrees + flap, length), 1.5, 1.5).intersect(shape), tipInk);
  for (const degrees of [139, 153, 167]) {
    c.paint(m().line(...at(root, degrees + flap, 6), ...at(root, degrees + flap, 13)).intersect(shape), lineInk);
  }
}

/** Fur bands every third row inside a mask, for the tabby stripes. */
function stripes(c, mask, ink, step = 3, offset = 0) {
  c.paint(mask.clone().intersect(bandMask(c, step, offset)), ink);
}

function bandMask(c, step, offset) {
  const m = c.mask();
  for (let y = 0; y < FRAME; y += 1) if ((y + offset) % step === 0) m.rect(0, y, FRAME, 1);
  return m;
}

export const drawWingedCat = (pose, dir, coat) => drawCat(pose, dir, coat, { wings: true });
export const drawTabbyCat = (pose, dir, coat) => drawCat(pose, dir, coat, { wings: false, collar: true });

function drawCat(pose, dir, coat, { wings, collar = false }) {
  const [rim, base, low, stripe] = CAT_RAMPS[coat ?? 'Original'];
  const FUR = shade(rim, base, low);
  const FAR_FUR = shade(low, low, stripe);
  const c = new PixelCanvas(FRAME, FRAME);
  const m = () => c.mask();
  const rear = dir === 'ne';
  const seated = pose.seated ?? false;
  const wag = pose.wag ?? 0;
  const breath = pose.breath ?? 0;
  const stride = pose.stride ?? 0;
  // Walking away, the rump is nearer the viewer and the shoulders sit a little higher, as with the dog.
  const by = GROUND - 11 + (pose.bob ?? 0);
  const slope = rear ? -1 : 1;
  const hip = [23, seated ? 52 : by - slope];
  const shoulder = [36, seated ? 45 : by + slope * 0.5];
  // Idle frames lift the wings with the tail's wag; walking flaps them with the stride; resting folds them.
  const flap = seated ? wag * 3 : (pose.stride === undefined ? wag * 6 : Math.abs(stride) * 10 - 4);

  // Tail: up and over in a curl, striped, with a cream tip, swaying with the wag.
  const tailBase = [hip[0] - 4, hip[1] - 2];
  const tailMid = [tailBase[0] - 6 + wag, tailBase[1] - 4];
  const tailTip = [tailMid[0] - 1 + wag * 2, tailMid[1] - 8];
  const tail = m().limb(...tailBase, ...tailMid, 4, 3.6).limb(...tailMid, ...tailTip, 3.6, 3.2);
  c.stamp(tail, FUR);
  stripes(c, tail.clone().subtract(m().ellipse(tailTip[0], tailTip[1], 2, 2)), stripe, 3, 1);
  c.paint(m().ellipse(tailTip[0], tailTip[1] - 0.5, 1.6, 1.6).intersect(tail), 'canvas1');

  // The far wing sits behind the body.
  const root = [shoulder[0] - 5, shoulder[1] - (seated ? 5 : 6)];
  if (wings) wing(c, [root[0] + 3, root[1] - 2], flap - 14, seated, FAR_WING, 'steel2', 'steel2');

  // Far legs, darker, as the dog's.
  const leg = (rootAt, step, far, hind) => {
    const footY = GROUND - 1 - (far ? 1 : 0) - Math.max(0, step) * 2;
    const footX = rootAt[0] + step * 3 + (seated && hind ? 3 : 1);
    const knee = [rootAt[0] + step, (rootAt[1] + 2 + footY) / 2];
    const limb = m().limb(rootAt[0], rootAt[1] + 1, ...knee, 3.4, 2.6).limb(...knee, footX, footY, 2.6, 2.3);
    c.stamp(limb.clone().ellipse(footX + 0.5, footY, 2, 1), far ? FAR_FUR : FUR);
    // White socks on the near paws, cream on the far ones.
    c.paint(m().rect(footX - 1, footY - 2, 4, 3).intersect(limb.clone().ellipse(footX + 0.5, footY, 2, 1)), far ? 'sand2' : WHITE);
  };
  if (!seated) {
    leg([shoulder[0] + 1, shoulder[1] - 1], -stride, true, false);
    leg([hip[0] + 1, hip[1] - 1], stride, true, true);
  }

  // Torso with a cream belly, tabby bands across the back and a white chest.
  const torso = m().limb(...hip, ...shoulder, seated ? 10 : 10.5, 10).ellipse(hip[0], hip[1], seated ? 5.5 : 5.8, 4.6 + breath * 0.4);
  c.stamp(torso, FUR);
  const back = m().rect(hip[0] - 4, Math.min(hip[1], shoulder[1]) - 6, shoulder[0] - hip[0] + 6, 4).intersect(torso);
  for (const x of [hip[0] - 1, hip[0] + 4, hip[0] + 9]) c.paint(m().rect(x, 0, 2, FRAME).intersect(back), stripe);
  c.paint(m().rect(hip[0] - 2, Math.max(hip[1], shoulder[1]) + 2, shoulder[0] - hip[0] + 3, 3).intersect(torso), WHITE);
  if (!rear) c.paint(m().ellipse(shoulder[0] + 2, shoulder[1] + 1.5, 3, 3.5).intersect(torso), WHITE);
  if (seated) {
    c.stamp(m().ellipse(hip[0], 53, 4.8, 3.2), FUR);
    leg([hip[0] + 2, 52], 0, false, true);
    leg([shoulder[0], shoulder[1] + 2], 0, false, false);
  } else {
    leg([hip[0] - 2, hip[1] + 1], -stride, false, true);
    leg([shoulder[0] - 1, shoulder[1] + 1], stride, false, false);
  }

  // The near wing folds over the back.
  if (wings) wing(c, root, flap, seated, NEAR_WING, 'snow2', 'sand2');

  // Head: round, with two pointed ears, a striped brow and (from the front) a white muzzle, teal eyes and a pink nose.
  const hx = seated ? 41 : 42;
  const hy = seated ? 37 : shoulder[1] - (rear ? 8 : 9) + breath * 0.5;
  c.stamp(m().limb(shoulder[0] - 1, shoulder[1] - 2, hx - 1, hy + 3, 5.5, 5.5), FUR);
  if (collar) {
    // The Supporter followers' red collar; from the front its gold bell hangs under the chin.
    c.stamp(m().line(hx - 5, hy + 4, hx, hy + 6, 2), shade('crimson1', 'crimson2', 'crimson3'));
    if (!rear) { c.set(hx, hy + 8, 'gold2'); c.set(hx, hy + 7, 'gold1'); }
  }
  const ear = points => m().polygon(points);
  const nearEar = ear([[hx - 6, hy - 1], [hx - 5.5, hy - 9], [hx - 1, hy - 4]]);
  const farEar = ear([[hx + 1, hy - 4], [hx + 5.5, hy - 9], [hx + 6, hy - 1]]);
  c.stamp(farEar, FUR);
  c.stamp(nearEar, FUR);
  if (!rear) {
    c.paint(ear([[hx - 4.5, hy - 2], [hx - 4.5, hy - 7], [hx - 2, hy - 4]]), 'skin2');
    c.paint(ear([[hx + 2.5, hy - 4], [hx + 4.5, hy - 7], [hx + 4.5, hy - 2]]), 'skin2');
  }
  const head = m().ellipse(hx, hy, 6.2, 5.2);
  c.stamp(head, FUR);
  // Brow stripes: three short dark bands.
  for (const x of [hx - 2, hx, hx + 2]) c.paint(m().rect(x, hy - 5, 1, 3).intersect(head), stripe);
  if (rear) {
    // From behind: the back of the head, a lit rim and the bands running down the neck.
    c.paint(m().ellipse(hx - 2, hy - 1, 2.4, 2.4).intersect(head), rim);
    c.paint(m().rect(hx - 1, hy + 2, 1, 3).intersect(head), stripe);
  } else {
    c.paint(m().ellipse(hx + 1, hy + 3, 3.6, 2.2).intersect(head), WHITE);
    c.paint(m().ellipse(hx - 4.5, hy + 2.5, 1.6, 1.5).intersect(head), 'canvas1');
    for (const ex of [hx - 2, hx + 3]) {
      c.set(ex, hy, 'outline');
      c.set(ex, hy + 1, 'teal3');
    }
    c.set(hx + 3, hy - 1, 'outline');
    c.set(hx - 2, hy - 1, 'outline');
    c.set(hx + 1, hy + 2, 'crimson2');
    c.set(hx, hy + 4, 'leather3');
    c.set(hx + 2, hy + 4, 'leather3');
    // Whiskers past the cheek.
    c.set(hx + 7, hy + 3, 'outline');
    c.set(hx + 8, hy + 3, 'outline');
    c.set(hx + 7, hy + 5, 'outline');
  }
  clearBorder(c);
  return c;
}
