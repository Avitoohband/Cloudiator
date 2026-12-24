// Her armor (2.0.8): her cut of every armor, painted on her rig from the same art. Each piece has a frame wherever his has
// one, her face stays open under every helmet and hood, her hair falls out behind a half helmet, and her tier pieces keep
// one outline in marker inks so the dye pass can repaint them.
import { beforeAll, describe, expect, it } from 'vitest';
import { renderGladiator } from '../../assets/source/generators/gladiator.mjs';
import { GEAR, gearPainters } from '../../assets/source/generators/gear.mjs';
import { MATERIALS } from '../../assets/source/generators/gear-inks.mjs';
import { FACE, HER_LAYERS, HER_PAINTERS, herHead, renderHerFrames } from '../../assets/source/generators/her-armor.mjs';
import { herSkeleton, renderHer } from '../../assets/source/generators/her-rig.mjs';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import { lerp } from '../../assets/source/generators/rig.mjs';

type View = 'front' | 'back';
type Canvas = { data: Uint8Array; isBlank(): boolean; opaque(x: number, y: number): boolean };
type Frame = { name: string; canvas: Canvas; anchorX?: number; anchorY?: number };
type Pose = { rotate?: number };
const DIR: Record<View, string> = { front: 'se', back: 'ne' };
const POSES = Object.entries(GLADIATOR_ACTIONS).flatMap(([action, def]) => def.views.flatMap(view => def.frames.map((pose, i) =>
  ({ action, view: view as View, pose: pose as Pose, i, suffix: `${action}/${DIR[view as View]}/${i}` }))));
type Template = { layer: string; level: number; kind: string; slot: string };
const ARMOR = (Object.values(GEAR.templates) as Template[]).filter(t => ['head', 'body', 'feet'].includes(t.slot));
// The dye pass's marker inks (dyes.mjs): eleven inks that never occur in fixed details.
const MARKERS = Object.fromEntries([...MATERIALS].map((key, i) => [key, i < 10 ? `dusk${i + 1}` : 'hall1']));
const head = (pose: Pose, view: View) => (herSkeleton(pose, view) as unknown as { p: Record<string, [number, number]> }).p;

let hers: Map<string, Frame>;
let his: Map<string, Frame>;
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

  it('her tier pieces keep their outline in marker inks', () => {
    const marked = new Map((renderHerFrames(MARKERS) as Frame[]).map(f => [f.name, f.canvas]));
    for (const { layer } of ARMOR) for (const { suffix } of POSES) {
      const name = `her-${layer}/${suffix}`, own = hers.get(name)!.canvas.data, ink = marked.get(name)!.data;
      for (let i = 3; i < own.length; i += 4) if (own[i] !== ink[i]) throw new Error(`Dye silhouette changed: ${name}`);
    }
    // The markers do repaint them.
    expect(marked.get('her-gear-summit-plate/idle/se/0')!.data).not.toEqual(hers.get('her-gear-summit-plate/idle/se/0')!.canvas.data);
  }, 30_000);
});
