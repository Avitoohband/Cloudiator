// Avi's 15 December collection art, in native 64 px rig coordinates. The
// theme colors belong to the skin. Only the gloves share the steel ramp.
import { PixelCanvas } from '../tools/canvas.mjs';
import { placement, placeArt } from './gear-hands.mjs';

const collections = {
  Firebird: {
    ramp: 'fire1 fire2 fire3 fire4 crimson2 crimson4 crimson1 crimson3',
    sword: 'Sunflare', axe: 'Firewing', spear: 'Phoenix Pike', bow: 'Ember Arc',
  },
  Frostglass: {
    ramp: 'snow1 water1 water2 water3 teal4 shadow snow2 snow3',
    sword: 'Ice Shard', axe: 'Frostbite', spear: 'Prism Lance', bow: 'Northlight',
  },
  Wildthorn: {
    ramp: 'fire1 grass1 grass2 grass3 leaf2 leaf3 teal1 teal3',
    sword: 'Briar Blade', axe: 'Oakheart', spear: 'Thornspire', bow: 'Ivy Arc',
  },
};

// Rest angles follow the center line of each painted design.
const designs = {
  sword: { paint: paintSword, rest: 212, hands: 1 },
  axe: { paint: paintAxe, rest: 214, hands: 1 },
  spear: { paint: paintSpear, rest: 205, hands: 2 },
  bow: { paint: paintBow, rest: 180, hands: 2 },
};

export const WEAPON_SKINS = Object.fromEntries(Object.entries(collections).flatMap(([theme, collection]) =>
  Object.entries(designs).map(([kind, { hands }]) => {
    const id = `${theme.toLowerCase()}-${kind}`;
    const layer = `skin-${id}`;
    return [id, { name: collection[kind], theme, kind, hands, layer, icon: layer }];
  })));

function brush(canvas, theme) {
  const colors = {
    H: 'white', y: 'gold1', g: 'gold2', n: 'gold3', q: 'violet1', v: 'violet2',
    1: 'steel1', 2: 'steel2', 3: 'steel3', 4: 'steel4',
  };
  collections[theme].ramp.split(' ').forEach((ink, i) => { colors['labcdefh'[i]] = ink; });
  function stamp(x, y, ...rows) {
    rows.forEach((row, j) => [...row].forEach((key, i) => {
      if (key !== '.') canvas.set(x + i, y + j, colors[key]);
    }));
  }
  function shape(key, ...points) {
    canvas.paint(canvas.mask().polygon(points), colors[key]);
  }
  function stroke(key, size, ...points) {
    canvas.paint(canvas.mask().curve(points, size), colors[key]);
  }
  function star(x, y) { stamp(x - 1, y - 1, '.a', 'aHa', '.a'); }
  return { stamp, shape, stroke, star };
}

