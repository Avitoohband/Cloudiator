// The Aerie watch wears Veyr's colours. The runner carries two fangs, the guard
// a slit-eyed shield and the caller a coal fire in a fork of charred wood.
import { PixelCanvas } from '../tools/canvas.mjs';
import { body, kilt, RAMP } from './outfits.mjs';
import { GROUND, lerp, torsoPolygon } from './rig.mjs';

const iron = { hi: 'steel3', mid: 'steel4', lo: 'gray4', deep: 'shadow' };
const brass = PixelCanvas.shade('gold1', 'wood1', 'wood3');
const basalt = PixelCanvas.shade('steel3', 'gray4', 'shadow');
const threads = PixelCanvas.shade('crimson1', 'crimson2', 'crimson3');
const rag = { hi: 'hall7', mid: 'hall6', lo: 'shadow', deep: 'outline' };
const ink = {
  x: 'outline', s: 'shadow', d: 'gray4', m: 'steel3', l: 'steel2',
  b: 'wood3', c: 'wood2', g: 'wood1', h: 'gold1', a: 'gold2',
  t: 'crimson3', r: 'crimson2', p: 'crimson1', f: 'fire3',
  w: 'canvas1', n: 'canvas2', k: 'canvas3', u: 'hall6', v: 'hall7',
  E: 'fire1', O: 'fire3',
};

// Pixel clusters locked to the head joint. The masks turn with the fall.
function mask(x0, y0, rows) {
  return ({ p, pose, part }) => part('head', c => {
    const angle = pose.rotate * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const [hx, hy] = p.head.map(Math.round);
    // Tuck the raised horn against the shoulder as the head settles.
    const cx = pose.rotate === -90 ? hx + 2 : hx;
    const cy = pose.rotate === -90 ? hy - 2 : hy;
    for (let y = -16; y <= 16; y++) for (let x = -16; x <= 16; x++) {
      const cell = rows[Math.round(y * cos - x * sin) + y0]?.[Math.round(x * cos + y * sin) + x0];
      if (!cell || cell === '.') continue;
      const eye = cell === 'E' || cell === 'O';
      const color = eye && pose.face === 'closed' ? 'outline' : eye && pose.face === 'hurt' ? 'fire4' : ink[cell];
      c.set(cx + x, cy + y, color);
    }
    c.outlineAll();
  });
}

const runnerMask = mask(12, 10, [
  '..hga...............',
  '...hffag...prr......',
  '....gcfffapprrtt....',
  '.....bcgafrrtttrr...',
  '...g..bcgrrppprrrt..',
  '....gaabbpggaaggrt..',
  '.....hggbcbbtggagt..',
  '......bgagsdxxbbggg.',
  '......tbcmdsxxxxxxbx',
  '......trbxssOxxxxOE.',
  '......trtxxsOEEOxxx.',
  '......trrrxxxssdmmd.',
  '......trpprrxxdddsx.',
  '......trrppprrxxsx..',
  '.....prtrrrrrrrtxx..',
  '.....rrrttttrrrrt...',
  '......tttrppprrt....',
  '.........trrrt......',
]);

const guardMask = mask(11, 12, [
  '..h..............h...',
  '..wg............hb...',
  '...ng.....h....ngb...',
  '...whb...hah...ng....',
  '....ngbbcgaacbhgb....',
  '....wngghgbfaggbb....',
  '.....ngcggbfgcgmdb...',
  '.....mbcgmmbcmmmdd...',
  '.....ddgllmggdmmds...',
  '....mmcghhgmhgmdggc..',
  '....mdabbbcghaggbbb..',
  '....dsgdxxxbgcbxxxx..',
  '....mdgdsOEExbxEOxs..',
  '....mgggsxxxmglxxxd..',
  '....dgbbdddmmdmmdmd..',
  '....dsbdslmdxdxdxdx..',
  '.....sbdsmddxdxdxd...',
  '......bxxddmddddd....',
  '........xssgcccbs....',
  '..........sssxs......',
]);

const ashMask = mask(10, 12, [
  '..............h.....',
  '...........hgag.....',
  '.........ggbbc......',
  '........gcbxss......',
  '.......vbbsvuds.....',
  '......vuusuggcdc....',
  '.....vuusghwnnnnk...',
  '....vuuugwwnkkwwnn..',
  '....uuugwwwxssnknk..',
  '....usugwnxxxxxxnkx.',
  '....ssugbwxxOExknkE.',
  '...vussbcwnxxOknwkx.',
  '...uushagswnnknwwnk.',
  '...ussbgxswkxxkwknn.',
  '..usssxxxxkxxknkxk..',
  '..ssshaxxssxkkk.....',
  '.usssgcbsxxkk.......',
  '.sssbcbgusxx........',
  '....bsucgbss........',
]);

