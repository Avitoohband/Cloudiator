// Ink keys from the approved 15 Dec gear progression study. Each stamp is one art pixel per character.
import { PixelCanvas } from '../tools/canvas.mjs';

// H white, h/m/d/k plate, a/b/c/f cloth, y/t/n trim, i/o outline and near-black.
const ramps = {
  15: 'canvas1 leather1 leather2 leather3 teal1 teal2 teal3 teal4 gold1 sand3 sand4',
  17: 'steel1 steel2 steel4 gray4 teal1 teal2 teal3 teal4 canvas1 gold2 gold3',
  20: 'sand1 leather1 leather3 wood4 fire2 crimson1 crimson2 crimson4 gold1 fire3 crimson3',
  22: 'steel2 steel4 gray4 shadow fire1 fire3 fire4 crimson4 gold1 leather1 leather3',
  25: 'snow1 snow2 steel3 steel4 water1 water2 water3 teal4 snow1 water1 water3',
  27: 'steel1 steel2 steel4 gray4 water1 water2 water3 teal4 steel1 steel3 steel4',
  30: 'fire1 gold1 gold2 gold3 crimson1 crimson2 crimson3 crimson4 white snow1 steel2'
};

export const MATERIALS = 'hmdkabcfytn';

export function inks(level, overrides) {
  const colors = {
    i: 'outline', o: 'shadow', H: 'white', q: 'skin4', w: 'wood3', e: 'leather1',
    v: 'steel2', u: 'steel1', g: 'gold1', j: 'gold2', z: 'gold3', p: 'fire1',
  };
  const ramp = ramps[level].split(' ');
  [...MATERIALS].forEach((key, i) => { colors[key] = ramp[i]; });
  return { ...colors, ...overrides };
}

export function studio(level, c = new PixelCanvas(64, 64), overrides) {
  const colors = inks(level, overrides);
  function stamp(x, y, ...rows) {
    rows.forEach((row, j) => [...row].forEach((key, i) => {
      if (key !== '.' && key !== ' ') c.set(x + i, y + j, colors[key]);
    }));
  }
  function line(key, x0, y0, x1, y1, width = 1) {
    c.paint(c.mask().line(x0, y0, x1, y1, width), colors[key]);
  }
  function polygon(key, points) { c.paint(c.mask().polygon(points), colors[key]); }
  function oval(key, x, y, rx, ry) { c.paint(c.mask().ellipse(x, y, rx, ry), colors[key]); }
  function finish() { return c.outlineAll(); }
  return { c, stamp, line, polygon, oval, finish };
}
