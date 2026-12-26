#!/usr/bin/env node
// Writes the art-review evidence images in docs/operations/art-review/ from the shipped atlases:
// one contact sheet per gladiator loadout (every frame of every animation, 2x), NPCs, creatures,
// effects, icons, and full renders of all four maps with sample actors.
//   node assets/source/tools/review-sheets.mjs
// With --appearance it writes only the appearance checkpoint sheets (male and female bodies with each hair
// style, idle and walk, 1x and 4x, in several colour sets, plus armour alignment) to <dir>, by default
// node_modules/.cache/appearance-sheets (not committed):
//   node assets/source/tools/review-sheets.mjs --appearance [dir]
// With --pets it writes only the camp dog and Supporter icon sheets, at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --pets [dir]
// With --pet <id> as well it writes that companion's sheet (pets-<id>-1x.png and -4x.png), its reward icon beside the dog's:
//   node assets/source/tools/review-sheets.mjs --pets [dir] --pet christmas-deer
// With --season-pass it writes the banner art, reward icons, and hound in all facings at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --season-pass [dir]
// With --camp-scenery it writes the optional holiday props, animal poses and civilian samples at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --camp-scenery [dir]
// With --skins it writes weapon skins, dyes, pets, costume overlays, poses, icons, the fitting room and the
// Christmas checkpoint at 1x and 4x, to docs/operations/art-review/skins by default:
//   node assets/source/tools/review-sheets.mjs --skins [dir]
// Outfit comparisons, equipped poses and Supporter Shop portraits at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --outfits [dir]
// Tier gear on both bodies, mixed pieces and level 27 vs 30 at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --gear [dir]
// House styles, mixed upgrades and guest visits at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --house [dir]
// Camp menu icons on the idle and selected rail at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --menus [dir]
// Schedule raid backdrops, card compositions, portraits and all new poses:
//   node assets/source/tools/review-sheets.mjs --schedart [dir]
// Prebuilt Schedule cards and foe portraits, labelled by manifest key at 1x and 4x:
//   node assets/source/tools/review-sheets.mjs --cardsheet [dir]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PixelCanvas } from './canvas.mjs';
import { decodePng, encodePng } from './png.mjs';
import { reviewSkins } from './skin-review.mjs';
import { reviewHouse } from './house-review.mjs';
import { reviewSchedule } from './schedart-review.mjs';

/** Multiply tint, as the runtime does with Phaser setTint. */
function tinted(img, tint) {
  if (!tint) return img;
  const out = new PixelCanvas(img.width, img.height);
  out.data.set(img.data);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = Math.round((out.data[i] * ((tint >> 16) & 255)) / 255);
    out.data[i + 1] = Math.round((out.data[i + 1] * ((tint >> 8) & 255)) / 255);
    out.data[i + 2] = Math.round((out.data[i + 2] * (tint & 255)) / 255);
  }
  return out;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const ASSETS = join(ROOT, 'public', 'assets');
const flag = process.argv.indexOf('--appearance');
const APPEARANCE = flag >= 0;
const petFlag = process.argv.indexOf('--pets');
const PETS = petFlag >= 0;
const companionFlag = process.argv.indexOf('--pet');
const COMPANION = companionFlag >= 0 ? process.argv[companionFlag + 1] : 'camp-dog';
const seasonFlag = process.argv.indexOf('--season-pass');
const SEASON_PASS = seasonFlag >= 0;
const sceneryFlag = process.argv.indexOf('--camp-scenery');
const SCENERY = sceneryFlag >= 0;
const skinsFlag = process.argv.indexOf('--skins');
const SKINS = skinsFlag >= 0;
const outfitsFlag = process.argv.indexOf('--outfits');
const OUTFITS_DIR = join(ROOT, 'docs', 'operations', 'art-review', 'outfits');
const gearFlag = process.argv.indexOf('--gear');
const GEAR = gearFlag >= 0;
const houseFlag = process.argv.indexOf('--house');
const HOUSE = houseFlag >= 0;
const menusFlag = process.argv.indexOf('--menus');
const MENUS = menusFlag >= 0;
const schedartFlag = process.argv.indexOf('--schedart');
const cardsheetFlag = process.argv.indexOf('--cardsheet');
const suppliedDir = index => process.argv[index + 1] && !process.argv[index + 1].startsWith('--') ? process.argv[index + 1] : null;
const OUT = outfitsFlag >= 0
  ? resolve(suppliedDir(outfitsFlag) ?? OUTFITS_DIR)
  : cardsheetFlag >= 0
  ? resolve(suppliedDir(cardsheetFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'cardsheet'))
  : schedartFlag >= 0
  ? resolve(suppliedDir(schedartFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'schedart'))
  : MENUS
  ? resolve(suppliedDir(menusFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'menus'))
  : HOUSE
  ? resolve(suppliedDir(houseFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'house'))
  : GEAR
  ? resolve(suppliedDir(gearFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'gear'))
  : SKINS
  ? resolve(suppliedDir(skinsFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'skins'))
  : SCENERY
  ? resolve(suppliedDir(sceneryFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'camp-scenery'))
  : SEASON_PASS
  ? resolve(suppliedDir(seasonFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'season-pass'))
  : PETS
  ? resolve(suppliedDir(petFlag) ?? join(ROOT, 'docs', 'operations', 'art-review', 'pets'))
  : APPEARANCE
  ? resolve(suppliedDir(flag) ?? join(ROOT, 'node_modules', '.cache', 'appearance-sheets'))
  : join(ROOT, 'docs', 'operations', 'art-review');
