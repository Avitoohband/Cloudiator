// Original Schedule D scenery, kept independent of the playable maps.
// Source: the pre-redesign woodland.12029727ad, outpost.77e64f01c5 and
// mountain.d337f3b454 frames. Draw the same palette runs on a clean build.
// Each row lists runs of [optional length][ink letter], '.' for clear.
// Empty top and bottom margins are part of the cards' framing.
import { PixelCanvas } from '../tools/canvas.mjs';
import { pveCardScenery } from './pve30-props.mjs';
import { raidCardSheets } from './raid-card-scenery.mjs';

export function cardScenery(map, key) {
  const art = sprites[map + '/' + key] ?? raidCardSheets[map]?.frames[key];
  if (!art) return pveCardScenery(map, key);
  const { w, h, colours, top, rows } = art;
  const canvas = new PixelCanvas(w, h);
  rows.forEach((row, y) => {
    let x = 0;
    for (const [, count, token] of row.matchAll(/(\d*)([a-z.])/g)) {
      const length = Number(count || 1);
      if (token !== '.') {
        const ink = colours[token.charCodeAt(0) - 97];
        for (let i = 0; i < length; i++) canvas.set(x + i, top + y, ink);
      }
      x += length;
    }
  });
  return canvas;
}

const sprites = {
  'woodland/tree-oak/0': { w: 52, h: 85, top: 1, colours: ['outline', 'grass3', 'leaf1', 'leaf2', 'wood3', 'wood4', 'wood2'], rows: [
    '33.8a', '30.3a8b3a', '16.10a3.a3b8c3ba', '14.2a10b3ab10cd2cdba', '13.a2bd9c3b9cd5cdba',
    '12.abd10cd10cd8cdba', '11.ab10cd10cd10c2dba', '10.ab9cd10cd10cd2c2da', '10.ab7cd10cd10cd5cdba',
    '9.ab6cd10cd10cd7c2da', '9.ab4cd10cd10cd9c2da', '9.ab2cd10cd10cd10c3da', '9.abd10cd10cd10cd2c2da',
    '9.ab9cd10cd10cd4c2da', '9.ab7cd10cd10cd5c2da', '10.ab4cd10cd10cd7c2da', '7.4ab2cd10cd10cd8c2da',
    '6.a4bcd10cd10cd9c2da', '4.2ab3cd10cd10cd2c2b6cdcdba', '3.a2b2cd10cd10cd2c6b2cd4cdba',
    '3.abcd6c5b5c4bcd3c7bd7cdba', '2.abd7c6b4c6b4c8b7c2da', '.ab9c6b3c8b3c7b7cdcdba',
    '.ab8cdc4b5c6b5cd4b6cd3c2da', '.ab6cd2c2b6cd2c4b4cd10cd5c2da', '.ab4cd2c6b2cd10cd10cd7c2da',
    '.ab2cd3c7bd10cd10cd9c2da', '.abd5c8b8cd10cd10c3da', '2.ab5c7b7cd10cd10cdc2da',
    '3.ab5cd4b6cd10cd10cd3c2da', '3.ab3cd10cd10cd10cd4c2da', '4.abd10cd10cd4cd5cd4c3da', '4.ab9cd10c20da',
    '4.ab27dab9d2a', '5.ab19d7a.10a', '5.ab19d2a', '6.ab17daefa', '7.ab15da2efa', '8.ab13daf2efa',
    '9.2ab9d2aef2efa', '11.10ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa',
    '20.ag2ef2efa', '20.ag2ef2efa', '20.ag2ef2efa', '19.agf2ef2e2fa', '19.agf2ef2e2fa', '18.agef2ef2efefa',
    '17.ag12fa', '18.13a',
  ] },
  'woodland/tree-pine/0': { w: 41, h: 77, top: 1, colours: ['outline', 'grass3', 'leaf1', 'leaf2', 'wood2', 'wood3', 'wood4'], rows: [
    '20.a', '19.aba', '19.aba', '18.abcba', '17.ab3cba', '17.ab3cda', '16.ab4cdba', '15.ab5c2dba',
    '15.ab5c3da', '14.ab6c3dba', '13.ab7c4dba', '13.ab7c5da', '12.ab8c5dba', '11.ab15dba', '12.17a',
    '15.ab5c2dba', '14.ab6c3dba', '14.ab6c4da', '13.ab7c4dba', '13.ab7c5da', '12.ab8c5dba', '11.ab9c6dba',
    '11.ab9c7da', '10.ab10c7dba', '9.ab11c8dba', '9.ab11c9da', '8.ab12c9dba', '7.ab23dba', '8.25a',
    '13.ab7c4dba', '13.ab7c5da', '12.ab8c5dba', '11.ab9c6dba', '11.ab9c7da', '10.ab10c7dba', '9.ab11c8dba',
    '9.ab11c9da', '8.ab12c9dba', '8.ab12c10da', '7.ab13c10dba', '6.ab14c11dba', '6.ab14c12da',
    '5.ab15c12dba', '4.ab29dba', '5.31a', '12.ab8c6da', '11.ab9c6dba', '10.ab10c7dba', '10.ab10c8da',
    '9.ab11c8dba', '8.ab12c9dba', '8.ab12c10da', '7.ab13c10dba', '6.ab14c11dba', '6.ab14c12da',
    '5.ab15c12dba', '5.ab15c13da', '4.ab16c13dba', '3.ab17c14dba', '3.ab17c15da', '2.ab18c15dba', '.ab35dba',
    '2.37a', '17.aefgfga', '17.aefgfga', '17.aefgfga', '17.aefgfga', '17.aefgfga', '17.aefgfga',
    '17.aefgfga', '17.aefgfga', '17.aefgfga', '17.aefgfga', '17.ae4ga', '18.5a',
  ] },
  'woodland/bush/0': { w: 26, h: 17, top: 2, colours: ['outline', 'grass2', 'grass3', 'fire2', 'leaf1', 'white'], rows: [
    '7.6a', '5.2a6b2a', '4.a2b6c2b5a', '3.ab10c5b2a', '2.ab16c2ba', '.ab13cd5cba', '.ab20cba', '.ab16cd3cea',
    '.ab19cea', '2.ab16c2ea', '3.abcf8c5e2a', '4.abe6c2e5a', '5.2ab5e2a', '7.6a',
  ] },
  'woodland/mushrooms': { w: 22, h: 21, top: 7, colours: ['outline', 'crimson1', 'crimson2', 'white', 'crimson3', 'canvas1'], rows: [
    '5.2a', '3.2a2b2a6.4a', '2.a2b2c2ba4.a4ba', '.ab2cd3cba2.abcd2cba', '.ab6ce4abe2c2ea',
    '2.abe2c2e2a3b2abe2a', '3.2abe3abcd2c4a', '4.4a.ab4ca2fa', '4.a2fa2.ab3e3a', '4.a2fa3.4a', '5.2a4.a2fa',
    '11.a2fa', '12.2a',
  ] },
  'woodland/rock-large': { w: 33, h: 22, top: 5, colours: ['outline', 'stone1', 'stone2', 'stone4'], rows: [
    '19.8a', '14.5a8ba', '10.4a5b6c2da', '9.a4b11c2da', '8.ab15c2da', '7.ab5cd10c2da', '6.ab6c2d10cdba',
    '6.ab7c2d9c2da', '5.ab10cd8c2da', '4.ab12cd8cdba', '3.ab14cd7c2da', '2.ab24cdba', '2.ab24c2da',
    '.ab27dba', '.ab28da', '2.29a',
  ] },
  'outpost/pillar/0': { w: 22, h: 61, top: 1, colours: ['outline', 'stone1', 'stone3', 'stone2', 'stone4'], rows: [
    '17.a', '16.aba', '8.2a5.a2ba', '7.a2ba3.a3ba', '6.a4ba.a4ba', '5.a6ba5ba', '4.a13ba', '4.15a',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca',
    '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '4.ac3dc3dc3dca', '3.2ac3dc3dc3dca', '2.abac3dc3dc3dc2a',
    '.abdac3ec3ec3ecaba', '.ab2d13adea', '2.ab14dea', '3.ab12dea', '4.ab11ea', '5.12a',
  ] },
  'outpost/raider-tent': { w: 118, h: 71, top: 1, colours: ['crimson2', 'wood3', 'outline', 'canvas1', 'canvas2', 'shadow', 'canvas3'], rows: [
    '60.2a', '59.b', '58.cb', '57.2cdc', '55.2cdc2d2c', '53.2c3dcde2d2c', '52.c5dcd3e2dc', '50.2c6dcd5ed2c',
    '49.c8dcd6e2dc', '47.2c9dcd8ed2c', '45.2c11dcd9e2d2c', '44.c13dcd11e2dc', '42.2c14dcd13ed2c',
    '41.c16dcd14e2dc', '39.2c17dcd16ed2c', '37.2c19dcd17e2d2c', '36.c21dcd19e2dc', '34.2c22dcd21ed2c',
    '33.c24dcd22e2dc', '31.2c25dcd24ed2c', '29.2c27dcd25e2d2c', '28.c29dcd27e2dc', '26.2c30dcd29ed2c',
    '25.c32dcd30e2dc', '23.2c33dcd32ed2c', '21.2c35dcd33e2d2c', '20.c37dcd35e2dc', '18.2c38dcd37ed2c',
    '17.c40dcd38e2dc', '15.2c41dcd40ed2c', '13.2c43dcd41e2d2c', '12.c45dcd43e2dc', '10.2c46dcd45ed2c',
    '9.c48dcd46e2dc', '7.2c49dcd27ef20ed2c', '5.2c51dcd27e2f20e2d2c', '4.c53dcd27e2f22e2dc',
    '2.2c54dcd26e4f23ed2c', '.c56dcd26e4f24e2dc', '.2ag54dcd26e5f23e2gc', '2.c2ag52dcd25e6f21e2g2c',
    '4.c2ag50dcd25e7f18e2g2c', '6.c2ag48dcd25e7f16e2g2c', '8.c2ag46dcd24e9f13e2g2c',
    '10.c2ag44dcd24e9f11e2g2c', '12.c2ag42dcd24e10f8e2g2c', '14.c2ag40dcd23e11f6e2g2c',
    '16.c2ag38dcd23e12f3e2g2c', '18.c2ag36dcd23e12fe2g2c', '20.c2ag34dcd22e14f2c', '22.c2ag32dcd22e12f2c',
    '24.c2ag30dcd22e10f2c', '26.3ag28dcd21e9f2c', '28.c2ag26dcd21e7f2c', '30.3ag24dcd21e5f2c',
    '32.c2ag22dcd20e4f2c', '34.3ag20dcd20e2f2c', '36.c2ag18dcd18e2g2c', '38.3ag16dcd16e2g2c',
    '40.c2ag14dcd14e2g2c', '42.3ag12dcd12e2g2c', '44.c2ag10dcd10e2g2c', '46.3ag8dcd8e2g2c',
    '48.c2ag6dcd6e2g2c', '50.c2ag4dcd4e2g2c', '52.c2ag2dcd2e2g2c', '54.c2agcd2g2c', '56.c2ad2c', '58.ca',
  ] },
  'outpost/torn-banner': { w: 22, h: 56, top: 1, colours: ['outline', 'wood3', 'crimson2', 'crimson3', 'crimson4'], rows: [
    '5.2a', '4.a2ba', '4.5a', '4.a4c7a', '4.ac3d7c4a', '4.ac10d4ca', '4.ac12dea', '4.ac11dea', '4.ac11dea',
    '3.2ac10dea', '3.2ac9dea', '3.2ac9dea', '3.abac9dca', '3.abac9dea', '3.abac4de4dea', '3.abac3deac2e2dca',
    '3.abac2dea.3ac2ea', '3.abacdea5.3aca', '3.abacea9.a', '3.abaca', '3.a2ba', '3.a2ba', '3.a2ba', '3.a2ba',
    '3.a2ba', '3.a2ba', '2.a3ba', '2.a3ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba',
    '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '2.a2ba', '.a3ba',
    '.a3ba', '.a2ba', '.a2ba', '.a2ba', '.a2ba', '.a2ba', '.a2ba', '.a2ba', '.a2ba', '2.2a',
  ] },
  'outpost/rubble/0': { w: 31, h: 24, top: 11, colours: ['outline', 'stone1', 'stone2', 'stone4'], rows: [
    '19.4a', '11.2a5.a4ba', '10.a2ba3.ab4cb4a', '9.ab2cba2.ab4ca4ba', '9.ab2cda3.ab2dab4cba',
    '3.6a.abda5.4ab4cda', '2.a4baba.2a9.ab4cda', '.ab4cbaba11.ab4cda', '.ab4cdada8.5ab3da',
    '2.ab3dada8.a4b5a', '3.6a9.ab3da', '19.4a',
  ] },
  'outpost/ruin-wall-x/0': { w: 48, h: 58, top: 1, colours: ['outline', 'stone1', 'stone2', 'stone4', 'stone5', 'stone3'], rows: [
    '13.3a', '11.2a3b2a', '9.2a7b2a', '7.2a11b2a', '5.2a15b2a', '3.2a19b', '2.a22b', '.a23b', '.3a22b',
    '.a2c2a20b', '.a4d2a19b7.2a', '.a6c2a18b6.2b2a', '.a6cdc2a18b3.5b2a', '.a6cd3c2a18b.7b2a',
    '.a12d2a26b2a', '.a2cd7cd3c2a26b2a', '.a2cd7cd5c2a26ba', '.a2cd7cd7c2a23b2a', '.a20d2a19b2aea',
    '.a6cd7cd7c2a15b2a3fa', '.a6cd7cd7cdc2a11b2a5fa', '.a6cd7cd7cd3c2a7b2afe5fa', '.a28d2a3b2a9ea',
    '.a2cd7cd7cd7cd3c3afe7fefa', '.a2cd7cd7cd7cd4ca2fe7fefa', '.a2cd7cd7cd7cd4ca2fe7fefa', '.a31da12ea',
    '.a6cd7cd7cd7cda6fe5fa', '.a6cd7cd7cd7cda6fe5fa', '.a6cd7cd7cd7cda6fe5fa', '.a31da12ea',
    '.a2cd7cd7cd7cd4ca2fe7fefa', '.a2cd7cd7cd7cd4ca2fe7fefa', '.a2cd7cd7cd7cd4ca2fe7fefa', '.a31da12ea',
    '.a6cd7cd7cd7cda6fe5fa', '.a6cd7cd7cd7cda6fe5fa', '.a6cd7cd7cd7cda6fe5fa', '.a31da12ea',
    '.a3d7cd7cd7cd4ca2fe7fefa', '2.2a2d6cd7cd7cd4ca2fe7fefa', '4.2a2d4cd7cd7cd4ca2fe7fefa', '6.2a25da12ea',
    '8.2a2d4cd7cd7cda6fe5fa', '10.2a2d2cd7cd7cda6fe5fa', '12.2a3d7cd7cda6fe5fa', '14.2a17da12ea',
    '16.2a3d7cd4ca2fe7fefa', '18.2a2d6cd4ca2fe7feda', '20.2a2d4cd4ca2fe6f2da', '22.2a9da7e2d2a',
    '24.2a2d4cda5f2d2a', '26.2a2d2cda3f2d2a', '28.2a3daf2d2a', '30.2adad2a', '32.3a',
  ] },
  'outpost/barrel': { w: 19, h: 28, top: 1, colours: ['outline', 'wood2', 'wood3', 'wood1', 'steel3'], rows: [
    '9.a', '4.5ab5a', '3.a5bc5ba', '2.ab11cba', '.ab13cba', '.ab14ca', '.2ab12c2a', '.adab10caca',
    '.adc5ab5a2ca', '.a7ea7ea', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca',
    '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.a15ea',
    '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca', '.adc2bc2bc2bc2b2ca',
    '2.ad2bc2bc2bc2bca', '3.ad10ca', '4.5ad5a', '9.a',
  ] },
  'mountain/pine-snow/0': { w: 41, h: 77, top: 1, colours: ['outline', 'snow1', 'leaf1', 'leaf2', 'snow2', 'wood2', 'wood3', 'wood4'], rows: [
    '20.a', '19.aba', '19.aba', '18.abcba', '17.a2bc2ba', '17.ab3cba', '16.ab4cdba', '15.a2b4cd2ba',
    '15.ab5c2dba', '14.ab6c3dba', '13.a2b6c3d2ba', '13.ab7c4dba', '12.ab8c5dba', '11.a2b13e2ba', '12.17a',
    '15.ab5c2dba', '14.a2b5c2d2ba', '14.ab6c3dba', '13.ab7c4dba', '13.ab7c4dba', '12.ab8c5dba',
    '11.a2b8c5d2ba', '11.ab9c6dba', '10.ab10c7dba', '9.a2b10c7d2ba', '9.ab11c8dba', '8.ab12c9dba',
    '7.a2b21e2ba', '8.25a', '13.a2b6c3d2ba', '13.ab7c4dba', '12.ab8c5dba', '11.a2b8c5d2ba', '11.ab9c6dba',
    '10.ab10c7dba', '9.a2b10c7d2ba', '9.ab11c8dba', '8.ab12c9dba', '8.ab12c9dba', '7.ab13c10dba',
    '6.a2b13c10d2ba', '6.ab14c11dba', '5.ab15c12dba', '4.a2b27e2ba', '5.31a', '12.ab8c5dba', '11.ab9c6dba',
    '10.a2b9c6d2ba', '10.ab10c7dba', '9.ab11c8dba', '8.a2b11c8d2ba', '8.ab12c9dba', '7.ab13c10dba',
    '6.a2b13c10d2ba', '6.ab14c11dba', '5.ab15c12dba', '5.ab15c12dba', '4.ab16c13dba', '3.a2b16c13d2ba',
    '3.ab17c14dba', '2.ab18c15dba', '.a2b33e2ba', '2.37a', '17.afghgha', '17.afghgha', '17.afghgha',
    '17.afghgha', '17.afghgha', '17.afghgha', '17.afghgha', '17.afghgha', '17.afghgha', '17.afghgha',
    '17.af4ha', '18.5a',
  ] },
  'mountain/spire/0': { w: 36, h: 55, top: 1, colours: ['outline', 'snow1', 'stone2', 'stone1', 'stone3', 'stone4'], rows: [
    '14.a', '13.aba', '12.a3ba', '12.abc2ba', '12.ad2c2ba', '12.ad3cba', '11.ab5cba', '11.ab5c2ba',
    '11.ad6c2ba', '11.ad6ce2ba', '10.ab7c2eba', '10.ab7c3eba', '10.ad7c3eba', '10.ad7c4ea', '10.ad7c4eba',
    '9.ab5cf2c4eba', '9.ab5cf2c5ea', '9.ad5cf2c5eba', '9.ad6cfc5eba', '8.ab7cfc6ea', '8.ab7cfc6eba',
    '8.ad7cfc6eba', '8.ad7cfc7ea', '7.ab9cf7eba', '7.ab9cf7eba', '7.ad9cf8ea', '7.ad9cf8eba', '6.ab10cf8eba',
    '6.ab11cf8ea', '6.ad11cf8ea', '6.ad11cf8eba', '6.ad11cf8eba', '5.ab12cf9ea', '5.ab12cef8ea',
    '5.ad12cef8eba', '5.ad12cef8eda', '4.ad13c11ea', '4.ad13c11ea', '4.ad13c11eda', '4.ad13c11eda',
    '4.ad13c12ea', '3.ad14c12ea', '3.ad14c12eda', '3.ad14c12eda', '3.ad14c13ea', '2.ad15c13ea',
    '2.ad15c13eda', '2.ad15c13eda', '2.ad15c14ea', '2.ad15c14ea', '.ad16c14eda', '.ad16f14eda', '2.32a',
  ] },
  'mountain/crystal': { w: 25, h: 29, top: 1, colours: ['outline', 'water1', 'violet1', 'violet2'], rows: [
    '13.2a', '12.a2ba', '11.ab2cda', '11.ab2cda', '10.ab3c2da', '9.ab4c3da', '9.ab4c3da', '8.ab5c4da',
    '5.2a.ab5c4da', '4.a2b2ab5c4da', '3.ab2cdab5c4da', '2.ab3cdab5c4da', '2.ab3cdab5c4d2a',
    '.ab4cdab5c3da2ba', '.ab4cdab5c2dab2cda', '.ab4cdab5cdab3cda', '.ab4cdab5cdab3c2da',
    '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da',
    '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da', '.ab4cdab5cdab3c2da', '.ab5dab6dab5da',
    '2.21a',
  ] },
  'mountain/bones': { w: 21, h: 22, top: 11, colours: ['outline', 'white', 'canvas1', 'canvas3', 'canvas2'], rows: [
    '3.4a', '2.a4ba', '.ab4cba2.a', '.ab4cda.ae2a3.2a', '.abcacada2.a2e3a2ca', '.ab4cda2.2a2eac2a',
    '2.ab3da.2a2ca2ea', '3.4a.a2c5aea', '9.2a5.aea', '17.a',
  ] },
};
