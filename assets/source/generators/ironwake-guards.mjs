// Ironwake's watch carries its stations with it: a sluice, a winch, a wave
// and the split pennant from the command yard. All offsets are art pixels.
import { PixelCanvas } from '../tools/canvas.mjs';
import { add, dirVec } from './rig.mjs';
import { body, heavyArmor, kilt, lightArmor, RAMP, SKIN, tunic } from './outfits.mjs';

const { shade } = PixelCanvas;
const iron = shade('steel1', 'steel3', 'dusk4');
const brass = shade('gold1', 'gold2', 'wood2');
const tide = shade('water1', 'water3', 'dusk3');
const ink = {
  x: 'outline', d: 'dusk3', n: 'dusk4', b: 'water3', a: 'water2', c: 'water1',
  h: 'steel1', l: 'steel2', m: 'steel3', s: 'steel4', t: 'teal4', u: 'teal2',
  f: 'teal1', g: 'gold1', y: 'gold2', o: 'gold3', r: 'wood3', w: 'wood4',
  p: 'skin3', k: 'skin4', v: 'dskin3', i: 'skin2',
  z: 'crimson1', j: 'crimson2', q: 'crimson3',
};

// Inverse sample the small hand-inked helmets so the visor stays closed
// through both stages of the fall. The head pivot follows the breathing rig.
function helm(x0, y0, rows) {
  return ({ p, pose, part }) => part('head', c => {
    const angle = pose.rotate * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const [hx, hy] = p.head.map(Math.round);
    // Leave space for the tips of the bicorne and the floodwall crest.
    const left = pose.rotate === -90 ? 3 - y0 : Math.ceil(Math.hypot(x0, y0)) + 1;
    const cx = pose.rotate ? Math.max(hx, left) : hx;
    const cy = pose.rotate === -90 ? Math.min(hy, 60 + x0) : hy;
    for (let y = -17; y <= 17; y++) for (let x = -17; x <= 17; x++) {
      const row = rows[Math.round(y * cos - x * sin) - y0];
      const pixel = row?.[Math.round(x * cos + y * sin) - x0];
      if (pixel === 'e') c.set(cx + x, cy + y, pose.face === 'closed' ? 'dusk3' : 'water1');
      else if (ink[pixel]) c.set(cx + x, cy + y, ink[pixel]);
    }
    c.outlineAll();
  });
}

const gate = helm(-7, -10, [
  '.....hlls..hls',
  'hll..llms..lls',
  'llm..lmms..mms',
  'lmmllmmmmlmmms',
  'mmmmsmmssmmsns',
  'ssnnnssnnnnnnd',
  'ggyyyyyyygggyo',
  'oooorrrooyyoro',
  'slmmnnxxxxlxxx',
  'smmnxxeeexlxeex',
  'smmnxxxxxxmxxx',
  'smmlmmlmmlhllm',
  '.smmnsmsnslsms',
  '.ssmnsmxnslsxs',
  '..nnnnmssmmsn',
  '...dnnsmmmls',
  '.....ddnnnn',
]);
const winch = helm(-7, -9, [
  '.....ggyo',
  '...yyoooyyo',
  '..gyoohggyyyo',
  '.gyrrgyyyyoor',
  '.yorgyyoorrrow',
  'gyyoyooogygggyo',
  'yooooorgydxxdnyo',
  'oorrrogydcbcxhyo',
  'hllmsogocabbxcyo',
  'ggoyyooyabbnxayr',
  'yroyyrooydnndyo',
  'oorrwwrooyyyoo',
  '.rrwuttttxxxsl',
  '.wutffutxllsms',
  '..ttuuutxmmsxs',
  '...tttttxssns',
  '......tttddd',
]);
const floodwall = helm(-12, -13, [
  '..cchhc',
  '.caabbachc',
  'ca....baachc',
  '.....aaabbacc',
  '...caabbbnbaac',
  '..abbnnhlllnbba',
  '...nnllmhlllmnbb',
  'ca..nmlhlmsmlmsns',
  '.acnlmlmmsnnmlmml',
  '..cablmnnmmsnssmll',
  '...cayoggyyygyyyyo',
  '..faayoyrrooyyyor',
  '.faauonsxxxxxlxxxx',
  'ffutnonsxxeeexsxeex',
  '...tnmmsnxxxxnxxxx',
  '....nsmmmbnnnlnnb',
  '.....nsmllabbcbbn',
  '......nnsmmbaabn',
  '.......dnsmmnnbn',
  '.........dnnsnb',
]);
const yard = helm(-9, -10, [
  '..hh.......',
  '...hlh......',
  '.ll.lhll...',
  '..lllhhlnnnnn',
  '...mlhnbbbbbbnn',
  '....mhybaaaabbnn',
  '...ndogbcbaabbbn',
  '..nbbbygnnnddnnnnn',
  '..nnnbbyggyyyyoorr',
  '..dddnnnnnnnndd',
  '...vrwwppxxpppx',
  '...vyrwkipphxxp',
  '...vgykkppppiipk',
  '....vykkkpppppk',
  '...rkvtffuuuppk',
  '..rkvtfuuuuuuu',
  '..vyvtuuttttt',
  '..rr..ttttt',
  '.vv',
]);

