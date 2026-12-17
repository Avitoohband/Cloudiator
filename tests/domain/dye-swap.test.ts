// 2.0.4 dyes (Task 8): the palette swap is a port of the reviewed compositor's `applyDye` (assets/source/tools/skin-review.mjs),
// checked byte for byte on the shipped atlas pages and `ui/dye-details.json`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { applyDye, dyeDetailsNow, keepDyeDetails, loadDyeDetails, type DyeDetails } from '@/game/dye-swap';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { applyDye as reviewApplyDye } from '../../assets/source/tools/skin-review.mjs';

const manifest = loadAssetManifest();
const tables = manifest.actors.gladiator.dyes;
const ROOT = join(__dirname, '..', '..', 'public', 'assets');
const details = JSON.parse(readFileSync(join(ROOT, tables.details), 'utf8')) as DyeDetails;
const pages = new Map<string, { width: number; rgba: Uint8Array }>();
/** One untrimmed 64x64 frame of an atlas, cut from its shipped PNG page. */
function crop(atlasKey: string, name: string): Uint8ClampedArray {
  const atlas = manifest.atlases[atlasKey];
  if (!pages.has(atlas.image)) pages.set(atlas.image, decodePng(readFileSync(join(ROOT, atlas.image))));
  const { width, rgba } = pages.get(atlas.image)!;
  const f = atlas.frames[name];
  expect(f, name).toBeDefined();
  const out = new Uint8ClampedArray(f.w * f.h * 4);
  for (let y = 0; y < f.h; y += 1) out.set(rgba.subarray(((f.y + y) * width + f.x) * 4, ((f.y + y) * width + f.x + f.w) * 4), y * f.w * 4);
  return out;
}
const differing = (a: ArrayLike<number>, b: ArrayLike<number>) => { let n = 0; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1; return n; };

describe('applyDye (the handoff palette swap)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('applyDye repaints the frame the review sheet does', () => {
    const cases: [string, string][] = [['gladiators', 'armor-heavy/idle/se/0'], ['looks', 'gear-slatewater-axe/idle/se/0']];
    for (const [atlas, name] of cases) for (const color of ['gold', 'black'] as const) {
      const source = crop(atlas, name);
      const ours = source.slice();
      applyDye(ours, name, color, tables, details);
      const review = { data: new Uint8Array(source) };
      reviewApplyDye(review, name, color, tables, details);
      expect([...ours], `${name} ${color}`).toEqual([...review.data]);
      // The swap changes something: both layers have dye roles.
      expect(differing(ours, source), `${name} ${color} repainted`).toBeGreaterThan(0);
    }
    // gear-slatewater-axe/idle/se/0 has per-pixel exceptions in the details (its studs stay as they are).
    expect(Object.keys(details['gear-slatewater-axe/idle/se/0'] ?? {})).toContain('keep');
  });

  it('applyDye leaves keep pixels, transparent pixels and a layer with no dye entry unchanged', () => {
    const name = 'gear-slatewater-axe/idle/se/0';
    const source = crop('looks', name);
    const dyed = source.slice();
    applyDye(dyed, name, 'crimson', tables, details);
    for (const offset of details[name].keep) expect([...dyed.subarray(offset * 4, offset * 4 + 4)], `keep ${offset}`).toEqual([...source.subarray(offset * 4, offset * 4 + 4)]);
    for (let i = 0; i < source.length; i += 4) if (!source[i + 3]) expect([...dyed.subarray(i, i + 4)]).toEqual([...source.subarray(i, i + 4)]);
    // A transparent pixel with a colour the layer recolours stays as it is (only opaque pixels are visited).
    const clear = new Uint8ClampedArray(64 * 64 * 4);
    clear.set([0xcc, 0x9d, 0x58, 0], 0);
    applyDye(clear, name, 'crimson', tables, {});
    expect([...clear.subarray(0, 4)]).toEqual([0xcc, 0x9d, 0x58, 0]);
    // The body, a skin's costume and a weapon skin have no dye entry: nothing changes, whatever the color.
    for (const [atlas, frame] of [['gladiators', 'body/idle/se/0'], ['pets', 'skin-firebird-sword/idle/se/0']]) {
      const art = crop(atlas, frame);
      const copy = art.slice();
      applyDye(copy, frame, 'gold', tables, details);
      expect(differing(copy, art), frame).toBe(0);
    }
  });
});

describe('loadDyeDetails', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('fetches the details once per asset base, and asks again after a failure', async () => {
    const base = `/test-${Math.random()}/`;
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(new Response(JSON.stringify({ 'armor-heavy/idle/se/0': { keep: [1] } })));
    vi.stubGlobal('fetch', fetchSpy);
    expect(dyeDetailsNow(base)).toBeNull();
    await expect(loadDyeDetails(base)).rejects.toThrow('offline');
    const [first, second] = await Promise.all([loadDyeDetails(base), loadDyeDetails(base)]);
    expect(first).toBe(second);
    expect(first['armor-heavy/idle/se/0'].keep).toEqual([1]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toBe(`${base}${tables.details}`);
    expect(dyeDetailsNow(base)).toBe(first);
  });

  it('keeps details a scene loaded itself, so nobody fetches them again', async () => {
    const base = `/kept-${Math.random()}/`;
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const kept: DyeDetails = { 'accent/idle/se/0': { keep: [2] } };
    keepDyeDetails(base, kept);
    expect(dyeDetailsNow(base)).toBe(kept);
    expect(await loadDyeDetails(base)).toBe(kept);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