function paintSword(p, theme) {
  const { stamp, shape, stroke, star } = p;
  stroke('e', 3, [24, 38], [31, 50]);
  stroke('b', 1, [24, 38], [31, 50]);
  stamp(29, 47, '.yn', 'yagn', 'ngdn', '.ne');
  if (theme === 'Firebird') {
    // A gold edge sweeps through the curved tail of a firebird.
    shape('d', [8, 9], [14, 18], [18, 21], [18, 24], [22, 27], [21, 28], [26, 33], [26, 39], [23, 41], [13, 31], [10, 23]);
    shape('c', [8, 10], [11, 15], [13, 21], [18, 24], [16, 20], [21, 25], [24, 33], [21, 31], [25, 37], [23, 39], [13, 28]);
    shape('b', [9, 13], [14, 23], [17, 25], [20, 30], [18, 24], [23, 30], [24, 35], [21, 32], [24, 38], [19, 35], [12, 25]);
    shape('a', [9, 15], [13, 23], [20, 32], [19, 28], [24, 38], [21, 36], [13, 28]);
    stroke('l', 1, [8, 11], [10, 20], [12, 25], [16, 31], [23, 38]);
    stroke('a', 1, [10, 19], [12, 24], [16, 30], [23, 37]);
    stamp(12, 12, 'b', 'c..b', '...b', '...c');
    stamp(9, 27, 'a', 'b', '..c');
    stamp(15, 32,
      '..............y', '.............yg', '............ygc', '............gbc', '..........ayycn',
      '.........lygcn', '.........ygc', 'y.....ylygcn', 'bya..ygacdn', '.cgyynlbdn', '..cbbccgn', '...nddd');
    stamp(22, 36, '..y', '.ylg', 'ygagn', 'ndcng', '.nyn');
  } else if (theme === 'Frostglass') {
    // A broad, split ice crystal. The right side catches a violet reflection.
    shape('c', [6, 11], [15, 15], [21, 25], [23, 29], [27, 37], [24, 40], [12, 30], [9, 21]);
    shape('a', [6, 11], [14, 16], [20, 25], [24, 37], [13, 29]);
    shape('b', [7, 12], [15, 16], [20, 25], [24, 36], [16, 23]);
    shape('l', [7, 13], [11, 21], [16, 27], [13, 29], [9, 20]);
    shape('l', [14, 28], [23, 34], [24, 38], [20, 35]);
    shape('d', [15, 16], [21, 22], [24, 28], [22, 27], [26, 33], [26, 36], [20, 26]);
    stroke('q', 1, [16, 18], [20, 24], [22, 29]);
    stroke('H', 1, [6, 11], [13, 15], [15, 18]);
    stroke('H', 1, [11, 25], [13, 29], [22, 37]);
    stamp(10, 15, 'a', 'lah', 'laah', '.lab', '.lab', '.lab', '.lab', '..lb', '..lb');
    stamp(16, 25, '.c', 'cbc', '.cl', '..a');
    star(9, 18); star(17, 11);
    stamp(17, 31,
      '............H', '...........Ha', '...........ab', '..........Hbc', '.........Habc', '.........abc',
      '..a.....Hbc', '..lbc..Habc', '...Hlalabc', '..alHabc', 'Hllabcd', '.abccvd', '...cvd');
    stamp(22, 36, '..H', '.Hal', 'lavbh', 'hvvbh', '.hcd');
    stamp(29, 48, 'lbc', 'bvd', '.d');
  } else {
    // A curling leaf guard and a glint of gold along the thorn.
    shape('e', [8, 11], [13, 17], [17, 18], [19, 24], [23, 24], [22, 29], [26, 30], [26, 38], [22, 40], [13, 31], [9, 21]);
    shape('h', [8, 11], [11, 17], [19, 23], [21, 29], [24, 32], [24, 38], [15, 32], [10, 23]);
    shape('b', [9, 13], [13, 20], [15, 25], [21, 30], [23, 36], [16, 32], [10, 24]);
    shape('f', [10, 15], [15, 20], [18, 25], [22, 32], [19, 30], [15, 24]);
    stroke('g', 2, [8, 13], [9, 20], [13, 29], [17, 34], [22, 38]);
    stroke('l', 1, [8, 12], [9, 20], [13, 29], [17, 34], [22, 38]);
    stroke('a', 1, [11, 19], [14, 26], [17, 30], [23, 36]);
    stamp(14, 16, '...y', '..ygn', '.agdd', '..dc');
    stamp(17, 23, '....g', '...gg', '..ggn', '.gdd', 'bd');
    stamp(15, 32,
      '..............a', '.............ay', '....a.......ayb', '....ba.....aybc', '.....by...aybc', '.....bybfaycd',
      '.....cbbyccdd', '...ab.cdyydd', 'ab..cabgygn', 'byba..bgdn', '.cyyahbgn', '..cbbygn', '....dgn');
    stamp(22, 36, '..y', '.ylg', 'ygfhg', 'gbhhd', '.ngn');
  }
}

