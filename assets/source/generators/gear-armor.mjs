// Original gear study, 15 December 2026. Stamps are in the approved SE idle
// coordinates. Fit the cloth, shoulder, head and each greave to separate joints.
import { PixelCanvas } from '../tools/canvas.mjs';
import { lerp } from './rig.mjs';
import { inks, studio } from './gear-inks.mjs';

const lightKit = level => [15, 20, 25].includes(level);

export function headgear(level, rear, colors) {
  const { c, stamp, finish } = studio(level, undefined, colors);
  if (lightKit(level)) {
    stamp(25, 18,
      '.....hhmmm', '...hhmmmbbmm', '..hmmmbbbbbcc', '.hmmbbbbcccbbc', '.hmbbbcccdddbbc',
      'hmbbbccffkkkccba', 'hmbbcffkkkkiiiia', 'mmbcfffkiiiiiiii', 'mbbcffkiiiiiiiii', 'mbbcffkiiiiiiiii',
      'dbcfkkkiiiiiiiii', 'dccfkkkiiiiiiii', 'dcffkkkiiiiiiii', '.dccffiiiiiiii', '.fcbcccffffkkk',
      '..fcbbabbbbbccf', '...ffccbbbccff', '......fffff');
    if (level === 15) stamp(22, 14, 'a..a', 'ba.ab', '..abcb', '..bcbcb', '...bbctt', '....ctgn');
    if (level === 20) stamp(22, 12, '..c', '..cc.aa', '...cbbb', '...cbaab', '...fcbbbcb', '....fccbcbb', '.....fcccbbb', '......dcc');
    if (level === 25) stamp(20, 12, '.....h', '.....ha', 'h....hab', '.ha...hab', '..ha..hmbc', '...hab.hmba', '...uhabhabbb', '....uuhabbbcc', '.....hhddbb', '......uhhh');
    // The opening reveals the rig's own skin tone, eyes and expression.
    if (rear) {
      stamp(31, 23, 'cccffccba', 'bcccccffb', 'bbcccccff', 'cbbbccccf', 'cccbbbcff', 'fccccccff', 'ffccccff', 'ccfffff', 'bbcccf');
      stamp(28, 27, 'cccf', 'bccccc', 'cbbcccc', '.ccbbcc', '..fccc');
    }
    const hood = finish();
    if (!rear) {
      for (const [y, x, width] of [[25, 34, 5], [26, 33, 6], [27, 33, 6], [28, 34, 5], [29, 34, 4], [30, 35, 2]]) {
        for (let i = 0; i < width; i++) c.clearPixel(x + i, y);
      }
    }
    return hood;
  }
  // A dark eye slit keeps the helmets readable in a one-pixel-per-texel camp view.
  stamp(25, 18,
    '......hmmm', '....hhmmmmmdd', '...hhmmhmmmddd', '..hhmmhhmmmdmdd', '.hmmmhhmmmdmmdk',
    '.hmmmhmmmdmmmdk', 'hmmmdmmdtttttttn', 'mmddddktiiooooii', 'mmdkddktiaaaiaai', 'mdkkdmmtiiiiitii',
    'dkiiihmmdkdkdkdk', 'dkkiihmmdkdkdkdk', 'dkkiidmmkdkdkdk', 'kkkiikmdkdkdkdk', '..k...kdkkdddk', '.......kkkddk');
  if (level === 17) {
    stamp(26, 14, '...aabb', '..abbbcc', '.abcccbcc', 'abcc...bc', 'bc....mcc', 'c.....htm', '......htm', '......htm', '......htm');
    stamp(25, 22, '..hmt', '.hmt', 'hmtttttt', 'mmdddmmd', '.dkhmmd', '.dkhmd');
  }
  if (level === 22) {
    stamp(25, 15, '..hm..hm..hm', '..md..md..md', '..md..md..md', '..hmmmmmmmmmdd', '...dkkmdkkmdkk');
    stamp(24, 21, '...tmmtmmttm', '.hmddmddmddm', '..hmmmmmdkdk', '..mdhmdhmdhd', '..dddkdkkddi', '..kdakbbcc', '..dkdkckkk');
    stamp(32, 27, '...mdmdm', '...cbcbc', '...cabac', '...cbcbc', '....dkk');
  }
  if (level === 27) {
    stamp(18, 9,
      '......aaaaa', '....aaabbbbbb', '..aaabbbbbbbbc', '..abbbccccccbbc', '.abbcc....cccbcc',
      'abcc...aaaaa.ccc', 'bc...aabbbbbbbbbc', '....abbcccccbbbcc', '...abbcc...ccddttn', '..acc......hhttmmnd',
      '...c......hmmdkkdk');
    stamp(23, 19, '...hk..hd', '...hd..hd', '...hmmmhmh', '..hmmmdhhm', '..mmdmdmdmm', '..dmhmddkkk',
      '..ddbddkkmd', '..dmmddkddk', '..dkdkdkdkk', '..mdkkmdkk', '..dkkmdkk', '...k.kdk');
    stamp(28, 21, '..hmmhhm', '..dmhhmmmd', '...hmmmmmmd', '....khhmmmmmm', '...mkiiiiiiii', '...dkiHaaiabi', '...dkkiiiiik', '...mdkdmdmdk', '...mdkdmdmdk', '...dkdkdkdk', '....kkdmdkk');
  }
  if (level === 30) {
    stamp(18, 7,
      '........b.......g', '.......ab.....ggg', '......aab...ggjj...g', '..a..aabb..ggjj..ggg',
      '..ba.aabb.ggjj..ggjj', '..ba.abbbggjj..ggjj', '..bbbabbcgjj.ggjj', '...bbcbbccjggjjj',
      '...cbbcbbccgjjj', '....cbbcbbccjjg', '.....cbbcbbcjgg', '......cccbbcggh', '........ccgmtm');
    stamp(20, 16,
      'y...........hyh', 'yy........hhymy', 'yyt......hhmymd', '.yyt.....hmmydk', '.tyyt...hmhmydd',
      '..tyyt.hmhhmydm', '..yttyyhmmhmydm', '...yyttyhmhmydd', '...ntyytnmhhyhh', '....nntyymgddgg',
      '.....dnnyjgbgjn', '......dnjjgjdnn', '.......ddjjdd');
    stamp(32, 22, '....jyh', '...hgggj', '..jjhgjjd', '..iiiiiji', '..ypjipji', '..iiiiiji', '...mdmdj', '...tdndj', '...tdndj', '....dnd', '.....d');
  }
  if (rear) {
    // A rolled edge, dark nape and vertical ribs replace the visor on the NE turn.
    stamp(33, 23, 'mmmmdkd', 'mmddmdk', 'mdkdmdkk', 'ddkdmdkk', 'ddkdmdkk', 'tttttttn', 'kdkdkkk', 'dkdkdkk', 'kkkkkk', 'dkdkk', 'kdkd');
    if (level === 22) stamp(33, 23, 'dhdhmdk', 'dkdkdkk', 'ckckckk', 'bkbkbk', 'dkdkdk', 'mmdmmd');
    if (level === 27) stamp(32, 23, 'hmmmdddk', 'mdmmddmk', 'ddmdmdkm', 'kdmdmdkk', 'kkdkdkdk', 'hmhththt', 'dkdkdkdk', 'ddkdmdk', 'kkdkdk', 'dkkdk', 'kk');
    if (level === 30) stamp(33, 21, 'hhmdddk', 'hhmdddk', 'hymdmdk', 'mydmmdk', 'ytdmmdkk', 'ntdmmdkk', 'nddmdkkk', 'mmhhmmmd', 'dbbcbbd', 'ddmmdk', 'mmdddk', 'dmmdd', 'dkdk');
  }
  return finish();
}

