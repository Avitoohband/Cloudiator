// The approved 15 December camp menu drawings, with a one-pixel ink outline.
// Keep each glyph's leading dots and short lines. They position the art within its tile.
import { PixelCanvas } from '../tools/canvas.mjs';

const ink = {
  x: 'menuInk', d: 'menuShade', b: 'menuWood3', c: 'menuWood2', h: 'menuWood1',
  o: 'menuGold3', g: 'menuGold2', y: 'menuGold1', w: 'menuWhite',
  r: 'menuRed1', R: 'menuRed2', v: 'menuRed3', f: 'menuPaper1', e: 'menuPaper2',
  l: 'menuBlue1', a: 'menuBlue2', s: 'menuBlue3', u: 'menuBlue4',
  p: 'menuViolet1', P: 'menuViolet2', V: 'menuViolet3',
  m: 'menuMint1', t: 'menuMint2', T: 'menuMint3',
};

const marks = {
  gladiator: `
    .....rrrrrr
    ...rRgrrRRRR
    ..rrRvRRRRRRv
    .rRv...vvRRRv
    .Rv..yyyy..vv
    .....yggo
    ...ggyggggo
    ..gyygggggoo
    .oyggoggggooh
    .yyyyyyyggggo
    .oooxxxyxxxoh
    .oogxxxyxxxoh
    .oogg..o..ooh
    .hogg....oooh
    ..hog....ooh
    ...ho....oh
  `,
  schedule: `
    ....lw....lw
    .rrrlsrrrrlsrr
    .rRrusRRRRusRRv
    .rRRRRRRRRRRRRv
    .rRRRRRRRRRRRRv
    .wwwwwwwwwwwwfu
    .wlllllllllllfs
    .wlsslsslssllfs
    .wlsslsslssllfs
    .wlllllllllllfs
    .wlsslRRlssllfs
    .wlsslRRlssllfs
    .wlllllllllllfs
    .faaaaaaaaaaaas
    ..ssssssssssss
  `,
  // 2.0.9: the Activities menu's camp signpost (two plank arrows on a post), from the approved mockup.
  activities: `
    .....yo
    hhhhhhhhhhh
    hwhhhhhhhhhh
    hhcccccccccch
    ccccccccccbb
    bbbbbbbbbbb
    .....go
    ..rrrrrrrrrrr
    .rRwRRRRRRRRv
    rRRRRRRRRRRRv
    .vRRRRRRRRRRv
    ..vvvvvvvvvvv
    .....go
    ...mmtgotT
    ..mtttttttT
`,
  inventory: `
    ......eeee
    .....ch..hc
    ...eeeeeeeee
    ..ehhhhhhhhhc
    ..hgoodddgobh
    ..hogohhhgohc
    ..chhhhhhhhcb
    .ehccccgccccbh
    .hhbbbygobbbchc
    .hcbhhbgchhbbcc
    .hceeeeehhhcbcc
    .hchhggggoocbcc
    .cchcccccccbcbb
    .bbhchhhhhcbcbb
    ..bbcccccccbb
    ...bbbbbbbbb
  `,
  shop: `
    ......yyyy
    ......eghh
    .....wwwwla
    .....aaaass
    ......w..a
    .....wl..la
    ....wl....la
    ...wl...PppaV
    ..wlpppppPPPas
    ..wwpPPPPwPPas
    ..wlpPPPwwwPas
    ..llPPVVPwPVas
    ...aPPVVVVVas
    ...slppPPVlas
    .....allllas
    ......ssss
  `,
  market: `
    .....eh..he
    ....eheghehh
    .....chhhhc
    ......bbbb
    .....yggggo
    ....hchhchhhc
    ...ehhhhchhhhc
    ..ehhehhhhcccc
    .hehhhhhcyyygoc
    .hhcchccyggooog
    .hhccccygohgbog
    .hcccccygohgbog
    .chcccbogohgbog
    ..cbbbbbogoogoh
    ....bbbbboggoh
    ..........hhh
  `,
  arena: `
    wll..........llw
    lwla........alwl
    llwla......alwll
    .alwla....alwla
    ..alwla..alwla
    ...alwlaxlwla
    ....alwlawla
    .....xalwla
    .yo..alxlwla..gy
    .oghals.xlwlahgo
    ..ohhs...xlhhgo
    ...ygo....ogy
    ..hoogo..ogohh
    .ch..ho..oh..hc
    go............og
    oo............oo
  `,
  tournaments: `
    ...yyyyyyyyyy
    ...ygogggggoo
    ggggygggggoohggg
    y..oyggygggoh..g
    y..oygyyyggoh..o
    .y.oyggyggooh.o
    .ggoygggggoohgo
    ...ooyggggooh
    ....ooyggooh
    .....ooggoh
    .......og
    ......ygoo
    .......og
    .....yggogo
    ...heeeeeeehc
    ...bbbygggbbb
  `,
  results: `
    ..fffffffffff
    .fywwwwwwwwfyh
    .yyffffffffehh
    .ehfffffffefch
    ...ffbbbffeh
    ...fffffffeh
    ...ffbbbbfeh
    ...fffffffeh
    ...ffbbfffrrv
    ...ffffffrgRRv
    ...ffffefrrRRv
    ..eeeeeheRvvv
    .ffhhhhheR.Rv
    .fheeeehe..Rv
    ..ehhhhh
  `,
  gladiators: `
    .........bbbb
    ........behhcb
    ...hhc..feeeee
    ..hcccb.efefec
    .ebbbbc.ececec
    .effffecceeec
    .ffefef..ehe
    .efecef.mlettt
    ..feee.mtttttTT
    ...eh..tTTTTTTT
    .laefaaluuuuuuu
    llaaaaasu
    laaaaaassu
    assaaasssu
    ussssssssu
  `,
  home: `
    .......y...ge
    ......yro..hb
    .....yrRRo.hb
    ....yrRRRRoeb
    ...yrRRrRRRoh
    ..yrRRygoRRRo
    .yrRvyfffoRRRo
    yrRvyfffffoRRRo
    oRryyyyfyyyyrRRo
    ..hfffeeeeefhb
    ..hfllhbbhaahb
    ..hfashcchashb
    ..hfffhchheehb
    ..hfffhcgheehb
    ..cccccbbccccb
    .bbbbheeehbbbbb
  `,
  settings: `
    ......wlls
    ..l...wlas...a
    .lwl.wwllsa.lla
    .alwwlaaallllaa
    ..awlaassslaaa
    ...wlas..usaas
    wwwlas....usalla
    llllas....usaaas
    aalaas....usaaas
    sssaasu..usaaass
    ...slaasssaaau
    ..lawlaaaaaaas
    .lllaaalllaaasu
    .aaa.ssaass.ass
    ..s...aaas...u
    ......sssu
  `,
};

function symbol(pixels) {
  const rows = pixels.trim().split('\n').map(line => line.trim());
  const width = Math.max(...rows.map(row => row.length));
  if (width > 16 || rows.length > 16) throw new Error('Menu icon exceeds its cell');
  const canvas = new PixelCanvas(18, 18);
  const x0 = Math.floor((18 - width) / 2);
  const y0 = Math.floor((18 - rows.length) / 2);
  const mask = canvas.mask();
  rows.forEach((row, y) => [...row].forEach((letter, x) => {
    if (letter === '.') return;
    if (!ink[letter]) throw new Error(`Unknown menu ink ${letter}`);
    mask.add(x + x0, y + y0);
  }));
  return canvas.stamp(mask, (x, y) => ink[rows[y - y0][x - x0]], ink.x);
}

export function renderMenuIcons() {
  const icons = Object.fromEntries(Object.keys(marks).map(id => [id, `menu-${id}`]));
  const frames = Object.entries(marks).map(([id, pixels]) => ({
    name: icons[id], canvas: symbol(pixels), anchorX: 9, anchorY: 9,
  }));
  return { frames, art: { atlas: 'icons', icons } };
}