function paintAxe(p, theme) {
  const { stamp, shape, stroke, star } = p;
  stroke('e', 3, [14, 19], [30, 49]);
  stroke('n', 1, [14, 19], [30, 49]);
  stroke('b', 1, [14, 19], [22, 34]);
  stamp(21, 33, '..yg', '.ygn', '.gd', '..yg', '..gn');
  stamp(28, 47, '.yg', 'yabn', 'gbdn', '.nn');
  if (theme === 'Firebird') {
    // Swept wing with a deep scallop under its feathers.
    stamp(4, 11,
      '................y', '..............yay', '............yaygn', '...........ylgab', '..........ygabc', '.........yggbc',
      '.......ycgabc', '.......bcgbd', '..y....bggn....yc', '..ay..lygcn...ybc', '..bayglgcc..yygcn', '...blabggn.ggcn',
      '..bllacgggygn', '.yllaacgggnd', '.yllaacbbdcnd', 'ylaaabcbcdccyy', 'ylabcbccbddbgggn', 'ylabccdcd...nbaggn',
      'ylabcdd......nbabggn', 'yabcdd........ndbcgn', 'yabcd..........ndcn', '.yabcdd..........nc', '.yabcdd',
      '..yabcccdd', '...yabbccddd', '....yabbcccddd', '.....yggbbbbccc', '.......ygggggggg', '.........yyyyyyy');
    stamp(12, 20, '....y', '...ygn', '..ynggn', '.yglgagn', 'ygnbbdgn', '.ngcdgn', '..ngnn');
    stamp(4, 14, '....b', '....c', 'a', 'b..a');
    stamp(17, 32, '..d', '...b', 'b');
  } else if (theme === 'Frostglass') {
    // Angular double crescent with a crystal on each side of the neck.
    shape('d', [6, 19], [9, 21], [16, 21], [17, 17], [20, 17], [22, 11], [25, 17], [25, 23], [21, 23], [18, 28], [13, 29], [12, 35], [6, 32], [4, 26]);
    shape('b', [5, 19], [10, 23], [16, 22], [19, 17], [22, 13], [24, 18], [24, 22], [20, 21], [17, 26], [11, 29], [11, 33], [5, 29]);
    shape('a', [5, 18], [9, 23], [13, 24], [7, 27], [10, 31], [12, 35], [5, 31], [4, 25]);
    shape('l', [4, 20], [7, 25], [6, 29], [11, 34], [5, 31], [3, 25]);
    shape('a', [18, 18], [22, 11], [22, 18], [24, 22]);
    stroke('H', 1, [6, 20], [8, 23], [13, 24]);
    stroke('H', 1, [22, 12], [24, 17], [24, 21]);
    stamp(8, 24, '....b', '.aabb', 'lbbcc', 'bbcca', 'bcca', 'vc', 'v');
    stamp(12, 17, '..H', '..lb', '..lbb', '.labb', 'flabbc', '.habhcd', '..hllbbd', '...lbvvd', '....hcbh', '.....hd');
    stamp(21, 15, 'ah', '.vc', '.bvc', '..al');
    star(6, 28); star(18, 12);
    stamp(28, 47, '.Hl', 'labc', 'hbvd', '.dc');
  } else {
    // A fan of overlapping leaves, carried on a knotted branch.
    shape('e', [4, 18], [10, 21], [13, 20], [14, 16], [17, 15], [18, 20], [24, 16], [23, 22], [19, 24], [17, 29], [17, 34], [9, 36], [5, 33], [7, 30], [4, 27]);
    shape('b', [5, 19], [9, 22], [16, 20], [16, 27], [13, 31], [11, 33], [8, 32], [6, 27]);
    shape('f', [5, 19], [11, 25], [16, 22], [16, 26], [10, 27]);
    shape('h', [6, 22], [11, 26], [14, 25], [11, 28], [9, 32], [6, 27]);
    shape('a', [18, 20], [23, 17], [22, 20], [19, 23]);
    stroke('g', 2, [4, 19], [5, 26], [8, 30], [8, 32], [11, 35], [16, 34]);
    stroke('l', 1, [4, 19], [5, 26], [8, 30], [8, 32], [11, 35], [16, 34]);
    stroke('g', 1, [11, 33], [12, 29], [15, 25]);
    stamp(10, 14, '....a', '....ya', '....aba', '....cbby', '.g...cgbb....a', '..g..dhb...ab', '..by..dh.abbc', '...byb.dabch',
      '....bygylgn', '....bygfygd', '....chggnd', '...ahdddn', '..abc...gyn', '..bcd....ngya', '.bc.......cbb', '..d.........b');
    stamp(13, 28, '..ag', '.abc', 'abbc', 'cbd', 'dd');
    stamp(15, 21, '.ylg', 'ylHag', 'gybgd', '.ngn');
  }
}

