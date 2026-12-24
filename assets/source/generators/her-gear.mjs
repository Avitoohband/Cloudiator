// His weapons, shields and bows over her body (2.0.8 Task 15). Every gear frame is his, drawn on his rig and cut by his wider
// body, so over her slimmer body some of its edges had nothing behind them (the Task 6 review's slits): a hole where his arm
// or torso hid the piece and hers does not, and the piece's un-outlined edge (a bow string, a spear binding, a hilt) that his
// body, clothes or armor backed. Her fill for each gear layer closes both in his outline ink. The game draws it first, under
// her body (actors.ts `layersFor`), so her body, clothes, armor, hair and the piece itself all cover it: it shows only where
// her figure would leave open ground beside the piece. No gear colour is involved, so every dye of the piece keeps working,
// and his frames are untouched.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE, hexToRgba } from '../tools/palette.mjs';
import { GEAR, GEAR_PAINTERS } from './gear.mjs';
import { PAINTERS } from './gladiator.mjs';
import { herMasks, renderHer } from './her-rig.mjs';
import { GLADIATOR_ACTIONS } from './poses.mjs';
import { FRAME, SLOT_ORDER, bodyShapes, clearBorder, renderLayers, skeleton } from './rig.mjs';
import { WEAPON_SKINS, WEAPON_SKIN_PAINTERS } from './weapon-skins.mjs';

const BODY_SLOTS = new Set(['farLeg', 'nearLeg', 'farArm', 'torso', 'head', 'nearArm']);
const VIEW_DIR = { front: 'se', back: 'ne' };
const INK = hexToRgba(PALETTE.outline);
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Her fill layer for one of his gear layers. */
export const herFillId = layer => `her-fill-${layer}`;

/** Every weapon, shield and bow a gladiator draws, with his painter: his four weapons and his shield, every tier weapon and
 *  shield, every weapon skin (38). A dye recolours a piece and keeps its silhouette, so one fill serves all its dyes. */
export const HER_FILL_GEAR = Object.fromEntries([
  ...['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield'].map(id => [id, PAINTERS[id]]),
  ...Object.values(GEAR.templates).filter(t => t.slot === 'weapon' || t.slot === 'offHand').map(t => [t.layer, GEAR_PAINTERS[t.layer]]),
  ...Object.values(WEAPON_SKINS).map(s => [s.layer, WEAPON_SKIN_PAINTERS[s.layer]]),
]);

/** His figure behind a piece: his body, clothes and sash, and every armor he can wear (early and tier; head, body, feet). */
export const HER_FILL_BACKING = Object.fromEntries([
  ...['body', 'cloth', 'accent', 'armor-light', 'armor-heavy', 'head-hood', 'head-helmet', 'head-helmet-crest'].map(id => [id, PAINTERS[id]]),
  ...Object.values(GEAR.templates).filter(t => ['head', 'body', 'feet'].includes(t.slot)).map(t => [t.layer, GEAR_PAINTERS[t.layer]]),
]);

/** His piece on his skeleton, painted exactly as his frame is, but cut by her body parts in front instead of his. */
function hisPieceHerCut(pose, view, painter, shapes) {
  const S = skeleton(pose, view), order = SLOT_ORDER[view];
  const parts = [];
  painter({ ...S, shapes: bodyShapes(S), part: (slot, draw) => parts.push({ slot, draw }) });
  parts.sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));
  const out = new PixelCanvas(FRAME, FRAME);
  for (const { slot, draw } of parts) {
    if (!order.includes(slot)) throw new Error(`Unknown slot ${slot}`);
    const temp = new PixelCanvas(FRAME, FRAME);
    draw(temp);
    const occluder = new Mask(FRAME, FRAME);
    for (const front of order.slice(order.indexOf(slot) + 1)) if (BODY_SLOTS.has(front)) occluder.union(shapes[front].dilate());
    temp.erase(occluder);
    out.blit(temp, 0, 0);
  }
  clearBorder(out);
  return out;
}

const alpha = canvas => {
  const m = new Uint8Array(FRAME * FRAME);
  for (let q = 0; q < m.length; q += 1) m[q] = canvas.data[q * 4 + 3] ? 1 : 0;
  return m;
};

/**
 * One fill frame: in outline ink, (1) every pixel of the piece that her body parts no longer hide (his piece cut by her body
 * minus his frame), and (2) every open pixel beside a piece pixel that is not outline ink where his figure stood (`backing`:
 * his body, clothes, sash or any armor he can wear). Never where her body is (it covers the fill anyway).
 */
export function herFill(his, cut, herBody, backing) {
  const fill = new PixelCanvas(FRAME, FRAME);
  const piece = alpha(his), body = alpha(herBody), d = his.data;
  const bare = q => piece[q] && !(d[q * 4] === INK[0] && d[q * 4 + 1] === INK[1] && d[q * 4 + 2] === INK[2]);
  for (let q = 0; q < FRAME * FRAME; q += 1) {
    if (piece[q] || body[q]) continue;
    const x = q % FRAME, y = (q - x) / FRAME;
    const hole = cut.data[q * 4 + 3] > 0;
    const edge = backing[q] && N4.some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < FRAME && ny < FRAME && bare(ny * FRAME + nx);
    });
    if (hole || edge) fill.data.set(INK, q * 4);
  }
  clearBorder(fill);
  return fill;
}

/**
 * Her fill frames for every gear layer in `gear` (id -> his painter), named `her-fill-<id>/<action>/<dir>/<i>` in her
 * frames' order (pose, then layer), with his frame pivots. `backing` paints his figure (id -> painter), `herBody` her body.
 */
export function renderHerFills(gear = HER_FILL_GEAR, backing = HER_FILL_BACKING, herBody = PAINTERS['body-female']) {
  const frames = [];
  for (const [action, def] of Object.entries(GLADIATOR_ACTIONS)) {
    for (const view of def.views) {
      const anchor = def.anchor ? { anchorX: def.anchor.x, anchorY: def.anchor.y } : {};
      def.frames.forEach((pose, i) => {
        const shapes = herMasks(pose, view), body = renderHer(pose, view, herBody, true);
        const behind = new Uint8Array(FRAME * FRAME);
        for (const canvas of Object.values(renderLayers(pose, view, backing))) alpha(canvas).forEach((v, q) => { if (v) behind[q] = 1; });
        const his = renderLayers(pose, view, gear);
        for (const [id, painter] of Object.entries(gear)) {
          const canvas = herFill(his[id], hisPieceHerCut(pose, view, painter, shapes), body, behind);
          frames.push({ name: `${herFillId(id)}/${action}/${VIEW_DIR[view]}/${i}`, canvas, ...anchor });
        }
      });
    }
  }
  return frames;
}
