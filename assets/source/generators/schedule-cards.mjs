// Schedule D, 19 Dec 2026. The placements and lighting come from the approved
// schedule-art.js. Use named source frames so repacking a page cannot change a pose.
import { CATALOG_V2, DEEP_DEPTHS, PVE_EXPEDITIONS } from '../../../supabase/functions/_shared/domain/catalog-v2.ts';
import { PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE, hexToRgba } from '../tools/palette.mjs';
import { fit, scheduleBackdrop } from '../tools/schedule-scene.mjs';
import { ENCOUNTER_CREATURES } from './creatures.mjs';
import { FITTING_ROOM } from './fitting-room.mjs';
import { cardScenery } from './card-scenery.mjs';
import { campfire, logSeat, torch, weaponRack, weightRack } from './props.mjs';
import { artId } from './pve30.mjs';

const W = 216, H = 106;
// Middle distance. Frame, centre x, baseline y, painted height.
const scenery = {
  training: [['weight-rack', 25, 76, 46], ['dummy', 152, 88, 69], ['weapon-rack', 203, 72, 46]],
  rest: [['torch/0', 12, 72, 44], ['torch/0', 204, 72, 44], ['log-seat', 87, 91, 28], ['campfire/0', 139, 93, 41]],
  woodland: [['tree-oak/0', 15, 83, 103], ['tree-pine/0', 200, 80, 93], ['bush/0', 39, 90, 24], ['mushrooms', 194, 101, 23]],
  outpost: [['pillar/0', 13, 78, 79], ['raider-tent', 183, 72, 54], ['torn-banner', 200, 79, 66], ['rubble/0', 19, 97, 26]],
  mountain: [['pine-snow/0', 14, 79, 92], ['spire/0', 205, 84, 70], ['crystal', 26, 98, 33]],
  'slatewater-ford': [['ford-willow', 19, 77, 89], ['ford-post', 193, 73, 54], ['ford-stones', 187, 95, 31], ['ford-reeds', 9, 101, 43]],
  'cinderstep-pass': [['cinder-crag', 18, 73, 78], ['cinder-vent', 189, 72, 59], ['cinder-cairn', 208, 103, 53]],
  'stormglass-ridge': [['ridge-scarp', 18, 73, 73], ['ridge-marker', 187, 72, 65], ['ridge-shards', 10, 103, 61]],
  'sunbreak-summit': [['summit-arch', 107, 73, 79], ['summit-spire', 9, 89, 93], ['summit-terrace', 212, 86, 75]],
  'wolf-den': [['tree-pine/0', 9, 84, 106], ['tree-pine/0', 42, 74, 91], ['tree-oak/0', 205, 77, 104], ['rock-large', 20, 100, 37]],
  'raider-stronghold': [['ruin-wall-x/0', 23, 75, 75], ['torn-banner', 22, 83, 72], ['pillar/0', 203, 81, 94], ['barrel', 210, 102, 36]],
  'troll-hall': [['spire/0', 16, 89, 97], ['spire/0', 196, 79, 81], ['bones', 31, 101, 28], ['crystal', 207, 100, 39]],
  'siltgate-cistern': [['cistern-sluice', 29, 80, 85], ['cistern-column', 189, 80, 79], ['cistern-quay', 212, 104, 65]],
  'ashvault-foundry': [['foundry-oven', 31, 76, 85], ['foundry-conduit', 199, 73, 51], ['foundry-anvil', 6, 102, 55]],
  'skychain-bastion': [['sky-tower', 20, 83, 99], ['sky-banner', 185, 78, 78], ['sky-chain', 221, 92, 83]],
  deep: [['deep-vault-arch', 106, 73, 87], ['deep-pillar', 22, 82, 75], ['deep-echo-crystal', 202, 93, 62], ['deep-lantern', 26, 87, 38]],
};

// The camp pieces as drawn before the Meadow redraw (2.0.8): the cards' palette is pre-Meadow, so they keep these.
const oldPieces = {
  'weight-rack': weightRack, 'weapon-rack': weaponRack, 'torch/0': () => torch(0), 'log-seat': logSeat, 'campfire/0': () => campfire(0),
};

const tint = {
  'wolf-den': [9, 32, 78, 148], 'raider-stronghold': [103, 49, 71, 140], 'troll-hall': [32, 40, 77, 144],
  'sunbreak-summit': [251, 172, 65, 36], 'skychain-bastion': [35, 66, 95, 89], 'stormglass-ridge': [34, 89, 125, 61],
};

// Source-over on an opaque scene. The gradient ends at transparent black.
// Resolve the lights to hard palette colours only once, after the final shade.
function mix(c, x, y, [r, g, b, alpha], strength = 1) {
  const i = (y * W + x) * 4, a = alpha / 255 * strength;
  c.data[i] = Math.round(c.data[i] * (1 - a) + r * a);
  c.data[i + 1] = Math.round(c.data[i + 1] * (1 - a) + g * a);
  c.data[i + 2] = Math.round(c.data[i + 2] * (1 - a) + b * a);
}

