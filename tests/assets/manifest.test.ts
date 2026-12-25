import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { skeleton } from '../../assets/source/generators/rig.mjs';
import { GLADIATOR_ACTIONS } from '../../assets/source/generators/poses.mjs';
import {
  ACTIONS,
  PVE_MAP_IDS,
  RAID_MAP_IDS,
  loadAssetManifest,
  validateAnimations,
  validateFrameBounds,
  validateMaps,
  validateProvenance,
  type AssetManifest,
} from '@/game/assets';
import * as depthTs from '@/game/depth';
import { frontEdgeY, needsSlices } from '@/game/depth';
import * as depthMjs from '../../assets/source/tools/depth.mjs';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { worldToScreen } from '@/game/iso';

const ROOT = join(__dirname, '..', '..');
const PUBLIC = join(ROOT, 'public', 'assets');
const manifest: AssetManifest = loadAssetManifest();

const images = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
function image(path: string) {
  if (!images.has(path)) images.set(path, decodePng(readFileSync(join(PUBLIC, path))));
  return images.get(path)!;
}

function framePixels(atlasKey: string, frameName: string) {
  const atlas = manifest.atlases[atlasKey];
  const frame = atlas.frames[frameName];
  const { width, rgba } = image(atlas.image);
  const out: number[] = [];
  for (let y = frame.y; y < frame.y + frame.h; y += 1) {
    for (let x = frame.x; x < frame.x + frame.w; x += 1) {
      const i = (y * width + x) * 4;
      out.push(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    }
  }
  return out;
}

function opaqueCount(pixels: number[]) {
  let count = 0;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) count += 1;
  return count;
}

describe('asset manifest contract', () => {
  it('ships the battle plan badge as a visible 16×16 UI icon', () => {
    expect(manifest.atlases.icons.frames['battle-plan']).toMatchObject({ w: 16, h: 16 });
    expect(opaqueCount(framePixels('icons', 'battle-plan'))).toBeGreaterThan(0);
  });

  it('declares the retained, level-30 PvE and raid maps and the complete action set', () => {
    expect(manifest.maps.map(m => m.id)).toEqual(['camp', 'woodland', 'outpost', 'mountain', ...PVE_MAP_IDS, ...RAID_MAP_IDS]);
    expect(manifest.actions).toEqual(expect.arrayContaining(['idle', 'walk', 'weights', 'practice', 'spar', 'sit', 'eat', 'sleep', 'search', 'attack', 'hit', 'defend', 'evade', 'defeat', 'victory']));
    expect([...ACTIONS].sort()).toEqual([...manifest.actions].sort());
  });

  it('uses 64x32 ground tiles and 64x64 actor frames', () => {
    expect(manifest.pixelScale).toEqual({ tileWidth: 64, tileHeight: 32, actorWidth: 64, actorHeight: 64 });
  });

  it('keeps every frame and anchor inside its image', () => {
    expect(validateFrameBounds(manifest)).toEqual([]);
  });

  it('records provenance and license for every shipped file', () => {
    expect(validateProvenance(manifest)).toEqual([]);
  });

  it('references only existing animation frames with positive durations', () => {
    expect(validateAnimations(manifest)).toEqual([]);
  });

  it('defines walkable, connected maps with zones and routes', () => {
    expect(validateMaps(manifest)).toEqual([]);
  });
});

