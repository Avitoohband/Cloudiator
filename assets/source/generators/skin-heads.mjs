// Hand-drawn at camp scale. Coordinates are relative to the head joint, facing right in both views.
// Sample backwards so a 45° fall can't open holes in a brim or in the ninja's face wrap.

const inks = {
  '#': 'outline', '+': 'shadow',
  w: 'white', s: 'snow1', i: 'snow2', j: 'snow3',
  y: 'fire1', G: 'gold1', g: 'gold2', o: 'gold3',
  A: 'sand1', a: 'sand2', b: 'sand3', c: 'wood2', d: 'wood3', e: 'wood4',
  F: 'fire2', f: 'fire3', C: 'wood1', B: 'leather1',
  R: 'crimson1', r: 'crimson2', v: 'crimson3', V: 'crimson4',
  L: 'grass1', l: 'grass2', m: 'grass3', n: 'leaf1', p: 'leaf2', q: 'leaf3',
  T: 'teal1', t: 'teal2', u: 'teal3', U: 'teal4',
  S: 'steel3', D: 'steel4', x: 'hall5', k: 'hall3', z: 'hall1',
};

function piece(ctx, c, left, top, rows, { tuck = false, brim = false } = {}) {
  const { p, pose } = ctx;
  const theta = pose.rotate * Math.PI / 180;
  const co = Math.cos(theta), si = Math.sin(theta);
  const [cx, cy] = p.head.map(Math.round);
  // The straw brim tips towards the viewer on landing. The crown rests
  // above the dropped shield and the far rim foreshortens against the floor.
  const flat = pose.rotate === -90;
  const narrow = tuck && pose.weapon === 'stowed';
  for (let y = cy - 16; y <= cy + 16; y++) for (let x = cx - 16; x <= cx + 16; x++) {
    const dx = (x - cx) * co + (y - cy) * si;
    const u = Math.round(flat && brim ? dx * 1.75 : narrow && dx < 0 ? dx * 1.18 : dx) - left;
    const v = Math.round(((y - cy) * co - (x - cx) * si) * (flat ? 1.18 : 1)) - top;
    const ink = rows[v]?.[u];
    if (ink && ink !== '.') c.set(x, y, inks[ink]);
  }
}

// A split-bamboo finial, sunlit straw ribs, stitched binding and the shaded underside of the kasa.
function kasa(ctx, c) {
  piece(ctx, c, -13, -13, [
    '...........####...........',
    '..........#gbcd#..........',
    '........##vvvvvc##........',
    '......##AAabbaaabc##......',
    '....##AAaAabbaaabbbc##....',
    '..##AAaAaabaabcabbcbbc##..',
    '.#AaaAaaabaabccaabbcbbc##.',
    '#gbbbbabbcbbbbcbbbcbbcbcc#',
    '#AGGGaaaaaaaabbbbbbbccccd#',
    '.#ddccbbbbbbbbbbbbccccdd#.',
    '..##eeeddddeeddddddeee##..',
    '....##################....',
  ], { brim: true });
}

// A narrow eye slit keeps the player's own eyes, including lashes, blinks and the hurt pose.
function ninja(ctx, c) {
  // Separate back panel, gathered into two short folds at the nape.
  if (ctx.view === 'back') return piece(ctx, c, -9, -9, [
    '......######......',
    '....##SSDDDx##....',
    '..##SDDDxxxxkk#...',
    '.#SDDDxxxxxxkkk#..',
    '.#DDxxxxDDxxxkk#..',
    '.#DxxxDDxxxxxxkk#.',
    '#xDxxDxxxxxxxxkk#.',
    '#DxxDxxxxxxxxxkk#.',
    '#Dxxxxxxxxxxxkkk#.',
    '#xxkxxxxxxxxkkkk#.',
    '#xxkxxxxxxkkkkkk#.',
    '.#kkxxxxkkkxxxkk#.',
    '.#kxxxkkkxxxkkk#..',
    '.#xxkkkxxxkkkkz#..',
    '..#kkxxxkkkkzz#...',
    '.#xDDxxxxkkkzk#...',
    '.#xxkkkkzkkxk#....',
    '..###########.....',
  ]);
  piece(ctx, c, -9, -9, [
    '......######......',
    '....##SSDDDx##....',
    '..##SDDDxxxkk##...',
    '.#SDDxxkkkxxxkk#..',
    '.#DDxxkkxDDDDDxx#.',
    '.#DxxkxDSDxxxxkk#.',
    '#xDxkxSDxkk#####z#',
    '#DuxkDDxktuuUUUU#.',
    '#xtukDxk##.....z#.',
    '#xTtkDxk##.....z#.',
    '#xutkxxkz#xSDDDxk#',
    '.#UkkkxkxDDxxkkk#.',
    '.#kkzxkkxkkzzzkk#.',
    '.#kzxDxxkzzkkxx#..',
    '..##xkkxxxDDxkk#..',
    '.#xDkkzzkkkkzz#...',
    '.#kkzzkkxxxxk#....',
    '..###########.....',
  ]);
}

function shrine(ctx, c) {
  // Two upright sprays with a pale plum flower at the temple and hanging gold cords.
  piece(ctx, c, -10, -11, [
    '.....##.............',
    '.....#L#....##......',
    '.##..#Ll#..#L#...##.',
    '.#L##.mln##Ll#.##l#.',
    '..#Ll#Lmn#lm#.#lm#..',
    '#..#Llmnp#mn##mn#...',
    '#L##mn#s#npn#lln##..',
    '.#LmnswssLLlmlmno#..',
    '..#llwGgwnnnnogGG#..',
    '...#nissGGGggge##...',
    '...#p#o#####........',
    '....#g#.............',
    '....#o#.............',
    '....#G#.............',
    '....#g#.............',
    '.....#..............',
  ]);
}

