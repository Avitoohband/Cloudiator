// Her armor (2.0.8): her cut of every armor, painted on her rig from the same art. Each piece has a frame wherever his has
// one, her face stays open under every helmet and hood, her hair falls out behind a half helmet, and her tier pieces keep
// one outline in marker inks so the dye pass can repaint them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { renderGladiator } from '../../assets/source/generators/gladiator.mjs';
import { MARKERS } from '../../assets/source/generators/dyes.mjs';
import { GEAR, gearPainters } from '../../assets/source/generators/gear.mjs';
import { FACE, HER_LAYERS, HER_PAINTERS, herHead, renderHerFrames } from '../../assets/source/generators/her-armor.mjs';
import { HER_FILL_GEAR, herFillId, renderHerFills } from '../../assets/source/generators/her-gear.mjs';
import { herSkeleton, renderHer } from '../../assets/source/generators/her-rig.mjs';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import { lerp } from '../../assets/source/generators/rig.mjs';

type View = 'front' | 'back';
type Canvas = { data: Uint8Array; isBlank(): boolean; opaque(x: number, y: number): boolean; get(x: number, y: number): string | null };
type Frame = { name: string; canvas: Canvas; anchorX?: number; anchorY?: number };
type Pose = { rotate?: number };
const DIR: Record<View, string> = { front: 'se', back: 'ne' };
const POSES = Object.entries(GLADIATOR_ACTIONS).flatMap(([action, def]) => def.views.flatMap(view => def.frames.map((pose, i) =>
  ({ action, view: view as View, pose: pose as Pose, i, suffix: `${action}/${DIR[view as View]}/${i}` }))));
type Template = { layer: string; level: number; kind: string; slot: string };
const ARMOR = (Object.values(GEAR.templates) as Template[]).filter(t => ['head', 'body', 'feet'].includes(t.slot));
const head = (pose: Pose, view: View) => (herSkeleton(pose, view) as unknown as { p: Record<string, [number, number]> }).p;

let hers: Map<string, Frame>;
let his: Map<string, Frame>;
let markedFrames: Map<string, Canvas> | undefined;
/** Her frames painted in the dye pass's marker inks (dyes.mjs): eleven inks that never occur in fixed details. */
const marked = () => (markedFrames ??= new Map((renderHerFrames(MARKERS) as Frame[]).map(f => [f.name, f.canvas])));
beforeAll(() => {
  hers = new Map((renderHerFrames() as Frame[]).map(f => [f.name, f]));
  const armor = new Set(ARMOR.map(t => t.layer));
  const gear = Object.fromEntries(Object.entries(gearPainters()).filter(([id]) => armor.has(id)));
  const { frames, gearFrames } = renderGladiator(gear) as { frames: Frame[]; gearFrames: Frame[] };
  his = new Map([...frames, ...gearFrames].map(f => [f.name, f]));
}, 60_000);