function paintSpear(p, theme) {
  const { stamp, stroke, star } = p;
  stroke('e', 3, [12, 11], [33, 57]);
  stroke('c', 1, [12, 11], [33, 57]);
  stroke(theme === 'Frostglass' ? 'a' : 'y', 1, [16, 20], [23, 36]);
  stroke('b', 1, [28, 46], [32, 55]);
  stamp(30, 51, '..gn', '.gn', '..ygn', '..agn', '..ban', '...bn', '....b');
  if (theme === 'Firebird') {
    stamp(2, 3,
      '......l', '......la', '......lab', '......labc', '......labc', '......llabc..a', '...b..allabc.b', '...b..ballab.b',
      '...cb..balabbb', '....ba..bllabc', '...cbba.blabbc', '....cbba.blac', '.....cbaa.lac', '......cbaaab', '......dcbaagn',
      '........nggn', '........ygnnn', '.........bgcn', '..........bbn');
    stamp(2, 18, '...........cab', '.......caabbb', '.....cbbcc', '..cabb..ba', 'abc.....cc', '.........b');
    stamp(18, 26, '.yy', 'ygn', '.gn', '..ygn', '..gn');
    stamp(3, 7, 'b', 'c', '..........a');
  } else if (theme === 'Frostglass') {
    stamp(2, 3,
      '....H', '....Hl', '....Hla', '....Hlab', '....labbc', '....labbcc', '....laaabcc..H', '....laaabbbc.lb', 'H....llaabbc.lb',
      'la...llababcabc', 'lab...laabcbbbc', '.lab..laabcvbbc', '.labb..labcvbc', '..laab..lbcvbc', '...laab.Hbcvbc',
      '....laabbabcc', '.....hllabbcc', '.......hllbcd', '........hbaa', '.........hhbd');
    stamp(11, 17, '..l', '.lal', 'labvh', 'hbvvd', '.hbd', '..hll', '..bhc');
    star(5, 8); star(16, 10);
    stamp(30, 52, '..fl', '.llb', '.lbv', '..bq', '..cb', '...b');
  } else {
    stamp(2, 3,
      '.....y', '.....la', '.....lyb', '.....lyb...a', '.....lybc.ab', '...g.lyab.bc', '...ya.lyabbc', '...yab.lyac..a',
      '.a..yab.lyc.ab', '.ba.cya.lybac', '..baycb.lybc', '..cbayb.lyc', '...cbayb.lyb', '....hbayb.yb', '.....hbby.gab',
      '......dcbgybc', '.......cdnng', '........dhyn', '.........dgn');
    stamp(5, 17, '...a....yg', '....aba.ygg', '.....byylgn', '...ayyybgn', '.ayb..byng', 'abc...bcd', '.....acd',
      '.....bc', '....bc', '....d');
    stamp(18, 24, '...a', '..ab', '.abd', '.gbd', '..n', '..ayg', '..yg');
  }
}