const diver = helm(-9, -10, [
  '.......hhhlm',
  '.....glyyggyyyo',
  '....gyorrrooyyyyo',
  '...yoorhhllmssroo',
  '...yrrllmmmhhllmro',
  '.ggyorrrrrooooorrro',
  '.yyroggggggyyggyyyo',
  'hyorgyoxxxoyyoxxxoo',
  'lyorooxeeexyoxeeexo',
  'myyrooxeeexyoxeeexo',
  'mooyyoryyyoooryyyo',
  'sorrrygorrrrroorro',
  'mgyyorogghhllmmyo',
  'slyyoorlxsxsxsxms',
  'sllmoormxsxsxsxms',
  '.smmlyyymmmmmmmor',
  '..nmslyyooooooor',
  '...nsmsrrrrrrr',
]);
const lookout = helm(-8, -11, [
  '......hhhl',
  '.....hhlhlm',
  '...hhlhhllml',
  '..hhlchllllmm',
  '.hlhcaahhhhllm',
  '.hlcaahhcbchall',
  '.hlbahhbbngnchhl',
  'hlbahhbnxxyxxnah',
  'llbahlnnxxxxxxnn',
  'lmbchmxxgoyyogxy',
  'lmahlmxyocchcoyo',
  'lmahmnxyoaaaboyx',
  'mlahlndxoyyyyoxt',
  '.mlalndttffufffu',
  '.lsmanbttuuffuu',
  '..mmlbbaattttt',
  '..msnmbbbbaan',
  '.msnnnsnnbbnn',
  '.snn...nnnn',
]);
const captain = helm(-14, -14, [
  '....hhll',
  '...hhhlml....ggyyy',
  '...lmmhlm..ggynnnoy',
  '.....mlmhlgybnnddnoo',
  '......mlloybnndygddno',
  'gg....nmmgbnddgggddnoy',
  '.yyggggoybndyddyddydnooyyggg',
  '..gybbbbnnddygggggydnnnnbgy',
  '...yynnnnddddngygnnddnnyyo',
  '....ooooddddddddddddnooor',
  '......rooyyyyyyyyyyyoor',
  '.......wlllrrrooorrrw',
  '.......smlwrpippiipi',
  '.......mslrihhhpphhi',
  '.......rgykppxxpipxx',
  '.......moykmmpppiipik',
  '.......lmllmhlppkppp',
  '........slhhllllhlll',
  '........smlllmxxxmml',
  '.........mslllllllml',
  '.........smlhhllmlm',
  '..........smllmlms',
  '............smsm',
]);
const gunner = helm(-14, -10, [
  '.........wrrw',
  '.......wrrvvkrwwr',
  '.....rwvvggwrvkkkrw',
  '....wkvwygwrrkkvvrww',
  '...wkkwyrwrkvvvwwwwv',
  '..wrvvwzjjjzjjjjjjjqq',
  '..rvvvwjjjzzzzzjjjqqq',
  '.wrwrwqjjqryyyorqqrrr',
  '.wrwwqqrwripippikppr',
  'wrwwq.qggkpiippskskk',
  'rvw.q..yyipiippxxpix',
  'ww.....rykkpiiipiippk',
  'w......gokkkpppppppp',
  '......ggykvkkipprrr',
  '......oyo..vkkppppk',
  '...........ttkkppk',
  '..........tuffttttt',
  '.........tfuuufuut',
]);

