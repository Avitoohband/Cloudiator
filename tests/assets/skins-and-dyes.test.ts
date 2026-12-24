import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { applyDye } from '../../assets/source/tools/skin-review.mjs';
import manifest from '../../public/assets/manifest.json';
import { decode, preview, sheet } from './skins-preview';

const g = manifest.actors.gladiator;
const { dyes, weaponSkins: skins, skinEquipment: eyes } = g;
const details: Record<string, Record<string, number[]>> = JSON.parse(
  readFileSync(join(__dirname, '../../public/assets', dyes.details), 'utf8'));
// Her cut (2.0.8): her own pieces on her own sheet.
const { her } = g;
const body = sheet(g.atlas), gear = sheet(g.gear.atlas), extra = sheet(eyes.atlas), icons = sheet('icons');
let herPage: ReturnType<typeof sheet> | undefined;
const hers = () => (herPage ??= sheet(her.atlas));
const templates = Object.values(g.gear.templates);
const weapons = Object.values(skins.items);
const suffixes = Object.keys(body.frames).filter(n => n.startsWith('body/')).map(n => n.slice(5)).sort();
/** The sheet that holds a layer's frames. */
const pageOf = (layer: string) => layer.startsWith('her-') ? hers() : layer.startsWith('gear-') ? gear : extra.frames[layer + '/idle/se/0'] ? extra : body;

function cell(page: ReturnType<typeof sheet>, name: string, dye?: string) {
  const canvas = new PixelCanvas(64, 64);
  canvas.data.set(page.pixels(name));
  applyDye(canvas, name, dye, dyes, details);
  return canvas;
}

it('ships all three collections in the four rig families with their own approved colours', () => {
  expect(skins.atlas).toBe(eyes.atlas);
  expect(weapons).toHaveLength(12);
  for (const theme of ['Firebird', 'Frostglass', 'Wildthorn']) {
    for (const kind of ['sword', 'axe', 'spear', 'bow']) {
      const id = theme.toLowerCase() + '-' + kind, layer = 'skin-' + id;
      const approved = preview.weapons[kind].skins.find(s => s.theme === theme)!;
      expect(skins.items).toHaveProperty(id, {
        name: approved.name, kind, theme, hands: ['bow', 'spear'].includes(kind) ? 2 : 1, layer, icon: layer,
      });
      expect(dyes.layers).not.toHaveProperty(layer);
      const idle = cell(extra, layer + '/idle/se/0', 'crimson');
      expect(Buffer.from(idle.data).equals(decode(approved.art).rgba), id).toBe(true);
    }
  }
});

it('shares all 71 frame pivots with both bodies and keeps each optional layer in its cell', () => {
  expect(suffixes).toHaveLength(71);
  expect(Object.keys(eyes.poses).sort()).toEqual(suffixes);
  const layers = new Set([...weapons.map(w => w.layer), ...Object.values(dyes.boots.templates),
    ...Object.values(eyes.replacements), ...Object.values(eyes.grips), ...Object.values(eyes.sleeves),
    ...Object.values(eyes.armed).flatMap(w => Object.values(w))]);
  expect(layers.size).toBe(38);
  const hash = createHash('sha256');
  for (const layer of [...layers].sort()) for (const suffix of suffixes) {
    const { w, h, anchorX, anchorY } = body.frames['body/' + suffix];
    const name = layer + '/' + suffix;
    expect(body.frames['body-female/' + suffix]).toMatchObject({ w, h, anchorX, anchorY });
    expect(extra.frames[name], name).toMatchObject({ w, h, anchorX, anchorY });
    const pixels = extra.pixels(name);
    hash.update(name).update(pixels);
    let visible = false;
    for (let i = 0; i < 4096; i++) if (pixels[i * 4 + 3]) {
      if (i % 64 === 0 || i % 64 === 63 || i < 64 || i >= 4032) throw new Error(name + ' touches edge');
      visible = true;
    }
    const depth = eyes.poses[suffix as keyof typeof eyes.poses];
    let expected = !suffix.startsWith('sleep/');
    if (layer.startsWith('belt-')) expected = true;
    if (layer.startsWith('sleeve-') || layer === 'grip-bow') expected = depth.bow === 'front';
    if (layer === 'grip-hand') expected = depth.weapon === 'front';
    expect(visible, name).toBe(expected);
  }
  expect(hash.digest('hex')).toBe('65616165a28e414e2b14dff5b70dd9437918f2a8cb27701d6a501f7c1c927d1f');
});