function wash(c, x, y, w, h, ink) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) mix(c, i, j, ink);
}

function shadow(c, x, y, radius) {
  const ink = [19, 15, 33, 94];
  wash(c, x - radius, y - 2, radius * 2, 5, ink);
  wash(c, x - radius + 6, y - 4, radius * 2 - 12, 9, ink);
}

function glow(c, cx, cy, radius, [r, g, b, a]) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const f = 1 - Math.hypot(x + .5 - cx, y + .5 - cy) / radius;
    if (f > 0) mix(c, x, y, [r * f, g * f, b * f, a], f);
  }
}

function stage(frame, id) {
  const fitting = { rest: FITTING_ROOM.hall, training: FITTING_ROOM.camp }[id];
  const map = fitting ? 'camp-props' : CATALOG_V2.dungeons[id]?.map ?? id;
  const backdrop = fitting ?? map;
  const back = frame('closeups', backdrop);
  const width = Math.min(back.width, 256);
  const c = fit(back.crop((back.width - width) / 2, 0, width, back.height), W, H);
  if (tint[id]) wash(c, 0, 0, W, H, tint[id]);
  for (const [key, x, y, h] of scenery[id] ?? []) {
    const prop = cardScenery(map, key) ?? (map === 'camp-props' ? oldPieces[key]?.().canvas : null) ?? frame(map, key), w = h * prop.width / prop.height;
    c.blit(fit(prop, Math.round(w), h), Math.round(x - w / 2), y - h);
  }
  const fire = id === 'ashvault-foundry' || id === 'cinderstep-pass';
  if (fire || id === 'rest') glow(c, id === 'rest' ? 139 : 95, 60, 85, [255, 128, 57, 128]);
  if (['deep', 'siltgate-cistern', 'troll-hall'].includes(id)) glow(c, 110, 42, 108, [128, 244, 255, 86]);
  if (fire || id === 'deep' || id === 'stormglass-ridge') {
    const sparks = fire ? [255, 189, 65, 221] : [187, 250, 255, 171];
    for (let i = 0; i < 27; i++) wash(c, 83 * i % W, (i * i * 13 + 7) % 87, i % 3 ? 1 : 2, 2, sparks);
  }
  return c;
}