function portcullis({ p, pose, part }) {
  const dropped = pose.offhand === 'dropped';
  part(dropped ? 'back' : 'shield', c => {
    if (dropped) {
      c.stamp(c.mask().ellipse(21, 55, 10, 3), iron);
      c.paint(c.mask().rect(15, 54, 12, 2), 'water3');
      return;
    }
    const x = Math.round(p.farHand[0]) + 2;
    const y = Math.round(p.farHand[1]) - (pose.offhand === 'raised' ? 2 : 0);
    c.stamp(c.mask().rect(x - 5, y - 9, 11, 18).rect(x - 4, y + 9, 8, 1), iron);
    c.paint(c.mask().rect(x - 4, y - 7, 8, 15), tide);
    c.paint(c.mask().rect(x - 4, y + 3, 8, 2), 'water2');
    c.paint(c.mask().rect(x, y + 2, 4, 2).rect(x - 4, y + 4, 2, 1), 'water1');
    for (const dx of [-3, 0, 3]) {
      c.paint(c.mask().rect(x + dx, y - 5, 1, 7), 'gold2');
      c.set(x + dx, y - 5, 'gold1');
    }
    c.paint(c.mask().rect(x - 3, y - 3, 7, 1), 'gold1');
    for (const dy of [-8, 8]) for (const dx of [-4, 4]) c.set(x + dx, y + dy, 'gold2');
  });
}

function drum({ p, pose, part }) {
  part('back', c => {
    const [x, y] = add(p.nearShoulder, pose.rotate ? [-1, -5] : [-6, -2]).map(Math.round);
    c.stamp(c.mask().rect(x - 2, y - 8, 4, 16).rect(x - 8, y - 2, 16, 4), iron);
    c.stamp(c.mask().ellipse(x, y, 7, 7), brass);
    c.paint(c.mask().ellipse(x, y, 5, 5), 'wood4');
    c.paint(c.mask().rect(x - 1, y - 5, 2, 10).rect(x - 5, y - 1, 10, 2), 'wood2');
    c.stamp(c.mask().ellipse(x, y, 2.6, 2.6), iron);
    c.set(x, y, 'gold1');
  });
}

