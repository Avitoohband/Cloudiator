// 2.0.8 Task 15: his weapons, shields and bows over her body. Her armor is drawn on her slimmer rig, but the gear is his, drawn
// for his wider body, so over hers some of its edges had nothing behind them (Task 6 review, section 11): a gear pixel that
// borders open ground on her composite where his composite at the same pixel does not. Measured here from the shipped sheets,
// in the layers the game's own lookFor gives, as Task 6's review kit measured it (logs/her-armor-20261224/review/sheet.mjs:
// rim() and its shared rule: 953 such gear pixels over its 27 loadouts). Before her fills (actors/her.dc3516e8a9.png) the
// 451 looks below left 17,414; her fills (her-gear.mjs) leave none.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Appearance, HairId } from '@domain/appearance';
import type { WeaponSkinId } from '@domain/weapon-skins';
import { lookFor } from '@/game/actors';
import { loadAssetManifest, validateFrameBounds, type AssetManifest } from '@/game/assets';
import { NO_EXTRAS, type ActiveExtras } from '@/game/dye-looks';
import { layerAtlas } from '@/game/gear-looks';
import { packAtlas } from '../../assets/source/tools/atlas.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { applyDye } from '../../assets/source/tools/skin-review.mjs';

const PUBLIC = join(__dirname, '../../public/assets');
const manifest = loadAssetManifest();
const G = manifest.actors.gladiator;
const T = G.gear!.templates;
const tier = (level: number, pick: (r: (typeof T)[string]) => boolean) => Object.entries(T).find(([, r]) => r.level === level && pick(r))![0];

type Look = { id: string; armor: string[]; hair: HairId; one: string; shield: string; spear: string; bow: string };
/** Task 6's nine sets (each with the approved mockup's hair), then her other two bases: her boots alone and a coat alone. */
const SETS: Look[] = [
  { id: 'light', armor: ['head-hood', 'armor-light', 'feet-light'], hair: 'ponytail', one: 'weapon-sword', shield: 'offhand-shield', spear: 'weapon-spear', bow: 'weapon-bow' },
  { id: 'heavy', armor: ['head-helmet', 'armor-heavy', 'feet-heavy'], hair: 'long', one: 'weapon-sword', shield: 'offhand-shield', spear: 'weapon-spear', bow: 'weapon-bow' },
  ...([[15, 'long'], [17, 'ponytail'], [20, 'long'], [22, 'ponytail'], [25, 'long'], [27, 'ponytail'], [30, 'long']] as const).map(([level, hair]) => ({
    id: `t${level}`, hair,
    armor: [tier(level, r => r.slot === 'head'), tier(level, r => r.slot === 'body'), tier(level, r => r.slot === 'feet')],
    one: tier(level, r => r.slot === 'weapon' && r.hands === 1), shield: tier(level, r => r.slot === 'offHand'),
    spear: Object.entries(T).find(([, r]) => r.level === level && r.kind === 'spear')?.[0] ?? 'weapon-spear',
    bow: Object.entries(T).find(([, r]) => r.level === level && r.kind === 'bow')?.[0] ?? 'weapon-bow',
  })),
  { id: 'boots', armor: ['crest-boots'], hair: 'short', one: 'weapon-sword', shield: 'offhand-shield', spear: 'weapon-spear', bow: 'weapon-bow' },
  { id: 'coat', armor: ['summit-plate'], hair: 'bald', one: 'weapon-axe', shield: 'offhand-shield', spear: 'weapon-spear', bow: 'weapon-bow' },
];

type Loadout = { name: string; silhouettes: string[]; extras?: Partial<ActiveExtras> };
const HANDS = Object.entries(T).filter(([, r]) => r.slot === 'weapon' || r.slot === 'offHand');
const SKINS = Object.entries(G.weaponSkins.items);
/** Every weapon kind, shield and bow a gladiator draws: his four plain weapons and the plain shield, every tier's weapon and
 *  shield, and every weapon skin (on its kind's plain weapon). A dye recolors a piece and keeps its silhouette. */
