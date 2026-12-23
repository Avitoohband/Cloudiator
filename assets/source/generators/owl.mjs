// The owl (Supporter shop pet, idea 236; Avi, 22 Dec 2026), ported pixel for pixel from the approved moving study
// (logs/female-armor-20261222/owl.mjs, outside the repository). The other pets' three actions (idle, walk, sit) on their 64 px
// frame and ground line: it flies where they walk, turns its head all the way round while standing and dozes while resting.
// Coats swap all seven inks; `Tawny` is the owl's own colors. It has an atlas of its own (`owl`).
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { FRAME, GROUND, clearBorder } from './rig.mjs';

const shade = PixelCanvas.shade, m = () => new Mask(FRAME, FRAME);

// [rim, base, low, deep, face, belly, eye]
export const OWL = {
  Tawny: ['wood1', 'leather1', 'leather2', 'leather3', 'canvas1', 'sand1', 'gold2'], Snowy: ['white', 'snow1', 'snow3', 'steel3', 'white', 'snow2', 'gold1'],
  Night: ['steel3', 'gray4', 'shadow', 'shadow', 'steel2', 'steel4', 'fire2'], Barn: ['gold1', 'sand2', 'sand4', 'leather2', 'white', 'canvas1', 'outline'],
  Rose: ['skin1', 'crimson1', 'crimson2', 'crimson3', 'canvas1', 'skin1', 'gold1'], Amethyst: ['snow2', 'violet1', 'violet2', 'shadow', 'snow1', 'snow3', 'gold1'],
};
export const OWL_POSES = {
  idle: { d: [900, 140, 700, 900], f: [{}, { blink: 1 }, { breath: 1 }, { turn: 1, breath: 1 }] },
  walk: { d: [90, 90, 100, 90, 90, 100], f: [{ fly: 1, w: 1, y: 1 }, { fly: 1, w: .55, y: 0 }, { fly: 1, w: -.15, y: -1 }, { fly: 1, w: -.8, y: -2 }, { fly: 1, w: -.4, y: -1 }, { fly: 1, w: .5, y: 0 }] },
  sit: { d: [1100, 1000], f: [{ sleep: 1 }, { sleep: 1, breath: 1 }] },
};
export function owl(pose, dir, coat = 'Tawny') {
  const [rim, base, low, deep, face, belly, eye] = OWL[coat], c = new PixelCanvas(FRAME, FRAME), FUR = shade(rim, base, low), FAR = shade(low, deep, deep), rear = dir === 'ne', b = pose.breath ?? 0;
  const head = (hx, hy) => {
    const back = rear !== !!pose.turn, s = back ? 0 : 1; // turned: an idle owl looks right behind itself
    const tuft = m().polygon([[hx - 6, hy - 2], [hx - 6.4, hy - 8], [hx - 1.4, hy - 4]]).union(m().polygon([[hx + 2, hy - 4], [hx + 6.6, hy - 8], [hx + 6.4, hy - 1.4]]));
    if (coat === 'Snowy' || coat === 'Barn') c.stamp(m().ellipse(hx, hy, 6.6, 5.6), FUR); else c.stamp(m().ellipse(hx, hy, 6.6, 5.4).union(tuft), FUR);
    if (!s) { for (const [x, y] of [[-3, -1], [0, 1], [3, -1], [-1, -3], [2, 3], [-3, 3]]) c.set(hx + x, hy + y, low); return; }
    const L = [hx - 2.4, hy + .4], R = [hx + 3.4, hy + .4];
    const disc = m().ellipse(L[0], L[1], 3.1, 3.4).union(m().ellipse(R[0], R[1], 3.1, 3.4)).intersect(m().ellipse(hx + .3, hy + .2, 6.1, 5)); c.paint(disc, face);
    c.paint(m().line(hx + .5, hy - 4, hx + .5, hy - 1), low);
    for (const [x, y] of [L, R]) {
      const X = Math.round(x - .5), Y = Math.round(y - 1);
      if (pose.sleep || pose.blink) { c.set(X - 1, Y + 1, deep); c.set(X, Y + 1.6, deep); c.set(X + 1, Y + 1, deep); }
      else { c.paint(m().rect(X - 1, Y - 1, 3, 3), eye); c.paint(m().rect(X, Y - 1, 2, 2), 'outline'); if (eye === 'outline') c.set(X, Y - 1, 'white'); else c.set(X, Y - 1, 'shadow'); }
    }
    c.set(hx + .5, hy + 2, 'gold2'); c.set(hx + .5, hy + 3, 'gold3');
  };
  if (pose.fly) {
    const y = GROUND - 20 + pose.y, w = pose.w, wing = (ox, oy, far) => { // a broad wing: root along the back, a bowed leading edge, five feather tips
      const deg = w >= 0 ? 178 - 66 * w : 178 - 74 * w, r = deg * Math.PI / 180, d = [Math.cos(r), -Math.sin(r)], L = 12 + 5 * Math.abs(w), F = [ox + 3, oy - 1], B = [ox - 6, oy + 1], P = (t, q) => [F[0] + (B[0] - F[0]) * q + d[0] * L * t, F[1] + (B[1] - F[1]) * q + d[1] * L * t];
      const tips = [[1, .1], [1.02, .45], [.88, .75], [.72, 1.02], [.5, 1.22]], pts = [F, P(.5, -.28), P(.86, -.2)];
      tips.forEach(([t, q], i) => { pts.push(P(t, q)); if (i < 4) pts.push(P((t + tips[i + 1][0]) / 2 - .13, (q + tips[i + 1][1]) / 2)); }); pts.push(B);
      const mk = m().polygon(pts); c.stamp(mk, far ? FAR : FUR); if (far) return;
      for (const [t, q] of tips.slice(1)) c.paint(m().line(...P(t * .5, q * .8), ...P(t * .9, q * .98)).intersect(mk), low);
      c.paint(m().line(...P(.42, .1), ...P(.36, .95)).intersect(mk), deep);
    };
    wing(39, y - 1, true);
    c.stamp(m().polygon([[24, y - 1], [16, y + 2], [17, y + 6], [26, y + 4]]), shade(base, low, deep)); // tail fan
    const body = m().limb(25, y + 1.5, 35, y, 7, 9); c.stamp(body, FUR);
    if (!rear) c.paint(m().limb(28, y + 4, 36, y + 3, 2.4, 3.4).intersect(body), belly);
    c.paint(m().line(27, y + 6, 30, y + 6), 'gold3');
    head(39, y - 3); wing(31, y - 1, false);
  } else {
    const bx = 31, by = 50 - b * .5;
    if (rear) c.stamp(m().polygon([[bx - 4, 52], [bx - 6, 58], [bx - 1, 58], [bx + 1, 53]]), shade(base, low, deep));
    else c.stamp(m().polygon([[bx - 5, 52], [bx - 8, 57], [bx - 4, 58], [bx - 1, 53]]), shade(base, low, deep));
    if (!pose.sleep) for (const x of [bx - 1, bx + 3]) { c.stamp(m().rect(x, 56, 2, 2), 'gold2'); c.set(x + 2, 57, 'gold3'); }
    const body = m().ellipse(bx, by + (pose.sleep ? 1.4 : 0), 6.2 + b * .3, pose.sleep ? 6 : 6.8); c.stamp(body, FUR);
    if (!rear) { const bel = m().ellipse(bx + 2, by + 1.5, 4, 5.4).intersect(body); c.paint(bel, belly); for (const [x, y] of [[0, 0], [3, 0], [1, 2], [4, 2], [0, 4], [3, 4]]) if (bel.has(bx + x, Math.round(by) + y)) c.set(bx + x, Math.round(by) + y, low); }
    const wing = m().polygon([[bx - 6, by - 4], [bx - 1, by - 4], [bx + (rear ? 1 : -1), by + 3], [bx - 5, by + 8], [bx - 7, by + 4]]); c.stamp(wing, FUR);
    for (let i = 0; i < 3; i++) c.paint(m().line(bx - 5, by + i * 2.4, bx - 2, by - 1 + i * 2.4).intersect(wing), i % 2 ? deep : low);
    if (rear) { const w2 = m().polygon([[bx + 1, by - 4], [bx + 6, by - 3], [bx + 6.5, by + 4], [bx + 2, by + 7]]); c.stamp(w2, shade(base, low, deep)); c.paint(m().line(bx + 3, by, bx + 5, by + 1), deep); }
    head(bx + 1.5, 40 + (pose.sleep ? 2.4 : 0) - b * .4);
  }
  clearBorder(c); return c;
}
