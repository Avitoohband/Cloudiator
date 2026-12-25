// The two Cosmetics eyes are independent. All these optional layers share the
// same 64 px rig as costumes and equipment. They never replace an attack pose.
import { BELTED_WATCH, COSTUME_LAYERS, COSTUME_PAINTERS } from './skins.mjs';
import { GLADIATOR_ACTIONS } from './poses.mjs';
import { shield, RAMP } from './outfits.mjs';
import { PLAIN_WEAPON_PAINTERS } from './plain-weapons.mjs';
import { PixelCanvas, Mask } from '../tools/canvas.mjs';
import { FRAME, withDefaults } from './rig.mjs';
import { COSTUME_SHIELDS, costumeShields } from './gear.mjs';

const watch = 'yule-night-watch';
const belt = { male: 'belt-yule-night-watch', female: 'belt-yule-night-watch-female' };
const sleeves = Object.fromEntries(Object.keys(COSTUME_LAYERS).map(id => [id, 'sleeve-' + id]));
export const GENERIC_HANDS = ['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield'];
const replacements = Object.fromEntries([
  ...GENERIC_HANDS.map(id => [id, 'costume-' + id]),
  ...COSTUME_SHIELDS.map(({ layer }) => [layer.slice('costume-'.length), layer]),
]);

// The grip in tier gear and weapon skins is part of the artwork. The plain
// weapons leave the grip open over the body's hand, which a skin may cover, so curl the fingers over it.
// Tint only these two small layers with the same skin colour as the body.
function grip(bow) {
  return ({ p, pose, view, part }) => {
    if (pose.weapon !== 'hand' || (bow && view === 'back')) return;
    part(bow ? 'shield' : 'weapon', c => {
      const [x, y] = (bow ? p.farHand : p.nearHand).map(Math.round);
      const ink = bow ? ['skin2', 'skin3', 'skin4'] : ['skin1', 'skin2', 'skin3'];
      const rows = bow ? ['.01', '011', '122'] : ['.011', '0112', '122.'];
      rows.forEach((row, j) => [...row].forEach((v, i) => {
        if (v !== '.') c.set(x + i - (bow ? 1 : 2), y + j - 1, ink[Number(v)]);
      }));
      c.outlineAll();
    });
  };
}

// The shield and a held bow already have the bare near arm cut out. Restore
// only the additional occluders (cuffs, bells, shoulder plates and the lamp).
// Both costume fits use identical sleeves. Rear and stowed items go behind
// the whole figure, including cloak, hair and the skin's own head piece.
function sleeve(paint) {
  return ctx => {
    if (ctx.pose.weapon !== 'hand' || ctx.view === 'back') return;
    const arm = ctx.shapes.nearArm.dilate();
    paint({ ...ctx, part(slot, draw) {
      if (slot === 'nearArm') ctx.part(slot, c => { draw(c); c.erase(arm); });
    } });
  };
}

// Under a skin the plain weapons are the same drawings. On a rear turn the bow arm reaches out past the cloak, so the bow
// shows beside the figure: the arm, the bow in that hand with its string straight, and the glove over the grip.
function costumeBow(ctx) {
  const { p, pose, view } = ctx;
  const paint = PLAIN_WEAPON_PAINTERS['weapon-bow'];
  if (view !== 'back' || pose.weapon !== 'hand') return paint(ctx);
  const hand = [Math.min(p.farHand[0] - 5, p.neck[0] - 9), p.farHand[1]];
  const sleeve = PixelCanvas.shade(RAMP.leather.mid, RAMP.leather.lo, RAMP.leather.deep);
  const mask = () => new Mask(FRAME, FRAME);
  paint({
    ...ctx, p: { ...p, farHand: hand }, pose: { ...pose, bow: undefined },
    part: (slot, draw) => ctx.part(slot, c => {
      c.stamp(mask().limb(...p.farElbow, ...hand, 3, 3), sleeve);
      draw(c);
      c.stamp(mask().ellipse(...hand, 1.7, 1.6), sleeve);
    }),
  });
}

const poses = {};
for (const [action, def] of Object.entries(GLADIATOR_ACTIONS)) {
  for (const view of def.views) def.frames.forEach((raw, i) => {
    const { weapon, offhand } = withDefaults(raw);
    const front = view === 'front';
    const held = weapon === 'hand';
    poses[[action, front ? 'se' : 'ne', i].join('/')] = {
      weapon: weapon === 'none' ? 'hide' : held ? 'front' : 'back',
      bow: weapon === 'none' ? 'hide' : front && held ? 'front' : 'back',
      shield: offhand === 'none' ? 'hide' : front && ['raised', 'guard'].includes(offhand) ? 'front' : 'back',
    };
  });
}

export const SKIN_EQUIPMENT = {
  atlas: 'pets', poses, sleeves, replacements,
  armed: { [watch]: { ...belt, sleeve: 'sleeve-yule-night-watch-belt' } },
  grips: {
    'weapon-sword': 'grip-hand', 'weapon-axe': 'grip-hand',
    'weapon-spear': 'grip-hand', 'weapon-bow': 'grip-bow',
  },
};

export const SKIN_EQUIPMENT_PAINTERS = {
  ...costumeShields(),
  ...Object.fromEntries(GENERIC_HANDS.map(id => [replacements[id],
    id === 'offhand-shield' ? shield(RAMP.teal, RAMP.gold, 1, true) : id === 'weapon-bow' ? costumeBow : PLAIN_WEAPON_PAINTERS[id]])),
  [belt.male]: BELTED_WATCH.male, [belt.female]: BELTED_WATCH.female,
  'grip-hand': grip(false), 'grip-bow': grip(true),
  ...Object.fromEntries(Object.entries(sleeves).map(([id, layer]) =>
    [layer, sleeve(COSTUME_PAINTERS[COSTUME_LAYERS[id].male])])),
  'sleeve-yule-night-watch-belt': sleeve(BELTED_WATCH.male),
};