export function mantle(level, colors) {
  const { stamp, polygon, line, c } = studio(level, undefined, colors);
  if (lightKit(level)) {
    const tips = level === 15 ? [[18, 44], [20, 44], [19, 47]] :
      level === 20 ? [[15, 48], [18, 47], [17, 51], [21, 48], [21, 51]] : [[12, 42], [16, 43], [14, 46], [20, 44], [17, 50], [23, 47]];
    polygon('f', [[30, 32], [24, 32], [22, 36], ...tips, [29, 47], [32, 39]]);
    polygon('c', [[29, 32], [23, 33], [22, 36], ...tips.slice(0, 3), [24, 42]]);
    line('b', 24, 33, level === 25 ? 14 : 19, level === 25 ? 41 : 43);
    if (level === 20) stamp(15, 43, '...ba', '..bc', '..b', 'ab');
    if (level === 25) stamp(14, 38, '.......aaa', '....aabbb', '..aabbcc', 'abbbcc', '..bb');
  } else {
    const length = level === 17 ? 47 : level === 22 ? 49 : level === 27 ? 52 : 54;
    polygon('f', [[30, 30], [24, 31], [22, 40], [16, length], [19, length - 1], [20, length + 1], [24, length - 1], [26, length + 1], [31, length - 2], [36, 34]]);
    polygon('c', [[26, 31], [23, 37], [21, length - 6], [16, length], [20, length - 1], [25, length - 5], [29, 33]]);
    line('b', 24, 34, 21, length - 6);
    polygon('b', [[28, 33], [26, 38], [24, length - 3], [26, length - 6], [28, 41]]);
    if (level === 27) stamp(16, 48, '...t...m', '..th..my', '..t..my', 'th..my');
    if (level === 30) stamp(16, 48, '....a....j', '...a....j', '..ab...jg', '..b...jg...j', '..jjgjg..gj', 'jg..j...j');
  }
  return c;
}