mkdirSync(OUT, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ASSETS, 'manifest.json'), 'utf8'));
const sheets = {};
function frame(key, name) {
  if (!sheets[key]) {
    const def = manifest.atlases[key];
    const img = decodePng(readFileSync(join(ASSETS, def.image)));
    const c = new PixelCanvas(img.width, img.height);
    c.data.set(img.rgba);
    sheets[key] = { c, frames: JSON.parse(readFileSync(join(ASSETS, def.data), 'utf8')).frames };
  }
  const f = sheets[key].frames[name].frame;
  return sheets[key].c.crop(f.x, f.y, f.w, f.h);
}
function upscale(c, s) {
  const big = new PixelCanvas(c.width * s, c.height * s);
  for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) {
    const k = (y * c.width + x) * 4;
    for (let dy = 0; dy < s; dy += 1) for (let dx = 0; dx < s; dx += 1) big.data.set(c.data.subarray(k, k + 4), ((y * s + dy) * big.width + x * s + dx) * 4);
  }
  return big;
}
function grid(rows, cell, bg) {
  const cols = Math.max(...rows.map(r => r.length));
  const c = new PixelCanvas(cols * cell[0], rows.length * cell[1]);
  for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) c.set(x, y, (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? bg[0] : bg[1]);
  rows.forEach((row, r) => row.forEach((img, i) => { if (img) c.blit(img, i * cell[0], r * cell[1]); }));
  return c;
}
const save = (name, c, s = 2) => { const big = upscale(c, s); writeFileSync(join(OUT, name), encodePng(big.width, big.height, big.data)); console.log(name, big.width, big.height); };