it('keeps independent dye targets and 11 distinct results for each regular, tier and costume fit', () => {
  expect(dyes.boots.atlas).toBe(extra.key);
  expect(dyes.boots.templates).toEqual({ 'light-boots': 'dye-boots-light', 'heavy-boots': 'dye-boots-heavy' });
  expect(Object.values(dyes.palettes).map(({ name, swatch }) => [name, swatch]))
    .toEqual(preview.dyes.slice(1).map(({ name, swatch }) => [name, swatch]));
  const targets = new Map<string, string>();
  for (const layer of [...Object.values(manifest.equipmentLayers), ...Object.values(dyes.boots.templates),
    'head-helmet-crest', 'accent']) if (layer) targets.set(layer, layer.startsWith('weapon-') ? 'weapon' : 'armor');
  for (const item of templates) targets.set(item.layer, item.hands ? 'weapon' : 'armor');
  for (const [base, layer] of Object.entries(eyes.replacements)) targets.set(layer, targets.get(base)!);
  // Her cut of each dyed piece is dyed for the same target.
  const herDyed = Object.entries(her.pieces).filter(([shared]) => targets.has(shared));
  expect(herDyed).toHaveLength(26);
  for (const [shared, layer] of herDyed) targets.set(layer, targets.get(shared)!);
  expect(targets.size).toBe(67 + herDyed.length);
  expect(Object.keys(dyes.layers).sort()).toEqual([...targets.keys()].sort());
  for (const [layer, { target }] of Object.entries(dyes.layers)) {
    expect(target, layer).toBe(targets.get(layer));
    const name = layer + '/idle/se/0';
    const looks = new Set(Object.keys(dyes.palettes).map(id => Buffer.from(cell(pageOf(layer), name, id).data).toString('hex')));
    expect(looks.size, layer).toBe(11);
  }
  for (const [name, exceptions] of Object.entries(details)) {
    const pixels = (name.startsWith('her-') ? hers() : name.startsWith('gear-') ? gear : extra).pixels(name);
    const seen = new Set<number>();
    for (const [role, offsets] of Object.entries(exceptions)) {
      expect(['keep', ...Object.keys(dyes.palettes.gold.colors)]).toContain(role);
      for (const i of offsets) {
        if (seen.has(i) || pixels[4 * i + 3] !== 255) throw new Error(name + ' invalid material at ' + i);
        seen.add(i);
      }
    }
  }
});

it('pins every dyed frame including studs, trim and other same-colour exceptions', () => {
  // Gold gives each of the eleven materials a distinct RGB value.
  expect(new Set(Object.values(dyes.palettes.gold.colors)).size).toBe(11);
  // His dyed looks keep their pin (they do not change by one pixel); her frames have a pin of their own.
  const pin = (layers: string[]) => {
    const hash = createHash('sha256');
    for (const layer of layers) {
      const page = pageOf(layer);
      for (const suffix of suffixes) {
        const name = layer + '/' + suffix;
        expect(page.frames[name], name).toBeDefined();
        hash.update(name).update(cell(page, name, 'gold').data);
      }
    }
    return hash.digest('hex');
  };
  const layers = Object.keys(dyes.layers).sort();
  const herLayers = layers.filter(layer => layer.startsWith('her-'));
  expect(herLayers).toHaveLength(26);
  expect(pin(layers.filter(layer => !layer.startsWith('her-')))).toBe('6265ee7b1a3d5beed58891c0b245eafd5ab91ae8ca3bee3b35b89f292688175e');
  expect(pin(herLayers)).toBe('657c86f6e9cd4b94c9747b83827d4dfd3609020f5f9c2774fa3d740da4d91816');
});

