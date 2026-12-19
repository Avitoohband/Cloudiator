// The single colorful-fantasy palette shared by every generated sprite, tile, effect and icon.
// Matches approved reference A: warm sand, lush greens, teal and crimson cloth, stone, wood and steel.
// Generators may only paint these colors (tests reject anything else), keeping one consistent look.
function ramp(prefix, values) {
  return Object.fromEntries(values.split(' ').map((hex, i) => [prefix + (i + 1), '#' + hex]));
}

export const PALETTE = {
  outline: '#1a1423',
  shadow: '#2e2433',

  white: '#ffffff',
  gray1: '#d4d4d8',
  gray2: '#a1a1aa',
  gray3: '#71717a',
  gray4: '#4b4b55',

  skin1: '#f6d2a8',
  skin2: '#e0a273',
  skin3: '#b56f45',
  skin4: '#7a432a',
  dskin1: '#a8673f',
  dskin2: '#7f4529',
  dskin3: '#55291a',

  steel1: '#eef4f7',
  steel2: '#bccad3',
  steel3: '#8394a1',
  steel4: '#4f5d69',

  wood1: '#d8995a',
  wood2: '#a8693a',
  wood3: '#744424',
  wood4: '#472813',

  leather1: '#c47d3e',
  leather2: '#93552a',
  leather3: '#5f3519',

  gold1: '#ffe48f',
  gold2: '#f2b43d',
  gold3: '#b67b1d',

  teal1: '#6fd8cf',
  teal2: '#22a39d',
  teal3: '#16716f',
  teal4: '#0d4747',

  crimson1: '#ef6450',
  crimson2: '#bd3429',
  crimson3: '#81201c',
  crimson4: '#4e1313',

  sand1: '#f5dba4',
  sand2: '#e6bd78',
  sand3: '#cc9d58',
  sand4: '#a27a41',

  grass1: '#a6d86f',
  grass2: '#76b44c',
  grass3: '#4e8d3b',
  grass4: '#30632f',

  leaf1: '#3f7d3a',
  leaf2: '#2a5a2e',
  leaf3: '#1c3f24',

  stone1: '#dcd5c8',
  stone2: '#b0a89b',
  stone3: '#837c71',
  stone4: '#59534c',
  stone5: '#3a3531',

  water1: '#8edcf4',
  water2: '#44a6dc',
  water3: '#226fab',

  fire1: '#fff4b5',
  fire2: '#ffcb42',
  fire3: '#ff8b21',
  fire4: '#d9471c',

  snow1: '#f5f8fc',
  snow2: '#d2dce9',
  snow3: '#9eadc1',

  canvas1: '#f4e8cb',
  canvas2: '#dcc9a2',
  canvas3: '#b5a07a',

  fur1: '#a8a39c',
  fur2: '#78726b',
  fur3: '#4f4a45',

  troll1: '#a3b56f',
  troll2: '#768a4c',
  troll3: '#4f6234',

  sky1: '#9fd6f2',
  violet1: '#9b7ee0',
  violet2: '#6a4fb8',

  // Dye hall at dusk. Deep blue arches, sunset and the inner folds of the banners.
  dusk1: '#171f3d', dusk2: '#202947', dusk3: '#243253', dusk4: '#2b4267', dusk5: '#374f73',
  dusk6: '#496187', dusk7: '#667a9c', dusk8: '#7b90ab', dusk9: '#a29cab', dusk10: '#cbad9e',
  hall1: '#10172b', hall2: '#151c33', hall3: '#1b2037', hall4: '#292d4a',
  hall5: '#343851', hall6: '#434261', hall7: '#564352', hall8: '#75525a',
  pennant1: '#8c3441', pennant2: '#702339', pennant3: '#531f38',

  // Camp menu enamel, parchment, glass and gilt. Kept bright against the night-blue rail.
  menuInk: '#100e20', menuShade: '#39283a', menuWhite: '#fffcea',
  menuWood1: '#d78b43', menuWood2: '#a05c32', menuWood3: '#72402b',
  menuGold1: '#fff195', menuGold2: '#ffcf54', menuGold3: '#f2aa3b',
  menuRed1: '#ff6852', menuRed2: '#cf363d', menuRed3: '#842444',
  menuPaper1: '#ffe8ad', menuPaper2: '#ebb875',
  menuBlue1: '#c5ebff', menuBlue2: '#86bbdc', menuBlue3: '#5378a0', menuBlue4: '#2f4869',
  menuViolet1: '#dda0ff', menuViolet2: '#9e59f7', menuViolet3: '#6036a6',
  menuMint1: '#8bf6d0', menuMint2: '#37c598', menuMint3: '#1c7565',

  // Schedule D. Fixed steps between the source inks and their lit or shaded
  // counterparts. Keep the fire and water reflections separate from the edge shade.
  ...ramp('cardEmber', '421315 481615 501915 581d15 602115 682516 702917 772f1a 80341d 8a3a20 954224 a04a28'),
  ...ramp('cardForge', '661e1c 721f1d 74291f 812c21 8c341f 942c27 9d381f a12e28 ae3625 b74024 c5431c cc4e24 dd5a27 de5e4d eb8022'),
  ...ramp('cardKiln', '7c211b 87261c 8e2b1d 942f1e 9a341f 9f3921 a43e24 aa4326 b04828 b74e2b c0562e c95d32'),
  ...ramp('cardCamp', '1f1c29 272231 451c32 453136 53363a 614146 6d3a37 752d3b 846969 987a7e a38180'),
  ...ramp('cardHearth', '364b6d 394866 404760 484859 514b57 594e56 625258 6b5558 745957 7f5d56 896056 946556 9f6b58'),
  ...ramp('cardBrick', '3d2419 523823 5e3825 683e24 574038 694841 744f46 815345 885c4e 95624f 99746c'),
  ...ramp('cardGold', '805923 8f6322 9c6b21 a97421 c08222 c69538 daa63b edd487 e4d9a4'),
  ...ramp('cardSand', '765b3e 82643d 876b45 8e6b3c 98723e 9a784a a6814e ae8041 ae8750 b68c52 c49355'),
  ...ramp('cardLinen', '866f53 8f7248 957d5a 9d845c a48f72 a88d60 b69666 be9d69 c8a56c d3ae71 deb775 c8b28e d3be96 e9dec3'),
  ...ramp('cardMoss', '25502d 366a36 3c7538 507c3e 578641 5f9143 69a047 6a7c48 869c61 92a866'),
  ...ramp('cardGrove', '112d3b 173840 284341 1e4445 2a4c44 375d4d 4b6d5c'),
  ...ramp('cardWater', '0e3d41 164d52 18595d 1c6466 1f7b7b 208887 209793 5aafab 68cac2'),
  ...ramp('cardPool', '0f4647 11494b 144d4f 175153 1a5658 1e5b5e 216063 246568 286b6e 2b7074 2e7579 317a7f 357f84'),
  ...ramp('cardRidge', '263a5d 1a4269 194c77 1c5483 1d5c90 1f6298 2169a1 3d96c8'),
  ...ramp('cardSky', '3f5b7d 416284 4c708b 648597 72a0bd 80adc8 85b4cf 8dbed9 92c5e1 76bcd5 82cae2 adcfe4'),
  ...ramp('cardEcho', '202737 222c3c 253141 293847 2c3e4d 304552 334c5a 365260 395967 3d606e 416975'),
  ...ramp('cardCavern', '2b313d 313741 374353 3a4e60 3f5567 445b6d 466471 516976 5c7380 61808d 668b98'),
  ...ramp('cardIron', '485462 546275 5a6b7d 617689 6e7c8b 748394 7b8d9b 8d8e99 a8afb9 b2bac4 b8c2cd cacdd4 e0e4e9'),
  ...ramp('cardViolet', '423777 4b3d89 56479a 624fac 645db1 6a6ebb 8673c7 9279d5 8790d5'),
  ...ramp('cardMauve', '66657b 6d6b83 747189'),
  ...ramp('cardStone', '322f2f 433e43 665c5f 716964 918c85 9b958d a49e93 b5b1aa c0baaf c5c0b6 cec8bc'),
};

/** @param {string} hex */
export function hexToRgba(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 255];
}

/** @param {keyof typeof PALETTE | string} name */
export function color(name) {
  const hex = PALETTE[name];
  if (!hex) throw new Error(`Unknown palette color: ${name}`);
  return hex;
}