const camp = ['body', 'cloth', 'hair', 'accent', 'held'];
const plate = ['body', 'cloth', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest'];
const sword = [...plate, 'weapon-sword', 'offhand-shield'];
const poses = {
  weights: ['weights/se/2', camp],
  sit: ['sit/se/0', camp],
  axe: ['attack/se/1', ['body', 'cloth', 'hair', 'armor-light', 'accent', 'weapon-axe']],
  slash: ['attack/se/2', sword],
  spear: ['thrust/se/2', [...plate, 'weapon-spear']],
  bow: ['shoot/se/2', ['body-female', 'cloth-female', 'hair-ponytail', 'armor-light', 'accent', 'weapon-bow']],
  guard: ['defend/se/1', sword],
  rival: ['defend/se/1', ['body-female', 'cloth-female', 'hair-long', 'armor-light', 'accent', 'weapon-axe', 'offhand-shield']],
};
const hero = {
  woodland: 'spear', outpost: 'axe', mountain: 'bow', 'slatewater-ford': 'slash', 'cinderstep-pass': 'spear',
  'stormglass-ridge': 'bow', 'sunbreak-summit': 'axe', 'wolf-den': 'spear',
  'troll-hall': 'axe', 'ashvault-foundry': 'spear', deep: 'bow',
};

// Round in local coordinates before mirroring, including at odd sizes.
function actor(c, image, x, y, size, flipX = false) {
  const left = Math.round(-size / 2);
  c.blit(fit(image, size, size), x + (flipX ? -left - size : left), y + Math.round(-size * 58 / 64), { flipX });
}

function compose(frame, id, foe, raid) {
  const c = raid ? scheduleBackdrop(frame, id, raid) : stage(frame, id);
  function human(kind, x, y, size) {
    const [pose, layers] = poses[kind];
    shadow(c, x, y, 18);
    for (const layer of layers) actor(c, frame('gladiators', `${layer}/${pose}`), x, y, size, kind === 'rival');
  }
  if (raid) {
    if (id === 'cinder-aerie') {
      human('bow', 25, 80, 61);
      human('guard', 51, 91, 72);
      shadow(c, 155, 85, 36);
    } else {
      human('spear', 55, 91, 88);
      shadow(c, 158, 92, 33);
    }
    const [key, x, y, w, h] = raid.boss;
    c.blit(fit(frame('raid-art', key), w, h), x, y);
  } else if (id === 'training') human('weights', 94, 92, 95);
  else if (id === 'rest') human('sit', 87, 83, 95);
  else if (id === 'arena') {
    human('axe', 76, 91, 85);
    human('rival', 141, 90, 86);
  } else {
    const team = Object.hasOwn(CATALOG_V2.dungeons, id);
    const boss = team || id === 'deep';
    if (team) human('bow', 34, 76, 65);
    human(hero[id] ?? 'guard', team ? 77 : 63, team ? 96 : 91, 85);
    shadow(c, 148, 91, boss ? 34 : 25);
    const pose = boss ? 'idle/se/0' : 'attack/se/2';
    actor(c, frame('creatures', `${foe}/${pose}`), 148, 91, boss ? 108 : 87, true);
  }
  for (let y = 0; y < H; y++) {
    const t = (y + .5) / H;
    const alpha = t < .47 ? 56 * (1 - t / .47) : 94 * Math.max(0, (t - .83) / .17);
    if (alpha > 0) wash(c, 0, y, W, 1, [7, 14, 35, alpha]);
  }
  return c;
}

// Preserve the source inks exactly where no light falls. Cache mixed colours
// across the page, with a little more weight on green for perceived brightness.
// The Meadow colours (`m-` names, 2.0.4) are left out, so the approved card sheet keeps every pixel.
export const SCHEDULE_INKS = Object.entries(PALETTE).filter(([name]) => !name.startsWith('m-')).map(([, hex]) => hexToRgba(hex));
function resolveLight(c, cache) {
  for (let i = 0; i < c.data.length; i += 4) {
    if (c.data[i + 3] !== 255) throw new Error('Schedule backdrop has a gap');
    const r = c.data[i], g = c.data[i + 1], b = c.data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    if (!cache.has(key)) {
      let best, distance = Infinity;
      for (const ink of SCHEDULE_INKS) {
        const d = 3 * (ink[0] - r) ** 2 + 4 * (ink[1] - g) ** 2 + 2 * (ink[2] - b) ** 2;
        if (d < distance) { best = ink; distance = d; }
      }
      cache.set(key, best);
    }
    c.data.set(cache.get(key), i);
  }
  return c;
}

// The big cards list fights in order. Dungeons show each named guard once
// before the major, even when two names refer to the same creature sprite.
export function scheduleRosters(raidArt) {
  const expeditions = {}, dungeons = {}, depths = {}, raids = {};
  for (const id of Object.keys(CATALOG_V2.expeditions)) {
    expeditions[id] = ENCOUNTER_CREATURES[id] ?? PVE_EXPEDITIONS[id].names.map(artId);
  }
  for (const { id, rooms, major } of Object.values(CATALOG_V2.dungeons)) {
    const guards = new Map(rooms.flat().map(enemy => [enemy.name, enemy.creature]));
    dungeons[id] = [...guards.values(), major.creature];
  }
  for (const { level, enemies } of Object.values(DEEP_DEPTHS)) {
    depths[`deep-${level}`] = enemies.map(enemy => enemy.creature);
  }
  for (const [id, raid] of Object.entries(raidArt.cards)) raids[id] = raid.foes;
  return { expeditions, dungeons, depths, raids };
}

export function renderScheduleCards(frame, raidArt) {
  const cards = {}, foes = {}, frames = [], colors = new Map();
  const { expeditions, dungeons, depths, raids } = scheduleRosters(raidArt);
  const portraits = new Set();
  function add(key, encounters = [], id = key) {
    const name = `card/${key}`;
    cards[key] = name;
    const c = compose(frame, id, encounters.at(-1), raidArt.cards[id]);
    frames.push({ name, canvas: resolveLight(c, colors), anchorX: 0, anchorY: 0 });
    for (const foe of encounters) portraits.add(foe);
  }

  add('training');
  add('rest');
  add('arena');
  add('deep', depths['deep-15']);
  for (const [id, list] of Object.entries(raids)) {
    add(id, list);
    for (const foe of raidArt.cards[id].partyOnly ?? []) portraits.add(foe);
  }
  for (const [id, list] of Object.entries(expeditions)) add(id, list);
  for (const [id, list] of Object.entries(dungeons)) add(id, list);
  for (const [id, list] of Object.entries(depths)) add(id, list, 'deep');

  // Reuse the same portrait wherever a roster repeats a creature. Copy the raid
  // crops here too, so the Schedule only needs this one texture.
  for (const id of portraits) {
    const name = `foe/${id}`;
    foes[id] = name;
    const raid = raidArt.foes[id];
    const canvas = raid ? frame(raidArt.atlas, raid.portrait) : new PixelCanvas(64, 64);
    if (!raid) actor(canvas, frame('creatures', `${id}/idle/se/0`), 32, 60, 74);
    frames.push({ name, canvas, anchorX: 32, anchorY: 62 });
  }
  return { atlas: 'schedule-cards', cards, foes, frames };
}
