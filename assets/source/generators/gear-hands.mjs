// Native-scale stamps from Avi's approved 15 December progression sheet. The
// resting grip is the pivot in the source art. Add hands only to held items.
import { studio } from './gear-inks.mjs';
import { add, dirVec, GROUND } from './rig.mjs';

function shieldArt(level, reverse, colors) {
  const { c, stamp, polygon, oval, line, finish } = studio(level, undefined, colors);
  const round = level === 15 || level === 20 || level === 30;
  if (round) {
    oval('n', 44, 42, level === 30 ? 8 : 6, level === 30 ? 10 : 8);
    oval('t', 43.5, 41, level === 30 ? 7.5 : 5.5, level === 30 ? 9 : 7);
    oval('k', 44, 42, level === 30 ? 6.5 : 5, level === 30 ? 8 : 6);
    oval('c', 44, 42, level === 30 ? 5.5 : 4, level === 30 ? 7 : 5);
    if (level === 15) {
      stamp(40, 37, '...ya', '..aab', '.atbbb', '..tbb', '.tygt', '..tn', '..nc', '..nt', '..nt');
    } else if (level === 20) {
      stamp(40, 36, '.....a', '....ab', '..b.abb', '..bbacb', '.bbbabc', 'bcbaabb', 'ccaapbc', 'ccappac', '.caabcc', '..ccc');
    } else {
      stamp(37, 33,
        '.....hymh', '...hyhhhhhh', '..yjddggdjjj', '.ytcfgggcfcjd', 'jtbcfjgjfcccd', 'jtcjbfjfcgjcd',
        'jdcfjhhhgjfck', 'jdcchpgghccck', 'jggjhgyphjggd', 'jdccjgggjccck', 'jdcfjhhhjgfck', 'jtcjbfgfcgjcd',
        'dtbcfjgjfcccd', '.dtccjgjfccd', '..dtdgjgjjd', '...dtyjynd', '.....djd');
    }
  } else {
    const rim = level === 25 ? [[43, 31], [50, 38], [48, 46], [44, 52], [38, 46], [37, 38]] :
      level === 27 ? [[37, 32], [41, 32], [44, 30], [47, 32], [51, 32], [50, 46], [44, 53], [38, 47]] :
      [[38, 34], [44, 32], [50, 34], [49, 45], [44, 51], [39, 46]];
    polygon('m', rim);
    line('h', 38, 34, 38, 44);
    polygon('k', [[39, 35], [44, 33], [49, 35], [48, 45], [44, 50], [40, 46]]);
    polygon('c', [[40, 36], [44, 34], [48, 36], [47, 44], [44, 48], [41, 44]]);
    if (level === 17) {
      stamp(40, 35, '.ttttttt', '.bttbttb', '.bttbttb', '.bttbttb', '.qttbtqb', '..ttttt', '..tgggt', '..nnjnn', '...tnt', '...tnt', '....t');
    } else if (level === 22) {
      stamp(39, 34, 'htdhtdhtdt', 'dmmdmmdmmd', 'hmmmmmmmmd', '..kmkkmk', '..kbbbk', '..baabb', '.cbaabc', '.cbabc', '..cbc', '..mhmm', '...md', '....d');
      stamp(39, 44, 't.......t', '.md...md', '..md.md', '...mdm', '....d');
    } else if (level === 25) {
      stamp(38, 32, '.....h', '....hha', '...hyhab', '..hyhhabb', '.hyhahabbb', 'hyyabhabbba', 'myabchabbaa', 'dmabchabaa',
        '.dabcaaaba', '..bccaabb', '..bcaaabb', '...bcabb', '...bcabb', '....bab', '....ybb', '.....y');
    } else {
      stamp(37, 31,
        '......h', 'hmm..hmh..hmm', 'hdmhmmhmmhmdm', 'hkkdhmmmdhkkm', 'hmmhdddddhmmm', 'hmdkkmmmkdddm',
        'hmkkkaaakkddm', 'hmkkahkbakddm', 'hmkkakkkbkddm', 'hmkkakahbkddm', 'hmkkbkahbkddm', 'hmkkbaakbkddm',
        '.mdkbkkkbkdm', '.mdkbbkbbkdm', '..mdkbbbkdm', '...mdkckdm', '....mdbdm', '.....mhm', '......m');
    }
  }
  if (reverse) {
    // Keep each kit's rim and silhouette around the shadowed boards and straps.
    const face = c.opaqueMask();
    const { c: boards, stamp: rivets, line: strap } = studio(level, undefined, colors);
    for (let x = 35; x <= 52; x++) strap(x % 4 === 0 ? 'k' : 'w', x, 30, x, 52);
    for (const y of [39, 44]) {
      strap('n', 37, y, 50, y, 2);
      strap('d', 37, y + 1, 50, y + 1);
      rivets(40, y, 'h......m');
    }
    face.forEach((x, y) => {
      if (face.has(x - 1, y) && face.has(x + 1, y) && face.has(x, y - 1) && face.has(x, y + 1)) {
        c.set(x, y, boards.get(x, y));
      }
    });
  }
  return finish();
}

