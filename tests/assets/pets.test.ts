import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderIcons } from '../../assets/source/generators/effects.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { PALETTE } from '../../assets/source/tools/palette.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { loadAssetManifest } from '@/game/assets';

const ROOT = join(__dirname, '..', '..');
const PUBLIC = join(ROOT, 'public', 'assets');
const source = new URL('../../assets/source/generators/pets.mjs', import.meta.url);
const ACTIONS = { idle: 4, walk: 6, sit: 2 } as const;
const DIRECTIONS = ['se', 'ne'] as const;
const NEW_ICONS = ['supporter-banner', 'camp-dog'];
/** The 2.0 balance line's Platinum and Diamond league frames, which sit between the original icons and the Supporter icons. */
const LEAGUE_ICONS = ['platinum', 'diamond'];
// Captured from 99d4e89 before adding the pet or appending icons.
const OLD_ICONS = ['money', 'renown', 'stamina', 'xp', 'level', 'hp', 'training', 'rest', 'expedition', 'arena', 'tournament', 'market', 'schedule', 'clock', 'inventory', 'salvage', 'morning', 'afternoon', 'evening', 'sword', 'axe', 'spear', 'bow', 'shield', 'armor-light', 'armor-heavy', 'hood', 'helmet', 'boots-light', 'boots-heavy', 'berserker', 'guardian', 'duelist', 'bronze', 'silver', 'gold', 'champion'];
const UNCHANGED_OUTPUTS = {
  'actors/npcs.7e743ff82c.png': '7e743ff82cabd316758b44787fb048d83799aba53ffcf6707e35128a301e0b80',
  'actors/npcs.json': 'b95d43f289edc3bf8798f251ad82363c193d351476640058b84fb836208a72a2',
  // Meadow Task 4 (2.0.4): the practice stations' dummies are now `dummy-crimson` and `dummy-teal` (sortY 16); nothing
  // else in the map changed. Was 3094df2b…. Meadow Task 6 moved the camp to the Meadow layout (every placement, path, zone
  // station and decal of the approved preview). Was 09a9525c…. Meadow Task 7 gave each of the 12 beds its blanket frame
  // (`cover`); nothing else in the map changed. Was f094f03c…. Patch 2.0.6 gave the fountain its running water (`animation`)
  // and the timber dock: three objects on blocked tiles and two lamps (gameplay pins in meadow-water-scene.test.ts); the cliff
  // corners use four end frames at the same ground decal positions. Was 23d48b06….
  // Patch 2.0.9 added the crater prop at (34, 37) and closed its nine tiles; nothing else in the map changed. Was e4ee72dc….
  'camp/map.json': '54ed153329d27ef75ccc25ad8d6f90c6ec425d49763f2dc7380596fac389577f',
  // Meadow Task 3 (2.0.4) appended the Meadow halls, towers, gate, fountain and flags to the camp props page; today's 55
  // frames kept their table entries and pixels. Was b2b178ef35… (png) and df207616… (json). Task 4 redrew the palisade and
  // the beds in place and appended the rails, blankets, dummies, trees, bushes and ground decals; today's 62 other frames
  // kept their pixels and entries (only their places on the page moved). Was 94fa3f78e8… (png) and 50d5bdc7… (json).
  // Task 5 appended the Meadow Arena (`arena-meadow/<index>`, `arena-meadow-gate-<side>`, `arena-forecourt`), unplaced
  // until Task 6; all 108 earlier frames kept their pixels and entries (only their places on the page moved). Was
  // 40d62e929f… (png) and c6d43ee3… (json). Task 6 dropped today's frames the Meadow map no longer places (stalls, tents,
  // the watchtower, banner poles, today's trees, bushes, rocks and flowers, the gate pillar and arch) and appended the ground
  // decals (the island's cliffs, the gate bridge, tree and cot shadows) and the near rail's post-less span (`rail-*-span`).
  // Was ae2c269a33… (png) and 6412e734… (json). The final review dropped the frames nothing drew (the crate, the sacks,
  // today's Arena gate posts and the three trees the layout leaves out); the 115 others kept their pixels and entries (only
  // their places on the page moved). Was 5bf91422b5… (png) and d9c74576… (json). Patch 2.0.6 redrew the fountain's water and
  // appended its 11 further frames (`fountain/<frame>`), replaced the cut-off bridge with the timber dock (its two moorings and
  // tied longboat added) and closed the wall ends and the right face's stepped top edge. Was 84ec117f0b… (png) and 35c6c84f… (json).
  // Patch 2.0.7 appended the secret fox's ten tail frames; the 133 others kept their pixels, entries and places. Was
  // dd5dc8476b… (png) and 798ed8b337… (json). Patch 2.0.8 redrew the bench, log seat, table, campfire, torch, both racks,
  // barrel and well in the Meadow style (13 frames, larger); the others kept their pixels and entries (only their places on
  // the page moved). Was adead8803c… (png) and fbecf5c39d… (json). Patch 2.0.9 appended the crater's four frames; the 143
  // others kept their pixels and entries (only their places on the page moved). Was 28b6baa101… (png) and 220fbfd735… (json).
  'camp/props.db63c95030.png': 'db63c950303008536e5349a77e963baa99d06990394d12709c9315667e4d2bff',
  'camp/props.json': 'd031994698b10a1a8a3e0a6adef47af1f14a76400179938f5b947f9c85c587b6',
  // Meadow Task 6 (2.0.4): the camp tiles are the Meadow ground (grass and worn paths in the preview's colours). Was
  // ceaf9f6a97… (png) and 24de619f… (json).
  'camp/tiles.d089aeea66.png': 'd089aeea6627a3343cc09a78c08f10166a4b86e002d6baae5218f49993fe61dd',
  'camp/tiles.json': '3d2514da7970bba4226f2540d4b55c57edf13a4ddc6cb78cbfe2b8d810a0b6d0',
  'effects/combat.24a3bf1210.png': '24a3bf121083d7be89c13c68388f097dd9063633b9e7624c0ef2dbce740f7a42',
  'effects/combat.json': 'c4800538e212af1a3ec56f9df2b47f2c71fc263593c0077434d5dbcbba5ca095',
  // Outside maps, batch A. Each first expedition has its own layout, terrain and scenery.
  'expeditions/mountain-map.json': '4ec4c0ba6f7969d9fe3edf29c21591a29a442c4d3ae89dda5c7ff2f3b5fdfc44',
  'expeditions/mountain.79840dcd3f.png': '79840dcd3f6a4401af73d5b3d1f594291f69666924d55e488b1cfbfd67a4e244',
  'expeditions/mountain.json': '4cf6f34914315fdb01bfc37fda011ff9f36c9db03dcd67bb3b407aa6b385c383',
  'expeditions/outpost-map.json': '114c7992da4c9afbba23d88bb7f700951694a229ad0a53fb92d45370247398d7',
  'expeditions/outpost.9e0f366963.png': '9e0f366963d87503e6400ff9cccb9eac2a1a79b7a52b69aa5d65eeb8800b983e',
  'expeditions/outpost.json': 'b0687a33d4bf6e9b12f7f929c8e78468eb7b0d40b2068b0bbe8aaf063670af51',
  'expeditions/woodland-map.json': 'ff6b2e2d87f095590b20e4b171b94c88603f5158dcbe20a0acd6b072a5f842da',
  'expeditions/woodland.2232a0252f.png': '2232a0252f830622e644600db5496afb7656ae1c8ef14c0f585b5f7c4c987e1a',
  'expeditions/woodland.json': '7698a35f2e4680bd5c4ca8196914a7b6b4a426a0946d7b7cd38439b2a26ef994',
};