function vigil(ctx, c) {
  // The back of the cap curves down to a small copper clasp above the hair.
  if (ctx.view === 'back') return piece(ctx, c, -9, -11, [
    '......######.......',
    '....##CCBBcc###....',
    '..##DDxxxxxxkkc#...',
    '.#SDDxxxkxxxxkkd#..',
    '#DDxxxxkxxxxxxkk#..',
    '#xxDxxkxxxxxxkkk#..',
    '.#xxxkxxxxxkkkkk#..',
    '.#xxCCBkkkkkkkxx#..',
    '..#keBckkkxxxxk#...',
    '...###kkkkkk###....',
    '......######.......',
  ]);
  // A dark watch cap with copper piping, a punched flame badge and a short turned-up brim.
  piece(ctx, c, -9, -11, [
    '......######.......',
    '....##CCBBcc###....',
    '..##DDxxxxxxkkc#...',
    '.#SDxxkkkxxxDxxd#..',
    '#DDxkkxxxDDxxkfk#..',
    '#xxkxxDDxxkkkfGf#..',
    '.#xxBCCCCBBBGFGf#..',
    '.#gCedddccBBeeed##.',
    '.#co#ttUUxxDDxxkcc#',
    '..##.###ekkkkkee##.',
    '..........######...',
  ], { tuck: true });
}

function wreath(ctx, c) {
  // Paired laurel leaves, little bunches of berries, a narrow gold tie at the nape.
  piece(ctx, c, -10, -9, [
    '....##..............',
    '.##.#L#.............',
    '.#L##Ll#..##..##....',
    '..#ll#ml##L#.#l#.##.',
    '.##mnRrnlmn##Ll##L#.',
    '#LlmrvrnnlRrmmnRr#..',
    '.#mnnpnGgnvrnGgn#...',
    '..#lmn#ooGGooe##....',
    '..#no#.######.......',
    '...#G#..............',
    '..#go#..............',
    '..#o#...............',
    '...#................',
  ]);
}

// The Legionary's crest sweeps back over a half helmet. The nape is open for the saved hair.
function legionary(ctx, c) {
  piece(ctx, c, -11, -13, [
    '......#######.........',
    '....##RRRRRRr##.......',
    '...#RRrrrvrvrrr#......',
    '..#RrvvvvVvVvvr#......',
    '.#RvvV###gggvv#.......',
    '.#vv##oGGGGGgo##......',
    '.#v#.GgrrRGGrrro#.....',
    '.##.#grrrrGgrrvvo#....',
    '....#orvvrGgrvvvo#....',
    '...#issiioGGoissi#....',
    '...#sswwssgisswss#....',
    '....#jiissGgssij#.....',
    '.....#go########......',
    '.....#ovg#............',
    '.....#grg#............',
    '......#go#............',
    '.......##.............',
  ]);
  if (ctx.view === 'back') piece(ctx, c, -3, -6, [
    'rrrrrrvvo#',
    'vvrrrvvvo#',
    'isiissisi#',
    'sssswsssi#',
    'iisssiij#.',
    '########..',
  ]);
}

function hood(ctx, c) {
  // Unbroken pine cloth below the snow, with slanting folds across the shoulders.
  if (ctx.view === 'back') return piece(ctx, c, -10, -10, [
    '.......#####........',
    '.....##sswss###.....',
    '...##sswsisisis#....',
    '..#siisinnsijnni#...',
    '.#jjmnnnpppnnnnnn#..',
    '.#nmnnnnnnnnnpppp#..',
    '.#mnnnnnnnnnpppppq#.',
    '.#mnnnnnnnnppppppq#.',
    '.#nnnnnnnnppppppqq#.',
    '.#nnnnnnnpppppppqq#.',
    '.#nnnnnppppppppqqq#.',
    '.#nnnnpppppppqqqq#..',
    '..#nnppppppqqqqqp#..',
    '..#pppppqqqqqpppp#..',
    '..#ppqqqqqppppnn#...',
    '.#nppppppnnnnpppq#..',
    '.#mnnnnnnppppqqqq#..',
    '..#nppppqqqqqppp#...',
    '...#pqqqpppp###.....',
    '....########........',
  ]);
  piece(ctx, c, -10, -10, [
    '.......#####........',
    '.....##sswss###.....',
    '...##sswsisisis#....',
    '..#siisinnsijnni#...',
    '.#jjmnnnpppnmLnnn#..',
    '.#nmnnpppnmiswssin#.',
    '.#mnnpppnnsij###ij#.',
    '.#nnppppnsj#.....##.',
    '.#nppqpnni#.........',
    '.#npqpqpnj#.........',
    '.#ppqqqpnj#.........',
    '.#pqqqqpni#.........',
    '..#qqqppnsi#........',
    '..#qpppqnnsj#.......',
    '..#ppnnpppnii#####..',
    '.#nnpppqqppnsiisj#..',
    '.#ppqqqpnmnnnpppn#..',
    '..#qpnmnnppppqqq#...',
    '...#npppqqqq###.....',
    '....########........',
  ], { tuck: true });
}

export const HEAD_ART = {
  'ashroad-ronin': kasa, 'threadstep-ninja': ninja, 'bellgrove-guardian': shrine, 'copper-lantern': vigil,
  'saturnalia-reveler': wreath, 'frostbell-legionary': legionary, 'yule-night-watch': hood,
};