function livery(station) {
  return ({ p, pose, part }) => {
    if (pose.rotate) return;
    const wall = station === 'wall';
    const foundry = station === 'winch';
    const trim = wall ? tide : foundry ? brass : iron;
    part('torso', c => {
      const [x, y] = p.hip.map(Math.round);
      const [a, b] = p.neck.map(Math.round);
      const badge = c.mask().polygon([[a - 3, b + 2], [a + 5, b + 2], [x + 3, y - 3], [x + 1, y - 1], [x - 2, y - 3]]);
      c.paint(badge, foundry ? shade('teal1', 'teal2', 'teal4') : tide);
      c.paint(c.mask().line(x - 3, y - 2, x + 3, y - 2), 'dusk3');
      c.paint(c.mask().rect(x, y - 2, 2, 2), 'gold2');
      c.set(x, y - 2, 'gold1');
      if (wall) {
        c.paint(c.mask().polygon([[x - 3, y], [x + 4, y], [x + 2, y + 7], [x, y + 9], [x - 2, y + 6]]), tide);
        c.paint(c.mask().line(x - 2, y + 3, x, y + 5).line(x, y + 5, x + 2, y + 3), 'water1');
      }
    });
    part('nearArm', c => {
      const [x, y] = p.nearShoulder.map(Math.round);
      c.stamp(c.mask().ellipse(x - 1, y + 1, 4.6, 3.6), trim);
      if (foundry) {
        c.stamp(c.mask().ellipse(x - 1, y + 1, 2.4, 2.4), iron);
        c.set(x - 2, y, 'gold1');
      } else {
        c.paint(c.mask().line(x - 4, y + 1, x - 1, y + 2).line(x - 1, y + 2, x + 2, y), 'gold2');
        c.set(x - 4, y + 1, 'gold1');
      }
    });
  };
}

function pennant({ p, pose, part }) {
  if (pose.rotate) return;
  part('back', c => {
    const at = (x, y) => add(p.neck, [Math.max(3 - p.neck[0], x), y + (x < -8 ? pose.breath - pose.air : 0)]);
    c.stamp(c.mask().polygon([at(-3, -1), at(-10, 1), at(-16, -2), at(-22, -1),
      at(-18, 2), at(-21, 4), at(-15, 3), at(-10, 6), at(-2, 3)]), shade('teal1', 'teal2', 'teal4'));
    c.paint(c.mask().line(...at(-15, -1), ...at(-16, 2)), 'gold1');
  });
}

function coat({ p, pose, part }) {
  if (pose.rotate) return;
  part('back', c => {
    const a = add(p.nearShoulder, [-2, -3]), b = add(p.farShoulder, [2, -3]);
    const hem = add(p.nearHip, [-12, 8 - pose.air]);
    c.stamp(c.mask().polygon([a, b, add(p.farHip, [3, 7]), add(hem, [2, -4]), hem]), shade('crimson1', 'crimson2', 'crimson4'));
    c.paint(c.mask().line(...a, ...add(hem, [1, -2])), 'gold2');
  });
  part('torso', c => {
    const [x, y] = p.hip.map(Math.round);
    const [a, b] = p.neck.map(Math.round);
    c.paint(c.mask().polygon([[a - 5, b], [a + 4, b], [x + 3, y - 1], [x - 4, y - 1]]), 'dusk4');
    c.paint(c.mask().line(a + 3, b + 3, x + 2, y - 2), 'gold2');
    for (let i = 0; i < 3; i++) c.set(x - 1, y - 4 - 2 * i, 'gold1');
    c.paint(c.mask().rect(x - 4, y - 1, 8, 2), 'crimson2');
    c.paint(c.mask().rect(x, y - 1, 2, 2), 'gold1');
    c.paint(c.mask().line(x - 3, y + 4, x + 3, y + 4), 'gold2');
  });
  for (const slot of ['near', 'far']) part(slot + 'Leg', c => {
    const knee = p[slot + 'Knee'], ankle = p[slot + 'Ankle'];
    c.stamp(c.mask().limb(...knee, ...ankle, 4.5, 4), shade('steel3', 'dusk3', 'dusk2'));
    c.paint(c.mask().rect(knee[0] - 2, knee[1], 4, 1), 'gold2');
  });
  part('nearArm', c => {
    const [x, y] = p.nearShoulder.map(Math.round);
    c.stamp(c.mask().rect(x - 4, y, 8, 4).rect(x - 3, y - 1, 6, 1), brass);
    for (const dx of [-4, -2, 0, 2]) c.paint(c.mask().rect(x + dx, y + 2, 1, 4), 'gold2');
  });
}