async function pets() {
  expect(existsSync(source), 'the camp dog generator exists').toBe(true);
  return import(source.href);
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function assertPalette(canvas: PixelCanvas, name: string) {
  const palette = new Set(Object.values(PALETTE));
  for (let i = 0; i < canvas.data.length; i += 4) {
    if (canvas.data[i + 3] === 0) continue;
    expect(canvas.data[i + 3], `${name}: alpha`).toBe(255);
    const hex = `#${[0, 1, 2].map(k => canvas.data[i + k].toString(16).padStart(2, '0')).join('')}`;
    expect(palette.has(hex), `${name}: ${hex}`).toBe(true);
  }
}

describe('camp dog art', () => {
  it('renders every idle, walk and sit frame in both source directions deterministically', async () => {
    const { PETS, renderPets } = await pets();
    expect(PETS).toContainEqual({ id: 'camp-dog', name: 'Camp dog' });
    const first = renderPets();
    const second = renderPets();
    const names = Object.entries(ACTIONS).flatMap(([action, count]) => DIRECTIONS.flatMap(dir =>
      Array.from({ length: count }, (_, i) => `pet-camp-dog/${action}/${dir}/${i}`)));
    expect(first.frames.map((f: { name: string }) => f.name).filter((name: string) => name.startsWith('pet-camp-dog/'))).toEqual(names);
    expect(second.animations).toEqual(first.animations);
    // Byte comparison: a deep toEqual over 72 frames of 16,384 bytes took about 1.5 s alone and timed out in full-suite runs.
    expect(second.frames.map((f: { name: string }) => f.name)).toEqual(first.frames.map((f: { name: string }) => f.name));
    for (const [i, frame] of first.frames.entries()) {
      expect(frame.canvas.isBlank(), frame.name).toBe(false);
      const again = second.frames[i].canvas.data as Uint8Array;
      expect(again, frame.name).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(again).equals(Buffer.from(frame.canvas.data)), `${frame.name}: second render differs`).toBe(true);
    }
  });

  it('keeps every frame palette-locked, small, grounded and clear of the transparent border', async () => {
    const { renderPets } = await pets();
    for (const frame of renderPets().frames.filter((frame: { name: string }) => frame.name.startsWith('pet-camp-dog/'))) {
      const { canvas, name } = frame;
      expect([canvas.width, canvas.height, frame.anchorX, frame.anchorY], name).toEqual([64, 64, 32, 58]);
      assertPalette(canvas, name);
      const bounds = canvas.opaqueMask().bounds();
      expect(bounds.maxY - bounds.minY + 1, `${name}: height`).toBeLessThanOrEqual(26);
      expect(bounds.minX, name).toBeGreaterThan(1);
      expect(bounds.maxX, name).toBeLessThan(62);
      expect(bounds.minY, name).toBeGreaterThan(1);
      expect(bounds.maxY, `${name}: feet`).toBeGreaterThanOrEqual(56);
      expect(bounds.maxY, `${name}: feet`).toBeLessThanOrEqual(58);
      expect(bounds.minX, `${name}: grounded about anchor`).toBeLessThan(32);
      expect(bounds.maxX, `${name}: grounded about anchor`).toBeGreaterThan(32);
    }
  });

  it('animates a wagging idle tail, moving feet and a distinct rear view', async () => {
    const { renderPets } = await pets();
    const frames = renderPets().frames as { name: string; canvas: PixelCanvas }[];
    const canvas = (action: string, dir: string, i: number) => frames.find(f => f.name === `pet-camp-dog/${action}/${dir}/${i}`)!.canvas;
    for (const dir of DIRECTIONS) {
      const tail = Array.from({ length: 4 }, (_, i) => sha256(canvas('idle', dir, i).crop(8, 34, 15, 22).data));
      expect(new Set(tail).size, `${dir}: idle tail`).toBeGreaterThan(2);
      const feet = Array.from({ length: 6 }, (_, i) => sha256(canvas('walk', dir, i).crop(20, 49, 30, 10).data));
      expect(new Set(feet).size, `${dir}: walk feet`).toBeGreaterThan(3);
    }
    for (const action of Object.keys(ACTIONS)) {
      expect(canvas(action, 'ne', 0).data, `${action}: rear view`).not.toEqual(canvas(action, 'se', 0).data);
    }
  });

  it('ships a content-addressed pet atlas with complete loops, mirrored directions and gladiator walk speed', () => {
    const manifest = readJson(join(PUBLIC, 'manifest.json'));
    const pet = manifest.pets.find((pet: { id: string }) => pet.id === 'camp-dog');
    expect(pet).toMatchObject({ id: 'camp-dog', name: 'Camp dog', atlas: 'pets', anchor: { x: 32, y: 58 }, walk: manifest.actors.gladiator.walk });
    const atlas = manifest.atlases.pets;
    expect(atlas.kind).toBe('actor');
    expect(atlas.image).toMatch(/^actors\/pets\.[0-9a-f]{10}\.png$/);
    expect(atlas.image).toContain(sha256(readFileSync(join(PUBLIC, atlas.image))).slice(0, 10));
    const table = readJson(join(PUBLIC, atlas.data));
    const image = decodePng(readFileSync(join(PUBLIC, atlas.image)));
    expect([image.width, image.height]).toEqual([atlas.width, atlas.height]);
    const allFrames: string[] = [];
    for (const [action, count] of Object.entries(ACTIONS)) for (const dir of DIRECTIONS) {
      const key = `pet-camp-dog/${action}/${dir}`;
      expect(pet.animations[action][dir]).toBe(key);
      const animation = manifest.animations[key];
      expect(animation).toMatchObject({ atlas: 'pets', loop: true });
      expect(animation.frames).toEqual(Array.from({ length: count }, (_, i) => `${key}/${i}`));
      expect(animation.durationsMs).toHaveLength(count);
      for (const duration of animation.durationsMs) expect(duration).toBeGreaterThan(0);
      for (const name of animation.frames) {
        expect(table.frames[name]).toMatchObject({ frame: { w: 64, h: 64 }, anchorPx: { x: 32, y: 58 }, pivot: { x: 0.5, y: 58 / 64 } });
        allFrames.push(name);
      }
    }
    expect(Object.keys(table.frames).filter(name => name.startsWith('pet-camp-dog/'))).toEqual(allFrames);
    // Preserve camp dog pixels, pivots and atlas cells from ef9dc41 when appending a companion.
    const hash = createHash('sha256');
    for (const name of allFrames) {
      const frame = table.frames[name];
      hash.update(name);
      hash.update(JSON.stringify(frame));
      const rect = frame.frame;
      for (let row = rect.y; row < rect.y + rect.h; row++) hash.update(image.rgba.subarray((row * image.width + rect.x) * 4, (row * image.width + rect.x + rect.w) * 4));
    }
    expect(hash.digest('hex')).toBe('8518f0cdf5d5bccdca6aaafa55e60ddba40be2b2b00d34010b0ea905ede9b8e0');
    expect(manifest.directions.sw).toEqual({ source: 'se', flipX: true });
    expect(manifest.directions.nw).toEqual({ source: 'ne', flipX: true });
    expect(loadAssetManifest().atlases.pets.image).toBe(atlas.image);
  });
});

