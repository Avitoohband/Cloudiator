// The higher-level maps are authored in tile space. Each entry describes the
// route, encounter clearings, standing terrain and scenery for one location.
const oval = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const room = (x, y, left, top, right, bottom) => x >= left && x <= right && y >= top && y <= bottom;
const pad = (x, y, a, b) => Math.hypot(x - a, y - b);

// Two channels flank a gravel island and meet at the downstream end.
const fordWest = y => 12 + 0.26 * y + 1.8 * Math.sin(y / 4);
const fordEast = y => 28 - 0.25 * y + 1.4 * Math.sin(y / 4 + 1);
const inFordWater = (x, y) => Math.min(Math.abs(x - fordWest(y)), Math.abs(x - fordEast(y))) < 2.8;

const cisternFloor = (x, y) => room(x, y, 2, 4, 9, 21) || room(x, y, 6, 16, 19, 24)
  || room(x, y, 15, 9, 31, 13) || room(x, y, 22, 11, 31, 25);
const foundryFloor = (x, y) => room(x, y, 2, 13, 33, 24) || room(x, y, 27, 5, 34, 21)
  || room(x, y, 6, 3, 31, 10) || room(x, y, 17, 8, 21, 13);
const skyDeck = (x, y) => oval(x, y, 7, 9, 5, 6) || oval(x, y, 15, 18, 5.8, 6.5)
  || room(x, y, 24, 18, 34, 26) || room(x, y, 26, 10, 34, 17)
  || oval(x, y, 34, 6, 3.5, 4.5);
const deepRoom = (x, y) => oval(x, y, 10, 17, 6.5, 7) || room(x, y, 15, 4, 22, 11)
  || oval(x, y, 27, 21, 5.1, 5.8) || room(x, y, 35, 11, 44, 21);