it('matches every original and dyed tier weapon and shield to the approved idle pixels', () => {
  for (const item of templates.filter(t => t.hands || t.slot === 'offHand')) {
    const name = item.layer + '/idle/se/0';
    for (const [i, dye] of preview.dyes.entries()) {
      const ref = item.hands
        ? preview.weapons[item.kind].bases.find(b => b.level === item.level)!.dyes[i].art
        : preview.sets.find(s => s.level === item.level)!.looks[i][1];
      const actual = cell(gear, name, i ? dye.name.toLowerCase() : undefined);
      expect(Buffer.from(actual.data).equals(decode(ref).rgba), name + ' ' + dye.name).toBe(true);
    }
  }
});

it('keeps rear equipment visible and restores only costume pixels over a front shield or bow', () => {
  const heads = new Map(Object.entries(g.skinHeads));
  const fits = [...Object.entries(g.skinLayers).map(([id, look]) => ({ id, ...look, page: body, sleeve: eyes.sleeves[id as keyof typeof eyes.sleeves] })),
    ...Object.entries(eyes.armed).map(([id, look]) => ({ id, ...look, page: extra }))];
  expect(fits).toHaveLength(8);
  const items = [...templates.filter(t => t.hands).map(t => ({ ...t, page: gear })),
    ...weapons.map(t => ({ ...t, page: extra })),
    ...Object.entries(eyes.replacements).map(([id, layer]) => ({
      kind: id.startsWith('weapon-') ? id.slice(7) : 'shield', layer, page: extra,
    }))];
  expect(items).toHaveLength(38);
  for (const [suffix, depth] of Object.entries(eyes.poses)) {
    if (suffix.startsWith('sleep/')) {
      expect(depth).toEqual({ weapon: 'hide', shield: 'hide', bow: 'hide' });
      continue;
    }
    const rear = items.filter(({ kind }) => depth[kind === 'shield' || kind === 'bow' ? kind : 'weapon'] === 'back')
      .map(({ page, layer }) => {
        const art = cell(page, layer + '/' + suffix);
        const points: number[] = [];
        art.opaqueMask().forEach((x: number, y: number) => {
          if (art.get(x, y) !== 'outline') points.push(4 * (64 * y + x));
        });
        return { layer, points };
      });
    for (const fit of fits) for (const figure of ['male', 'female'] as const) {
      const look = fit.page.pixels(fit[figure] + '/' + suffix);
      if (depth.bow === 'front') {
        const sleeve = extra.pixels(fit.sleeve + '/' + suffix);
        for (let i = 0; i < sleeve.length; i += 4) if (sleeve[i + 3] && sleeve.readUInt32BE(i) !== look.readUInt32BE(i)) {
          throw new Error([fit.sleeve, suffix, figure, i / 4].join(' '));
        }
      }
      if (!rear.length) continue;
      const head = heads.get(fit.id);
      const layers = [figure === 'male' ? 'body' : 'body-female', 'held'];
      if (!head?.hidesHair) layers.push('hair-long');
      if (head) layers.push(head.layer);
      const masks = [look, ...layers.map(key => body.pixels(key + '/' + suffix))];
      for (const { layer, points } of rear) {
        let visible = 0;
        for (const i of points) if (masks.every(m => !m[i + 3]) && ++visible >= 10) break;
        if (visible < 10) throw new Error([layer, fit.id, suffix, figure, visible].join(' '));
      }
    }
  }
});

it('pins the four packs, their order and all 27 miniature shop frames', () => {
  expect(Object.fromEntries(Object.entries(dyes.packs).map(([id, p]) => [id, p.dyes]))).toEqual({
    metals: ['bronze', 'silver', 'gold'], royal: ['platinum', 'crimson', 'violet'],
    nature: ['jade', 'emerald', 'blue'], 'night-and-day': ['black', 'white', 'silver'],
  });
  const names = [...weapons, ...Object.values(dyes.palettes), ...Object.values(dyes.packs)].map(s => s.icon);
  expect(new Set(names).size).toBe(27);
  const hash = createHash('sha256');
  const links = loadAssetManifest().icons;
  for (const name of names.sort()) {
    expect(links[name]).toBe(name);
    expect(icons.frames[name]).toMatchObject({ w: 16, h: 16, anchorX: 8, anchorY: 8 });
    hash.update(name).update(icons.pixels(name));
  }
  expect(hash.digest('hex')).toBe('f7e102a1332c2837519ea58d3f60eff0fd16507b2b2764a3cb87d731c6957df0');
});