function weaponArt(level, kind, colors) {
  const { c, stamp, line, polygon } = studio(level, undefined, colors);
  if (kind === 'sword') {
    const x = level === 30 ? 11 : level === 27 ? 13 : 15;
    const y = level === 30 ? 15 : level === 27 ? 16 : 19;
    line('w', 25, 40, 30, 48, 2);
    line('t', 25, 41, 29, 47);
    polygon('d', [[x, y], [x + 5, y + 4], [28, 39], [24, 41], [x + 1, y + 7]]);
    polygon('h', [[x, y], [x + 4, y + 5], [26, 40], [24, 41], [x + 1, y + 7]]);
    line('H', x + 1, y + 3, 24, 40);
    line(level === 30 ? 'j' : 'b', x + 4, y + 6, 26, 39);
    if (level === 30) {
      stamp(12, 20, '...g', '..mg', '..ygj', '..hyjg', '...yhjg', '....hhj');
      stamp(19, 34, '.........g', '......gggj', '......gjd', '.....jjd', 'y...pgj', 'ty.gjj', 'ntpgbg', '..djj', '..gjd', '.gjd', '..d');
    } else if (level === 27) {
      stamp(15, 22, '..a', '.abh', '..bah', '..mab', '...ma', '...mbb', '....ba');
      stamp(19, 35, '..........h', '.......hmmh', '......habb', '.....hbbd', '....hmd', '..hmmam', '..hmbmh', 'hmmbd', 'dmmd', 'd');
    } else {
      line('n', 21, 42, 30, 37, 2);
      line('t', 20, 42, 29, 37);
      stamp(24, 38, '.yt', 'ybt', '.n');
    }
    stamp(29, 47, 'ttn', 'nbt', '.n');
  } else if (kind === 'spear') {
    line('w', 18, 15, 31, 56, 2);
    line('t', 18, 15, 31, 56);
    line('n', 24, 35, 26, 40, 2);
    if (level === 27) {
      stamp(11, 3, '..H', '..hh', '..hhm', '..hahm', '..habhm', '..habbhm', '..mhbbhmh', '..mhbbmmh', 'h..mhbmmd.h',
        '.mh.mhbm.mm', '.hmhmhhmmm', '..hmmmahm', '....dmhmd', '.....mmm', '.....tbn', '......mt', '......bn');
      stamp(12, 18, '..aabbaa', 'abbcccbb', '...bcb', '...fc');
      stamp(29, 53, 'mbm', '.mh', '.dm', '..h');
    } else {
      stamp(14, 6, '..h', '..hm', '..hbm', '..habm', '.mhbbm', '..mhbbmh', '..dhhmm', '...mhm', '...dmt', '....nt');
      line('b', 21, 24, 22, 28);
      stamp(16, 17, '...hbb', '.bbcc', 'bc');
    }
  } else if (kind === 'axe') {
    line('w', 17, 24, 30, 49, 2);
    line('e', 17, 24, 30, 49);
    if (level === 15) {
      stamp(10, 20, '..t', '..tt..h', '...tt.hm', '...dttmmhd', '...dtjmmmhht', '..hmmtkmmt', '..hmmmmdt', '..hmtmd', '..hmtm', '..hmd', '...h');
    } else if (level === 20) {
      stamp(9, 18, '.........b', '.....h...bc', '......h.bbb', '.....hmmcc', '.....hdmmccmmh', '...hhmddmmbbh', '..hmcdmjjdch',
        '.hmccbdjdch', '.hcbacmmd', 'hcbabcmd', 'hbaaacm', 'hhabbc', '.hbbc', '..h');
    } else {
      stamp(8, 16, '......h.......h', '......ha....ha', '......ha...haa', '......hab.hab', '.......habab', '....hh.habb.hh',
        '....hahymmhhab', '..hhabbmtmmab', '.hhabcckhmab', 'hhabbcmmmdc', 'haabccmmbc', 'haabbhabc', 'hbbahab',
        '.hbahb', '..hab', '...h');
    }
    stamp(28, 47, 'ttn', 'nbt', '.n');
  } else if (kind === 'bow') {
    const x = level === 30 ? 53 : 51;
    const y = level === 30 ? 18 : 22;
    const points = [[x, y], [x - 1, y + 4], [x - 6, y + 9], [42, 36], [41, 42], [44, 49], [x, 55], [x, 58]];
    for (let i = 1; i < points.length; i++) line('k', ...points[i - 1], ...points[i], 3);
    for (let i = 1; i < points.length; i++) line('m', ...points[i - 1], ...points[i], 2);
    for (let i = 1; i < points.length; i++) line('t', ...points[i - 1], ...points[i]);
    stamp(40, 39, 'ttn', 'dtn', 'ddd', 'ttn', 'mmd', '.dn');
    if (level === 30) {
      stamp(43, 19, '.........hgg', '........hjj', '.......hjj', '...t..hjm', '...tyhjdd', '..tyhggd', '.tyygjd', 'tyygjd', 'yyjgd', 'jjgd', 'jgd', 'jd');
      stamp(43, 48, 'jh', 'jgh', 'djjh', 'njjhh', '..jgyyy', '..djgyyy', '....djyyy', '.....djg', '.......djh', '........djg', '.........hj');
      stamp(41, 35, '.j..t', '..hy', '..jg', '..jb', '..jg', '..jj');
    } else if (level === 25) {
      stamp(43, 23, '......yh', '.....yha', '...yhaab', '.hyhabb', 'yhabbb', 'habbc', 'hbc', 'bc');
      stamp(44, 48, 'yh', 'hya', '.yha', '..yha', '...yhb', '....yyh');
    } else if (level === 20) {
      stamp(43, 22, '.......b', '......ab', '.....abb', '...cabb', '..cabcc', '..aabc', '.abc', 'ab');
      stamp(44, 48, 'bc', 'abc', '.abc', '..bbc', '....bb');
    } else {
      stamp(44, 24, '....ht', '...hbt', '..hbt', '.hbt', 'hb');
      stamp(45, 50, 'tb', '.tb', '..tb', '...t');
    }
  }
  return c;
}