function paintBow(p, theme) {
  const { stamp, stroke, star } = p;
  const path = theme === 'Firebird' ? [[55, 16], [53, 22], [46, 26], [42, 33], [41, 41], [44, 48], [51, 52], [55, 59]] :
    theme === 'Frostglass' ? [[55, 16], [56, 23], [50, 24], [42, 32], [41, 41], [43, 46], [49, 52], [56, 53], [55, 59]] :
      [[55, 16], [52, 20], [48, 22], [45, 27], [45, 31], [41, 36], [41, 42], [44, 47], [45, 51], [51, 54], [55, 59]];
  stroke('e', 4, ...path);
  stroke('c', 3, ...path);
  stroke('a', 1, ...path);
  if (theme === 'Firebird') {
    stamp(41, 13, '.............a', '............ab', '...........aba', '.....a....abaac', '.....b...abbac', '....ab..abbc..',
      '....bb.abbc.ay', '....bbabbc.aag', '...ababcc.aagb', '...abbcc.aygcb', '..abbbcaygbc', '..bbbbaygbc',
      '..bbbaygc', '..bbaygc', '.ablagb', '.alagg', '.labc', 'lagc', 'lgc', 'ag', 'ac');
    stamp(39, 44, 'a.a', 'bab', 'cay', 'cbby', 'cbbyy', '.bbbgyy', '.cbbbgagyy', '..cbbbggaayy', '..cbbcbbgggayy',
      '...cbccbbbcgayy', '...bc..cbbaagayy', '...b.....cbaagyy', '...c.......cbayyy', '............cbbyg', '..............cbb');
    stamp(41, 33, 'a...g', 'yg.gn', 'gygn', 'nag', '.g');
    stamp(45, 15, 'b', 'c', '.............a');
  } else if (theme === 'Frostglass') {
    stamp(40, 13,
      '...............H', '..............Hl', '...........H.Hab', '..........Halabc', '..........aabbc', '.......H.laabc',
      '.......laabbh..c', '......labcch..bc', '.....laabcc..bbc', '.....labcc..abbc', '....Hlabc..abbc',
      '....labc..abbc', '...Hlabc.abbc', '...llabvqbbc', '...labcbvc', '..Hlabccc', '..laabc', '.Hlaab',
      '.labc', '.lbc', '.bc');
    stamp(40, 44, 'b.c', 'lb.c', 'lab.ac', 'llabqbc', '.labqbbc', '.lablabbc', '..labbqbbc', '...labcvlabbc', '....lbcv..abbc',
      '....labbc..abbc', '.....labc...abbc', '......lbc....abb', '.......bc....bbl', '........c.....ab', '..............lb');
    star(54, 21); star(47, 52);
  } else {
    stamp(44, 13, '..........a', '.........ab', '......a..byy', '.....ab.cbyg', '....abccbygn', '....bycygcn', '...cbyygcab', '...ccygyabcc',
      '...gygygbc', '..aygncycc', '..bgg..cyybb', '.byy..bggbbcc', '.yg..bggcbc', '.yy.bgbc', 'ygnngbc', 'ygggbc', 'yggbc', 'ggbc', 'gn');
    stamp(42, 28, 'a...g', 'ba.ag', 'cbabg', '.cgb', '..yg', '.yg', '.bg', 'bg', 'g');
    stamp(40, 43, 'a..b', 'ba.bg', 'cbaby', 'cbaygg', '.cgyygga', '..gyaggyba', '..g.bgbgyabb', '...b.byggbbc', '...ba.bygcc',
      '....b.baagy', '....cbbabyyg', '.....ccbayygg', '.....bbbaggybb', '.....dcbbccggba', '......cd..cbbby', '...........cbbgg', '.............dgg');
    stamp(44, 21, '.y', '.gy', 'yglg', 'gyng', '.gn');
    stamp(46, 52, '.y', 'ylg', 'gbn', '.n');
  }
  stamp(39, 36, '..y', '..yg', '.ybbg', '.gbcn', '.nbdn', '..nd', '..gn', '..yn');
}

// Keep the unoutlined stamp separate from the hands and string. The rig
// turns the stamp first, then the final silhouette gets one crisp rim.
function sourceArt(kind, theme) {
  const c = new PixelCanvas(64, 64);
  designs[kind].paint(brush(c, theme), theme);
  if (kind === 'bow' || kind === 'spear') return c;
  // Lean the top clear of the Skychain plume and Sunbreak wings.
  const tilt = kind === 'sword' ? 15 : 8;
  const sprite = new PixelCanvas(64, 64);
  c.opaqueMask().forEach((x, y) => {
    const lean = Math.min(x - 2, Math.max(0, Math.round((41 - y) / tilt)));
    sprite.set(x - lean, y, c.get(x, y));
  });
  return sprite;
}