describe('shipped files', () => {
  it('match image sizes and provenance hashes on disk', () => {
    for (const record of manifest.provenance) {
      const path = join(PUBLIC, record.file);
      expect(existsSync(path), record.file).toBe(true);
      expect(createHash('sha256').update(readFileSync(path)).digest('hex'), record.file).toBe(record.sha256);
    }
    for (const atlas of Object.values(manifest.atlases)) {
      const png = image(atlas.image);
      expect([png.width, png.height], atlas.key).toEqual([atlas.width, atlas.height]);
    }
  });

  it('keeps generator sources and license notes in assets/source', () => {
    expect(existsSync(join(ROOT, 'assets', 'source', 'README.md'))).toBe(true);
    const provenance = JSON.parse(readFileSync(join(ROOT, 'assets', 'source', 'provenance.json'), 'utf8'));
    expect(provenance.files.map((f: { file: string }) => f.file).sort()).toEqual(manifest.provenance.map(r => r.file).sort());
    for (const record of manifest.provenance) expect(existsSync(join(ROOT, record.generator)), record.generator).toBe(true);
  });

  it('stores normalized pivots for Phaser and keeps pixel anchors under a separate key', () => {
    for (const atlas of Object.values(manifest.atlases)) {
      const json = JSON.parse(readFileSync(join(PUBLIC, atlas.data), 'utf8')) as { frames: Record<string, { frame: { w: number; h: number }; anchor?: unknown; pivot: { x: number; y: number }; anchorPx: { x: number; y: number } }> };
      for (const [name, f] of Object.entries(json.frames)) {
        expect(f.anchor, `${atlas.key}:${name} must not use Phaser's 'anchor' key for pixels`).toBeUndefined();
        expect(f.pivot.x * f.frame.w, `${atlas.key}:${name}`).toBeCloseTo(f.anchorPx.x, 6);
        expect(f.pivot.y * f.frame.h, `${atlas.key}:${name}`).toBeCloseTo(f.anchorPx.y, 6);
        expect(f.pivot.x >= 0 && f.pivot.x <= 1 && f.pivot.y >= 0 && f.pivot.y <= 1, `${atlas.key}:${name}`).toBe(true);
      }
    }
  });

  it('regenerates byte-identical files from the committed generators', () => {
    const out = execFileSync(process.execPath, [join(ROOT, 'assets', 'source', 'build-assets.mjs'), '--check'], { encoding: 'utf8' });
    expect(out).toMatch(/assets up to date/);
  }, 60_000);

  // Final review F1 (2026-10-26): a page bundles each atlas's frame table into its JavaScript and fetches the image by name. A
  // name that carries the image's own hash gives changed art a new address, so a tab left open across a release never pairs
  // its old frame table with the new image.
  it('names every atlas image by the hash of its bytes, in the manifest and in the atlas table', () => {
    for (const atlas of Object.values(manifest.atlases)) {
      const named = /^(.+)\.([0-9a-f]{10})\.png$/.exec(atlas.image);
      expect(named, `${atlas.key}: ${atlas.image} is not content-addressed`).not.toBeNull();
      const bytes = readFileSync(join(PUBLIC, atlas.image));
      expect(named![2], atlas.image).toBe(createHash('sha256').update(bytes).digest('hex').slice(0, 10));
      const table = JSON.parse(readFileSync(join(PUBLIC, atlas.data), 'utf8')) as { meta: { image: string } };
      expect(table.meta.image, atlas.data).toBe(atlas.image.split('/').pop());
    }
  });

  // The atlas images kept at their old unhashed paths for open tabs (release 84f2d44) were removed in the next art release
  // (Task 7c, 2026-10-29): every image file under public/assets is now an atlas image the manifest names.
  it('ships no atlas image at an old unhashed path: every png under public/assets is an image the manifest names', () => {
    const pngs = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap(e => (e.isDirectory() ? pngs(join(dir, e.name)).map(f => `${e.name}/${f}`) : e.name.endsWith('.png') ? [e.name] : []));
    expect(pngs(PUBLIC).sort()).toEqual(Object.values(manifest.atlases).map(a => a.image).sort());
    expect(manifest.provenance.filter(r => r.source.startsWith('retained'))).toEqual([]);
  });

  // 2.0.8: "His looks do not change by one pixel." Her cut has a sheet of its own; his sheets keep their bytes, so their
  // content-addressed names stay as they were (a later patch that redraws his art updates these names on purpose).
  it('his sheets keep their pictures', () => {
    expect(['gladiators', 'looks', 'pets', 'owl'].map(key => manifest.atlases[key].image)).toEqual([
      'actors/gladiators.4bab502d6b.png', 'ui/looks.f30a6258f2.png', 'actors/pets.853198c58b.png', 'actors/owl.a6514e8120.png',
    ]);
  });

  it('uses only hard-edged palette colors in every atlas', () => {
    const palette = new Set(Object.values(manifest.palette).map(hex => hex.toLowerCase()));
    for (const atlas of Object.values(manifest.atlases)) {
      const { rgba } = image(atlas.image);
      const strays = new Set<string>();
      for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3];
        if (a === 0) continue;
        if (a !== 255) { strays.add(`alpha:${a}`); continue; }
        const hex = `#${[rgba[i], rgba[i + 1], rgba[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('')}`;
        if (!palette.has(hex)) strays.add(hex);
      }
      expect([...strays].slice(0, 10), atlas.key).toEqual([]);
    }
  });
});