export function coat(level, colors) {
  const chest = studio(level, undefined, colors), arm = studio(level, undefined, colors);
  const { stamp } = chest;
  const light = lightKit(level);
  if (light) {
    stamp(26, 32,
      '...ffccccff', '..accbbcccf', '..dttttttnd', '..ddmmmdmdd', '..mdnmmdmdd', '..kmdtmmddk',
      '..kddntmdkk', '..dkddntdk', '..dkdddntk', '..ikdddknk', '..wwwwwwww', '..etzzgjtw',
      '..fcccbcbf', '..cdbbcbcf', '..bdbbcbccb', '..bdbbcbccf', '..tcttbtntn', '..fnccbcff', '....ncf');
    arm.stamp(23, 32, '...ttnn', '..tmmddn', '.tmmmdkk', '..mmdkk', '..kndd');
    if (level === 15) arm.stamp(24, 32, '..ahaa', '.abbbc', 'abcdfc', '.tddt', '..tt');
    if (level === 20) arm.stamp(22, 30, '.b.....b', '..bc..cc', '..bbcchm', '..cbhmmdd', '..fmddkk', '...nttbn', '....cff');
    if (level === 25) {
      arm.stamp(20, 27, 'a......u', 'ha....ua', '.ha..uab', '..hauabc', '...hamccdy', '..hammdyyb', '...mhhmmbc', '....mmdbb', '.....tbc');
      stamp(31, 34, '..h', '..hha', '..aba', '...b');
    }
  } else {
    stamp(26, 31,
      '...mmmdddk', '..hmmmyttddd', '..kktggjjtkd', '..mmdhmmmhmk', '..dmmdhmhmdk',
      '..kdmmdhdmdk', '..dddmdmdkdd', '..dkddmdkdd', '..kmmdhdmmk', '..kdmmhmddk', '..kkmmmdkk',
      '..ioooiiooi', '..tntngjjtn', '..fkkkijikk', '..mdkccabmd', '..mdkcbbcmd', '..mdkcbbcmd',
      '..tnkcbbctn', '..kkkcbbcik', '.....ctnc', '......cf');
    arm.stamp(23, 31, '...hhmm', '..hmmmmdd', '.hmmmdmdk', '.mmdmdkkk', '.mdkkktn', '..tnnkk');
    if (level === 17) {
      arm.stamp(22, 30, '....bbaa', '...abbbbc', '..abbbccc', '.hmmmdddk', '..hmdmdk', '..tmtmtm');
      stamp(31, 36, '.ta..at', '..tbbt', '...ct');
    }
    if (level === 22) {
      arm.stamp(21, 29, '..hd..hd', '..dk..dk', '..hmmmmdk', '..mmmmdddk', '.hmdhmdhmd', '..dkkkkdd', '..itntnni');
      stamp(31, 34, '..c..c', '.ibcibc', '..cbcb', '...aa', '...bc', '...cc');
    }
    if (level === 27) {
      arm.stamp(20, 28,
        '...hd...hd', '...md...md', '...hhhhhmmd', '..hmmmmmmdd', '.hmhmmmdmdk', '.mmdmmddkkk',
        '.dkkdddkkk', '..hththtt', '..kmmdkk', '...dkkk');
      stamp(30, 34, 'h..h..hm', 'tm.th.td', '.dtmtth', '..dtbd', '...aa', '...bc');
      stamp(26, 45, 'hmkd...htd', 'mdkd...mdd', 'dkkt...ttt', 'tm.k...dd');
    }
    if (level === 30) {
      arm.stamp(20, 28, 'h......yh', 'mhh..yyhd', '.mmhyhhdmh', '..dmmmhmmdd', '.yyhdmmdmdk', '..nnyhhmdkk', '...dnnyhdk', '...mddnmd', '....hddk');
      stamp(30, 34, 'hyt....ty', 'dnyt..yt', 'mdnytty', '..mdgg', '...dy', '...jj');
      arm.stamp(23, 35, 'th..h', '..tth', '....d');
      stamp(26, 45, 'yyd....ytdd', 'nnd....yndk', 'nnd....ynk', 'jjd....jj');
    }
  }
  return { chest: chest.c, shoulder: arm.c };
}