// `surface` chooses the autotile family and its top material. `open` says
// where the characters can leave the central trail. Route, camps and fight
// clearings are reserved separately by the shared placement code.
export const PVE_LAYOUTS = {
  'slatewater-ford': {
    size: [42, 30], safe: [5, 4],
    route: [[4, 8], [6, 13], [10, 19], [14, 21], [19, 22], [24, 19], [28, 14], [32, 10], [37, 11]],
    fights: [2, 4, 6],
    open: (x, y) => x > 1 && x < 40 && y > 1 && y < 28 && !inFordWater(x, y),
    surface: (x, y, gap) => {
      const landing = oval(x, y, 20, 22, 3.7, 2.8);
      return inFordWater(x, y) && !landing ? ['ford-channel', gap < 1.8] : ['slatewater-ford', landing || gap < 1.7];
    },
    landmarks: [
      ['ford-post', 7, 17], ['ford-post', 17, 19], ['ford-post', 23, 16], ['ford-post', 28, 11],
      ['ford-stones', 14, 21], ['ford-stones', 15, 21], ['ford-stones', 16, 21], ['ford-stones', 23, 20],
      ['ford-stones', 24, 19], ['ford-stones', 25, 18], ['ford-willow', 7, 18], ['ford-willow', 34, 8],
      ['ford-reeds', 10, 22], ['ford-reeds', 17, 24], ['ford-reeds', 25, 22], ['ford-reeds', 25, 14],
    ],
    scatter: (x, y) => inFordWater(x, y)
      ? [0.045, ['ford-reeds']] : [0.11, ['ford-reeds', 'ford-reeds', 'ford-willow', 'ford-stones']],
  },
  'cinderstep-pass': {
    size: [34, 37], safe: [6, 31],
    route: [[5, 26], [11, 26], [18, 26], [27, 22], [28, 16], [24, 13], [16, 14], [11, 13], [10, 9], [15, 5], [24, 5], [29, 6]],
    fights: [2, 5, 9],
    open: (x, y, gap) => gap < 2.1 || oval(x, y, 13, 30, 11, 5.2) || oval(x, y, 22, 4, 8, 2.6),
    surface: (x, y, gap) => gap > 2.9 && (y > 31 || oval(x, y, 20, 19, 7, 3.3) || oval(x, y, 17, 9, 5.4, 1.3))
      ? ['pass-fissure', false] : ['cinderstep-pass', gap < 2.25],
    landmarks: [
      ['cinder-crag', 14, 20], ['cinder-crag', 20, 20], ['cinder-crag', 26, 18], ['cinder-crag', 9, 6],
      ['cinder-vent', 17, 23], ['cinder-vent', 22, 17], ['cinder-vent', 19, 9], ['cinder-vent', 29, 12],
      ['cinder-cairn', 9, 23], ['cinder-cairn', 30, 14], ['cinder-cairn', 22, 3],
    ],
    scatter: (x, y, gap) => gap > 7 ? [0.07, ['cinder-crag', 'cinder-vent']] : [0.13, ['cinder-crag', 'cinder-crag', 'cinder-cairn']],
  },
  'stormglass-ridge': {
    size: [38, 32], safe: [6, 29],
    route: [[5, 26], [9, 22], [13, 20], [17, 17], [21, 14], [26, 11], [28, 8], [32, 6], [34, 5]],
    fights: [2, 4, 6],
    open: (x, y, gap) => gap < 2.8 || oval(x, y, 27, 11, 5, 8) || oval(x, y, 8, 24, 5, 4),
    surface: (x, y, gap) => gap > 4.6 && x + y > 36 + Math.sin(x / 2) * 2
      ? ['ridge-drop', false] : ['stormglass-ridge', gap < 2.8],
    landmarks: [
      ['ridge-scarp', 10, 24], ['ridge-scarp', 17, 20], ['ridge-scarp', 24, 14], ['ridge-scarp', 31, 9],
      ['ridge-shards', 11, 17], ['ridge-shards', 19, 12], ['ridge-shards', 25, 8], ['ridge-shards', 30, 5],
      ['ridge-marker', 5, 23], ['ridge-marker', 17, 15], ['ridge-marker', 33, 3],
    ],
    scatter: (x, y, gap) => gap > 9 ? [0.04, ['ridge-scarp']] : [0.14, ['ridge-shards', 'ridge-scarp']],
  },
  'sunbreak-summit': {
    size: [34, 39], safe: [29, 34],
    route: [[26, 34], [21, 32], [15, 32], [10, 28], [8, 21], [10, 16], [16, 15], [22, 17], [24, 13], [20, 9], [17, 9]],
    fights: [2, 5, 8],
    open: (x, y) => oval(x, y, 21, 31, 12, 6) || oval(x, y, 15, 21, 9, 6) || oval(x, y, 19, 10, 8, 7),
    surface: (x, y, gap) => {
      if (y < 14) return ['summit-crown', oval(x, y, 20, 11, 8, 5) || gap < 2.6];
      return ['sunbreak-summit', gap < 2.2 || oval(x, y, 12, 29, 5, 3) || oval(x, y, 13, 18, 4, 4)];
    },
    landmarks: [
      ['summit-arch', 16, 6], ['summit-arch', 24, 9], ['summit-terrace', 14, 28], ['summit-terrace', 13, 28],
      ['summit-terrace', 14, 27], ['summit-terrace', 5, 20], ['summit-terrace', 5, 19], ['summit-terrace', 6, 18],
      ['summit-spire', 7, 28], ['summit-spire', 16, 12], ['summit-spire', 26, 17], ['summit-spire', 21, 7],
    ],
    scatter: (x, y, gap) => gap < 8 ? [0.11, ['summit-spire', 'summit-terrace']] : [0.03, ['summit-spire']],
  },
  'siltgate-cistern': {
    size: [34, 28], safe: [5, 3],
    route: [[5, 6], [5, 11], [5, 16], [9, 19], [14, 19], [18, 19], [19, 15], [22, 11], [26, 11], [27, 16], [27, 21], [29, 24]],
    fights: [2, 4, 7, 10],
    open: cisternFloor,
    surface: (x, y, gap) => ['siltgate-cistern', cisternFloor(x, y) || gap < 1.8],
    landmarks: [
      ['cistern-quay-y', 8, 4], ['cistern-quay-y', 8, 6], ['cistern-quay-y', 8, 8], ['cistern-quay-y', 8, 10],
      ['cistern-quay', 9, 15], ['cistern-quay', 11, 15], ['cistern-quay', 13, 15], ['cistern-quay', 15, 15],
      ['cistern-sluice', 16, 13], ['cistern-sluice', 25, 7], ['cistern-sluice', 30, 18], ['cistern-sluice', 24, 25],
      ['cistern-grate', 5, 10], ['cistern-grate', 13, 19], ['cistern-grate', 23, 12], ['cistern-grate', 27, 21],
      ['cistern-column', 2, 13], ['cistern-column', 12, 22], ['cistern-column', 17, 21], ['cistern-column', 20, 8],
      ['cistern-column', 23, 16], ['cistern-column', 31, 21], ['cistern-column', 31, 23],
    ],
    scatter: (x, y) => cisternFloor(x, y) ? [0.045, ['cistern-grate', 'cistern-column']] : [0, []],
  },
  'ashvault-foundry': {
    size: [37, 27], safe: [5, 23],
    route: [[4, 20], [8, 18], [13, 18], [18, 18], [23, 18], [30, 18], [32, 14], [31, 9], [25, 7], [19, 7], [14, 7], [9, 7]],
    fights: [2, 4, 7, 10],
    open: foundryFloor,
    surface: (x, y, gap) => ['ashvault-foundry', foundryFloor(x, y) || gap < 1.8],
    landmarks: [
      ['foundry-wall', 9, 14], ['foundry-wall', 11, 14], ['foundry-wall', 13, 14], ['foundry-wall', 15, 14],
      ['foundry-wall-y', 27, 10], ['foundry-wall-y', 27, 12], ['foundry-wall-y', 27, 14],
      ['foundry-oven', 12, 4], ['foundry-oven', 16, 4], ['foundry-oven', 22, 4], ['foundry-oven', 27, 4],
      ['foundry-oven', 10, 16], ['foundry-oven', 21, 14], ['foundry-oven', 25, 15], ['foundry-oven', 35, 7],
      ['foundry-conduit', 12, 19], ['foundry-conduit', 14, 19], ['foundry-conduit', 16, 19], ['foundry-conduit', 18, 19],
      ['foundry-conduit', 20, 19], ['foundry-conduit', 22, 19], ['foundry-conduit', 24, 19],
      ['foundry-anvil', 12, 22], ['foundry-anvil', 25, 22], ['foundry-anvil', 18, 5], ['foundry-anvil', 19, 9],
    ],
    scatter: (x, y) => foundryFloor(x, y) ? [0.04, ['foundry-anvil', 'foundry-oven']] : [0, []],
  },
  'skychain-bastion': {
    size: [39, 33], safe: [6, 4],
    route: [[5, 7], [8, 9], [11, 13], [14, 17], [18, 20], [22, 22], [28, 23], [32, 22], [33, 17], [31, 14], [28, 13], [32, 8], [35, 6]],
    fights: [2, 4, 7, 10],
    open: skyDeck,
    surface: (x, y, gap) => ['skychain-bastion', skyDeck(x, y) || gap < 1.85
      || oval(x, y, 18.6, 20.4, 4.2, 3.8) || room(x, y, 31, 19, 36, 25)],
    landmarks: [
      ['sky-tower', 4, 8], ['sky-tower', 12, 18], ['sky-tower', 24, 26], ['sky-tower', 36, 25], ['sky-tower', 27, 9], ['sky-tower', 37, 8],
      ['sky-parapet', 10, 19], ['sky-parapet', 12, 20], ['sky-parapet', 26, 25], ['sky-parapet', 28, 25],
      ['sky-parapet-y', 37, 20], ['sky-parapet-y', 37, 22], ['sky-parapet-y', 34, 11], ['sky-parapet-y', 35, 13],
      ['sky-chain', 18, 24], ['sky-chain', 20, 25], ['sky-chain', 22, 26], ['sky-chain', 29, 7],
      ['sky-banner', 7, 12], ['sky-banner', 14, 20], ['sky-banner', 29, 26], ['sky-banner', 24, 14],
    ],
    scatter: (x, y) => skyDeck(x, y) ? [0.045, ['sky-banner', 'sky-parapet']] : [0, []],
  },
  deep: {
    size: [47, 31], safe: [5, 23],
    route: [[4, 19], [8, 19], [11, 16], [12, 12], [16, 8], [20, 8], [24, 11], [26, 16], [26, 21], [31, 24], [35, 22], [39, 17], [42, 17]],
    fights: [2, 5, 8, 11],
    open: (x, y, gap) => deepRoom(x, y) || gap < 2.35,
    surface: (x, y, gap) => {
      if (x < 15) return ['deep-flood', gap < 1.7 || oval(x, y, 9, 18, 5.5, 3.2)];
      if (x < 24) return ['deep-ember', gap < 1.7 || room(x, y, 16, 6, 22, 10)];
      if (x < 34) return ['deep-echo', gap < 1.75 || oval(x, y, 27, 21, 3, 4)];
      return ['deep-vault', gap < 1.7 || room(x, y, 35, 13, 44, 21)];
    },
    landmarks: [
      ['deep-grate', 12, 16], ['deep-ward', 20, 9], ['deep-bridge', 27, 21], ['deep-lantern', 39, 18],
      ['deep-flood-column', 7, 15], ['deep-flood-column', 13, 18], ['deep-flood-column', 10, 21],
      ['deep-ember-vent', 16, 5], ['deep-ember-vent', 19, 5], ['deep-ember-vent', 22, 6], ['deep-ember-vent', 21, 12],
      ['deep-echo-crystal', 23, 19], ['deep-echo-crystal', 28, 18], ['deep-echo-crystal', 25, 25], ['deep-echo-crystal', 31, 22],
      ['deep-vault-arch', 36, 15], ['deep-vault-arch', 40, 13], ['deep-vault-arch', 42, 20],
      ['deep-lantern', 35, 20], ['deep-lantern', 42, 16], ['deep-lantern', 38, 14],
    ],
    scatter: (x, y, gap) => gap < 8 ? [0.08, [[
      'deep-flood-column', 'deep-ember-vent', 'deep-echo-crystal', 'deep-pillar',
    ][x < 15 ? 0 : x < 24 ? 1 : x < 34 ? 2 : 3]]] : [0.035, ['deep-pillar']],
  },
};
