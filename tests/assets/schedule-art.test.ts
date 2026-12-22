import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { scheduleBackdrop } from '../../assets/source/tools/schedart-review.mjs';
import { renderRaidArt } from '../../assets/source/generators/raid-art.mjs';
import { raidCardSheets } from '../../assets/source/generators/raid-card-scenery.mjs';
import { loadAssetManifest } from '@/game/assets';
import manifest from '../../public/assets/manifest.json';
import table from '../../public/assets/raids/actors.json';

const root = join(__dirname, '../..');
const { raidArt: art } = manifest;
const { atlases, animations } = loadAssetManifest();
const atlas = atlases[art.atlas];
const pages = new Map<string, PixelCanvas>();
function frame(key: string, name: string) {
  const a = atlases[key];
  let page = pages.get(key);
  if (!page) {
    const img = decodePng(readFileSync(join(root, 'public/assets', a.image)));
    page = new PixelCanvas(img.width, img.height);
    page.data.set(img.rgba);
    pages.set(key, page);
  }
  const f = a.frames[name];
  expect(f, name).toBeDefined();
  return page.crop(f.x, f.y, f.w, f.h);
}

const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const counts = { idle: 4, walk: 6, attack: 4, hit: 2, defend: 2, evade: 3, defeat: 4, victory: 4 };
const guards = {
  'cinder-runner': 'Cinder runner', 'hatch-guard': 'Hatch guard', ashcaller: 'Ashcaller',
  'gate-sentry': 'Gate sentry', 'winch-runner': 'Winch runner', 'floodwall-sentry': 'Floodwall sentry',
  'yard-runner': 'Yard runner', 'winch-guard': 'Winch guard', 'wall-archer': 'Wall archer',
  'ironwake-captain': 'Ironwake Captain', 'yard-archer': 'Yard archer',
  'ironwake-keeper': 'Ironwake Keeper',
} as const;

it('gives all eleven raid guards and the Keeper every creature frame on the raid page', () => {
  const silhouettes = new Set<string>();
  for (const id of Object.keys(guards) as (keyof typeof guards)[]) {
    const foe = art.foes[id];
    expect(foe.name).toBe(guards[id]);
    expect(Object.keys(foe.animations)).toEqual(Object.keys(counts));
    for (const action of Object.keys(counts) as (keyof typeof counts)[]) {
      const key = foe.animations[action].se;
      expect(key).toBe(`raid-${id}/${action}/se`);
      const anim = animations[key];
      expect(anim.atlas).toBe(art.atlas);
      expect(anim.frames).toHaveLength(counts[action]);
      expect(anim.loop).toBe(['idle', 'walk'].includes(action));
      const poses = anim.frames.map((name, i) => {
        expect(name).toBe(`${id}/${action}/se/${i}`);
        expect(atlas.frames[name]).toMatchObject({ w: 64, h: 64, anchorX: 32, anchorY: 58 });
        const c = frame(art.atlas, name);
        const mask = c.opaqueMask();
        const { minX, minY, maxX, maxY } = mask.bounds();
        expect(Math.min(minX, minY, 63 - maxX, 63 - maxY), name).toBeGreaterThan(0);
        expect(c.isBlank(), name).toBe(false);
        if (action === 'idle' && !i) silhouettes.add(hash(mask.bits));
        return hash(c.data);
      });
      expect(new Set(poses).size, key).toBeGreaterThan(1);
    }
  }
  expect(silhouettes.size).toBe(12);
});

it('uses distinct boss cues at Veyr scale and a dedicated portrait for every card foe', () => {
  expect(Object.keys(art.keeper)).toEqual(['idle', 'chain-warning', 'chain-sweep', 'defeat']);
  const cues = Object.entries(art.keeper).map(([cue, name]) => {
    expect(name).toBe(`keeper/${cue}`);
    expect(atlas.frames[name]).toMatchObject({ w: 160, h: 88, anchorX: 104, anchorY: 81 });
    const c = frame(art.atlas, name);
    const { minX, minY, maxX, maxY } = c.opaqueMask().bounds();
    expect(Math.min(minX, minY, 159 - maxX, 87 - maxY)).toBeGreaterThan(0);
    return hash(c.data);
  });
  expect(new Set(cues).size).toBe(4);
  expect(art.foes.veyr.name).toBe('Veyr, the Ashwing');
  const portraits = Object.entries(art.foes).map(([id, { portrait }]) => {
    expect(portrait).toBe(`${id}/portrait`);
    expect(atlas.frames[portrait]).toMatchObject({ w: 64, h: 64, anchorX: 32, anchorY: 62 });
    const c = frame(art.atlas, portrait);
    expect(c.isBlank()).toBe(false);
    return hash(c.data);
  });
  expect(new Set(portraits).size).toBe(13);
});

