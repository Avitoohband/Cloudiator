// The single colorful-fantasy palette shared by every generated sprite, tile, effect and icon.
// Matches approved reference A: warm sand, lush greens, teal and crimson cloth, stone, wood and steel.
// Generators may only paint these colors (tests reject anything else), keeping one consistent look.
function ramp(prefix, values) {
  return Object.fromEntries(values.split(' ').map((hex, i) => [prefix + (i + 1), '#' + hex]));
}

// Every colour before the Meadow camp (2.0.4), in its original order.
const PRE_MEADOW = {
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

// Meadow camp (2.0.4): every distinct 6-digit hex fill literal (lower case, sorted) in the five preview files ported
// from Codex's approved Meadow preview, 20 Dec 2026 (`.superpowers/design/camp-meadow/` furnishings.js,
// environment.js, buildings.js, arena.js and meadow.js), plus the 12 of the world.js gate sprite: 548 in all. Collected
// once by a scratch script; the 8-digit (translucent) literals are not listed, they blend and snap to the palette.
export const MEADOW_COLOURS = [
  '#114351', '#132c36', '#166774', '#173738', '#184a3c', '#193339', '#193f42', '#194641', '#197073', '#1b3540',
  '#1b4146', '#1b414b', '#1c5948', '#1e353d', '#21414b', '#214953', '#214c3b', '#226140', '#233c47', '#252e3d',
  '#265251', '#265461', '#284936', '#286568', '#286c50', '#292332', '#29645e', '#2b5962', '#2b766e', '#2d6665',
  '#2daba0', '#2e9094', '#303241', '#313547', '#316555', '#324345', '#328253', '#32827b', '#345748', '#37202a',
  '#382031', '#392233', '#397b44', '#3a8080', '#3e2e34', '#3f8954', '#402933', '#408879', '#413854', '#41af8f',
  '#422431', '#42443b', '#42465a', '#42465c', '#433451', '#45243f', '#456344', '#46854b', '#482631', '#482c40',
  '#486a71', '#487640', '#488443', '#492431', '#49282a', '#492f34', '#4a3338', '#4a8057', '#4b2d2a', '#4b6a28',
  '#4c2830', '#4d3440', '#4e2c39', '#4e3037', '#4e332b', '#50bcb8', '#511e36', '#513d45', '#522b35', '#52ac8d',
  '#553134', '#555673', '#567034', '#572d2a', '#573036', '#582532', '#58333b', '#584960', '#59b697', '#5e7734',
  '#5f2e31', '#5f7a40', '#603342', '#60352a', '#60b4a1', '#613334', '#613a37', '#613f3c', '#619342', '#62505a',
  '#626579', '#643045', '#652d30', '#654144', '#65995a', '#663536', '#663728', '#663e3e', '#66833b', '#66ad5b',
  '#66dbf3', '#683743', '#683c36', '#684338', '#68a755', '#68b19b', '#694137', '#6a3842', '#6a4243', '#6b7896',
  '#6c382b', '#6c3d3b', '#6c8d3f', '#6d3d3b', '#6dd3c5', '#6e4543', '#6f382d', '#702334', '#702337', '#703143',
  '#704035', '#70973f', '#70ccab', '#724d49', '#729543', '#732639', '#733335', '#733b35', '#73422e', '#73433d',
  '#74504b', '#754b3d', '#75904f', '#76432d', '#765043', '#765878', '#772434', '#773533', '#77392b', '#77432c',
  '#774438', '#793741', '#794640', '#795349', '#7b3038', '#7c2a2b', '#7cded6', '#7e472c', '#80627a', '#812635',
  '#814832', '#815038', '#82412a', '#835450', '#844037', '#84534c', '#855048', '#85554b', '#859938', '#863d26',
  '#86634b', '#885041', '#894e32', '#895035', '#895853', '#8b2b33', '#8b4b30', '#8b6355', '#8b6456', '#8bd09a',
  '#8c3a38', '#8c5834', '#8cb348', '#8cbd47', '#8eaa58', '#8f4e3b', '#905d3b', '#90a3af', '#91312b', '#923958',
  '#925746', '#93be52', '#93bf3d', '#944232', '#945029', '#945433', '#945833', '#946455', '#95584a', '#956750',
  '#965849', '#965e47', '#97522f', '#97b955', '#985c4c', '#98604e', '#98d7b0', '#995330', '#99665a', '#9b3239',
  '#9b542e', '#9c5b36', '#9cb0b4', '#9ccc5e', '#9d4c3d', '#9d5c2c', '#9d6134', '#9f5536', '#9f6954', '#a04438',
  '#a0644f', '#a12f40', '#a16a52', '#a17f59', '#a26336', '#a2a858', '#a34339', '#a35f49', '#a42f2e', '#a43849',
  '#a4af45', '#a66642', '#a66d52', '#a7362f', '#a76042', '#a8633f', '#a87959', '#aa3f32', '#aa6429', '#aa683b',
  '#ab7259', '#ac7258', '#ac7356', '#ac7852', '#ad592a', '#ad7252', '#ae8064', '#aece55', '#aece66', '#af8559',
  '#af8970', '#afb361', '#b07342', '#b2be54', '#b33039', '#b3b8ba', '#b46c3c', '#b5332c', '#b5694a', '#b77645',
  '#b87943', '#b93034', '#bb3935', '#bb7753', '#bb8362', '#bc772a', '#bd8060', '#bd819a', '#be8860', '#bf7942',
  '#bf8050', '#bf8198', '#bf8b68', '#bfd559', '#c08962', '#c08b49', '#c18144', '#c1885d', '#c19e5f', '#c28a63',
  '#c2a564', '#c33836', '#c34b60', '#c38658', '#c58b4d', '#c5ac62', '#c65b36', '#c66041', '#c67e35', '#c78647',
  '#c7874a', '#c7893b', '#c88a60', '#c89a70', '#c981fc', '#c9854a', '#c9874d', '#c99262', '#c99560', '#c9d156',
  '#ca542d', '#cab573', '#cb8846', '#ccdb75', '#cde5d7', '#ce8c50', '#ce8f57', '#ce9060', '#ce9464', '#ce946c',
  '#cea678', '#cf4423', '#cf4932', '#cf8c4d', '#d28a33', '#d35c38', '#d49967', '#d49b63', '#d4a370', '#d59852',
  '#d5e986', '#d69f70', '#d79657', '#d7a164', '#d85237', '#d89b68', '#d89d58', '#d89e72', '#d8ac6e', '#d8b088',
  '#d8ce58', '#d94834', '#d99662', '#d99b5d', '#d9f6d1', '#da845d', '#da9b5d', '#daa05e', '#daa077', '#db9c58',
  '#dc995f', '#dca05e', '#dda455', '#ddb982', '#dea676', '#df5075', '#df8b38', '#dfa159', '#dfa66a', '#dfaa6e',
  '#e05339', '#e0a979', '#e1b077', '#e1b27a', '#e1b471', '#e1bd8d', '#e2a658', '#e2aa6e', '#e2ab70', '#e2ae79',
  '#e2c288', '#e35137', '#e39955', '#e3ab55', '#e3af73', '#e3bd88', '#e44235', '#e47c41', '#e4c38c', '#e6b074',
  '#e7b47e', '#e7df64', '#e87779', '#e8ab74', '#e8e580', '#e9792d', '#e99431', '#e9ac58', '#e9ba80', '#e9fff3',
  '#ea5b3e', '#eab477', '#eab577', '#eab87c', '#eac591', '#eb5b27', '#eb9733', '#ec6841', '#ec952d', '#ecae5d',
  '#ed6743', '#edaa46', '#edb460', '#edbd7d', '#edbf80', '#edc28b', '#edc998', '#eec182', '#eeed60', '#efac45',
  '#efbd56', '#efbf79', '#efbf80', '#efc182', '#efffd7', '#f0ab43', '#f0b67b', '#f1773b', '#f1a945', '#f1c881',
  '#f1cb91', '#f2793e', '#f27b41', '#f2b678', '#f2b734', '#f2c687', '#f2d4a2', '#f3bd84', '#f3be85', '#f3c989',
  '#f47745', '#f4b85b', '#f4c18a', '#f4c47c', '#f4ca8e', '#f4cf8a', '#f5a366', '#f5ab76', '#f5bf69', '#f5cf93',
  '#f5d19b', '#f6be51', '#f6c37f', '#f6cc93', '#f77e48', '#f79e31', '#f79f34', '#f7be4c', '#f7d28d', '#f88361',
  '#f8ba56', '#f8be79', '#f8c76d', '#f8cf89', '#f8cf8d', '#f9cf86', '#f9cf87', '#f9d094', '#f9e888', '#fa6f39',
  '#fa6f85', '#fa9a45', '#fa9a8c', '#faac5d', '#fad28d', '#fada94', '#fbd499', '#fbd793', '#fbe3b0', '#fc9f49',
  '#fce3a7', '#fe8c4c', '#fed894', '#ff7524', '#ff7625', '#ff7673', '#ff9062', '#ff983b', '#ffa859', '#ffad42',
  '#ffae29', '#ffba34', '#ffc05d', '#ffc35f', '#ffc371', '#ffc7b4', '#ffc84d', '#ffc95a', '#ffcc7f', '#ffd185',
  '#ffd18c', '#ffd27d', '#ffd663', '#ffd673', '#ffd884', '#ffd890', '#ffd998', '#ffda8e', '#ffda98', '#ffdb80',
  '#ffdb98', '#ffdc87', '#ffdc8b', '#ffdc8d', '#ffdc98', '#ffdd88', '#ffde84', '#ffdf4d', '#ffdf61', '#ffdf99',
  '#ffdfa7', '#ffe07c', '#ffe092', '#ffe18a', '#ffe195', '#ffe1a0', '#ffe1a5', '#ffe1a6', '#ffe295', '#ffe29d',
  '#ffe399', '#ffe3a5', '#ffe687', '#ffe696', '#ffe6a3', '#ffe6ab', '#ffe7a0', '#ffe7a7', '#ffe893', '#ffeab5',
  '#ffeb79', '#ffeb91', '#ffeca9', '#ffeda4', '#ffedb4', '#ffedba', '#ffef92', '#fff0a6', '#fff0b1', '#fff0cd',
  '#fff1ae', '#fff1d3', '#fff2bf', '#fff2c5', '#fff2cf', '#fff3cd', '#fff495', '#fff4b2', '#fff5a2', '#fff5c0',
  '#fff7b0', '#fff8db', '#fff9ca', '#fffbc1', '#fffc95', '#ffffae', '#ffffd0', '#ffffd6',
];

// Each Meadow colour joins the palette as `m-<hex>` after every existing name, unless the palette already holds that hex.
// Existing names and their order are unchanged. A generator that snaps to the nearest palette colour and must keep its
// art (the schedule cards) leaves the `m-` names out.
const held = new Set(Object.values(PRE_MEADOW).map(hex => hex.toLowerCase()));
export const PALETTE = {
  ...PRE_MEADOW,
  ...Object.fromEntries(MEADOW_COLOURS.filter(hex => !held.has(hex)).map(hex => [`m-${hex.slice(1)}`, hex])),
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