// A dedicated horizontal pose preserves the colored stripe through the
// lunge. The bright tip advances with the wrist between the four frames.
function thrust({ stroke, stamp }, theme, x, y, angle) {
  const tip = Math.min(60, x + 18);
  const tail = Math.max(3, tip - 53);
  const rise = Math.tan((90 - angle) * Math.PI / 180);
  const at = col => y + Math.round((col - x) * rise);
  stroke('e', 2, [tail, at(tail)], [tip - 9, at(tip - 9)]);
  stroke(theme === 'Frostglass' ? 'a' : 'y', 1, [tail, at(tail)], [tip - 9, at(tip - 9)]);
  stamp(tail, at(tail) - 1, '.ab', 'bagc', 'cbd');
  const head = at(tip - 8) - 5;
  if (theme === 'Firebird') {
    stamp(tip - 15, head,
      '..b', '...ba.....b', '.b.babb..ba', '..b.abbaaac', '...b.aabbclla', 'ygngylllllllaaaa',
      '.gndgbbaaabbb', '..b.dcbbaaa', '.b....ccbb', '.........b');
  } else if (theme === 'Frostglass') {
    stamp(tip - 15, head,
      '.....H', '.....la', '...H..lab', '...la..laabb', '..Hlab.Hlllaa', 'ablabvabcllllllH',
      '.bhvdbcqaaabb', '...hbvbcbbb', '...ab..cc', '..H');
  } else {
    stamp(tip - 15, head,
      '.a', '..ba...a', '..cba...ba', '....ba..bba', '...ayggayybby', 'ynygbyygglllllly',
      '..gbgybbaabb', '.ab..cba.ab', 'a....ab..a', '....a');
  }
}

function bowString(c, { stamp, stroke }, theme, at, { pose, p }, x, y) {
  const top = at(55, 16), bottom = at(55, 59);
  // Draw behind the limbs, leaving the full feather and crystal details.
  const drawing = pose.bow === 'nock' || pose.bow === 'draw';
  const points = drawing ? [top, p.nearHand, bottom] : [top, bottom];
  const line = c.mask().curve(points).subtract(c.opaqueMask());
  c.paint(line, theme === 'Frostglass' ? 'water1' : 'gold1');
  if (drawing) {
    const [nx, ny] = p.nearHand;
    stroke('b', 1, [nx, ny], [x + 7, y]);
    stamp(x + 6, y - 1, 'a', 'llH', 'a');
    stamp(nx, ny - 1, 'a', 'b', 'c');
  }
}

function weaponSkin({ theme, kind }) {
  const art = sourceArt(kind, theme);
  const { rest } = designs[kind];
  const bow = kind === 'bow';
  // The spear spans more than the available 58 px when turned. Foreshorten
  // the plain section behind the grip and retain its decorated end cap.
  const compact = kind === 'spear'
    ? new PixelCanvas(64, 64).blit(art.crop(0, 0, 64, 44), 0, 0).blit(art.crop(0, 51, 64, 9), -3, 44)
    : art;
  return ctx => {
    const { pose, view, part } = ctx;
    if (pose.weapon === 'none') return;
    const held = pose.weapon === 'hand';
    const bowSlot = view === 'front' ? 'shield' : 'farArm';
    part(held ? (bow ? bowSlot : 'weapon') : 'back', c => {
      const tools = brush(c, theme);
      const [hand, angle, flip] = placement(ctx, kind, rest);
      const [x, y] = hand.map(Math.round);
      if (held && kind === 'spear' && angle >= 90 && angle <= 100) {
        thrust(tools, theme, x, y, angle);
      } else {
        // The idle axes, spears and bows reach column 2 or row 61 before
        // outlining. In other poses reserve two clear pixels outside the rim.
        const standing = held && !flip && (bow ? Math.abs(pose.weaponAngle - 176) <= 2 : angle === rest);
        const at = placeArt(c, standing ? art : compact, kind, hand, angle, flip, rest, standing ? 2 : 3);
        if (bow) bowString(c, tools, theme, at, ctx, x, y);
      }
      if (held) {
        if (bow) tools.stamp(x - 2, y - 1, '.122', '2233', '3344');
        else tools.stamp(x - 2, y - 1, '.1223', '12334', '23344', '.234');
      }
      c.outlineAll();
    });
  };
}

