import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import { skeleton } from '../../assets/source/generators/rig.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { sheet } from './skins-preview';
import manifest from '../../public/assets/manifest.json';

const g = manifest.actors.gladiator;
const actors = sheet(g.atlas);
const pins = {
  'ashroad-ronin': '09d7931ddcc4e52a0fab478e902f940ce67513182840e91da51252e048ee1743',
  'threadstep-ninja': 'd540db4fdef545953df256eea44edb4e418aa5493aeb48d786ce413eba740fbf',
  'bellgrove-guardian': 'c94430f38504379f1c0f92a0c52598f1c21853c20a82993c92efe8146d9a5310',
  'copper-lantern': '8e3f932c95040ff7c9c20920fa36f6a228ef4fdcddaae97d76bbf0dd672bce96',
  'saturnalia-reveler': '05f48fb8fd36935ee8ee9491702fb617212a580bdb73368216cbce49100220c3',
  'frostbell-legionary': '25f49d6ac7979912f47bae22b38692a411d825ad1fadb062b2e85fd72145c97a',
  'yule-night-watch': '4ae09d06d94616c5e76a8c8ed1c93fb16d1fa3d317c83424b0d03c09fd8708f1',
};

it('pins each outfit by frame name and decoded art across both cuts and the shared head', () => {
  expect(Object.keys(g.skinLayers)).toEqual(Object.keys(pins));
  for (const id of Object.keys(pins) as (keyof typeof pins)[]) {
    const key = 'skin-' + id;
    expect(g.skinLayers[id]).toEqual({ male: key, female: key + '-female' });
    expect(g.skinHeads[id].layer).toBe(key + '-head');
    expect(actors.capture(key, 3 * 71)).toBe(pins[id]);
    for (const fit of Object.values(g.skinLayers[id])) expect(g.dyes.layers).not.toHaveProperty(fit);
    expect(g.dyes.layers).not.toHaveProperty(g.skinHeads[id].layer);
  }
});

it('swings the Ronin scarf tails relative to the neck through both walks', () => {
  for (const dir of ['se', 'ne']) for (const layer of Object.values(g.skinLayers['ashroad-ronin'])) {
    const tails = new Set<string>();
    for (const [i, raw] of GLADIATOR_ACTIONS.walk.frames.entries()) {
      const { p } = skeleton(raw, dir === 'se' ? 'front' : 'back') as unknown as { p: { neck: number[] } };
      const [x, y] = p.neck.map(Math.round);
      const frame = actors.pixels(layer + '/walk/' + dir + '/' + i);
      // Only scarf fabric extends this far behind the shoulders.
      const dots: string[] = [];
      for (let u = -20; u <= -12; u++) for (let v = -8; v <= 12; v++) {
        const pos = ((y + v) * 64 + x + u) * 4;
        if (frame[pos] > 100 && frame[pos] > frame[pos + 1] * 2) dots.push([u, v].join(','));
      }
      expect(dots.length).toBeGreaterThan(6);
      tails.add(dots.join(' '));
    }
    expect(tails.size).toBeGreaterThanOrEqual(5);
  }
});

it('leaves the eyes open and covers the mouth on both Ninja faces, with hair under open hats', () => {
  for (const suffix of ['idle/se/0', 'walk/se/0', 'walk/se/3']) {
    const hood = actors.pixels('skin-threadstep-ninja-head/' + suffix);
    const [action, , index] = suffix.split('/');
    const { p } = skeleton(GLADIATOR_ACTIONS[action].frames[Number(index)], 'front') as unknown as { p: { head: number[] } };
    const [x, y] = p.head.map(Math.round);
    const alpha = (dx: number, dy: number) => hood[((y + dy) * 64 + x + dx) * 4 + 3];
    expect([alpha(3, -1), alpha(3, 0), alpha(4, -1)]).toEqual([0, 0, 0]);
    for (let v = 1; v <= 4; v++) for (let u = 0; u <= 5; u++) expect(alpha(u, v)).toBe(255);
    for (const head of Object.values(g.skinHeads).filter(h => !h.hidesHair)) {
      const hat = actors.pixels(head.layer + '/' + suffix);
      for (const style of ['hair', 'hair-long', 'hair-ponytail']) {
        const hair = actors.pixels(style + '/' + suffix);
        let visible = 0;
        for (let j = 3; j < hair.length; j += 4) if (hair[j] && !hat[j]) visible++;
        expect(visible, head.layer + ' ' + style).toBeGreaterThan(5);
      }
    }
  }
});

it('keeps the eye slit, visor and Yule face opening off the back in every idle and walk frame', () => {
  const { teal1, teal2, teal3, teal4, leaf1, leaf2, leaf3 } = manifest.palette;
  const teal = new Set([teal1, teal2, teal3, teal4].map(hex => parseInt(hex.slice(1), 16)));
  const pine = new Set([leaf1, leaf2, leaf3].map(hex => parseInt(hex.slice(1), 16)));
  expect(manifest.directions.nw).toEqual({ source: 'ne', flipX: true });
  for (const action of ['idle', 'walk']) for (const [i, raw] of GLADIATOR_ACTIONS[action].frames.entries()) {
    const { p } = skeleton(raw, 'back') as unknown as { p: { head: number[] } };
    const [x, y] = p.head.map(Math.round);
    for (const id of ['threadstep-ninja', 'copper-lantern', 'yule-night-watch'] as const) {
      const name = [g.skinHeads[id].layer, action, 'ne', i].join('/');
      const frame = actors.pixels(name);
      for (let v = -4; v <= (id === 'copper-lantern' ? -3 : 3); v++) for (let u = -5; u <= 5; u++) {
        const offset = ((y + v) * 64 + x + u) * 4;
        const rgb = frame.readUIntBE(offset, 3);
        const cloth = id === 'yule-night-watch' ? pine.has(rgb) : !teal.has(rgb);
        if (!cloth || frame[offset + 3] !== 255) throw new Error(name + ' at ' + [u, v]);
      }
    }
  }
});

it('keeps the real pre-redraw camp and shop crops from 2531af02', () => {
  const base = join(__dirname, '../../docs/operations/art-review/outfits/before/idle-2531af02.png');
  const { width, height, rgba } = decodePng(readFileSync(base));
  expect([width, height]).toEqual([5 * 64, 7 * 64]);
  expect(createHash('sha256').update(rgba).digest('hex')).toBe('675424d48cddb3a4b53d852361209699e956da906e90f01eadb4e966745b43c0');
});