describe('her armor', () => {
  it('her layers: 32 in order, each piece keyed by his layer, 71 frames each in his pose order', () => {
    expect(HER_LAYERS.map(l => l.id)).toEqual([
      'her-body', 'her-cloth', 'her-skirt', 'her-helm-hair', 'her-helm-hair-long', 'her-helm-hair-ponytail',
      'her-armor-light', 'her-armor-heavy', 'her-head-hood', 'her-head-helmet', 'her-head-helmet-crest',
      ...ARMOR.map(t => `her-${t.layer}`),
    ]);
    expect(ARMOR).toHaveLength(21);
    const slots = { head: 'head', body: 'body', feet: 'feet' } as Record<string, string>;
    for (const t of ARMOR) expect(HER_LAYERS).toContainEqual({ id: `her-${t.layer}`, shared: t.layer, slot: slots[t.slot] });
    expect(HER_LAYERS.slice(0, 11)).toEqual([
      { id: 'her-body', shared: 'body-female', slot: 'base', tint: 'skin' },
      { id: 'her-cloth', shared: 'cloth-female', slot: 'base', tint: 'cloth' },
      { id: 'her-skirt', shared: null, slot: 'skirt', tint: 'cloth' },
      { id: 'her-helm-hair', shared: null, slot: 'hair', tint: 'hair' },
      { id: 'her-helm-hair-long', shared: null, slot: 'hair', tint: 'hair' },
      { id: 'her-helm-hair-ponytail', shared: null, slot: 'hair', tint: 'hair' },
      { id: 'her-armor-light', shared: 'armor-light', slot: 'body' },
      { id: 'her-armor-heavy', shared: 'armor-heavy', slot: 'body' },
      { id: 'her-head-hood', shared: 'head-hood', slot: 'head' },
      { id: 'her-head-helmet', shared: 'head-helmet', slot: 'head' },
      { id: 'her-head-helmet-crest', shared: 'head-helmet-crest', slot: 'head', tint: 'cloth' },
    ]);
    expect(Object.keys(HER_PAINTERS())).toEqual(HER_LAYERS.map(l => l.id));
    expect(POSES).toHaveLength(71);
    expect([...hers.keys()]).toEqual(POSES.flatMap(({ suffix }) => HER_LAYERS.map(l => `${l.id}/${suffix}`)));
    // Her frames carry his pivots (the sleeper's own anchor included), so a scene places her exactly where it places him.
    for (const { suffix } of POSES) for (const { id } of HER_LAYERS) {
      const theirs = his.get(`body-female/${suffix}`)!, mine = hers.get(`${id}/${suffix}`)!;
      expect([mine.anchorX, mine.anchorY], `${id}/${suffix}`).toEqual([theirs.anchorX, theirs.anchorY]);
    }
  });

  it('every piece has her frame exactly where his has one', () => {
    const differ: string[] = [];
    for (const { id, shared } of HER_LAYERS) if (shared) for (const { suffix } of POSES) {
      const mine = hers.get(`${id}/${suffix}`)!.canvas, theirs = his.get(`${shared}/${suffix}`)!.canvas;
      if (mine.isBlank() !== theirs.isBlank()) differ.push(`${id}/${suffix}`);
    }
    expect(differ).toEqual([]);
  });

  it('defeat, evade and sleep are drawn for every piece his has', () => {
    for (const action of ['defeat', 'evade', 'sleep']) {
      let drawn = 0;
      for (const { id, shared } of HER_LAYERS) if (shared) for (const { suffix } of POSES.filter(p => p.action === action)) {
        const theirs = his.get(`${shared}/${suffix}`)!.canvas;
        if (theirs.isBlank()) continue;
        expect(hers.get(`${id}/${suffix}`)!.canvas.isBlank(), `${id}/${suffix}`).toBe(false);
        drawn += 1;
      }
      expect(drawn, action).toBeGreaterThan(0);
    }
    // Asleep he wears none of the tier gear, and neither does she; the early sets are drawn as his are.
    for (const t of ARMOR) expect(hers.get(`her-${t.layer}/sleep/se/0`)!.canvas.isBlank(), t.layer).toBe(true);
    expect(hers.get('her-armor-heavy/sleep/se/0')!.canvas.isBlank()).toBe(false);
  });

  it('her helmet and hood leave the face open', () => {
    const heads = HER_LAYERS.filter(l => l.slot === 'head').map(l => l.id);
    expect(heads).toHaveLength(10);
    // Facing the viewer, upright: the face rows (inside the cut edge, which keeps its outline) stay hers wherever her body
    // is drawn.
    for (const { suffix, pose, view } of POSES.filter(p => ['idle', 'walk'].includes(p.action) && p.view === 'front')) {
      const [hx, hy] = head(pose, view).head, ox = Math.round(hx) - 33, oy = Math.round(hy) - 26;
      const body = hers.get(`her-body/${suffix}`)!.canvas;
      for (const id of heads) {
        const gear = hers.get(`${id}/${suffix}`)!.canvas, covered: string[] = [];
        for (const [y, a, b] of FACE) for (let x = a + 1; x < b; x += 1) {
          if (body.opaque(x + ox, y + oy) && gear.opaque(x + ox, y + oy)) covered.push(`${x + ox},${y + oy}`);
        }
        expect(covered, `${id}/${suffix}`).toEqual([]);
      }
    }
    // Lying, the face rows are not cut: her tier helmets come out the same with or without them. Upright they do cut.
    const lying = POSES.filter(p => p.pose.rotate);
    expect(lying.map(p => p.suffix)).toEqual(['sleep/se/0', 'sleep/se/1', 'defeat/se/2', 'defeat/se/3']);
    const idle = POSES.find(p => p.suffix === 'idle/se/0')!;
    for (const { level, layer } of ARMOR.filter(t => t.slot === 'head')) {
      const withRows = herHead(level), withoutRows = herHead(level, undefined, []);
      for (const { suffix, pose, view } of lying) {
        expect(renderHer(pose, view, withRows).data, `${layer} ${suffix}`).toEqual(renderHer(pose, view, withoutRows).data);
      }
      expect(renderHer(idle.pose, 'front', withRows).data, layer).not.toEqual(renderHer(idle.pose, 'front', withoutRows).data);
    }
  });

  it('her hair shows behind a half helmet', () => {
    for (const { suffix } of POSES.filter(p => ['idle', 'walk'].includes(p.action) && p.view === 'back')) {
      const hair = hers.get(`her-helm-hair-long/${suffix}`)!.canvas, helmet = hers.get(`her-head-helmet/${suffix}`)!.canvas;
      let showing = 0;
      for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) if (hair.opaque(x, y) && !helmet.opaque(x, y)) showing += 1;
      expect(showing, suffix).toBeGreaterThanOrEqual(12);
    }
  });

  it('her skirt stays below her waist', () => {
    // Measured down her body (neck to hip), so a lying skirt must turn with her: it hangs from her hips, give or take its
    // outline and a leaning hip, and never reaches her waist.
    for (const { suffix, pose, view } of POSES) {
      const { neck, hip } = head(pose, view), waist = lerp(neck, hip, 0.62) as [number, number];
      const len = Math.hypot(hip[0] - neck[0], hip[1] - neck[1]), down = [(hip[0] - neck[0]) / len, (hip[1] - neck[1]) / len];
      const along = (x: number, y: number, [ox, oy]: number[]) => (x + 0.5 - ox) * down[0] + (y + 0.5 - oy) * down[1];
      const skirt = hers.get(`her-skirt/${suffix}`)!.canvas, above: string[] = [];
      expect(skirt.isBlank(), suffix).toBe(false);
      for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
        if (skirt.opaque(x, y) && (along(x, y, waist) <= 0 || along(x, y, hip) < -1.5)) above.push(`${x},${y}`);
      }
      expect(above, suffix).toEqual([]);
    }
  });

  it('her early armor and her chest wrap keep their outline where her waist cuts them', () => {
    // Her cut clears each torso piece outside her torso. The pixel left at the cut must be outline, so no leather, steel or
    // cloth touches the ground beside her waist (Task 6 review: 52 leather and 61 iron frames had lost it, and the wrap too).
    const dark = (d: Uint8Array, i: number) => Math.max(d[i], d[i + 1], d[i + 2]) <= 0x48;
    const bare: string[] = [];
    for (const id of ['her-armor-light', 'her-armor-heavy', 'her-cloth']) for (const { suffix } of POSES) {
      const stack = [...(id === 'her-cloth' ? ['her-body'] : ['her-body', 'her-skirt']), id].map(l => hers.get(`${l}/${suffix}`)!.canvas), piece = stack[stack.length - 1];
      const filled = (x: number, y: number) => stack.some(s => s.opaque(x, y));
      for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
        if (!piece.opaque(x, y) || dark(piece.data, (y * 64 + x) * 4)) continue;
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !filled(x + dx, y + dy))) bare.push(`${id}/${suffix} ${x},${y}`);
      }
    }
    expect(bare.length, bare.slice(0, 12).join(' ')).toBe(0);
  });

  it('her tier pieces keep their outline in marker inks', () => {
    for (const { layer } of ARMOR) for (const { suffix } of POSES) {
      const name = `her-${layer}/${suffix}`, own = hers.get(name)!.canvas.data, ink = marked().get(name)!.data;
      for (let i = 3; i < own.length; i += 4) if (own[i] !== ink[i]) throw new Error(`Dye silhouette changed: ${name}`);
    }
    // The markers do repaint them.
    expect(marked().get('her-gear-summit-plate/idle/se/0')!.data).not.toEqual(hers.get('her-gear-summit-plate/idle/se/0')!.canvas.data);
  }, 30_000);
});

