// 2.0.9 "Plain weapons you can see": the four plain weapons (the level 1, 5 and 10 pieces) drawn bigger, as in Avi's approved
// mockup. Same layers, cells and sheet sizes: only the pictures of the sheets that draw them change.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { ACTOR_BOXES } from '@/game/camp-scene';
import { PLAIN_WEAPON_PAINTERS, plainArt } from '../../assets/source/generators/plain-weapons.mjs';
import { renderGladiator } from '../../assets/source/generators/gladiator.mjs';
import { renderHerFills } from '../../assets/source/generators/her-gear.mjs';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import { dirVec, skeleton } from '../../assets/source/generators/rig.mjs';
import { PALETTE } from '../../assets/source/tools/palette.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { applyDye } from '../../assets/source/tools/skin-review.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';

const PUBLIC = join(__dirname, '../../public/assets');
const manifest = loadAssetManifest();
const G = manifest.actors.gladiator;
const KINDS = ['sword', 'axe', 'spear', 'bow'] as const;
type Kind = (typeof KINDS)[number];

// ---- shipped frames ----
const sheets = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
function sheet(atlas: string) {
  let s = sheets.get(atlas);
  if (!s) sheets.set(atlas, s = decodePng(readFileSync(join(PUBLIC, manifest.atlases[atlas].image))) as { width: number; height: number; rgba: Uint8Array });
  return s;
}
function cell(atlas: string, name: string): Uint8Array {
  const f = manifest.atlases[atlas].frames[name];
  if (!f) throw new Error(`no frame ${atlas}:${name}`);
  const { width, rgba } = sheet(atlas);
  const out = new Uint8Array(64 * 64 * 4);
  for (let row = 0; row < 64; row += 1) out.set(rgba.subarray(((f.y + row) * width + f.x) * 4, ((f.y + row) * width + f.x + 64) * 4), row * 256);
  return out;
}
const suffixes = (atlas: string, layer: string) => Object.keys(manifest.atlases[atlas].frames)
  .filter(n => n.startsWith(layer + '/')).map(n => n.slice(layer.length + 1));

// ---- inks ----
const rgb = (ink: string) => (PALETTE as Record<string, string>)[ink].toLowerCase();
const hexAt = (d: Uint8Array, p: number) => '#' + [0, 1, 2].map(i => d[p * 4 + i].toString(16).padStart(2, '0')).join('');
/** What a weapon dye may recolour, and what it never does: the leather grip, the bow string and the outline. */
const DYED = ['steel1', 'steel2', 'steel3', 'steel4', 'gold1', 'gold2', 'gold3', 'wood1', 'wood2', 'wood3', 'crimson2', 'crimson3'].map(rgb);
const UNDYED = ['leather2', 'leather3', 'gray1', 'outline'].map(rgb);

/** Every shipped layer a plain weapon is drawn in: the four on the gladiators sheet and their four under a skin. */
const LAYERS = KINDS.flatMap(kind => [
  { layer: `weapon-${kind}`, atlas: G.atlas, kind },
  { layer: `costume-weapon-${kind}`, atlas: G.skinEquipment.atlas, kind },
]);

// ---- the resting source drawing ----
/** The rest angle and the grip pivot of gear-hands.mjs, which the drawings share. */
const REST: Record<Kind, number> = { sword: 209, axe: 208, spear: 198, bow: 180 };
const PIVOT: Record<Kind, [number, number]> = { sword: [27, 43], axe: [27, 43], spear: [27, 43], bow: [41, 42] };
/** Extent in pixels along (`along`) and across (`across`) a weapon's axis of its drawn pixels in the given ink ramps (not the outline). */
function extent(kind: Kind, ramps?: string[]) {
  const art = plainArt(kind), d = dirVec(REST[kind], 1), n = [-d[1], d[0]];
  const along: number[] = [], across: number[] = [];
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
    const ink: string | null = art.get(x, y);
    if (!ink || ink === 'outline' || (ramps && !ramps.includes(ink.replace(/\d+$/, '')))) continue;
    const u = x - PIVOT[kind][0], v = y - PIVOT[kind][1];
    along.push(u * d[0] + v * d[1]);
    across.push(u * n[0] + v * n[1]);
  }
  return { along: Math.max(...along) - Math.min(...along), across: Math.max(...across) - Math.min(...across) };
}