export function footwear(level, far, colors) {
  const { stamp, c } = studio(level, undefined, colors);
  const light = lightKit(level);
  const x = 26;
  const base = light ? ['..tttt', '.bbbcc', '.mdddk', '.mdtnk', '.mddkk', '.dnddk', '.ddkkk', '.mddkkk', '..mmdddd', '..kkkkkk'] :
    ['.hmmmm', '.hmddk', '.hdddk', '.mmdkk', '.htttk', '.mmdkk', '.mmdkk', '.hmddmd', '.mmmmdmd', '..ddkkkk'];
  const shade = { h: 'm', m: 'd', d: 'k', t: 'n', b: 'c' };
  stamp(x, 49, ...base.map(row => far ? [...row].map(k => shade[k] ?? k).join('') : row));
  if (level === 27) stamp(x, 49, '.mmhmd', '.mdahd', '..dbd', '..kk', '..tht');
  if (level === 30) stamp(x, 49, '.yhhy', '.tnnyd', '..ymd', '..thd', '..ynd', '...jd');
  if (level === 22) stamp(x, 50, '..chc', '..kck');
  if (level === 25) stamp(x, 50, '.yyaa', '..yab', '...tb');
  return c;
}

// The rear view shows the fastening and central folds on the inside of the
// trailing silhouette. Each mantle terminates above its matching boot trim.
export function backPanel(level, colors) {
  const { stamp, polygon, line, c } = studio(level, undefined, colors);
  const hem = { 15: 45, 17: 47, 20: 49, 22: 48, 25: 46, 27: 51, 30: 52 }[level];
  polygon('f', [[24, 33], [36, 32], [37, hem - 4], [34, hem - 2], [30, hem - 1], [26, hem - 2], [22, hem]]);
  polygon('c', [[25, 33], [35, 33], [34, hem - 4], [31, hem - 3], [28, hem - 2], [23, hem - 2]]);
  line('b', 28, 35, 25, hem - 4, 2);
  line('b', 33, 35, 32, hem - 4);
  line('n', 24, hem - 2, 34, hem - 4);
  stamp(26, 32, 'ttmmmmmmmt', '..tttttt', '...tnnt');
  if (level === 15) stamp(28, 35, '..a.a', '..bbb', 'ab.bb', '..bb', '...t');
  if (level === 17) stamp(27, 36, 'tmttmt', '.gttg', '..tt', '..tt', '..tn');
  if (level === 20) stamp(26, 38, '....b', '...ab', '..babb', '.baabb', '..aabb', '...bb');
  if (level === 22) stamp(26, 35, 'mdmmmmmd', 'kdbdkbdk', 'kdcbcbdk', 'kdbaabdk', 'dkbccbkd', '.ddbbdd', '..dddd');
  if (level === 25) stamp(27, 35, '...h', '..hhb', '.hhabb', '..hab', '...b');
  if (level === 27) stamp(27, 36, '.hmh', '.m.k', '.m.hhh', '.hmh.m', '...m.m', '.hmhhh', '.m.m', '.m.m', '.hmh');
  if (level === 30) stamp(25, 36, '....g', '..g.j.g', '...gjg', '.gjghgjg', '.jghyhgj', '..jghgj', '...jjj', 'gg..j..g', '..gjjjg');
  return c;
}

