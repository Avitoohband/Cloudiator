import { PixelCanvas } from '../tools/canvas.mjs';

const shade = PixelCanvas.shade;
const flame = (c, m) => {
  c.stamp(m().polygon([[8, 1], [11, 6], [12, 4], [14, 10], [12, 13], [8, 15], [4, 13], [2, 10], [5, 6], [5, 9]]),
    shade('fire2', 'fire3', 'fire4'));
  c.paint(m().polygon([[8, 7], [11, 11], [8, 14], [6, 11]]), 'fire1');
};
const crystal = (c, m) => {
  c.stamp(m().polygon([[8, 1], [12, 6], [12, 11], [8, 15], [4, 11], [4, 6]]), shade('snow1', 'water1', 'water2'));
  c.paint(m().line(8, 3, 8, 12, 1).line(5, 7, 8, 5, 1), 'snow1');
};
const lightning = (c, m) => c.stamp(m().polygon([[8, 1], [13, 1], [10, 6], [14, 6], [6, 15], [7, 9], [3, 9]]),
  shade('gold1', 'violet1', 'violet2'));
const shield = (c, m, bands = false) => {
  c.stamp(m().polygon([[3, 2], [13, 2], [13, 9], [10, 13], [8, 15], [6, 13], [3, 9]]), shade('steel1', 'teal2', 'teal3'));
  const mark = bands ? m().line(4, 6, 11, 6, 1).line(5, 9, 10, 9, 1) : m().line(8, 4, 8, 11, 1).line(5, 7, 11, 7, 1);
  c.paint(mark, 'gold1');
};
const spirit = (c, m, colors) => {
  c.stamp(m().ellipse(8, 8, 5.3, 5.1).polygon([[6, 10], [12, 10], [11, 14], [3, 14], [7, 12]]), shade(...colors));
  c.paint(m().rect(6, 7, 1, 1).rect(10, 6, 1, 1), 'outline');
};
const banner = (c, m, rally = false) => {
  c.stamp(m().line(4, 1, 4, 14, 1), 'steel2');
  c.stamp(m().polygon([[5, 2], [14, 4], [11, 7], [14, 10], [5, 9]]), shade('gold1', 'gold2', 'crimson2'));
  if (rally) c.paint(m().line(7, 6, 10, 4, 1).line(10, 4, 12, 5, 1), 'white');
};
const arrow = (c, m, split = false) => {
  c.stamp(m().line(3, 13, 12, 4, 1).polygon([[8, 3], [14, 2], [13, 8]]), shade('steel1', 'gold2', 'gold3'));
  c.paint(m().line(4, 12, 4, 9, 1), 'grass2');
  if (split) c.stamp(m().line(6, 13, 13, 9, 1).polygon([[11, 9], [15, 8], [14, 12]]), 'teal1');
};

export const PVE_ICONS = {
  'pve-role-tank': (c, m) => shield(c, m),
  'pve-role-summoner': (c, m) => spirit(c, m, ['white', 'violet1', 'violet2']),
  'pve-role-buffer': (c, m) => banner(c, m),
  'pve-role-ranger': (c, m) => arrow(c, m),
  'pve-ability-stand-firm': (c, m) => shield(c, m),
  'pve-ability-shield-line': (c, m) => shield(c, m, true),
  'pve-ability-call-ember-spirit': (c, m) => spirit(c, m, ['fire1', 'fire3', 'fire4']),
  'pve-ability-call-frost-spirit': (c, m) => spirit(c, m, ['snow1', 'water1', 'water3']),
  'pve-ability-rally': (c, m) => banner(c, m, true),
  'pve-ability-ward': (c, m) => {
    c.stamp(m().ellipse(8, 8, 5.5, 5.5), shade('snow1', 'teal1', 'water3'));
    c.paint(m().line(8, 4, 8, 11, 1).line(4, 8, 11, 8, 1), 'white');
  },
  'pve-ability-longshot': (c, m) => arrow(c, m),
  'pve-ability-split-shot': (c, m) => arrow(c, m, true),
  'pve-element-ember': flame,
  'pve-element-frost': crystal,
  'pve-element-storm': lightning,
};
