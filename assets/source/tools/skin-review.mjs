// Offline compositions from shipped frames only. This is also a worked example
// of the optional costume equipment order and the two independent palette swaps.
import { PixelCanvas } from './canvas.mjs';
import { hexToRgba, PALETTE } from './palette.mjs';

const rgb = Object.fromEntries(Object.values(PALETTE).map(hex => [hex, hexToRgba(hex)]));
const byNumber = Object.fromEntries(Object.keys(rgb).map(hex => [parseInt(hex.slice(1), 16), hex]));

// Work on a fresh 64x64 crop, before any tint, flip or scale. Each source pixel
// is visited once. An exception replaces the role, including 'keep' for a stud.
export function applyDye(canvas, name, dye, tables, details) {
  const layer = tables.layers[name.split('/')[0]];
  if (!layer || !dye) return canvas;
  const roles = [];
  for (const [key, offsets] of Object.entries(details[name] ?? {})) {
    for (const offset of offsets) roles[offset] = key;
  }
  const px = canvas.data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3]) {
    const hex = byNumber[(px[i] << 16) | (px[i + 1] << 8) | px[i + 2]];
    const role = roles[i / 4] ?? layer.colors[hex];
    if (role && role !== 'keep') px.set(rgb[tables.palettes[dye].colors[role]], i);
  }
  return canvas;
}

/** Shared compositor for the skins and outfit sheets, including the shop's fixed appearance. */
export function createReviewPose({ manifest, details, frame, tinted }) {
  const g = manifest.actors.gladiator;
  const { dyes, skinEquipment: eyes, weaponSkins: skins } = g;
  const kit = (level, slot) => Object.values(g.gear.templates).find(p => p.level === level && p.slot === slot);
  const one = level => Object.values(g.gear.templates).find(p => p.level === level && p.hands === 1);
  const bodies = {
    male: { suffix: '', skin: 0xeac3a0, hair: 0x5a3418, style: 'hair' },
    female: { suffix: '-female', skin: 0x9f6e4c, hair: 0xe6c06a, style: 'hair-long' },
  };
  const pose = ({ figure = 'male', appearance, level = 30, look, weapon, shield = true, armor, blade, suffix = 'idle/se/0' }) => {
    const body = { ...bodies[figure], ...appearance }, c = new PixelCanvas(64, 64);
    const draw = (id, atlas = g.atlas, tint) => {
      const name = id + '/' + suffix;
      const layer = dyes.layers[id];
      const dye = layer?.target === 'armor' ? armor : blade;
      const art = applyDye(frame(atlas, name), name, dye, dyes, details);
      c.blit(layer && dye ? art : tinted(art, tint), 0, 0);
    };
    const item = typeof weapon === 'string' ? skins.items[weapon] : weapon;
    const hand = item?.layer;
    const order = eyes.poses[suffix];
    const depth = item?.kind === 'bow' ? order.bow : order.weapon;
    const guard = shield && item?.hands !== 2;
    const swapped = look && hand && eyes.armed[look];
    const equipped = (id, atlas) => {
      const fit = look && eyes.replacements[id];
      if (fit) draw(fit, eyes.atlas);
      else draw(id, atlas);
    };
    const drawWeapon = () => {
      const atlas = typeof weapon === 'string' ? skins.atlas : level === 10 ? g.atlas : g.gear.atlas;
      equipped(hand, atlas);
      const grip = eyes.grips[hand];
      if (look && grip) draw(grip, eyes.atlas, body.skin);
    };
    const drawShield = () => level === 10 ? equipped('offhand-shield', g.atlas) : equipped(kit(level, 'offHand').layer, g.gear.atlas);
    if (guard && order.shield === 'back') drawShield();
    if (hand && depth === 'back') drawWeapon();
    draw('body' + body.suffix, g.atlas, body.skin);
    if (look) {
      const head = suffix.startsWith('sleep/') ? null : g.skinHeads[look];
      draw((swapped || g.skinLayers[look])[figure], swapped ? eyes.atlas : g.atlas);
      if (!head?.hidesHair) draw(body.style, g.atlas, body.hair);
      if (head) draw(head.layer);
    } else {
      draw('cloth' + body.suffix, g.atlas, 0x22a39d);
      if (level === 10) {
        draw('armor-heavy');
        if (armor) draw(dyes.boots.templates['heavy-boots'], dyes.boots.atlas);
        draw('accent', g.atlas, 0x22a39d);
        draw('head-helmet');
        draw('head-helmet-crest', g.atlas, 0x22a39d);
      } else {
        for (const slot of ['feet', 'body', 'head']) draw(kit(level, slot).layer, g.gear.atlas);
      }
    }
    if (guard && order.shield === 'front') drawShield();
    const bow = item?.kind === 'bow';
    if (bow && depth === 'front') drawWeapon();
    if (look && ((guard && order.shield === 'front') || (bow && depth === 'front'))) {
      draw(swapped?.sleeve ?? eyes.sleeves[look], eyes.atlas);
    }
    if (hand && !bow && depth === 'front') drawWeapon();
    draw('held');
    return c;
  };
  return { pose, bodies, one };
}