export const WEAPON_SKIN_PAINTERS = Object.fromEntries(Object.values(WEAPON_SKINS).map(skin =>
  [skin.layer, weaponSkin(skin)]));

// Redrawn at icon scale so the silhouettes, glints and gold filigree
// survive at 1×. The twelve-pixel grid leaves room for the outline.
const icons = {
  Firebird: {
    sword: [
      '...........a', '........b.ab', '........b.al', '.......balac', '.....bbalag', '.....balagb',
      '..y.balagc', '..byblagc', '...aygcb..y', '..bc.ybyyg', '.yg...cgc', 'gn',
    ],
    axe: [
      '....a', '....ba...yb', '..b.baygla', '....bygla', '.aygyllgyya', '..cbggabccba',
      '...cgyab..la', '...yg.bba.la', '..yg...bbal', '.ba.....gy', 'yg', 'gn',
    ],
    spear: [
      '...........l', '.......b..la', '.......b.la', '.......bala', '.....a.cagbb', '......bg..ba',
      '.....ygcbb', '....ag..c', '...ag', '..ag', '.ya', 'gn',
    ],
    bow: [
      '........b.a', '......b.ala', '......bala', '....bbalag', '....aagc', '...ygc',
      '...ngc', '....aagc', '....bbalag', '......bala', '......b.ala', '........b.a',
    ],
  },
  Frostglass: {
    sword: [
      '.........llH', '......H.laab', '.......laabv', '......laabc', '.....Haabc', '.....labc',
      '..H.labv', '..labvv', '..blab..a', '.ab..lab', 'Hb....v', 'c',
    ],
    axe: [
      '......H', '....H.la', '....llaab.H', '..H.laabc.la', '...lvvlbalab', '...aHbqhbcab',
      '..lb..abbab', '..bc..labc', '.lb....lab', '.ab....Hla', 'Hc......a', 'd',
    ],
    spear: [
      '..........H', '.......H..la', '.......l.lab', '.......lalc', '......Hlabaa', '......abc',
      '.....lbvlb', '....lb...H', '...lb', '..lb', '.lb', 'bv',
    ],
    bow: [
      '.........Hl', '.......Hlab', '......labc', '.....labv', '....Hlab', '...lbc',
      '...hbc', '....labv', '.....labc', '......laab', '.......Hlab', '.........lb',
    ],
  },
  Wildthorn: {
    sword: [
      '...........y', '.........aly', '......a.balg', '......bbalg', '.....ybabg.a', '.....balggb',
      '..a.balg', '..baylgc.a', '...agyabb', '..by.byg', '.yg....a', 'gb',
    ],
    axe: [
      '......a..a', '....a.ba.ba', '....babyayb', '...abyyagb', '....cbygb.ba', '....aylggyb',
      '...byabgbb', '...gc.bgba', '..ag..aygeb', '.bg....ayg', 'yb', 'gn',
    ],
    spear: [
      '...........y', '.......a..ly', '.......baly', '.....a.byga', '......bygybb', '......gygba',
      '.....ay..b', '....ay...a', '...ay', '..ag', '.ya', 'gb',
    ],
    bow: [
      '........a.y', '.......bagy', '.....aayga', '.....aygabb', '....byg', '...yag',
      '...nbg', '....bygb', '.....bygba', '......bayg', '........ayb', '.........bg',
    ],
  },
};

export function renderWeaponSkinIcons() {
  return Object.values(WEAPON_SKINS).map(({ theme, kind, icon }) => {
    const canvas = new PixelCanvas(16, 16);
    const { stroke, stamp } = brush(canvas, theme);
    if (kind === 'bow') stroke(theme === 'Frostglass' ? 'a' : 'y', 1, [12, 2], [12, 13]);
    stamp(2, 2, ...icons[theme][kind]);
    return { name: icon, canvas: canvas.outlineAll(), anchorX: 8, anchorY: 8 };
  });
}
