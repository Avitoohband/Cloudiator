// 2.0.6: the color outside the diamond of every map away from camp (src/game/map-backdrops.ts). The browser specs of the expedition, the
// dungeon and the raid look at the drawn canvas.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapBackdrop, mapBackdropCss } from '@/game/map-backdrops';

/** The artist's colors, approved 22 Dec 2026. */
const APPROVED: Record<string, string> = {
  woodland: '#1c3f24', outpost: '#343529', mountain: '#202d44',
  'slatewater-ford': '#153737', 'cinderstep-pass': '#341f27', 'stormglass-ridge': '#141c33', 'sunbreak-summit': '#392a30',
  'siltgate-cistern': '#0c2b2e', 'ashvault-foundry': '#211a25', 'skychain-bastion': '#111730', deep: '#0c0b19',
  'ironwake-redoubt': '#102d49', 'cinder-aerie': '#211d34',
};
const OLD_GREEN = 0x1f3326;
const mapsIn = (folder: string) => readdirSync(join(__dirname, '..', '..', 'public', 'assets', folder))
  .filter(file => file.endsWith('-map.json')).map(file => file.replace('-map.json', ''));

describe('a backdrop per outside map', () => {
  it('gives every map away from camp the color its artist chose', () => {
    const maps = [...mapsIn('expeditions'), ...mapsIn('raids')];
    expect([...maps].sort()).toEqual(Object.keys(APPROVED).sort());
    for (const id of maps) expect(`#${mapBackdrop(id).toString(16).padStart(6, '0')}`, id).toBe(APPROVED[id]);
    expect(new Set(maps.map(mapBackdrop)).size, 'no two maps share a color').toBe(13);
  });

  it('keeps the green of before for a map it does not know', () => {
    for (const id of ['wolf-den', 'camp', '', 'toString']) expect(mapBackdrop(id), id).toBe(OLD_GREEN);
  });

  it('writes the same color for a style sheet, its leading zeros kept', () => {
    for (const [id, css] of Object.entries(APPROVED)) expect(mapBackdropCss(id), id).toBe(css);
    expect(mapBackdropCss('wolf-den')).toBe('#1f3326');
  });
});
