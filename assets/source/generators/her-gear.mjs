// His weapons, shields and bows over her body (2.0.8 Task 15). Every gear frame is his, drawn on his rig and cut by his wider
// body, so over her slimmer body some of its edges had nothing behind them (the Task 6 review's slits): a hole where his arm
// or torso hid the piece and hers does not, and the piece's un-outlined edge (a bow string, a spear binding, a hilt) that his
// body, clothes or armor backed. Her fill for each gear layer closes both in his outline ink. The game draws it first, under
// her body (actors.ts `layersFor`), so her body, clothes, armor, hair and the piece itself all cover it: it shows only where
// her figure would leave open ground beside the piece. No gear colour is involved, so every dye of the piece keeps working,
// and his frames are untouched.
import { PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE, hexToRgba } from '../tools/palette.mjs';
import { GEAR, GEAR_PAINTERS } from './gear.mjs';
import { PAINTERS } from './gladiator.mjs';
import { PLAIN_WEAPON_PAINTERS } from './plain-weapons.mjs';
import { herMasks, renderHer } from './her-rig.mjs';
import { GLADIATOR_ACTIONS } from './poses.mjs';
import { FRAME, clearBorder, renderLayers } from './rig.mjs';
import { WEAPON_SKINS, WEAPON_SKIN_PAINTERS } from './weapon-skins.mjs';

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
 * Fills that are one picture on screen share one (2.0.9). Her body and the piece are drawn over a fill, so a fill pixel under
 * either shows nothing: each frame takes the first earlier picture that differs from its own only there, and the sheet keeps
 * one cell for both (her sheet shares cells between identical frames). `fills`: { frame, hidden }, `hidden` the alpha mask of
 * her body and the piece in that frame. Without this the bigger plain weapons would add a row to her sheet. An empty fill (a
 * sleeper, or nothing to close) stays empty.
 */
function shareFills(fills) {
  const groups = [];
  for (const { frame, hidden } of fills) {
    const own = alpha(frame.canvas);
    if (!own.includes(1)) continue;
    const open = own.map((v, q) => v | hidden[q]);
    let group = groups.find(g => own.every((v, q) => !(v | g.ink[q]) || (open[q] && g.open[q])));
    if (!group) groups.push(group = { ink: own, open, frames: [] });
    else {
      group.ink = group.ink.map((v, q) => v | own[q]);
      group.open = group.open.map((v, q) => v & open[q]);
    }
    group.frames.push(frame);
  }
  for (const { ink, frames } of groups) for (const frame of frames) {
    const canvas = new PixelCanvas(FRAME, FRAME);
    ink.forEach((v, q) => { if (v) canvas.data.set(INK, q * 4); });
    frame.canvas = canvas;
  }
}

/**
 * Her fill frames for every gear layer in `gear` (id -> his painter), named `her-fill-<id>/<action>/<dir>/<i>` in her
 * frames' order (pose, then layer), with his frame pivots. `backing` paints his figure (id -> painter), `herBody` her body.
 */
export function renderHerFills(gear = HER_FILL_GEAR, backing = HER_FILL_BACKING, herBody = PAINTERS['body-female']) {
  const frames = [], plain = [];
  for (const [action, def] of Object.entries(GLADIATOR_ACTIONS)) {
    for (const view of def.views) {
      const anchor = def.anchor ? { anchorX: def.anchor.x, anchorY: def.anchor.y } : {};
      def.frames.forEach((pose, i) => {
        const body = renderHer(pose, view, herBody, true);
        const behind = new Uint8Array(FRAME * FRAME);
        for (const canvas of Object.values(renderLayers(pose, view, backing))) alpha(canvas).forEach((v, q) => { if (v) behind[q] = 1; });
        // His pieces as his frames draw them, and the same pieces cut by her body parts in front instead of his.
        const his = renderLayers(pose, view, gear), cut = renderLayers(pose, view, gear, { occluderShapes: herMasks(pose, view) });
        for (const id of Object.keys(gear)) {
          const canvas = herFill(his[id], cut[id], body, behind);
          const frame = { name: `${herFillId(id)}/${action}/${VIEW_DIR[view]}/${i}`, canvas, ...anchor };
          frames.push(frame);
          if (Object.hasOwn(PLAIN_WEAPON_PAINTERS, id)) {
            const hidden = alpha(his[id]);
            alpha(body).forEach((v, q) => { hidden[q] |= v; });
            plain.push({ frame, hidden });
          }
        }
      });
    }
  }
  shareFills(plain);
  return frames;
}