describe('gladiator animation package', () => {
  const gladiator = manifest.actors.gladiator;

  it('animates every action with multiple distinct frames', () => {
    for (const action of ACTIONS) {
      const anim = manifest.animations[gladiator.animations[action].se];
      expect(anim, action).toBeDefined();
      expect(anim.frames.length, action).toBeGreaterThanOrEqual(2);
      const unique = new Set(anim.frames.map(f => framePixels(gladiator.atlas, f).join(',')));
      expect(unique.size, `${action} frames must differ`).toBeGreaterThanOrEqual(2);
    }
  });

  it('draws real south-east and north-east walking and idle frames and mirrors the rest', () => {
    for (const action of ['idle', 'walk'] as const) {
      const se = manifest.animations[gladiator.animations[action].se];
      const ne = manifest.animations[gladiator.animations[action].ne!];
      expect(ne.frames).not.toEqual(se.frames);
      expect(framePixels(gladiator.atlas, ne.frames[0])).not.toEqual(framePixels(gladiator.atlas, se.frames[0]));
    }
    expect(manifest.animations[gladiator.animations.walk.se].frames.length).toBeGreaterThanOrEqual(6);
    expect(manifest.directions).toEqual({
      se: { source: 'se', flipX: false }, sw: { source: 'se', flipX: true },
      ne: { source: 'ne', flipX: false }, nw: { source: 'ne', flipX: true },
    });
  });

  it('loops ambient routines and plays combat reactions once', () => {
    const loops = Object.fromEntries(ACTIONS.map(a => [a, manifest.animations[gladiator.animations[a].se].loop]));
    expect(loops).toEqual({
      idle: true, walk: true, weights: true, practice: true, spar: true, sit: true, eat: true, sleep: true, search: true,
      attack: false, hit: false, defend: false, evade: false, defeat: false, victory: false,
    });
  });

  it('holds the expedition search slowly: a short settle and a long hold for the crouch and for the look', () => {
    // Avi, 2026-10-29: the 1.3 s loop read as squats. About 2.5 s crouching and looking at the ground, then about 2.5 s
    // standing and shading the eyes; src/game/expedition-path.ts times its search cycle by these frames.
    const search = manifest.animations[gladiator.animations.search.se];
    expect(search.durationsMs).toEqual([400, 2100, 400, 2100]);
    expect(GLADIATOR_ACTIONS.search.durations).toEqual(search.durationsMs);
    expect(search.loop).toBe(true);
  });

  it('layers four weapon silhouettes, a shield, two armors and head gear over one reusable body', () => {
    expect(gladiator.layers.map(l => l.id)).toEqual(expect.arrayContaining([
      'body', 'body-female', 'cloth', 'cloth-female', 'hair', 'hair-long', 'hair-ponytail',
      'armor-light', 'armor-heavy', 'accent', 'head-hood', 'head-helmet', 'head-helmet-crest',
      'weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield',
    ]));
    expect(Object.fromEntries(gladiator.layers.filter(l => l.tint).map(l => [l.id, l.tint]))).toEqual({
      body: 'skin', 'body-female': 'skin', cloth: 'cloth', 'cloth-female': 'cloth', hair: 'hair', 'hair-long': 'hair', 'hair-ponytail': 'hair',
      accent: 'cloth', 'head-helmet-crest': 'cloth',
    });
    const bodyFrames = Object.keys(manifest.atlases[gladiator.atlas].frames).filter(k => k.startsWith('body/'));
    for (const layer of gladiator.layers) {
      for (const frame of bodyFrames) {
        expect(manifest.atlases[gladiator.atlas].frames[frame.replace(/^body\//, `${layer.id}/`)], `${layer.id} ${frame}`).toBeDefined();
      }
    }
    const silhouettes = ['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow'].map(id => framePixels(gladiator.atlas, `${id}/idle/se/0`).join(','));
    expect(new Set(silhouettes).size).toBe(4);
    expect(opaqueCount(framePixels(gladiator.atlas, 'armor-heavy/idle/se/0'))).toBeGreaterThan(opaqueCount(framePixels(gladiator.atlas, 'armor-light/idle/se/0')));
  });

  it('keeps the player colour visible over full heavy armour', () => {
    const count = (layers: string[], tinted: string[]) => {
      const cover = new Array(64 * 64).fill('');
      for (const layer of layers) {
        const px = framePixels(gladiator.atlas, `${layer}/idle/se/0`);
        for (let i = 0; i < 64 * 64; i += 1) if (px[i * 4 + 3]) cover[i] = layer;
      }
      const visible = cover.filter(Boolean).length;
      return cover.filter(l => tinted.includes(l)).length / visible;
    };
    const share = count(['body', 'cloth', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-spear'], ['cloth', 'accent', 'head-helmet-crest']);
    expect(share).toBeGreaterThan(0.08);
  });

  it('relaxes the off-hand arm in idle so shield-less loadouts do not hold an empty guard', () => {
    for (const pose of GLADIATOR_ACTIONS.idle.frames) {
      const { p } = skeleton(pose, 'front') as unknown as { p: Record<string, [number, number]> };
      expect(p.farHand[1] - p.farShoulder[1], 'hand hangs below the shoulder').toBeGreaterThan(8);
      expect(Math.abs(p.farHand[0] - p.farShoulder[0]), 'hand stays close to the body').toBeLessThan(5);
    }
    const { p: guard } = skeleton(GLADIATOR_ACTIONS.attack.frames[0], 'front') as unknown as { p: Record<string, [number, number]> };
    expect(guard.farHand[1] - guard.farShoulder[1]).toBeLessThan(8);
  });

  it('keeps a transparent border and never clips art against it in any actor atlas', () => {
    const size = 64;
    for (const atlasKey of ['gladiators', 'npcs', 'creatures', 'her']) {
      const atlas = manifest.atlases[atlasKey];
      const { width, rgba } = image(atlas.image);
      for (const [name, frame] of Object.entries(atlas.frames)) {
        const alpha = (x: number, y: number) => rgba[((frame.y + y) * width + frame.x + x) * 4 + 3];
        const border: string[] = [];
        for (let i = 0; i < size; i += 1) {
          for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]]) if (alpha(x, y)) border.push(`${x},${y}`);
        }
        expect(border, `${atlasKey}:${name} opaque border pixels`).toEqual([]);
        // Art reaching the second row/column means the 1px border cleared part of a shape.
        let clipped = 0;
        for (let i = 1; i < size - 1; i += 1) for (const [x, y] of [[i, 1], [i, size - 2], [1, i], [size - 2, i]]) if (alpha(x, y)) clipped += 1;
        expect(clipped, `${atlasKey}:${name} touches the frame edge`).toBe(0);
      }
    }
  });
});

describe('world actors', () => {
  it('provides eleven visually distinct NPC looks with walk, talk and tend loops', () => {
    // Today's six, then patch 1.5.1's night watch (the guard with a torch), water carrier, herald, porter and forester.
    expect(manifest.actors.npcs.map(npc => npc.id)).toEqual(['smith', 'armorer', 'trainer', 'cook', 'healer', 'guard', 'night-watch', 'water-carrier', 'herald', 'porter', 'forester']);
    const looks = new Set(manifest.actors.npcs.map(npc => framePixels(npc.atlas, manifest.animations[npc.animations.idle!.se].frames[0]).join(',')));
    expect(looks.size).toBe(11);
    for (const npc of manifest.actors.npcs) {
      for (const action of ['idle', 'walk', 'talk', 'tend'] as const) {
        expect(manifest.animations[npc.animations[action]!.se].frames.length, `${npc.id} ${action}`).toBeGreaterThanOrEqual(2);
      }
      expect(npc.animations.walk!.ne, npc.id).toBeDefined();
    }
  });

  // Patch 1.5.1: the NPC looks have their own atlas page. Five new looks grow it from 1536 x 448 (six looks) to 1536 x 832,
  // inside the 2048 px every WebGL device can hold, and today's six keep the cells they had.
  it('packs the eleven NPC looks on their own page, which still fits, with today\'s six in their old cells', () => {
    const page = manifest.atlases.npcs;
    expect([page.width, page.height]).toEqual([1536, 832]);
    expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(2048);
    const today = ['smith', 'armorer', 'trainer', 'cook', 'healer', 'guard'];
    const names = Object.keys(page.frames);
    expect(names).toHaveLength(11 * 28);
    names.forEach((name, i) => {
      const f = page.frames[name];
      expect([f.x, f.y, f.w, f.h], name).toEqual([(i % 24) * 64, Math.floor(i / 24) * 64, 64, 64]);
      if (today.includes(name.split('/')[0])) expect(f.y + f.h, name).toBeLessThanOrEqual(448);
    });
  });

  it('gives the night watch the gate guard\'s look with a lit torch, in every frame', () => {
    const FIRE = new Set(['fire1', 'fire2', 'fire3', 'fire4'].map(c => manifest.palette[c].toLowerCase()));
    const fire = (pixels: number[]) => {
      let n = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] && FIRE.has(`#${[pixels[i], pixels[i + 1], pixels[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('')}`)) n += 1;
      return n;
    };
    const watch = manifest.actors.npcs.find(n => n.id === 'night-watch')!;
    const guard = manifest.actors.npcs.find(n => n.id === 'guard')!;
    for (const [action, dirs] of Object.entries(watch.animations)) {
      for (const [dir, key] of Object.entries(dirs!)) {
        const frames = manifest.animations[key].frames;
        expect(frames.length, `${action} ${dir}`).toBe(manifest.animations[guard.animations[action as 'idle']![dir as 'se']!].frames.length);
        frames.forEach((frame, i) => {
          expect(fire(framePixels('npcs', frame)), frame).toBeGreaterThanOrEqual(6);
          expect(fire(framePixels('npcs', `guard/${action}/${dir}/${i}`)), `guard/${action}/${dir}/${i}`).toBe(0);
        });
      }
    }
  });

  it('preserves the two fighting variants on each retained expedition and links every creature to its animations', () => {
    expect(manifest.actors.creatures.slice(0, 6).map(c => c.expedition)).toEqual(['woodland', 'woodland', 'outpost', 'outpost', 'mountain', 'mountain']);
    for (const expedition of ['woodland', 'outpost', 'mountain'] as const) {
      const ids = manifest.actors.encounterCreatures[expedition];
      expect(ids).toHaveLength(3);
      for (const id of ids) expect(manifest.actors.creatures.find(c => c.id === id)?.expedition, `${expedition} ${id}`).toBe(expedition);
      expect(new Set(ids).size, expedition).toBe(2);
      const map = manifest.maps.find(m => m.id === expedition)!;
      expect(map.expedition!.encounters.map(e => e.creature)).toEqual(ids);
    }
    for (const creature of manifest.actors.creatures) {
      for (const action of ['idle', 'walk', 'attack', 'hit', 'defend', 'evade', 'defeat', 'victory'] as const) {
        expect(manifest.animations[creature.animations[action]!.se].frames.length, `${creature.id} ${action}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('ships the Activities menu icon, 18 x 18, in the icons atlas', () => {
    expect(manifest.menus.icons.activities).toBe('menu-activities');
    expect(manifest.atlases.icons.frames['menu-activities']).toMatchObject({ w: 18, h: 18 });
    expect(opaqueCount(framePixels('icons', 'menu-activities'))).toBeGreaterThan(0);
  });

  it('ships combat effects and interface icons', () => {
    expect(Object.keys(manifest.effects)).toEqual(expect.arrayContaining(['hit', 'critical', 'defend', 'evade', 'defeat', 'victory', 'dust']));
    expect(Object.keys(manifest.icons)).toEqual(expect.arrayContaining(['money', 'renown', 'stamina', 'xp', 'level', 'training', 'rest', 'expedition', 'arena', 'sword', 'axe', 'spear', 'bow', 'shield', 'armor-light', 'armor-heavy']));
  });
});

describe('camp and expedition maps', () => {
  it('lays out the five camp zones with dedicated stations and at least 50 walkable tiles each for overflow', () => {
    const camp = manifest.maps.find(m => m.id === 'camp')!;
    expect(camp.zones.map(z => z.id).sort()).toEqual(['arena', 'expedition-gate', 'merchants', 'rest', 'training']);
    for (const zone of camp.zones) expect(zone.walkableTiles, zone.id).toBeGreaterThanOrEqual(50);
    const stations = (id: string) => camp.zones.find(z => z.id === id)!.stations.filter(s => !s.npc).length;
    expect(stations('training')).toBeGreaterThanOrEqual(16);
    expect(stations('rest')).toBeGreaterThanOrEqual(26);
    expect(stations('arena')).toBeGreaterThanOrEqual(30);
    expect(stations('merchants')).toBeGreaterThanOrEqual(9);
    const kinds = new Set(camp.zones.flatMap(z => z.stations.map(s => s.kind)));
    for (const kind of ['weights', 'practice', 'spar', 'sit', 'eat', 'sleep', 'merchant-weapons', 'merchant-armor', 'gate', 'arena-ring', 'arena-staging']) expect(kinds, kind).toContain(kind);
    expect(camp.props.some(p => p.occludes)).toBe(true);
    expect(camp.lights.length).toBeGreaterThanOrEqual(6);
  });

  it('maps every catalog equipment template to a layer', () => {
    const templates = new Set(Object.values(CATALOG_V2.items).map((item: { templateId: string }) => item.templateId));
    expect(new Set(Object.keys(manifest.equipmentLayers))).toEqual(templates);
    for (const layer of Object.values(manifest.equipmentLayers)) if (layer) expect(manifest.actors.gladiator.layers.some(l => l.id === layer), layer).toBe(true);
  });

  it('keeps the game and offline-renderer depth rules identical', () => {
    for (let w = 1; w <= 3; w += 1) for (let d = 1; d <= 3; d += 1) {
      for (const [left, width] of [[-100, 200], [-37, 81], [-160, 300], [-5, 9]]) {
        expect(depthMjs.propSlices({ w, d }, left, width)).toEqual(depthTs.propSlices({ w, d }, left, width));
      }
      for (let u = -120; u <= 120; u += 7) expect(depthMjs.frontEdgeY({ w, d }, u)).toBe(depthTs.frontEdgeY({ w, d }, u));
    }
    for (const map of manifest.maps) for (const p of map.props) {
      const f = manifest.atlases[map.propsAtlas].frames[p.frame];
      expect(depthMjs.drawSlices(p, { w: f.w, anchorX: f.anchorX }), p.id).toEqual(depthTs.drawSlices(p, { w: f.w, anchorX: f.anchorX }));
    }
  });

  // Past the ring's ends no wall band stands, but the end segments' outermost slices reach there (Task 5 widened them over
  // the Meadow art beyond the ends: segments 5 and 6 at the left end, 13 and 14 at the right). That art stands on the end's
  // ground line, given here in px below the ring centre, as meadow-arena.mjs draws it. On the back face (segments 6, 13)
  // the stands, the plinth and the end pillars `pillar(±315,3,…)` end on the ring's end line, θ = 135° / 315°, the
  // line through the ring centre; in front of it lie only the plinth's rim and its shadow on the grass. The front face's
  // end (segments 5, 14) is its end pillar, `pillar(±302,35,…)`, whose base stands 35 px below that line.
  const ARENA_END_GROUND: Record<number, number> = { 5: 35, 6: 0, 13: 0, 14: 35 };
  /** The screen columns past the ring's ends, where only ARENA_END_GROUND can say where the art stands. */
  const pastRingEnd = (sx: number, centreX: number, R: number) => Math.abs(sx - centreX) > (R + 0.45) * 32 * Math.SQRT2;

  it('sorts every walker pixel on both sides of the arena wall by the exact wall geometry', () => {
    const camp = manifest.maps.find(m => m.id === 'camp')!;
    const [cx, cy] = camp.arena!.centre;
    const R = camp.arena!.radius;
    const centre = worldToScreen(cx, cy);
    // The Meadow camp (2.0.4): the Meadow Arena's segments stand on the wall's tiles of before, with its slices.
    const segments = camp.props.filter(p => p.frame.startsWith('arena-meadow/'));
    expect(segments).toHaveLength(16);
    // Lowest ground point of each segment's wall band per screen column (independent of the generator).
    const ground = segments.map(p => {
      const k = Number(p.frame.split('/')[1]);
      const cols = new Map<number, number>();
      for (let deg = k * 22.5; deg <= (k + 1) * 22.5; deg += 0.02) {
        if (Math.abs(((deg - 45 + 540) % 360) - 180) < 13) continue;
        const a = (deg * Math.PI) / 180;
        for (let r = R - 0.45; r <= R + 0.451; r += 0.05) {
          const s = worldToScreen(cx + r * Math.cos(a), cy + r * Math.sin(a));
          const col = Math.round(s.x);
          cols.set(col, Math.max(cols.get(col) ?? -Infinity, s.y));
        }
      }
      return cols;
    });
    // Every opaque pixel of a well-equipped gladiator (both facings) that overlaps an opaque wall pixel
    // must sort by the wall's ground in that pixel's own column, not just the column under the feet.
    const size = 64;
    const G = manifest.actors.gladiator;
    const figure = ['body', 'armor-heavy', 'head-helmet', 'offhand-shield'].map(id => framePixels(G.atlas, `${id}/idle/se/0`));
    const opaque = (spear: number[] | null) => {
      const pixels = spear ? [...figure, spear] : figure;
      const body: [number, number][] = [];
      for (let py = 0; py < size; py += 1) for (let px = 0; px < size; px += 1) {
        if (pixels.some(layer => layer[(py * size + px) * 4 + 3])) body.push([px, py], [size - 1 - px, py]);
      }
      return body;
    };
    const propFrames = manifest.atlases[camp.propsAtlas].frames;
    const walls = segments.map(p => ({ p, f: propFrames[p.frame], px: framePixels(camp.propsAtlas, p.frame), anchor: worldToScreen(p.x, p.y) }));
    const sortCheck = (body: [number, number][]) => {
    const wrong = new Set<string>();
    let checked = 0;
    const pastEnd: Record<number, number> = {};
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) {
      if (camp.walkable[y][x] !== '1') continue;
      if (Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R) > 3) continue;
      const feet = worldToScreen(x + 0.5, y + 0.5);
      walls.forEach(({ p, f, px, anchor }, i) => {
        const left = anchor.x - f.anchorX;
        const top = anchor.y - f.anchorY;
        if (feet.x + 32 < left || feet.x - 32 > left + f.w || feet.y < top || feet.y - 58 > top + f.h) return;
        for (const [bx, by] of body) {
          const sx = Math.floor(feet.x - 32 + bx);
          const sy = Math.floor(feet.y - 58 + by);
          const lx = sx - left;
          const ly = sy - top;
          if (lx < 0 || ly < 0 || lx >= f.w || ly >= f.h || !px[(ly * f.w + lx) * 4 + 3]) continue;
          // Every overlapping pixel is checked: by the band's ground in its column, or past the ring's end by the end's
          // ground line. A walker on that line stands at the end, so it draws over (the slices' half-pixel rule).
          const k = Number(p.frame.split('/')[1]);
          const endY = k in ARENA_END_GROUND && pastRingEnd(sx, centre.x, R) ? centre.y + ARENA_END_GROUND[k] : undefined;
          const wallY = endY === undefined ? ground[i].get(sx) : undefined;
          const slice = p.slices!.find(sl => sx >= anchor.x + sl.left && sx < anchor.x + sl.left + sl.width);
          if (!slice || (wallY === undefined && endY === undefined)) {
            wrong.add(`${x},${y} vs ${p.id} at column ${sx}: no ${slice ? 'ground' : 'slice'} there`);
            continue;
          }
          checked += 1;
          if (endY !== undefined) pastEnd[k] = (pastEnd[k] ?? 0) + 1;
          const inFront = endY === undefined ? feet.y > wallY! : feet.y >= endY;
          if ((feet.y > anchor.y + slice.depthOffset) !== inFront) wrong.add(`${x},${y} vs ${p.id} at column ${sx}`);
        }
      });
    }
    return { wrong: [...wrong], checked, pastEnd };
    };
    const { wrong, checked, pastEnd } = sortCheck(opaque(null));
    expect(checked).toBeGreaterThan(1000);
    // Walkers overlap the art past both ends of the ring, on both faces.
    expect(Object.keys(pastEnd).map(Number).sort((a, b) => a - b), JSON.stringify(pastEnd)).toEqual([5, 6, 13, 14]);
    expect(wrong).toEqual([]);
    // A long spear's far tip reaches past what the slices cover at a few tiles: the tier spears did so before 2.0.9 made the
    // plain spear as long as them. The plain spear sorts wrong nowhere the Canal Pike (level 17) does not.
    const pike = Object.values(G.gear!.templates).find(t => t.kind === 'spear' && t.level === 17)!.layer;
    const long = sortCheck(opaque(framePixels(G.gear!.atlas, `${pike}/idle/se/0`))).wrong;
    const plain = sortCheck(opaque(framePixels(G.atlas, 'weapon-spear/idle/se/0'))).wrong;
    expect(plain.filter(at => !long.includes(at))).toEqual([]);
    expect(plain).toHaveLength(16);
  });

  it('sorts a walker just in front of the ring\'s end over each widened end column, and one just behind under it', () => {
    const camp = manifest.maps.find(m => m.id === 'camp')!;
    const [cx, cy] = camp.arena!.centre;
    const R = camp.arena!.radius;
    const centre = worldToScreen(cx, cy);
    // Where walkers stand: every walkable tile's centre on the camp.
    const standing: { x: number; y: number }[] = [];
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) {
      if (camp.walkable[y][x] === '1') standing.push(worldToScreen(x + 0.5, y + 0.5));
    }
    const wrong: string[] = [];
    const probed: Record<number, number> = {};
    for (const k of [5, 6, 13, 14]) {
      const p = camp.props.find(q => q.frame === `arena-meadow/${k}`)!;
      const anchor = worldToScreen(p.x, p.y);
      // The widened slice: the outermost one, at the left end the first, at the right end the last.
      const slice = k === 5 || k === 6 ? p.slices![0] : p.slices![p.slices!.length - 1];
      const depth = anchor.y + slice.depthOffset;
      const lineY = centre.y + ARENA_END_GROUND[k];
      const columns = Array.from({ length: slice.width }, (_, u) => anchor.x + slice.left + u).filter(sx => pastRingEnd(sx, centre.x, R));
      probed[k] = columns.length;
      for (const sx of columns) {
        const at = `${p.id} column ${sx - centre.x}`;
        // The walkers whose 64 px sprite spans this column, nearest the end's ground line on either side of it.
        const spanning = standing.filter(f => f.x - 32 <= sx && sx < f.x + 32);
        const inFront = spanning.filter(f => f.y >= lineY).map(f => f.y);
        const behind = spanning.filter(f => f.y < lineY).map(f => f.y);
        if (!inFront.length || !behind.length) { wrong.push(`${at}: no walker stands ${inFront.length ? 'behind' : 'in front'}`); continue; }
        const front = Math.min(...inFront);
        const back = Math.max(...behind);
        if (!(front > depth)) wrong.push(`${at}: the walker just in front (feet ${front - centre.y}) draws under`);
        if (!(back <= depth)) wrong.push(`${at}: the walker just behind (feet ${back - centre.y}) draws over`);
      }
    }
    // Every widened slice reaches past its end of the ring (Task 5: by up to 40 px).
    for (const k of [5, 6, 13, 14]) expect(probed[k], `arena-meadow/${k} columns past the ring's end`).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('marks merchant stalls as click targets', () => {
    const camp = manifest.maps.find(m => m.id === 'camp')!;
    expect(camp.props.filter(p => p.interact).map(p => p.interact).sort()).toEqual(['crater', 'expedition-gate', 'merchant-armor', 'merchant-weapons']);
  });

  it('draws actors on tiles in front of wide props over them and actors behind them under them', () => {
    let checked = 0;
    for (const map of manifest.maps) {
      const walk = (x: number, y: number) => map.walkable[y]?.[x] === '1';
      for (const p of map.props) {
        if (!needsSlices({ w: p.w, d: p.d }, p.layer)) continue;
        const anchor = worldToScreen(p.x, p.y);
        const depthAt = (x: number, y: number) => {
          const feet = worldToScreen(x + 0.5, y + 0.5);
          return { actor: feet.y - anchor.y, slice: frontEdgeY({ w: p.w, d: p.d }, feet.x - anchor.x) };
        };
        for (let x = p.x; x < p.x + p.w; x += 1) {
          if (walk(x, p.y + p.d)) { const d = depthAt(x, p.y + p.d); expect(d.actor, `${map.id} ${p.id} front ${x}`).toBeGreaterThan(d.slice); checked += 1; }
          if (walk(x, p.y - 1)) { const d = depthAt(x, p.y - 1); expect(d.actor, `${map.id} ${p.id} back ${x}`).toBeLessThan(d.slice); checked += 1; }
        }
        for (let y = p.y; y < p.y + p.d; y += 1) {
          if (walk(p.x + p.w, y)) { const d = depthAt(p.x + p.w, y); expect(d.actor, `${map.id} ${p.id} front ${y}`).toBeGreaterThan(d.slice); checked += 1; }
          if (walk(p.x - 1, y)) { const d = depthAt(p.x - 1, y); expect(d.actor, `${map.id} ${p.id} back ${y}`).toBeLessThan(d.slice); checked += 1; }
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('gives every expedition a route with three encounters and a safe return point', () => {
    for (const id of ['woodland', 'outpost', 'mountain'] as const) {
      const map = manifest.maps.find(m => m.id === id)!;
      expect(map.expedition, id).toBeDefined();
      expect(map.expedition!.encounters.map(e => e.index), id).toEqual([1, 2, 3]);
      expect(map.expedition!.route.length, id).toBeGreaterThanOrEqual(4);
      expect(map.expedition!.searchSpots.length, id).toBeGreaterThanOrEqual(3);
      expect(map.expedition!.safePoint, id).toBeDefined();
    }
  });
});

describe('close-up battle backdrops', () => {
  const closeups = manifest.closeups;
  const ids = ['arena', 'tournament', 'woodland', 'outpost', 'mountain', ...PVE_MAP_IDS] as const;
  const names = new Map(Object.entries(manifest.palette).map(([name, hex]) => [hex.toLowerCase(), name]));
  /** Palette name of every pixel of a backdrop, row by row. */
  function backdrop(id: (typeof ids)[number]) {
    const px = framePixels(closeups.atlas, closeups.backdrops[id]);
    const at = (x: number, y: number) => {
      const i = (y * closeups.width + x) * 4;
      return px[i + 3] === 0 ? null : names.get(`#${[px[i], px[i + 1], px[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('')}`) ?? '?';
    };
    return { px, at };
  }

  it('ships an arena close-up, a tournament close-up and one per expedition, sized and anchored for the integer 3x stage', () => {
    expect(Object.keys(closeups.backdrops).sort()).toEqual([...ids].sort());
    expect(closeups.scale).toBe(3);
    for (const id of ids) {
      const f = manifest.atlases[closeups.atlas].frames[closeups.backdrops[id]];
      expect([f.w, f.h, f.anchorX, f.anchorY], id).toEqual([closeups.width, closeups.height, closeups.width / 2, closeups.groundY]);
    }
    // Wide enough to fill a 960px stage, with the fighters standing either side of the centre.
    expect(closeups.width * closeups.scale).toBeGreaterThanOrEqual(960);
    const [left, right] = closeups.fighterX;
    expect(left).toBeLessThan(closeups.width / 2);
    expect(left + right).toBe(closeups.width);
  });

  it('paints every backdrop pixel opaque so nothing shows through the stage', () => {
    for (const id of ids) expect(opaqueCount(backdrop(id).px), id).toBe(closeups.width * closeups.height);
  });

  it('draws the arena as a sand floor in front of a curved wall with banners and a crowd above it', () => {
    const { at } = backdrop('arena');
    const { width, groundY, height } = closeups;
    let sand = 0;
    for (let y = groundY - 12; y < height; y += 1) for (let x = 0; x < width; x += 1) if (/^sand/.test(at(x, y) ?? '')) sand += 1;
    expect(sand / ((height - groundY + 12) * width)).toBeGreaterThan(0.85);
    // The wall's base is the lowest stone pixel of each column above the floor; it curves up towards the centre.
    const base = (x: number) => { for (let y = groundY - 1; y >= 0; y -= 1) if (/^stone/.test(at(x, y) ?? '')) return y; return -1; };
    for (let x = 0; x < width; x += 8) expect(base(x), `wall at column ${x}`).toBeGreaterThan(0);
    expect(base(8) - base(width / 2)).toBeGreaterThanOrEqual(4);
    expect(base(width - 8) - base(width / 2)).toBeGreaterThanOrEqual(4);
    const above = new Set<string>();
    for (let y = 0; y < base(width / 2) - 20; y += 1) for (let x = 0; x < width; x += 1) above.add(at(x, y) ?? '');
    // Spectators in several cloth colours with visible faces, and banners in team colours.
    expect(['teal2', 'crimson2', 'gold2', 'violet2', 'water2', 'grass2'].filter(c => above.has(c)).length).toBeGreaterThanOrEqual(5);
    expect([...above].some(c => /^(skin|dskin)/.test(c))).toBe(true);
    const wall = new Set<string>();
    for (let x = 0; x < width; x += 1) for (let y = base(x) - 24; y <= base(x); y += 1) wall.add(at(x, y) ?? '');
    for (const banner of ['crimson2', 'teal2', 'gold2']) expect(wall, banner).toContain(banner);
  });

  // Task 28: Avi chose variant C, "League Stands", on 2026-11-13 (.superpowers/design/2026-11-13-tournament-scene/).
  it('draws the tournament close-up on the arena\'s wall arc and floor line, with stands in the four league colours and a league ring', () => {
    const arena = backdrop('arena').at;
    const { at } = backdrop('tournament');
    const { width, groundY, height, fighterX } = closeups;
    type At = typeof at;
    // The wall's base is the outline under its stone plinth, with the sand right under it. In every column the floor starts on
    // the same row as the Arena's (where an Arena banner hangs over the base, the banner ends there instead).
    const base = (pixel: At, x: number) => { for (let y = groundY - 1; y > 0; y -= 1) if (pixel(x, y) === 'outline') return y; return -1; };
    for (let x = 0; x < width; x += 1) {
      const b = base(at, x);
      expect([at(x, b - 1), at(x, b + 1)], `tournament wall base at column ${x}`).toEqual([expect.stringMatching(/^stone/), expect.stringMatching(/^sand/)]);
      expect([arena(x, b), arena(x, b + 1)], `arena floor line at column ${x}`).toEqual([expect.not.stringMatching(/^sand/), expect.stringMatching(/^sand/)]);
    }
    expect(base(at, 8) - base(at, width / 2)).toBeGreaterThanOrEqual(4);
    // A sand floor, calm under the fighters' feet and shadows (26 x 6 art px).
    let sand = 0;
    for (let y = groundY - 12; y < height; y += 1) for (let x = 0; x < width; x += 1) if (/^(sand|canvas)/.test(at(x, y) ?? '')) sand += 1;
    expect(sand / ((height - groundY + 12) * width)).toBeGreaterThan(0.75);
    for (const fx of fighterX) for (let y = groundY - 3; y <= groundY + 3; y += 1) for (let x = fx - 13; x <= fx + 13; x += 1) {
      expect(at(x, y), `floor under the fighter at ${x},${y}`).toMatch(/^(sand|canvas)/);
    }
    // The stands read as four colour blocks, left to right Bronze, Silver, (the box), Gold, Champion: each section's crowd mostly
    // wears its league's colour.
    const LEAGUE = { bronze: ['leather1', 'leather2'], silver: ['steel2', 'steel3'], gold: ['gold2', 'gold3'], champion: ['violet1', 'violet2'] } as const;
    const sections = [['bronze', 0, 61], ['silver', 64, 121], ['gold', 199, 257], ['champion', 260, 319]] as const;
    const wallTop = (x: number) => base(at, x) - 22;
    for (const [league, from, to] of sections) {
      const counts = Object.fromEntries(Object.keys(LEAGUE).map(id => [id, 0])) as Record<keyof typeof LEAGUE, number>;
      for (let x = from; x <= to; x += 1) for (let y = 9; y < wallTop(x); y += 1) {
        const colour = at(x, y) ?? '';
        for (const [id, cloth] of Object.entries(LEAGUE)) if ((cloth as readonly string[]).includes(colour)) counts[id as keyof typeof LEAGUE] += 1;
      }
      for (const other of Object.keys(LEAGUE).filter(id => id !== league)) {
        expect(counts[league], `${league} section: ${JSON.stringify(counts)}`).toBeGreaterThan(3 * counts[other as keyof typeof LEAGUE]);
      }
    }
    // The ring painted in the four league colours with a gold line, and the league seal in front of the fighters, Bronze to Champion.
    const floorColours = new Set<string>();
    for (let y = groundY - 14; y < height; y += 1) for (let x = 0; x < width; x += 1) floorColours.add(at(x, y) ?? '');
    for (const paint of ['leather2', 'steel3', 'gold3', 'violet2', 'gold2']) expect(floorColours, paint).toContain(paint);
    const seal = [...Array(width).keys()].map(x => at(x, groundY + 11)).filter(c => ['leather2', 'steel2', 'gold2', 'violet2'].includes(c ?? ''));
    expect([...new Set(seal)]).toEqual(expect.arrayContaining(['leather2', 'steel2', 'violet2']));
    expect(seal.indexOf('leather2')).toBeLessThan(seal.indexOf('steel2'));
    expect(seal.indexOf('steel2')).toBeLessThan(seal.indexOf('violet2'));
  });

  it('keeps every close-up distinct', () => {
    for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) {
      const pa = backdrop(a).px;
      const pb = backdrop(b).px;
      let differ = 0;
      for (let k = 0; k < pa.length; k += 4) if (pa[k] !== pb[k] || pa[k + 1] !== pb[k + 1] || pa[k + 2] !== pb[k + 2]) differ += 1;
      expect(differ / (pa.length / 4), `${a} vs ${b}`).toBeGreaterThan(0.5);
    }
  });
});
