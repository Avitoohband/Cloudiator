// Eight creature actions in the raid atlas. The names are the approved raid
// roster. IDs are art lookups, independent of per-run fighter IDs.
import { PixelCanvas } from '../tools/canvas.mjs';
import { ANCHOR, flatten, renderLayers } from './rig.mjs';
import { CREATURE_ACTIONS, GLADIATOR_ACTIONS } from './poses.mjs';
import { AERIE_GUARDS } from './aerie-guards.mjs';
import { IRONWAKE_GUARDS } from './ironwake-guards.mjs';
import { drawKeeper, KEEPER_CUES, keeperCue } from './ironwake-keeper.mjs';

// First pixel of each 32px portrait crop. Preserve the weapon or shield on
// the identifying side of each bust, with breathing room above the crest.
const roster = {
  'cinder-runner': ['Cinder runner', 16, 13],
  'hatch-guard': ['Hatch guard', 17, 7],
  ashcaller: ['Ashcaller', 13, 10],
  'gate-sentry': ['Gate sentry', 17, 11],
  'winch-runner': ['Winch runner', 14, 14],
  'floodwall-sentry': ['Floodwall sentry', 15, 8],
  'yard-runner': ['Yard runner', 15, 13],
  'winch-guard': ['Winch guard', 16, 10],
  'wall-archer': ['Wall archer', 15, 12],
  'ironwake-captain': ['Ironwake Captain', 17, 6],
  'yard-archer': ['Yard archer', 15, 13],
  'ironwake-keeper': ['Ironwake Keeper', 17, 2],
};

function portrait(source, left, top) {
  const c = new PixelCanvas(64, 64);
  const crop = source.crop(left, top, 32, 32);
  crop.opaqueMask().forEach((x, y) => {
    const color = crop.get(x, y);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) c.set(x * 2 + i, y * 2 + j, color);
  });
  return c;
}

export function renderRaidFoes(atlas, dragonBreath) {
  const frames = [], animations = {}, foes = {}, keeper = {};
  const guards = { ...AERIE_GUARDS, ...IRONWAKE_GUARDS };
  const addPortrait = (id, name, canvas) => {
    const key = `${id}/portrait`;
    frames.push({ name: key, canvas, anchorX: 32, anchorY: 62 });
    foes[id] = { name, portrait: key };
  };
  for (const cue of KEEPER_CUES) {
    keeper[cue] = `keeper/${cue}`;
    frames.push({ name: keeper[cue], canvas: keeperCue(cue), anchorX: 104, anchorY: 81 });
  }
  addPortrait('veyr', 'Veyr, the Ashwing', dragonBreath.crop(30, 14, 64, 64));
  for (const [id, [name, left, top]] of Object.entries(roster)) {
    const guard = guards[id];
    const actions = {};
    let idle;
    for (const action of CREATURE_ACTIONS) {
      const def = GLADIATOR_ACTIONS[action === 'attack' && guard?.attack ? guard.attack : action];
      const key = `raid-${id}/${action}/se`;
      const names = def.frames.map((pose, i) => {
        const key = `${id}/${action}/se/${i}`;
        const canvas = id === 'ironwake-keeper' ? drawKeeper(action, i)
          : flatten(renderLayers(pose, 'front', guard.layers, { scale: guard.scale }), Object.keys(guard.layers));
        if (action === 'idle' && i === 0) idle = canvas;
        frames.push({ name: key, canvas, anchorX: ANCHOR.x, anchorY: ANCHOR.y });
        return key;
      });
      animations[key] = { atlas, frames: names, durationsMs: def.durations, loop: def.loop };
      actions[action] = { se: key };
    }
    addPortrait(id, name, portrait(idle, left, top));
    foes[id].animations = actions;
  }
  return { frames, animations, foes, keeper };
}