it('composes two opaque cards from the right site and pins the solo and party portraits in order', () => {
  const aerie = art.cards['cinder-aerie'], fort = art.cards['ironwake-redoubt'];
  expect(aerie.foes).toEqual(['cinder-runner', 'hatch-guard', 'ashcaller', 'veyr']);
  expect(fort.foes).toEqual(['gate-sentry', 'winch-runner', 'floodwall-sentry', 'yard-runner', 'ironwake-keeper']);
  expect(fort.partyOnly).toEqual(['winch-guard', 'wall-archer', 'ironwake-captain', 'yard-archer']);
  expect(aerie.boss[0]).toBe(art.dragon.breath);
  expect(fort.boss[0]).toBe(art.keeper.idle);
  const expected = {
    'cinder-aerie': '04416d57e1af18a0fc5c584995565ce6b694b1e7b798519c64d71c48f5a695c1',
    'ironwake-redoubt': 'df4858cea747e8abe40667969051fa19a8d81056a7061272999a8ec564062fa2',
  };
  for (const id of Object.keys(expected) as (keyof typeof expected)[]) {
    const recipe = art.cards[id];
    expect(recipe.sky).toBe(`${id}/sky`);
    expect(recipe.layers.some(([name]) => String(name).startsWith(`${id}/15/`))).toBe(true);
    const c = scheduleBackdrop(frame, id, recipe);
    expect(c.opaqueMask().bits.every((bit: number) => bit === 1)).toBe(true);
    expect(hash(c.data)).toBe(expected[id]);
  }
});

it('keeps the Schedule preview pinned to its original scenery and the live raid actor atlas', () => {
  const dir = join(root, 'docs/superpowers/specs/references/2026-12-18-2-0-4-ui');
  const script = readFileSync(join(dir, 'schedule-raids.js'), 'utf8');
  const data: {
    cards: unknown; foes: Record<string, { name: string; portrait: string }>;
    sheets: Record<string, [string, Record<string, number[]>]>;
  } = JSON.parse(script.split('window.scheduleRaids = ')[1]);
  expect(data.cards).toEqual(art.cards);
  for (const [id, { name, portrait }] of Object.entries(art.foes)) {
    expect(data.foes[id]).toEqual({ name, portrait });
    expect(data.sheets[art.atlas][1][portrait]).toBeDefined();
  }
  for (const [site, card] of Object.entries(art.cards)) {
    for (const [key] of card.layers) expect(data.sheets[site][1][key]).toBeDefined();
    for (const key of [card.sky, card.boss[0]]) expect(data.sheets[art.atlas][1][key]).toBeDefined();
  }
  for (const [id, [image, frames]] of Object.entries(data.sheets)) {
    // Only the scenery moved. The approved cards still use these original
    // rectangles, independently of the new route and landmark frames.
    const source = Object.hasOwn(raidCardSheets, id)
      ? raidCardSheets[id as keyof typeof raidCardSheets] : atlases[id];
    expect(image).toBe(source.image);
    for (const [name, rect] of Object.entries(frames)) {
      const table: Record<string, { x: number; y: number; w: number; h: number }> = source.frames;
      const { x, y, w, h } = table[name];
      expect(rect, name).toEqual([x, y, w, h]);
    }
  }
});

it('reproduces every new pixel and preserves all eight earlier frames in their cells', () => {
  const draw = renderRaidArt();
  expect(draw.foes).toEqual(art.foes);
  expect(draw.cards).toEqual(art.cards);
  expect(draw.frames.map(({ name }: { name: string }) => name)).toEqual(Object.keys(atlas.frames));
  const previous = createHash('sha256'), added = createHash('sha256');
  for (const [i, { name, canvas }] of draw.frames.entries()) {
    const pixels = frame(art.atlas, name).data;
    expect(hash(canvas.data), name).toBe(hash(pixels));
    if (i < 8) {
      const entry = table.frames[name as keyof typeof table.frames];
      previous.update(createHash('sha256').update('raid-art/' + name).update(JSON.stringify(entry)).update(pixels).digest());
    } else added.update(name).update(pixels);
  }
  expect(previous.digest('hex')).toBe('0b1f4ab17901a423538996e0011db4da5422bec10ca261087abe526a620b2b99');
  expect(added.digest('hex')).toBe('f1cfab5a5ca01dac3877de473887c70260d6801d276597baf00a7beec29f2f04');
}, 15_000);
