const pack = {
  source: 'RPG Sound Pack',
  sourceUrl: 'https://opengameart.org/content/rpg-sound-pack',
  author: 'artisticdude',
  license: 'CC0-1.0',
  archiveUrl: 'https://opengameart.org/sites/default/files/rpg_sound_pack.zip',
  archiveBytes: 12465564,
  archiveSha256: 'f80754a9c04854e30c9da89d0186540ad097309d98b41387b6e83029e2601421',
};

const suno = {
  source: 'Avi’s Suno Pro songs, approved for Cloudiator on 2026-11-29',
  author: 'Avi',
  license: 'Suno Pro commercial-use rights',
};

// Full hashes pin the approved, encoded media. The first ten hex digits version the public filenames.
export const audioSources = {
  'camp-music': {
    ...suno,
    sourceUrl: 'https://suno.com/song/ba958692-0536-4e02-b8fd-e43f3eea60b7',
    sourceFile: 'Cloudiator Camp Loop - Warm.wav',
    sourceWavSha256: '08fe614ce5477cd6eb43ddeda93944da5f454e101d0c8f217e1a2c8aaa409d45',
    sha256: 'abe924a2f580a5237dec9efae180cc4eadb09a69a87082f1725f036ee3b2def2',
  },
  'arena-music': {
    ...suno,
    sourceUrl: 'https://suno.com/song/bebf6b56-1ad0-4941-b3ba-a28bede3978e',
    sourceFile: 'Cloudiator Arena Loop - Driving.wav',
    sourceWavSha256: '488c5bfd6ab4b99c300206e82aba54111679fed67620e40f771ca8656f77d2f0',
    sha256: '92a53cc29afeefac70085387fdf46d15cead0c6fa57598a9a7f99bccfa04868d',
  },
  'dungeon-music': {
    ...suno,
    sourceUrl: 'https://suno.com/song/5f45a83f-a72e-40b3-bf1a-3fd7d398f57e',
    sourceFile: 'Cloudiator Dungeon Loop - Tense.wav',
    sourceWavSha256: '933c16bc5fcd37c4c750a57b8cc4adce96d3a1f98577512a25e4ee736723527a',
    sha256: 'd73243348e88a4924ec9ddb32b6a0205e4572acc6bcb4a42dcb79dd223fa4c69',
  },
  hit: {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/metal-small2.wav',
    sha256: '773e223df875585b2ad02d075d3a3579e3665c9758158e513eba35564b1541a1',
  },
  crit: {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/metal-small3.wav',
    sha256: '58789700c6c2eb35fa2d61bc16cbf7436e60b903bb74a0b4881730cb05ed7c20',
  },
  potion: {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/bottle.wav',
    sha256: 'f896b4f3a147e69998732eb754282f50c74df74f46ff59d2aa686fd976c5d688',
  },
  'ui-click': {
    ...pack,
    sourceFile: 'RPG Sound Pack/interface/interface1.wav',
    sha256: 'd585c0c3fb14093f6be9ae515a7674e7ee7021f7b9ebbe9b429eb284460c0bd7',
  },
  reward: {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/metal-ringing.wav',
    sha256: 'dbd9bf78ef1da072f1723b857c6aefbe5b2eed727ad9d885e1148cc565d4ef68',
  },
  'level-up': {
    ...pack,
    sourceFile: 'RPG Sound Pack/battle/magic1.wav',
    sha256: 'ae94570d8fb918f528ab911c06ee249de441775ad442bad12073658f312ae12a',
  },
  // 2.0.6 Task 18 (Avi heard and approved each file on 22 Dec): wearing, taking off, selling, salvaging and discarding. Each is a short
  // mix of the pack's own recordings (`mixedFrom`), encoded once; the bytes are used as approved and never encoded again.
  'wear-metal': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/metal-small1.wav + RPG Sound Pack/inventory/metal-ringing.wav',
    mixedFrom: ['RPG Sound Pack/inventory/metal-small1.wav', 'RPG Sound Pack/inventory/metal-ringing.wav'],
    sha256: '358e0c3b8957a1e079751057b1c5741866b0f3a28e87dc608419621ecceaccab',
  },
  'wear-wood': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/wood-small.wav',
    mixedFrom: ['RPG Sound Pack/inventory/wood-small.wav'],
    sha256: 'e20a7f3783ad4fb59cc76c17002f62bb451a5e96f5bce585824e714b2fb3ae9c',
  },
  'wear-plate': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/chainmail1.wav + RPG Sound Pack/inventory/metal-small2.wav + RPG Sound Pack/inventory/metal-small3.wav',
    mixedFrom: ['RPG Sound Pack/inventory/chainmail1.wav', 'RPG Sound Pack/inventory/metal-small2.wav', 'RPG Sound Pack/inventory/metal-small3.wav'],
    sha256: '6b75bb74f004bc25f29017e6e662f2d9f742bc811ab201bbe053a81f1f321f56',
  },
  'take-off': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/cloth-heavy.wav',
    mixedFrom: ['RPG Sound Pack/inventory/cloth-heavy.wav'],
    sha256: '49cfbc812f1edc463f8a195240128878d82603fbc5920370312a09f0baf0dac7',
  },
  'sell': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/coin3.wav + RPG Sound Pack/inventory/coin.wav',
    mixedFrom: ['RPG Sound Pack/inventory/coin3.wav', 'RPG Sound Pack/inventory/coin.wav'],
    sha256: '2a4f2a746f2934e7f2b3e52d458e5e56356086a0b06da8346a01cd9e800fad27',
  },
  'salvage': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/metal-small3.wav + RPG Sound Pack/inventory/armor-light.wav + RPG Sound Pack/inventory/metal-small2.wav',
    mixedFrom: ['RPG Sound Pack/inventory/metal-small3.wav', 'RPG Sound Pack/inventory/armor-light.wav', 'RPG Sound Pack/inventory/metal-small2.wav'],
    sha256: 'fd96a968834c37ca116f7ee42a602c4a20f633d075e13a454ac567964d226b1f',
  },
  'discard': {
    ...pack,
    sourceFile: 'RPG Sound Pack/inventory/cloth.wav + RPG Sound Pack/inventory/wood-small.wav',
    mixedFrom: ['RPG Sound Pack/inventory/cloth.wav', 'RPG Sound Pack/inventory/wood-small.wav'],
    sha256: '4ee97339e6561fcdf7890834dbd421c8e20422bdd6b8482726abdac83c758f04',
  },
};