// The rest angles follow the painted shafts (rig degrees from straight down).
const REST = { sword: 209, axe: 208, spear: 198, bow: 180 };

export function placement({ p, pose, view }, kind, restAngle = REST[kind]) {
  if (pose.weapon === 'dropped') {
    if (kind === 'bow') return [[35, GROUND + 1], 90, true];
    if (kind === 'spear') return [[18, GROUND - 4], 90, false];
    return [[35, GROUND - (kind === 'axe' ? 6 : 3)], 90, false];
  }
  if (pose.weapon === 'stowed') {
    if (kind === 'sword') return [add(p.neck, [-9, -2]), 46, false];
    if (kind === 'bow') return [add(p.neck, [2, 4]), 215, true];
    return [add(p.neck, [0, 7]), kind === 'axe' ? 214 : 206, false];
  }
  const back = view === 'back';
  if (kind === 'bow') return [p.farHand, 180, back || !!pose.bow];

  // Carry clear of the face with the arm down. Follow the rig's full arc
  // on swings and thrusts. Breath alone shouldn't shimmer the blade edges.
  let angle = pose.weaponAngle;
  if (pose.nearArm[0] <= 20 && angle >= 160) {
    const sway = Math.abs(angle - 176) <= 2 ? 0 : (angle - 176) / 2;
    angle = restAngle + sway;
  }
  return [add(p.nearHand, [-0.5, -0.75]), back ? 360 - angle : angle, back];
}

// Inverse nearest-neighbour rotation keeps the pixel edges opaque. At the
// boundary, let long shafts slide through the fist and foreshorten other
// shapes about their grip. Leave one pixel for the outline plus two clear.
export function placeArt(c, art, kind, hand, angle, flip, restAngle = REST[kind], margin = 3) {
  const [gx, gy] = kind === 'bow' ? [41, 42] : [27, 43];
  const [hx, hy] = hand.map(Math.round);
  const sign = flip ? -1 : 1;
  const rotation = (sign * restAngle - angle) * Math.PI / 180;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const [dx, dy] = dirVec(angle, 1);
  let scale = 1, slide = 0;
  const max = 63 - margin;
  function fit(origin, offset, axis) {
    const edge = offset < 0 ? margin : max;
    if (origin + offset >= margin && origin + offset <= max) return;
    if (kind === 'spear') slide = Math.max(slide, (origin + offset - edge) / axis);
    else scale = Math.min(scale, (edge - origin) / offset);
  }
  art.opaqueMask().forEach((x, y) => {
    const u = (x - gx) * sign, v = y - gy;
    fit(hx, u * cos - v * sin, dx);
    fit(hy, u * sin + v * cos, dy);
  });
  const x0 = hx - slide * dx, y0 = hy - slide * dy;
  for (let y = margin; y <= max; y++) for (let x = margin; x <= max; x++) {
    const u = (x - x0) / scale, v = (y - y0) / scale;
    const sx = Math.round(gx + sign * (u * cos + v * sin));
    const sy = Math.round(gy - u * sin + v * cos);
    const ink = art.get(sx, sy);
    if (ink) c.set(x, y, ink);
  }
  return (x, y) => {
    const u = (x - gx) * sign, v = y - gy;
    return [x0 + scale * (u * cos - v * sin), y0 + scale * (u * sin + v * cos)];
  };
}