const GEAR = new Set(['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield', ...HANDS.map(([, r]) => r.layer), ...SKINS.map(([, s]) => s.layer)]);
const loadouts = (set: Look): Loadout[] => [
  // The set's own loadouts (Task 6): one-handed with its shield, a spear, a bow.
  { name: 'one-handed and shield', silhouettes: [set.one, set.shield] },
  { name: 'spear', silhouettes: [set.spear] },
  { name: 'bow', silhouettes: [set.bow] },
  // Every other piece on its own (a shield with the plain sword).
  ...['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow'].map(id => ({ name: id, silhouettes: [id] })),
  { name: 'offhand-shield', silhouettes: ['weapon-sword', 'offhand-shield'] },
  ...HANDS.map(([id, r]) => ({ name: r.layer, silhouettes: r.slot === 'offHand' ? ['weapon-sword', id] : [id] })),
  ...SKINS.map(([id, s]) => ({ name: s.layer, silhouettes: [`weapon-${s.kind}`], extras: { weaponSkin: id as WeaponSkinId } })),
];

const her = (hair: HairId): Appearance => ({ body: 'female', hair, skin: 0, hairColor: 0, cloth: 0 });
const HIM: Appearance = { body: 'male', hair: 'short', skin: 0, hairColor: 0, cloth: 0 };
const ID = 'a0000000-0000-4000-8000-000000000015';

// ---- the shipped sheets, composed in the game's layer order (each frame untinted: a gear piece takes no tint) ----
const sheets = new Map<string, { width: number; rgba: Uint8Array }>();
const cells = new Map<string, Uint8Array>();
function frame(atlas: string, name: string): Uint8Array {
  const key = `${atlas}:${name}`;
  let cell = cells.get(key);
  if (cell) return cell;
  const def = manifest.atlases[atlas], f = def.frames[name];
  if (!f) throw new Error(`no frame ${key}`);
  let sheet = sheets.get(atlas);
  if (!sheet) sheets.set(atlas, sheet = decodePng(readFileSync(join(PUBLIC, def.image))) as { width: number; rgba: Uint8Array });
  cell = new Uint8Array(64 * 64 * 4);
  for (let row = 0; row < 64; row += 1) cell.set(sheet.rgba.subarray(((f.y + row) * sheet.width + f.x) * 4, ((f.y + row) * sheet.width + f.x + 64) * 4), row * 256);
  cells.set(key, cell);
  return cell;
}
type Composite = { rgba: Uint8Array; top: (string | null)[] };
function compose(look: { layers: readonly string[]; sleepLayers: readonly string[] }, suffix: string): Composite {
  const rgba = new Uint8Array(64 * 64 * 4), top: (string | null)[] = new Array(4096).fill(null);
  for (const id of suffix.startsWith('sleep/') ? look.sleepLayers : look.layers) {
    const px = frame(layerAtlas(id, manifest), `${id}/${suffix}`);
    for (let p = 0; p < 4096; p += 1) if (px[p * 4 + 3]) { rgba.set(px.subarray(p * 4, p * 4 + 4), p * 4); top[p] = id; }
  }
  return { rgba, top };
}
const dark = (d: Uint8Array, p: number) => Math.max(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]) <= 0x48;
const opensOnGround = (d: Uint8Array, p: number) => {
  const x = p % 64, y = (p - x) / 64;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
    const nx = x + dx, ny = y + dy;
    return nx < 0 || ny < 0 || nx > 63 || ny > 63 || !d[(ny * 64 + nx) * 4 + 3];
  });
};
/** rim(): an opaque pixel that is not dark (not an outline) beside a transparent one. */
const rim = (c: Composite, p: number) => !!c.rgba[p * 4 + 3] && !dark(c.rgba, p) && opensOnGround(c.rgba, p);
/** Her gear pixels on the rim where his composite, at the same pixel, is not. */
const slits = (mine: Composite, his: Composite) => {
  const out: number[] = [];
  for (let p = 0; p < 4096; p += 1) if (GEAR.has(mine.top[p] ?? '') && rim(mine, p) && !rim(his, p)) out.push(p);
  return out;
};

const PLAIN = new Set(['sword', 'axe', 'spear', 'bow'].map(kind => `her-fill-weapon-${kind}`));
let SUFFIXES: string[];
beforeAll(() => {
  SUFFIXES = Object.keys(manifest.atlases[G.her.atlas].frames).filter(n => n.startsWith('her-body/')).map(n => n.slice('her-body/'.length));
});