export function reviewSkins({ manifest, details, frame, label, save, tinted }) {
  const g = manifest.actors.gladiator;
  const { dyes, skinEquipment: eyes, weaponSkins: skins } = g;
  const { pose, bodies, one } = createReviewPose({ manifest, details, frame, tinted });
  const colors = Object.keys(dyes.palettes);
  const icon = id => frame('icons', id);
  const box = (c, x, y, w, h, ink) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) c.set(i, j, ink);
  };
  const title = (c, text) => {
    box(c, 0, 0, c.width, 17, 'hall1');
    box(c, 0, 16, c.width, 1, 'sand4');
    label(c, text.toUpperCase(), 7, 6, 'gold1');
    label(c, 'CLOUDIATOR   2.0.3', c.width - 77, 6, 'steel2');
  };
  const pair = (name, sheet) => {
    for (const s of [1, 4]) save('skins-' + name + '-' + s + 'x.png', sheet, s);
  };
  function table(name, heading, columns, rows, height = 64) {
    const left = 84, c = new PixelCanvas(left + columns.length * 64, 32 + rows.length * height);
    title(c, heading);
    box(c, 0, 17, c.width, 15, 'hall4');
    columns.forEach((text, i) => label(c, text, left + i * 64 + 32 - text.length * 2, 22, 'snow1'));
    rows.forEach(([line1, line2, badge, ...cells], r) => {
      const y = 32 + r * height;
      box(c, 0, y, left, height, r % 2 ? 'hall3' : 'dusk3');
      const mid = y + Math.floor(height / 2);
      const top = mid - (badge ? 16 : 6);
      label(c, line1.toUpperCase(), 7, top, 'gold1');
      label(c, line2.toUpperCase(), 7, top + 9, 'snow1');
      if (badge) c.blit(icon(badge), 6, top + 17);
      cells.forEach((cell, i) => {
        const x = left + i * 64;
        box(c, x, y, 64, height, r % 2 ? 'steel2' : 'snow2');
        c.blit(cell, x, y + height - cell.height);
      });
    });
    pair(name, c);
  }

  const themes = ['firebird', 'frostglass', 'wildthorn'];
  const regular = { kind: 'sword', hands: 1, layer: 'weapon-sword' };
  table('weapons', 'Weapon collections   /   both bodies',
    ['ART', 'M IDLE', 'M REAR', 'M WALK', 'M ATTACK', 'F IDLE', 'F REAR', 'F WALK', 'F ATTACK'],
    Object.entries(skins.items).map(([weapon, item]) => {
      const strike = { bow: 'shoot/se/1', spear: 'thrust/se/2' }[item.kind] ?? 'attack/se/2';
      const level = { Firebird: 27, Frostglass: 30, Wildthorn: 25 }[item.theme];
      return [item.theme, item.name, item.icon, frame(skins.atlas, item.layer + '/idle/se/0'),
        ...Object.keys(bodies).flatMap(figure => ['idle/se/0', 'walk/ne/3', 'walk/se/0', strike]
          .map(suffix => pose({ figure, weapon, level, suffix })))];
    }));

  table('dyes', 'Armor and weapon dyes   /   levels 10  22  30',
    ['10 ORIGINAL', '10 DYED', '22 ORIGINAL', '22 DYED', '30 ORIGINAL', '30 DYED', '30 ARMOR ONLY', '30 WEAPON ONLY'],
    colors.map(id => {
      const variants = [10, 22, 30].flatMap(level => {
        const weapon = level === 10 ? regular : one(level);
        return [pose({ level, weapon }), pose({ level, weapon, armor: id, blade: id })];
      });
      return [dyes.palettes[id].name, 'DYE', dyes.palettes[id].icon, ...variants,
        pose({ weapon: one(30), armor: id }), pose({ weapon: one(30), blade: id })];
    }));

  table('coats', 'Pet coats   /   three companions',
    ['ORIGINAL', 'IDLE', 'WALK', 'SIT', 'IDLE NE', 'WALK NE', 'SIT NE'],
    manifest.pets.flatMap(pet => Object.values(pet.coats).map(coat => {
      const cell = name => frame(pet.atlas, name).crop(0, 12, 64, 52);
      return [pet.name, coat.name, coat.icon, cell('pet-' + pet.id + '/idle/se/0'),
        ...['se', 'ne'].flatMap(dir => ['idle', 'walk', 'sit'].map(action =>
          cell(coat.layer + '/' + action + '/' + dir + '/' + (action === 'walk' ? 2 : 0))))];
    })), 52);

  table('costumes', 'Equipment eyes   /   seven costumes   /   both bodies',
    ['EYES OFF', 'SHIELD ONLY', 'WEAPON ONLY', 'REGULAR', 'TWO DYES', 'SKIN AND DYE', 'WALK NE', 'STRIKE', 'THRUST', 'DRAW', 'STOWED', 'DROPPED'],
    Object.keys(g.skinLayers).flatMap((look, i) => Object.keys(bodies).map((figure, j) => {
      const armor = colors[(2 * i + j) % colors.length], blade = colors[(2 * i + j + 5) % colors.length];
      const theme = themes[(i + j) % 3], level = [15, 17, 20, 22, 25, 27, 30][i];
      const sample = opts => pose({ figure, look, level, ...opts });
      const skin = (kind, suffix) => sample({ weapon: theme + '-' + kind, armor, blade, suffix });
      return [look.replaceAll('-', ' '), figure, null, sample({ shield: false }),
        sample({ armor }), sample({ shield: false, weapon: regular, level: 10 }),
        sample({ weapon: one(level) }), sample({ weapon: one(level), blade, armor }),
        skin('sword', 'idle/se/0'), skin('axe', 'walk/ne/3'), skin('axe', 'attack/se/2'),
        skin('spear', 'thrust/se/2'), skin('bow', 'shoot/se/1'), skin('sword', 'eat/se/2'), skin('axe', 'defeat/se/3')];
    })));

  // All 71 poses, including every frame of both source walks and each attack.
  const poses = [...Object.keys(eyes.poses), 'eyes off'];
  const rows = [];
  for (let i = 0; i < poses.length; i += 9) rows.push(poses.slice(i, i + 9));
  const sheet = new PixelCanvas(9 * 64, 17 + rows.length * 76);
  title(sheet, 'Yule Night Watch   /   lantern and weapon depth');
  rows.forEach((row, r) => row.forEach((suffix, i) => {
    const [action] = suffix.split('/');
    const x = i * 64, y = 17 + r * 76;
    box(sheet, x, y, 64, 64, r % 2 ? 'steel2' : 'snow2');
    box(sheet, x, y + 64, 64, 12, 'hall3');
    const weapon = { thrust: 'wildthorn-spear', shoot: 'frostglass-bow', attack: 'firebird-axe' }[action] ?? 'firebird-sword';
    const outfit = suffix === 'eyes off' ? { shield: false } : { weapon, armor: 'blue', suffix };
    sheet.blit(pose({ look: 'yule-night-watch', ...outfit }), x, y);
    label(sheet, suffix.replaceAll('/', ' ').toUpperCase(), x + 4, y + 67, 'gold1');
  }));
  pair('poses', sheet);

  const shop = new PixelCanvas(4 * 116, 17 + 12 * 24);
  title(shop, 'Cosmetics   /   shop icons');
  box(shop, 0, 17, shop.width, shop.height - 17, 'hall3');
  const groups = [Object.values(skins.items), Object.values(dyes.palettes),
    [...Object.values(dyes.packs), ...Object.values(manifest.pets[0].coats)],
    manifest.pets.slice(1).flatMap(p => Object.values(p.coats))];
  groups.forEach((group, i) => group.forEach(({ icon: key, name }, r) => {
    const x = i * 116, y = 17 + 24 * r;
    box(shop, x, y, 116, 24, r % 2 ? 'hall3' : 'dusk3');
    shop.blit(icon(key), x + 5, y + 4);
    const pet = manifest.pets.find(p => key.startsWith('coat-' + p.id + '-'));
    if (pet) label(shop, pet.name.toUpperCase(), x + 26, y + 5, 'steel2');
    label(shop, name.toUpperCase(), x + 26, y + (pet ? 14 : 10), 'gold1');
  }));
  pair('icons', shop);

  const room = manifest.fittingRoom, scenes = new PixelCanvas(504, 17 + 2 * 128);
  title(scenes, 'Fitting room   /   dye hall   /   camp   /   expedition');
  const sets = [
    [30, 'firebird-sword', 'black', 'ember-hound', 'maple'],
    [27, 'frostglass-spear', 'platinum', 'christmas-deer', 'pearl'],
    [25, 'wildthorn-bow', 'jade', 'camp-dog', 'honey'],
  ];
  sets.forEach(([level, weapon, armor, pet, coat], i) => {
    const bg = i < 2 ? frame(room.atlas, i ? room.camp : room.hall)
      : frame(room.expedition.atlas, room.expedition.byLevel[level]).crop(76, 0, 168, 128);
    scenes.blit(bg, i * 168, 17);
    const cx = i === 2 ? 46 : 59;
    bg.paint(bg.mask().ellipse(cx, 110, 24, 3).ellipse(127, 112, 18, 3), 'outline');
    const actor = pose({ level, weapon, armor, figure: i === 1 ? 'female' : 'male' });
    // Nearest-pixel sampling for the preview's 64% person width on a 168px stage.
    const preview = new PixelCanvas(108, 108);
    const nearest = n => Math.floor((n + 0.5) * 64 / 108);
    for (let y = 0; y < 108; y++) for (let x = 0; x < 108; x++) {
      const p = 4 * (nearest(x) + 64 * nearest(y));
      preview.data.set(actor.data.subarray(p, p + 4), 4 * (x + 108 * y));
    }
    bg.blit(preview, cx - 54, 12);
    const buddy = manifest.pets.find(p => p.id === pet);
    bg.blit(frame(buddy.atlas, buddy.coats[coat].layer + '/idle/se/0'), 95, 54, { flipX: true });
    scenes.blit(bg, i * 168, 145);
  });
  pair('room', scenes);
}
