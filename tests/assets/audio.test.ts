import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SOUND_MANIFEST } from '@/features/audio/sound-manifest';
import { loadAssetManifest } from '@/game/assets';
import { audioSources } from '../../assets/source/audio.mjs';
import { forbiddenMaterial } from '../../scripts/release-scan.mjs';

const publicAssets = join(__dirname, '..', '..', 'public', 'assets');
const music = ['camp-music', 'arena-music', 'dungeon-music'] as const;
/** 2.0.6 Task 18: seven more, for wearing, taking off, selling, salvaging and discarding (CC0 pack pieces, mixed and approved by Avi). */
const effects = ['hit', 'crit', 'potion', 'ui-click', 'reward', 'level-up', 'wear-metal', 'wear-wood', 'wear-plate', 'take-off', 'sell', 'salvage', 'discard',
  /** 2.0.8 Task 14: a sound for each kind of menu control (the button keeps `ui-click`). */
  'ui-tab', 'ui-switch-on', 'ui-switch-off', 'ui-open', 'ui-close', 'ui-confirm', 'ui-cancel', 'ui-step-up', 'ui-step-down', 'ui-refused'] as const;
/** Patch 2.0.2: an effect that plays another's file until it gets its own (a new friend request rings the reward chime until 2.1). */
const shared = ['friend-request'] as const;

it('ships all twenty-six sounds with matching content names, provenance and download budgets', () => {
  const manifest = loadAssetManifest();
  expect(Object.keys(SOUND_MANIFEST).sort()).toEqual([...music, ...effects, ...shared].sort());
  expect(Object.keys(manifest.audio ?? {}).sort()).toEqual([...music, ...effects].sort());

  let effectsBytes = 0;
  for (const id of [...music, ...effects]) {
    const sound = SOUND_MANIFEST[id];
    const loops = id.endsWith('-music');
    expect(sound.loop, id).toBe(loops);
    expect(sound.file, id).toMatch(new RegExp(`^/assets/audio/${id}\\.[a-f0-9]{10}\\.mp3$`));
    const file = manifest.audio[id];
    expect(sound.file, id).toBe(`/assets/${file}`);
    const bytes = readFileSync(join(publicAssets, file));
    expect(bytes.length, file).toBeGreaterThan(0);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(file).toBe(`audio/${id}.${sha256.slice(0, 10)}.mp3`);
    expect(manifest.provenance.find(record => record.file === file)).toMatchObject({
      sha256, bytes: bytes.length,
      ...(loops
        ? { author: 'Avi', sourceUrl: expect.stringMatching(/^https:\/\/suno\.com\/song\//) }
        : { author: 'artisticdude', license: 'CC0-1.0', archiveSha256: 'f80754a9c04854e30c9da89d0186540ad097309d98b41387b6e83029e2601421' }),
    });
    expect(forbiddenMaterial(bytes.toString('utf8')), file).toEqual([]);
    if (loops) expect(bytes.length, file).toBeLessThanOrEqual(600 * 1024);
    else effectsBytes += bytes.length;
  }
  expect(effectsBytes).toBeLessThanOrEqual(200 * 1024);
});

it('rings the reward chime for a new friend request until 2.1 gives it its own file', () => {
  expect(SOUND_MANIFEST['friend-request']).toEqual({ file: SOUND_MANIFEST.reward.file, loop: false,
    use: 'A new incoming friend request (the reward chime until 2.1)' });
});

/** 2.0.8 Task 14: the ten menu sounds Avi approved on 24 Dec, each the very bytes he heard (logs/menu-sounds-20261224/SOUNDS.md). */
const MENU_SOUNDS = {
  'ui-tab': 'b3f56c305688f0edb11ac6147ad39b6098f25203dfa5785375b88d07886924ce',
  'ui-switch-on': 'c85606073f1900ad36fdfaeac05830222ef42fe11eae0e9c0c70668ce8bedc62',
  'ui-switch-off': 'faede8c3bb34ef51e90cb17109c91bd5a16095517c4318f738fed22b95bad2f4',
  'ui-open': 'e545b8530d4960fd8297b37e9d18dde7a8402b138f0ae2f24c618b4210490e3e',
  'ui-close': '287bde2a05fa21b490564f41588c215f7d7583b6ea9e7bc4501f76704c1ba1d3',
  'ui-confirm': '75a56f5530b8bc436d511d80b0d62433747250d6b4c9f2097f22e87811875bcc',
  'ui-cancel': '2b9f953529677e3ba8e62696aaaa6d0b6b7261f5822c95efe6639327ff0f9214',
  'ui-step-up': 'c04db92e077ed4e368e2e145c4d96910c5468092ce361a115c3d3afdce9ab297',
  'ui-step-down': 'e3275dfb0b774ba74c116812d676ee699c7653b39e9f6cdbf08b65d830f9a60e',
  'ui-refused': '7b6d0e4ef397a68f1c55d3aacf585574b22de8a3398639e45ba15365de95110f',
} as const;

it('keeps the ten menu sounds at their pinned hashes', () => {
  for (const [id, hash] of Object.entries(MENU_SOUNDS)) {
    const source = audioSources[id as keyof typeof audioSources];
    expect(source?.sha256, id).toBe(hash);
    const bytes = readFileSync(join(publicAssets, 'audio', `${id}.${hash.slice(0, 10)}.mp3`));
    expect(createHash('sha256').update(bytes).digest('hex'), id).toBe(hash);
  }
});