// Dedicated horizontal pixels keep the two-pixel shaft smooth through the lunge.
// Leave room for the tip to advance between wind-up and contact.
function thrustArt(level, { line, stamp }, x, y, angle) {
  const tip = Math.min(60, x + 18);
  const tail = Math.max(3, tip - (level === 27 ? 48 : 44));
  const rise = Math.tan((90 - angle) * Math.PI / 180);
  const at = col => y + Math.round((col - x) * rise);
  line('w', tail, at(tail), tip - 6, at(tip - 6), 2);
  line('t', tail, at(tail), tip - 6, at(tip - 6));
  stamp(tail, at(tail), 'mht', 'dnt');
  if (level === 27) {
    stamp(tip - 14, at(tip - 12) - 4,
      '....h', '.a..mh', '..b.hm.hhh', '..bmmhhhaahhh', 'tnhmmmhabbbbmmH',
      '.nbddmmmbbmm', 'ab..dm.mmm', 'c...mh', '....h');
  } else {
    stamp(tip - 11, at(tip - 8) - 3,
      '.....h', '..b.hmh', '..bhmmhhhm', 'tndmhhaabbmh', '.b.dmmbmm', 'bc..ddm');
  }
}

export function gearWeapon(level, kind, colors) {
  const art = weaponArt(level, kind, colors);
  const bow = kind === 'bow';
  return ctx => {
    const { pose, p, part, view } = ctx;
    if (pose.weapon === 'none') return;
    const held = pose.weapon === 'hand';
    const bowSlot = view === 'front' ? 'shield' : 'farArm';
    part(held ? (bow ? bowSlot : 'weapon') : 'back', c => {
      const tools = studio(level, c, colors);
      const { stamp, line, finish } = tools;
      const [hand, angle, flip] = placement(ctx, kind);
      const [x, y] = hand.map(Math.round);
      const thrust = held && kind === 'spear' && angle >= 90 && angle <= 100;
      const at = thrust ? thrustArt(level, tools, x, y, angle) : placeArt(c, art, kind, hand, angle, flip);
      if (bow) {
        const tip = level === 30 ? 53 : 51;
        const top = at(tip, level === 30 ? 18 : 22), bottom = at(tip, 58);
        if (pose.bow === 'nock' || pose.bow === 'draw') {
          const [nx, ny] = p.nearHand;
          line('v', ...top, nx, ny);
          line('v', nx, ny, ...bottom);
          line('e', nx, ny, x + 7, y);
          stamp(x + 6, y - 1, 'v', 'uuH', 'v');
          stamp(nx, ny - 1, 'b', 't', 'b');
        } else c.paint(c.mask().line(...top, ...bottom).subtract(c.opaqueMask()), 'steel2');
        if (held) stamp(x - 2, y - 1, '.hmm', 'mmdd', 'ddkk');
      } else if (held) stamp(x - 2, y - 1, '.hmmd', 'hmddk', 'mddkk', '.mdk');
      finish();
    });
  };
}

export function gearShield(level, kind, colors, costume = false) {
  const face = shieldArt(level, false, colors), reverse = shieldArt(level, true, colors);
  return ({ p, pose, part, view }) => {
    const mode = pose.offhand;
    if (mode === 'none') return;
    if (mode === 'back') {
      part('back', c => c.blit(reverse, Math.round(p.neck[0]) - (costume ? 36 : 40), Math.round(p.neck[1]) - 36));
    } else if (mode === 'dropped') {
      // Foreshorten the fallen shield into the plane of the ground.
      part('back', c => {
        for (let y = -4; y <= 4; y++) c.blit(face.crop(35, 42 + 3 * y, 18, 1), costume ? 3 : 13, GROUND - (costume ? 14 : 1) + y);
        c.outlineAll();
      });
    } else {
      const raised = mode === 'raised', back = view === 'back';
      const x = Math.min(53, Math.round(p.farHand[0] + (back ? (costume ? -6 : -4) : raised ? 2 : 3.5)));
      const y = Math.round(p.farHand[1] - (raised ? 2 : 0));
      part('shield', c => c.blit(back ? reverse : face, x - 44, y - 42));
    }
  };
}
