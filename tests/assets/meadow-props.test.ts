// The last nine camp pieces in the Meadow style (2.0.8, idea 245): the drawings Avi approved in the mockup of 24 Dec, on
// today's records. The pins were taken before the move: the records from the manifest and atlas at 89f591fb, the drawings
// from the approved generator (logs/meadow-props-20261224, its frames equal to the mockup's new/*.png).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import manifest from '../../public/assets/manifest.json';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const read = (path: string) => readFileSync(join(__dirname, '../../public/assets', path));

/** Today's records (89f591fb). The pixel anchor inside a frame follows the drawing's crop, so it is pinned with it below. */
const RECORDS: Record<string, object> = {
  'bench': { footprint: { w: 1, d: 1 }, sortY: 0, occludes: false, walkable: true, layer: 'floor' },
  'log-seat': { footprint: { w: 1, d: 1 }, sortY: 0, occludes: false, walkable: true, layer: 'floor' },
  'table': { footprint: { w: 2, d: 1 }, sortY: 48, occludes: false, walkable: false, layer: 'object' },
  'campfire/0': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 6, color: 'fire2' } },
  'campfire/1': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 6, color: 'fire2' } },
  'campfire/2': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 6, color: 'fire2' } },
  'torch/0': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 4, color: 'fire2' } },
  'torch/1': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 4, color: 'fire2' } },
  'torch/2': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object', light: { radius: 4, color: 'fire2' } },
  'weight-rack': { footprint: { w: 2, d: 1 }, sortY: 48, occludes: false, walkable: false, layer: 'object' },
  'weapon-rack': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object' },
  'barrel': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object' },
  'well': { footprint: { w: 1, d: 1 }, sortY: 32, occludes: false, walkable: false, layer: 'object' },
};

/** The approved drawings: frame size, the anchor's pixel (the footprint's north vertex) and the RGBA hash. */
const APPROVED: Record<string, { size: [number, number]; anchor: [number, number]; hash: string }> = {
  'bench': { size: [34, 25], anchor: [15, 1], hash: '5d0b7a26e94365ff65ffbb1070b9e611cd04eb46c840edb0fe5282fb5f56a928' },
  'log-seat': { size: [34, 25], anchor: [15, 1], hash: '6d7438630b806809d64a877775a28d0186425a83aa9c3ec3f340443016be39a2' },
  'table': { size: [75, 53], anchor: [20, 8], hash: '3932f3ef1a7455f6faccab7aab520040942f883f2b548046834317fe6093fd85' },
  'campfire/0': { size: [33, 32], anchor: [16, 7], hash: '01e555787a5e3c560286a0e7f8bf2cf3b99f83a3a4ac8b023662d26d751d38f8' },
  'campfire/1': { size: [33, 33], anchor: [16, 8], hash: '6c24fdd18a3dcf43524c08e37c521dc2beb67bbad1b2312ecfcfaf3d6bb36a9b' },
  'campfire/2': { size: [33, 31], anchor: [16, 6], hash: 'ba8cecbe6cba2c33321395232f4eb14873e68ee606377696c86548cf7aecf97d' },
  'torch/0': { size: [15, 61], anchor: [6, 40], hash: 'a74d331d9abef2dea1c1d92b58b77d1c8d59312df7afa0f962d41f82b996d300' },
  'torch/1': { size: [15, 62], anchor: [6, 41], hash: 'ee028988ede76552eeac54f3281b8c5dc6f94c97e7d38153e6a17913c306a03f' },
  'torch/2': { size: [15, 61], anchor: [6, 40], hash: 'fe5a5f4479b0368ed4556c2324d2f09da2852362a998f15f6b0a8b236ce4e839' },
  'weight-rack': { size: [74, 62], anchor: [20, 15], hash: '8aca67487229dc571680ddbd7b3af8be14cec53c179e6faa560f60f64c14c6b4' },
  'weapon-rack': { size: [36, 57], anchor: [16, 33], hash: '731037f1708610448978b52bcb228ae5fdda6ec56f75c1cab014a5318622e17f' },
  'barrel': { size: [28, 31], anchor: [11, 8], hash: '29bf2aead72d1963eb47c2599337275c90ce346a55c3869efdf7aa81cff71e94' },
  'well': { size: [43, 67], anchor: [20, 41], hash: 'd93d637e5ce7e586a4a1016e764326db01b69e452cd1e08e1ee45ffb050b22fe' },
};