// Nearest-neighbour inverse sampling keeps a continuous edge at -45 degrees.
// The outer tips of the plume fold in on the final, prone defeat pose.
export function place(c, src, [cx, cy], [ox, oy], rotation, mirror = false, folded = false) {
  const sign = mirror ? -1 : 1;
  const a = rotation * Math.PI / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const originX = Math.round(cx), originY = Math.round(cy);
  if (!rotation) {
    c.blit(src, originX - (mirror ? src.width - 1 - ox : ox), originY - oy, { flipX: mirror });
    return;
  }
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const dx = x - originX, dy = y - originY;
    let u = sign * (dx * cos + dy * sin), v = dy * cos - dx * sin;
    if (folded && rotation === -45) {
      if (u < -7) u = -7 + (u + 7) * 1.6;
      if (v < -9) v = -9 + (v + 9) * 1.5;
    } else if (folded) {
      if (u < -6) u = -6 + (u + 6) * 2.4;
      if (v < -7) v = -7 + (v + 7) * 3;
    }
    const color = src.get(Math.round(ox + u), Math.round(oy + v));
    if (color) c.set(x, y, color);
  }
}

// The last defeat frame leaves just five pixels behind the crown. Lay the
// ornaments along the floor rather than losing the plumes at the frame edge.
export function fallenCrest(level, c, head, colors) {
  const { stamp } = studio(level, c, colors);
  const x = Math.round(head[0]) - 11, y = Math.round(head[1]);
  if (level === 15) stamp(x, y + 4, '..aatg', '.abc', 'abc', '..abc', '.ab', 'a');
  if (level === 17) stamp(x, y - 1, '..bbt', '.abct', 'abc', 'ab', '.bc', '..c');
  if (level === 20) stamp(x, y + 3, '...abc', '..abc', '..bbc', '.abbc', 'abb', 'bc');
  if (level === 22) stamp(x + 1, y - 5, 'hmm', 'ddd', '..d', 'hmm', 'ddd', '..d', 'hmm', 'ddd');
  if (level === 25) stamp(x, y + 3, 'h...a', '.haaab', '..hhmb', '.haab', 'haah', '..h');
  if (level === 27) stamp(x, y - 1, '...ab', '..abb', '.abbc', 'abbca', 'abcab', 'abcab', 'bcab', 'bcab', 'b.cb', 'c..c');
  if (level === 30) stamp(x, y - 6, 'g', 'gj', '.gj.g', '.gjgj', '..gjj', '..jg', '...j', '..cbj', '.abbj', 'abcby', '.bcbyy', 'abcyyt', 'bcyy', 'cyy');
  c.outlineAll();
}

export function gearHead(level, kind, colors) {
  const front = headgear(level, false, colors), back = headgear(level, true, colors);
  return ({ p, pose, view, part }) => {
    if (pose.face === 'sleep') return;
    part('head', c => {
      place(c, view === 'back' ? back : front, p.head, [33, 26], pose.rotate, false, true);
      if (pose.rotate === -90) fallenCrest(level, c, p.head, colors);
    });
  };
}

// The upper rows follow the knee and the lower rows stay locked to the sole.
// On a bent leg the cuff turns with the shin, independently of the toe.
export function gearBoots(level, kind, colors) {
  const ink = inks(level, colors);
  const boots = [footwear(level, true, colors), footwear(level, false, colors)];
  return ({ p, part, pose }) => {
    if (pose.face === 'sleep') return;
    for (const [i, side] of ['far', 'near'].entries()) {
      const knee = p[side + 'Knee'], ankle = p[side + 'Ankle'];
      const [ax, ay] = ankle;
      // Avoid skewing the five-pixel cuff for sub-pixel lateral movement.
      const angle = Math.abs(knee[0] - Math.round(ax)) < 1 ? 0 : Math.atan2(knee[0] - ax, ay - knee[1]);
      // Use the same rounded ground line for both soles in a planted stance.
      const sole = Math.round(ay + 1.5);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const boot = boots[i];
      part(side + 'Leg', c => {
        if (angle) c.paint(c.mask().limb(...knee, ax, ay, 4, 4), ink.k);
        for (let y = Math.floor(ay) - 10; y <= Math.ceil(ay) + 4; y++) {
          for (let x = Math.floor(ax) - 10; x <= Math.ceil(ax) + 10; x++) {
            const dx = x - Math.round(ax), dy = y - (sole - 1);
            const u = Math.round(dx * cos + dy * sin), v = Math.round(dy * cos - dx * sin);
            const greave = v <= -1 ? boot.get(28 + u, 57 + v) : null;
            const toe = dy >= -1 ? boot.get(28 + dx, 57 + dy) : null;
            if (toe || greave) c.set(x, y, toe || greave);
          }
        }
        c.outlineAll();
      });
    }
  };
}

