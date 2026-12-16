import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_V2, PVE_TEMPLATES } from '@domain/catalog-v2';
import { loadAssetManifest } from '@/game/assets';
import { decodePng } from '../../assets/source/tools/png.mjs';
import manifest from '../../public/assets/manifest.json';

const gear = manifest.actors.gladiator.gear;
const templates = Object.values(PVE_TEMPLATES).flat();
const root = join(__dirname, '..', '..');
const { atlases } = loadAssetManifest();
const page = atlases[gear.atlas];
const body = atlases[manifest.actors.gladiator.atlas];
const cells = Object.keys(page.frames).filter(key => key.startsWith('gear-')).sort();
const { rgba, width } = decodePng(readFileSync(join(root, 'public/assets', page.image)));

function pixels(name: string) {
  const { x, y } = page.frames[name];
  const bytes = Buffer.alloc(64 * 64 * 4);
  for (let row = 0; row < 64; row++) {
    const offset = ((y + row) * width + x) * 4;
    bytes.set(rgba.subarray(offset, offset + 256), row * 256);
  }
  return bytes;
}

describe('level 15–30 gear art', () => {
  it('gives every camp template and its three replay rarities the same independent layer', () => {
    expect(gear.atlas).toBe('looks');
    expect(Object.keys(gear.templates).sort()).toEqual([...templates].sort());
    const byId = new Map(Object.entries(gear.templates));
    const lookup = (id: string) => byId.get(id.split(':')[0]);
    const variants = Object.values(CATALOG_V2.items).filter(item => templates.includes(item.templateId));
    expect(variants).toHaveLength(126);
    expect(new Set(templates.map(id => lookup(id)?.layer)).size).toBe(42);
    for (const item of variants) {
      expect(lookup(item.id), item.id).toBe(lookup(item.templateId));
      expect(lookup(item.id), item.id).toMatchObject({
        layer: `gear-${item.templateId}`, slot: item.slot, hands: item.hands, level: item.tier,
      });
    }
    expect(lookup('skychain-helm:27:rare')?.layer).toBe('gear-skychain-helm');
    expect(lookup('sword:1:common')).toBeUndefined();
    expect(manifest.equipmentLayers.sword).toBe('weapon-sword');
  });

  it('shares every pose and pivot with both bodies and clears sleep and the two-pixel frame margin', () => {
    expect(Math.max(page.width, page.height)).toBeLessThan(4096);
    const suffixes = Object.keys(body.frames).filter(k => k.startsWith('body/')).map(k => k.slice(5));
    expect(suffixes).toHaveLength(71);
    expect(cells).toHaveLength(42 * suffixes.length);
    const stills = new Set<string>();
    for (const suffix of suffixes) {
      const { w, h, anchorX, anchorY } = body.frames[`body/${suffix}`];
      expect(body.frames[`body-female/${suffix}`]).toMatchObject({ w, h, anchorX, anchorY });
      for (const { layer } of Object.values(gear.templates)) {
        const name = `${layer}/${suffix}`;
        expect(page.frames[name], name).toMatchObject({ w, h, anchorX, anchorY });
        const bytes = pixels(name);
        let visible = 0, edge = 0;
        for (let i = 0; i < 4096; i++) if (bytes[4 * i + 3]) {
          visible++;
          if (i % 64 < 2 || i % 64 > 61 || i < 128 || i >= 3968) edge++;
        }
        expect(edge, name).toBe(0);
        expect(visible > 0, name).toBe(!suffix.startsWith('sleep/'));
        if (suffix === 'idle/se/0') stills.add(createHash('sha256').update(bytes).digest('hex'));
      }
    }
    expect(stills.size).toBe(42);
  });

  it('matches all 28 approved idle weapons, shields and pairs of boots pixel for pixel', () => {
    // Read only the embedded data, without running the preview script.
    const html = readFileSync(join(root, 'docs/superpowers/specs/references/2026-12-15-gear-progression.html'), 'utf8');
    const data = JSON.parse(html.match(/const \{base,kits,camp\}=(\{.*\});/)![1]);
    for (const [level, kit] of Object.entries(PVE_TEMPLATES)) {
      const ref = data.kits.find((k: { level: number }) => k.level === Number(level));
      for (const [index, key] of [[0, 'one'], [1, 'two'], [2, 'offhand'], [5, 'feet']] as const) {
        const original = decodePng(Buffer.from(ref.layers[key].split(',')[1], 'base64'));
        const name = `gear-${kit[index]}/idle/se/0`;
        expect(pixels(name).equals(original.rgba), name).toBe(true);
      }
    }
  });

  it('keeps the boots visible through both loadouts and confines a boot swap to the feet', () => {
    for (const [one, two, shield, head, coat, feet] of Object.values(PVE_TEMPLATES)) {
      for (const frame of Object.keys(body.frames).filter(key => key.startsWith('body/') && !key.startsWith('body/sleep/'))) {
        const suffix = frame.slice(5);
        const layer = (id: string) => pixels(`gear-${id}/${suffix}`);
        const boots = layer(feet);
        for (const rest of [[head, coat, one, shield], [head, coat, two]]) {
          const above = rest.map(layer);
          let visible = 0;
          for (let i = 3; i < boots.length; i += 4) if (boots[i] && above.every(p => !p[i])) visible++;
          expect(visible, `${feet}/${suffix}`).toBeGreaterThan(25);
        }
      }
    }
    const mixed = (id: string) => {
      const out = pixels(`gear-${id}/idle/se/0`);
      for (const part of ['summit-plate', 'skychain-helm']) {
        const p = pixels(`gear-${part}/idle/se/0`);
        for (let i = 0; i < p.length; i += 4) if (p[i + 3]) out.set(p.subarray(i, i + 4), i);
      }
      return out;
    };
    const a = mixed('reedwalk-boots'), b = mixed('crest-boots');
    expect(a.subarray(0, 48 * 256).equals(b.subarray(0, 48 * 256))).toBe(true);
    expect(a.equals(b)).toBe(false);
  });

  it.each(['male', 'female'])('shows a shield only with the one-handed weapon on the %s sheet', figure => {
    const sheet = decodePng(readFileSync(join(root, 'docs/operations/art-review/gear', `gear-${figure}-1x.png`)));
    const cell = (row: number, column: number) => {
      const out = Buffer.alloc(64 * 256);
      for (let y = 0; y < 64; y++) {
        const start = 4 * ((28 + row * 64 + y) * sheet.width + column * 64);
        out.set(sheet.rgba.subarray(start, start + 256), 256 * y);
      }
      return out;
    };
    // Reconstruct both idle samples from the armour-only column and the shipped hand layers.
    Object.values(PVE_TEMPLATES).forEach(([one, two, shield], row) => {
      for (const [column, ids] of [[2, [shield, one]], [7, [two]]] as const) {
        const expected = cell(row, 1);
        for (const id of ids) {
          const p = pixels(`gear-${id}/idle/se/0`);
          for (let i = 0; i < p.length; i += 4) if (p[i + 3]) expected.set(p.subarray(i, i + 4), i);
        }
        expect(expected.equals(cell(row, column)), ids.join(' + ')).toBe(true);
      }
    });
  });

  it('pins the reviewed frame names and RGBA independently of PNG compression and packing', () => {
    // manifest.test.ts also runs the full deterministic generator --check.
    const hash = createHash('sha256');
    for (const name of cells) hash.update(name).update(pixels(name));
    expect(hash.digest('hex')).toBe('ace5fdb0692f97310badd1509aa5d9510e2a211bb67f5f98999743fba2767371');
  });
});