describe('the plain weapons', () => {
  // 2.1: the outfits' head pieces made the gladiator sheet a quarter taller, so this full render and compare gets more time under load.
  it('the plain weapons are drawn at the approved size', { timeout: 20_000 }, () => {
    const near = (actual: number, approved: number, what: string) => expect(Math.abs(actual - approved), `${what}: ${actual.toFixed(2)} of ${approved}`).toBeLessThanOrEqual(1);
    // Sword: pommel to point (today 17).
    near(extent('sword').along, 26, 'sword');
    // Axe: the haft (today 16) and the head's depth across it, its pixel row included (today 4).
    near(extent('axe', ['wood']).along, 25, 'axe haft');
    near(extent('axe', ['steel']).across + 1, 7, 'axe head');
    // Spear: the shaft's foot to the point, the butt cap below it aside (today 33).
    const spear = plainArt('spear'), d = dirVec(REST.spear, 1);
    const t = (ramps: string[]) => {
      const out: number[] = [];
      spear.opaqueMask().forEach((x: number, y: number) => {
        if (ramps.includes(String(spear.get(x, y)).replace(/\d+$/, ''))) out.push((x - PIVOT.spear[0]) * d[0] + (y - PIVOT.spear[1]) * d[1]);
      });
      return out;
    };
    near(Math.max(...t(['steel'])) - Math.min(...t(['wood'])), 50, 'spear');
    // Bow: nock to nock (today 20).
    near(extent('bow', ['wood', 'gold']).along, 31, 'bow');
    // And the shipped sheet holds these painters' frames.
    const drawn = renderGladiator(PLAIN_WEAPON_PAINTERS).gearFrames;
    expect(drawn.length).toBeGreaterThan(0);
    for (const { name, canvas } of drawn) expect(Buffer.from(cell(G.atlas, name)).equals(Buffer.from(canvas.data)), name).toBe(true);
  });

  it('only the dyed inks are steel 1-4, gold 1-3, wood 1-3 and crimson 2-3', () => {
    const palette = new Set(Object.values(manifest.palette).map(hex => hex.toLowerCase()));
    for (const { layer, atlas } of LAYERS) {
      const used = new Set<string>();
      for (const suffix of suffixes(atlas, layer)) {
        const d = cell(atlas, `${layer}/${suffix}`);
        for (let p = 0; p < 4096; p += 1) if (d[p * 4 + 3]) used.add(hexAt(d, p));
      }
      expect(used.size, layer).toBeGreaterThan(0);
      const table = Object.keys(G.dyes.layers[layer].colors).map(hex => hex.toLowerCase());
      for (const hex of used) {
        expect(palette.has(hex), `${layer} ${hex}`).toBe(true);
        // A skin's bow also draws the leather arm that reaches round the cloak (its deepest shade is wood 4), undyed.
        expect([...DYED, ...UNDYED, ...(layer === 'costume-weapon-bow' ? [rgb('wood4')] : [])], `${layer} ${hex}`).toContain(hex);
        // Every dyeable ink the layer draws is in its dye map; the grip and the string are not.
        expect(table.includes(hex), `${layer} ${hex} dyed`).toBe(DYED.includes(hex));
      }
      for (const hex of table) expect(DYED, `${layer} map ${hex}`).toContain(hex);
    }
  });

  it('every 30-day weapon dye recolours all four', () => {
    const details = JSON.parse(readFileSync(join(PUBLIC, G.dyes.details), 'utf8')) as Record<string, Record<string, number[]>>;
    const colors = Object.keys(G.dyes.palettes);
    expect(colors).toHaveLength(11);
    for (const { layer, atlas } of LAYERS) for (const color of colors) {
      let changed = 0;
      for (const suffix of suffixes(atlas, layer)) {
        const name = `${layer}/${suffix}`, before = cell(atlas, name);
        const canvas = new PixelCanvas(64, 64);
        canvas.data.set(before);
        const after = (applyDye(canvas, name, color, G.dyes, details) as { data: Uint8Array }).data;
        for (let p = 0; p < 4096; p += 1) {
          if (!before[p * 4 + 3] || hexAt(before, p) === hexAt(after, p)) continue;
          changed += 1;
          expect(DYED, `${name} ${color} ${p}`).toContain(hexAt(before, p));
        }
      }
      expect(changed, `${layer} ${color}`).toBeGreaterThan(0);
    }
  }, 60_000);

  it('keeps the sheet list and exact sizes including the five new 2.1 outfit heads', () => {
    const atlases = Object.entries(manifest.atlases).map(([key, a]) => {
      const { width, height } = sheet(key);
      expect([width, height], key).toEqual([a.width, a.height]);
      return `${key} ${width}x${height}`;
    });
    expect(atlases).toEqual([
      'gladiators 3072x3840', 'npcs 1536x832', 'creatures 1536x3520', 'pets 3584x3968', 'owl 1024x576', 'camp 526x168',
      'camp-props 2043x1820', 'camp-water 1020x510', 'camp-christmas 255x103', 'woodland 1022x534', 'outpost 1023x481',
      'mountain 988x546', 'slatewater-ford 988x573', 'cinderstep-pass 988x627', 'stormglass-ridge 1004x615',
      'sunbreak-summit 1013x692', 'siltgate-cistern 988x544', 'ashvault-foundry 988x576', 'skychain-bastion 988x674',
      'deep 1010x914', 'ironwake-redoubt 988x1603', 'cinder-aerie 1007x1605', 'raid-art 988x1852', 'effects 384x192',
      'icons 192x244', 'looks 3520x3520', 'closeups 320x1920', 'schedule-cards 922x910', 'camp-homes 202x195',
      'homes 1536x1552', 'her 3072x2752',
    ]);
    // The images that draw a plain weapon are renamed (their content changed); the rest of the people's art keeps its name.
    const changed = ['gladiators', 'her', 'pets', 'schedule-cards'];
    const before = ['actors/gladiators.3e64847326.png', 'actors/her.3d4a29bba2.png', 'actors/pets.4a41653e0f.png', 'ui/schedule-cards.0a4124a0c4.png'];
    for (const key of changed) expect(before, key).not.toContain(manifest.atlases[key].image);
    expect(['npcs', 'creatures', 'owl', 'raid-art', 'icons', 'looks', 'closeups'].map(key => manifest.atlases[key].image)).toEqual([
      'actors/npcs.7e743ff82c.png', 'actors/creatures.c06c945042.png', 'actors/owl.a6514e8120.png', 'raids/actors.8faad10d29.png',
      'ui/icons.5054f63566.png', 'ui/looks.f30a6258f2.png', 'battle/closeups.8fa6629362.png',
    ]);
  });

  it('the hand shows over the grip', () => {
    const attack: Record<Kind, string> = { sword: 'attack/se/2', axe: 'attack/se/2', spear: 'thrust/se/2', bow: 'shoot/se/2' };
    for (const kind of KINDS) for (const suffix of ['idle/se/0', attack[kind]]) {
      const [action, , index] = suffix.split('/');
      const pose = (GLADIATOR_ACTIONS as Record<string, { frames: object[] }>)[action].frames[Number(index)];
      const p = skeleton(pose, 'front').p as unknown as Record<'nearHand' | 'farHand', [number, number]>;
      // The bow is held in the far hand; the string is drawn by the near one.
      const [x, y] = (kind === 'bow' ? p.farHand : p.nearHand).map(Math.round);
      const q = y * 64 + x, at = (atlas: string, layer: string) => cell(atlas, `${layer}/${suffix}`)[q * 4 + 3];
      expect(at(G.atlas, `weapon-${kind}`), `${kind} ${suffix} weapon over the hand`).toBe(0);
      expect(at(G.atlas, 'body'), `${kind} ${suffix} his hand`).toBe(255);
      expect(at(G.her.atlas, G.her.base.body), `${kind} ${suffix} her hand`).toBe(255);
    }
  });

  it('her fills that share a cell are the same picture on screen', () => {
    // Her body and the piece cover a fill. So her plain weapons' fills may differ from the unshared ones only under either:
    // everywhere else, frame by frame, they are the same. The same painters under other ids are rendered unshared.
    const raw = renderHerFills(Object.fromEntries(KINDS.map(kind => [`raw-${kind}`, PLAIN_WEAPON_PAINTERS[`weapon-${kind}`]])));
    expect(raw).toHaveLength(KINDS.length * 71);
    let shared = 0;
    for (const { name, canvas } of raw) {
      const at = name.replace('raw-', 'weapon-'), suffix = at.slice(at.indexOf('/') + 1), layer = at.slice('her-fill-'.length, at.indexOf('/'));
      const fill = cell(G.her.atlas, at), body = cell(G.her.atlas, `${G.her.base.body}/${suffix}`), piece = cell(G.atlas, `${layer}/${suffix}`);
      for (let p = 0; p < 4096; p += 1) {
        const i = p * 4 + 3;
        if (!!fill[i] === !!canvas.data[i]) continue;
        shared += 1;
        expect(body[i] || piece[i], `${at} ${p % 64},${Math.floor(p / 64)}`).toBeTruthy();
      }
    }
    expect(shared).toBeGreaterThan(0);
  }, 60_000);

  it('a skin\'s bow still reaches round the cloak on a rear turn', () => {
    const left = (atlas: string, name: string) => {
      const d = cell(atlas, name);
      for (let x = 0; x < 64; x += 1) for (let y = 0; y < 64; y += 1) if (d[(y * 64 + x) * 4 + 3]) return x;
      return 64;
    };
    expect(left(G.skinEquipment.atlas, 'costume-weapon-bow/idle/ne/0')).toBeLessThan(left(G.atlas, 'weapon-bow/idle/ne/0'));
  });

  it('a bigger weapon does not widen the tap area', () => {
    expect(ACTOR_BOXES).toEqual({
      stand: { x: -13, y: -46, width: 26, height: 46 },
      sleep: [{ x: -14, y: -17, width: 48, height: 27 }, { x: -34, y: -17, width: 48, height: 27 }],
    });
  });

  it('every plain weapon frame keeps a clear border', () => {
    for (const { layer, atlas } of LAYERS) for (const suffix of suffixes(atlas, layer)) {
      const d = cell(atlas, `${layer}/${suffix}`);
      for (let i = 0; i < 64; i += 1) for (const q of [i, 63 * 64 + i, i * 64, i * 64 + 63]) expect(d[q * 4 + 3], `${layer}/${suffix}`).toBe(0);
    }
  });
});