const g = manifest.actors.gladiator;
// Each sheet uses runtime-style multiply tints: [skin, cloth/accent/crest, hair].
const loadouts = {
  'sword-shield': [['body', 'cloth', 'hair', 'accent', 'weapon-sword', 'offhand-shield', 'held'], [0xffffff, 0x22a39d, 0x5a3418]],
  'axe-light-hood': [['body', 'cloth', 'armor-light', 'accent', 'head-hood', 'weapon-axe', 'offhand-shield', 'held'], [0xcf9a74, 0xbd3429, 0x2a2024]],
  'spear-heavy-helmet': [['body', 'cloth', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-spear', 'held'], [0x9f6e4c, 0xf2b43d, 0x2a2024]],
  'bow-light': [['body', 'cloth', 'hair', 'armor-light', 'accent', 'weapon-bow', 'held'], [0x7a5038, 0x6a4fb8, 0xe6c06a]],
};
const tintKey = new Map(g.layers.map(l => [l.id, l.tint]));

// Small bitmap labels keep the checkpoint sheets entirely offline and on the same integer pixel grid.
const FONT = {
  A: '010/101/111/101/101', B: '110/101/110/101/110', C: '011/100/100/100/011',
  D: '110/101/101/101/110', E: '111/100/110/100/111', F: '111/100/110/100/100', G: '011/100/101/101/011',
  H: '101/101/111/101/101', I: '111/010/010/010/111', K: '101/101/110/101/101', L: '100/100/100/100/111',
  M: '101/111/111/101/101', N: '101/111/111/111/101', O: '010/101/101/101/010',
  P: '110/101/110/100/100', Q: '010/101/101/110/011', R: '110/101/110/101/101', S: '011/100/010/001/110',
  T: '111/010/010/010/010', U: '101/101/101/101/111', V: '101/101/101/101/010', W: '101/101/111/111/101',
  X: '101/101/010/101/101', Y: '101/101/010/010/010',
  0: '111/101/101/101/111', 1: '010/110/010/010/111', 2: '110/001/010/100/111',
  3: '110/001/010/001/110', 4: '101/101/111/001/001', 5: '111/100/110/001/110',
  6: '011/100/111/101/111', 7: '111/001/010/010/010', 8: '111/101/111/101/111', 9: '111/101/111/001/110',
  J: '111/001/001/101/010', Z: '111/001/010/100/111', '.': '000/000/000/000/010',
  '/': '001/001/010/100/100', '-': '000/000/111/000/000',
};
const label = (c, text, x, y, ink = 'outline') => [...text].forEach((ch, i) => (FONT[ch] ?? '').split('/').forEach((row, ry) =>
  [...row].forEach((bit, rx) => { if (bit === '1') c.set(x + i * 4 + rx, y + ry, ink); })));
/** A 64x74 cell: a one-line label, then the image 10 px down. */
const cell = (name, img, flipX = false, dx = 0, dy = 0) => {
  const c = new PixelCanvas(64, 74);
  label(c, name, 2, 2);
  c.blit(img, dx, 10 + dy, { flipX });
  return c;
};

if (outfitsFlag >= 0) {
  const { reviewOutfits } = await import('./outfit-review.mjs');
  const before = decodePng(readFileSync(join(OUTFITS_DIR, 'before', 'idle-2531af02.png')));
  const details = JSON.parse(readFileSync(join(ASSETS, g.dyes.details), 'utf8'));
  reviewOutfits({ manifest, details, frame, label, save, tinted, before });
  process.exit(0);
}

if (cardsheetFlag >= 0) {
  const { scheduleRosters } = await import('../generators/schedule-cards.mjs');
  const { atlas, cards, foes } = manifest.scheduleCards;
  function paper(w, h) {
    const sheet = new PixelCanvas(w, h);
    return sheet.paint(sheet.mask().rect(0, 0, w, h), 'hall1');
  }
  function place(sheet, key, id, mid, y, ink, boss = false) {
    const image = frame(atlas, key);
    const tile = new PixelCanvas(image.width + 2, image.height + 2);
    tile.paint(tile.mask().rect(0, 0, tile.width, tile.height), boss ? 'gold3' : 'dusk5');
    tile.paint(tile.mask().rect(1, 1, image.width, image.height), boss ? 'hall7' : 'dusk3');
    sheet.blit(tile.blit(image, 1, 1), mid - tile.width / 2, y);
    label(sheet, id.toUpperCase(), mid - id.length * 2, y + tile.height + 5, ink);
  }
  const views = paper(4 * 228, Math.ceil(Object.keys(cards).length / 4) * 129);
  Object.entries(cards).forEach(([id, key], i) => {
    place(views, key, id, (i % 4) * 228 + 114, Math.floor(i / 4) * 129 + 6, 'menuGold2');
  });

  // Show repeats as they appear in the picker. The gold frame marks the boss.
  const { expeditions, dungeons, depths, raids } = scheduleRosters(manifest.raidArt);
  const left = { ...expeditions, ...raids };
  for (const [id, raid] of Object.entries(manifest.raidArt.cards)) {
    if (raid.partyOnly) left[id + ' / party only'] = raid.partyOnly;
  }
  const right = { ...dungeons, ...depths };
  const portraits = paper(840, Math.max(Object.keys(left).length, Object.keys(right).length) * 100);
  for (const [col, group] of [left, right].entries()) {
    Object.entries(group).forEach(([site, list], row) => {
      const x = col * 420, y = row * 100;
      label(portraits, site.toUpperCase(), x + 9, y + 6, 'menuGold2');
      list.forEach((id, i) => {
        const boss = i === list.length - 1 && (col === 1 || Object.hasOwn(raids, site));
        place(portraits, foes[id], id, x + 42 + i * 84, y + 16, boss ? 'gold1' : 'menuBlue1', boss);
      });
    });
  }
  for (const scale of [1, 4]) {
    save(`cards-${scale}x.png`, views, scale);
    save(`foes-${scale}x.png`, portraits, scale);
  }
  process.exit(0);
}

if (schedartFlag >= 0) {
  reviewSchedule({ manifest, frame, label, save });
  process.exit(0);
}

if (MENUS) {
  const { atlas, icons } = manifest.menus;
  const rows = Object.entries(icons);
  const c = new PixelCanvas(244, 21 + rows.length * 26);
  const panel = (x, y, w, h, fill) => c.paint(c.mask().rect(x, y, w, h), fill);
  panel(0, 0, c.width, c.height, 'hall1');
  label(c, 'CAMP / REST', 10, 6, 'menuPaper1');
  label(c, 'CAMP / SELECTED', 130, 6, 'menuPaper1');
  rows.forEach(([id, name], i) => {
    const y = 17 + 26 * i;
    const sprite = frame(atlas, name);
    panel(5, y, 114, 24, 'hall3');
    panel(125, y, 114, 24, 'menuWood1');
    panel(126, y + 1, 112, 22, 'menuShade');
    panel(125, y + 1, 2, 22, 'menuGold1');
    const title = ({ gladiator: 'My gladiator', inventory: 'Inventory and shops' })[id] ?? id;
    for (const dx of [0, 120]) {
      c.blit(sprite, 10 + dx, y + 3);
      label(c, title.toUpperCase(), 32 + dx, y + 10, dx ? 'menuGold1' : 'menuBlue1');
    }
  });
  for (const scale of [1, 4]) save(`menus-${scale}x.png`, c, scale);
  process.exit(0);
}

if (HOUSE) {
  function sprite(key, name) {
    const image = frame(key, name);
    return { image, anchor: sheets[key].frames[name].anchorPx };
  }
  reviewHouse({ manifest, sprite, label, save, tinted });
  process.exit(0);
}

// Shipped gear frames use the body's exact animation suffix and are shared by both bodies.
if (GEAR) {
  const gear = g.gear;
  const items = Object.values(gear.templates);
  const sets = { 15: 'SLATEWATER', 17: 'SILTGATE', 20: 'CINDERSTEP', 22: 'ASHVAULT', 25: 'STORMGLASS', 27: 'SKYCHAIN', 30: 'SUNBREAK' };
  const bodies = [
    { name: 'MALE', suffix: '', hairLayer: 'hair', skin: 0xffffff, cloth: 0xbd3429, hair: 0x5a3418 },
    { name: 'FEMALE', suffix: '-female', hairLayer: 'hair-long', skin: 0x9f6e4c, cloth: 0x22a39d, hair: 0xe6c06a },
  ];
  function pose(body, level, hands, action = 'idle', dir = 'se', { head = level, feet = level } = {}) {
    const piece = (slot, tier = level) => items.find(item => item.level === tier && item.slot === slot);
    const weapon = hands ? items.find(item => item.level === level && item.hands === hands) : null;
    if (action === 'attack') action = g.attackVariants[weapon.kind] ?? action;
    // Show the two opposite strides, full extension for blades and spears, and the drawn bow.
    const index = { walk: dir === 'se' ? 0 : 3, attack: 2, thrust: 2, shoot: 1 }[action] ?? 0;
    const suffix = manifest.animations[g.animations[action][dir]].frames[index].slice('body'.length);
    const c = new PixelCanvas(64, 64);
    const draw = id => c.blit(tinted(frame(g.atlas, id + suffix), body[tintKey.get(id)]), 0, 0);
    draw('body' + body.suffix);
    draw('cloth' + body.suffix);
    if (action === 'sleep') {
      draw(body.hairLayer);
      draw('accent');
    } else {
      const parts = [piece('feet', feet), piece('body'), piece('head', head)];
      if (weapon?.hands === 1) parts.push(piece('offHand'));
      if (weapon) parts.push(weapon);
      for (const part of parts) c.blit(frame(gear.atlas, part.layer + suffix), 0, 0);
    }
    draw('held');
    return c;
  }

  // Keep each 64px pose on its native grid with labels outside the frame.
  function sheet(name, title, columns, rows) {
    const c = new PixelCanvas(64 * (columns.length + 1), 28 + 64 * rows.length);
    c.paint(c.mask().rect(0, 0, c.width, c.height), 'outline');
    label(c, title, 6, 5, 'gold1');
    columns.forEach((text, i) => label(c, text, 96 + i * 64 - text.length * 2, 18, 'steel1'));
    rows.forEach(([top, bottom, ...poses], i) => {
      const y = 28 + i * 64;
      label(c, top, 6, y + 25, 'gold1');
      label(c, bottom, 6, y + 34, 'steel1');
      c.paint(c.mask().rect(64, y, c.width - 64, 64), i % 2 ? 'steel2' : 'snow2');
      poses.forEach((img, j) => c.blit(img, (j + 1) * 64, y));
    });
    for (const scale of [1, 4]) save(`gear-${name}-${scale}x.png`, c, scale);
  }
  for (const body of bodies) {
    sheet(body.name.toLowerCase(), `GEAR   ${body.name}`,
      ['ARMOUR', 'IDLE SE', 'IDLE NE', 'WALK SE', 'WALK NE', 'ATTACK 1H', 'IDLE 2H', 'ATTACK 2H', 'SLEEP'],
      Object.entries(sets).map(([tier, name]) => {
        const level = Number(tier);
        return [`LEVEL ${tier}`, name, pose(body, level, 0), pose(body, level, 1), pose(body, level, 1, 'idle', 'ne'),
          pose(body, level, 1, 'walk'), pose(body, level, 1, 'walk', 'ne'), pose(body, level, 1, 'attack'),
          pose(body, level, 2), pose(body, level, 2, 'attack'), pose(body, level, 1, 'sleep')];
      }));
  }
  const mix = { head: 27, feet: 15 };
  sheet('mixed', 'SKYCHAIN HELM 27   SUMMIT PLATE 30   REEDWALK BOOTS 15',
    ['BOOTS 30', 'BOOTS 15', 'IDLE 1H', 'WALK 1H', 'ATTACK 1H', 'IDLE 2H', 'ATTACK 2H'],
    bodies.map(body => {
      const mixed = (hands, action) => pose(body, 30, hands, action, 'se', mix);
      return [body.name, 'MIXED', pose(body, 30, 0, 'idle', 'se', { head: 27 }), mixed(0), mixed(1),
        mixed(1, 'walk'), mixed(1, 'attack'), mixed(2), mixed(2, 'attack')];
    }));
  sheet('27-vs-30', 'SKYCHAIN 27   VS   SUNBREAK 30',
    ['27 BLADE', '30 BLADE', '27 SPEAR', '30 BOW'],
    bodies.flatMap(body => ['idle', 'walk', 'attack'].map(action => [body.name, action.toUpperCase(),
      ...[1, 2].flatMap(hands => [27, 30].map(level => pose(body, level, hands, action)))])));
  process.exit(0);
}

// Civilian row: the idle frame reused for each member of the evening crowd (the camp's own animals left in 2.0.7).
if (SCENERY) {
  const { crowdNpcIds } = manifest.campLife;
  const civilians = crowdNpcIds.map(id => {
    const npc = manifest.actors.npcs.find(entry => entry.id === id);
    return frame(npc.atlas, manifest.animations[npc.animations.idle.se].frames[0]);
  });
  const life = grid([civilians], [64, 64], ['grass2', 'grass3']);
  const season = manifest.campSeasonal.christmas;
  const props = [...new Set(season.props.map(p => p.frame))].map(name => frame(season.atlas, name));
  const centered = props.map(img => new PixelCanvas(80, 80).blit(img, Math.floor((80 - img.width) / 2), 76 - img.height));
  const christmas = grid([centered.slice(0, 3), centered.slice(3, 6), centered.slice(6)], [80, 80], ['grass2', 'grass3']);
  for (const [name, sheet] of [['camp-life', life], ['christmas', christmas]]) {
    save(`${name}-1x.png`, sheet, 1);
    save(`${name}-4x.png`, sheet, 4);
  }
  process.exit(0);
}

// ----------------------------------------------------------------- Christmas skins checkpoint (--skins only)
// One row per look: each Christmas skin on each body with each hair style. Columns: idle SE and NE, every SE walk frame, and
// asleep. Layers are drawn as the game draws a skin (manifest notes): the body, the costume, the hair unless the head piece
// hides it, the head piece, held; asleep the head piece comes off and the hair shows. Bodies and hair use creation tints.
if (SKINS) {
  const details = JSON.parse(readFileSync(join(ASSETS, g.dyes.details), 'utf8'));
  reviewSkins({ manifest, details, frame, label, save, tinted });
  const CHRISTMAS = { 'saturnalia-reveler': ['SATURNALIA', 'REVELER'], 'frostbell-legionary': ['FROSTBELL', 'LEGIONARY'], 'yule-night-watch': ['YULE NIGHT', 'WATCH'] };
  // Male: tan skin, brown hair. Female: brown skin, blond hair (SKIN_TONES and HAIR_COLOURS in the shared appearance options).
  const BODIES = { male: { layer: 'body', skin: 0xeac3a0, hair: 0x5a3418 }, female: { layer: 'body-female', skin: 0x9f6e4c, hair: 0xe6c06a } };
  const HAIRS = { short: 'hair', long: 'hair-long', ponytail: 'hair-ponytail', bald: null };
  const order = new Map(g.layers.map((layer, i) => [layer.id, i]));
  const look = (skin, body, hair, asleep) => {
    const head = asleep ? null : g.skinHeads[skin] ?? null;
    const layers = [BODIES[body].layer, g.skinLayers[skin][body], 'held'];
    if (hair && !head?.hidesHair) layers.push(hair);
    if (head) layers.push(head.layer);
    return layers.sort((a, b) => order.get(a) - order.get(b));
  };
  const compose = (layers, tints, bodyFrame) => {
    const c = new PixelCanvas(64, 64);
    for (const l of layers) c.blit(tinted(frame(g.atlas, bodyFrame.replace(/^body\//, `${l}/`)), tints[tintKey.get(l)]), 0, 0);
    return c;
  };
  const frames = (action, dir) => manifest.animations[g.animations[action][dir]].frames;
  const columns = [['IDLE SE', frames('idle', 'se')[0], false], ['IDLE NE', frames('idle', 'ne')[0], false],
    ...frames('walk', 'se').map((name, i) => [`WALK SE ${i}`, name, false]), ['SLEEP', frames('sleep', 'se')[0], true]];
  const rows = [];
  for (const [skin, title] of Object.entries(CHRISTMAS)) for (const [body, tints] of Object.entries(BODIES)) {
    for (const [hairName, hair] of Object.entries(HAIRS)) {
      const heading = new PixelCanvas(64, 74);
      [...title, body.toUpperCase(), hairName.toUpperCase()].forEach((text, i) => label(heading, text, 2, 2 + i * 8));
      rows.push([heading, ...columns.map(([name, bodyFrame, asleep]) => cell(name, compose(look(skin, body, hair, asleep), tints, bodyFrame)))]);
    }
  }
  const sheet = grid(rows, [64, 74], ['sand1', 'sand2']);
  save('skins-christmas-1x.png', sheet, 1);
  save('skins-christmas-4x.png', sheet, 4);
  process.exit(0);
}

// ----------------------------------------------------------------- companion and cosmetic checkpoints
if (PETS || SEASON_PASS) {
  const [layers, [skin, cloth, hair]] = loadouts['sword-shield'];
  const tints = { skin, cloth, hair };
  const rows = [];
  const companionId = SEASON_PASS ? manifest.looks['ember-hound'].pet : COMPANION;
  const pet = manifest.pets.find(entry => entry.id === companionId);
  if (!pet) throw new Error(`unknown companion ${companionId}`);
  for (const [action, dirs] of Object.entries(pet.animations)) {
    for (const dir of ['se', 'sw', 'ne', 'nw']) {
      const { source, flipX } = manifest.directions[dir];
      const gladiator = new PixelCanvas(64, 64);
      const idle = manifest.animations[g.animations.idle[source]].frames[0];
      for (const layer of layers) gladiator.blit(tinted(frame(g.atlas, idle.replace(/^body\//, `${layer}/`)), tints[tintKey.get(layer)]), 0, 0);
      const animation = manifest.animations[dirs[source]];
      rows.push([
        cell(`GLADIATOR ${dir.toUpperCase()}`, gladiator, flipX),
        ...animation.frames.map((name, i) => cell(`${action.toUpperCase()} ${dir.toUpperCase()} ${i}`, frame(pet.atlas, name), flipX)),
      ]);
    }
  }
  if (SEASON_PASS) {
    const looks = Object.entries(manifest.looks).map(([id, look]) => ({ ...look, label: id.replaceAll('-', ' ').toUpperCase() }));
    rows.push(looks.map(look => cell(look.label, frame('icons', manifest.icons[look.icon]), false, 24, 24)));
    rows.push(looks.filter(look => look.banner).map(look => cell(look.label, frame('looks', look.banner), false, 16, 8)));
  } else {
    const [lookId, look] = Object.entries(manifest.looks).find(([, entry]) => entry.pet === companionId) ?? [];
    rows.push([
      look ? cell(lookId.replaceAll('-', ' ').toUpperCase(), frame('icons', manifest.icons[look.icon]), false, 24, 24)
        : cell('BANNER', frame('icons', manifest.icons['supporter-banner']), false, 24, 24),
      cell('DOG', frame('icons', manifest.icons['camp-dog']), false, 24, 24),
    ]);
  }
  const sheet = grid(rows, [64, 74], ['sand1', 'sand2']);
  const prefix = SEASON_PASS ? 'season-pass' : companionId === 'camp-dog' ? 'pets' : `pets-${companionId}`;
  save(`${prefix}-1x.png`, sheet, 1);
  save(`${prefix}-4x.png`, sheet, 4);
  process.exit(0);
}

// ----------------------------------------------------------------- appearance checkpoint (--appearance only)
if (APPEARANCE) {
  // A female body draws body-female and cloth-female instead of body and cloth; bald draws no hair layer.
  const BODIES = { male: ['body', 'cloth'], female: ['body-female', 'cloth-female'] };
  const HAIRS = { short: ['hair'], long: ['hair-long'], ponytail: ['hair-ponytail'], bald: [] };
  // Tints of the creation options (supabase/functions/_shared/domain/appearance.ts), named skin-hair-clothes.
  const COLOURS = {
    'light-black-teal': { skin: 0xffffff, hair: 0x2a2024, cloth: 0x22a39d },
    'brown-blond-red': { skin: 0x9f6e4c, hair: 0xe6c06a, cloth: 0xbd3429 },
    'deepbrown-red-teal': { skin: 0x7a5038, hair: 0x8a3324, cloth: 0x22a39d },
  };
  const compose = (layers, tints, bodyFrame) => {
    const c = new PixelCanvas(64, 64);
    for (const l of layers) c.blit(tinted(frame(g.atlas, bodyFrame.replace(/^body\//, `${l}/`)), tints[tintKey.get(l)]), 0, 0);
    return c;
  };
  // One row per look: idle SE, idle NE, walk SE, walk NE (20 frames).
  const strip = (layers, tints) => ['idle', 'walk'].flatMap(action => Object.values(g.animations[action])
    .flatMap(key => manifest.animations[key].frames.map(f => compose(layers, tints, f))));
  const looks = Object.entries(BODIES).flatMap(([body, bodyLayers]) => Object.entries(HAIRS)
    .map(([hair, hairLayers]) => [`${body} ${hair}`, [...bodyLayers, ...hairLayers, 'accent']]));
  const both = (name, sheet) => { save(`${name}-1x.png`, sheet, 1); save(`${name}-4x.png`, sheet, 4); };
  // Rows: male short, long, ponytail, bald, then female short, long, ponytail, bald.
  for (const [name, tints] of Object.entries(COLOURS)) both(`appearance-${name}`, grid(looks.map(([, layers]) => strip(layers, tints)), [64, 64], ['sand1', 'sand2']));
  // Lineup: the first idle frame of every look (columns as the rows above) in each colour set (rows).
  const idle = manifest.animations[g.animations.idle.se].frames[0];
  both('appearance-lineup', grid(Object.values(COLOURS).map(t => looks.map(([, layers]) => compose(layers, t, idle))), [64, 64], ['sand1', 'sand2']));
  // Armour alignment: equipment is cut from the male masks and must cover the female body and clothes.
  const ARMOUR = [
    ['male heavy helmet', ['body', 'cloth', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-sword', 'offhand-shield']],
    ['female heavy helmet', ['body-female', 'cloth-female', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-sword', 'offhand-shield']],
    ['female heavy long', ['body-female', 'cloth-female', 'hair-long', 'armor-heavy', 'accent', 'weapon-axe', 'offhand-shield']],
    ['female light ponytail', ['body-female', 'cloth-female', 'hair-ponytail', 'armor-light', 'accent', 'weapon-spear']],
    ['female light hood', ['body-female', 'cloth-female', 'armor-light', 'accent', 'head-hood', 'weapon-bow']],
  ];
  both('appearance-armour', grid(ARMOUR.map(([, layers]) => strip(layers, COLOURS['brown-blond-red'])), [64, 64], ['sand1', 'sand2']));
  process.exit(0);
}

for (const [id, [layers, [skin, cloth, hair]]] of Object.entries(loadouts)) {
  const tints = { skin, cloth, hair };
  const rows = [];
  for (const [action, dirs] of Object.entries(g.animations)) for (const dir of Object.values(dirs)) {
    rows.push(manifest.animations[dir].frames.map(name => {
      const c = new PixelCanvas(64, 64);
      for (const l of layers) c.blit(tinted(frame(g.atlas, name.replace(/^body\//, `${l}/`)), tints[tintKey.get(l)]), 0, 0);
      return c;
    }));
  }
  save(`gladiator-${id}.png`, grid(rows, [64, 64], ['sand1', 'sand2']));
}
const npcRows = manifest.actors.npcs.flatMap(n => Object.values(n.animations).flatMap(d => Object.values(d)).map(key => manifest.animations[key].frames.map(f => frame(n.atlas, f))));
save('npcs.png', grid(npcRows, [64, 64], ['grass1', 'grass2']));
const crRows = manifest.actors.creatures.flatMap(c => Object.values(c.animations).map(d => manifest.animations[d.se].frames.map(f => frame(c.atlas, f))));
save('creatures.png', grid(crRows, [64, 64], ['grass1', 'grass2']));
save('effects.png', grid(Object.values(manifest.effects).map(k => manifest.animations[k].frames.map(f => frame('effects', f))), [48, 48], ['shadow', 'outline']), 3);
const icons = Object.values(manifest.icons).map(f => frame('icons', f));
save('icons.png', grid([icons.slice(0, 19), icons.slice(19)], [16, 16], ['canvas1', 'canvas2']), 4);
for (const id of ['camp', 'woodland', 'outpost', 'mountain']) {
  execFileSync(process.execPath, [join(HERE, 'render-map.mjs'), id, join(OUT, `map-${id}.png`), '1', '--actors'], { stdio: 'inherit' });
}
execFileSync(process.execPath, [join(HERE, 'render-map.mjs'), 'camp', join(OUT, 'depth-probe-camp.png'), '1', '--depth-probe'], { stdio: 'inherit' });

// ----------------------------------------------------------------- close-up battle view (Task 14)
// One panel per close-up backdrop, with fighters at the manifest's stand positions (left faces se,
// right is mirrored to face sw) and effects where the replay stage places them, shown at the
// in-game integer 3x scale. Fighters and effects use the same frames and tints as the runtime.
const cu = manifest.closeups;
const pose = (layers, tints, action, index) => {
  const c = new PixelCanvas(64, 64);
  const name = manifest.animations[g.animations[action].se].frames[index];
  for (const l of layers) c.blit(tinted(frame(g.atlas, name.replace(/^body\//, `${l}/`)), tints[tintKey.get(l)]), 0, 0);
  return c;
};
const creaturePose = (id, action, index) => {
  const creature = manifest.actors.creatures.find(c => c.id === id);
  return frame(creature.atlas, manifest.animations[creature.animations[action].se].frames[index]);
};
const effectFrame = (id, index) => frame('effects', manifest.animations[manifest.effects[id]].frames[index]);
const kit = name => loadouts[name][0];
const tints = name => { const [skin, cloth, hair] = loadouts[name][1]; return { skin, cloth, hair }; };
function closeupPanel(theme, left, right, effects) {
  const c = new PixelCanvas(cu.width, cu.height);
  c.blit(frame(cu.atlas, cu.backdrops[theme]), 0, 0);
  c.blit(left, cu.fighterX[0] - 32, cu.groundY - 58);
  c.blit(right, cu.fighterX[1] - 32, cu.groundY - 58, { flipX: true });
  for (const [img, x, y, flipX] of effects) c.blit(img, x - 24, y - 24, { flipX });
  return c;
}
const [L, R] = cu.fighterX;
const body = cu.groundY - 24;
const panels = [
  // Arena: a sword strike lands on the spearman, with the hit burst on the defender.
  closeupPanel('arena', pose(kit('sword-shield'), tints('sword-shield'), 'attack', 2), pose(kit('spear-heavy-helmet'), tints('spear-heavy-helmet'), 'hit', 0),
    [[effectFrame('hit', 2), R - 4, body, true]]),
  // Tournament (Task 28, variant C "League Stands"): a sword strike against a spearman's guard, the guard arc on the defender.
  closeupPanel('tournament', pose(kit('sword-shield'), tints('sword-shield'), 'attack', 2), pose(kit('spear-heavy-helmet'), tints('spear-heavy-helmet'), 'defend', 1),
    [[effectFrame('defend', 1), R - 4, body, true]]),
  // Woodland: the gladiator evades a wolf's lunge (the evade puff sits at the feet).
  closeupPanel('woodland', pose(kit('axe-light-hood'), tints('axe-light-hood'), 'evade', 1), creaturePose('dire-wolf', 'attack', 2),
    [[effectFrame('evade', 1), L, cu.groundY - 16, false]]),
  // Outpost: a shield guard against a raider's axe, with the guard arc facing the attacker.
  closeupPanel('outpost', pose(kit('sword-shield'), tints('sword-shield'), 'defend', 1), creaturePose('raider', 'attack', 2),
    [[effectFrame('defend', 1), L + 4, body, false]]),
  // Mountain: the result, a victory raise over a defeated troll with circling stars.
  closeupPanel('mountain', pose(kit('spear-heavy-helmet'), tints('spear-heavy-helmet'), 'victory', 3), creaturePose('rock-troll', 'defeat', 3),
    [[effectFrame('victory', 2), L, cu.groundY - 28, false], [effectFrame('defeat', 1), R + 16, cu.groundY - 4, true]]),
];
const sheet = new PixelCanvas(cu.width, panels.length * (cu.height + 2) - 2);
for (let y = 0; y < sheet.height; y += 1) for (let x = 0; x < sheet.width; x += 1) sheet.set(x, y, 'outline');
panels.forEach((p, i) => sheet.blit(p, 0, i * (cu.height + 2)));
save('closeups.png', sheet, cu.scale);