function quiver({ p, pose, part }) {
  part('back', c => {
    const base = add(p.nearHip, [-1, 2]);
    const tip = add(p.nearShoulder, pose.rotate ? [-5, -5] : [-6, -3]);
    for (const offset of [-2, 1, 4]) {
      const arrow = add(tip, [offset - 5, -7 - offset * .5]);
      c.stamp(c.mask().line(...add(tip, [offset, 2]), ...arrow), 'wood1');
      c.stamp(c.mask().line(...arrow, ...add(arrow, [1, 2]), 2), shade('steel1', 'water1', 'water3'));
    }
    c.stamp(c.mask().limb(...base, ...tip, 5, 7), shade('wood1', 'wood3', 'wood4'));
    c.paint(c.mask().line(...add(tip, [-3, 1]), ...add(tip, [2, -2])), 'gold2');
  });
}

function bow(long) {
  return ({ p, pose, part }) => part('shield', c => {
    const dropped = pose.weapon === 'dropped';
    const ready = pose.bow === 'nock' || pose.bow === 'draw';
    const grip = dropped ? [38, 53] : p.farHand;
    const span = long ? 14 : 10;
    const lower = dropped ? span : Math.min(span, 59 - grip[1]);
    const spot = (x, y) => add(grip, dropped ? [y, -x] : [x, y]);
    const tips = [spot(-4, -span), spot(-4, lower)];
    const nock = ready ? p.nearHand : spot(-4, 0);
    c.paint(c.mask().curve([tips[0], nock, tips[1]]), 'steel2');
    for (const [i, side] of [-1, 1].entries()) {
      const recurve = long ? [spot(0, side * 6), spot(-3, side * 12)] : [spot(2, side * 4), spot(-4, side * 7)];
      c.stamp(c.mask().curve([grip, ...recurve, tips[i]], 2), long ? brass : tide);
      c.paint(c.mask().line(...tips[i], ...spot(-4, side * ((i ? lower : span) - 2)), 2), long ? 'steel1' : 'gold2');
    }
    if (ready) {
      const tip = add(grip, [5, 0]);
      c.stamp(c.mask().line(...nock, ...tip), 'wood1');
      c.paint(c.mask().line(...add(tip, [-2, -1]), ...tip).line(...add(tip, [-2, 1]), ...tip), 'steel1');
    }
    if (!dropped) c.stamp(c.mask().ellipse(...grip, 1.7, 1.6), shade('wood1', 'wood2', 'wood4'));
  });
}