// Her sheet and her record in the shipped asset package (Task 3).
const PUBLIC = join(__dirname, '../../public/assets');
const manifest = loadAssetManifest();
const { her } = manifest.actors.gladiator;
const EARLY = ['armor-light', 'armor-heavy', 'head-hood', 'head-helmet', 'head-helmet-crest'];

describe('her sheet', () => {
  it('her sheet holds 32 layers and 38 gear fills of 71 frames and stays under 4096 px', () => {
    const atlas = manifest.atlases[her.atlas];
    expect(atlas.kind).toBe('actor');
    // Task 15: a frame that repeats another's pixels shares its cell, so 4,970 frames fit 2,062 cells (43 rows of 48;
    // 2.0.9: the bigger plain weapons make more distinct fills, and the 43 rows hold 2,064).
    expect([atlas.width, atlas.height]).toEqual([3072, 2752]);
    expect(Math.max(atlas.width, atlas.height)).toBeLessThan(4096);
    // Every frame of her 32 layers, then of her 38 fills, in the order they were drawn, each a whole 64x64 cell with his pivot.
    const drawn = new Map([...hers, ...(renderHerFills() as Frame[]).map(f => [f.name, f] as const)]);
    expect(Object.keys(atlas.frames)).toHaveLength(2272 + 38 * 71);
    expect(Object.keys(atlas.frames)).toEqual([...drawn.keys()]);
    expect(new Set(Object.values(atlas.frames).map(f => `${f.x},${f.y}`)).size).toBe(2062);
    const table = JSON.parse(readFileSync(join(PUBLIC, atlas.data), 'utf8')) as { frames: Record<string, { trimmed: boolean }> };
    const his = manifest.atlases[manifest.actors.gladiator.atlas].frames;
    const { width, height, rgba } = decodePng(readFileSync(join(PUBLIC, atlas.image)));
    expect([width, height]).toEqual([3072, 2752]);
    const wrong: string[] = [];
    for (const [name, f] of Object.entries(atlas.frames)) {
      const theirs = his[`body-female/${name.split('/').slice(1).join('/')}`];
      if (f.w !== 64 || f.h !== 64 || table.frames[name].trimmed) wrong.push(`${name}: ${f.w}x${f.h} trimmed ${table.frames[name].trimmed}`);
      if (f.anchorX !== theirs.anchorX || f.anchorY !== theirs.anchorY) wrong.push(`${name}: anchor ${f.anchorX},${f.anchorY}`);
      // The cell holds exactly the frame her painters draw.
      const own = drawn.get(name)!.canvas.data;
      for (let row = 0; row < 64; row += 1) {
        const start = ((f.y + row) * width + f.x) * 4;
        if (!Buffer.from(rgba.subarray(start, start + 256)).equals(Buffer.from(own.subarray(row * 256, row * 256 + 256)))) {
          wrong.push(`${name}: pixels differ in row ${row}`);
          break;
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('the her record names every piece, her hair under helmets and her base', () => {
    expect(her.atlas).toBe('her');
    expect(her.layers).toEqual([
      { id: 'her-body', tint: 'skin' },
      { id: 'her-cloth', tint: 'cloth' },
      { id: 'her-skirt', tint: 'cloth' },
      { id: 'her-helm-hair', tint: 'hair' },
      { id: 'her-helm-hair-long', tint: 'hair' },
      { id: 'her-helm-hair-ponytail', tint: 'hair' },
      { id: 'her-armor-light' }, { id: 'her-armor-heavy' }, { id: 'her-head-hood' }, { id: 'her-head-helmet' },
      { id: 'her-head-helmet-crest', tint: 'cloth' },
      ...ARMOR.map(t => ({ id: `her-${t.layer}` })),
      // Task 15: her fill under each of his 38 weapons, shields and bows, untinted.
      ...Object.keys(HER_FILL_GEAR).map(id => ({ id: herFillId(id) })),
    ]);
    expect(her.fills).toEqual(Object.fromEntries(Object.keys(HER_FILL_GEAR).map(id => [id, herFillId(id)])));
    expect(her.pieces).toEqual(Object.fromEntries([...EARLY, ...ARMOR.map(t => t.layer)].map(id => [id, `her-${id}`])));
    expect(Object.keys(her.pieces)).toHaveLength(26);
    expect(her.helmHair).toEqual({ hair: 'her-helm-hair', 'hair-long': 'her-helm-hair-long', 'hair-ponytail': 'her-helm-hair-ponytail' });
    expect(her.base).toEqual({ body: 'her-body', cloth: 'her-cloth' });
    expect(her.skirt).toBe('her-skirt');
    // Her layers carry the tints of the layers they stand in for (his tier pieces are untinted, as hers are).
    const tints = new Map(manifest.actors.gladiator.layers.map(l => [l.id, l.tint]));
    const standsFor = { ...her.pieces, ...her.helmHair, 'body-female': her.base.body, 'cloth-female': her.base.cloth };
    for (const [id, mine] of Object.entries(standsFor)) expect(her.layers.find(l => l.id === mine)?.tint, mine).toBe(tints.get(id));
    // Each piece names a layer he draws, and every layer the record names has its frames on her sheet.
    const shared = new Set([...manifest.actors.gladiator.layers.map(l => l.id), ...ARMOR.map(t => t.layer)]);
    for (const id of [...Object.keys(her.pieces), ...Object.keys(her.helmHair)]) expect(shared.has(id), id).toBe(true);
    const named = [...Object.values(her.pieces), ...Object.values(her.helmHair), her.base.body, her.base.cloth, her.skirt, ...Object.values(her.fills)];
    expect(new Set(named)).toEqual(new Set(her.layers.map(l => l.id)));
    const frames = manifest.atlases[her.atlas].frames;
    for (const { id } of her.layers) for (const { suffix } of POSES) expect(frames[`${id}/${suffix}`], `${id}/${suffix}`).toBeDefined();
  });

  it('every dyed piece is dyed in her cut too, with the same target', () => {
    const { layers } = manifest.actors.gladiator.dyes;
    const dyed = Object.entries(her.pieces).filter(([id]) => layers[id]);
    expect(dyed.map(([id]) => id)).toEqual(Object.keys(her.pieces));
    for (const [id, mine] of dyed) expect(layers[mine]?.target, mine).toBe(layers[id].target);
    // Her early pieces take his early pieces' colour tables.
    for (const id of EARLY) expect(layers[her.pieces[id]].colors, id).toEqual(layers[id].colors);
    // Her tier pieces were painted with his ink keys: the shipped table and details give every pixel of every frame the role
    // its marker ink has, so each dye recolours her piece by the same table as his.
    const details: Record<string, Record<string, number[]>> = JSON.parse(readFileSync(join(PUBLIC, manifest.actors.gladiator.dyes.details), 'utf8'));
    const roles = new Map(Object.entries(MARKERS).map(([role, ink]) => [ink, role]));
    const hex = (c: Uint8Array, i: number) => '#' + [c[i], c[i + 1], c[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('');
    const wrong: string[] = [];
    let dyedPixels = 0;
    for (const { layer } of ARMOR) for (const { suffix } of POSES) {
      const name = `her-${layer}/${suffix}`, own = hers.get(name)!.canvas, ink = marked().get(name)!, table = layers[`her-${layer}`].colors;
      const exceptions: string[] = [];
      for (const [role, offsets] of Object.entries(details[name] ?? {})) for (const i of offsets) exceptions[i] = role;
      for (let i = 0; i < 4096; i += 1) if (own.data[i * 4 + 3]) {
        const role = exceptions[i] ?? table[hex(own.data, i * 4)] ?? 'keep', expected = roles.get(ink.get(i % 64, Math.floor(i / 64))!) ?? 'keep';
        if (role !== expected) wrong.push(`${name} ${i}: ${role}, marker ${expected}`);
        if (expected !== 'keep') dyedPixels += 1;
      }
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(dyedPixels).toBeGreaterThan(0);
    // Her base, skirt and hair take the player's tints, never a dye.
    for (const id of [her.base.body, her.base.cloth, her.skirt, ...Object.values(her.helmHair)]) expect(layers, id).not.toHaveProperty(id);
  }, 30_000);
});