describe('his weapons, shields and bows over her body', () => {
  it('his sheets keep their names', () => {
    expect([G.atlas, G.gear!.atlas, G.weaponSkins.atlas, 'owl'].map(key => manifest.atlases[key].image)).toEqual([
      'actors/gladiators.4bab502d6b.png', 'ui/looks.f30a6258f2.png', 'actors/pets.853198c58b.png', 'actors/owl.a6514e8120.png',
    ]);
  });

  it('no weapon, shield or bow leaves a slit or a bare edge over her body', () => {
    expect(SUFFIXES).toHaveLength(71);
    expect(GEAR.size).toBe(38);
    const found: string[] = [];
    let total = 0, looks = 0;
    for (const set of SETS) for (const load of loadouts(set)) {
      const silhouettes = [...set.armor, ...load.silhouettes], extras = { ...NO_EXTRAS, ...load.extras };
      const mine = lookFor(her(set.hair), ID, silhouettes, null, manifest, extras), his = lookFor(HIM, ID, silhouettes, null, manifest, extras);
      // Her own cut, with the piece itself drawn.
      expect(mine.layers, `${set.id} ${load.name}`).toContain(G.her.base.body);
      expect(mine.layers.filter(id => GEAR.has(id)).length, `${set.id} ${load.name}`).toBeGreaterThan(0);
      looks += 1;
      for (const suffix of SUFFIXES) {
        const at = slits(compose(mine, suffix), compose(his, suffix));
        total += at.length;
        if (at.length && found.length < 12) found.push(`${set.id}/${load.name} ${suffix}: ${at.map(p => `${p % 64},${Math.floor(p / 64)}`).join(' ')}`);
      }
    }
    expect(looks).toBe(SETS.length * 41);
    expect(total, found.join('\n')).toBe(0);
  }, 300_000);

  it('no dye of a weapon or shield brings a slit back', () => {
    // A dye recolours a piece and keeps its silhouette, so only the colour of a piece pixel at open ground can change: one that
    // her composite leaves open where his does not is a slit if its dyed colour is not dark. Weapon skins take no dye.
    const details = JSON.parse(readFileSync(join(PUBLIC, G.dyes.details), 'utf8')) as Record<string, Record<string, number[]>>;
    const colors = Object.keys(G.dyes.palettes);
    expect(colors).toHaveLength(11);
    const dyed = new Map<string, Uint8Array>();
    const dyedCell = (layer: string, suffix: string, color: string): Uint8Array => {
      const key = `${layer}/${suffix}|${color}`;
      const done = dyed.get(key);
      if (done) return done;
      const canvas = new PixelCanvas(64, 64);
      canvas.data.set(frame(layerAtlas(layer, manifest), `${layer}/${suffix}`));
      const px = (applyDye(canvas, `${layer}/${suffix}`, color, G.dyes, details) as { data: Uint8Array }).data;
      dyed.set(key, px);
      return px;
    };
    const found: string[] = [];
    let candidates = 0, total = 0;
    for (const set of SETS) for (const load of loadouts(set)) {
      if (load.extras) continue;
      const silhouettes = [...set.armor, ...load.silhouettes];
      const mine = lookFor(her(set.hair), ID, silhouettes, null, manifest, NO_EXTRAS), his = lookFor(HIM, ID, silhouettes, null, manifest, NO_EXTRAS);
      for (const suffix of SUFFIXES) {
        const m = compose(mine, suffix), h = compose(his, suffix);
        for (let p = 0; p < 4096; p += 1) {
          const layer = m.top[p];
          if (!layer || !GEAR.has(layer) || !G.dyes.layers[layer] || !opensOnGround(m.rgba, p)) continue;
          if (h.rgba[p * 4 + 3] && opensOnGround(h.rgba, p)) continue;
          candidates += 1;
          for (const color of colors) if (!dark(dyedCell(layer, suffix, color), p)) {
            total += 1;
            if (found.length < 12) found.push(`${set.id}/${load.name} ${suffix} ${color}: ${p % 64},${Math.floor(p / 64)}`);
          }
        }
      }
    }
    expect(candidates).toBeGreaterThan(1000);
    expect(total, found.join('\n')).toBe(0);
  }, 300_000);

  // 2.0.9: a plain weapon's fills that are one picture on screen share a cell, so some of them carry pixels under her body,
  // which is drawn over them (her-gear.mjs shareFills; plain-weapons.test.ts holds them to the same picture).
  it('her fills are his outline ink only, never showing where her body is, and empty in bed', () => {
    const fills = Object.values(G.her.fills);
    expect(fills).toHaveLength(38);
    let inked = 0;
    for (const fill of fills) for (const suffix of SUFFIXES) {
      const px = frame(G.her.atlas, `${fill}/${suffix}`), body = frame(G.her.atlas, `${G.her.base.body}/${suffix}`);
      for (let p = 0; p < 4096; p += 1) {
        if (!px[p * 4 + 3]) continue;
        inked += 1;
        expect([...px.subarray(p * 4, p * 4 + 4)], `${fill}/${suffix}`).toEqual([0x1a, 0x14, 0x23, 255]);
        if (!PLAIN.has(fill)) expect(body[p * 4 + 3], `${fill}/${suffix} under her body`).toBe(0);
      }
      // A sleeper's weapon frames are empty, so are its fills.
      if (suffix.startsWith('sleep/')) expect(px.some((v, i) => i % 4 === 3 && v > 0), `${fill}/${suffix}`).toBe(false);
    }
    expect(inked).toBe(9627);
  });

  it('packs a repeated frame into the cell it repeats only when asked', () => {
    const cell = (x: number) => { const c = new PixelCanvas(4, 4); c.set(x, 1, 'outline'); return c; };
    const frames = [cell(1), cell(2), cell(1), cell(3)].map((canvas, i) => ({ name: `f${i}`, canvas, anchorX: 2, anchorY: i }));
    type Packed = { sheet: { width: number; height: number }; frames: Record<string, { x: number; y: number; anchorY: number }> };
    const pack = (list: typeof frames, opts: object) => packAtlas(list, opts) as unknown as Packed;
    const plain = pack(frames, { columns: 2 }), shared = pack(frames, { columns: 2, dedupe: true });
    expect([plain.sheet.width, plain.sheet.height, plain.frames.f2.x, plain.frames.f2.y]).toEqual([8, 8, 0, 4]);
    expect([shared.sheet.width, shared.sheet.height]).toEqual([8, 8]);
    expect(shared.frames.f2).toEqual({ ...shared.frames.f0, anchorY: 2 });
    expect([shared.frames.f3.x, shared.frames.f3.y]).toEqual([0, 4]);
    const two = pack(frames.slice(0, 3), { columns: 2, dedupe: true });
    expect([two.sheet.width, two.sheet.height]).toEqual([8, 4]);
    // The manifest contract lets two frames of her sheet share a cell exactly, and refuses any other overlap, and a shared cell
    // in any other sheet.
    const rect = (x: number) => ({ x, y: 0, w: 64, h: 64, anchorX: 32, anchorY: 58 });
    const atlas = (key: string) => ({ key, image: `${key}.png`, data: `${key}.json`, width: 160, height: 64, kind: 'actor',
      frames: { a: rect(0), b: rect(0), c: rect(80), d: rect(32) } });
    const hers = G.her.atlas;
    expect(validateFrameBounds({ ...manifest, atlases: { [hers]: atlas(hers), [G.atlas]: atlas(G.atlas) } } as unknown as AssetManifest)).toEqual([
      `${hers}: a overlaps d`, `${hers}: b overlaps d`, `${hers}: d overlaps c`,
      `${G.atlas}: a overlaps b`, `${G.atlas}: a overlaps d`, `${G.atlas}: b overlaps d`, `${G.atlas}: d overlaps c`,
    ]);
  });

  it('nothing new shows where she carries no gear', () => {
    // Her composite without weapons, every frame of every set (asleep in her sleep look), is the one 2.0.8 Task 6 shipped.
    const hash = createHash('sha256');
    for (const set of SETS) {
      const look = lookFor(her(set.hair), ID, set.armor, null, manifest, NO_EXTRAS);
      expect(look.layers.filter(id => id.startsWith('her-fill-')), set.id).toEqual([]);
      for (const suffix of SUFFIXES) hash.update(`${set.id}/${suffix}`).update(compose(look, suffix).rgba);
    }
    expect(hash.digest('hex')).toBe('8f10fde422a7f163895596cadcaca58750afe672767443386e611f165dbf9191');
  }, 120_000);
});