// Keep the near hand's weapon to the left of the face while marching.
// A thrust passes through the far hand, so its shaft can slide in the grip.
function arms(kind) {
  return ({ p, pose, part }) => part('weapon', c => {
    const dropped = pose.weapon === 'dropped';
    const pole = kind === 'trident';
    const angle = dropped ? 90 : Math.max(70, pose.weaponAngle);
    const carry = angle >= 160 && angle <= 205 && (pose.nearArm[0] <= 20 || pose.nearArm[0] > 165);
    const offset = { hook: 100, maul: 53, trident: 42 }[kind] ?? 38;
    const bearing = carry ? angle + offset : angle;
    const [dx, dy] = dirVec(bearing, 1);
    const grip = dropped ? [34, 54] : p.nearHand;
    const at = (t, r = 0) => [grip[0] + dx * t - dy * r, grip[1] + dy * t + dx * r];
    const line = (a, b, width = 1) => c.mask().line(...at(...a), ...at(...b), width);
    const shape = (...pairs) => c.mask().polygon(pairs.map(pair => at(...pair)));
    if (pole) {
      const reach = Math.min(23, 59 - grip[0], grip[1] - 3);
      const fork = reach - 7;
      c.stamp(line([reach - 32], [fork], 2), shade('gold1', 'wood2', 'wood4'));
      c.stamp(line([fork - 1], [reach]).union(line([fork, -3], [fork, 3]))
        .union(line([fork, -3], [reach - 1, -4])).union(line([fork, 3], [reach - 1, 4])), iron);
      c.paint(line([fork + 1], [reach - 2]), 'water1');
      c.stamp(c.mask().ellipse(...at(fork - 1), 2, 2), brass);
      c.set(...at(fork - 1), 'water2');
    } else if (kind === 'maul') {
      c.stamp(line([-4], [14], 2), brass);
      c.stamp(shape([8, -6], [15, -6], [15, 6], [8, 6], [9, 3], [9, -3]), iron);
      for (const s of [-1, 1]) c.paint(line([9, 4 * s], [14, 4 * s]), 'gold2');
      c.stamp(c.mask().ellipse(...at(12), 2.3, 2.3), brass);
      c.set(...at(12), 'water1');
    } else if (kind === 'hook') {
      c.stamp(line([-3], [12], 2), shade('gold1', 'wood2', 'wood3'));
      c.stamp(shape([9, -4], [13, -4], [14, 3], [12, 6], [7, 6], [10, 4], [11, 2], [10, -1]), iron);
      c.paint(line([10, -3], [12, -3]), 'gold1');
      c.set(...at(12), 'water1');
    } else {
      const cutlass = kind === 'cutlass' || kind === 'sabre';
      c.stamp(shape([2, -1], [11, -1], [16, cutlass ? -4 : -1], [14, 2], [4, 2]), iron);
      c.paint(line([4, 1], [13, 1]), 'steel1');
      c.paint(line([4, 0], [11, 0]), cutlass ? 'water1' : 'steel3');
      c.stamp(line([2, -3], [2, 3]).union(cutlass ? line([2, 3], [-2, 2]) : line([3, -3], [3, 3])), brass);
      c.stamp(c.mask().ellipse(...at(-2), 1.4, 1.4), 'gold2');
      if (kind === 'sabre') {
        c.stamp(line([3, -3], [-1, -4]).union(line([-1, -4], [-3, -1])), 'gold2');
        c.set(...at(2, 1), 'crimson1');
      }
    }
    if (!dropped) c.stamp(c.mask().ellipse(...p.nearHand, 1.8, 1.7), pole || kind === 'cleaver' ? iron : brass);
  });
}

export const IRONWAKE_GUARDS = {
  'gate-sentry': {
    scale: 1.07, layers: [body(SKIN.dark), kilt(RAMP.water, .78), heavyArmor(), livery('gate'), gate, portcullis, arms('cleaver')],
  },
  'winch-runner': {
    scale: 1, layers: [drum, body(SKIN.tan), tunic(RAMP.teal), lightArmor(), winch, arms('hook')],
  },
  'floodwall-sentry': {
    scale: 1.06, attack: 'thrust', layers: [body(SKIN.tan), tunic(RAMP.teal, { skirt: 1 }), heavyArmor(), livery('wall'), floodwall, arms('trident')],
  },
  'yard-runner': {
    scale: 1, layers: [pennant, body(SKIN.tan), tunic(RAMP.water, { skirt: .55 }), lightArmor(), yard, arms('cutlass')],
  },
  'winch-guard': {
    scale: 1.1, layers: [body(SKIN.dark), tunic(RAMP.teal, { skirt: 1 }), heavyArmor(), livery('winch'), diver, arms('maul')],
  },
  'wall-archer': {
    scale: 1, attack: 'shoot', layers: [quiver, body(SKIN.dark), tunic(RAMP.steel), lightArmor(), lookout, bow(false)],
  },
  'ironwake-captain': {
    scale: 1.08, layers: [body(SKIN.tan), tunic(RAMP.water, { skirt: .95, sleeves: 1.8 }), coat, captain, arms('sabre')],
  },
  'yard-archer': {
    scale: 1, attack: 'shoot', layers: [quiver, body(SKIN.tan), tunic(RAMP.crimson), lightArmor(), gunner, bow(true)],
  },
};