function sleeve(c, ctx, side, ink, shoulder) {
  const { p, pose, view } = ctx;
  const near = side === 'near';
  const sh = p[side + 'Shoulder'], elbow = p[side + 'Elbow'], hand = p[side + 'Hand'];
  const lit = near ? PixelCanvas.shade(ink.m, ink.d, ink.k) : PixelCanvas.shade(ink.d, ink.k, ink.o);
  c.paint(c.mask().limb(...sh, ...elbow, 4.9, 4.1).limb(...elbow, ...hand, 4.2, 3.5), lit);
  c.paint(c.mask().ellipse(...hand, 2, 2), lit);
  const band = lerp(elbow, hand, 0.3);
  // One trim band across the forearm. Its axis follows the elbow bend.
  const across = [(hand[1] - elbow[1]) / 3, (elbow[0] - hand[0]) / 3];
  c.paint(c.mask().line(band[0] - across[0], band[1] - across[1],
    band[0] + across[0], band[1] + across[1]), near ? ink.t : ink.n);
  c.set(...band, near ? ink.y : ink.t);
  if (near) place(c, shoulder, sh, [pose.rotate === -90 ? 24 : 28, 34], pose.rotate, view === 'back');
  else c.paint(c.mask().ellipse(...sh, 3.8, 3), lit);
  c.outlineAll();
}

export function gearCoat(level, kind, colors) {
  const ink = inks(level, colors);
  const { chest, shoulder } = coat(level, colors);
  const cape = mantle(level, colors);
  const panel = backPanel(level, colors);
  return ctx => {
    const { p, pose, view, part } = ctx;
    if (pose.face === 'sleep') return;
    part('back', c => {
      if (pose.rotate === -90) {
        // Pool the cloak under the fallen shoulders, along the ground.
        c.paint(c.mask().polygon([[17, 51], [30, 51], [41, 58], [35, 57], [31, 59], [20, 58], [11, 59]]), ink.f);
        c.paint(c.mask().line(13, 57, 30, 56, 2), ink.c);
        c.paint(c.mask().line(15, 58, 28, 57), ink.t);
      } else {
        place(c, cape, p.neck, [32, pose.rotate ? 35 : 33], pose.rotate);
        if (view === 'back') place(c, panel, p.neck, [32, 33], 0);
      }
      c.outlineAll();
    });
    for (const side of ['far', 'near']) {
      part(side + 'Arm', c => sleeve(c, ctx, side, ink, shoulder));
    }
    part('torso', c => {
      c.paint(ctx.shapes.torso, ink.k);
      if (pose.rotate) place(c, chest, p.hip, [32, 44], pose.rotate);
      else {
        // Belt at hip height. The upper rows follow the lean, and the hanging
        // plates follow the thigh line, including seated and lunging poses.
        const knees = lerp(p.nearKnee, p.farKnee, 0.5);
        for (let y = 30; y <= 51; y++) {
          const t = Math.min(1, (y - 33) / 11);
          const below = Math.max(0, y - 44) / 7;
          const dx = Math.round(p.hip[0] + pose.lean * (1 - t) + below * (knees[0] - p.hip[0])) - 32;
          const ty = Math.round(p.hip[1] + y - 44 - pose.breath * (1 - t) - (pose.seat ? below * 3 : 0));
          for (let x = 26; x <= 39; x++) {
            const color = chest.get(x, y);
            if (color) c.set(x + dx, ty, color);
          }
        }
      }
      c.outlineAll();
    });
  };
}