type Entry = { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number }; meta: object };
/** The shipped camp-props atlas: its frame table and its pixels. */
function campProps() {
  const atlas = manifest.atlases['camp-props'];
  const png = decodePng(read(atlas.image));
  const sheet = new PixelCanvas(png.width, png.height);
  sheet.data.set(png.rgba);
  const { frames } = JSON.parse(read(atlas.data).toString()) as { frames: Record<string, Entry> };
  return { sheet, frames };
}
const rendered = async () => (await import('../../assets/source/generators/meadow-props.mjs')).renderMeadowCampProps();

describe('the last camp pieces in the Meadow style', () => {
  it('the nine pieces keep their records', async () => {
    const { frames } = campProps();
    const fresh = await rendered();
    expect(fresh.map(f => f.name).sort()).toEqual(Object.keys(RECORDS).sort());
    for (const { name, canvas: _canvas, anchorX: _x, anchorY: _y, ...record } of fresh) {
      expect(record, name).toEqual(RECORDS[name]);
      expect(frames[name].meta, `${name} shipped`).toEqual(RECORDS[name]);
    }
  });

  it('the nine pieces are the approved drawings', async () => {
    const { sheet, frames } = campProps();
    for (const [name, approved] of Object.entries(APPROVED)) {
      const { frame: { x, y, w, h }, anchorPx } = frames[name];
      expect({ size: [w, h], anchor: [anchorPx.x, anchorPx.y], hash: sha(sheet.crop(x, y, w, h).data) }, `${name} shipped`).toEqual(approved);
    }
    for (const f of await rendered()) {
      expect({ size: [f.canvas.width, f.canvas.height], anchor: [f.anchorX, f.anchorY], hash: sha(f.canvas.data) }, f.name).toEqual(APPROVED[f.name]);
    }
  });

  it('the schedule cards keep their pictures', () => {
    const { image } = manifest.atlases['schedule-cards'];
    expect(image).toBe('ui/schedule-cards.0a4124a0c4.png');
    expect(sha(read(image))).toBe('0a4124a0c49630e0c7a82eedfbc6fd25412f17ccf6fe0bb58d1e8cf705e8347c');
  });

  it('the trip maps keep their campfire', () => {
    const trips = Object.fromEntries(manifest.maps.filter(m => m.data.startsWith('expeditions/'))
      .map(m => manifest.atlases[m.propsAtlas as keyof typeof manifest.atlases].image).map(image => [image, sha(read(image))]));
    expect(trips).toEqual({
      'expeditions/woodland.2232a0252f.png': '2232a0252f830622e644600db5496afb7656ae1c8ef14c0f585b5f7c4c987e1a',
      'expeditions/outpost.9e0f366963.png': '9e0f366963d87503e6400ff9cccb9eac2a1a79b7a52b69aa5d65eeb8800b983e',
      'expeditions/mountain.79840dcd3f.png': '79840dcd3f6a4401af73d5b3d1f594291f69666924d55e488b1cfbfd67a4e244',
      'expeditions/slatewater-ford.fdb59712ad.png': 'fdb59712ad324e58e8b3e5d49a53e63a160137d3198927ba994824b6ae1d1cbd',
      'expeditions/cinderstep-pass.b320d30472.png': 'b320d3047244163b93fae7e4aef81d6206051938b17673106c5ed5faf6b59c5b',
      'expeditions/stormglass-ridge.d4b095e6fc.png': 'd4b095e6fcd23f71f6269ac3cc510c9bf77bead696e8b317526be25dbd673ce9',
      'expeditions/sunbreak-summit.9b4eafc38a.png': '9b4eafc38a6e981c625391df727d1c40507c7fcc5a56913112d767de06c025ad',
      'expeditions/siltgate-cistern.5884b45e28.png': '5884b45e28c45c25c0885bdc2e65688a56196893637c2e756708dc74083c95f7',
      'expeditions/ashvault-foundry.3e22f635f7.png': '3e22f635f77634c8f0ead5f487edb37532c69812d62cb2273d65b9922139b828',
      'expeditions/skychain-bastion.f517e32684.png': 'f517e32684cb95984d54d299996296a9bc2823760ca728b84d5a78d0e7031266',
      'expeditions/deep.aec5b1e45a.png': 'aec5b1e45a6ac614c1c21f006f85ef51d520b976f71dc8c0884382eb6963cc2e',
    });
  });
});