// Local axes for armour, cloth and the weapons in the two hands.
function axes(c, [x, y], angle) {
  const a = angle * Math.PI / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const at = (dx, dy) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
  const poly = (...points) => c.mask().polygon(points.map(([dx, dy]) => at(dx, dy)));
  const line = (x1, y1, x2, y2, w = 1) => c.mask().line(...at(x1, y1), ...at(x2, y2), w);
  return { at, poly, line };
}

function livery(kind) {
  return ctx => {
    const { part, p, pose } = ctx;
    const guard = kind === 'guard', caller = kind === 'caller';
    part('torso', c => {
      c.stamp(c.mask().polygon(torsoPolygon(ctx)), guard ? basalt : caller ? 'hall6' : 'wood3');
      const { line, poly, at } = axes(c, p.hip, pose.rotate);
      c.paint(poly([-5,-9], [1,-6], [5,-9], [1,-3]), guard ? brass : threads);
      c.paint(line(-3,-7,1,-5), 'gold2');
      c.set(...at(1,-5), 'fire1');
      c.paint(line(-4,-2,3,-2,2), 'shadow');
      c.paint(line(0,-2,0,-2,2), 'gold2');
      if (caller) {
        c.stamp(poly([-1,-1], [3,-1], [4,7], [1,11], [-1,7]), 'pennant2');
        c.paint(line(0,1,1,7), 'wood1');
        c.set(...at(1,8), 'gold1');
      }
    });
    for (const side of ['near', 'far']) {
      const sh = p[side + 'Shoulder'], hand = p[side + 'Hand'];
      part(side + 'Arm', c => {
        const { poly, line } = axes(c, sh, pose.rotate);
        if (guard) {
          c.stamp(poly([pose.rotate ? -4 : -6,-3], [-4,-2], [1,-2], [4,2], [2,5], [-4,5]), brass);
          c.paint(line(-5,2,2,2), 'wood3');
          c.paint(line(-3,3,0,3), 'gold2');
          c.paint(line(-4,1,-2,-1), 'gold1');
        } else {
          c.stamp(c.mask().ellipse(...sh, 3.1, 2.5), caller ? brass : threads);
        }
        const start = lerp(p[side + 'Elbow'], hand, .2);
        c.stamp(c.mask().limb(...start, ...hand, guard ? 5 : 4, 3.5), guard ? basalt : brass);
      });
      if (!caller) part(side + 'Leg', c => {
        const knee = p[side + 'Knee'], ankle = p[side + 'Ankle'];
        c.stamp(c.mask().limb(...knee, ...lerp(knee, ankle, .75), guard ? 5 : 4, 3), guard ? basalt : 'wood3');
        c.paint(c.mask().limb(...knee, ...lerp(knee, ankle, .2), 4, 3), guard ? brass : threads);
        c.set(...lerp(knee, ankle, .65), guard ? 'steel2' : 'wood1');
      });
    }
  };
}

function pennant({ p, part, pose }) {
  if (pose.rotate) return;
  part('back', c => {
    const { poly, line } = axes(c, p.neck, -pose.breath * 4);
    c.stamp(poly([1,-2], [-7,-1], [-13,-4], [-21,-4], [-14,0], [-19,0], [-15,3], [-8,3], [-1,5]), threads);
    c.paint(line(-13,-2,-7,1), 'fire3');
  });
}

function mantle({ p, part, pose }) {
  if (pose.rotate) return;
  part('back', c => {
    const { poly, line, at } = axes(c, p.neck, 0);
    c.stamp(poly([5,0], [8,17], [1,19], [-4,22], [-7,18], [-15,19], [-11,14], [-14,14], [-9,8], [-8,2], [-5,0]), 'hall6');
    c.paint(poly([-7,4], [-11,16], [-8,15], [-6,18], [-3,14]), 'shadow');
    c.paint(line(-8,4,-11,12), 'wood1');
    c.paint(line(-12,17,-7,16), 'wood2');
    c.set(...at(-9,13), 'gold2');
  });
}

function talons({ part, p, pose }) {
  const blade = (c, grip, angle) => {
    const { poly, line } = axes(c, grip, angle);
    c.stamp(line(0,-4,0,2,2), brass);
    c.stamp(poly([-2,-3], [-1,-7], [2,-11], [7,-12], [4,-10], [2,-6], [2,-3], [4,-2], [-3,-2]), 'steel3');
    c.paint(poly([-2,-4], [-1,-7], [2,-11], [7,-12], [3,-10], [0,-6], [0,-4]), 'fire2');
    c.paint(line(-2,-2,2,-2), 'wood1');
  };
  if (pose.weapon === 'dropped') {
    part('back', c => blade(c, [43, GROUND - 4], 78));
    part('back', c => blade(c, [34, GROUND - 3], -105));
    return;
  }
  const swing = pose.weaponAngle === 30 ? 94 : 180 - pose.weaponAngle;
  part('weapon', c => blade(c, p.nearHand, pose.weaponAngle > 155 && pose.nearArm[0] !== 140 ? -70 : swing));
  part('shield', c => blade(c, p.farHand, 28));
}