describe('Supporter icons and existing art', () => {
  it('appends two deterministic 16px palette icons with gold and blue cloth on the banner', () => {
    const first = renderIcons();
    const second = renderIcons();
    const earlier = [...OLD_ICONS, ...LEAGUE_ICONS, ...NEW_ICONS, 'battle-plan'];
    expect(Object.keys(first.icons).slice(0, earlier.length)).toEqual(earlier);
    const table = readJson(join(PUBLIC, 'ui/icons.json'));
    for (const id of NEW_ICONS) {
      const frame = first.frames.find((f: { name: string }) => f.name === id)!;
      expect([frame.canvas.width, frame.canvas.height, frame.anchorX, frame.anchorY]).toEqual([16, 16, 8, 8]);
      expect(frame.canvas.isBlank(), id).toBe(false);
      assertPalette(frame.canvas, id);
      expect(second.frames.find((f: { name: string }) => f.name === id)!.canvas.data).toEqual(frame.canvas.data);
      expect(table.frames[id]).toMatchObject({ frame: { w: 16, h: 16 }, anchorPx: { x: 8, y: 8 } });
    }
    const banner = first.frames.find((f: { name: string }) => f.name === 'supporter-banner')!.canvas;
    const colours = new Set<string | null>();
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) colours.add(banner.get(x, y));
    expect(colours).toContain('gold2');
    expect(colours).toContain('water3');
  });

  it('preserves every original icon frame pixel, placement and pivot', () => {
    const manifest = readJson(join(PUBLIC, 'manifest.json'));
    const atlas = manifest.atlases.icons;
    const table = readJson(join(PUBLIC, atlas.data));
    expect(Object.keys(table.frames).slice(0, OLD_ICONS.length)).toEqual(OLD_ICONS);
    const image = decodePng(readFileSync(join(PUBLIC, atlas.image)));
    const hash = createHash('sha256');
    for (const name of OLD_ICONS) {
      const frame = table.frames[name];
      hash.update(name);
      hash.update(JSON.stringify(frame));
      const rect = frame.frame;
      for (let y = rect.y; y < rect.y + rect.h; y++) hash.update(image.rgba.subarray((y * image.width + rect.x) * 4, (y * image.width + rect.x + rect.w) * 4));
    }
    expect(hash.digest('hex')).toBe('f7e2d04df0ce5c5a82825be01e3130ba68ab06746392319f26650d58e9652452');
  });

  it('preserves the bytes of the pre-existing atlases and maps', () => {
    for (const [file, hash] of Object.entries(UNCHANGED_OUTPUTS)) expect(sha256(readFileSync(join(PUBLIC, file))), file).toBe(hash);
  });

  it('preserves all retained frame pixels and geometry when extending the PvE atlases', () => {
    // Hashes of the former frames in the 3735a30 asset package, in packed order.
    const retained = [
      ['creatures', 174, '93756f2f078325e983c370d016945b1091cfafb6d09a1195ff9a0f80cd3bf7f9'],
      ['closeups', 5, 'aa465f6f86285a42a04b39b553214c4b122d64beea6eebe79ca5673f39232638'],
      ['icons', 41, '89ced680383593025602a906f516a8a14dcc00e25afa9b5d0f0de392b196658b'],
    ] as const;
    const manifest = readJson(join(PUBLIC, 'manifest.json'));
    for (const [key, count, expected] of retained) {
      const atlas = manifest.atlases[key];
      const table = readJson(join(PUBLIC, atlas.data));
      const image = decodePng(readFileSync(join(PUBLIC, atlas.image)));
      const hash = createHash('sha256');
      const names = Object.keys(table.frames);
      expect(names.length, key).toBeGreaterThan(count);
      for (const name of names.slice(0, count)) {
        const frame = table.frames[name];
        const rect = frame.frame;
        hash.update(name).update(JSON.stringify(frame));
        for (let y = rect.y; y < rect.y + rect.h; y++) hash.update(image.rgba.subarray((y * image.width + rect.x) * 4, (y * image.width + rect.x + rect.w) * 4));
      }
      expect(hash.digest('hex'), key).toBe(expected);
    }
  });

  // A frame's place in the atlas moved when the atlas grew to 48 columns for the Christmas skins (2.0.2); this pin was then
  // recomputed without it and gave the same value on the 32-column atlas before that change and on the new one.
  it('preserves the pixels and pivots of the 1,349 gladiator frames before skins', () => {
    const manifest = readJson(join(PUBLIC, 'manifest.json'));
    const atlas = manifest.atlases.gladiators;
    const table = readJson(join(PUBLIC, atlas.data));
    const image = decodePng(readFileSync(join(PUBLIC, atlas.image)));
    const originalNames = Object.keys(table.frames).filter(name => !name.startsWith('skin-'));
    expect(originalNames).toHaveLength(1349);
    const hash = createHash('sha256');
    for (const name of originalNames) {
      const { frame: { x, y, w, h }, ...rest } = table.frames[name];
      hash.update(name);
      hash.update(JSON.stringify({ ...rest, size: { w, h } }));
      for (let row = y; row < y + h; row++) {
        const start = (row * image.width + x) * 4;
        hash.update(image.rgba.subarray(start, start + w * 4));
      }
    }
    expect(hash.digest('hex')).toBe('e011a965b4d04cf50f79e80638490c994b35060fa7d101f6cf175771a3f17d23');
  });
});

