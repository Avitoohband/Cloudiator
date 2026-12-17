import { PixelCanvas } from '../tools/canvas.mjs';

// A whole style fits in one shop cell. Keep the gable, crest and lit windows
// legible at 16 px, with a different skyline for each house.
const houses = {
  firebird: {
    colors: {
      r: 'crimson2', s: 'crimson3', h: 'crimson1', d: 'crimson4',
      g: 'gold2', G: 'gold1', w: 'canvas1', b: 'sand4',
    },
    rows: [
      '...........Ghr',
      '...........g..',
      '.......gg.grg.',
      '.....Ghhh#Grsg',
      '....Grhrhgrrss',
      '...Gdgdhr#GGgg',
      '..Gdg@gdrs#w#b',
      '.Grddgddrsbw@b',
      'GggggggggggwYb',
      '.ddddddddb#agb',
      '.b@bggb@bbgrrb',
      '.bYdrrdYbbrgsb',
      '.wbdhgdbwbdsd.',
      '.bbdrsdbba....',
    ],
  },
  frostglass: {
    colors: {
      r: 'water2', s: 'water3', h: 'water1', d: 'teal4',
      g: 'snow2', G: 'white', w: 'steel1', b: 'snow3',
    },
    rows: [
      '...........G..',
      '..........Ghr.',
      '..........Grs.',
      '.....GGGGGhrsG',
      '....GhrhrGrrsG',
      '...GdGdsrGsssG',
      '..GdhGhdrsGGgb',
      '.GrddGddss#w#b',
      'GGGGGggggggw@b',
      '.gbddddbgbswYb',
      '.w@dddd@wbdwgb',
      '.wYdhrdYwbdbbr',
      '.hbdrGdbbhgGh.',
      'Ggbdrsdbgg....',
    ],
  },
  wildthorn: {
    colors: {
      r: 'grass3', s: 'leaf2', h: 'grass2', d: 'wood4',
      g: 'wood1', G: 'grass1', w: 'sand1', b: 'wood2', f: 'crimson1',
    },
    rows: [
      '..........ggb.',
      '..........bd..',
      '.......Ghhrb..',
      '....Ghhrgrsrh.',
      '...hrrrhrrhrs.',
      '..Grd@Ydrsrhrh',
      '.GhrdY@dsrrsrf',
      '.hrfsddssrsrss',
      'hsrggbbgbbsfr.',
      '.rdddddddbsr#.',
      '.s@bddb@bbdwY.',
      '.bYdhrdYbbhhs.',
      'GhfdGYdbbGfss.',
      'frsdrsdrsrs...',
    ],
  },
};

export function renderHouseIcons() {
  return Object.entries(houses).map(([id, { colors, rows }]) => {
    const canvas = new PixelCanvas(16, 16);
    const ink = { '#': 'outline', '@': 'fire1', Y: 'fire2', a: 'wood3', ...colors };
    for (const [y, row] of rows.entries()) {
      for (const [x, key] of [...row].entries()) {
        if (key !== '.') canvas.set(x + 1, y + 1, ink[key]);
      }
    }
    return { name: 'icon/' + id, canvas: canvas.outlineAll(), anchorX: 8, anchorY: 8 };
  });
}