function shield({ part, p, pose }) {
  if (pose.offhand === 'dropped') {
    part('back', c => {
      c.stamp(c.mask().ellipse(21, GROUND - 2, 9, 3), brass);
      c.paint(c.mask().ellipse(21, GROUND - 3, 7, 1.6), 'crimson3');
      c.paint(c.mask().ellipse(21, GROUND - 3, 2, 1.5), 'fire3');
    });
    return;
  }
  part('shield', c => {
    const { poly, line, at } = axes(c, [p.farHand[0] + (p.farHand[1] < 24 ? 6 : 1), p.farHand[1] - 1], 0);
    c.stamp(poly([-6,-7], [1,-11], [7,-7], [6,4], [1,11], [-5,6]), brass);
    c.paint(poly([-4,-6], [1,-9], [5,-6], [4,3], [1,8], [-3,4]), 'crimson3');
    c.stamp(poly([-4,-2], [1,-5], [5,-2], [1,3]), 'fire3');
    c.paint(line(-1,-2,2,-2,2), 'fire1');
    c.paint(line(1,-4,1,1), 'outline');
    c.set(...at(0,-3), 'white');
  });
}

function grip(c, hand) {
  c.stamp(c.mask().ellipse(...hand, 1.9, 1.8), brass);
}

// At victory both hands are already above the brow. Tip the haft outwards and
// shorten the butt to keep the face clear and the blade inside the frame.
function cleaver({ part, p, pose }) {
  const dropped = pose.weapon === 'dropped';
  let angle = 180 - pose.weaponAngle;
  if (dropped) angle = 90;
  else if (pose.weaponAngle === 30) angle = 103;
  else if (pose.weaponAngle === 182) angle = -60;
  else if (pose.weaponAngle >= 155 && pose.nearArm[0] < 40) angle = -40 + angle * .5;
  else if (pose.weaponAngle >= 150 && pose.weaponAngle < 180) angle = 45;
  part(dropped ? 'back' : 'weapon', c => {
    const { line, poly } = axes(c, dropped ? [40, GROUND - 3] : p.nearHand, angle);
    c.stamp(line(0,-12,0,pose.weaponAngle === 182 ? 1 : 4,2), brass);
    c.stamp(poly([-3,-13], [0,-17], [5,-19], [4,-12], [6,-7], [2,-8], [0,-11], [-3,-9]), basalt);
    c.paint(poly([5,-19], [4,-13], [6,-7], [3,-9], [2,-16]), 'fire3');
    c.paint(line(4,-17,3,-14), 'gold1');
    if (!dropped) grip(c, p.nearHand);
  });
}

function brazier({ part, p, pose }) {
  const dropped = pose.weapon === 'dropped';
  let angle = 180 - pose.weaponAngle;
  if (dropped) angle = 90;
  else if (pose.weaponAngle === 30) angle = 106;
  else if (pose.weaponAngle === 182) angle = -62;
  else if (pose.nearArm[0] < 30 && pose.weaponAngle >= 155) angle = -28 + angle * .6;
  else if (pose.weaponAngle >= 140) angle = 49;
  part(dropped ? 'back' : 'weapon', c => {
    const { line, poly, at } = axes(c, dropped ? [39, GROUND - 3] : p.nearHand, angle);
    const butt = pose.weaponAngle === 182 ? 1 : 8;
    c.stamp(line(0,-13,0,butt,2), brass);
    c.paint(line(1,-11,1,butt-2), 'wood3');
    c.stamp(poly([-5,-20], [-2,-16], [2,-16], [5,-20], [4,-14], [0,-10], [-4,-14]), brass);
    c.paint(line(-2,-14,2,-14), 'wood3');
    if (dropped) return;
    grip(c, p.nearHand);
    const [x, y] = at(0,-16);
    const fire = axes(c, [x, y], 0);
    c.stamp(fire.poly([-3,0], [0,-7], [2,-3], [4,-4], [3,1], [1,3], [-2,2]), 'fire4');
    c.paint(fire.poly([-2,1], [0,-5], [1,-1], [3,-2], [2,2], [0,3]), 'fire2');
    c.paint(fire.line(0,-1,0,1), 'fire1');
  });
}

export const AERIE_GUARDS = {
  'cinder-runner': {
    scale: .98, layers: [body(iron), kilt(RAMP.crimson, .5), pennant, livery('runner'), runnerMask, talons],
  },
  'hatch-guard': {
    scale: 1.08, layers: [body(iron), kilt(RAMP.crimson, .75), livery('guard'), guardMask, shield, cleaver],
  },
  ashcaller: {
    scale: 1, attack: 'thrust', layers: [body(rag), kilt(rag, 1.15), mantle, livery('caller'), ashMask, brazier],
  },
};