describe('pet art review sheet', () => {
  // The camp dog's sheet (the default) and the Christmas deer's (--pet christmas-deer), whose icon row puts the deer's
  // reward icon beside the dog's.
  it.each([
    ['camp-dog', [], 'pets', NEW_ICONS],
    ['christmas-deer', ['--pet', 'christmas-deer'], 'pets-christmas-deer', ['christmas-deer', 'camp-dog']],
  ])('writes every %s source and mirrored frame plus its icons at 1x and nearest-neighbour 4x beside a gladiator', (id, args, prefix, icons) => {
    const out = mkdtempSync(join(tmpdir(), 'cloudiator-pets-'));
    try {
      execFileSync(process.execPath, [join(ROOT, 'assets/source/tools/review-sheets.mjs'), '--pets', out, ...args]);
      const normal = decodePng(readFileSync(join(out, `${prefix}-1x.png`)));
      const big = decodePng(readFileSync(join(out, `${prefix}-4x.png`)));
      expect([big.width, big.height]).toEqual([normal.width * 4, normal.height * 4]);
      // 12 labelled action/direction rows, each with a 64px gladiator, then all 64px pet frames. The last row holds the icons.
      expect([normal.width, normal.height]).toEqual([448, 13 * 74]);
      const manifest = readJson(join(PUBLIC, 'manifest.json'));
      const pet = manifest.pets.find((entry: { id: string }) => entry.id === id);
      const atlas = manifest.atlases.pets;
      const table = readJson(join(PUBLIC, atlas.data));
      const image = decodePng(readFileSync(join(PUBLIC, atlas.image)));
      // Compare every opaque source pixel with its sheet cell, including the camp's two mirrored views.
      const mismatches: string[] = [];
      Object.keys(ACTIONS).forEach((action, actionIndex) => ['se', 'sw', 'ne', 'nw'].forEach((dir, dirIndex) => {
        const { source, flipX } = manifest.directions[dir];
        const animation = manifest.animations[pet.animations[action][source]];
        animation.frames.forEach((name: string, index: number) => {
          const rect = table.frames[name].frame;
          for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
            const from = ((rect.y + y) * image.width + rect.x + x) * 4;
            if (image.rgba[from + 3] === 0) continue;
            const sheetX = (index + 1) * 64 + (flipX ? 63 - x : x);
            const sheetY = (actionIndex * 4 + dirIndex) * 74 + 10 + y;
            const to = (sheetY * normal.width + sheetX) * 4;
            if (!Buffer.from(normal.rgba.subarray(to, to + 4)).equals(image.rgba.subarray(from, from + 4))) mismatches.push(`${name} ${dir} ${x},${y}`);
          }
        });
      }));
      const iconAtlas = manifest.atlases.icons;
      const iconTable = readJson(join(PUBLIC, iconAtlas.data));
      const iconImage = decodePng(readFileSync(join(PUBLIC, iconAtlas.image)));
      icons.forEach((icon, index) => {
        const rect = iconTable.frames[icon].frame;
        for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
          const from = ((rect.y + y) * iconImage.width + rect.x + x) * 4;
          if (iconImage.rgba[from + 3] === 0) continue;
          const to = ((12 * 74 + 34 + y) * normal.width + index * 64 + 24 + x) * 4;
          if (!Buffer.from(normal.rgba.subarray(to, to + 4)).equals(iconImage.rgba.subarray(from, from + 4))) mismatches.push(`${icon} ${x},${y}`);
        }
      });
      expect(mismatches).toEqual([]);
      const scaled = new Uint8Array(big.rgba.length);
      for (let y = 0; y < normal.height; y++) for (let x = 0; x < normal.width; x++) {
        const from = (y * normal.width + x) * 4;
        for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
          const to = ((y * 4 + dy) * big.width + x * 4 + dx) * 4;
          scaled.set(normal.rgba.subarray(from, from + 4), to);
        }
      }
      expect(Buffer.from(big.rgba).equals(Buffer.from(scaled))).toBe(true);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});
